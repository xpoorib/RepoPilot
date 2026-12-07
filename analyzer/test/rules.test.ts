import { describe, expect, it } from 'vitest';
import { runRules, summariseQuality, RULES } from '../src/rules.js';
import type { CircularDependency, FileAnalysis, Finding, GraphStats, ProjectMeta, SourceFile } from '../src/types.js';

function sourceFile(path: string, overrides: Partial<SourceFile> = {}): SourceFile {
  return {
    path,
    size: 100,
    language: 'typescript',
    kind: 'code',
    lines: 10,
    nonBlankLines: 8,
    isEntryPoint: false,
    isTest: /\.(test|spec)\./.test(path),
    hash: 'abc',
    ...overrides,
  };
}

function fileAnalysis(path: string, overrides: Partial<FileAnalysis> = {}): FileAnalysis {
  return {
    path,
    language: 'typescript',
    imports: [],
    exports: [],
    complexity: 0,
    maxNesting: 0,
    functionCount: 0,
    commentLines: 0,
    hasDocComment: true,
    parseErrors: 0,
    parser: 'tree-sitter',
    loc: 10,
    sloc: 8,
    ...overrides,
  };
}

const emptyStats: GraphStats = {
  nodes: 0,
  edges: 0,
  externalModules: [],
  externalEdgeCount: 0,
  inDegree: {},
  outDegree: {},
  roots: [],
  leaves: [],
  hubs: [],
  likelyUnused: [],
};

function project(overrides: Partial<ProjectMeta> = {}): ProjectMeta {
  return {
    name: 'demo',
    primaryLanguage: 'typescript',
    languages: [{ id: 'typescript', label: 'TypeScript', files: 5, bytes: 100, color: '#000' }],
    frameworks: [],
    packageManager: 'npm',
    scriptCommands: [],
    totalFiles: 5,
    analyzedFiles: 5,
    skippedFiles: 0,
    totalBytes: 1000,
    totalLines: 100,
    codeLines: 80,
    commentLines: 10,
    blankLines: 10,
    hasTests: true,
    testFileCount: 1,
    hasCI: false,
    hasDocker: false,
    hasLockfile: true,
    readme: '# Demo',
    license: 'MIT',
    dependencies: [],
    devDependencies: [],
    ...overrides,
  };
}

function run(overrides: {
  files?: SourceFile[];
  analyses?: FileAnalysis[];
  edges?: ReturnType<typeof makeEdge>[];
  cycles?: CircularDependency[];
  graph?: Partial<GraphStats>;
  duplicates?: { blocks: never[]; duplicatedLines: number; totalLines: number };
  project?: Partial<ProjectMeta>;
  rawSources?: Map<string, string>;
  adjacencyIn?: Map<string, Set<string>>;
  ignore?: string[];
  disabled?: string[];
}) {
  const files = overrides.files ?? [sourceFile('src/a.ts')];
  const analyses = overrides.analyses ?? [fileAnalysis('src/a.ts')];
  const analysisByPath = new Map(analyses.map((a) => [a.path, a]));
  const edges = overrides.edges ?? [];
  return runRules({
    files,
    analyses,
    analysisByPath,
    edges,
    graph: { ...emptyStats, nodes: files.length, ...overrides.graph },
    cycles: overrides.cycles ?? [],
    duplicates: overrides.duplicates ?? { blocks: [], duplicatedLines: 0, totalLines: 0 },
    project: project(overrides.project),
    rawSources: overrides.rawSources ?? new Map(),
    adjacencyIn: overrides.adjacencyIn ?? new Map(),
    options: { ignore: overrides.ignore ?? [], includeAssets: false, maxFileSizeBytes: 1_000_000, fullScan: true, rules: { disabled: overrides.disabled ?? [] } },
  });
}

function makeEdge(from: string, to: string, symbols: string[] = [], isTestSource = false) {
  return { from, to, specifier: `./${to}`, symbols, kind: 'static' as const, isTestSource };
}

const byRule = (findings: Finding[], rule: string) => findings.filter((f) => f.rule === rule);

describe('rule registry', () => {
  it('has unique ids and descriptions', () => {
    const ids = RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of RULES) expect(rule.description.length).toBeGreaterThan(5);
  });
});

describe('circular-import rule', () => {
  it('reports confirmed cycles with related files', () => {
    const findings = run({ cycles: [{ cycle: ['src/a.ts', 'src/b.ts'], length: 2 }] });
    const found = byRule(findings, 'circular-import');
    expect(found).toHaveLength(1);
    expect(found[0].confidence).toBe('confirmed');
    expect(found[0].relatedFiles).toEqual(['src/a.ts', 'src/b.ts']);
    expect(found[0].severity).toBe('high');
  });
});

