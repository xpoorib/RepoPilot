import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useProjectOutlet } from './AnalysisGate';
import { api, ApiError } from '../lib/api';
import { cx, dirname, formatNumber, riskColor, RISK_STYLE, SEVERITY_STYLE } from '../lib/utils';
import { Badge, EmptyState, ProgressBar, RiskPill, SectionHeader, SeverityBadge, Spinner } from '../components/primitives';
import type { ImpactResponse } from '../lib/types';
import { Icon } from '../components/AppShell';

function FilePicker({ projectId, files, value, onChange }: { projectId: string; files: string[]; value: string; onChange: (path: string) => void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return files.filter((file) => !q || file.toLowerCase().includes(q)).slice(0, 60);
  }, [files, query]);

  return (
    <div className="relative">
      <div className="flex items-center gap-2">
        <input
          className="input font-mono text-xs"
          placeholder="Type to find a file, or pick from the list…"
          value={open ? query : value}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            setQuery(value);
            setOpen(true);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 160)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && filtered[0]) {
              onChange(filtered[0]);
              setOpen(false);
            }
          }}
          aria-label="File to analyse"
        />
        <Link className="btn shrink-0 px-2 py-1.5 text-2xs" to={`/projects/${projectId}/explorer`}>
          Browse files
        </Link>
      </div>
      {open && (
        <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-ink-700 bg-ink-900 shadow-2xl">
          {filtered.length === 0 && <p className="px-3 py-2 text-xs text-ink-500">No files match.</p>}
          {filtered.map((file) => (
            <button
              key={file}
              className="block w-full truncate px-3 py-1.5 text-left font-mono text-2xs text-ink-300 hover:bg-ink-800/70 hover:text-ink-100"
              onMouseDown={(event) => {
                event.preventDefault();
                onChange(file);
                setOpen(false);
              }}
            >
              {file}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ChangeImpact() {
  const { project, report, analysis, impactCache } = useProjectOutlet();
  const [searchParams, setSearchParams] = useSearchParams();
  const initial = searchParams.get('file') ?? report.graph.hubs[0]?.path ?? report.files.find((f) => f.kind === 'code')?.path ?? '';
  const [target, setTarget] = useState(initial);
  const [result, setResult] = useState<ImpactResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (path: string) => {
    if (!path) return;
    setLoading(true);
    setError(null);
    try {
      const cached = impactCache.current.get(path);
      const promise = cached ?? api.analyses.impact(analysis.id, path);
      impactCache.current.set(path, promise);
      const data = await promise;
      setResult(data);
    } catch (err) {
      impactCache.current.delete(path);
      setError(err instanceof ApiError ? err.message : (err as Error).message);
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!target) return;
    void load(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, analysis.id]);

  const select = (path: string) => {
    setTarget(path);
    setSearchParams({ file: path }, { replace: true });
  };

  const sortedFiles = useMemo(() => report.files.filter((f) => f.kind === 'code' || f.kind === 'test').map((f) => f.path).sort(), [report.files]);

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <SectionHeader
          title="Change impact analysis"
          subtitle="Pick a file to see direct and indirect dependents, related modules and a transparent risk score before you change it."
        />
        <FilePicker projectId={project.id} files={sortedFiles} value={target} onChange={select} />
        {report.graph.hubs.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-2xs uppercase tracking-widest text-ink-500">high-traffic files</span>
            {report.graph.hubs.slice(0, 6).map((hub) => (
              <button key={hub.path} className="chip font-mono text-[0.6rem] hover:border-accent-500/40 hover:text-accent-200" onClick={() => select(hub.path)}>
                {hub.path.split('/').slice(-2).join('/')} <span className="text-ink-600">←{hub.inDegree}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {loading && (
        <div className="panel flex items-center gap-2 p-6 text-xs text-ink-400">
          <Spinner size={14} /> Computing dependency closure for {target}…
        </div>
      )}

      {error && <div className="panel border-rose-500/30 p-4 text-xs text-rose-200">{error}</div>}

      {result && !loading && (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="panel p-4 lg:col-span-1">
              <div className="flex items-start justify-between">
                <div className="min-w-0">
                  <p className="stat-label">Target</p>
                  <p className="mt-1 break-all font-mono text-xs text-ink-100">{result.impact.target}</p>
                  <p className="mt-0.5 text-2xs text-ink-500">{dirname(result.impact.target)}</p>
                </div>
                <RiskPill level={result.impact.riskLevel} />
              </div>

              <div className="mt-4 flex items-center gap-4">
                <div className="relative h-24 w-24 shrink-0">
                  <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                    <circle cx="50" cy="50" r="42" stroke="#1e2a3d" strokeWidth="9" fill="none" />
                    <circle
                      cx="50"
                      cy="50"
                      r="42"
                      stroke={riskColor(result.impact.riskScore)}
                      strokeWidth="9"
                      fill="none"
                      strokeLinecap="round"
                      strokeDasharray={2 * Math.PI * 42}
                      strokeDashoffset={2 * Math.PI * 42 * (1 - result.impact.riskScore / 100)}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-mono text-xl font-semibold" style={{ color: riskColor(result.impact.riskScore) }}>
                      {result.impact.riskScore}
                    </span>
                    <span className="text-[0.6rem] uppercase tracking-widest text-ink-500">risk</span>
                  </div>
                </div>
                <div className="grid flex-1 grid-cols-2 gap-2 text-2xs">
                  <div>
                    <p className="text-ink-500">direct dependents</p>
                    <p className="font-mono text-base text-ink-100">{result.impact.directDependents.length}</p>
                  </div>
                  <div>
                    <p className="text-ink-500">indirect</p>
                    <p className="font-mono text-base text-ink-100">{result.impact.indirectDependents.length}</p>
                  </div>
                  <div>
                    <p className="text-ink-500">dependencies</p>
                    <p className="font-mono text-base text-ink-100">{result.impact.directDependencies.length}</p>
                  </div>
                  <div>
                    <p className="text-ink-500">related dirs</p>
                    <p className="font-mono text-base text-ink-100">{result.impact.relatedModules.length}</p>
                  </div>
                </div>
              </div>

              <div className="mt-4">
                <p className="stat-label mb-1.5">Risk factors</p>
                <ul className="space-y-1.5">
                  {result.impact.factors.map((factor) => (
                    <li key={factor.label} className="text-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-ink-200">{factor.label}</span>
                        <span className="font-mono text-ink-400">+{factor.weight}</span>
                      </div>
                      <p className="text-[0.6rem] text-ink-500">{factor.detail}</p>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 rounded border border-ink-700/60 bg-ink-950/50 p-2 text-[0.6rem] leading-relaxed text-ink-500">
                  Scores are capped heuristics: fan-in is weighted 4 points per direct dependent, indirect reach 1.5 points per file, complexity up to 15,
                  and reaching entry points up to 15. They guide review effort, they do not predict defects.
                </p>
              </div>
            </div>

            <div className="space-y-4 lg:col-span-2">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="panel p-3">
                  <SectionHeader title={`Direct dependents (${result.impact.directDependents.length})`} subtitle="These import the target right now." />
                  <ul className="max-h-44 space-y-1 overflow-y-auto">
                    {result.impact.directDependents.length === 0 && <li className="text-2xs text-ink-500">Nothing imports this file directly.</li>}
                    {result.impact.directDependents.map((path) => (
                      <li key={path}>
                        <button className="truncate font-mono text-2xs text-orange-300 hover:underline" onClick={() => select(path)}>
                          {path}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="panel p-3">
                  <SectionHeader title={`Indirect dependents (${result.impact.indirectDependents.length})`} subtitle="Reachable through the dependency graph." />
                  <ul className="max-h-44 space-y-1 overflow-y-auto">
                    {result.impact.indirectDependents.length === 0 && <li className="text-2xs text-ink-500">No transitive dependents.</li>}
                    {result.impact.indirectDependents.map((path) => (
                      <li key={path}>
                        <button className="truncate font-mono text-2xs text-ink-300 hover:underline" onClick={() => select(path)}>
                          {path}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="panel p-3">
                  <SectionHeader title={`Dependencies (${result.impact.directDependencies.length})`} subtitle="Imported by the target." />
                  <ul className="max-h-44 space-y-1 overflow-y-auto">
                    {result.impact.directDependencies.length === 0 && <li className="text-2xs text-ink-500">No internal imports.</li>}
                    {result.impact.directDependencies.map((path) => (
                      <li key={path}>
                        <button className="truncate font-mono text-2xs text-sky-300 hover:underline" onClick={() => select(path)}>
                          {path}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="panel p-3">
                  <SectionHeader title="Related modules" subtitle="Directories touched by the change surface." />
                  <div className="flex max-h-44 flex-wrap gap-1 overflow-y-auto">
                    {result.impact.relatedModules.length === 0 && <span className="text-2xs text-ink-500">The change stays inside one directory.</span>}
                    {result.impact.relatedModules.map((path) => (
                      <span key={path} className="chip font-mono text-[0.6rem]">
                        {path}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="panel p-3">
                <SectionHeader title="Dependency chains" subtitle="Shortest path from each direct dependent to the target." />
                <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                  {result.chains.length === 0 && <li className="text-2xs text-ink-500">No chains to show.</li>}
                  {result.chains.map((chain, i) => (
                    <li key={`${chain.from}-${i}`} className="rounded border border-ink-800/60 bg-ink-950/40 px-2 py-1 font-mono text-[0.6rem] text-ink-300">
                      {(chain.path ?? [chain.from]).map((path, index) => (
                        <React.Fragment key={`${path}-${index}`}>
                          {index > 0 && <span className="text-ink-600"> → </span>}
                          <button className="hover:text-accent-300" onClick={() => select(path)}>
                            {path.split('/').slice(-1)[0]}
                          </button>
                        </React.Fragment>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>

              {result.findings.length > 0 && (
                <div className="panel p-3">
                  <SectionHeader title={`Existing findings (${result.findings.length})`} subtitle="Quality issues that already touch this file." />
                  <ul className="space-y-1">
                    {result.findings.slice(0, 8).map((finding) => (
                      <li key={finding.id} className="flex items-center gap-2 text-2xs">
                        <SeverityBadge severity={finding.severity} />
                        <span className="truncate text-ink-300">{finding.title}</span>
                        <span className="ml-auto shrink-0 font-mono text-ink-600">{finding.line ?? ''}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>

          <div className="panel p-3">
            <SectionHeader title="Affected components" subtitle="Modules whose behaviour could change — direct and indirect, grouped by directory." />
            {(() => {
              const all = [...new Set([...result.impact.directDependents, ...result.impact.indirectDependents])];
              const groups = new Map<string, string[]>();
              for (const path of all) {
                const dir = dirname(path);
                groups.set(dir, [...(groups.get(dir) ?? []), path]);
              }
              if (groups.size === 0) return <p className="text-xs text-ink-500">No dependents — changes are contained to this module.</p>;
              return (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {[...groups.entries()].sort((a, b) => b[1].length - a[1].length).map(([dir, paths]) => (
                    <div key={dir} className="rounded-lg border border-ink-800/70 bg-ink-900/50 p-2">
                      <div className="flex items-center justify-between">
                        <p className="truncate font-mono text-2xs text-ink-200">{dir}</p>
                        <Badge tone="muted">{paths.length}</Badge>
                      </div>
                      <ul className="mt-1 space-y-0.5">
                        {paths.slice(0, 5).map((path) => (
                          <li key={path}>
                            <button className="truncate font-mono text-[0.6rem] text-ink-400 hover:text-accent-300" onClick={() => select(path)}>
                              {path.split('/').slice(-1)[0]}
                            </button>
                          </li>
                        ))}
                        {paths.length > 5 && <li className="text-[0.6rem] text-ink-600">+{paths.length - 5} more</li>}
                      </ul>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </>
      )}

      {!result && !loading && !error && target && (
        <div className="panel p-6">
          <EmptyState title="Pick a file" description="Choose any source file to compute its dependency closure." icon={<Icon name="target" size={20} />} />
        </div>
      )}
    </div>
  );
}
