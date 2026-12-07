import { describe, expect, it } from 'vitest';
import { buildAdjacency, findCycles, computeImpact, shortestPath, stronglyConnectedComponents, graphStats } from '../src/graph.js';
import type { DependencyEdge, FileAnalysis } from '../src/types.js';

const edge = (from: string, to: string, isTestSource = false): DependencyEdge => ({
  from,
  to,
  specifier: `./${to.split('/').pop()}`,
  symbols: [],
  kind: 'static',
  isTestSource,
});

const analysis = (path: string, overrides: Partial<FileAnalysis> = {}): FileAnalysis => ({
  path,
  language: 'typescript',
  imports: [],
  exports: [{ name: 'x', kind: 'named', line: 1 }],
  complexity: 5,
  maxNesting: 1,
  functionCount: 1,
  commentLines: 0,
  hasDocComment: false,
  parseErrors: 0,
  parser: 'tree-sitter',
  loc: 10,
  sloc: 8,
  ...overrides,
});

describe('findCycles', () => {
  it('finds a two-node cycle', () => {
    const adj = buildAdjacency([edge('a', 'b'), edge('b', 'a')]);
    const cycles = findCycles(adj);
    expect(cycles).toHaveLength(1);
    expect(cycles[0].cycle).toEqual(['a', 'b']);
  });

  it('finds self loops', () => {
    const adj = buildAdjacency([edge('a', 'a')]);
    const cycles = findCycles(adj);
    expect(cycles).toHaveLength(1);
    expect(cycles[0].length).toBe(1);
  });

  it('finds a three-node cycle and deduplicates rotations', () => {
    const adj = buildAdjacency([edge('a', 'b'), edge('b', 'c'), edge('c', 'a')]);
    const cycles = findCycles(adj);
    expect(cycles).toHaveLength(1);
    expect(cycles[0].cycle).toEqual(['a', 'b', 'c']);
  });

  it('reports only genuine cycles in a diamond graph', () => {
    const adj = buildAdjacency([edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')]);
    expect(findCycles(adj)).toHaveLength(0);
  });

  it('finds distinct cycles inside one SCC', () => {
    const adj = buildAdjacency([edge('a', 'b'), edge('b', 'a'), edge('b', 'c'), edge('c', 'b')]);
    const cycles = findCycles(adj);
    const keys = cycles.map((c) => c.cycle.join('->')).sort();
    expect(keys).toContain('a->b');
    expect(keys).toContain('b->c');
  });

  it('handles a long chain without cycles', () => {
    const edges = Array.from({ length: 200 }, (_, i) => edge(`n${i}`, `n${i + 1}`));
    expect(findCycles(buildAdjacency(edges))).toHaveLength(0);
  });
});

describe('stronglyConnectedComponents', () => {
  it('groups cyclic regions', () => {
    const adj = buildAdjacency([edge('a', 'b'), edge('b', 'a'), edge('c', 'a')]);
    const components = stronglyConnectedComponents(adj).map((c) => c.sort());
    expect(components).toContainEqual(['a', 'b']);
    expect(components).toContainEqual(['c']);
  });
});

describe('shortestPath', () => {
  it('returns a dependency chain', () => {
    const adj = buildAdjacency([edge('a', 'b'), edge('b', 'c'), edge('c', 'd')]);
    expect(shortestPath(adj, 'a', 'd')).toEqual(['a', 'b', 'c', 'd']);
  });

  it('returns null when unreachable', () => {
    const adj = buildAdjacency([edge('a', 'b'), edge('c', 'd')]);
    expect(shortestPath(adj, 'a', 'd')).toBeNull();
  });
});

describe('computeImpact', () => {
  it('separates direct and indirect dependents and scores risk', () => {
    const edges = [edge('app/main.ts', 'lib/a.ts'), edge('lib/a.ts', 'lib/core.ts'), edge('app/x.ts', 'lib/a.ts'), edge('lib/a.ts', 'lib/util.ts')];
    const adj = buildAdjacency(edges);
    const analyses = new Map([['lib/a.ts', analysis('lib/a.ts', { complexity: 20, sloc: 150 })]]);
    const impact = computeImpact(adj, 'lib/a.ts', analyses, new Set(['app/main.ts']));
    expect(impact.directDependents).toEqual(['app/main.ts', 'app/x.ts']);
    expect(impact.indirectDependents).toEqual([]);
    expect(impact.directDependencies).toEqual(['lib/core.ts', 'lib/util.ts']);
    expect(impact.riskScore).toBeGreaterThan(0);
    expect(impact.riskScore).toBeLessThanOrEqual(100);
    expect(['low', 'moderate', 'high', 'critical']).toContain(impact.riskLevel);
    expect(impact.factors.length).toBeGreaterThanOrEqual(4);
  });

  it('walks transitive dependents', () => {
    const edges = [edge('top.ts', 'mid.ts'), edge('mid.ts', 'target.ts')];
    const impact = computeImpact(buildAdjacency(edges), 'target.ts', new Map(), new Set());
    expect(impact.directDependents).toEqual(['mid.ts']);
    expect(impact.indirectDependents).toEqual(['top.ts']);
  });
});

describe('graphStats', () => {
  it('computes degrees, hubs and unused modules', () => {
    const edges = [edge('a.ts', 'shared.ts'), edge('b.ts', 'shared.ts'), edge('shared.ts', 'util.ts')];
    const analyses = new Map(
      ['a.ts', 'b.ts', 'shared.ts', 'util.ts', 'orphan.ts'].map((p) => [p, analysis(p, { exports: p === 'util.ts' ? [{ name: 'u', kind: 'named', line: 1 }] : [{ name: 'x', kind: 'named', line: 1 }] })]),
    );
    const adj = buildAdjacency(edges, ['a.ts', 'b.ts', 'shared.ts', 'util.ts', 'orphan.ts']);
    const stats = graphStats(adj, edges, analyses, [], 0, new Set());
    expect(stats.inDegree['shared.ts']).toBe(2);
    expect(stats.hubs[0].path).toBe('shared.ts');
    expect(stats.likelyUnused).toContain('orphan.ts');
    // a.ts and b.ts are graph roots: nothing imports them, so they are reported too.
    expect(stats.likelyUnused).toContain('a.ts');
    expect(stats.likelyUnused).not.toContain('shared.ts');
  });

  it('ignores test-only dependents when flagging unused modules', () => {
    const edges = [edge('lib/thing_test.ts', 'lib/thing.ts', true)];
    const analyses = new Map([['lib/thing.ts', analysis('lib/thing.ts')], ['lib/thing_test.ts', analysis('lib/thing_test.ts')]]);
    const adj = buildAdjacency(edges);
    const stats = graphStats(adj, edges, analyses, [], 0, new Set());
    expect(stats.likelyUnused).toContain('lib/thing.ts');
  });
});