describe('oversized-file rule', () => {
  it('flags files above the threshold and scales severity', () => {
    const findings = run({
      files: [sourceFile('src/big.ts'), sourceFile('src/huge.ts'), sourceFile('src/small.ts')],
      analyses: [fileAnalysis('src/big.ts', { sloc: 500 }), fileAnalysis('src/huge.ts', { sloc: 2000 }), fileAnalysis('src/small.ts', { sloc: 40 })],
    });
    const found = byRule(findings, 'oversized-file');
    expect(found).toHaveLength(2);
    expect(found.find((f) => f.file === 'src/big.ts')?.severity).toBe('low');
    expect(found.find((f) => f.file === 'src/huge.ts')?.severity).toBe('high');
  });
});

describe('complexity rules', () => {
  it('flags excessive complexity as heuristic', () => {
    const findings = run({ analyses: [fileAnalysis('src/a.ts', { complexity: 80 })] });
    const found = byRule(findings, 'excessive-complexity');
    expect(found).toHaveLength(1);
    expect(found[0].confidence).toBe('heuristic');
    expect(found[0].metric).toBe(80);
  });

  it('flags deep nesting', () => {
    const findings = run({ analyses: [fileAnalysis('src/a.ts', { maxNesting: 7 })] });
    expect(byRule(findings, 'deep-nesting')[0].severity).toBe('medium');
  });

  it('does not flag well-structured files', () => {
    const findings = run({ analyses: [fileAnalysis('src/a.ts', { complexity: 12, maxNesting: 2 })] });
    expect(byRule(findings, 'excessive-complexity')).toHaveLength(0);
    expect(byRule(findings, 'deep-nesting')).toHaveLength(0);
  });
});

describe('unused-export rule', () => {
  it('reports exports nobody imports', () => {
    const findings = run({
      files: [sourceFile('src/a.ts'), sourceFile('src/b.ts')],
      analyses: [
        fileAnalysis('src/a.ts', { exports: [{ name: 'used', kind: 'named', line: 2 }, { name: 'dead', kind: 'named', line: 9 }] }),
        fileAnalysis('src/b.ts'),
      ],
      edges: [makeEdge('src/b.ts', 'src/a.ts', ['used'])],
    });
    const found = byRule(findings, 'unused-export');
    expect(found).toHaveLength(1);
    expect(found[0].title).toContain('1 unused export');
    expect(found[0].description).toContain('dead');
    expect(found[0].line).toBe(9);
  });

  it('skips modules that are never imported at all (covered by unused-module)', () => {
    const findings = run({
      files: [sourceFile('src/a.ts')],
      analyses: [fileAnalysis('src/a.ts', { exports: [{ name: 'x', kind: 'named', line: 1 }] })],
      adjacencyIn: new Map([['src/a.ts', new Set(['src/z.ts'])]]),
    });
    expect(byRule(findings, 'unused-export')).toHaveLength(0);
  });
});

describe('documentation rules', () => {
  it('flags undocumented files only when they are substantial', () => {
    const findings = run({
      files: [sourceFile('src/a.ts'), sourceFile('src/b.ts')],
      analyses: [
        fileAnalysis('src/a.ts', { hasDocComment: false, sloc: 120, loc: 120, commentLines: 0 }),
        fileAnalysis('src/b.ts', { hasDocComment: false, sloc: 10, loc: 10, commentLines: 0 }),
      ],
    });
    const found = byRule(findings, 'missing-documentation');
    expect(found).toHaveLength(1);
    expect(found[0].file).toBe('src/a.ts');
  });

  it('flags a missing README', () => {
    const findings = run({ files: [sourceFile('src/a.ts')], project: { readme: null } });
    expect(byRule(findings, 'missing-readme')).toHaveLength(1);
  });
});

describe('security rules', () => {
  it('flags committed env files with critical severity', () => {
    const findings = run({ files: [sourceFile('.env', { language: 'unknown', kind: 'other' })] });
    const found = byRule(findings, 'env-file-committed');
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe('critical');
  });
});

