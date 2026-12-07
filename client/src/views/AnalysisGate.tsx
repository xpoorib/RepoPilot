import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useWorkspace } from '../hooks/useWorkspace';
import type { AnalysisReport, AnalysisSummary, DocumentationBundle, ImpactResponse, JobProgress, Project } from '../lib/types';
import { cx, formatBytes, formatDuration, relativeTime, SEVERITY_STYLE } from '../lib/utils';
import { Badge, EmptyState, ProgressBar, ScoreRing, Spinner } from '../components/primitives';
import { Icon } from '../components/AppShell';

type GateState =
  | { kind: 'loading' }
  | { kind: 'no-analysis' }
  | { kind: 'running'; analysis: AnalysisSummary; progress: JobProgress | null }
  | { kind: 'failed'; analysis: AnalysisSummary }
  | { kind: 'ready'; analysis: AnalysisSummary; report: AnalysisReport };

const TABS = [
  { suffix: '', label: 'Overview' },
  { suffix: 'explorer', label: 'Explorer' },
  { suffix: 'graph', label: 'Dependencies' },
  { suffix: 'architecture', label: 'Architecture' },
  { suffix: 'quality', label: 'Quality' },
  { suffix: 'impact', label: 'Impact' },
  { suffix: 'docs', label: 'Docs' },
  { suffix: 'settings', label: 'Settings' },
];

export interface ProjectOutletContext {
  project: Project;
  report: AnalysisReport;
  analysis: AnalysisSummary;
  reload: () => Promise<void>;
  startAnalysis: (options?: { incremental?: boolean; profile?: string }) => Promise<void>;
  refreshProject: () => Promise<void>;
  impactCache: { current: Map<string, Promise<ImpactResponse>> };
  docsCache: { current: Promise<DocumentationBundle> | null };
}

