import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useProjectOutlet } from './AnalysisGate';
import { useWorkspace } from '../hooks/useWorkspace';
import { cx, formatNumber, SEVERITY_ORDER, SEVERITY_STYLE, CONFIDENCE_STYLE } from '../lib/utils';
import { Badge, ConfidenceBadge, CopyButton, EmptyState, SectionHeader, SeverityBadge, ScoreRing, StatCard } from '../components/primitives';
import type { Finding, FindingConfidence, Severity } from '../lib/types';
import { Icon } from '../components/AppShell';

type ConfidenceFilter = 'all' | FindingConfidence;

function FindingCard({ finding, projectId, open, onToggle }: { finding: Finding; projectId: string; open: boolean; onToggle: () => void }) {
  const style = SEVERITY_STYLE[finding.severity];
  return (
    <li className={cx('rounded-lg border bg-ink-900/40 transition-colors', open ? 'border-ink-600' : 'border-ink-800/80 hover:border-ink-700')}>
      <button className="flex w-full items-start gap-2 p-3 text-left" onClick={onToggle} aria-expanded={open}>
        <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', style.dot)} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <SeverityBadge severity={finding.severity} />
            <ConfidenceBadge confidence={finding.confidence} />
            <span className="chip border-ink-700/60 font-mono text-[0.6rem] text-ink-400">{finding.rule}</span>
          </span>
          <span className="mt-1.5 block text-xs font-medium text-ink-100">{finding.title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-2 text-2xs text-ink-500">
            <span className="font-mono">{finding.file}{finding.line ? `:${finding.line}` : ''}</span>
            {finding.metric !== undefined && <span>· metric {finding.metric}</span>}
            {finding.relatedFiles && finding.relatedFiles.length > 0 && <span>· {finding.relatedFiles.length} related</span>}
          </span>
        </span>
        <span className={cx('mt-1 text-ink-500 transition-transform', open && 'rotate-90')}>
          <Icon name="chevron" size={14} />
        </span>
      </button>
      {open && (
        <div className="border-t border-ink-800/70 px-3 py-2.5">
          <p className="text-xs leading-relaxed text-ink-300">{finding.description}</p>
          {finding.suggestion && (
            <p className="mt-2 rounded border border-accent-500/20 bg-accent-500/5 px-2 py-1.5 text-2xs text-accent-100/90">
              <span className="font-semibold">Suggested fix:</span> {finding.suggestion}
            </p>
          )}
          {finding.relatedFiles && finding.relatedFiles.length > 0 && (
            <div className="mt-2">
              <p className="stat-label mb-1">Related files</p>
              <div className="flex flex-wrap gap-1">
                {finding.relatedFiles.slice(0, 10).map((file) => (
                  <Link key={file} to={`/projects/${projectId}/explorer?file=${encodeURIComponent(file)}`} className="chip font-mono text-[0.6rem] hover:border-accent-500/40 hover:text-accent-200">
                    {file}
                  </Link>
                ))}
              </div>
            </div>
          )}
          <div className="mt-2 flex items-center gap-2">
            <Link className="btn px-2 py-0.5 text-2xs" to={`/projects/${projectId}/explorer?file=${encodeURIComponent(finding.file)}`}>
              Open file
            </Link>
            <Link className="btn px-2 py-0.5 text-2xs" to={`/projects/${projectId}/impact?file=${encodeURIComponent(finding.file)}`}>
              Analyse impact
            </Link>
            <CopyButton text={`${finding.file}${finding.line ? `:${finding.line}` : ''} — ${finding.title}`} label="Copy location" />
          </div>
          <p className="mt-2 text-[0.6rem] leading-relaxed text-ink-600">{CONFIDENCE_STYLE[finding.confidence].description}</p>
        </div>
      )}
    </li>
  );
}

export function QualityReport() {
  const { project, report } = useProjectOutlet();
  const { meta } = useWorkspace();
  const [severityFilter, setSeverityFilter] = useState<Severity | 'all'>('all');
  const [confidenceFilter, setConfidenceFilter] = useState<ConfidenceFilter>('all');
  const [ruleFilter, setRuleFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'severity' | 'file' | 'rule'>('severity');
  const [openId, setOpenId] = useState<string | null>(null);
  const [showHeuristic, setShowHeuristic] = useState(true);

  const rules = useMemo(() => {
    const counts = new Map<string, number>();
    for (const finding of report.findings) counts.set(finding.rule, (counts.get(finding.rule) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [report.findings]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = report.findings.filter((finding) => {
      if (severityFilter !== 'all' && finding.severity !== severityFilter) return false;
      if (confidenceFilter !== 'all' && finding.confidence !== confidenceFilter) return false;
      if (!showHeuristic && finding.confidence === 'heuristic') return false;
      if (ruleFilter !== 'all' && finding.rule !== ruleFilter) return false;
      if (q && !`${finding.title} ${finding.description} ${finding.file} ${finding.rule}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const severityIndex = (severity: Severity) => SEVERITY_ORDER.indexOf(severity);
    list.sort((a, b) => {
      if (sort === 'file') return a.file.localeCompare(b.file);
      if (sort === 'rule') return a.rule.localeCompare(b.rule);
      const diff = severityIndex(a.severity) - severityIndex(b.severity);
      if (diff !== 0) return diff;
      return a.confidence === b.confidence ? 0 : a.confidence === 'confirmed' ? -1 : 1;
    });
    return list;
  }, [report.findings, severityFilter, confidenceFilter, ruleFilter, query, sort, showHeuristic]);

  const ruleDescriptions = useMemo(() => new Map((meta?.rules ?? []).map((rule) => [rule.id, rule])), [meta]);

  const byRule = useMemo(() => {
    const grouped = new Map<string, Finding[]>();
    for (const finding of filtered) {
      grouped.set(finding.rule, [...(grouped.get(finding.rule) ?? []), finding]);
    }
    return [...grouped.entries()];
  }, [filtered]);

  const markdown = useMemo(() => {
    const lines = [`# Quality report — ${project.name}`, '', `Score: **${report.quality.score}/100** (grade ${report.quality.grade})`, ''];
    for (const severity of SEVERITY_ORDER) {
      const list = report.findings.filter((f) => f.severity === severity);
      if (list.length === 0) continue;
      lines.push(`## ${SEVERITY_STYLE[severity].label} (${list.length})`, '');
      for (const finding of list) {
        lines.push(`- [${finding.confidence}] **${finding.title}** — \`${finding.file}${finding.line ? `:${finding.line}` : ''}\``);
        lines.push(`  ${finding.description}`);
        if (finding.suggestion) lines.push(`  _Fix:_ ${finding.suggestion}`);
      }
      lines.push('');
    }
    return lines.join('\n');
  }, [report, project.name]);

  if (report.findings.length === 0) {
    return (
      <div className="panel p-6">
        <EmptyState
          icon={<Icon name="shield" size={20} />}
          title="No findings"
          description="Every enabled rule passed on this snapshot. That is rare — double-check the profile and exclusion rules if you expected results."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="panel flex items-center gap-3 p-4">
          <ScoreRing score={report.quality.score} grade={report.quality.grade} size={72} />
          <div>
            <p className="stat-label">Quality score</p>
            <p className="mt-0.5 text-xs text-ink-400">{report.quality.rulesRun} rules evaluated</p>
          </div>
        </div>
        <StatCard
          label="Confirmed findings"
          value={report.quality.byConfidence.confirmed}
          hint="derived from resolved imports / parsed syntax"
          accent="#34d399"
        />
        <StatCard label="Heuristic suggestions" value={report.quality.byConfidence.heuristic} hint="verify before acting" accent="#818cf8" />
        <StatCard
          label="Critical + high"
          value={report.quality.bySeverity.critical + report.quality.bySeverity.high}
          hint={`${report.quality.bySeverity.critical} critical · ${report.quality.bySeverity.high} high`}
          accent="#fb7185"
        />
      </div>

      <div className="panel p-4">
        <SectionHeader
          title="Findings"
          subtitle="Confirmed findings are direct static results; heuristic suggestions are pattern-based and may include false positives."
          actions={<CopyButton text={markdown} label="Copy as Markdown" />}
        />

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <button
              className={cx('rounded-full border px-2.5 py-1 text-2xs font-medium', severityFilter === 'all' ? 'border-ink-500 bg-ink-700/60 text-ink-100' : 'border-ink-700 text-ink-400 hover:text-ink-200')}
              onClick={() => setSeverityFilter('all')}
            >
              All ({report.findings.length})
            </button>
            {SEVERITY_ORDER.map((severity) => {
              const count = report.quality.bySeverity[severity];
              if (count === 0) return null;
              const style = SEVERITY_STYLE[severity];
              return (
                <button
                  key={severity}
                  className={cx('rounded-full border px-2.5 py-1 text-2xs font-medium transition-colors', severityFilter === severity ? `${style.border} ${style.bg} ${style.text}` : 'border-ink-700 text-ink-400 hover:text-ink-200')}
                  onClick={() => setSeverityFilter(severity)}
                >
                  {style.label} ({count})
                </button>
              );
            })}
          </div>
          <select className="input w-auto py-1 text-2xs" value={confidenceFilter} onChange={(event) => setConfidenceFilter(event.target.value as ConfidenceFilter)} aria-label="Confidence filter">
            <option value="all">All confidence</option>
            <option value="confirmed">Confirmed only</option>
            <option value="heuristic">Heuristic only</option>
          </select>
          <select className="input w-auto py-1 text-2xs" value={ruleFilter} onChange={(event) => setRuleFilter(event.target.value)} aria-label="Rule filter">
            <option value="all">All rules ({rules.length})</option>
            {rules.map(([ruleId, count]) => (
              <option key={ruleId} value={ruleId}>
                {ruleDescriptions.get(ruleId)?.title ?? ruleId} ({count})
              </option>
            ))}
          </select>
          <select className="input w-auto py-1 text-2xs" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} aria-label="Sort findings">
            <option value="severity">Severity first</option>
            <option value="file">File</option>
            <option value="rule">Rule</option>
          </select>
          <input className="input ml-auto w-44 py-1 text-2xs" placeholder="Filter text…" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>

        {filtered.length === 0 ? (
          <p className="rounded-lg border border-dashed border-ink-700 px-3 py-8 text-center text-xs text-ink-500">No findings match these filters.</p>
        ) : (
          <div className="space-y-5">
            {byRule.map(([ruleId, list]) => {
              const definition = ruleDescriptions.get(ruleId);
              return (
                <div key={ruleId}>
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <h3 className="text-xs font-semibold text-ink-100">{definition?.title ?? ruleId}</h3>
                    <Badge tone="muted">{list.length}</Badge>
                    {definition && <span className="text-2xs text-ink-500">{definition.description}</span>}
                  </div>
                  <ul className="space-y-1.5">
                    {list.map((finding) => (
                      <FindingCard key={finding.id} finding={finding} projectId={project.id} open={openId === finding.id} onToggle={() => setOpenId(openId === finding.id ? null : finding.id)} />
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <SectionHeader title="Severity distribution" />
          <div className="space-y-2">
            {SEVERITY_ORDER.map((severity) => {
              const count = report.quality.bySeverity[severity];
              const pct = report.findings.length ? (count / report.findings.length) * 100 : 0;
              return (
                <div key={severity}>
                  <div className="mb-0.5 flex items-center justify-between text-2xs">
                    <span className={SEVERITY_STYLE[severity].text}>{SEVERITY_STYLE[severity].label}</span>
                    <span className="font-mono text-ink-400">{count} · {pct.toFixed(0)}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-ink-800">
                    <div className={cx('h-full rounded-full', SEVERITY_STYLE[severity].bar)} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-2xs leading-relaxed text-ink-500">
            The score subtracts weighted penalties (critical 12, high 5, medium 2, low 0.6 per finding) from 100. It is a transparent heuristic for tracking
            regressions between runs, not a certification.
          </p>
        </div>

        <div className="panel p-4">
          <SectionHeader title="Rule coverage" subtitle="Rules that produced findings, with categories." />
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {rules.map(([ruleId, count]) => (
              <div key={ruleId} className="flex items-center gap-2 rounded border border-ink-800/60 px-2 py-1 text-2xs">
                <span className="font-mono text-ink-300">{ruleId}</span>
                <span className="truncate text-ink-500">{ruleDescriptions.get(ruleId)?.category ?? ''}</span>
                <span className="ml-auto font-mono text-ink-200">{count}</span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-2xs text-ink-500">
            Disable individual rules per project in <Link className="text-accent-300 hover:underline" to={`/projects/${project.id}/settings`}>project settings</Link> or through an analysis profile.
          </p>
        </div>
      </div>

      <label className="flex items-center gap-2 text-2xs text-ink-500">
        <input type="checkbox" checked={showHeuristic} onChange={(event) => setShowHeuristic(event.target.checked)} />
        include heuristic suggestions in this view
      </label>
      <p className="text-2xs text-ink-600">{formatNumber(filtered.length)} of {formatNumber(report.findings.length)} findings shown.</p>
    </div>
  );
}
