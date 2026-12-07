import type { FastifyInstance } from 'fastify';
import type { Store } from '../db.js';
import type { AnalysisRunner, JobProgress } from '../jobs.js';
import {
  buildAdjacency,
  computeImpact,
  generateDocumentation,
  shortestPath,
  RULES,
  type AnalysisReport,
  type Finding,
} from '../analyzer-bridge.js';

export interface AnalysisRouteContext {
  store: Store;
  runner: AnalysisRunner;
}

function summarise(row: ReturnType<Store['getAnalysis']>) {
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    status: row.status,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    filesAnalyzed: row.files_analyzed,
    findingsCount: row.findings_count,
    qualityScore: row.quality_score,
    profile: row.profile,
    incremental: Boolean(row.incremental),
    error: row.error,
    summary: row.summary_json ? JSON.parse(row.summary_json) : null,
  };
}

/** Views of the stored report used by the client screens. */
function reportView(report: AnalysisReport) {
  return {
    version: report.version,
    project: report.project,
    files: report.files,
    fileAnalyses: report.fileAnalyses,
    edges: report.edges,
    graph: report.graph,
    cycles: report.cycles,
    findings: report.findings,
    quality: report.quality,
    modules: report.modules,
    architecture: report.architecture,
    warnings: report.warnings,
    timings: report.timings,
  };
}

