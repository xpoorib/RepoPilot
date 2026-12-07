import path from 'node:path';
import type { Parser } from 'web-tree-sitter';
import { createParser } from './parsers/treesitter.js';
import { parseJsLike } from './parsers/js.js';
import { parsePython } from './parsers/python.js';
import { parseGo } from './parsers/go.js';
import {
  detectFrameworks,
  detectLanguage,
  LANGUAGE_BY_ID,
  primaryLanguage,
  RESOLVABLE_LANGUAGES,
  type FrameworkDetection,
} from './languages.js';
import { countLines, fileKind, IgnoreMatcher, isBinaryPath, looksBinary } from './fsutils.js';
import { buildAdjacency, computeImpact, findCycles, graphStats, shortestPath, type AdjacencyIndex } from './graph.js';
import { runRules, summariseQuality, RULES } from './rules.js';
import { findDuplicates } from './duplicates.js';
import { buildArchitecture } from './architecture.js';
import {
  normalizePath,
  resolveGoImport,
  resolveJsImport,
  resolvePythonImport,
  type ResolveContext,
  type TsConfigPaths,
  type WorkspacePackage,
} from './resolve.js';
import type {
  AnalysisOptions,
  AnalysisReport,
  ArchitectureModel,
  DependencyEdge,
  EntryPoint,
  ExportRecord,
  FileAnalysis,
  Finding,
  ImportRecord,
  ModuleSummary,
  ProjectMeta,
  RawFile,
  SourceFile,
} from './types.js';
import { createHash } from 'node:crypto';

export const DEFAULT_OPTIONS: AnalysisOptions = {
  ignore: [],
  includeAssets: false,
  maxFileSizeBytes: 1_500_000,
  fullScan: true,
  rules: { disabled: [] },
};

interface PackageJsonShape {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  workspaces?: string[] | { packages?: string[] };
  main?: string;
  module?: string;
  bin?: string | Record<string, string>;
  type?: string;
}

export interface AnalyzeInput {
  files: RawFile[];
  /** Total files seen, including ones skipped (ignored/binary/too large). */
  totalFiles?: number;
  projectName?: string;
  options?: Partial<AnalysisOptions>;
  onProgress?: (progress: { phase: string; processed: number; total: number; currentFile?: string }) => void;
  signal?: AbortSignal;
}

class CancelledError extends Error {
  constructor() {
    super('Analysis cancelled');
    this.name = 'CancelledError';
  }
}

const SHEBANG_ENTRY = /^#!.*\b(node|python|bash|sh)\b/;

function safeParseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, '')) as T;
  } catch {
    return null;
  }
}

/** Strip JSON comments and trailing commas (tsconfig style). */
export function parseJsonc<T>(text: string): T | null {
  const stripped = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:"'])\/\/.*$/gm, '$1')
    .replace(/,\s*([}\]])/g, '$1');
  return safeParseJson<T>(stripped);
}

export function parseTsConfigPaths(raw: string): { baseUrl: string | null; paths: Array<{ pattern: string; targets: string[] }> } {
  const data = parseJsonc<{ compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }>(raw);
  const compilerOptions = data?.compilerOptions ?? {};
  const paths: Array<{ pattern: string; targets: string[] }> = [];
  for (const [pattern, targets] of Object.entries(compilerOptions.paths ?? {})) {
    if (Array.isArray(targets)) paths.push({ pattern, targets });
  }
  return { baseUrl: compilerOptions.baseUrl ?? null, paths };
}

