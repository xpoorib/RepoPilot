import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useWorkspace } from '../hooks/useWorkspace';
import { cx } from '../lib/utils';
import { Badge, SectionHeader, Spinner } from '../components/primitives';
import type { AnalysisProfile } from '../lib/types';
import { Icon } from '../components/AppShell';

export function GlobalSettings() {
  const { meta, showToast } = useWorkspace();
  const [health, setHealth] = useState<{ version: string; treeSitter: boolean; uptimeSeconds: number } | null>(null);
  const [github, setGithub] = useState<{ oauthEnabled: boolean; connected: boolean; login: string | null } | null>(null);
  const [profiles, setProfiles] = useState<AnalysisProfile[]>([]);
  const [newProfile, setNewProfile] = useState({ name: '', description: '', disabledRules: [] as string[] });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
    api.github.status().then(setGithub).catch(() => setGithub(null));
    api.profiles.list().then((result) => setProfiles(result.profiles)).catch(() => setProfiles([]));
  }, []);

  const createProfile = async () => {
    if (!newProfile.name.trim()) {
      showToast('Profile name is required', 'error');
      return;
    }
    setBusy(true);
    try {
      const result = await api.profiles.create({
        name: newProfile.name.trim(),
        description: newProfile.description.trim() || undefined,
        disabledRules: newProfile.disabledRules,
      });
      setProfiles((current) => [...current, result.profile]);
      setNewProfile({ name: '', description: '', disabledRules: [] });
      showToast('Profile created', 'success');
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink-50">Workspace settings</h1>
        <p className="mt-1 text-sm text-ink-400">Server capabilities, integrations and analysis profiles shared by every project.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <SectionHeader title="Engine" subtitle="Static analysis runtime." />
          <dl className="space-y-2 text-xs">
            {[
              ['Version', health?.version ?? meta?.version ?? '—'],
              ['Tree-sitter', health?.treeSitter ? 'available (TS, Python, Go, TSX)' : 'unavailable — regex fallback'],
              ['Uptime', health ? `${Math.floor(health.uptimeSeconds / 60)}m ${health.uptimeSeconds % 60}s` : '—'],
              ['Parsed languages', meta?.capabilities.parsedLanguages.join(', ') ?? '—'],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-ink-500">{label}</dt>
                <dd className="max-w-[60%] text-right text-2xs text-ink-200">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 rounded-lg border border-ink-800 bg-ink-950/50 p-2 text-2xs leading-relaxed text-ink-500">
            <Icon name="shield" size={12} /> {meta?.capabilities.analysis ?? 'Static only.'}
          </div>
        </div>

        <div className="panel p-4">
          <SectionHeader title="GitHub integration" subtitle="OAuth keeps tokens server-side, in memory, for 30 days." />
          <div className="flex items-center gap-2">
            <Badge tone={github?.connected ? 'success' : github?.oauthEnabled ? 'warning' : 'muted'}>
              {github?.connected ? `connected as @${github.login}` : github?.oauthEnabled ? 'configured, not connected' : 'not configured'}
            </Badge>
            {github?.connected ? (
              <button
                className="btn px-2 py-1 text-2xs"
                onClick={async () => {
                  await api.github.disconnect().catch(() => undefined);
                  setGithub((current) => (current ? { ...current, connected: false, login: null } : current));
                  showToast('GitHub disconnected', 'info');
                }}
              >
                Disconnect
              </button>
            ) : github?.oauthEnabled ? (
              <button
                className="btn btn-primary px-2 py-1 text-2xs"
                onClick={async () => {
                  const { url } = await api.github.authorize('/settings');
                  window.location.href = url;
                }}
              >
                Connect GitHub
              </button>
            ) : null}
          </div>
          <p className="mt-2 text-2xs leading-relaxed text-ink-500">
            Set <code className="font-mono text-ink-400">GITHUB_CLIENT_ID</code>, <code className="font-mono text-ink-400">GITHUB_CLIENT_SECRET</code> and{' '}
            <code className="font-mono text-ink-400">PUBLIC_URL</code> to enable OAuth. Public repositories import without it.
          </p>
          <div className="mt-3 border-t border-ink-800/70 pt-3">
            <p className="stat-label mb-1">Import roots (folder imports)</p>
            <div className="flex flex-wrap gap-1">
              {meta?.import.allowedRoots.map((root) => (
                <span key={root} className="chip font-mono text-[0.6rem]">
                  {root}
                </span>
              ))}
            </div>
            <p className="mt-1.5 text-2xs text-ink-500">
              Folder import is {meta?.import.folderImportEnabled ? 'enabled' : 'disabled'} on this server. The RepoPilot source tree itself cannot be imported.
            </p>
          </div>
        </div>
      </div>

      <div className="panel p-4">
        <SectionHeader title="Analysis profiles" subtitle="Reusable rule sets for different review contexts." />
        <div className="grid gap-2 sm:grid-cols-2">
          {profiles.map((profile) => (
            <div key={profile.id} className="rounded-lg border border-ink-800 bg-ink-900/50 p-3">
              <div className="flex items-center gap-2">
                <p className="text-xs font-medium text-ink-100">{profile.name}</p>
                {['default', 'strict', 'fast', 'security'].includes(profile.id) && <Badge tone="muted">built-in</Badge>}
                {!['default', 'strict', 'fast', 'security'].includes(profile.id) && (
                  <button
                    className="ml-auto text-2xs text-rose-300 hover:text-rose-200"
                    onClick={async () => {
                      try {
                        await api.profiles.remove(profile.id);
                        setProfiles((current) => current.filter((p) => p.id !== profile.id));
                        showToast('Profile deleted', 'success');
                      } catch (err) {
                        showToast((err as Error).message, 'error');
                      }
                    }}
                  >
                    delete
                  </button>
                )}
              </div>
              <p className="mt-0.5 text-2xs leading-relaxed text-ink-500">{profile.description}</p>
              {profile.disabledRules.length > 0 && <p className="mt-1 text-[0.6rem] text-ink-600">{profile.disabledRules.length} rules disabled</p>}
            </div>
          ))}
        </div>

        <div className="mt-4 rounded-lg border border-dashed border-ink-700 p-3">
          <p className="text-xs font-medium text-ink-100">Create a profile</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <input className="input py-1.5 text-xs" placeholder="Profile name" value={newProfile.name} onChange={(event) => setNewProfile({ ...newProfile, name: event.target.value })} />
            <input className="input py-1.5 text-xs" placeholder="Short description" value={newProfile.description} onChange={(event) => setNewProfile({ ...newProfile, description: event.target.value })} />
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {(meta?.rules ?? []).map((rule) => (
              <button
                key={rule.id}
                className={cx('chip text-[0.6rem]', newProfile.disabledRules.includes(rule.id) ? 'border-rose-500/40 bg-rose-500/10 text-rose-300' : 'hover:border-ink-500')}
                onClick={() =>
                  setNewProfile((current) => ({
                    ...current,
                    disabledRules: current.disabledRules.includes(rule.id) ? current.disabledRules.filter((id) => id !== rule.id) : [...current.disabledRules, rule.id],
                  }))
                }
              >
                {rule.title}
              </button>
            ))}
          </div>
          <button className="btn btn-primary mt-2 px-2 py-1 text-2xs" onClick={() => void createProfile()} disabled={busy}>
            {busy ? <Spinner size={12} /> : null} Create profile
          </button>
        </div>
      </div>

      <div className="panel p-4">
        <SectionHeader title="Keyboard shortcuts" subtitle="Press ⌘/Ctrl + K anywhere to open the command palette." />
        <div className="grid gap-1.5 sm:grid-cols-2">
          {[
            ['⌘ K', 'Open command palette'],
            ['g then p', 'Go to projects'],
            ['g then i', 'Import project'],
            ['g then e', 'Explorer (current project)'],
            ['g then d', 'Dependency graph'],
            ['g then q', 'Quality report'],
            ['↑ ↓', 'Move through palette results'],
            ['↵', 'Run highlighted command'],
            ['esc', 'Close palette'],
          ].map(([keys, description]) => (
            <div key={keys} className="flex items-center justify-between rounded border border-ink-800/70 px-2 py-1">
              <span className="text-2xs text-ink-400">{description}</span>
              <kbd className="kbd">{keys}</kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
