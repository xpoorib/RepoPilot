import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { analyzeProject } from '../src/analyze.js';
import { generateDocumentation } from '../src/docs.js';
import { parseJsonc, parseTsConfigPaths } from '../src/analyze.js';
import type { AnalysisReport, RawFile } from '../src/types.js';
import { tsCycleRepo, aliasedRepo } from './fixtures.js';

const REPO_ROOT = path.resolve(__dirname, '../..');

function readDirectory(dir: string, skip: string[] = []): RawFile[] {
  const out: RawFile[] = [];
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (skip.includes(entry.name)) continue;
        walk(full);
      } else {
        const buffer = fs.readFileSync(full);
        out.push({ path: path.relative(dir, full).split(path.sep).join('/'), content: buffer.toString('utf8'), size: buffer.length });
      }
    }
  };
  walk(dir);
  return out;
}

const sampleCache = new Map<string, AnalysisReport>();
async function sample(name: string): Promise<AnalysisReport> {
  const cached = sampleCache.get(name);
  if (cached) return cached;
  const files = readDirectory(path.join(REPO_ROOT, 'samples', name));
  const report = await analyzeProject({ files, projectName: name });
  sampleCache.set(name, report);
  return report;
}

describe('analyzeProject on the JS sample', () => {
  it('detects the deliberate circular dependency', async () => {
    const report = await sample('sample-api');
    const cycle = report.cycles.find((c) => c.cycle.includes('src/services/userService.js'));
    expect(cycle).toBeDefined();
    expect(cycle!.cycle).toContain('src/services/orderService.js');
    expect(report.findings.some((f) => f.rule === 'circular-import' && f.confidence === 'confirmed')).toBe(true);
  });

  it('resolves both require and module imports', async () => {
    const report = await sample('sample-api');
    const edge = report.edges.find((e) => e.from === 'src/server.js' && e.to === 'src/routes/users.js');
    expect(edge).toBeDefined();
    expect(edge!.kind).toBe('require');
    expect(report.edges.every((e) => !e.to.includes('..'))).toBe(true);
  });

  it('detects the unused module', async () => {
    const report = await sample('sample-api');
    expect(report.graph.likelyUnused).toContain('src/utils/orphan.js');
    expect(report.findings.some((f) => f.rule === 'likely-unused-module' && f.file === 'src/utils/orphan.js')).toBe(true);
  });

  it('detects the duplicated helper block', async () => {
    const report = await sample('sample-api');
    const dup = report.findings.filter((f) => f.rule === 'duplicate-code');
    expect(dup.length).toBeGreaterThanOrEqual(1);
    const files = dup.flatMap((f) => [f.file, ...(f.relatedFiles ?? [])]);
    expect(files).toContain('src/utils/format.js');
    expect(files).toContain('src/utils/pagination.js');
  });

  it('marks test-only helpers and counts tests', async () => {
    const report = await sample('sample-api');
    expect(report.project.hasTests).toBe(true);
    expect(report.project.testFileCount).toBe(1);
  });

  it('identifies the server entry point from package.json main', async () => {
    const report = await sample('sample-api');
    const entry = report.architecture.entryPoints.find((e) => e.path === 'src/server.js');
    expect(entry?.reason).toBe('package-main');
    expect(entry?.confidence).toBe('confirmed');
  });

  it('never exposes excluded or secret files', async () => {
    const report = await sample('sample-api');
    expect(report.files.every((f) => !f.path.includes('node_modules'))).toBe(true);
  });

  it('produces stable, serialisable output', async () => {
    const report = await sample('sample-api');
    const parsed = JSON.parse(JSON.stringify(report)) as AnalysisReport;
    expect(parsed.version).toBe(1);
    expect(parsed.quality.score).toBe(report.quality.score);
    expect(report.timings.totalMs).toBeGreaterThanOrEqual(0);
  });
});

describe('analyzeProject on the React sample', () => {
  it('resolves path aliases through tsconfig', async () => {
    const report = await sample('sample-react');
    const edge = report.edges.find((e) => e.from === 'src/App.tsx' && e.to === 'src/pages/DashboardPage.tsx');
    expect(edge).toBeDefined();
  });

  it('detects unused export from a used module', async () => {
    const report = await sample('sample-react');
    const unused = report.findings.find((f) => f.rule === 'unused-export' && f.file === 'src/lib/validation.ts');
    expect(unused).toBeDefined();
    expect(unused!.description).toContain('normaliseWhitespace');
  });

  it('classifies TSX files and counts languages', async () => {
    const report = await sample('sample-react');
    expect(report.project.languages.some((l) => l.id === 'tsx')).toBe(true);
    expect(report.project.frameworks.some((f) => f.id === 'react')).toBe(true);
  });
});

describe('analyzeProject on the Python sample', () => {
  it('detects the python circular import', async () => {
    const report = await sample('sample-python');
    const cycle = report.cycles.find((c) => c.cycle.includes('app/services/audit.py'));
    expect(cycle).toBeDefined();
    expect(cycle!.cycle).toContain('app/services/reporting.py');
  });

  it('resolves absolute package imports', async () => {
    const report = await sample('sample-python');
    const edge = report.edges.find((e) => e.from === 'app/api/users.py' && e.to === 'app/services/user_service.py');
    expect(edge).toBeDefined();
  });

  it('does not flag python stdlib imports as missing dependencies', async () => {
    const report = await sample('sample-python');
    const suspicious = report.findings.filter((f) => f.rule === 'suspicious-dependency' && /datetime|typing|os|json/.test(f.description));
    expect(suspicious).toHaveLength(0);
  });

  it('recognises app/main.py as an entry point', async () => {
    const report = await sample('sample-python');
    expect(report.architecture.entryPoints.some((e) => e.path === 'app/main.py')).toBe(true);
  });
});