function entryPointDetection(files: SourceFile[], packageJsons: Map<string, PackageJsonShape>): EntryPoint[] {
  const entries: EntryPoint[] = [];
  const add = (p: string, reason: EntryPoint['reason'], confidence: EntryPoint['confidence']) => {
    const norm = normalizePath(p);
    if (!norm) return;
    if (entries.some((e) => e.path === norm)) return;
    entries.push({ path: norm, reason, confidence });
  };

  for (const [pkgPath, pkg] of packageJsons) {
    const dir = pkgPath === 'package.json' ? '' : pkgPath.slice(0, -'/package.json'.length);
    const candidates: Array<[string, string]> = [];
    if (pkg.main) candidates.push([pkg.main, 'main']);
    if (pkg.module) candidates.push([pkg.module, 'module']);
    if (typeof pkg.bin === 'string') candidates.push([pkg.bin, 'bin']);
    else if (pkg.bin && typeof pkg.bin === 'object') for (const v of Object.values(pkg.bin)) candidates.push([v, 'bin']);
    for (const [rel] of candidates) {
      const joined = normalizePath([dir, rel].filter(Boolean).join('/'));
      add(joined, 'package-main', 'confirmed');
    }
    if (pkg.scripts) {
      const starts = new Set(['start', 'dev', 'serve', 'main']);
      for (const [name, cmd] of Object.entries(pkg.scripts)) {
        if (!starts.has(name) && !/^(start|dev|serve)/.test(name)) continue;
        const m = /(?:node|tsx|ts-node|vite|next|nodemon)\s+([\w./-]+\.(?:[cm]?[jt]sx?))/.exec(cmd);
        if (m) add(normalizePath([dir, m[1]].filter(Boolean).join('/')), 'package-main', 'confirmed');
      }
    }
  }

  const conventional = [
    'src/main.ts', 'src/main.tsx', 'src/main.js', 'src/main.jsx', 'src/index.ts', 'src/index.tsx', 'src/index.js', 'src/index.jsx',
    'src/server.ts', 'src/app.ts', 'src/app.tsx', 'index.ts', 'index.js', 'server.ts', 'server.js', 'app.ts', 'main.ts',
    'src/cli.ts', 'cli.ts', 'src/index.mts',
    'main.py', 'src/main.py', 'app/main.py', 'src/app.py', 'manage.py', 'app/__main__.py', '__main__.py',
    'main.go', 'cmd/main.go',
  ];
  for (const c of conventional) add(c, 'conventional', 'likely');

  for (const file of files) {
    if (file.isTest) continue;
    if (/^(cmd\/.*\/main\.go|main\.go)$/.test(file.path)) add(file.path, 'cmd', 'confirmed');
    else if (/(^|\/)(__main__|manage)\.py$/.test(file.path)) add(file.path, 'cmd', 'confirmed');
    else if (/(^|\/)(server|worker|handler)\.(ts|js|mjs|py)$/.test(file.path) && file.path.split('/').length <= 3) add(file.path, 'conventional', 'likely');
  }

  // Framework routes (Next.js / SvelteKit / Remix / pages dirs).
  for (const file of files) {
    if (/(^|\/)(pages|app|routes)\/(.*\/)?(page|route|index|layout|_app|_document)\.(tsx?|jsx?|svelte|vue)$/.test(file.path)) {
      add(file.path, 'framework-route', 'likely');
    }
  }

  // Conventional-but-unverified guesses are dropped when the file does not exist.
  return entries.filter((e) => files.some((f) => f.path === e.path)).slice(0, 60);
}

function detectEntryFromShebang(raw: Map<string, string>) {
  const out: string[] = [];
  for (const [p, content] of raw) if (SHEBANG_ENTRY.test(content.slice(0, 200))) out.push(p);
  return out;
}

function isTestPath(p: string): boolean {
  return fileKind(p) === 'test';
}

