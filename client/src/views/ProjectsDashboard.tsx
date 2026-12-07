import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useWorkspace } from '../hooks/useWorkspace';
import { api } from '../lib/api';
import type { Project } from '../lib/types';
import { cx, formatBytes, formatNumber, gradeColor, relativeTime } from '../lib/utils';
import { Badge, EmptyState, ScoreRing, Skeleton, StatCard } from '../components/primitives';
import { Icon } from '../components/AppShell';

function ProjectCard({ project, onDelete, busy }: { project: Project; onDelete: (p: Project) => void; busy: boolean }) {
  const navigate = useNavigate();
  const status = project.lastAnalysis?.status;
  const score = project.lastAnalysis?.qualityScore ?? null;
  const grade = score === null ? '—' : score >= 90 ? 'A' : score >= 78 ? 'B' : score >= 65 ? 'C' : score >= 50 ? 'D' : 'F';

  return (
    <div
      className="panel group relative flex cursor-pointer flex-col overflow-hidden p-4 transition-colors hover:border-ink-600"
      onClick={() => navigate(`/projects/${project.id}`)}
      role="link"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter') navigate(`/projects/${project.id}`);
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold text-ink-50">{project.name}</h3>
            {status === 'running' && (
              <Badge tone="accent">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-300" /> analysing
              </Badge>
            )}
            {status === 'failed' && <Badge tone="danger">failed</Badge>}
            {status === 'completed' && <Badge tone="muted">{project.settings.profile}</Badge>}
          </div>
          <p className="mt-0.5 truncate font-mono text-2xs text-ink-500">
            {project.sourceType === 'github' ? project.sourceRef : project.sourceType === 'folder' ? project.sourceRef : project.sourceRef}
          </p>
        </div>
        {score !== null ? <ScoreRing score={score} grade={grade} size={48} /> : <div className="flex h-12 w-12 items-center justify-center rounded-full border border-dashed border-ink-700 text-2xs text-ink-600">n/a</div>}
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 text-2xs">
        <div>
          <p className="stat-label">Files</p>
          <p className="font-mono text-sm text-ink-100">{formatNumber(project.fileCount || project.snapshot?.files || 0)}</p>
        </div>
        <div>
          <p className="stat-label">Findings</p>
          <p className="font-mono text-sm text-ink-100">{project.lastAnalysis?.findings ?? '—'}</p>
        </div>
        <div>
          <p className="stat-label">Size</p>
          <p className="font-mono text-sm text-ink-100">{project.snapshot ? formatBytes(project.snapshot.bytes) : '—'}</p>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-ink-800/70 pt-2.5 text-2xs text-ink-500">
        <span>{project.primaryLanguage ? `${project.primaryLanguage} · ` : ''}{relativeTime(project.lastAnalysis?.finishedAt ?? project.updatedAt)}</span>
        <span className="flex items-center gap-1.5 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            className="rounded p-1 text-ink-400 hover:bg-ink-800 hover:text-ink-100 disabled:opacity-40"
            onClick={(event) => {
              event.stopPropagation();
              void api.projects.analyze(project.id, { incremental: true }).catch(() => undefined);
            }}
            disabled={busy}
            title="Re-analyse incrementally"
          >
            <Icon name="clock" size={13} />
          </button>
          <button
            className="rounded p-1 text-ink-400 hover:bg-rose-500/10 hover:text-rose-300"
            onClick={(event) => {
              event.stopPropagation();
              onDelete(project);
            }}
            title="Delete project"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" />
            </svg>
          </button>
        </span>
      </div>
    </div>
  );
}