export async function registerAnalysisRoutes(app: FastifyInstance, ctx: AnalysisRouteContext) {
  const { store, runner } = ctx;

  const loadReport = (analysisId: string): AnalysisReport | null => store.getAnalysisReport(analysisId);

  app.get<{ Querystring: { limit?: string } }>('/api/analyses', async (request) => {
    const limit = Math.min(Number(request.query.limit ?? 50) || 50, 200);
    return { analyses: store.listAllAnalyses(limit).map(summarise) };
  });

  app.get<{ Params: { id: string } }>('/api/projects/:id/analyses', async (request, reply) => {
    if (!store.getProject(request.params.id)) {
      reply.code(404);
      return { error: 'not_found', message: 'Project not found' };
    }
    return { analyses: store.listAnalyses(request.params.id).map(summarise) };
  });

  app.get<{ Params: { id: string } }>('/api/analyses/:id', async (request, reply) => {
    const row = store.getAnalysis(request.params.id);
    if (!row) {
      reply.code(404);
      return { error: 'not_found', message: 'Analysis not found' };
    }
    const job = runner.getJob(row.id);
    const report = row.status === 'completed' ? loadReport(row.id) : null;
    return {
      analysis: summarise(row),
      progress: job?.progress ?? null,
      report: report ? reportView(report) : null,
    };
  });

  app.get<{ Params: { id: string } }>('/api/analyses/:id/progress', async (request, reply) => {
    const row = store.getAnalysis(request.params.id);
    if (!row) {
      reply.code(404);
      return { error: 'not_found', message: 'Analysis not found' };
    }
    const job = runner.getJob(row.id);
    return {
      id: row.id,
      status: row.status,
      progress: job?.progress ?? null,
      error: row.error,
    };
  });

  app.post<{ Params: { id: string } }>('/api/analyses/:id/cancel', async (request, reply) => {
    const row = store.getAnalysis(request.params.id);
    if (!row) {
      reply.code(404);
      return { error: 'not_found', message: 'Analysis not found' };
    }
    if (row.status !== 'queued' && row.status !== 'running') {
      reply.code(409);
      return { error: 'not_cancellable', message: `Analysis is already ${row.status}` };
    }
    const cancelled = runner.cancel(row.id);
    // The job may belong to a previous process (server restart) — mark it cancelled anyway.
    if (!cancelled) store.cancelAnalysis(row.id);
    return { cancelled: true, id: row.id };
  });

  app.delete<{ Params: { id: string } }>('/api/analyses/:id', async (request, reply) => {
    const row = store.getAnalysis(request.params.id);
    if (!row) {
      reply.code(404);
      return { error: 'not_found', message: 'Analysis not found' };
    }
    if (row.status === 'running' || row.status === 'queued') {
      reply.code(409);
      return { error: 'analysis_active', message: 'Cancel the analysis before deleting it' };
    }
    store.db.prepare('DELETE FROM analyses WHERE id = ?').run(row.id);
    reply.code(204);
    return null;
  });

  // ------------------------------------------------------------ impact sub-view
  app.get<{ Params: { id: string; path: string } }>('/api/analyses/:id/impact/*', async (request, reply) => {
    const report = loadReport(request.params.id);
    if (!report) {
      reply.code(404);
      return { error: 'not_found', message: 'Analysis report not found or not complete' };
    }
    const target = (request.params as unknown as Record<string, string>)['*'];
    if (!target) {
      reply.code(400);
      return { error: 'missing_path', message: 'Provide a repository-relative file path' };
    }
    if (!report.files.some((f) => f.path === target)) {
      reply.code(404);
      return { error: 'file_not_found', message: `"${target}" is not part of this analysis` };
    }
    const adjacency = buildAdjacency(report.edges, report.files.map((f) => f.path));
    const analyses = new Map(report.fileAnalyses.map((a) => [a.path, a]));
    const entryPoints = new Set(report.architecture.entryPoints.map((e) => e.path));
    const impact = computeImpact(adjacency, target, analyses, entryPoints);
    const findings = report.findings.filter((f) => f.file === target || f.relatedFiles?.includes(target));
    const chains = impact.directDependents.slice(0, 12).map((dep) => ({ from: dep, path: shortestPath(adjacency, dep, target) }));
    return { impact, findings, chains, entryPoints: [...entryPoints] };
  });

  // ------------------------------------------------------------- documentation
  app.get<{ Params: { id: string }; Querystring: { target?: string } }>('/api/analyses/:id/documentation', async (request, reply) => {
    const report = loadReport(request.params.id);
    if (!report) {
      reply.code(404);
      return { error: 'not_found', message: 'Analysis report not found or not complete' };
    }
    const docs = generateDocumentation(report, { impactTarget: request.query.target });
    return { documentation: docs };
  });

  app.get<{ Params: { id: string } }>('/api/analyses/:id/report.json', async (request, reply) => {
    const report = loadReport(request.params.id);
    if (!report) {
      reply.code(404);
      return { error: 'not_found', message: 'Analysis report not found or not complete' };
    }
    reply.header('Content-Disposition', `attachment; filename="repopilot-report-${request.params.id}.json"`);
    reply.header('Content-Type', 'application/json; charset=utf-8');
    return report;
  });

  app.get<{ Params: { id: string } }>('/api/analyses/:id/export/mermaid', async (request, reply) => {
    const report = loadReport(request.params.id);
    if (!report) {
      reply.code(404);
      return { error: 'not_found', message: 'Analysis report not found or not complete' };
    }
    const format = 'mermaid';
    const body = [
      report.architecture.mermaid.folderGraph,
      '',
      report.architecture.mermaid.moduleGraph,
      '',
      report.architecture.mermaid.entryPointMap,
    ].join('\n\n');
    reply.header('Content-Type', 'text/plain; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="repopilot-diagrams-${request.params.id}.${format === 'mermaid' ? 'mmd' : 'txt'}"`);
    return body;
  });

  // ------------------------------------------------------------------ findings
  app.get<{ Params: { id: string }; Querystring: { severity?: string; confidence?: string; rule?: string; file?: string; q?: string } }>(
    '/api/analyses/:id/findings',
    async (request, reply) => {
      const report = loadReport(request.params.id);
      if (!report) {
        reply.code(404);
        return { error: 'not_found', message: 'Analysis report not found or not complete' };
      }
      const { severity, confidence, rule, file, q } = request.query;
      let findings: Finding[] = report.findings;
      if (severity) findings = findings.filter((f) => f.severity === severity);
      if (confidence) findings = findings.filter((f) => f.confidence === confidence);
      if (rule) findings = findings.filter((f) => f.rule === rule);
      if (file) findings = findings.filter((f) => f.file === file || f.relatedFiles?.includes(file));
      if (q) {
        const needle = q.toLowerCase();
        findings = findings.filter((f) => `${f.title} ${f.description} ${f.file} ${f.rule}`.toLowerCase().includes(needle));
      }
      return { findings, total: report.findings.length, rules: RULES };
    },
  );

  // -------------------------------------------------------------- live progress
  app.get<{ Params: { id: string } }>('/api/projects/:id/events', async (request, reply) => {
    const projectId = request.params.id;
    if (!store.getProject(projectId)) {
      reply.code(404);
      return { error: 'not_found', message: 'Project not found' };
    }
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write(`event: hello\ndata: ${JSON.stringify({ projectId, at: Date.now() })}\n\n`);

    const onProgress = (progress: JobProgress) => {
      if (progress.projectId !== projectId) return;
      reply.raw.write(`event: progress\ndata: ${JSON.stringify(progress)}\n\n`);
    };
    const onDone = (event: { projectId: string; analysisId: string; status: string; error?: string }) => {
      if (event.projectId !== projectId) return;
      reply.raw.write(`event: done\ndata: ${JSON.stringify(event)}\n\n`);
    };
    runner.on('progress', onProgress);
    runner.on('done', onDone);

    const heartbeat = setInterval(() => {
      reply.raw.write(`: ping ${Date.now()}\n\n`);
    }, 15_000);

    const cleanup = () => {
      clearInterval(heartbeat);
      runner.off('progress', onProgress);
      runner.off('done', onDone);
    };
    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
    return reply;
  });
}
