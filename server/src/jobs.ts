import { EventEmitter } from 'node:events';
import { analyzeProject, CancelledError, BUILTIN_PROFILE_RULES } from './analyzer-bridge.js';
import type { AnalysisReport } from '@repopilot/analyzer';
import type { Store } from './db.js';

/**
 * In-process analysis job runner.
 *
 * Jobs are queued, executed one at a time (analysis is CPU bound), emit progress
 * events for the UI and can be cancelled cooperatively between phases and files.
 */

export interface JobProgress {
  analysisId: string;
  projectId: string;
  phase: string;
  processed: number;
  total: number;
  currentFile?: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  message?: string;
}

export interface JobRecord {
  id: string;
  projectId: string;
  analysisId: string;
  controller: AbortController;
  status: JobProgress['status'];
  progress: JobProgress;
  profileId: string;
  incremental: boolean;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
}

export interface RunnerEvents {
  progress: (progress: JobProgress) => void;
  done: (result: { analysisId: string; projectId: string; status: JobProgress['status']; report?: AnalysisReport; error?: string }) => void;
}

export class AnalysisRunner extends EventEmitter {
  private queue: JobRecord[] = [];
  private jobs = new Map<string, JobRecord>();
  private running: JobRecord | null = null;
  private store: Store;

  constructor(store: Store) {
    super();
    this.store = store;
  }

  enqueue(input: { analysisId: string; projectId: string; profileId: string; incremental: boolean }): JobRecord {
    const controller = new AbortController();
    const job: JobRecord = {
      id: input.analysisId,
      analysisId: input.analysisId,
      projectId: input.projectId,
      controller,
      status: 'queued',
      profileId: input.profileId,
      incremental: input.incremental,
      progress: { analysisId: input.analysisId, projectId: input.projectId, phase: 'queued', processed: 0, total: 0, status: 'queued' },
    };
    this.jobs.set(job.id, job);
    this.queue.push(job);
    this.emit('progress', job.progress);
    queueMicrotask(() => void this.pump());
    return job;
  }

  getJob(analysisId: string): JobRecord | undefined {
    return this.jobs.get(analysisId);
  }

  cancel(analysisId: string): boolean {
    const job = this.jobs.get(analysisId);
    if (!job) return false;
    if (job.status === 'queued') {
      this.queue = this.queue.filter((j) => j.id !== job.id);
      job.status = 'cancelled';
      job.progress = { ...job.progress, status: 'cancelled', phase: 'cancelled' };
      this.store.cancelAnalysis(analysisId);
      this.emit('progress', job.progress);
      this.emit('done', { analysisId, projectId: job.projectId, status: 'cancelled' });
      return true;
    }
    if (job.status === 'running') {
      job.controller.abort();
      return true;
    }
    return false;
  }

  private async pump() {
    if (this.running || this.queue.length === 0) return;
    const job = this.queue.shift()!;
    this.running = job;
    job.status = 'running';
    job.startedAt = Date.now();
    job.progress = { ...job.progress, status: 'running', phase: 'starting' };
    this.emit('progress', job.progress);

    try {
      const project = this.store.getProject(job.projectId);
      if (!project) throw new Error('Project not found');
      const snapshot = this.store.getSnapshotFiles(job.projectId);
      if (!snapshot) throw new Error('No source snapshot stored for this project. Re-import the project.');

      const settings = JSON.parse(project.settings_json) as { ignore: string[]; maxFileSizeBytes: number; includeAssets: boolean; disabledRules: string[]; profile: string };
      const profile = this.store.listProfiles().find((p) => p.id === job.profileId);
      const disabledRules = [...new Set([...(settings.disabledRules ?? []), ...(profile?.disabledRules ?? [])])];
      const ignore = [...new Set([...(settings.ignore ?? []), ...(profile?.ignore ?? [])])];

      const files = Object.entries(snapshot).map(([p, content]) => ({ path: p, content, size: Buffer.byteLength(content, 'utf8') }));
      this.store.markAnalysisStarted(job.analysisId);

      const previousReport = job.incremental ? this.getPreviousReport(job.projectId) : null;
      const report = await analyzeProject({
        files,
        totalFiles: files.length,
        projectName: project.name,
        signal: job.controller.signal,
        options: {
          ignore,
          maxFileSizeBytes: settings.maxFileSizeBytes ?? 1_500_000,
          includeAssets: settings.includeAssets ?? false,
          fullScan: !job.incremental,
          rules: { disabled: disabledRules },
          ...(previousReport
            ? {
                previous: { fileAnalyses: previousReport.fileAnalyses, edges: previousReport.edges },
                unchangedPaths: this.unchangedPaths(job.projectId, previousReport),
              }
            : {}),
        },
        onProgress: (progress) => {
          job.progress = { ...job.progress, phase: progress.phase, processed: progress.processed, total: progress.total, currentFile: progress.currentFile, status: 'running' };
          this.emit('progress', job.progress);
        },
      });

      this.store.completeAnalysis(job.analysisId, report);
      this.store.updateProject(job.projectId, {
        lastAnalysisId: job.analysisId,
        fileCount: report.project.analyzedFiles,
        primaryLanguage: report.project.primaryLanguage,
      });
      job.status = 'completed';
      job.finishedAt = Date.now();
      job.progress = { ...job.progress, status: 'completed', phase: 'done', processed: report.project.analyzedFiles, total: report.project.analyzedFiles };
      this.emit('progress', job.progress);
      this.emit('done', { analysisId: job.analysisId, projectId: job.projectId, status: 'completed', report });
    } catch (err) {
      const cancelled = err instanceof CancelledError || job.controller.signal.aborted;
      const message = cancelled ? 'Analysis cancelled' : (err as Error).message;
      if (cancelled) {
        this.store.cancelAnalysis(job.analysisId);
        job.status = 'cancelled';
        job.progress = { ...job.progress, status: 'cancelled', phase: 'cancelled', message };
      } else {
        this.store.failAnalysis(job.analysisId, message);
        job.status = 'failed';
        job.error = message;
        job.progress = { ...job.progress, status: 'failed', phase: 'failed', message };
      }
      job.finishedAt = Date.now();
      this.emit('progress', job.progress);
      this.emit('done', { analysisId: job.analysisId, projectId: job.projectId, status: job.status, error: message });
    } finally {
      this.running = null;
      // Keep recent job records for polling, but bound memory.
      if (this.jobs.size > 200) {
        const finished = [...this.jobs.values()].filter((j) => j.status !== 'running' && j.status !== 'queued').sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
        for (const old of finished.slice(0, this.jobs.size - 200)) this.jobs.delete(old.id);
      }
      queueMicrotask(() => void this.pump());
    }
  }

  private getPreviousReport(projectId: string): AnalysisReport | null {
    const project = this.store.getProject(projectId);
    const previousId = project?.last_analysis_id;
    if (!previousId) return null;
    return this.store.getAnalysisReport(previousId);
  }

  private unchangedPaths(projectId: string, previous: AnalysisReport): string[] {
    const snapshot = this.store.getSnapshotFiles(projectId);
    if (!snapshot) return [];
    const previousHashes = new Map(previous.files.map((f) => [f.path, f.hash]));
    const { hashContent } = requireHash();
    return Object.entries(snapshot)
      .filter(([p, content]) => previousHashes.get(p) === hashContent(content))
      .map(([p]) => p);
  }
}

function requireHash(): { hashContent: (c: string) => string } {
  // Small indirection keeps the runner testable without importing node:crypto at module load.
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return { hashContent: (content: string) => createHash('sha1').update(content).digest('hex').slice(0, 16) };
}

export { BUILTIN_PROFILE_RULES };
