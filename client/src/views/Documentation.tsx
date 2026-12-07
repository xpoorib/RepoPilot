import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useProjectOutlet } from './AnalysisGate';
import { api } from '../lib/api';
import { cx, download } from '../lib/utils';
import { CopyButton, SectionHeader, Spinner } from '../components/primitives';
import { MarkdownView } from '../components/MarkdownView';
import { MermaidDiagram } from '../components/MermaidDiagram';
import type { DocumentationBundle } from '../lib/types';

type DocKey = keyof DocumentationBundle;

const DOCS: Array<{ id: DocKey; label: string; description: string; file: string }> = [
  { id: 'readme', label: 'README draft', description: 'Overview, stack, structure, quality snapshot and getting started.', file: 'README.draft.md' },
  { id: 'architecture', label: 'Architecture', description: 'Layer diagram, module map, entry points and cycles.', file: 'ARCHITECTURE.md' },
  { id: 'modules', label: 'Module reference', description: 'Directory breakdown with per-file exports and metrics.', file: 'MODULES.md' },
  { id: 'dependencies', label: 'Dependency report', description: 'External packages, unused modules and the raw edge list.', file: 'DEPENDENCIES.md' },
  { id: 'onboarding', label: 'Onboarding guide', description: 'A reading order for new engineers, with risks to watch.', file: 'ONBOARDING.md' },
  { id: 'jsonReport', label: 'JSON report', description: 'Machine-readable analysis for CI or other tooling.', file: 'repopilot-report.json' },
];

export function Documentation() {
  const { project, report, analysis, docsCache } = useProjectOutlet();
  const [searchParams, setSearchParams] = useSearchParams();
  const [docs, setDocs] = useState<DocumentationBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<DocKey>((searchParams.get('doc') as DocKey) || 'readme');
  const [target, setTarget] = useState(searchParams.get('target') ?? '');

  const load = useMemo(
    () =>
      async (impactTarget?: string) => {
        setLoading(true);
        setError(null);
        try {
          const request = impactTarget
            ? api.analyses.documentation(analysis.id, impactTarget)
            : api.analyses.documentation(analysis.id);
          const promise: Promise<DocumentationBundle> = request.then((result) => result.documentation);
          if (!impactTarget) docsCache.current = promise;
          setDocs(await promise);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setLoading(false);
        }
      },
    [analysis.id, docsCache],
  );

  useEffect(() => {
    void load(searchParams.get('target') ?? undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis.id]);

  const current = docs?.[active] ?? '';
  const activeMeta = DOCS.find((doc) => doc.id === active)!;

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <SectionHeader
          title="Documentation generator"
          subtitle="Drafts assembled from the analysis. Every document is editable text — treat the README as a starting point, not finished prose."
          actions={
            <div className="flex items-center gap-2">
              <button className="btn px-2 py-1 text-2xs" disabled={loading} onClick={() => void load(target || undefined)}>
                {loading ? <Spinner size={12} /> : null} Regenerate
              </button>
              <button
                className="btn btn-primary px-2 py-1 text-2xs"
                disabled={!docs}
                onClick={() => {
                  if (!docs) return;
                  const bundle = DOCS.map((doc) => `<!-- ${doc.file} -->\n\n${docs[doc.id]}`).join('\n\n---\n\n');
                  download(`${project.name}-docs.md`, bundle);
                }}
              >
                Export all as Markdown
              </button>
            </div>
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-2xs uppercase tracking-widest text-ink-500" htmlFor="impact-target">
            impact section
          </label>
          <input
            id="impact-target"
            className="input w-64 py-1 font-mono text-2xs"
            placeholder="optional: file path for a change-impact appendix"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          />
          <button
            className="btn px-2 py-1 text-2xs"
            onClick={() => {
              setSearchParams(target ? { doc: 'onboarding', target } : { doc: 'onboarding' }, { replace: true });
              setActive('onboarding');
              void load(target || undefined);
            }}
          >
            Build onboarding guide
          </button>
          <span className="text-2xs text-ink-600">Generated from {report.files.length} files · {report.edges.length} edges</span>
        </div>
      </div>

      {error && <div className="panel border-rose-500/30 p-4 text-xs text-rose-200">{error}</div>}

      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <div className="panel h-fit p-2">
          <ul className="space-y-0.5">
            {DOCS.map((doc) => (
              <li key={doc.id}>
                <button
                  className={cx(
                    'w-full rounded-lg px-2.5 py-2 text-left transition-colors',
                    active === doc.id ? 'bg-accent-500/10 text-accent-100' : 'text-ink-300 hover:bg-ink-800/60',
                  )}
                  onClick={() => {
                    setActive(doc.id);
                    setSearchParams({ doc: doc.id }, { replace: true });
                  }}
                >
                  <span className="block text-xs font-medium">{doc.label}</span>
                  <span className="mt-0.5 block text-[0.6rem] leading-relaxed text-ink-500">{doc.description}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-2 border-t border-ink-800/70 pt-2">
            <Link to={`/projects/${project.id}/architecture`} className="block rounded-lg px-2.5 py-1.5 text-2xs text-ink-400 hover:bg-ink-800/60 hover:text-ink-200">
              ↗ Architecture diagrams
            </Link>
            <a href={api.analyses.downloadReportUrl(analysis.id)} download className="block rounded-lg px-2.5 py-1.5 text-2xs text-ink-400 hover:bg-ink-800/60 hover:text-ink-200">
              ↓ Full JSON analysis
            </a>
          </div>
        </div>

        <div className="panel min-w-0 p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-ink-800/70 pb-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-ink-50">{activeMeta.label}</h3>
              <p className="truncate font-mono text-2xs text-ink-500">{activeMeta.file}</p>
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              {docs && <CopyButton text={current} label="Copy" />}
              <button className="btn px-2 py-1 text-2xs" disabled={!docs} onClick={() => download(activeMeta.file, current)}>
                Download
              </button>
            </div>
          </div>

          {loading && (
            <div className="flex items-center gap-2 py-8 text-xs text-ink-400">
              <Spinner size={14} /> Generating documentation…
            </div>
          )}

          {!loading && docs && (
            <>
              {active === 'jsonReport' ? (
                <pre className="code-block max-h-[70vh]">{current}</pre>
              ) : (
                <div className="max-h-[70vh] overflow-y-auto pr-1">
                  <MarkdownView markdown={current} />
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {!loading && docs && (active === 'architecture' || active === 'readme') && (
        <div className="panel p-4">
          <SectionHeader title="Live diagram preview" subtitle="Rendered from the same Mermaid output embedded in the document." />
          <MermaidDiagram source={report.architecture.mermaid.folderGraph} maxHeight={420} />
        </div>
      )}
    </div>
  );
}