describe('analysis options', () => {
  it('honours custom exclusions and reports them', async () => {
    const files = readDirectory(path.join(REPO_ROOT, 'samples', 'sample-api'));
    const report = await analyzeProject({ files, options: { ignore: ['src/utils/'] } });
    expect(report.files.some((f) => f.path.startsWith('src/utils/'))).toBe(false);
    const excluded = report.findings.filter((f) => f.rule === 'excluded-directory');
    expect(excluded.length).toBeGreaterThan(0);
    expect(excluded.every((f) => f.file.startsWith('src/utils/'))).toBe(true);
  });

  it('can disable rules', async () => {
    const report = await analyzeProject({ files: tsCycleRepo, options: { rules: { disabled: ['circular-import'] } } });
    expect(report.findings.some((f) => f.rule === 'circular-import')).toBe(false);
    expect(report.cycles.length).toBeGreaterThan(0);
  });

  it('rejects unsafe paths and oversized files', async () => {
    const report = await analyzeProject({
      files: [
        { path: '../escape.ts', content: 'export const a = 1;', size: 20 },
        { path: 'ok.ts', content: 'export const b = 2;', size: 20 },
        { path: 'big.ts', content: 'x'.repeat(2048) + 'export {}', size: 2060 },
      ],
      options: { maxFileSizeBytes: 1000 },
    });
    expect(report.files.map((f) => f.path)).toEqual(['ok.ts']);
    expect(report.warnings.some((w) => w.includes('unsafe path'))).toBe(true);
    expect(report.warnings.some((w) => w.includes('exceeds'))).toBe(true);
  });

  it('supports cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(analyzeProject({ files: tsCycleRepo, signal: controller.signal })).rejects.toThrow(/cancelled/i);
  });

  it('reports progress', async () => {
    const events: number[] = [];
    await analyzeProject({ files: tsCycleRepo, onProgress: (p) => events.push(p.processed) });
    expect(events.length).toBeGreaterThan(0);
  });

  it('reuses previous analyses for unchanged files when incremental', async () => {
    const first = await analyzeProject({ files: tsCycleRepo });
    const incremental = await analyzeProject({
      files: tsCycleRepo,
      options: { ...{ fullScan: false }, previous: { fileAnalyses: first.fileAnalyses, edges: first.edges }, unchangedPaths: ['src/a.ts', 'src/b.ts'] },
    });
    expect(incremental.edges.length).toBe(first.edges.length);
    expect(incremental.cycles.length).toBe(first.cycles.length);
  });
});

describe('config parsing', () => {
  it('parses JSONC with comments and trailing commas', () => {
    const parsed = parseJsonc<{ a: number; b: number[] }>('{\n // comment\n "a": 1,\n "b": [1,2,],\n}');
    expect(parsed).toEqual({ a: 1, b: [1, 2] });
  });

  it('extracts tsconfig paths and baseUrl', () => {
    const paths = parseTsConfigPaths(JSON.stringify({ compilerOptions: { baseUrl: './src', paths: { '~/*': ['*'], '@components/*': ['components/*'] } } }));
    expect(paths.baseUrl).toBe('./src');
    expect(paths.paths).toHaveLength(2);
  });

  it('handles invalid JSON gracefully', () => {
    expect(parseJsonc('{ not json')).toBeNull();
  });
});

describe('documentation generation', () => {
  it('produces every document with real content', async () => {
    const report = await analyzeProject({ files: aliasedRepo, projectName: 'alias-demo' });
    const docs = generateDocumentation(report);
    expect(docs.readme).toContain('# alias-demo');
    expect(docs.readme).toContain('RepoPilot');
    expect(docs.architecture).toContain('```mermaid');
    expect(docs.modules).toContain('## Directory summary');
    expect(docs.dependencies).toContain('# Dependency report');
    expect(docs.onboarding).toContain('## 1. Orientation');
    expect(docs.onboarding).toContain('## 2. Start at the entry points');
    const json = JSON.parse(docs.jsonReport);
    expect(json.generator).toBe('RepoPilot');
    expect(json.project.name).toBe('alias-demo');
  });

  it('embeds a change impact section when requested', async () => {
    const report = await analyzeProject({ files: aliasedRepo });
    const docs = generateDocumentation(report, { impactTarget: 'src/lib/util.ts' });
    expect(docs.onboarding).toContain('Change impact for');
  });
});

describe('architecture model', () => {
  it('builds folder and module graphs with valid mermaid', async () => {
    const report = await analyzeProject({ files: aliasedRepo });
    const { folders, modules, mermaid } = report.architecture;
    expect(folders.nodes.some((n) => n.id === 'src')).toBe(true);
    expect(modules.nodes.some((n) => n.id === 'src/lib')).toBe(true);
    expect(mermaid.folderGraph.startsWith('%%')).toBe(true);
    expect(mermaid.folderGraph).toContain('flowchart LR');
    expect(mermaid.moduleGraph).toContain('flowchart LR');
    expect(mermaid.entryPointMap).toContain('flowchart TD');
    // Node ids in mermaid output must be identifier-safe.
    for (const line of mermaid.folderGraph.split('\n')) {
      const match = /^ {2}(n_[\w]+)\[/.exec(line);
      if (match) expect(match[1]).toMatch(/^n_[A-Za-z0-9_]+$/);
    }
  });
});
