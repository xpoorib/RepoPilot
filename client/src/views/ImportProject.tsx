import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useWorkspace } from '../hooks/useWorkspace';
import { cx, formatBytes, relativeTime } from '../lib/utils';
import { Badge, Spinner } from '../components/primitives';
import { Icon } from '../components/AppShell';
import type { AnalysisProfile, ProjectSettings } from '../lib/types';

type Mode = 'zip' | 'folder' | 'github';

interface GithubRepo {
  fullName: string;
  private: boolean;
  description: string | null;
  defaultBranch: string;
  updatedAt: string;
  language: string | null;
  stars: number;
}

export function ImportProject() {
  const { meta, showToast, refreshProjects, refreshStats } = useWorkspace();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialMode = (searchParams.get('mode') as Mode) || 'github';
  const [mode, setMode] = useState<Mode>(['zip', 'folder', 'github'].includes(initialMode) ? initialMode : 'github');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [profile, setProfile] = useState('default');

  // ZIP
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Folder
  const [listing, setListing] = useState<{ path: string; parent: string | null; roots: string[]; entries: Array<{ name: string; path: string; hasPackageJson: boolean }> } | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);

  // GitHub
  const [repoInput, setRepoInput] = useState('');
  const [ref, setRef] = useState('');
  const [github, setGithub] = useState<{ oauthEnabled: boolean; connected: boolean; login: string | null } | null>(null);
  const [repos, setRepos] = useState<GithubRepo[]>([]);
  const [repoFilter, setRepoFilter] = useState('');
  const [loadingRepos, setLoadingRepos] = useState(false);

  const profiles: AnalysisProfile[] = meta?.profiles ?? [];
  const settings: Partial<ProjectSettings> = { profile };

  useEffect(() => {
    api.github.status().then(setGithub).catch(() => setGithub({ oauthEnabled: false, connected: false, login: null }));
  }, []);

  useEffect(() => {
    if (mode !== 'folder' || listing || !meta?.import.folderImportEnabled) return;
    setFolderBusy(true);
    api.fs
      .list()
      .then(setListing)
      .catch((err) => setError(err.message))
      .finally(() => setFolderBusy(false));
  }, [mode, listing, meta]);

  useEffect(() => {
    if (mode !== 'github' || !github?.connected || repos.length > 0) return;
    setLoadingRepos(true);
    api.github
      .repos()
      .then((result) => setRepos(result.repos))
      .catch((err) => setError(err.message))
      .finally(() => setLoadingRepos(false));
  }, [mode, github, repos.length]);

  const connectGithub = async () => {
    try {
      const { url } = await api.github.authorize('/import?mode=github');
      window.location.href = url;
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const finish = useCallback(
    async (projectId: string, analysisId: string, files: number, warnings: string[]) => {
      setImportWarnings(warnings);
      showToast(`Imported ${files} files — analysis queued`, 'success');
      await refreshProjects();
      await refreshStats();
      navigate(`/projects/${projectId}?analysis=${analysisId}`);
    },
    [navigate, refreshProjects, refreshStats, showToast],
  );

  const submitZip = async () => {
    if (!zipFile) {
      setError('Choose a ZIP archive first');
      return;
    }
    if (zipFile.size > 320 * 1024 * 1024) {
      setError('Archive is larger than the 300 MB import limit');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.projects.uploadZip(zipFile, { name: name || zipFile.name.replace(/\.zip$/i, ''), settings });
      await finish(result.projectId, result.analysisId, result.files, result.warnings ?? []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitFolder = async (path: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.projects.create({ sourceType: 'folder', folderPath: path, name: name || path.split('/').pop(), settings });
      await finish(result.project.id, result.analysis.id, result.import.files, result.import.warnings);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitGithub = async () => {
    if (!repoInput.trim()) {
      setError('Enter a repository as owner/repo or paste a GitHub URL');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.projects.create({ sourceType: 'github', repo: repoInput.trim(), ref: ref.trim() || undefined, name: name || undefined, settings });
      await finish(result.project.id, result.analysis.id, result.import.files, result.import.warnings);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const filteredRepos = useMemo(() => {
    const q = repoFilter.toLowerCase();
    return repos.filter((r) => !q || r.fullName.toLowerCase().includes(q));
  }, [repos, repoFilter]);

  const modes: Array<{ id: Mode; label: string; hint: string; available: boolean }> = [
    { id: 'github', label: 'GitHub', hint: 'Public or private repositories', available: true },
    { id: 'zip', label: 'ZIP archive', hint: 'Upload a project archive', available: true },
    { id: 'folder', label: 'Local folder', hint: 'Server-side directory', available: meta?.import.folderImportEnabled ?? true },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink-50">Import a project</h1>
        <p className="mt-1 text-sm text-ink-400">
          Source code is read as text only. RepoPilot never installs dependencies, runs scripts or executes imported code. Environment files and secrets are
          excluded by default.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {modes.map((option) => (
          <button
            key={option.id}
            onClick={() => option.available && setMode(option.id)}
            disabled={!option.available}
            className={cx(
              'panel flex flex-col items-start gap-1 p-4 text-left transition-colors',
              mode === option.id ? 'border-accent-500/50 shadow-glow' : 'hover:border-ink-600',
              !option.available && 'opacity-40',
            )}
          >
            <div className="flex w-full items-center gap-2">
              <span className={cx('text-sm font-semibold', mode === option.id ? 'text-accent-200' : 'text-ink-100')}>{option.label}</span>
              {mode === option.id && <Badge tone="accent">selected</Badge>}
            </div>
            <span className="text-2xs text-ink-500">{option.hint}</span>
          </button>
        ))}
      </div>

      <div className="panel p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="project-name">
              Project name <span className="font-normal normal-case tracking-normal text-ink-600">(optional)</span>
            </label>
            <input id="project-name" className="input" placeholder="Auto-detected from the source" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="profile">
              Analysis profile
            </label>
            <select id="profile" className="input" value={profile} onChange={(event) => setProfile(event.target.value)}>
              {profiles.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} — {item.description}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-5">
          {mode === 'zip' && (
            <div className="space-y-3">
              <div
                className={cx(
                  'flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors',
                  dragging ? 'border-accent-400/70 bg-accent-500/5' : 'border-ink-700 hover:border-ink-600',
                )}
                onClick={() => inputRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  const file = event.dataTransfer.files[0];
                  if (file) {
                    if (!file.name.toLowerCase().endsWith('.zip')) {
                      setError('Only .zip archives are supported');
                      return;
                    }
                    setZipFile(file);
                    setError(null);
                  }
                }}
              >
                <input
                  ref={inputRef}
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) {
                      setZipFile(file);
                      setError(null);
                    }
                  }}
                />
                <p className="text-sm font-medium text-ink-100">{zipFile ? zipFile.name : 'Drop a .zip here or click to browse'}</p>
                <p className="mt-1 text-xs text-ink-500">{zipFile ? formatBytes(zipFile.size) : `Maximum ${formatBytes(meta?.import.maxZipBytes ?? 300 * 1024 * 1024)} · path traversal and symlinks are rejected`}</p>
              </div>
              <div className="flex justify-end">
                <button className="btn btn-primary" onClick={() => void submitZip()} disabled={busy || !zipFile}>
                  {busy ? <Spinner size={14} /> : null}
                  {busy ? 'Uploading & queuing…' : 'Import archive'}
                </button>
              </div>
            </div>
          )}

          {mode === 'folder' && (
            <div className="space-y-3">
              {folderBusy && <p className="text-xs text-ink-400">Reading allowed import roots…</p>}
              {listing && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <button className="btn px-2 py-1 text-xs" disabled={!listing.parent} onClick={() => listing.parent && api.fs.list(listing.parent).then(setListing)}>
                      ↑ Up
                    </button>
                    <code className="flex-1 truncate rounded border border-ink-700 bg-ink-950/70 px-2 py-1 font-mono text-2xs text-ink-300">{listing.path}</code>
                    <button className="btn btn-primary px-2 py-1 text-xs" disabled={busy} onClick={() => void submitFolder(listing.path)}>
                      {busy ? 'Importing…' : 'Import this folder'}
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto rounded-lg border border-ink-700/70">
                    {listing.entries.length === 0 && <p className="p-4 text-xs text-ink-500">No subdirectories here. You can import the current folder directly.</p>}
                    {listing.entries.map((entry) => (
                      <div key={entry.path} className="flex items-center gap-2 border-b border-ink-800/60 px-3 py-2 text-xs last:border-0 hover:bg-ink-800/40">
                        <button className="flex flex-1 items-center gap-2 text-left" onClick={() => api.fs.list(entry.path).then(setListing).catch((err) => setError(err.message))}>
                          <span className="text-ink-500">▸</span>
                          <span className="text-ink-200">{entry.name}</span>
                          {entry.hasPackageJson && <Badge tone="accent">project</Badge>}
                        </button>
                        <button className="btn btn-ghost px-2 py-0.5 text-2xs" onClick={() => void submitFolder(entry.path)} disabled={busy}>
                          Import
                        </button>
                      </div>
                    ))}
                  </div>
                  <p className="text-2xs text-ink-500">
                    Allowed roots: <span className="font-mono">{listing.roots.join(', ')}</span>. Symlinks are resolved before access and paths outside these roots are refused.
                  </p>
                </>
              )}
            </div>
          )}

          {mode === 'github' && (
            <div className="space-y-3">
              {github && !github.oauthEnabled && (
                <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/5 px-3 py-2 text-xs text-yellow-200/90">
                  GitHub OAuth is not configured on this server. Public repositories can still be imported by URL; to enable private repositories set{' '}
                  <code className="font-mono">GITHUB_CLIENT_ID</code> and <code className="font-mono">GITHUB_CLIENT_SECRET</code>.
                </div>
              )}
              {github?.oauthEnabled && !github.connected && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-700 bg-ink-900/60 px-3 py-2">
                  <p className="text-xs text-ink-300">Connect GitHub to browse and import your private repositories.</p>
                  <button className="btn btn-primary px-2 py-1 text-xs" onClick={() => void connectGithub()}>
                    Connect GitHub
                  </button>
                </div>
              )}
              {github?.connected && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2">
                  <p className="text-xs text-emerald-200">
                    Connected as <span className="font-semibold">@{github.login}</span> — tokens stay on the server.
                  </p>
                  <button
                    className="btn px-2 py-1 text-2xs"
                    onClick={async () => {
                      await api.github.disconnect().catch(() => undefined);
                      setGithub({ oauthEnabled: Boolean(github.oauthEnabled), connected: false, login: null });
                      setRepos([]);
                    }}
                  >
                    Disconnect
                  </button>
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                <input
                  className="input font-mono text-xs"
                  placeholder="owner/repo or https://github.com/owner/repo"
                  value={repoInput}
                  onChange={(event) => setRepoInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void submitGithub();
                  }}
                />
                <input className="input w-32 font-mono text-xs" placeholder="branch/tag" value={ref} onChange={(event) => setRef(event.target.value)} />
                <button className="btn btn-primary" onClick={() => void submitGithub()} disabled={busy}>
                  {busy ? <Spinner size={14} /> : null}
                  {busy ? 'Downloading…' : 'Import'}
                </button>
              </div>

              {github?.connected && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <input className="input py-1.5 text-xs" placeholder="Filter your repositories…" value={repoFilter} onChange={(event) => setRepoFilter(event.target.value)} />
                    {loadingRepos && <Spinner size={14} />}
                  </div>
                  <div className="max-h-64 divide-y divide-ink-800/60 overflow-y-auto rounded-lg border border-ink-700/70">
                    {filteredRepos.map((repo) => (
                      <button
                        key={repo.fullName}
                        className="flex w-full items-center gap-3 px-3 py-2 text-left text-xs hover:bg-ink-800/40"
                        onClick={() => {
                          setRepoInput(repo.fullName);
                          setRef(repo.defaultBranch);
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-ink-200">
                            {repo.fullName} {repo.private && <Badge tone="muted">private</Badge>}
                          </p>
                          <p className="truncate text-2xs text-ink-500">{repo.description ?? 'No description'} · updated {relativeTime(repo.updatedAt)}</p>
                        </div>
                        <span className="font-mono text-2xs text-ink-600">{repo.language ?? ''}</span>
                      </button>
                    ))}
                    {!loadingRepos && filteredRepos.length === 0 && <p className="p-3 text-xs text-ink-500">No repositories found.</p>}
                  </div>
                </div>
              )}
              <p className="text-2xs text-ink-500">
                Downloads go through the server: only api.github.com and codeload.github.com are contacted. Archive size, entry count and compression ratio are
                bounded. Private repository access requires OAuth.
              </p>
            </div>
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200" role="alert">
            {error}
          </div>
        )}
        {importWarnings.length > 0 && (
          <div className="mt-4 rounded-lg border border-yellow-500/30 bg-yellow-500/5 px-3 py-2 text-xs text-yellow-100">
            <p className="font-medium">Import warnings ({importWarnings.length})</p>
            <ul className="mt-1 list-inside list-disc space-y-0.5 text-2xs text-yellow-200/80">
              {importWarnings.slice(0, 6).map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="panel p-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-ink-200">
          <Icon name="shield" size={14} /> What this analysis does and does not do
        </div>
        <div className="mt-2 grid gap-3 text-2xs leading-relaxed text-ink-400 sm:grid-cols-2">
          <ul className="list-inside list-disc space-y-1">
            <li>Parses TypeScript, TSX, JavaScript, JSX, Python and Go with tree-sitter grammars.</li>
            <li>Resolves relative imports, tsconfig path aliases, workspace packages, Python packages and Go module paths.</li>
            <li>Detects cycles, duplicates, unused modules, complexity and documentation gaps.</li>
          </ul>
          <ul className="list-inside list-disc space-y-1">
            <li>Never executes, installs or evaluates imported code.</li>
            <li>Skips env files, keys, lockfiles, binaries, build output and node_modules by default.</li>
            <li>Rules that rely on heuristics are labelled “heuristic” wherever they appear.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
