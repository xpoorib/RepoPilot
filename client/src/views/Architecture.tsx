import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useProjectOutlet } from './AnalysisGate';
import { MermaidDiagram } from '../components/MermaidDiagram';
import { Badge, CopyButton, SectionHeader, StatCard, Tabs } from '../components/primitives';
import { api } from '../lib/api';
import { cx, formatNumber, formatBytes } from '../lib/utils';
import type { ArchitectureEdge, ArchitectureNode } from '../lib/types';

type DiagramTab = 'folders' | 'modules' | 'entries';

function EdgeMatrix({ nodes, edges }: { nodes: ArchitectureNode[]; edges: ArchitectureEdge[] }) {
  const limited = nodes.slice(0, 14);
  const weight = useMemo(() => {
    const map = new Map<string, number>();
    for (const edge of edges) map.set(`${edge.from}\u0000${edge.to}`, edge.weight);
    return map;
  }, [edges]);
  const max = Math.max(1, ...edges.map((e) => e.weight));
  const label = (id: string) => (id === '.' ? 'root' : id.split('/').slice(-1)[0]);
  if (limited.length === 0) return <p className="text-xs text-ink-500">No folders to compare.</p>;
  return (
    <div className="overflow-auto">
      <table className="border-collapse text-2xs">
        <thead>
          <tr>
            <th className="sticky left-0 bg-ink-900 p-1 text-left text-ink-500">from \ to</th>
            {limited.map((node) => (
              <th key={node.id} className="p-1 text-ink-500" title={node.id}>
                <span className="inline-block max-w-[4.5rem] truncate align-bottom">{label(node.id)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {limited.map((row) => (
            <tr key={row.id}>
              <th className="sticky left-0 max-w-[9rem] truncate bg-ink-900 p-1 text-left font-mono font-normal text-ink-300" title={row.id}>
                {row.id === '.' ? 'root' : row.id}
              </th>
              {limited.map((column) => {
                const value = weight.get(`${row.id}\u0000${column.id}`) ?? 0;
                const intensity = value / max;
                return (
                  <td key={column.id} className="border border-ink-800/70 p-0 text-center">
                    <div
                      className="flex h-7 w-9 items-center justify-center font-mono"
                      style={{ backgroundColor: value === 0 ? 'transparent' : `rgba(31, 223, 196, ${0.1 + intensity * 0.55})`, color: value === 0 ? '#3b4f6d' : '#eafffb' }}
                      title={`${row.id} → ${column.id}: ${value} imports`}
                    >
                      {value || ''}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Architecture() {
  const { project, report, analysis } = useProjectOutlet();
  const [tab, setTab] = useState<DiagramTab>('folders');
  const [scope, setScope] = useState<'folders' | 'modules'>('modules');

  const { architecture } = report;
  const graph = scope === 'folders' ? architecture.folders : architecture.modules;
  const mermaidSource = tab === 'folders' ? architecture.mermaid.folderGraph : tab === 'modules' ? architecture.mermaid.moduleGraph : architecture.mermaid.entryPointMap;

  const folderCount = architecture.folders.nodes.length;
  const moduleCount = architecture.modules.nodes.length;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Folders mapped" value={folderCount} hint="top level" />
        <StatCard label="Modules mapped" value={moduleCount} hint="two levels deep" />
        <StatCard label="Entry points" value={architecture.entryPoints.length} hint={`${architecture.entryPoints.filter((e) => e.confidence === 'confirmed').length} confirmed`} />
        <StatCard label="Folder edges" value={architecture.folders.edges.length} hint={`${architecture.modules.edges.length} at module level`} />
      </div>

      <div className="panel p-4">
        <SectionHeader
          title="Project architecture"
          subtitle="Folder-level dependency flow generated from resolved imports. Edge labels are import counts."
          actions={
            <div className="flex items-center gap-2">
              <Tabs
                tabs={[
                  { id: 'folders', label: 'Folder graph' },
                  { id: 'modules', label: 'Module map' },
                  { id: 'entries', label: 'Entry points' },
                ]}
                active={tab}
                onChange={setTab}
              />
            </div>
          }
        />
        <MermaidDiagram source={mermaidSource} maxHeight={560} />
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink-800/70 pt-3">
          <span className="text-2xs text-ink-500">Export:</span>
          <CopyButton text={mermaidSource} label="Copy mermaid source" />
          <a className="btn px-2 py-1 text-2xs" href={api.analyses.downloadMermaidUrl(analysis.id)} download>
            Download .mmd
          </a>
          <a className="btn px-2 py-1 text-2xs" href={api.analyses.downloadReportUrl(analysis.id)} download>
            Download JSON report
          </a>
          <Link className="btn px-2 py-1 text-2xs" to={`/projects/${project.id}/docs`}>
            Open documentation drafts
          </Link>
          <span className="ml-auto text-2xs text-ink-600">Mermaid renders client-side with strict security level.</span>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="panel p-4 lg:col-span-3">
          <SectionHeader
            title="Dependency matrix"
            subtitle="Row → column import counts. Useful for spotting one-way layer leaks."
            actions={
              <Tabs
                tabs={[
                  { id: 'modules', label: 'Modules' },
                  { id: 'folders', label: 'Folders' },
                ]}
                active={scope}
                onChange={setScope}
              />
            }
          />
          <EdgeMatrix nodes={graph.nodes} edges={graph.edges} />
        </div>

        <div className="panel p-4 lg:col-span-2">
          <SectionHeader title="Entry points" subtitle="Detected from manifests, conventional paths and shebangs." />
          {architecture.entryPoints.length === 0 ? (
            <p className="text-xs text-ink-500">No entry points detected for this project.</p>
          ) : (
            <ul className="space-y-2">
              {architecture.entryPoints.map((entry) => (
                <li key={entry.path} className="rounded-lg border border-ink-800/70 bg-ink-900/50 p-2">
                  <div className="flex items-center gap-2">
                    <Badge tone={entry.confidence === 'confirmed' ? 'success' : 'muted'}>{entry.confidence}</Badge>
                    <span className="text-2xs uppercase tracking-wide text-ink-500">{entry.reason.replace(/-/g, ' ')}</span>
                  </div>
                  <Link className="mt-1 block truncate font-mono text-2xs text-ink-200 hover:text-accent-300" to={`/projects/${project.id}/explorer?file=${encodeURIComponent(entry.path)}`}>
                    {entry.path}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <SectionHeader title="Folder relationships" subtitle="Sorted by number of internal imports." />
          <div className="max-h-72 overflow-y-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>From</th>
                  <th>To</th>
                  <th className="text-right">Imports</th>
                </tr>
              </thead>
              <tbody>
                {architecture.folders.edges.slice(0, 30).map((edge) => (
                  <tr key={`${edge.from}-${edge.to}`}>
                    <td className="font-mono text-2xs">{edge.from === '.' ? 'root' : edge.from}</td>
                    <td className="font-mono text-2xs">{edge.to === '.' ? 'root' : edge.to}</td>
                    <td className="text-right font-mono text-2xs text-accent-300">{edge.weight}</td>
                  </tr>
                ))}
                {architecture.folders.edges.length === 0 && (
                  <tr>
                    <td colSpan={3} className="text-center text-xs text-ink-500">
                      No cross-folder imports resolved.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel p-4">
          <SectionHeader title="Architecture summary" />
          <dl className="grid grid-cols-2 gap-3 text-xs">
            {[
              ['Folders', String(folderCount)],
              ['Modules', String(moduleCount)],
              ['Resolved edges', formatNumber(report.edges.length)],
              ['External packages', formatNumber(report.graph.externalModules.length)],
              ['Cycles', String(report.cycles.length)],
              ['Snapshot size', formatBytes(report.project.totalBytes)],
            ].map(([label, value]) => (
              <div key={label} className="panel-flat p-2.5">
                <dt className="stat-label">{label}</dt>
                <dd className="mt-1 font-mono text-sm text-ink-100">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3">
            <p className="stat-label mb-1.5">External packages imported</p>
            <div className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
              {report.graph.externalModules.slice(0, 40).map((moduleName) => (
                <span key={moduleName} className="chip font-mono">
                  {moduleName}
                </span>
              ))}
              {report.graph.externalModules.length === 0 && <span className="text-2xs text-ink-500">None resolved.</span>}
            </div>
          </div>
        </div>
      </div>

      <div className="panel p-4">
        <SectionHeader title="Folder statistics" subtitle="Size and coupling per directory, deepest modules included." />
        <div className="max-h-80 overflow-y-auto">
          <table className="table-base">
            <thead>
              <tr>
                <th>Directory</th>
                <th className="text-right">Files</th>
                <th className="text-right">Lines</th>
                <th className="text-right">Complexity</th>
                <th className="text-right">Imports out</th>
                <th className="text-right">Imported by</th>
              </tr>
            </thead>
            <tbody>
              {report.modules.map((module) => (
                <tr key={module.path}>
                  <td className={cx('font-mono text-2xs', module.path === '.' && 'text-ink-500')}>{module.path === '.' ? 'project root' : module.path}</td>
                  <td className="text-right font-mono text-2xs">{module.files}</td>
                  <td className="text-right font-mono text-2xs">{formatNumber(module.lines)}</td>
                  <td className="text-right font-mono text-2xs">{module.complexity}</td>
                  <td className="text-right font-mono text-2xs">{module.imports}</td>
                  <td className="text-right font-mono text-2xs">{module.importedBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
