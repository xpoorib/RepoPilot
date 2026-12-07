import type { CircularDependency, DependencyEdge, FileAnalysis, GraphStats } from './types.js';

export interface AdjacencyIndex {
  /** from -> set of to */
  out: Map<string, Set<string>>;
  in: Map<string, Set<string>>;
  nodes: Set<string>;
}

export function buildAdjacency(edges: DependencyEdge[], extraNodes: Iterable<string> = []): AdjacencyIndex {
  const out = new Map<string, Set<string>>();
  const inn = new Map<string, Set<string>>();
  const nodes = new Set<string>(extraNodes);
  for (const edge of edges) {
    nodes.add(edge.from);
    nodes.add(edge.to);
    if (!out.has(edge.from)) out.set(edge.from, new Set());
    out.get(edge.from)!.add(edge.to);
    if (!inn.has(edge.to)) inn.set(edge.to, new Set());
    inn.get(edge.to)!.add(edge.from);
  }
  return { out, in: inn, nodes };
}

/** Tarjan's strongly connected components (iterative). */
export function stronglyConnectedComponents(adj: AdjacencyIndex): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const result: string[][] = [];
  let counter = 0;

  for (const root of adj.nodes) {
    if (index.has(root)) continue;
    // Explicit call stack: frames of [node, neighbourIndex]
    const callStack: Array<{ node: string; neighbours: string[]; i: number }> = [];
    const enter = (node: string) => {
      index.set(node, counter);
      low.set(node, counter);
      counter += 1;
      stack.push(node);
      onStack.add(node);
      callStack.push({ node, neighbours: [...(adj.out.get(node) ?? [])], i: 0 });
    };
    enter(root);

    while (callStack.length) {
      const frame = callStack[callStack.length - 1];
      if (frame.i < frame.neighbours.length) {
        const next = frame.neighbours[frame.i];
        frame.i += 1;
        if (!index.has(next)) {
          enter(next);
        } else if (onStack.has(next)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(next)!));
        }
      } else {
        callStack.pop();
        if (callStack.length) {
          const parent = callStack[callStack.length - 1];
          low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!));
        }
        if (low.get(frame.node) === index.get(frame.node)) {
          const component: string[] = [];
          let member: string;
          do {
            member = stack.pop()!;
            onStack.delete(member);
            component.push(member);
          } while (member !== frame.node);
          result.push(component.reverse());
        }
      }
    }
  }
  return result;
}

/**
 * Enumerate elementary cycles. Correct and bounded: cycles are found per
 * strongly connected component with a DFS that only starts at the component's
 * smallest node, and duplicate rotations are suppressed.
 */
export function findCycles(adj: AdjacencyIndex, limit = 250): CircularDependency[] {
  const components = stronglyConnectedComponents(adj);
  const cycles: CircularDependency[] = [];
  const seen = new Set<string>();

  for (const component of components) {
    if (cycles.length >= limit) break;
    const size = component.length;
    const hasSelfLoop = size === 1 && (adj.out.get(component[0])?.has(component[0]) ?? false);
    if (size === 1 && !hasSelfLoop) continue;
    if (hasSelfLoop) {
      cycles.push({ cycle: [component[0]], length: 1 });
      continue;
    }
    if (size > 60) continue; // skip pathological SCCs; report via hub metrics instead

    const inComponent = new Set(component);
    const ordered = [...component].sort();

    // Enumerate cycles through each start node, only visiting nodes after start.
    for (let startIdx = 0; startIdx < ordered.length && cycles.length < limit; startIdx += 1) {
      const start = ordered[startIdx];
      const path: string[] = [start];
      const onPath = new Set([start]);

      const dfs = (node: string) => {
        if (cycles.length >= limit) return;
        const neighbours = [...(adj.out.get(node) ?? [])].filter((n) => inComponent.has(n)).sort();
        for (const next of neighbours) {
          if (next === start) {
            const key = canonicalKey(path);
            if (!seen.has(key)) {
              seen.add(key);
              cycles.push({ cycle: [...path], length: path.length });
            }
            continue;
          }
          if (onPath.has(next)) continue;
          // Prune: only traverse nodes greater than start to avoid rotations.
          if (next < start) continue;
          onPath.add(next);
          path.push(next);
          dfs(next);
          path.pop();
          onPath.delete(next);
        }
      };
      dfs(start);
    }
  }

  return cycles.sort((a, b) => a.length - b.length || a.cycle[0].localeCompare(b.cycle[0]));
}

