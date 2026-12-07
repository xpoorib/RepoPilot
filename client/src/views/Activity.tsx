import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useWorkspace } from '../hooks/useWorkspace';
import { cx, formatDuration, gradeColor, relativeTime } from '../lib/utils';
import { Badge, EmptyState, SectionHeader, Spinner, StatCard } from '../components/primitives';
import type { AnalysisSummary, JobStatus } from '../lib/types';

const STATUS_TONE: Record<JobStatus, 'success' | 'accent' | 'warning' | 'danger' | 'muted'> = {
  completed: 'success',
  running: 'accent',
  queued: 'warning',
  failed: 'danger',
  cancelled: 'muted',
};

export function Activity() {
  const { projects, stats, lastProgress } = useWorkspace();
  const [analyses, setAnalyses] = useState<AnalysisSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<JobStatus | 'all'>('all');
  const [query, setQuery] = useState('');

  const load = React.useCallback(async () => {
    try {
      const result = await api.analyses.all(150);
      setAnalyses(result.analyses);
    } catch {
      setAnalyses([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (analyses.some((a) => a.status === 'running' || a.status === 'queued')) void load();
    }, 2500);
    return () => clearInterval(timer);
  }, [load, analyses]);

  const projectName = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return analyses.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (q && !`${projectName.get(a.projectId) ?? ''} ${a.profile} ${a.id}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [analyses, statusFilter, query, projectName]);

  const timeline = useMemo(() => {
    const groups = new Map<string, AnalysisSummary[]>();
    for (const analysis of filtered) {
      const day = new Date(analysis.createdAt).toDateString();
      groups.set(day, [...(groups.get(day) ?? []), analysis]);
    }
    return [...groups.entries()];
  }, [filtered]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink-50">Analysis activity</h1>
        <p className="mt-1 text-sm text-ink-400">Every run across the workspace, newest first. Click a completed run to reopen its report.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Projects" value={stats?.projects ?? projects.length} />
        <StatCard label="Runs" value={stats?.analyses ?? analyses.length} hint={`${stats?.completedAnalyses ?? 0} completed`} />
        <StatCard label="Findings tracked" value={stats?.findings ?? 0} />
        <StatCard label="Average quality" value={stats?.averageQuality ?? '—'} hint="across completed runs" />
      </div>

      <div className="panel p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SectionHeader title="Runs" subtitle={`${filtered.length} shown`} />
          <div className="ml-auto flex items-center gap-2">
            <input className="input w-44 py-1 text-2xs" placeholder="Filter by project…" value={query} onChange={(event) => setQuery(event.target.value)} />
            <select className="input w-auto py-1 text-2xs" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)} aria-label="Status filter">
              <option value="all">All statuses</option>
              <option value="completed">Completed</option>
              <option value="running">Running</option>
              <option value="queued">Queued</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <button className="btn px-2 py-1 text-2xs" onClick={() => void load()} disabled={loading}>
              {loading ? <Spinner size={12} /> : '↻'}
            </button>
          </div>
        </div>

        {loading ? (
          <p className="py-6 text-center text-xs text-ink-500">Loading activity…</p>
        ) : filtered.length === 0 ? (
          <EmptyState title="No analysis runs yet" description="Import a project to start analysing. Runs appear here with their profile, duration and quality score." />
        ) : (
          <div className="space-y-5">
            {timeline.map(([day, runs]) => (
              <div key={day}>
                <p className="mb-1.5 text-2xs font-semibold uppercase tracking-widest text-ink-500">{day}</p>
                <ul className="space-y-1">
                  {runs.map((run) => {
                    const progress = lastProgress[run.id];
                    return (
                      <li key={run.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-ink-800/70 bg-ink-900/40 px-3 py-2">
                        <Badge tone={STATUS_TONE[run.status]}>{run.status}</Badge>
                        <Link to={`/projects/${run.projectId}${run.status === 'completed' ? `?analysis=${run.id}` : ''}`} className="text-xs font-medium text-ink-100 hover:text-accent-200">
                          {projectName.get(run.projectId) ?? run.projectName ?? run.projectId.slice(0, 8)}
                        </Link>
                        <span className="chip border-ink-700/60 text-[0.6rem]">{run.profile}</span>
                        {run.incremental && <span className="text-2xs text-ink-500">incremental</span>}
                        {run.status === 'running' && progress && (
                          <span className="text-2xs text-accent-300">
                            {progress.phase} {progress.total ? `${progress.processed}/${progress.total}` : ''}
                          </span>
                        )}
                        {run.status === 'failed' && run.error && <span className="max-w-[24rem] truncate text-2xs text-rose-300">{run.error}</span>}
                        <span className="ml-auto flex items-center gap-3 text-2xs text-ink-500">
                          {run.filesAnalyzed > 0 && <span>{run.filesAnalyzed} files</span>}
                          {run.findingsCount > 0 && <span>{run.findingsCount} findings</span>}
                          {run.qualityScore !== null && (
                            <span className={cx('font-mono', gradeColor(run.qualityScore >= 90 ? 'A' : run.qualityScore >= 78 ? 'B' : run.qualityScore >= 65 ? 'C' : run.qualityScore >= 50 ? 'D' : 'F'))}>{run.qualityScore}</span>
                          )}
                          {run.durationMs !== null && <span>{formatDuration(run.durationMs)}</span>}
                          <span title={new Date(run.createdAt).toLocaleString()}>{relativeTime(run.createdAt)}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
