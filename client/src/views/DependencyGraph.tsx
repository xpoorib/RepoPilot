import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { ReactFlow } from '@xyflow/react';
import { useProjectOutlet } from './AnalysisGate';
import { cx, basename, dirname, formatNumber, languageColor, truncatePath } from '../lib/utils';
import { Badge, EmptyState, SectionHeader, Spinner } from '../components/primitives';

interface FileNodeData extends Record<string, unknown> {
  label: string;
  path: string;
  language: string;
  isEntry: boolean;
  inDegree: number;
  outDegree: number;
  highlight: 'none' | 'selected' | 'dependent' | 'dependency' | 'cycle';
}

const NODE_WIDTH = 210;
const NODE_HEIGHT = 46;

function FileNode({ data, selected }: NodeProps<Node<FileNodeData>>) {
  const colors: Record<string, string> = {
    selected: 'border-accent-400 shadow-glow',
    dependent: 'border-orange-500/70',
    dependency: 'border-sky-500/70',
    cycle: 'border-rose-500/70',
    none: 'border-ink-700',
  };
  return (
    <div
      className={cx(
        'flex items-center gap-2 rounded-lg border bg-ink-900/95 px-2.5 py-2 text-left transition-colors',
        colors[data.highlight],
        selected && 'border-accent-300',
      )}
      style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}
      title={data.path}
    >
      <Handle type="target" position={Position.Left} className="!h-1.5 !w-1.5 !border-0 !bg-ink-600" />
      <span className="h-6 w-1 shrink-0 rounded-full" style={{ backgroundColor: languageColor(data.language) }} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-mono text-[0.68rem] text-ink-100">{data.label}</p>
        <p className="truncate font-mono text-[0.58rem] text-ink-500">
          {data.isEntry ? '▶ entry · ' : ''}←{data.inDegree} →{data.outDegree}
        </p>
      </div>
      <Handle type="source" position={Position.Right} className="!h-1.5 !w-1.5 !border-0 !bg-ink-600" />
    </div>
  );
}

const nodeTypes = { file: FileNode };