export function canonicalKey(cycle: string[]): string {
  if (cycle.length === 0) return '';
  let minIdx = 0;
  for (let i = 1; i < cycle.length; i += 1) if (cycle[i] < cycle[minIdx]) minIdx = i;
  return [...cycle.slice(minIdx), ...cycle.slice(0, minIdx)].join(' -> ');
}

export function canonicalCycle(cycle: string[]): string[] {
  if (cycle.length === 0) return cycle;
  let minIdx = 0;
  for (let i = 1; i < cycle.length; i += 1) if (cycle[i] < cycle[minIdx]) minIdx = i;
  return [...cycle.slice(minIdx), ...cycle.slice(0, minIdx)];
}

/** Shortest dependency chain from `from` to `to`, inclusive. */
export function shortestPath(adj: AdjacencyIndex, from: string, to: string, maxDepth = 12): string[] | null {
  if (from === to) return [from];
  const queue: Array<{ node: string; path: string[] }> = [{ node: from, path: [from] }];
  const visited = new Set([from]);
  while (queue.length) {
    const { node, path } = queue.shift()!;
    if (path.length > maxDepth) continue;
    for (const next of adj.out.get(node) ?? []) {
      if (next === to) return [...path, next];
      if (!visited.has(next)) {
        visited.add(next);
        queue.push({ node: next, path: [...path, next] });
      }
    }
  }
  return null;
}

function reachable(adj: AdjacencyIndex, root: string, direction: 'in' | 'out'): string[] {
  const visited = new Set<string>([root]);
  const queue = [root];
  while (queue.length) {
    const node = queue.shift()!;
    const neighbours = direction === 'in' ? adj.in.get(node) : adj.out.get(node);
    for (const n of neighbours ?? []) {
      if (visited.has(n)) continue;
      visited.add(n);
      queue.push(n);
    }
  }
  visited.delete(root);
  return [...visited].sort();
}

export interface ImpactResult {
  target: string;
  directDependents: string[];
  indirectDependents: string[];
  directDependencies: string[];
  transitiveDependencies: string[];
  relatedModules: string[];
  riskScore: number;
  riskLevel: 'low' | 'moderate' | 'high' | 'critical';
  factors: Array<{ label: string; detail: string; weight: number }>;
}

const dirOf = (p: string) => {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? '.' : p.slice(0, idx);
};

export function computeImpact(
  adj: AdjacencyIndex,
  target: string,
  analyses: Map<string, FileAnalysis>,
  entryPoints: Set<string>,
): ImpactResult {
  const direct = [...(adj.in.get(target) ?? [])].sort();
  const directDeps = [...(adj.out.get(target) ?? [])].sort();
  const indirect = reachable(adj, target, 'in').filter((p) => !direct.includes(p));
  const transitiveDeps = reachable(adj, target, 'out');

  const targetDir = dirOf(target);
  const relatedModules = [...new Set([...direct, ...indirect].map(dirOf))].filter((d) => d !== targetDir).sort();

  const targetAnalysis = analyses.get(target);
  const complexity = targetAnalysis?.complexity ?? 0;
  const sloc = targetAnalysis?.sloc ?? 0;
  const isEntry = entryPoints.has(target);
  const touchesEntryPoints = indirect.filter((p) => entryPoints.has(p)).length;

  const factors: Array<{ label: string; detail: string; weight: number }> = [
    { label: 'Direct dependents', detail: `${direct.length} file(s) import this module`, weight: Math.min(30, direct.length * 4) },
    { label: 'Indirect dependents', detail: `${indirect.length} file(s) reachable through the dependency graph`, weight: Math.min(25, Math.round(indirect.length * 1.5)) },
    { label: 'Transitive dependencies', detail: `${transitiveDeps.length} module(s) this file pulls in`, weight: Math.min(10, Math.round(transitiveDeps.length * 0.5)) },
    { label: 'File complexity', detail: `complexity score ${complexity}, ${sloc} significant lines`, weight: Math.min(15, Math.round(complexity / 4)) },
  ];
  if (touchesEntryPoints > 0) {
    factors.push({ label: 'Reaches entry points', detail: `${touchesEntryPoints} entry point(s) depend on this module`, weight: Math.min(15, touchesEntryPoints * 5) });
  }
  if (isEntry) factors.push({ label: 'Is an entry point', detail: 'Changes here affect application bootstrap', weight: 10 });

  const riskScore = Math.min(100, factors.reduce((sum, f) => sum + f.weight, 0));
  const riskLevel = riskScore >= 75 ? 'critical' : riskScore >= 50 ? 'high' : riskScore >= 25 ? 'moderate' : 'low';

  return {
    target,
    directDependents: direct,
    indirectDependents: indirect,
    directDependencies: directDeps,
    transitiveDependencies: transitiveDeps,
    relatedModules,
    riskScore,
    riskLevel,
    factors,
  };
}

