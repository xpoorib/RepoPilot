import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import type { AnalysisResponse, AnalysisSummary, JobProgress, MetaInfo, Project } from '../lib/types';

interface WorkspaceState {
  projects: Project[];
  meta: MetaInfo | null;
  stats: { projects: number; analyses: number; completedAnalyses: number; filesAnalyzed: number; averageQuality: number | null; findings: number } | null;
  loading: boolean;
  error: string | null;
  toast: { message: string; tone: 'info' | 'success' | 'error' } | null;
  showToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  refreshProjects: () => Promise<void>;
  refreshStats: () => Promise<void>;
  upsertProject: (project: Project) => void;
  lastProgress: Record<string, JobProgress>;
  loadAnalysis: (id: string) => Promise<AnalysisResponse>;
  cancelAnalysis: (id: string) => Promise<void>;
  startAnalysis: (projectId: string, options?: { incremental?: boolean; profile?: string }) => Promise<string>;
  latestAnalysisFor: (projectId: string) => AnalysisSummary | null;
  subscribeProgress: (listener: (progress: JobProgress) => void) => () => void;
}

const WorkspaceContext = createContext<WorkspaceState | null>(null);

/**
 * Workspace provider: loads projects + metadata once, keeps a small cache of
 * analysis payloads, and fans out live progress events from the SSE stream.
 */
export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [meta, setMeta] = useState<MetaInfo | null>(null);
  const [stats, setStats] = useState<WorkspaceState['stats']>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<WorkspaceState['toast']>(null);
  const [lastProgress, setLastProgress] = useState<Record<string, JobProgress>>({});
  const cache = useRef(new Map<string, { at: number; data: AnalysisResponse }>());
  const listeners = useRef(new Set<(progress: JobProgress) => void>());
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setToast({ message, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const refreshProjects = useCallback(async () => {
    try {
      const result = await api.projects.list();
      setProjects(result.projects);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      setStats(await api.stats());
    } catch {
      /* non-critical */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [metaInfo] = await Promise.all([api.meta(), refreshProjects(), refreshStats()]);
        if (!cancelled) setMeta(metaInfo);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshProjects, refreshStats]);

  const upsertProject = useCallback((project: Project) => {
    setProjects((current) => {
      const index = current.findIndex((p) => p.id === project.id);
      if (index === -1) return [project, ...current];
      const next = [...current];
      next[index] = project;
      return next;
    });
  }, []);

  const loadAnalysis = useCallback(async (id: string) => {
    const cached = cache.current.get(id);
    if (cached && Date.now() - cached.at < 20_000) return cached.data;
    const data = await api.analyses.get(id);
    cache.current.set(id, { at: Date.now(), data });
    return data;
  }, []);

  const cancelAnalysis = useCallback(
    async (id: string) => {
      try {
        await api.analyses.cancel(id);
        showToast('Analysis cancelled', 'info');
      } catch (err) {
        showToast((err as Error).message, 'error');
      }
    },
    [showToast],
  );

  const startAnalysis = useCallback(
    async (projectId: string, options: { incremental?: boolean; profile?: string } = {}) => {
      const result = await api.projects.analyze(projectId, options);
      showToast(options.incremental ? 'Incremental analysis queued' : 'Analysis queued', 'info');
      return result.analysis.id;
    },
    [showToast],
  );

  const latestAnalysisFor = useCallback(
    (projectId: string) => {
      const project = projects.find((p) => p.id === projectId);
      if (!project?.lastAnalysis) return null;
      return {
        id: project.lastAnalysis.id,
        projectId,
        projectName: project.name,
        status: project.lastAnalysis.status,
        createdAt: project.lastAnalysis.createdAt,
        startedAt: null,
        finishedAt: project.lastAnalysis.finishedAt,
        durationMs: null,
        filesAnalyzed: project.fileCount,
        findingsCount: project.lastAnalysis.findings,
        qualityScore: project.lastAnalysis.qualityScore,
        profile: project.settings.profile,
        incremental: false,
        error: null,
        summary: null,
      } satisfies AnalysisSummary;
    },
    [projects],
  );

  const subscribeProgress = useCallback((listener: (progress: JobProgress) => void) => {
    listeners.current.add(listener);
    return () => listeners.current.delete(listener);
  }, []);

  // Global SSE stream per project that is currently busy.
  const busyProjects = useMemo(
    () => projects.filter((p) => p.lastAnalysis?.status === 'running' || p.lastAnalysis?.status === 'queued').map((p) => p.id),
    [projects],
  );

  useEffect(() => {
    if (busyProjects.length === 0) return;
    const sources = busyProjects.map((projectId) => {
      const source = new EventSource(`/api/projects/${projectId}/events`);
      source.addEventListener('progress', (event) => {
        try {
          const progress = JSON.parse((event as MessageEvent).data) as JobProgress;
          setLastProgress((current) => ({ ...current, [progress.analysisId]: progress }));
          for (const listener of listeners.current) listener(progress);
        } catch {
          /* ignore malformed frame */
        }
      });
      source.addEventListener('done', () => {
        void refreshProjects();
        void refreshStats();
      });
      source.onerror = () => {
        source.close();
      };
      return source;
    });
    return () => sources.forEach((s) => s.close());
  }, [busyProjects.join(','), refreshProjects, refreshStats]);

  // Poll while any analysis is active so project cards update even without SSE.
  useEffect(() => {
    if (busyProjects.length === 0) return;
    const timer = setInterval(() => {
      void refreshProjects();
    }, 3000);
    return () => clearInterval(timer);
  }, [busyProjects.join(','), refreshProjects]);

  const value = useMemo<WorkspaceState>(
    () => ({
      projects,
      meta,
      stats,
      loading,
      error,
      toast,
      showToast,
      refreshProjects,
      refreshStats,
      upsertProject,
      lastProgress,
      loadAnalysis,
      cancelAnalysis,
      startAnalysis,
      latestAnalysisFor,
      subscribeProgress,
    }),
    [projects, meta, stats, loading, error, toast, showToast, refreshProjects, refreshStats, upsertProject, lastProgress, loadAnalysis, cancelAnalysis, startAnalysis, latestAnalysisFor, subscribeProgress],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceState {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}

/** Debounced value helper used by search inputs. */
export function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
