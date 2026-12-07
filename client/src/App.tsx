import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { CommandPalette } from './components/CommandPalette';
import { WorkspaceProvider, useWorkspace } from './hooks/useWorkspace';
import { ProjectsDashboard } from './views/ProjectsDashboard';
import { ProjectOverview } from './views/ProjectOverview';
import { ImportProject } from './views/ImportProject';
import { Explorer } from './views/Explorer';
const DependencyGraph = React.lazy(() => import('./views/DependencyGraph').then((m) => ({ default: m.DependencyGraph })));
const Architecture = React.lazy(() => import('./views/Architecture').then((m) => ({ default: m.Architecture })));
import { QualityReport } from './views/QualityReport';
import { ChangeImpact } from './views/ChangeImpact';
const Documentation = React.lazy(() => import('./views/Documentation').then((m) => ({ default: m.Documentation })));
import { ProjectSettings } from './views/ProjectSettings';
import { Activity } from './views/Activity';
import { GlobalSettings } from './views/GlobalSettings';
import { AnalysisGate } from './views/AnalysisGate';
import { Toast } from './components/Toast';
import { Spinner } from './components/primitives';
import type { Project } from './lib/types';
import { api } from './lib/api';

function ShellRoutes() {
  const { meta, projects, loading, error, toast, refreshProjects, latestAnalysisFor } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const match = /^\/projects\/([^/]+)/.exec(location.pathname);
  const activeProjectId = match?.[1];
  const activeAnalysis = activeProjectId ? latestAnalysisFor(activeProjectId) : projects[0] ? latestAnalysisFor(projects[0].id) : null;

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const isK = event.key.toLowerCase() === 'k';
      if ((event.metaKey || event.ctrlKey) && isK) {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
        // Two-key navigation shortcuts: "g p" (projects), "g i" (import), "g e/d/q" (project screens).
        if (event.key === 'g') {
          const timeout = window.setTimeout(() => window.removeEventListener('keydown', handlerNext), 1500);
          const handlerNext = (e: KeyboardEvent) => {
            if (e.key === 'p') navigate('/');
            if (e.key === 'i') navigate('/import');
            if (e.key === 'e' && activeProjectId) navigate(`/projects/${activeProjectId}/explorer`);
            if (e.key === 'd' && activeProjectId) navigate(`/projects/${activeProjectId}/graph`);
            if (e.key === 'q' && activeProjectId) navigate(`/projects/${activeProjectId}/quality`);
            window.clearTimeout(timeout);
            window.removeEventListener('keydown', handlerNext);
          };
          window.addEventListener('keydown', handlerNext);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [navigate, activeProjectId]);

  // Refresh project list when returning to the dashboard.
  useEffect(() => {
    if (location.pathname === '/' || location.pathname === '/activity') void refreshProjects();
  }, [location.pathname, refreshProjects]);

  const paletteActions = useMemo(
    () => [
      {
        id: 'refresh',
        label: 'Refresh workspace',
        group: 'Actions',
        run: () => {
          void refreshProjects();
        },
      },
      {
        id: 'import-zip',
        label: 'Import a ZIP archive',
        group: 'Actions',
        run: () => navigate('/import?mode=zip'),
      },
      {
        id: 'import-github',
        label: 'Import from GitHub',
        group: 'Actions',
        run: () => navigate('/import?mode=github'),
      },
    ],
    [navigate, refreshProjects],
  );

  if (loading && !meta) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-sm text-ink-400">
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-ink-700 border-t-accent-400" />
          Starting RepoPilot workspace…
        </div>
      </div>
    );
  }

  if (error && !meta) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="panel max-w-md p-6 text-center">
          <p className="text-sm font-semibold text-rose-300">Cannot reach the RepoPilot API</p>
          <p className="mt-2 text-xs leading-relaxed text-ink-400">{error}</p>
          <p className="mt-3 text-xs text-ink-500">
            Start the server with <code className="rounded bg-ink-800 px-1 py-0.5 font-mono">npm --prefix server run dev</code> and reload.
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      <AppShell meta={meta} projects={projects} activeAnalysis={activeAnalysis} onOpenPalette={() => setPaletteOpen(true)} onRefreshProjects={() => void refreshProjects()}>
        <React.Suspense
          fallback={
            <div className="flex items-center gap-2 p-6 text-xs text-ink-400">
              <Spinner size={14} /> Loading view…
            </div>
          }
        >
        <Routes>
          <Route path="/" element={<ProjectsDashboard />} />
          <Route path="/import" element={<ImportProject />} />
          <Route path="/activity" element={<Activity />} />
          <Route path="/settings" element={<GlobalSettings />} />
          <Route path="/projects/:projectId" element={<ProjectLayout />}>
            <Route index element={<ProjectOverview />} />
            <Route path="explorer" element={<Explorer />} />
            <Route path="graph" element={<DependencyGraph />} />
            <Route path="architecture" element={<Architecture />} />
            <Route path="quality" element={<QualityReport />} />
            <Route path="impact" element={<ChangeImpact />} />
            <Route path="docs" element={<Documentation />} />
            <Route path="settings" element={<ProjectSettings />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </React.Suspense>
      </AppShell>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} projects={projects} activeProjectId={activeProjectId} extraActions={paletteActions} />
      <Toast toast={toast} />
    </>
  );
}

/**
 * Loads the project plus its latest completed analysis once per route change and
 * hands both to the screen through an outlet context.
 */
function ProjectLayout() {
  const { projectId } = useParams<{ projectId: string }>();
  const { projects, refreshProjects } = useWorkspace();
  const [project, setProject] = useState<Project | null>(() => projects.find((p) => p.id === projectId) ?? null);
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    if (!projectId) return;
    try {
      const result = await api.projects.get(projectId);
      setProject(result.project);
      setNotFound(false);
    } catch {
      setNotFound(true);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const fromList = projects.find((p) => p.id === projectId);
    if (fromList) setProject((current) => (current && current.lastAnalysisId === fromList.lastAnalysisId && current.name === fromList.name ? current : fromList));
  }, [projects, projectId]);

  if (notFound) {
    return (
      <div className="panel p-8 text-center">
        <p className="text-sm font-semibold text-ink-100">Project not found</p>
        <p className="mt-1 text-xs text-ink-400">It may have been deleted. Go back to the projects dashboard.</p>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="panel p-8">
        <div className="mx-auto h-4 w-40 animate-pulse rounded bg-ink-800" />
      </div>
    );
  }

  return (
    <AnalysisGate project={project} onProjectChange={(next) => { setProject(next); void refreshProjects(); }} />
  );
}

export function App() {
  return (
    <WorkspaceProvider>
      <ShellRoutes />
    </WorkspaceProvider>
  );
}