export function graphStats(
  adj: AdjacencyIndex,
  edges: DependencyEdge[],
  analyses: Map<string, FileAnalysis>,
  externalModules: string[],
  externalEdgeCount: number,
  knownEntryPoints: Set<string>,
): GraphStats {
  const inDegree: Record<string, number> = {};
  const outDegree: Record<string, number> = {};
  for (const node of adj.nodes) {
    inDegree[node] = adj.in.get(node)?.size ?? 0;
    outDegree[node] = adj.out.get(node)?.size ?? 0;
  }

  const conventionalEntry = (n: string) =>
    knownEntryPoints.has(n) ||
    /(^|\/)(index|main|server|app|cli|cli\.ts|mod)\.(ts|tsx|js|jsx|mjs|go|py)$/.test(n) ||
    /(^|\/)(__main__|manage)\.py$/.test(n);

  const roots = [...adj.nodes]
    .filter((n) => analyses.has(n) && (adj.in.get(n)?.size ?? 0) === 0 && !conventionalEntry(n))
    .sort();
  const leaves = [...adj.nodes].filter((n) => (adj.out.get(n)?.size ?? 0) === 0).sort();

  const hubs = [...adj.nodes]
    .map((path) => ({
      path,
      inDegree: inDegree[path] ?? 0,
      outDegree: outDegree[path] ?? 0,
      score: (inDegree[path] ?? 0) * 2 + (outDegree[path] ?? 0),
    }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, 40);

  // Only non-test dependents keep a module "used".
  const nonTestIn = (n: string) => edges.some((e) => e.to === n && !e.isTestSource);
  const likelyUnused = [...adj.nodes]
    .filter((n) => {
      if (nonTestIn(n)) return false;
      if (/(^|\/)(__tests__|tests?|spec|e2e)(\/|$)/.test(n) || /\.(test|spec)\.[a-z]+$/.test(n) || /(^|\/)test_.*\.py$/.test(n) || /_test\.(py|go)$/.test(n)) return false;
      if (analyses.get(n)?.language === 'json' || analyses.get(n)?.language === 'markdown') return false;
      if (conventionalEntry(n)) return false;
      if (/(^|\/)(index|mod|__init__|main|setup|conftest|vite\.config|tailwind\.config|eslint\.config|vitest\.config|next\.config|tsconfig|postcss\.config|prettier\.config|jest\.config|playwright\.config)\.[a-z]+$/i.test(n)) return false;
      if (/\.d\.ts$/.test(n)) return false;
      if (/(^|\/)(pages|routes|commands)\//.test(n)) return false;
      if (/(^|\/)(__tests__|tests?|spec|e2e)(\/|$)/.test(n)) return false;
      if (/\.(test|spec|stories)\.[a-z]+$/.test(n)) return false;
      if (/(^|\/)(migrations?|seeders?|scripts?|fixtures?|samples?)\//.test(n)) return false;
      if (/(^|\/)bin\//.test(n)) return false;
      const analysis = analyses.get(n);
      if (!analysis) return false;
      if (analysis.exports.length === 0) return false;
      return true;
    })
    .sort();

  return {
    nodes: adj.nodes.size,
    edges: edges.length,
    externalModules: [...new Set(externalModules)].sort(),
    externalEdgeCount,
    inDegree,
    outDegree,
    roots,
    leaves,
    hubs,
    likelyUnused,
  };
}