export function AnalysisGate({ project, onProjectChange }: { project: Project; onProjectChange: (project: Project) => void }) {
  const { showToast, refreshProjects, lastProgress } = useWorkspace();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [state, setState] = useState<GateState>({ kind: 'loading' });
  const [history, setHistory] = useState<AnalysisSummary[]>([]);
  const impactCacheRef = useRef(new Map<string, Promise<ImpactResponse>>());
  const docsCacheRef = useRef<Promise<DocumentationBundle> | null>(null);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [polling, setPolling] = useState(false);
  const { meta } = useWorkspace();
  const requestedAnalysis = searchParams.get('analysis');
  const isSettingsTab = location.pathname.endsWith('/settings');

  const load = useCallback(async () => {
    try {
      const projectResponse = await api.projects.get(project.id);
      const freshProject = projectResponse.project;
      onProjectChange(freshProject);
      const analyses = await api.projects.analyses(project.id);
      setHistory(analyses.analyses);

      const analysisId = requestedAnalysis ?? freshProject.lastAnalysisId ?? analyses.analyses[0]?.id ?? null;
      if (!analysisId) {
        setState({ kind: 'no-analysis' });
        return;
      }
      const response = await api.analyses.get(analysisId);
      if (response.analysis.status === 'completed' && response.report) {
        setState({ kind: 'ready', analysis: response.analysis, report: response.report });
        if (requestedAnalysis && requestedAnalysis !== freshProject.lastAnalysisId) {
          // Viewing an older run: keep the banner visible through the tab header.
        }
      } else if (response.analysis.status === 'failed') {
        setState({ kind: 'failed', analysis: response.analysis });
      } else {
        setState({ kind: 'running', analysis: response.analysis, progress: response.progress });
        setPolling(true);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setState({ kind: 'no-analysis' });
      } else {
        showToast((err as Error).message, 'error');
        setState({ kind: 'no-analysis' });
      }
    }
  }, [project.id, requestedAnalysis, onProjectChange, showToast]);

  useEffect(() => {
    setState({ kind: 'loading' });
    impactCacheRef.current = new Map();
    docsCacheRef.current = null;
    void load();
  }, [load]);

  // Live progress via the workspace SSE cache, with polling fallback while active.
  const stateAnalysisId = state.kind === 'running' || state.kind === 'ready' || state.kind === 'failed' ? state.analysis.id : null;
  useEffect(() => {
    if (!stateAnalysisId) return;
    const live = lastProgress[stateAnalysisId];
    if (live) setProgress(live);
  }, [lastProgress, stateAnalysisId]);

  useEffect(() => {
    if (!polling || !stateAnalysisId) return;
    let active = true;
    const tick = async () => {
      try {
        const result = await api.analyses.progress(stateAnalysisId);
        if (!active) return;
        if (result.progress) setProgress(result.progress);
        if (result.status === 'completed' || result.status === 'failed' || result.status === 'cancelled') {
          setPolling(false);
          await load();
          await refreshProjects();
        }
      } catch {
        /* keep polling */
      }
    };
    const timer = setInterval(tick, 1200);
    void tick();
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [polling, stateAnalysisId, load, refreshProjects]);

  const handleStart = useCallback(
    async (options: { incremental?: boolean; profile?: string } = {}) => {
      try {
        await api.projects.analyze(project.id, options);
        showToast(options.incremental ? 'Incremental analysis queued' : 'Analysis queued', 'info');
        setSearchParams({}, { replace: true });
        setPolling(true);
        setState({ kind: 'loading' });
        await load();
        await refreshProjects();
      } catch (err) {
        showToast((err as Error).message, 'error');
      }
    },
    [project.id, showToast, setSearchParams, load, refreshProjects],
  );

  const handleCancel = useCallback(async () => {
    if (!stateAnalysisId) return;
    try {
      await api.analyses.cancel(stateAnalysisId);
      showToast('Cancelling analysis…', 'info');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  }, [stateAnalysisId, showToast]);

  const latestCompleted = history.find((a) => a.status === 'completed');
  const viewingOld = state.kind === 'ready' && latestCompleted && state.analysis.id !== project.lastAnalysisId;

  if (state.kind === 'loading') {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-xs text-ink-400">
          <Spinner size={26} />
          Loading analysis…
        </div>
      </div>
    );
  }

  if (state.kind === 'no-analysis') {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <EmptyState
          icon={<Icon name="layers" size={20} />}
          title={`${project.name} has not been analysed yet`}
          description="Run a static analysis to map the file tree, resolve imports, detect cycles and generate quality findings. Imported code is never executed."
          action={
            <div className="flex gap-2">
              <button className="btn btn-primary" onClick={() => void handleStart()}>
                Start analysis
              </button>
              <NavLink className="btn" to={`/projects/${project.id}/settings`}>
                Project settings
              </NavLink>
            </div>
          }
        />
      </div>
    );
  }

  if (state.kind === 'failed') {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <div className="panel border-rose-500/30 p-6">
          <h2 className="text-sm font-semibold text-rose-200">Analysis failed</h2>
          <p className="mt-2 font-mono text-xs leading-relaxed text-rose-300/90">{state.analysis.error ?? 'Unknown error'}</p>
          <div className="mt-4 flex gap-2">
            <button className="btn btn-primary" onClick={() => void handleStart()}>
              Retry analysis
            </button>
            <NavLink className="btn" to={`/projects/${project.id}/settings`}>
              Check settings
            </NavLink>
          </div>
        </div>
      </div>
    );
  }

  if (state.kind === 'running') {
    const pct = progress && progress.total > 0 ? (progress.processed / progress.total) * 100 : 0;
    const status = state.analysis.status;
    return (
      <div className="mx-auto max-w-3xl py-8">
        <div className="panel overflow-hidden">
          <div className="flex items-center justify-between border-b border-ink-800 px-5 py-3">
            <div className="flex items-center gap-2">
              <Spinner size={14} className="text-accent-300" />
              <span className="text-sm font-medium text-ink-100">{status === 'queued' ? 'Queued' : 'Analysing'} {project.name}</span>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone="accent">{state.analysis.profile}</Badge>
              <button className="btn btn-danger text-2xs" onClick={() => void handleCancel()}>
                Cancel
              </button>
            </div>
          </div>
          <div className="space-y-4 px-5 py-6">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs text-ink-400">
                <span className="capitalize">{progress?.phase ?? 'preparing'}</span>
                <span className="font-mono">
                  {progress ? `${progress.processed}/${progress.total || '—'}` : '—'}
                </span>
              </div>
              <ProgressBar value={pct} max={100} />
            </div>
            <p className="truncate font-mono text-2xs text-ink-500">{progress?.currentFile ?? 'Reading snapshot…'}</p>
            <div className="grid grid-cols-2 gap-3 text-xs text-ink-400 sm:grid-cols-4">
              <div className="panel-flat p-3">
                <p className="stat-label">Snapshot</p>
                <p className="mt-1 font-mono text-sm text-ink-100">{project.snapshot?.files ?? '—'} files</p>
              </div>
              <div className="panel-flat p-3">
                <p className="stat-label">Size</p>
                <p className="mt-1 font-mono text-sm text-ink-100">{project.snapshot ? formatBytes(project.snapshot.bytes) : '—'}</p>
              </div>
              <div className="panel-flat p-3">
                <p className="stat-label">Profile</p>
                <p className="mt-1 font-mono text-sm text-ink-100">{state.analysis.profile}</p>
              </div>
              <div className="panel-flat p-3">
                <p className="stat-label">Started</p>
                <p className="mt-1 font-mono text-sm text-ink-100">{relativeTime(state.analysis.startedAt ?? state.analysis.createdAt)}</p>
              </div>
            </div>
            <p className="text-2xs text-ink-500">
              Analysis runs in the background. You can leave this page — results are stored in your workspace history.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Ready
  const { report, analysis } = state;
  const outletContext: ProjectOutletContext = {
    project,
    report,
    analysis,
    reload: load,
    impactCache: impactCacheRef,
    docsCache: docsCacheRef,
    startAnalysis: handleStart,
    refreshProject: async () => {
      const result = await api.projects.get(project.id);
      onProjectChange(result.project);
    },
  };

  const activeSuffix = TABS.find((tab) => (tab.suffix ? location.pathname.endsWith(`/${tab.suffix}`) : location.pathname === `/projects/${project.id}`))?.suffix ?? '';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-lg font-semibold tracking-tight text-ink-50">{project.name}</h1>
            {report.project.frameworks.slice(0, 3).map((framework) => (
              <Badge key={framework.id} tone="muted">
                {framework.label}
              </Badge>
            ))}
            {viewingOld && (
              <button onClick={() => navigate(`/projects/${project.id}`)}>
                <Badge tone="warning">viewing older run · return to latest</Badge>
              </button>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-ink-500">
            <span>{report.project.analyzedFiles} files analysed</span>
            <span>{report.project.codeLines.toLocaleString()} significant lines</span>
            <span>{report.edges.length} resolved imports</span>
            <span>{report.cycles.length} cycles</span>
            <span title={new Date(analysis.finishedAt ?? analysis.createdAt).toLocaleString()}>
              analysed {relativeTime(analysis.finishedAt ?? analysis.createdAt)}
              {analysis.durationMs ? ` in ${formatDuration(analysis.durationMs)}` : ''}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="hidden items-center gap-3 rounded-xl border border-ink-700/70 bg-ink-900/70 px-3 py-2 sm:flex">
            <ScoreRing score={report.quality.score} grade={report.quality.grade} size={52} />
            <div className="text-2xs leading-relaxed">
              {(['critical', 'high', 'medium', 'low'] as const).map((severity) =>
                report.quality.bySeverity[severity] > 0 ? (
                  <div key={severity} className="flex items-center gap-1.5">
                    <span className={cx('h-1.5 w-1.5 rounded-full', SEVERITY_STYLE[severity].dot)} />
                    <span className="text-ink-400">{report.quality.bySeverity[severity]} {severity}</span>
                  </div>
                ) : null,
              )}
              {report.findings.length === 0 && <span className="text-emerald-300">No findings</span>}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <button className="btn btn-primary text-xs" onClick={() => void handleStart({ incremental: true })}>
              Re-analyse (incremental)
            </button>
            <select
              className="input px-2 py-1 text-2xs"
              value={analysis.profile}
              onChange={(event) => void handleStart({ profile: event.target.value })}
              title="Run the analysis again with a different profile"
            >
              {(meta?.profiles ?? []).map((profile) => (
                <option key={profile.id} value={profile.id}>
                  Re-run: {profile.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {history.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto text-2xs">
          <span className="shrink-0 text-ink-500">History:</span>
          {history.slice(0, 8).map((run) => (
            <button
              key={run.id}
              onClick={() => {
                if (run.id === project.lastAnalysisId) {
                  setSearchParams({}, { replace: true });
                } else {
                  setSearchParams({ analysis: run.id }, { replace: true });
                }
              }}
              className={cx(
                'flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 transition-colors',
                run.id === analysis.id ? 'border-accent-500/40 bg-accent-500/10 text-accent-200' : 'border-ink-700 bg-ink-900/60 text-ink-400 hover:border-ink-600 hover:text-ink-200',
              )}
              title={`${new Date(run.createdAt).toLocaleString()} · ${run.profile}${run.incremental ? ' · incremental' : ''}`}
            >
              <span className={cx('h-1.5 w-1.5 rounded-full', run.status === 'completed' ? 'bg-emerald-400' : run.status === 'failed' ? 'bg-rose-400' : 'bg-yellow-400')} />
              {new Date(run.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              {run.qualityScore !== null && <span className="font-mono text-ink-500">{run.qualityScore}</span>}
            </button>
          ))}
        </div>
      )}

      <nav className="flex items-center gap-1 overflow-x-auto border-b border-ink-800/80 pb-px" aria-label="Project sections">
        {TABS.map((tab) => {
          const to = `/projects/${project.id}${tab.suffix ? `/${tab.suffix}` : ''}`;
          const active = tab.suffix
            ? location.pathname.startsWith(to)
            : location.pathname === to || (isSettingsTab && tab.suffix === 'settings' && location.pathname === to);
          const count =
            tab.suffix === 'quality' ? report.findings.length : tab.suffix === 'graph' ? report.edges.length : tab.suffix === 'explorer' ? report.files.length : undefined;
          return (
            <NavLink
              key={tab.suffix || 'overview'}
              to={to}
              className={cx(
                'relative shrink-0 px-3 py-2 text-xs font-medium transition-colors',
                active || (tab.suffix === activeSuffix) ? 'text-ink-50' : 'text-ink-400 hover:text-ink-200',
              )}
            >
              {tab.label}
              {count !== undefined && <span className="ml-1.5 font-mono text-2xs text-ink-600">{count}</span>}
              {(active || tab.suffix === activeSuffix) && <span className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-accent-400" />}
            </NavLink>
          );
        })}
      </nav>

      <Outlet context={outletContext} />
    </div>
  );
}

export function useProjectOutlet(): ProjectOutletContext {
  const ctx = useOutletContext<ProjectOutletContext>();
  if (!ctx) throw new Error('useProjectOutlet must be used inside a project route');
  return ctx;
}