function layoutGraph(paths: string[], edges: Array<{ from: string; to: string }>): Map<string, { x: number; y: number }> {
  // Directory-clustered layered layout: rank by longest path from a root (LTR columns),
  // groups stacked vertically per directory.
  const out = new Map<string, Set<string>>();
  const indeg = new Map<string, number>();
  for (const p of paths) {
    out.set(p, new Set());
    indeg.set(p, 0);
  }
  for (const e of edges) {
    if (!out.has(e.from) || !indeg.has(e.to)) continue;
    if (out.get(e.from)!.has(e.to)) continue;
    out.get(e.from)!.add(e.to);
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  // Rank via BFS from sources; cycle-safe because visited set bounds iterations.
  const rank = new Map<string, number>();
  const queue: string[] = [...paths].filter((p) => (indeg.get(p) ?? 0) === 0);
  for (const p of queue) rank.set(p, 0);
  const guard = new Set<string>();
  while (queue.length) {
    const node = queue.shift()!;
    if (guard.has(node)) continue;
    guard.add(node);
    const r = rank.get(node) ?? 0;
    for (const next of out.get(node) ?? []) {
      const current = rank.get(next) ?? 0;
      if (current < r + 1) rank.set(next, Math.min(r + 1, 12));
      if (!guard.has(next)) queue.push(next);
    }
  }
  for (const p of paths) if (!rank.has(p)) rank.set(p, 0);

  const byColumn = new Map<number, string[]>();
  for (const p of paths) {
    const column = rank.get(p) ?? 0;
    if (!byColumn.has(column)) byColumn.set(column, []);
    byColumn.get(column)!.push(p);
  }
  const positions = new Map<string, { x: number; y: number }>();
  for (const [column, list] of byColumn) {
    list.sort((a, b) => {
      const dirCompare = dirname(a).localeCompare(dirname(b));
      return dirCompare !== 0 ? dirCompare : a.localeCompare(b);
    });
    list.forEach((p, index) => {
      positions.set(p, { x: column * (NODE_WIDTH + 90), y: index * (NODE_HEIGHT + 18) });
    });
  }
  return positions;
}

function GraphCanvas() {
  const { project, report } = useProjectOutlet();
  const [scope, setScope] = useState<string>('__all__');
  const [languageFilter, setLanguageFilter] = useState<string>('all');
  const [kindFilter, setKindFilter] = useState<'all' | 'code' | 'test'>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [showCyclesOnly, setShowCyclesOnly] = useState(false);
  const [showEdges, setShowEdges] = useState(true);
  const [limit, setLimit] = useState(60);
  const { fitView, setCenter, getZoom } = useReactFlow();

  const directories = useMemo(() => {
    const set = new Set<string>();
    for (const file of report.files) {
      const parts = file.path.split('/');
      for (let i = 1; i < parts.length; i += 1) set.add(parts.slice(0, i).join('/'));
    }
    return [...set].sort();
  }, [report.files]);

  const cycleNodes = useMemo(() => new Set(report.cycles.flatMap((c) => c.cycle)), [report.cycles]);
  const entrySet = useMemo(() => new Set(report.architecture.entryPoints.map((e) => e.path)), [report.architecture.entryPoints]);
  const languageById = useMemo(() => new Map(report.files.map((f) => [f.path, f.language])), [report.files]);
  const kindById = useMemo(() => new Map(report.files.map((f) => [f.path, f.kind])), [report.files]);

  // Files that take part in the dependency graph (have at least one edge).
  const graphPaths = useMemo(() => {
    const set = new Set<string>();
    for (const edge of report.edges) {
      set.add(edge.from);
      set.add(edge.to);
    }
    return set;
  }, [report.edges]);

  const filteredPaths = useMemo(() => {
    let paths = [...graphPaths];
    if (scope !== '__all__') paths = paths.filter((p) => p === scope || p.startsWith(`${scope}/`));
    if (languageFilter !== 'all') paths = paths.filter((p) => languageById.get(p) === languageFilter);
    if (kindFilter !== 'all') paths = paths.filter((p) => (kindFilter === 'code' ? kindById.get(p) === 'code' : kindById.get(p) === 'test'));
    if (showCyclesOnly) paths = paths.filter((p) => cycleNodes.has(p));
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      paths = paths.filter((p) => p.toLowerCase().includes(q));
    }
    // Keep the highest-degree files when over the limit.
    if (paths.length > limit) {
      paths = paths
        .map((p) => ({ p, score: (report.graph.inDegree[p] ?? 0) + (report.graph.outDegree[p] ?? 0) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((x) => x.p);
    }
    return paths;
  }, [graphPaths, scope, languageFilter, kindFilter, showCyclesOnly, search, limit, languageById, kindById, cycleNodes, report.graph]);

  const visible = useMemo(() => new Set(filteredPaths), [filteredPaths]);
  const visibleEdges = useMemo(() => report.edges.filter((e) => visible.has(e.from) && visible.has(e.to)), [report.edges, visible]);

  const dependents = useMemo(() => (selected ? new Set(report.edges.filter((e) => e.to === selected).map((e) => e.from)) : new Set<string>()), [selected, report.edges]);
  const dependencies = useMemo(() => (selected ? new Set(report.edges.filter((e) => e.from === selected).map((e) => e.to)) : new Set<string>()), [selected, report.edges]);

  const positions = useMemo(() => layoutGraph(filteredPaths, visibleEdges), [filteredPaths, visibleEdges]);

  const nodes = useMemo<Node<FileNodeData>[]>(
    () =>
      filteredPaths.map((path) => {
        const position = positions.get(path) ?? { x: 0, y: 0 };
        let highlight: FileNodeData['highlight'] = 'none';
        if (selected === path) highlight = 'selected';
        else if (dependents.has(path)) highlight = 'dependent';
        else if (dependencies.has(path)) highlight = 'dependency';
        else if (cycleNodes.has(path)) highlight = 'cycle';
        return {
          id: path,
          type: 'file',
          position,
          data: {
            label: truncatePath(path, 30),
            path,
            language: languageById.get(path) ?? 'unknown',
            isEntry: entrySet.has(path),
            inDegree: report.graph.inDegree[path] ?? 0,
            outDegree: report.graph.outDegree[path] ?? 0,
            highlight,
          },
        };
      }),
    [filteredPaths, positions, selected, dependents, dependencies, cycleNodes, entrySet, languageById, report.graph],
  );

  const edges = useMemo<Edge[]>(() => {
    if (!showEdges) return [];
    return visibleEdges.map((edge) => {
      const isSelected = selected && (edge.from === selected || edge.to === selected);
      const inCycle = report.cycles.some((c) => c.cycle.includes(edge.from) && c.cycle.includes(edge.to));
      return {
        id: `${edge.from}->${edge.to}`,
        source: edge.from,
        target: edge.to,
        animated: Boolean(isSelected),
        style: {
          stroke: inCycle ? '#f43f5e' : isSelected ? '#1fdfc4' : '#334764',
          strokeWidth: isSelected ? 1.8 : 1,
          opacity: selected && !isSelected ? 0.15 : inCycle ? 0.85 : 0.6,
        },
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: inCycle ? '#f43f5e' : isSelected ? '#1fdfc4' : '#334764' },
      };
    });
  }, [visibleEdges, selected, showEdges, report.cycles]);

  useEffect(() => {
    const timer = setTimeout(() => fitView({ padding: 0.16, duration: 300 }), 60);
    return () => clearTimeout(timer);
  }, [filteredPaths.length, scope, fitView]);

  const onNodeClick = useCallback(
    (_: React.MouseEvent, node: Node) => {
      setSelected((current) => (current === node.id ? null : node.id));
      const position = positions.get(node.id);
      if (position) setCenter(position.x + NODE_WIDTH / 2, position.y + NODE_HEIGHT / 2, { zoom: Math.max(getZoom(), 0.7), duration: 400 });
    },
    [positions, setCenter, getZoom],
  );

  const selectedInfo = selected
    ? {
        path: selected,
        inbound: report.edges.filter((e) => e.to === selected),
        outbound: report.edges.filter((e) => e.from === selected),
      }
    : null;

  return (
    <div className="space-y-3">
      <div className="panel flex flex-wrap items-center gap-2 p-3">
        <div className="relative">
          <input className="input w-48 py-1 text-2xs" placeholder="Filter files…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <select className="input w-auto py-1 text-2xs" value={scope} onChange={(event) => setScope(event.target.value)} aria-label="Directory scope">
          <option value="__all__">All directories</option>
          {directories.map((dir) => (
            <option key={dir} value={dir}>
              {dir}/
            </option>
          ))}
        </select>
        <select className="input w-auto py-1 text-2xs" value={languageFilter} onChange={(event) => setLanguageFilter(event.target.value)} aria-label="Language filter">
          <option value="all">All languages</option>
          {[...new Set(report.files.map((f) => f.language))].sort().map((language) => (
            <option key={language} value={language}>
              {language}
            </option>
          ))}
        </select>
        <select className="input w-auto py-1 text-2xs" value={kindFilter} onChange={(event) => setKindFilter(event.target.value as typeof kindFilter)} aria-label="File type filter">
          <option value="all">Code + tests</option>
          <option value="code">Production code</option>
          <option value="test">Tests only</option>
        </select>
        <label className="flex items-center gap-1.5 text-2xs text-ink-400">
          <input type="checkbox" checked={showCyclesOnly} onChange={(event) => setShowCyclesOnly(event.target.checked)} className="accent-accent-500" />
          cycles only
        </label>
        <label className="flex items-center gap-1.5 text-2xs text-ink-400">
          <input type="checkbox" checked={showEdges} onChange={(event) => setShowEdges(event.target.checked)} className="accent-accent-500" />
          show edges
        </label>
        <select className="input ml-auto w-auto py-1 text-2xs" value={limit} onChange={(event) => setLimit(Number(event.target.value))} aria-label="Node limit">
          {[30, 60, 100, 160, 250].map((value) => (
            <option key={value} value={value}>
              max {value} nodes
            </option>
          ))}
        </select>
        <span className="font-mono text-2xs text-ink-500">
          {filteredPaths.length} nodes · {visibleEdges.length} edges
        </span>
      </div>

      {filteredPaths.length === 0 ? (
        <EmptyState
          title="No modules match these filters"
          description="The dependency graph shows files with at least one resolved internal import. Try widening the directory scope or clearing filters."
        />
      ) : (
        <div className="panel relative h-[62vh] overflow-hidden p-0">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodeClick={onNodeClick}
            onPaneClick={() => setSelected(null)}
            fitView
            minZoom={0.08}
            maxZoom={2.2}
            proOptions={{ hideAttribution: true }}
            nodesDraggable
            nodesConnectable={false}
            elementsSelectable
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#1b2637" />
            <Controls showInteractive={false} />
            <MiniMap
              pannable
              zoomable
              nodeColor={(node) => (cycleNodes.has(String(node.id)) ? '#f43f5e' : entrySet.has(String(node.id)) ? '#1fdfc4' : '#334764')}
              maskColor="rgba(7,11,18,0.75)"
            />
          </ReactFlow>
          <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-1 rounded-lg border border-ink-700/70 bg-ink-950/80 px-2.5 py-2 text-[0.6rem] text-ink-400">
            <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-accent-400" /> entry point</span>
            <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-rose-400" /> in a cycle</span>
            <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-orange-400" /> dependent of selection</span>
            <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-sky-400" /> dependency of selection</span>
          </div>
        </div>
      )}

      {selectedInfo && (
        <div className="grid gap-3 lg:grid-cols-3">
          <div className="panel p-3 lg:col-span-1">
            <p className="stat-label">Selected</p>
            <p className="mt-1 break-all font-mono text-xs text-ink-100">{selectedInfo.path}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone="muted">{languageById.get(selectedInfo.path)}</Badge>
              {entrySet.has(selectedInfo.path) && <Badge tone="accent">entry</Badge>}
              {cycleNodes.has(selectedInfo.path) && <Badge tone="danger">cycle</Badge>}
            </div>
            <div className="mt-3 flex gap-2">
              <Link className="btn px-2 py-1 text-2xs" to={`/projects/${project.id}/explorer?file=${encodeURIComponent(selectedInfo.path)}`}>
                Open file
              </Link>
              <Link className="btn px-2 py-1 text-2xs" to={`/projects/${project.id}/impact?file=${encodeURIComponent(selectedInfo.path)}`}>
                Impact
              </Link>
            </div>
          </div>
          <div className="panel p-3">
            <p className="stat-label">Imported by ({selectedInfo.inbound.length})</p>
            <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
              {selectedInfo.inbound.length === 0 && <li className="text-2xs text-ink-500">No importers — this is a graph root.</li>}
              {selectedInfo.inbound.map((edge) => (
                <li key={edge.from}>
                  <button className="truncate font-mono text-2xs text-orange-300 hover:text-orange-200" onClick={() => setSelected(edge.from)}>
                    {edge.from}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="panel p-3">
            <p className="stat-label">Imports ({selectedInfo.outbound.length})</p>
            <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
              {selectedInfo.outbound.length === 0 && <li className="text-2xs text-ink-500">No internal imports — this is a leaf.</li>}
              {selectedInfo.outbound.map((edge) => (
                <li key={edge.to}>
                  <button className="truncate font-mono text-2xs text-sky-300 hover:text-sky-200" onClick={() => setSelected(edge.to)}>
                    {edge.to}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="panel p-4">
          <SectionHeader title="Circular dependencies" subtitle="Confirmed cycles in the resolved import graph." />
          {report.cycles.length === 0 ? (
            <p className="text-xs text-emerald-300">No cycles detected.</p>
          ) : (
            <ul className="max-h-56 space-y-1.5 overflow-y-auto">
              {report.cycles.map((cycle, i) => (
                <li key={i} className="rounded border border-rose-500/20 bg-rose-500/5 p-2 font-mono text-2xs text-rose-200/90">
                  {cycle.cycle.map((path, index) => (
                    <React.Fragment key={path}>
                      <button className="hover:underline" onClick={() => setSelected(path)}>
                        {basename(path)}
                      </button>
                      <span className="text-rose-500/70"> → </span>
                      {index === cycle.cycle.length - 1 && <span className="text-rose-400/70">{basename(cycle.cycle[0])}</span>}
                    </React.Fragment>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="panel p-4">
          <SectionHeader title="Likely unused modules" subtitle="Heuristic: no non-test importer inside the project." />
          {report.graph.likelyUnused.length === 0 ? (
            <p className="text-xs text-ink-400">Every module is imported at least once.</p>
          ) : (
            <ul className="max-h-56 space-y-1 overflow-y-auto">
              {report.graph.likelyUnused.map((path) => (
                <li key={path} className="flex items-center gap-2">
                  <button className="truncate font-mono text-2xs text-indigo-200 hover:underline" onClick={() => setSelected(path)}>
                    {path}
                  </button>
                  <Badge tone="muted" className="ml-auto shrink-0">
                    {formatNumber(report.graph.inDegree[path] ?? 0)} importers
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

export function DependencyGraph() {
  return (
    <ReactFlowProvider>
      <GraphCanvas />
    </ReactFlowProvider>
  );
}
