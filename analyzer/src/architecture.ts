import type {
  ArchitectureEdge,
  ArchitectureModel,
  ArchitectureNode,
  EntryPoint,
  FileAnalysis,
  SourceFile,
} from './types.js';

const posixDir = (p: string) => {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? '' : p.slice(0, idx);
};

const dirOf = (p: string) => {
  const d = posixDir(p);
  return d === '' ? '.' : d;
};

function folderDepth(path: string, maxDepth: number): string {
  const dir = dirOf(path);
  if (dir === '.') return '.';
  const parts = dir.split('/');
  return parts.slice(0, maxDepth).join('/');
}

function mermaidId(id: string): string {
  return 'n_' + id.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'root';
}

function mermaidLabel(label: string): string {
  return label.replace(/"/g, '&quot;').replace(/\[/g, '(').replace(/\]/g, ')');
}

export function buildArchitecture(
  files: SourceFile[],
  analyses: FileAnalysis[],
  edges: Array<{ from: string; to: string }>,
  entryPoints: EntryPoint[],
): ArchitectureModel {
  const buildGraph = (maxDepth: number) => {
    const nodes = new Map<string, { files: number; lines: number }>();
    for (const file of files) {
      const folder = folderDepth(file.path, maxDepth);
      const entry = nodes.get(folder) ?? { files: 0, lines: 0 };
      entry.files += 1;
      entry.lines += file.lines;
      nodes.set(folder, entry);
    }
    const edgeWeights = new Map<string, number>();
    for (const edge of edges) {
      const from = folderDepth(edge.from, maxDepth);
      const to = folderDepth(edge.to, maxDepth);
      if (from === to) continue;
      const key = `${from}\u0000${to}`;
      edgeWeights.set(key, (edgeWeights.get(key) ?? 0) + 1);
    }
    const architectureNodes: ArchitectureNode[] = [...nodes.entries()]
      .map(([id, v]) => ({ id, label: id === '.' ? 'root' : id, kind: 'dir' as const, files: v.files, lines: v.lines }))
      .sort((a, b) => a.id.localeCompare(b.id));
    const architectureEdges: ArchitectureEdge[] = [...edgeWeights.entries()]
      .map(([key, weight]) => {
        const [from, to] = key.split('\u0000');
        return { from, to, weight };
      })
      .sort((a, b) => b.weight - a.weight);
    return { nodes: architectureNodes, edges: architectureEdges };
  };

  const folders = buildGraph(1);
  const modules = buildGraph(2);

  const mermaidFor = (graph: { nodes: ArchitectureNode[]; edges: ArchitectureEdge[] }, title: string) => {
    const lines = [`%% ${title}`, 'flowchart LR'];
    const used = new Map<string, string>();
    for (const node of graph.nodes) {
      let id = mermaidId(node.id);
      let n = 2;
      while (used.has(id) && used.get(id) !== node.id) {
        id = `${mermaidId(node.id)}_${n}`;
        n += 1;
      }
      used.set(id, node.id);
      lines.push(`  ${id}["${mermaidLabel(node.label)}<br/><small>${node.files} files · ${node.lines} lines</small>"]`);
    }
    for (const edge of graph.edges) {
      const from = [...used.entries()].find(([, v]) => v === edge.from)?.[0];
      const to = [...used.entries()].find(([, v]) => v === edge.to)?.[0];
      if (!from || !to) continue;
      lines.push(`  ${from} -->|${edge.weight}| ${to}`);
    }
    lines.push('  classDef dir fill:#111827,stroke:#374151,color:#e5e7eb;');
    return lines.join('\n');
  };

  const entryLines = ['%% Entry point map', 'flowchart TD'];
  const entrySet = new Map(entryPoints.map((e) => [e.path, e]));
  for (const analysis of analyses) {
    const dir = folderDepth(analysis.path, 1);
    if (!entrySet.has(analysis.path) && analysis.imports.filter((i) => i.resolved).length === 0) continue;
  }
  const seenIds = new Set<string>();
  for (const ep of entryPoints.slice(0, 40)) {
    const id = mermaidId(`entry_${ep.path}`);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    entryLines.push(`  ${id}(["${mermaidLabel(ep.path)}"])`);
    entryLines.push(`  class ${id} entry;`);
  }
  for (const edge of edges) {
    if (!entrySet.has(edge.from)) continue;
    const from = mermaidId(`entry_${edge.from}`);
    const to = mermaidId(`dir_${folderDepth(edge.to, 1)}`);
    if (!seenIds.has(to)) {
      seenIds.add(to);
      entryLines.push(`  ${to}["${mermaidLabel(folderDepth(edge.to, 1))}"]`);
    }
    entryLines.push(`  ${from} -.-> ${to}`);
  }
  entryLines.push('  classDef entry fill:#0f766e,stroke:#5eead4,color:#ecfeff;');

  return {
    folders,
    modules,
    entryPoints,
    mermaid: {
      folderGraph: mermaidFor(folders, 'RepoPilot folder dependency graph'),
      moduleGraph: mermaidFor(modules, 'RepoPilot module dependency graph'),
      entryPointMap: entryLines.join('\n'),
    },
  };
}