export async function analyzeProject(input: AnalyzeInput): Promise<AnalysisReport> {
  const options: AnalysisOptions = {
    ...DEFAULT_OPTIONS,
    ...input.options,
    rules: { disabled: input.options?.rules?.disabled ?? [] },
    ignore: input.options?.ignore ?? [],
  };
  const timings = { readMs: 0, parseMs: 0, graphMs: 0, rulesMs: 0, totalMs: 0 };
  const started = performance.now();
  const warnings: string[] = [];
  const progress = input.onProgress ?? (() => {});
  const checkCancel = () => {
    if (input.signal?.aborted) throw new CancelledError();
  };

  // ---------------------------------------------------------------- filtering
  const matcher = new IgnoreMatcher();
  matcher.addPatterns(options.ignore);
  const rawContents = new Map<string, string>();
  const contentByPath = new Map<string, string>();
  /** Files skipped because a project exclusion rule matched them. */
  const ignoredFiles: string[] = [];
  let skipped = 0;

  const sorted = [...input.files].sort((a, b) => a.path.localeCompare(b.path));
  for (const file of sorted) {
    const normalized = normalizePath(file.path);
    if (!normalized || normalized.startsWith('..') || normalized.includes('\u0000')) {
      warnings.push(`Skipped unsafe path: ${file.path}`);
      skipped += 1;
      continue;
    }
    if (matcher.ignored(normalized, false)) {
      const isDefaultKeep = /(^|\/)(readme|license|licence)(\.[a-z]+)?$/i.test(normalized);
      if (options.ignore.length > 0 && !isDefaultKeep) ignoredFiles.push(normalized);
      skipped += 1;
      continue;
    }
    if (isBinaryPath(normalized)) {
      skipped += 1;
      continue;
    }
    if (file.size > options.maxFileSizeBytes) {
      warnings.push(`Skipped ${normalized}: ${(file.size / 1024).toFixed(0)} KB exceeds the ${(options.maxFileSizeBytes / 1024).toFixed(0)} KB limit.`);
      skipped += 1;
      continue;
    }
    const buffer = Buffer.from(file.content, 'utf8');
    if (looksBinary(buffer)) {
      skipped += 1;
      continue;
    }
    rawContents.set(normalized, file.content);
    contentByPath.set(normalized, normalized);
  }

  // ------------------------------------------------------------ file metadata
  const readStart = performance.now();
  const files: SourceFile[] = [];
  const languageCounts = new Map<string, number>();
  const languageBytes = new Map<string, number>();
  let totalBytes = 0;
  let totalLines = 0;
  let codeLines = 0;
  let commentLines = 0;
  let blankLines = 0;

  for (const [filePath, content] of rawContents) {
    const lang = detectLanguage(filePath);
    const kind = fileKind(filePath);
    const stats = countLines(content);
    const bytes = Buffer.byteLength(content, 'utf8');
    const isTest = kind === 'test';
    const file: SourceFile = {
      path: filePath,
      size: bytes,
      language: lang.id,
      kind,
      lines: stats.lines,
      nonBlankLines: stats.nonBlank,
      isEntryPoint: false,
      isTest,
      hash: createHash('sha1').update(content).digest('hex').slice(0, 16),
    };
    files.push(file);
    languageCounts.set(lang.id, (languageCounts.get(lang.id) ?? 0) + 1);
    languageBytes.set(lang.id, (languageBytes.get(lang.id) ?? 0) + bytes);
    totalBytes += bytes;
    totalLines += stats.lines;
    blankLines += stats.lines - stats.nonBlank;
    if (kind === 'code' || kind === 'test') {
      codeLines += stats.nonBlank;
      commentLines += stats.comment;
    }
  }
  timings.readMs = performance.now() - readStart;
  checkCancel();

  // --------------------------------------------------------------- parse phase
  const parseStart = performance.now();
  const analyses: FileAnalysis[] = [];
  const analysisByPath = new Map<string, FileAnalysis>();
  const parsers = new Map<string, Parser>();
  const treesitterFailed = new Set<string>();

  const getParser = async (language: string): Promise<Parser | null> => {
    const cached = parsers.get(language);
    if (cached) return cached;
    if (treesitterFailed.has(language)) return null;
    try {
      const parser = await createParser(language as 'typescript' | 'tsx' | 'python' | 'go');
      parsers.set(language, parser);
      return parser;
    } catch (err) {
      treesitterFailed.add(language);
      warnings.push(`Tree-sitter grammar for ${language} unavailable: ${(err as Error).message}`);
      return null;
    }
  };

  const previousByHash = new Map<string, FileAnalysis>();
  for (const prev of input.options?.previous?.fileAnalyses ?? []) {
    previousByHash.set(prev.path, prev);
  }

  let processed = 0;
  for (const file of files) {
    checkCancel();
    processed += 1;
    if (processed % 25 === 0 || processed === files.length) {
      progress({ phase: 'parsing', processed, total: files.length, currentFile: file.path });
    }
    const content = rawContents.get(file.path) ?? '';
    const langDef = LANGUAGE_BY_ID.get(file.language);
    const stats = countLines(content);

    const previous = previousByHash.get(file.path);
    if (previous && !options.fullScan && input.options?.unchangedPaths?.includes(file.path)) {
      analyses.push(previous);
      analysisByPath.set(previous.path, previous);
      continue;
    }

    const isCode = file.kind === 'code' || file.kind === 'test';
    let imports: ImportRecord[] = [];
    let exports: ExportRecord[] = [];
    let complexity = 0;
    let maxNesting = 0;
    let functionCount = 0;
    let parsedComments = 0;
    let parseErrors = 0;
    let parser: FileAnalysis['parser'] = 'heuristic';

    if (isCode && langDef?.grammar) {
      const tsParser = await getParser(langDef.grammar);
      if (tsParser) {
        try {
          if (langDef.grammar === 'python') {
            const result = parsePython(tsParser, content);
            imports = result.imports;
            exports = result.exports;
            complexity = result.complexity;
            maxNesting = result.maxNesting;
            functionCount = result.functionCount;
            parsedComments = result.commentLines;
            parseErrors = result.parseErrors;
          } else if (langDef.grammar === 'go') {
            const result = parseGo(tsParser, content);
            imports = result.imports;
            exports = result.exports;
            complexity = result.complexity;
            maxNesting = result.maxNesting;
            functionCount = result.functionCount;
            parsedComments = result.commentLines;
            parseErrors = result.parseErrors;
          } else {
            const result = parseJsLike(tsParser, content);
            imports = result.imports;
            exports = result.exports;
            complexity = result.complexity;
            maxNesting = result.maxNesting;
            functionCount = result.functionCount;
            parsedComments = result.commentLines;
            parseErrors = result.parseErrors;
          }
          parser = 'tree-sitter';
        } catch (err) {
          warnings.push(`Tree-sitter parse failed for ${file.path}: ${(err as Error).message}`);
          parseErrors = 1;
        }
      }
    }

    if (parser === 'heuristic' && isCode) {
      // Regex fallback only used when a grammar is unavailable.
      const fallback = heuristicParse(content, file.language);
      imports = fallback.imports;
      exports = fallback.exports;
      complexity = Math.max(0, (content.match(/\b(if|for|while|case|catch|except|elif|when|&&|\|\|)\b/g) ?? []).length);
      functionCount = (content.match(/\b(function|def|func|=>)\b/g) ?? []).length;
      maxNesting = 1;
    }

    const hasDocComment = hasLeadingDoc(content, file.language);
    const analysis: FileAnalysis = {
      path: file.path,
      language: file.language,
      imports,
      exports,
      complexity,
      maxNesting,
      functionCount,
      commentLines: Math.max(parsedComments, stats.comment),
      hasDocComment,
      parseErrors,
      parser,
      loc: stats.lines,
      sloc: stats.nonBlank - stats.comment > 0 ? stats.nonBlank - stats.comment : stats.nonBlank,
    };
    analyses.push(analysis);
    analysisByPath.set(analysis.path, analysis);
  }
  timings.parseMs = performance.now() - parseStart;
  checkCancel();

  // --------------------------------------------------------------- resolution
  const graphStart = performance.now();
  const fileSet = new Set(files.map((f) => f.path));
  const byLower = new Map<string, string>();
  for (const f of files) byLower.set(f.path.toLowerCase(), f.path);
  const dirs = new Set<string>();
  for (const f of files) {
    let d = f.path;
    for (;;) {
      const idx = d.lastIndexOf('/');
      if (idx === -1) break;
      d = d.slice(0, idx);
      if (dirs.has(d)) break;
      dirs.add(d);
    }
  }
  dirs.add('');

  // tsconfig paths (shallow merge of all tsconfigs found, root first).
  const tsPaths: TsConfigPaths = { baseUrl: null, paths: [] };
  const tsconfigs = [...rawContents.entries()].filter(([p]) => /(^|\/)tsconfig(\.[\w-]+)?\.json$/.test(p)).sort((a, b) => a[0].split('/').length - b[0].split('/').length);
  for (const [p, content] of tsconfigs) {
    const parsed = parseTsConfigPaths(content);
    const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    const extend = (v: string) => (dir && !v.startsWith('.') && !path.isAbsolute(v) ? normalizePath(`${dir}/${v}`) : normalizePath(v));
    if (parsed.baseUrl) tsPaths.baseUrl = extend(parsed.baseUrl);
    for (const entry of parsed.paths) {
      tsPaths.paths.push({ pattern: entry.pattern, targets: entry.targets.map((t) => (dir ? normalizePath(`${dir}/${t}`) : normalizePath(t))) });
    }
  }
  // Also read vite/jest alias configs heuristically (`@/` -> `src/`).
  for (const [p, content] of rawContents) {
    if (!/(^|\/)(vite|vitest|jest)\.config\.[a-z]+$/.test(p)) continue;
    const alias = /['"]([@~][\w/-]*)['"]\s*:\s*(?:path\.resolve\([^,]*,\s*)?['"](\.?[^'"]+)['"]/g;
    const matches = content.matchAll(alias);
    for (const m of matches) {
      const pattern = m[1].endsWith('/') ? `${m[1]}*` : m[1];
      const target = m[2].replace(/^\.\//, '');
      tsPaths.paths.push({ pattern, targets: [target, `${target}/*`] });
    }
  }

  // Workspace packages.
  const packageJsons = new Map<string, PackageJsonShape>();
  for (const [p, content] of rawContents) {
    if (!/(^|\/)package\.json$/.test(p)) continue;
    const parsed = safeParseJson<PackageJsonShape>(content);
    if (parsed) packageJsons.set(p, parsed);
  }
  const workspaces: WorkspacePackage[] = [];
  for (const [p, pkg] of packageJsons) {
    if (!pkg.name) continue;
    const dir = p === 'package.json' ? '' : p.slice(0, -'/package.json'.length);
    if (!dir) continue;
    workspaces.push({ name: pkg.name, dir });
  }

  // Go module path.
  let goModule: string | null = null;
  let goModuleDir = '';
  for (const [p, content] of rawContents) {
    if (!/(^|\/)go\.mod$/.test(p)) continue;
    const m = /^module\s+(\S+)/m.exec(content);
    if (m) {
      goModule = m[1];
      goModuleDir = p === 'go.mod' ? '' : p.slice(0, -'/go.mod'.length);
      if (goModuleDir) goModule = `${goModuleDir}/${goModule}`.replace(/^\.\//, '');
    }
  }

  const pythonRoots: string[] = [''];
  for (const [p] of rawContents) {
    if (p.endsWith('/__init__.py')) {
      // Add the parent of the top-level package as an import root.
      const parts = p.split('/');
      if (parts.length >= 3) pythonRoots.push(parts.slice(0, -2).join('/'));
    }
    if (/(^|\/)(src|lib|app)\/[^/]+\/__init__\.py$/.test(p)) {
      const idx = p.lastIndexOf('/', p.lastIndexOf('/') - 1);
      if (idx > 0) pythonRoots.push(p.slice(0, idx));
    }
  }
  const uniquePythonRoots = [...new Set(pythonRoots)];

  const edges: DependencyEdge[] = [];
  const externalModules: string[] = [];
  let externalEdgeCount = 0;

  for (const analysis of analyses) {
    const lang = analysis.language;
    if (!RESOLVABLE_LANGUAGES.has(lang)) continue;
    const ctx: ResolveContext = {
      from: analysis.path,
      files: fileSet,
      byLower,
      dirs,
      tsPaths,
      workspaces,
      goModule,
      pythonRoots: uniquePythonRoots,
    };
    for (const imp of analysis.imports) {
      let result;
      if (lang === 'python') result = resolvePythonImport(ctx, imp.specifier);
      else if (lang === 'go') result = resolveGoImport(ctx, imp.specifier);
      else result = resolveJsImport(ctx, imp.specifier);

      imp.resolved = result.resolved ?? null;
      imp.isExternal = result.external;

      if (result.resolved) {
        if (lang === 'go') {
          // Go imports resolve to a package directory: link every .go file in it.
          const dir = result.resolved;
          const targets = files.filter((f) => f.path.endsWith('.go') && (f.path === `${dir}.go` || f.path.startsWith(`${dir}/`)));
          for (const target of targets) {
            if (target.path === analysis.path) continue;
            edges.push({ from: analysis.path, to: target.path, specifier: imp.specifier, symbols: imp.symbols, kind: imp.kind, isTestSource: isTestPath(analysis.path) });
          }
        } else if (result.resolved !== analysis.path) {
          edges.push({ from: analysis.path, to: result.resolved, specifier: imp.specifier, symbols: imp.symbols, kind: imp.kind, isTestSource: isTestPath(analysis.path) });
        }
      } else if (result.external) {
        externalModules.push(result.packageName ?? imp.specifier);
        externalEdgeCount += 1;
      } else {
        warnings.push(`Unresolved ${lang} import "${imp.specifier}" in ${analysis.path}:${imp.line}`);
      }
    }
  }

  // Deduplicate edges (same from/to) while merging symbol lists.
  const edgeMap = new Map<string, DependencyEdge>();
  for (const edge of edges) {
    const key = `${edge.from}\u0000${edge.to}`;
    const existing = edgeMap.get(key);
    if (existing) {
      for (const s of edge.symbols) if (!existing.symbols.includes(s)) existing.symbols.push(s);
      if (existing.kind !== edge.kind) existing.kind = existing.kind === 'static' ? edge.kind : existing.kind;
    } else {
      edgeMap.set(key, { ...edge, symbols: [...edge.symbols] });
    }
  }
  const uniqueEdges = [...edgeMap.values()];
  timings.graphMs = performance.now() - graphStart;
  checkCancel();

  // ------------------------------------------------------- entries + project
  const totalFiles = input.totalFiles ?? input.files.length;
  const projectStart = performance.now();
  let entryPoints = entryPointDetection(files, packageJsons);
  const shebangEntries = detectEntryFromShebang(rawContents);
  for (const p of shebangEntries) {
    if (!entryPoints.some((e) => e.path === p)) entryPoints.push({ path: p, reason: 'shebang', confidence: 'confirmed' });
  }
  entryPoints = entryPoints.filter((e) => fileSet.has(e.path));
  const entrySet = new Set(entryPoints.map((e) => e.path));
  for (const file of files) file.isEntryPoint = entrySet.has(file.path);

  const codePaths = files.filter((f) => f.kind === 'code' || f.kind === 'test' || f.kind === 'style').map((f) => f.path);
  const adjacency = buildAdjacency(uniqueEdges, codePaths);
  const graph = graphStats(adjacency, uniqueEdges, analysisByPath, externalModules, externalEdgeCount, entrySet);
  const cycles = findCycles(adjacency);

  // Readme
  const readmeEntry = [...rawContents.entries()].find(([p]) => /^readme(\.md|\.mdx|\.rst|\.txt)?$/i.test(p));
  const licenseEntry = [...rawContents.entries()].find(([p]) => /^(license|licence|copying)(\.md|\.txt)?$/i.test(p));

  const dependencies: ProjectMeta['dependencies'] = [];
  const devDependencies: ProjectMeta['devDependencies'] = [];
  const scriptCommands: ProjectMeta['scriptCommands'] = [];
  for (const [p, pkg] of packageJsons) {
    for (const [name, version] of Object.entries(pkg.dependencies ?? {})) dependencies.push({ name, version, type: 'runtime', source: p });
    for (const [name, version] of Object.entries(pkg.devDependencies ?? {})) devDependencies.push({ name, version, type: 'dev', source: p });
    for (const [name, version] of Object.entries(pkg.peerDependencies ?? {})) dependencies.push({ name, version, type: 'peer', source: p });
    for (const [name, command] of Object.entries(pkg.scripts ?? {})) scriptCommands.push({ name, command, source: p });
  }
  // Python requirements
  for (const [p, content] of rawContents) {
    if (!/(^|\/)requirements([\w-]*)?\.txt$/.test(p)) continue;
    for (const line of content.split('\n')) {
      const m = /^\s*([A-Za-z0-9_.\-\[\]]+)\s*([=<>!~].+)?$/.exec(line);
      if (!m || line.trim().startsWith('#')) continue;
      dependencies.push({ name: m[1].split('[')[0], version: (m[2] ?? '').trim() || '*', type: 'runtime', source: p });
    }
  }
  for (const [p, content] of rawContents) {
    if (!/(^|\/)go\.mod$/.test(p)) continue;
    const req = /require\s*\(([\s\S]*?)\)/g;
    let m: RegExpExecArray | null;
    while ((m = req.exec(content))) {
      for (const line of m[1].split('\n')) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 2 && parts[0].includes('.')) dependencies.push({ name: parts[0], version: parts[1], type: 'runtime', source: p });
      }
    }
    for (const line of content.split('\n')) {
      const single = /^require\s+(\S+)\s+(\S+)/.exec(line.trim());
      if (single) dependencies.push({ name: single[1], version: single[2], type: 'runtime', source: p });
    }
  }

  const frameworks: FrameworkDetection[] = detectFrameworks(files.map((f) => f.path), new Map([...packageJsons.entries()]));
  const languages = [...languageCounts.entries()]
    .map(([id, count]) => ({
      id,
      label: LANGUAGE_BY_ID.get(id)?.label ?? id,
      files: count,
      bytes: languageBytes.get(id) ?? 0,
      color: LANGUAGE_BY_ID.get(id)?.color ?? '#8b949e',
    }))
    .sort((a, b) => b.files - a.files || b.bytes - a.bytes);

  const packageManager = (() => {
    const names = [...rawContents.keys()];
    if (names.includes('pnpm-lock.yaml')) return 'pnpm';
    if (names.includes('yarn.lock')) return 'yarn';
    if (names.includes('bun.lockb')) return 'bun';
    if (names.includes('package-lock.json')) return 'npm';
    if (names.includes('poetry.lock') || names.includes('pyproject.toml')) return 'poetry';
    if (names.includes('requirements.txt')) return 'pip';
    if (names.includes('go.mod')) return 'go';
    if (names.includes('Cargo.toml')) return 'cargo';
    if (names.includes('Gemfile')) return 'bundler';
    if (names.includes('composer.json')) return 'composer';
    return null;
  })();

  const testFileCount = files.filter((f) => f.isTest).length;

  const project: ProjectMeta = {
    name: packageJsons.get('package.json')?.name ?? input.projectName ?? 'project',
    primaryLanguage: primaryLanguage(languageCounts),
    languages,
    frameworks: frameworks.map((f) => ({ id: f.id, label: f.label, confidence: f.confidence, evidence: f.evidence })),
    packageManager,
    scriptCommands,
    totalFiles,
    analyzedFiles: files.length,
    skippedFiles: skipped + Math.max(0, totalFiles - input.files.length),
    totalBytes,
    totalLines,
    codeLines,
    commentLines,
    blankLines,
    hasTests: testFileCount > 0,
    testFileCount,
    hasCI: files.some((f) => f.path.includes('.github/workflows/') || f.path.includes('.gitlab-ci') || f.path === '.circleci/config.yml'),
    hasDocker: files.some((f) => f.path.endsWith('Dockerfile') || f.path.includes('docker-compose')),
    hasLockfile: ['pnpm-lock.yaml', 'yarn.lock', 'package-lock.json', 'bun.lockb', 'poetry.lock', 'go.sum', 'Cargo.lock', 'Gemfile.lock', 'composer.lock'].some((l) => rawContents.has(l)),
    readme: readmeEntry ? readmeEntry[1] : null,
    license: licenseEntry ? licenseEntry[1].split('\n')[0].slice(0, 120) : null,
    dependencies: dedupeDeps(dependencies),
    devDependencies: dedupeDeps(devDependencies),
  };

  // ------------------------------------------------------------- modules view
  const modules = buildModules(files, analyses, adjacency);

  // ------------------------------------------------------------ architecture
  const architecture: ArchitectureModel = buildArchitecture(files, analyses, uniqueEdges, entryPoints);

  // -------------------------------------------------------------- duplicates
  const ruleStart = performance.now();
  const duplicateInputs = files
    .filter((f) => (f.kind === 'code' || f.kind === 'test') && (f.language === 'typescript' || f.language === 'javascript' || f.language === 'tsx' || f.language === 'jsx' || f.language === 'python' || f.language === 'go'))
    .filter((f) => f.size < 400_000)
    .map((f) => ({ path: f.path, content: rawContents.get(f.path) ?? '', language: f.language }));
  const duplicates = findDuplicates(duplicateInputs);

  // Rules need a text corpus but we do not want to hold everything twice on huge repos.
  const rawSources = new Map<string, string>();
  for (const [p, content] of rawContents) {
    if (content.length < 500_000) rawSources.set(p, content);
  }

  const findings: Finding[] = runRules({
    files,
    analyses,
    analysisByPath,
    edges: uniqueEdges,
    graph,
    cycles,
    duplicates,
    project,
    rawSources,
    adjacencyIn: adjacency.in,
    ignoredFiles: ignoredFiles.slice(0, 300),
    options,
  });
  timings.rulesMs = performance.now() - ruleStart;

  const quality = summariseQuality(findings, RULES.length - options.rules.disabled.length);
  timings.totalMs = performance.now() - started;

  return {
    version: 1,
    project,
    files,
    fileAnalyses: analyses,
    edges: uniqueEdges,
    graph,
    cycles,
    findings,
    quality,
    modules,
    architecture,
    warnings: [...new Set(warnings)].slice(0, 200),
    timings: {
      readMs: Math.round(timings.readMs),
      parseMs: Math.round(timings.parseMs),
      graphMs: Math.round(timings.graphMs),
      rulesMs: Math.round(timings.rulesMs),
      totalMs: Math.round(timings.totalMs),
    },
  };
}

function dedupeDeps(list: ProjectMeta['dependencies']): ProjectMeta['dependencies'] {
  const seen = new Set<string>();
  return list.filter((d) => {
    const key = `${d.name}@${d.type}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildModules(files: SourceFile[], analyses: FileAnalysis[], adjacency: AdjacencyIndex): ModuleSummary[] {
  const groups = new Map<string, ModuleSummary>();
  const analysisByPath = new Map(analyses.map((a) => [a.path, a]));
  for (const file of files) {
    const idx = file.path.lastIndexOf('/');
    const dir = idx === -1 ? '.' : file.path.slice(0, idx);
    const group = groups.get(dir) ?? { path: dir, files: 0, lines: 0, complexity: 0, imports: 0, importedBy: 0, dir };
    group.files += 1;
    group.lines += file.lines;
    group.complexity += analysisByPath.get(file.path)?.complexity ?? 0;
    group.imports += adjacency.out.get(file.path)?.size ?? 0;
    group.importedBy += adjacency.in.get(file.path)?.size ?? 0;
    groups.set(dir, group);
  }
  return [...groups.values()].sort((a, b) => b.files - a.files || a.path.localeCompare(b.path));
}

function hasLeadingDoc(content: string, language: string): boolean {
  const head = content.slice(0, 1200);
  if (language === 'python') {
    return /^(?:#!.*\n)?(?:#[^\n]*\n)*\s*(?:"""|''')/.test(head) || /^(?:#[^\n]*\n)+\s*(?:from|import|def|class)/.test(head);
  }
  if (language === 'go') {
    return /^\s*(\/\/[^\n]*\n)+/.test(head);
  }
  return /^\s*(\/\*[\s\S]*?\*\/|(\/\/[^\n]*\n)+)/.test(head);
}

function heuristicParse(content: string, language: string): { imports: ImportRecord[]; exports: ExportRecord[] } {
  const imports: ImportRecord[] = [];
  const exports: ExportRecord[] = [];
  const lines = content.split('\n');
  lines.forEach((text, i) => {
    if (language === 'python') {
      const m = /^\s*from\s+([\w.]+)\s+import\s+(.+)$/.exec(text) ?? /^\s*import\s+([\w.]+)/.exec(text);
      if (m) imports.push({ specifier: m[1], resolved: null, symbols: [], kind: 'static', isExternal: false, line: i + 1 });
    } else {
      const m = /(?:from\s+['"]([^'"]+)['"])|(?:require\(\s*['"]([^'"]+)['"]\s*\))/.exec(text);
      if (m) imports.push({ specifier: m[1] ?? m[2], resolved: null, symbols: [], kind: 'static', isExternal: false, line: i + 1 });
      const e = /export\s+(?:default\s+)?(?:const|let|var|function|class|interface|type)\s+(\w+)/.exec(text);
      if (e) exports.push({ name: e[1], kind: 'named', line: i + 1 });
    }
  });
  return { imports, exports };
}

export { CancelledError };
export { computeImpact, shortestPath, buildAdjacency, findCycles };
export type { AdjacencyIndex };