export function ProjectsDashboard() {
  const { projects, stats, loading, showToast, refreshProjects, refreshStats } = useWorkspace();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'recent' | 'quality' | 'files' | 'name'>('recent');
  const [confirming, setConfirming] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = projects.filter((p) => !q || `${p.name} ${p.sourceRef} ${p.primaryLanguage ?? ''}`.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      switch (sort) {
        case 'quality':
          return (b.lastAnalysis?.qualityScore ?? -1) - (a.lastAnalysis?.qualityScore ?? -1);
        case 'files':
          return (b.fileCount || 0) - (a.fileCount || 0);
        case 'name':
          return a.name.localeCompare(b.name);
        default:
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      }
    });
  }, [projects, query, sort]);

  const busyIds = useMemo(() => new Set(projects.filter((p) => p.lastAnalysis?.status === 'running' || p.lastAnalysis?.status === 'queued').map((p) => p.id)), [projects]);

  const languages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const project of projects) if (project.primaryLanguage) counts.set(project.primaryLanguage, (counts.get(project.primaryLanguage) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [projects]);

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border border-ink-700/70 bg-gradient-to-br from-ink-900/90 via-ink-900/60 to-ink-950/80 p-6">
        <div className="absolute -right-20 -top-24 h-64 w-64 rounded-full bg-accent-500/10 blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-xl">
            <p className="text-2xs font-semibold uppercase tracking-[0.22em] text-accent-300">Codebase intelligence</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink-50">Understand any repository in minutes</h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-400">
              Import a ZIP, a local folder or a GitHub repository. RepoPilot parses the code with tree-sitter, resolves imports statically, and maps
              dependencies, architecture and risk — without ever executing the project.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/import" className="btn btn-primary">
                <Icon name="plus" size={14} /> Import project
              </Link>
              <Link to="/activity" className="btn">
                <Icon name="clock" size={14} /> View analysis history
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Projects" value={stats?.projects ?? projects.length} />
            <StatCard label="Analyses" value={stats?.analyses ?? 0} hint={`${stats?.completedAnalyses ?? 0} completed`} />
            <StatCard label="Files mapped" value={formatNumber(stats?.filesAnalyzed ?? 0)} />
            <StatCard
              label="Avg quality"
              value={stats?.averageQuality !== null && stats?.averageQuality !== undefined ? `${stats.averageQuality}` : '—'}
              hint="out of 100"
              accent={stats?.averageQuality ? gradeColor(stats.averageQuality >= 90 ? 'A' : stats.averageQuality >= 78 ? 'B' : stats.averageQuality >= 65 ? 'C' : stats.averageQuality >= 50 ? 'D' : 'F') : undefined}
            />
          </div>
        </div>
        {languages.length > 0 && (
          <div className="relative mt-5 flex flex-wrap items-center gap-2 border-t border-ink-800/70 pt-3 text-2xs text-ink-500">
            <span className="uppercase tracking-widest">Workspace languages</span>
            {languages.map(([language, count]) => (
              <span key={language} className="chip">
                {language} <span className="font-mono text-ink-500">{count}</span>
              </span>
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-ink-100">Your projects</h2>
          <span className="font-mono text-2xs text-ink-500">{filtered.length}</span>
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-500">
                <Icon name="search" size={13} />
              </span>
              <input
                className="input w-52 py-1.5 pl-8 text-xs"
                placeholder="Filter projects…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Filter projects"
              />
            </div>
            <select className="input w-auto py-1.5 text-xs" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} aria-label="Sort projects">
              <option value="recent">Recently updated</option>
              <option value="quality">Best quality</option>
              <option value="files">Largest</option>
              <option value="name">Name</option>
            </select>
            <button className="btn px-2 py-1.5 text-xs" onClick={() => { void refreshProjects(); void refreshStats(); }} title="Refresh">
              ↻
            </button>
          </div>
        </div>

        {loading && projects.length === 0 ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="panel p-4">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="mt-2 h-3 w-48" />
                <Skeleton className="mt-6 h-12 w-full" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Icon name="grid" size={20} />}
            title={projects.length === 0 ? 'No projects yet' : 'No projects match that filter'}
            description={
              projects.length === 0
                ? 'Import a repository to generate a dependency graph, architecture map, quality report and documentation drafts.'
                : 'Try a different search term, or clear the filter.'
            }
            action={
              projects.length === 0 ? (
                <Link to="/import" className="btn btn-primary">
                  Import your first project
                </Link>
              ) : (
                <button className="btn" onClick={() => setQuery('')}>
                  Clear filter
                </button>
              )
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filtered.map((project) => (
              <ProjectCard key={project.id} project={project} busy={busyIds.has(project.id)} onDelete={setConfirming} />
            ))}
          </div>
        )}
      </section>

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => setConfirming(null)}>
          <div className="panel w-full max-w-sm p-5" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-sm font-semibold text-ink-50">Delete {confirming.name}?</h3>
            <p className="mt-2 text-xs leading-relaxed text-ink-400">
              This removes the project, its stored source snapshot and every analysis in its history. This cannot be undone.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button className="btn" onClick={() => setConfirming(null)}>
                Cancel
              </button>
              <button
                className={cx('btn btn-danger')}
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true);
                  try {
                    await api.projects.remove(confirming.id);
                    showToast(`Deleted ${confirming.name}`, 'success');
                    setConfirming(null);
                    await refreshProjects();
                    await refreshStats();
                  } catch (err) {
                    showToast((err as Error).message, 'error');
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                {deleting ? 'Deleting…' : 'Delete project'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
