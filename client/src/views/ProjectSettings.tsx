import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useProjectOutlet } from './AnalysisGate';
import { api } from '../lib/api';
import { useWorkspace } from '../hooks/useWorkspace';
import { cx, download, formatBytes, relativeTime } from '../lib/utils';
import { Badge, SectionHeader, Spinner } from '../components/primitives';
import type { AnalysisSummary, ProjectSettings as Settings } from '../lib/types';

const PLACEHOLDER_RULES = ['node_modules/', 'dist/', 'build/', 'coverage/', '*.min.js', '*.map', '.env', 'docs/legacy/', 'vendor/'];

export function ProjectSettings() {
  const { project, report, analysis, refreshProject } = useProjectOutlet();
  const { meta, showToast, refreshProjects } = useWorkspace();
  const navigate = useNavigate();
  const [name, setName] = useState(project.name);
  const [ignoreText, setIgnoreText] = useState(project.settings.ignore.join('\n'));
  const [maxFileSizeKb, setMaxFileSizeKb] = useState(Math.round(project.settings.maxFileSizeBytes / 1024));
  const [includeAssets, setIncludeAssets] = useState(project.settings.includeAssets);
  const [profile, setProfile] = useState(project.settings.profile);
  const [disabledRules, setDisabledRules] = useState<string[]>(project.settings.disabledRules ?? []);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<AnalysisSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setHistoryLoading(true);
    api.projects
      .analyses(project.id)
      .then((result) => setHistory(result.analyses))
      .catch(() => setHistory([]))
      .finally(() => setHistoryLoading(false));
  }, [project.id, analysis.id]);

  const rulesByCategory = useMemo(() => {
    const groups = new Map<string, Array<{ id: string; title: string }>>();
    for (const rule of meta?.rules ?? []) {
      groups.set(rule.category, [...(groups.get(rule.category) ?? []), rule]);
    }
    return [...groups.entries()];
  }, [meta]);

  const save = async () => {
    setSaving(true);
    try {
      const ignore = ignoreText
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));
      const result = await api.projects.update(project.id, {
        name: name.trim() || project.name,
        settings: {
          ignore,
          maxFileSizeBytes: Math.max(1024, Math.min(20 * 1024 * 1024, maxFileSizeKb * 1024)),
          includeAssets,
          disabledRules,
          profile,
        },
      });
      showToast('Project settings saved', 'success');
      await refreshProject();
      await refreshProjects();
      return result;
    } catch (err) {
      showToast((err as Error).message, 'error');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const dirty =
    name !== project.name ||
    ignoreText !== project.settings.ignore.join('\n') ||
    maxFileSizeKb !== Math.round(project.settings.maxFileSizeBytes / 1024) ||
    includeAssets !== project.settings.includeAssets ||
    profile !== project.settings.profile ||
    disabledRules.join(',') !== (project.settings.disabledRules ?? []).join(',');

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <SectionHeader title="Project details" subtitle="Rename the project or review where it came from." />
          <label className="label" htmlFor="name">
            Display name
          </label>
          <input id="name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
          <dl className="mt-3 space-y-1.5 text-2xs">
            {[
              ['Source', `${project.sourceType} · ${project.sourceRef}`],
              ['Git URL', project.gitUrl ?? '—'],
              ['Default branch', project.defaultBranch ?? '—'],
              ['Snapshot', project.snapshot ? `${project.snapshot.files} files · ${formatBytes(project.snapshot.bytes)}` : 'none'],
              ['Created', relativeTime(project.createdAt)],
              ['Files analysed', String(report.project.analyzedFiles)],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-ink-500">{label}</dt>
                <dd className="max-w-[60%] truncate font-mono text-ink-200" title={value}>{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="panel p-4">
          <SectionHeader title="Analysis profile" subtitle="Profiles switch off rule groups for faster or focused scans." />
          <div className="space-y-1.5">
            {(meta?.profiles ?? []).map((item) => (
              <label key={item.id} className={cx('flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 transition-colors', profile === item.id ? 'border-accent-500/40 bg-accent-500/5' : 'border-ink-800 hover:border-ink-700')}>
                <input type="radio" name="profile" className="mt-0.5 accent-accent-500" checked={profile === item.id} onChange={() => setProfile(item.id)} />
                <span>
                  <span className="block text-xs font-medium text-ink-100">{item.name}</span>
                  <span className="block text-2xs leading-relaxed text-ink-500">{item.description}</span>
                  {item.disabledRules.length > 0 && (
                    <span className="mt-1 block text-[0.6rem] text-ink-600">disables: {item.disabledRules.join(', ')}</span>
                  )}
                </span>
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="panel p-4">
        <SectionHeader title="Exclusion rules" subtitle="One gitignore-style pattern per line. Defaults always apply (node_modules, build output, binaries, secrets)." />
        <textarea
          className="input min-h-[7rem] font-mono text-xs"
          value={ignoreText}
          onChange={(event) => setIgnoreText(event.target.value)}
          placeholder={PLACEHOLDER_RULES.join('\n')}
          spellCheck={false}
        />
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {PLACEHOLDER_RULES.slice(0, 5).map((preset) => (
            <button
              key={preset}
              className="chip hover:border-accent-500/40 hover:text-accent-200"
              onClick={() => setIgnoreText((current) => (current.split('\n').includes(preset) ? current : `${current}${current ? '\n' : ''}${preset}`))}
            >
              + {preset}
            </button>
          ))}
          <button className="chip hover:border-rose-500/40 hover:text-rose-300" onClick={() => setIgnoreText('')}>
            clear
          </button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="max-size">
              Max file size for parsing ({maxFileSizeKb} KB)
            </label>
            <input
              id="max-size"
              type="range"
              min={64}
              max={8192}
              step={64}
              value={maxFileSizeKb}
              onChange={(event) => setMaxFileSizeKb(Number(event.target.value))}
              className="w-full accent-accent-500"
            />
            <p className="mt-1 text-2xs text-ink-500">Files above this size are skipped and listed as warnings. Range: 64 KB – 8 MB.</p>
          </div>
          <label className="flex items-start gap-2 rounded-lg border border-ink-800 p-2.5">
            <input type="checkbox" className="mt-0.5 accent-accent-500" checked={includeAssets} onChange={(event) => setIncludeAssets(event.target.checked)} />
            <span>
              <span className="block text-xs font-medium text-ink-100">Include asset files</span>
              <span className="block text-2xs text-ink-500">Record images and media in the file index (never parsed as source).</span>
            </span>
          </label>
        </div>
      </div>

      <div className="panel p-4">
        <SectionHeader title="Rules" subtitle={`${disabledRules.length} disabled · all enabled by default`} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rulesByCategory.map(([category, rules]) => (
            <div key={category} className="rounded-lg border border-ink-800/70 p-2.5">
              <p className="mb-1.5 text-2xs font-semibold uppercase tracking-widest text-ink-500">{category}</p>
              <div className="space-y-1">
                {rules.map((rule) => (
                  <label key={rule.id} className="flex items-start gap-1.5 text-2xs text-ink-300">
                    <input
                      type="checkbox"
                      className="mt-0.5 accent-accent-500"
                      checked={!disabledRules.includes(rule.id)}
                      onChange={(event) => setDisabledRules((current) => (event.target.checked ? current.filter((id) => id !== rule.id) : [...current, rule.id]))}
                    />
                    <span>{rule.title}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-ink-700 bg-ink-900/95 p-3 shadow-2xl backdrop-blur">
        <button className="btn btn-primary" disabled={saving || !dirty} onClick={() => void save()}>
          {saving ? <Spinner size={14} /> : null}
          {saving ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}
        </button>
        <button
          className="btn"
          disabled={saving}
          onClick={async () => {
            const saved = await save();
            if (!saved) return;
            try {
              const result = await api.projects.analyze(project.id, { profile });
              showToast('Analysis queued with new settings', 'success');
              navigate(`/projects/${project.id}?analysis=${result.analysis.id}`);
            } catch (err) {
              showToast((err as Error).message, 'error');
            }
          }}
        >
          Save & re-analyse
        </button>
        <button
          className="btn"
          disabled={saving || !dirty}
          onClick={() => {
            setName(project.name);
            setIgnoreText(project.settings.ignore.join('\n'));
            setMaxFileSizeKb(Math.round(project.settings.maxFileSizeBytes / 1024));
            setIncludeAssets(project.settings.includeAssets);
            setProfile(project.settings.profile);
            setDisabledRules(project.settings.disabledRules ?? []);
          }}
        >
          Reset
        </button>
        <div className="ml-auto flex items-center gap-2">
          <button
            className="btn text-2xs"
            onClick={async () => {
              setExporting(true);
              try {
                const result = await api.analyses.documentation(analysis.id);
                const bundle = [
                  ['README.draft.md', result.documentation.readme],
                  ['ARCHITECTURE.md', result.documentation.architecture],
                  ['MODULES.md', result.documentation.modules],
                  ['DEPENDENCIES.md', result.documentation.dependencies],
                  ['ONBOARDING.md', result.documentation.onboarding],
                ]
                  .map(([file, content]) => `<!-- ===== ${file} ===== -->\n\n${content}`)
                  .join('\n\n---\n\n');
                download(`${project.name}-docs.md`, bundle);
              } catch (err) {
                showToast((err as Error).message, 'error');
              } finally {
                setExporting(false);
              }
            }}
          >
            {exporting ? <Spinner size={12} /> : null} Export docs
          </button>
          <button
            className="btn btn-danger text-2xs"
            onClick={async () => {
              if (!window.confirm(`Delete ${project.name} and all of its analyses? This cannot be undone.`)) return;
              try {
                await api.projects.remove(project.id);
                showToast('Project deleted', 'success');
                await refreshProjects();
                navigate('/');
              } catch (err) {
                showToast((err as Error).message, 'error');
              }
            }}
          >
            Delete project
          </button>
        </div>
      </div>

      <div className="panel p-4">
        <SectionHeader title="Analysis history" subtitle="Every run is stored with its full report." actions={<Link className="text-2xs text-accent-300 hover:text-accent-200" to="/activity">workspace activity →</Link>} />
        {historyLoading ? (
          <p className="text-xs text-ink-500">Loading history…</p>
        ) : history.length === 0 ? (
          <p className="text-xs text-ink-500">No analyses yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Status</th>
                  <th>Profile</th>
                  <th className="text-right">Files</th>
                  <th className="text-right">Findings</th>
                  <th className="text-right">Score</th>
                  <th className="text-right">Duration</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {history.map((run) => (
                  <tr key={run.id}>
                    <td className="text-2xs text-ink-300">
                      {new Date(run.createdAt).toLocaleString()}
                      {run.incremental && <Badge tone="muted" className="ml-1.5">incremental</Badge>}
                    </td>
                    <td>
                      <Badge tone={run.status === 'completed' ? 'success' : run.status === 'failed' ? 'danger' : run.status === 'running' ? 'accent' : 'muted'}>{run.status}</Badge>
                    </td>
                    <td className="text-2xs">{run.profile}</td>
                    <td className="text-right font-mono text-2xs">{run.filesAnalyzed}</td>
                    <td className="text-right font-mono text-2xs">{run.findingsCount}</td>
                    <td className="text-right font-mono text-2xs">{run.qualityScore ?? '—'}</td>
                    <td className="text-right font-mono text-2xs">{run.durationMs ? `${run.durationMs} ms` : '—'}</td>
                    <td className="text-right">
                      <div className="flex justify-end gap-1">
                        {run.status === 'completed' && (
                          <Link className="btn px-1.5 py-0.5 text-[0.6rem]" to={`/projects/${project.id}?analysis=${run.id}`}>
                            View
                          </Link>
                        )}
                        <button
                          className="btn px-1.5 py-0.5 text-[0.6rem]"
                          onClick={async () => {
                            if (!window.confirm('Delete this analysis run?')) return;
                            try {
                              await api.analyses.remove(run.id);
                              setHistory((current) => current.filter((r) => r.id !== run.id));
                              showToast('Analysis deleted', 'success');
                            } catch (err) {
                              showToast((err as Error).message, 'error');
                            }
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