describe('testing rules', () => {
  it('flags projects without tests', () => {
    const findings = run({ project: { hasTests: false, analyzedFiles: 10 } });
    expect(byRule(findings, 'missing-tests')).toHaveLength(1);
  });

  it('flags modules only imported by tests', () => {
    const findings = run({
      files: [sourceFile('src/a.ts'), sourceFile('tests/a.test.ts')],
      analyses: [fileAnalysis('src/a.ts', { exports: [{ name: 'x', kind: 'named', line: 1 }] }), fileAnalysis('tests/a.test.ts', { exports: [] })],
      edges: [makeEdge('tests/a.test.ts', 'src/a.ts', ['x'], true)],
      adjacencyIn: new Map([['src/a.ts', new Set(['tests/a.test.ts'])]]),
    });
    const found = byRule(findings, 'test-only-module');
    expect(found).toHaveLength(1);
    expect(found[0].file).toBe('src/a.ts');
  });
});

describe('suspicious dependencies', () => {
  it('flags deep relative imports', () => {
    const findings = run({
      analyses: [fileAnalysis('src/a.ts', { imports: [{ specifier: '../../../../../outside/x', resolved: null, symbols: [], kind: 'static', isExternal: false, line: 3 }] })],
    });
    expect(byRule(findings, 'suspicious-dependency').some((f) => f.title.includes('Deep relative'))).toBe(true);
  });

  it('flags imports reaching into node_modules', () => {
    const findings = run({
      analyses: [fileAnalysis('src/a.ts', { imports: [{ specifier: './node_modules/pkg/index.js', resolved: null, symbols: [], kind: 'static', isExternal: false, line: 1 }] })],
    });
    expect(byRule(findings, 'suspicious-dependency').some((f) => f.title.includes('node_modules'))).toBe(true);
  });
});

describe('todo markers', () => {
  it('counts markers and reports the first line', () => {
    const raw = new Map([['src/a.ts', 'const a = 1;\n// TODO: fix this\nconst b = 2;\n// FIXME: and this\n']]);
    const findings = run({ rawSources: raw });
    const found = byRule(findings, 'todo-debt');
    expect(found).toHaveLength(1);
    expect(found[0].metric).toBe(2);
    expect(found[0].line).toBe(2);
  });
});

describe('exclusion reporting', () => {
  it('reports directories excluded by project rules', () => {
    const files = [sourceFile('src/a.ts')];
    const findings = runRules({
      files,
      analyses: [fileAnalysis('src/a.ts')],
      analysisByPath: new Map([['src/a.ts', fileAnalysis('src/a.ts')]]),
      edges: [],
      graph: { ...emptyStats, nodes: 1 },
      cycles: [],
      duplicates: { blocks: [], duplicatedLines: 0, totalLines: 0 },
      project: project(),
      rawSources: new Map(),
      adjacencyIn: new Map(),
      ignoredFiles: ['vendor/lib.ts'],
      options: { ignore: ['vendor/'], includeAssets: false, maxFileSizeBytes: 1_000_000, fullScan: true, rules: { disabled: [] } },
    });
    const found = byRule(findings, 'excluded-directory');
    expect(found).toHaveLength(1);
    expect(found[0].file).toBe('vendor/lib.ts');
    expect(found[0].severity).toBe('info');
  });
});

describe('rule disabling', () => {
  it('omits disabled rules', () => {
    const findings = run({
      cycles: [{ cycle: ['src/a.ts', 'src/b.ts'], length: 2 }],
      disabled: ['circular-import'],
    });
    expect(byRule(findings, 'circular-import')).toHaveLength(0);
  });
});

describe('summariseQuality', () => {
  it('scores 100 for a clean project', () => {
    expect(summariseQuality([], 10).score).toBe(100);
    expect(summariseQuality([], 10).grade).toBe('A');
  });

  it('penalises higher severities more', () => {
    const low = summariseQuality([{ id: '1', rule: 'r', title: 't', description: 'd', severity: 'low', confidence: 'confirmed', file: 'a' }], 1);
    const high = summariseQuality([{ id: '1', rule: 'r', title: 't', description: 'd', severity: 'high', confidence: 'confirmed', file: 'a' }], 1);
    expect(high.score).toBeLessThan(low.score);
  });

  it('never drops below zero and grades proportionally', () => {
    const findings: Finding[] = Array.from({ length: 20 }, (_, i) => ({
      id: String(i),
      rule: 'r',
      title: 't',
      description: 'd',
      severity: 'critical',
      confidence: 'confirmed',
      file: 'a',
    }));
    const summary = summariseQuality(findings, 1);
    expect(summary.score).toBe(0);
    expect(summary.grade).toBe('F');
    expect(summary.bySeverity.critical).toBe(20);
  });
});
