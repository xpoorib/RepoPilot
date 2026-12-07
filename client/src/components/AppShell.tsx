import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import { cx, formatBytes, relativeTime } from '../lib/utils';
import type { AnalysisSummary, MetaInfo, Project } from '../lib/types';
import { api } from '../lib/api';
import { Badge } from './primitives';

interface ShellProps {
  children: React.ReactNode;
  meta: MetaInfo | null;
  projects: Project[];
  activeAnalysis: AnalysisSummary | null;
  onOpenPalette: () => void;
  onRefreshProjects: () => void;
}

const NAV_ITEMS = [
  { to: '/', label: 'Projects', icon: 'grid', end: true },
  { to: 'explorer', label: 'Explorer', icon: 'files' },
  { to: 'graph', label: 'Dependencies', icon: 'graph' },
  { to: 'architecture', label: 'Architecture', icon: 'layers' },
  { to: 'quality', label: 'Quality', icon: 'shield' },
  { to: 'impact', label: 'Impact', icon: 'target' },
  { to: 'docs', label: 'Documentation', icon: 'book' },
  { to: 'settings', label: 'Settings', icon: 'gear' },
] as const;

function Icon({ name, size = 16 }: { name: string; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (name) {
    case 'grid':
      return (
        <svg {...common} aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
      );
    case 'files':
      return (
        <svg {...common} aria-hidden="true">
          <path d="M14 3v5h5" />
          <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2Z" />
          <path d="M8 13h8M8 17h5" />
        </svg>
      );
    case 'graph':
      return (
        <svg {...common} aria-hidden="true">
          <circle cx="5" cy="6" r="2.2" />
          <circle cx="19" cy="6" r="2.2" />
          <circle cx="12" cy="18" r="2.2" />
          <path d="M7 6h10M6.4 8l4.5 8M17.6 8l-4.5 8" />
        </svg>
      );
    case 'layers':
      return (
        <svg {...common} aria-hidden="true">
          <path d="m12 3 9 5-9 5-9-5 9-5Z" />
          <path d="m3 13 9 5 9-5" />
          <path d="m3 17 9 5 9-5" />
        </svg>
      );
    case 'shield':
      return (
        <svg {...common} aria-hidden="true">
          <path d="M12 3l7 3v6c0 4.5-3 7.7-7 9-4-1.3-7-4.5-7-9V6l7-3Z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      );
    case 'target':
      return (
        <svg {...common} aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="4.5" />
          <circle cx="12" cy="12" r="0.8" fill="currentColor" />
        </svg>
      );
    case 'book':
      return (
        <svg {...common} aria-hidden="true">
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z" />
          <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H19v3H6.5" />
        </svg>
      );
    case 'gear':
      return (
        <svg {...common} aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.4a1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a1.7 1.7 0 0 0-1.6-1H1.3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 3 9a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 7 4.6a1.7 1.7 0 0 0 1-1.6V2.9a2 2 0 1 1 4 0v.1A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 19.4 9v.1a1.7 1.7 0 0 0 1.6 1h.1a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6 1Z" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...common} aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case 'search':
      return (
        <svg {...common} aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      );
    case 'logo':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="#0b111c" stroke="#1e2a3d" />
          <path d="M8 22V10l8 6 8-6v12" stroke="#1fdfc4" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      );
    case 'clock':
      return (
        <svg {...common} aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" />
        </svg>
      );
    case 'menu':
      return (
        <svg {...common} aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      );
    case 'chevron':
      return (
        <svg {...common} aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
      );
    default:
      return null;
  }
}

export { Icon };

function statusTone(status: string | undefined) {
  switch (status) {
    case 'completed':
      return 'success' as const;
    case 'running':
      return 'accent' as const;
    case 'queued':
      return 'warning' as const;
    case 'failed':
      return 'danger' as const;
    default:
      return 'muted' as const;
  }
}

export function AppShell({ children, meta, projects, activeAnalysis, onOpenPalette, onRefreshProjects }: ShellProps) {
  const navigate = useNavigate();
  const params = useParams<{ projectId?: string }>();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [recent, setRecent] = useState<AnalysisSummary[]>([]);

  const activeProject = useMemo(() => projects.find((p) => p.id === params.projectId) ?? null, [projects, params.projectId]);

  useEffect(() => {
    const load = () => api.analyses.all(8).then((r) => setRecent(r.analyses)).catch(() => setRecent([]));
    load();
    const timer = setInterval(load, 20_000);
    return () => clearInterval(timer);
  }, [projects.length]);

  useEffect(() => {
    setMobileOpen(false);
  }, [params.projectId]);

  const healthBadge = meta ? (
    <div className="flex items-center gap-1.5 text-2xs text-ink-500">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
      engine v{meta.version}
    </div>
  ) : null;

  return (
    <div className="flex min-h-screen">
      {/* Sidebar */}
      <aside
        className={cx(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-ink-800/80 bg-ink-950/85 backdrop-blur-md transition-transform lg:static lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
          collapsed ? 'lg:w-[4.5rem]' : 'lg:w-64',
        )}
      >
        <div className="flex h-14 items-center gap-2.5 border-b border-ink-800/70 px-4">
          <button className="flex items-center gap-2.5" onClick={() => navigate('/')} aria-label="RepoPilot home">
            <Icon name="logo" size={28} />
            {!collapsed && (
              <span className="flex flex-col leading-none">
                <span className="text-sm font-semibold tracking-tight text-ink-50">RepoPilot</span>
                <span className="mt-0.5 text-[0.6rem] uppercase tracking-[0.16em] text-ink-500">codebase intelligence</span>
              </span>
            )}
          </button>
          <button className="ml-auto hidden text-ink-500 hover:text-ink-200 lg:block" onClick={() => setCollapsed((c) => !c)} aria-label="Toggle sidebar">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d={collapsed ? 'm9 6 6 6-6 6' : 'm15 6-6 6 6 6'} />
            </svg>
          </button>
        </div>

        <div className="px-3 py-3">
          <button onClick={onOpenPalette} className={cx('btn w-full justify-start gap-2 text-ink-400', collapsed && 'lg:justify-center lg:px-0')}>
            <Icon name="search" size={14} />
            {!collapsed && (
              <>
                <span className="text-xs">Search or jump…</span>
                <span className="ml-auto flex items-center gap-0.5">
                  <kbd className="kbd">⌘</kbd>
                  <kbd className="kbd">K</kbd>
                </span>
              </>
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 pb-3" aria-label="Main">
          {activeProject ? (
            <>
              <div className={cx('mb-1 px-2', collapsed && 'lg:hidden')}>
                <p className="truncate text-2xs font-semibold uppercase tracking-widest text-ink-500">Project</p>
                <NavLink to={`/projects/${activeProject.id}`} className="mt-1 flex items-center gap-1.5 text-xs font-medium text-ink-200 hover:text-accent-200">
                  <span className="truncate">{activeProject.name}</span>
                </NavLink>
              </div>
              <div className="space-y-0.5">
                {NAV_ITEMS.slice(1).map((item) => (
                  <NavLink
                    key={item.to}
                    to={`/projects/${activeProject.id}/${item.to}`}
                    className={({ isActive }) => cx('nav-link', isActive && 'nav-link-active', collapsed && 'lg:justify-center lg:px-0')}
                    title={collapsed ? item.label : undefined}
                  >
                    <Icon name={item.icon} size={16} />
                    {!collapsed && <span>{item.label}</span>}
                  </NavLink>
                ))}
              </div>
            </>
          ) : (
            <>
              <p className={cx('mb-1 px-2 text-2xs font-semibold uppercase tracking-widest text-ink-500', collapsed && 'lg:hidden')}>Workspace</p>
              <NavLink to="/" end className={({ isActive }) => cx('nav-link', isActive && 'nav-link-active', collapsed && 'lg:justify-center lg:px-0')}>
                <Icon name="grid" size={16} />
                {!collapsed && <span>Projects</span>}
              </NavLink>
              <NavLink to="/activity" className={({ isActive }) => cx('nav-link', isActive && 'nav-link-active', collapsed && 'lg:justify-center lg:px-0')}>
                <Icon name="clock" size={16} />
                {!collapsed && <span>Activity</span>}
              </NavLink>
              <NavLink to="/settings" className={({ isActive }) => cx('nav-link', isActive && 'nav-link-active', collapsed && 'lg:justify-center lg:px-0')}>
                <Icon name="gear" size={16} />
                {!collapsed && <span>Settings</span>}
              </NavLink>
            </>
          )}

          {!collapsed && (
            <div className="mt-6">
              <p className="mb-1 px-2 text-2xs font-semibold uppercase tracking-widest text-ink-500">Projects</p>
              <div className="max-h-64 space-y-0.5 overflow-y-auto pr-1">
                {projects.slice(0, 12).map((project) => (
                  <button
                    key={project.id}
                    onClick={() => navigate(`/projects/${project.id}`)}
                    className={cx(
                      'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors',
                      project.id === params.projectId ? 'bg-ink-800/80 text-ink-100' : 'text-ink-400 hover:bg-ink-800/50 hover:text-ink-200',
                    )}
                  >
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: project.lastAnalysis?.status === 'failed' ? '#f43f5e' : '#00c2a8' }} />
                    <span className="truncate">{project.name}</span>
                    <span className="ml-auto shrink-0 font-mono text-2xs text-ink-600">{project.fileCount || '—'}</span>
                  </button>
                ))}
                {projects.length === 0 && <p className="px-2.5 py-2 text-2xs text-ink-600">No projects imported yet.</p>}
              </div>
              <button onClick={() => navigate('/import')} className="mt-2 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-accent-300 hover:bg-accent-500/10">
                <Icon name="plus" size={14} />
                Import project
              </button>
            </div>
          )}
        </nav>

        <div className="border-t border-ink-800/70 px-4 py-3">
          {collapsed ? (
            <div className="flex justify-center">{healthBadge}</div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                {healthBadge}
                <button onClick={onRefreshProjects} className="text-2xs text-ink-500 hover:text-ink-200">
                  refresh
                </button>
              </div>
              <div className="rounded-lg border border-ink-800 bg-ink-900/70 p-2">
                <p className="text-2xs uppercase tracking-widest text-ink-500">Latest analysis</p>
                {activeAnalysis ? (
                  <button className="mt-1 block w-full text-left" onClick={() => navigate(`/projects/${activeAnalysis.projectId}/quality`)}>
                    <div className="flex items-center gap-1.5">
                      <Badge tone={statusTone(activeAnalysis.status)}>{activeAnalysis.status}</Badge>
                      {activeAnalysis.qualityScore !== null && <span className="font-mono text-2xs text-ink-300">{activeAnalysis.qualityScore}/100</span>}
                    </div>
                    <p className="mt-1 truncate text-2xs text-ink-400">
                      {activeAnalysis.projectName ?? 'project'} · {relativeTime(activeAnalysis.finishedAt ?? activeAnalysis.createdAt)}
                    </p>
                  </button>
                ) : (
                  <p className="mt-1 text-2xs text-ink-600">Nothing analysed yet.</p>
                )}
              </div>
              <button className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-2xs text-ink-500 hover:text-ink-300" onClick={() => setRecentOpen((v) => !v)}>
                <span>Recent runs</span>
                <span className={cx('transition-transform', recentOpen && 'rotate-90')}>
                  <Icon name="chevron" size={12} />
                </span>
              </button>
              {recentOpen && (
                <div className="space-y-1">
                  {recent.slice(0, 5).map((analysis) => (
                    <button
                      key={analysis.id}
                      onClick={() => navigate(`/projects/${analysis.projectId}/quality?analysis=${analysis.id}`)}
                      className="flex w-full items-center justify-between rounded px-1 py-1 text-2xs text-ink-400 hover:bg-ink-800/60 hover:text-ink-200"
                    >
                      <span className="truncate">{analysis.projectName ?? analysis.projectId.slice(0, 6)}</span>
                      <span className="font-mono text-ink-600">{analysis.qualityScore ?? '—'}</span>
                    </button>
                  ))}
                  {recent.length === 0 && <p className="px-1 text-2xs text-ink-600">No runs yet.</p>}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      {mobileOpen && <button className="fixed inset-0 z-30 bg-black/60 lg:hidden" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-ink-800/80 bg-ink-950/80 px-4 backdrop-blur-md lg:px-6">
          <button className="btn btn-ghost px-2 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Icon name="menu" size={18} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-xs text-ink-500">
              <NavLink to="/" className="hover:text-ink-300">
                Workspace
              </NavLink>
              {activeProject && (
                <>
                  <span>/</span>
                  <span className="truncate font-medium text-ink-200">{activeProject.name}</span>
                  {activeProject.primaryLanguage && (
                    <Badge tone="muted" className="hidden sm:inline-flex">
                      {activeProject.primaryLanguage}
                    </Badge>
                  )}
                </>
              )}
            </div>
          </div>
          <button onClick={onOpenPalette} className="btn btn-ghost hidden items-center gap-2 px-2 text-ink-400 sm:flex">
            <Icon name="search" size={14} />
            <kbd className="kbd">⌘K</kbd>
          </button>
          <NavLink to="/import" className="btn btn-primary">
            <Icon name="plus" size={14} />
            <span className="hidden sm:inline">Import</span>
          </NavLink>
        </header>
        <main className="min-w-0 flex-1 px-4 py-5 lg:px-6">{children}</main>
      </div>
    </div>
  );
}

export function ProjectHeaderMeta({ project, analysis }: { project: Project; analysis: AnalysisSummary | null }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-ink-500">
      <span className="flex items-center gap-1">
        <span className="uppercase tracking-widest">source</span>
        <span className="text-ink-300">{project.sourceType}</span>
      </span>
      {project.snapshot && (
        <span>
          <span className="uppercase tracking-widest">snapshot</span> <span className="text-ink-300">{project.snapshot.files} files · {formatBytes(project.snapshot.bytes)}</span>
        </span>
      )}
      {analysis?.finishedAt && (
        <span>
          <span className="uppercase tracking-widest">analysed</span> <span className="text-ink-300">{relativeTime(analysis.finishedAt)}</span>
        </span>
      )}
    </div>
  );
}
