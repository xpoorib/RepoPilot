import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useProjectOutlet } from './AnalysisGate';
import { cx, formatBytes, formatDuration, formatNumber, relativeTime, SEVERITY_STYLE } from '../lib/utils';
import { Badge, ConfidenceBadge, ScoreRing, SeverityBadge, SectionHeader, StatCard } from '../components/primitives';

function LanguageBar({ languages }: { languages: Array<{ id: string; label: string; files: number; bytes: number; color: string }> }) {
  const total = languages.reduce((sum, l) => sum + l.bytes, 0) || 1;
  return (
    <div>
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-ink-800">
        {languages.map((language) => (
          <span key={language.id} style={{ width: `${(language.bytes / total) * 100}%`, backgroundColor: language.color }} title={`${language.label}: ${formatBytes(language.bytes)}`} />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-2xs text-ink-400">
        {languages.slice(0, 7).map((language) => (
          <span key={language.id} className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: language.color }} />
            {language.label}
            <span className="font-mono text-ink-600">{((language.bytes / total) * 100).toFixed(1)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function ProjectOverview() {
  const { project, report, analysis } = useProjectOutlet();

  const topFindings = report.findings.filter((f) => f.severity === 'critical' || f.severity === 'high').slice(0, 6);
  const entryPoints = report.architecture.entryPoints;
  const hubs = report.graph.hubs.slice(0, 6);
  const treePreview = useMemo(() => {
    const dirs = new Map<string, number>();
    for (const file of report.files) {
      const parts = file.path.split('/');
      const top = parts.length > 1 ? parts[0] : '.';
      dirs.set(top, (dirs.get(top) ?? 0) + 1);
    }
    return [...dirs.entries()].sort((a, b) => b[1] - a[1]);
  }, [report.files]);

  const confidence = report.quality.byConfidence;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Files analysed" value={formatNumber(report.project.analyzedFiles)} hint={`${formatNumber(report.project.skippedFiles)} skipped by rules`} />
        <StatCard label="Significant lines" value={formatNumber(report.project.codeLines)} hint={`${formatNumber(report.project.commentLines)} comment lines`} />
        <StatCard label="Resolved imports" value={formatNumber(report.edges.length)} hint={`${formatNumber(report.graph.externalModules.length)} external packages`} />
        <StatCard
          label="Quality score"
          value={`${report.quality.score}/100`}
          hint={`${confidence.confirmed} confirmed · ${confidence.heuristic} heuristic`}
          accent={report.quality.score >= 78 ? '#34d399' : report.quality.score >= 50 ? '#facc15' : '#f43f5e'}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="panel p-4 lg:col-span-2">
          <SectionHeader
            title="Detection summary"
            subtitle="Everything below comes from static analysis of the stored snapshot."
            actions={<Badge tone={report.project.hasTests ? 'success' : 'warning'}>{report.project.hasTests ? `${report.project.testFileCount} test files` : 'no tests'}</Badge>}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="stat-label mb-1.5">Languages</p>
              <LanguageBar languages={report.project.languages} />
            </div>
            <div>
              <p className="stat-label mb-1.5">Frameworks & tooling</p>
              <div className="flex flex-wrap gap-1.5">
                {report.project.frameworks.length === 0 && <span className="text-xs text-ink-500">No framework markers detected.</span>}
                {report.project.frameworks.map((framework) => (
                  <span key={framework.id} className="chip" title={framework.evidence.join('; ')}>
                    {framework.label}
                    <span className={cx('text-2xs', framework.confidence === 'confirmed' ? 'text-emerald-400' : 'text-indigo-300')}>{framework.confidence}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-ink-800/70 pt-3 text-xs sm:grid-cols-4">
            {[
              ['Package manager', report.project.packageManager ?? 'unknown'],
              ['CI', report.project.hasCI ? 'configured' : 'none'],
              ['Docker', report.project.hasDocker ? 'present' : 'none'],
              ['Lockfile', report.project.hasLockfile ? 'committed' : 'missing'],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="stat-label">{label}</dt>
                <dd className="mt-0.5 text-ink-200">{value}</dd>
              </div>
            ))}
          </dl>
          {report.project.scriptCommands.length > 0 && (
            <div className="mt-4 border-t border-ink-800/70 pt-3">
              <p className="stat-label mb-1.5">Scripts</p>
              <div className="flex flex-wrap gap-1.5">
                {report.project.scriptCommands.slice(0, 8).map((script) => (
                  <code key={`${script.source}-${script.name}`} className="rounded border border-ink-700 bg-ink-950/60 px-1.5 py-0.5 font-mono text-2xs text-ink-300" title={script.command}>
                    {script.name}
                  </code>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="panel flex flex-col items-center justify-center p-4 text-center">
          <p className="stat-label">Health</p>
          <div className="my-3">
            <ScoreRing score={report.quality.score} grade={report.quality.grade} size={132} />
          </div>
          <div className="grid w-full grid-cols-2 gap-1.5 text-2xs">
            {(['critical', 'high', 'medium', 'low'] as const).map((severity) => (
              <div key={severity} className={cx('flex items-center justify-between rounded border px-2 py-1', SEVERITY_STYLE[severity].border, SEVERITY_STYLE[severity].bg)}>
                <span className={SEVERITY_STYLE[severity].text}>{severity}</span>
                <span className="font-mono text-ink-200">{report.quality.bySeverity[severity]}</span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-2xs text-ink-500">
            {report.cycles.length > 0 ? `${report.cycles.length} circular dependency chains detected.` : 'No circular dependencies detected.'}
          </p>
          <Link to={`/projects/${project.id}/quality`} className="btn btn-primary mt-3 w-full text-xs">
            Open quality report
          </Link>
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="panel p-4">
          <SectionHeader
            title="Priority findings"
            subtitle="Critical and high severity, confirmed and heuristic."
            actions={
              <Link className="text-2xs text-accent-300 hover:text-accent-200" to={`/projects/${project.id}/quality`}>
                view all {report.findings.length} →
              </Link>
            }
          />
          {topFindings.length === 0 ? (
            <p className="rounded-lg border border-dashed border-ink-700 px-3 py-6 text-center text-xs text-ink-500">No high-severity findings. Review the full report for lower-severity items.</p>
          ) : (
            <ul className="space-y-2">
              {topFindings.map((finding) => (
                <li key={finding.id} className="rounded-lg border border-ink-800/80 bg-ink-900/40 p-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SeverityBadge severity={finding.severity} />
                    <ConfidenceBadge confidence={finding.confidence} />
                    <Link to={`/projects/${project.id}/explorer?file=${encodeURIComponent(finding.file)}`} className="ml-auto truncate font-mono text-2xs text-ink-400 hover:text-accent-300">
                      {finding.file}
                      {finding.line ? `:${finding.line}` : ''}
                    </Link>
                  </div>
                  <p className="mt-1 text-xs font-medium text-ink-100">{finding.title}</p>
                  <p className="mt-0.5 line-clamp-2 text-2xs leading-relaxed text-ink-400">{finding.description}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="space-y-4">
          <section className="panel p-4">
            <SectionHeader title="Entry points" subtitle="Where execution begins, with detection confidence." />
            {entryPoints.length === 0 ? (
              <p className="text-xs text-ink-500">No entry points detected. Check package.json main/bin or conventional paths.</p>
            ) : (
              <ul className="space-y-1.5">
                {entryPoints.slice(0, 6).map((entry) => (
                  <li key={entry.path} className="flex items-center gap-2 text-xs">
                    <span className={cx('h-1.5 w-1.5 rounded-full', entry.confidence === 'confirmed' ? 'bg-emerald-400' : 'bg-indigo-400')} />
                    <Link to={`/projects/${project.id}/explorer?file=${encodeURIComponent(entry.path)}`} className="truncate font-mono text-2xs text-ink-200 hover:text-accent-300">
                      {entry.path}
                    </Link>
                    <span className="ml-auto shrink-0 text-2xs text-ink-500">{entry.reason.replace(/-/g, ' ')}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel p-4">
            <SectionHeader title="Most connected modules" subtitle="High fan-in files ripple the widest." actions={<Link className="text-2xs text-accent-300 hover:text-accent-200" to={`/projects/${project.id}/graph`}>graph →</Link>} />
            {hubs.length === 0 ? (
              <p className="text-xs text-ink-500">No internal dependency edges were resolved.</p>
            ) : (
              <ul className="space-y-1.5">
                {hubs.map((hub) => (
                  <li key={hub.path} className="flex items-center gap-2 text-xs">
                    <Link to={`/projects/${project.id}/impact?file=${encodeURIComponent(hub.path)}`} className="truncate font-mono text-2xs text-ink-200 hover:text-accent-300">
                      {hub.path}
                    </Link>
                    <span className="ml-auto shrink-0 font-mono text-2xs text-ink-500">
                      ←{hub.inDegree} →{hub.outDegree}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="panel p-4 lg:col-span-2">
          <SectionHeader title="Module breakdown" subtitle="Directories ranked by file count and coupling." actions={<Link className="text-2xs text-accent-300 hover:text-accent-200" to={`/projects/${project.id}/architecture`}>architecture →</Link>} />
          {report.modules.length === 0 ? (
            <p className="text-xs text-ink-500">No modules found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="table-base">
                <thead>
                  <tr>
                    <th>Directory</th>
                    <th className="text-right">Files</th>
                    <th className="text-right">Lines</th>
                    <th className="text-right">Complexity</th>
                    <th className="text-right">Imports out / in</th>
                  </tr>
                </thead>
                <tbody>
                  {report.modules.slice(0, 10).map((module) => (
                    <tr key={module.path}>
                      <td className="font-mono text-2xs">{module.path === '.' ? <span className="text-ink-500">project root</span> : module.path}</td>
                      <td className="text-right font-mono text-2xs">{module.files}</td>
                      <td className="text-right font-mono text-2xs">{formatNumber(module.lines)}</td>
                      <td className="text-right font-mono text-2xs">{module.complexity}</td>
                      <td className="text-right font-mono text-2xs text-ink-400">
                        {module.imports} / {module.importedBy}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel p-4">
          <SectionHeader title="Analysis details" />
          <dl className="space-y-2 text-xs">
            {[
              ['Profile', analysis.profile],
              ['Mode', analysis.incremental ? 'incremental' : 'full scan'],
              ['Duration', analysis.durationMs ? formatDuration(analysis.durationMs) : formatDuration(report.timings.totalMs)],
              ['Parse', `${formatDuration(report.timings.parseMs)} (${report.fileAnalyses.filter((f) => f.parser === 'tree-sitter').length} tree-sitter)`],
              ['Rules', `${report.quality.rulesRun} enabled`],
              ['Warnings', String(report.warnings.length)],
              ['Readme', report.project.readme ? `${formatBytes(report.project.readme.length)}` : 'missing'],
              ['Finished', relativeTime(analysis.finishedAt)],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-3">
                <dt className="text-ink-500">{label}</dt>
                <dd className="truncate font-mono text-2xs text-ink-200">{value}</dd>
              </div>
            ))}
          </dl>
          {report.warnings.length > 0 && (
            <details className="mt-3 rounded-lg border border-yellow-500/20 bg-yellow-500/5 p-2">
              <summary className="cursor-pointer text-2xs font-medium text-yellow-200/90">Warnings ({report.warnings.length})</summary>
              <ul className="mt-2 max-h-40 list-inside list-disc space-y-1 overflow-y-auto text-2xs text-yellow-200/70">
                {report.warnings.slice(0, 30).map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      </div>

      <section className="panel p-4">
        <SectionHeader title="Top-level structure" subtitle={`${treePreview.length} top-level entries`} />
        <div className="flex flex-wrap gap-1.5">
          {treePreview.map(([dir, count]) => (
            <span key={dir} className="chip font-mono">
              {dir}/ <span className="text-ink-500">{count}</span>
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}
