import type {
  AnalysisOptions,
  CircularDependency,
  DependencyEdge,
  FileAnalysis,
  Finding,
  FindingConfidence,
  GraphStats,
  ProjectMeta,
  Severity,
  SourceFile,
} from './types.js';
import type { DuplicateResult } from './duplicates.js';

export interface RuleDefinition {
  id: string;
  title: string;
  description: string;
  category: 'structure' | 'dependencies' | 'maintainability' | 'documentation' | 'security' | 'testing';
}

export const RULES: RuleDefinition[] = [
  { id: 'circular-import', title: 'Circular import', description: 'Modules import each other in a cycle.', category: 'dependencies' },
  { id: 'duplicate-code', title: 'Duplicate code block', description: 'Normalised blocks of code that repeat in multiple files.', category: 'maintainability' },
  { id: 'oversized-file', title: 'Oversized file', description: 'Files with too many significant lines of code.', category: 'structure' },
  { id: 'excessive-complexity', title: 'Excessive complexity', description: 'High branch count or deep nesting in a single file.', category: 'maintainability' },
  { id: 'unused-export', title: 'Unused export', description: 'Exports that no other module in the project imports.', category: 'maintainability' },
  { id: 'missing-documentation', title: 'Missing documentation', description: 'Source files without a module-level or public API comment.', category: 'documentation' },
  { id: 'suspicious-dependency', title: 'Suspicious dependency', description: 'External packages pulled in from unusual locations or many duplicates.', category: 'dependencies' },
  { id: 'likely-unused-module', title: 'Potentially unused module', description: 'Files that nothing in the project imports.', category: 'structure' },
  { id: 'high-fan-in', title: 'Highly connected file', description: 'Modules with a very high inbound/outbound connection count.', category: 'structure' },
  { id: 'deep-nesting', title: 'Deep nesting', description: 'Control flow nested deeper than comfortable.', category: 'maintainability' },
  { id: 'barrel-overreach', title: 'Barrel file overreach', description: 'Index files re-exporting a very large number of modules.', category: 'structure' },
  { id: 'env-file-committed', title: 'Environment file committed', description: 'A `.env`-style file is present in the snapshot.', category: 'security' },
  { id: 'missing-tests', title: 'No tests detected', description: 'The project has no test files.', category: 'testing' },
  { id: 'missing-readme', title: 'Missing README', description: 'The project has no README document.', category: 'documentation' },
  { id: 'todo-debt', title: 'TODO / FIXME markers', description: 'Unresolved TODO, FIXME or HACK comments.', category: 'maintainability' },
  { id: 'test-only-module', title: 'Module only used by tests', description: 'A module imported exclusively from test files.', category: 'structure' },
  { id: 'long-function', title: 'Long function', description: 'Functions longer than the configured threshold.', category: 'maintainability' },
  { id: 'excluded-directory', title: 'Excluded directory', description: 'Directories skipped because of project exclusion rules.', category: 'structure' },
];

const RULE_IDS = new Set(RULES.map((r) => r.id));

export interface RuleContext {
  files: SourceFile[];
  analyses: FileAnalysis[];
  analysisByPath: Map<string, FileAnalysis>;
  edges: DependencyEdge[];
  graph: GraphStats;
  cycles: CircularDependency[];
  duplicates: DuplicateResult;
  project: ProjectMeta;
  /** Raw source, only populated for files the rules need to scan textually. */
  rawSources: Map<string, string>;
  adjacencyIn: Map<string, Set<string>>;
  /** Files skipped because of project exclusion rules. */
  ignoredFiles?: string[];
  options: AnalysisOptions;
}

function fileKindOf(p: string): string {
  if (/(^|\/)(__tests__|tests?|spec|e2e|cypress)(\/|$)/i.test(p) || /\.(test|spec|e2e)\.[a-z]+$/i.test(p) || /(^|\/)test_.*\.py$/.test(p) || /_test\.(py|go)$/.test(p)) return 'test';
  return 'code';
}

const severityRank: Record<Severity, number> = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };

let counter = 0;
function finding(partial: Omit<Finding, 'id'>): Finding {
  counter += 1;
  return { id: `f${counter}`, ...partial };
}

const OVERSIZED_SLOC = 400;
const COMPLEXITY_THRESHOLD = 40;
const NESTING_THRESHOLD = 4;
const FAN_IN_THRESHOLD = 15;
const LONG_FUNCTION_LINES = 120;
const ENTRY_FILE = /(^|\/)(index|main|server|app|cli|mod|__main__|manage|setup|vite\.config|vitest\.config|tailwind\.config|postcss\.config|eslint\.config|next\.config|playwright\.config|jest\.config)\.(ts|tsx|js|jsx|mjs|cjs|py|go)$/i;

function scanTodoMarkers(ctx: RuleContext, out: Finding[]) {
  const pattern = /\b(TODO|FIXME|HACK|XXX)\b[:\s]?([^\n]{0,120})/g;
  for (const [file, content] of ctx.rawSources) {
    if (content.length > 800_000) continue;
    let match: RegExpExecArray | null;
    let count = 0;
    let firstLine = 0;
    const samples: string[] = [];
    while ((match = pattern.exec(content)) !== null) {
      if (count === 0) {
        const upTo = content.slice(0, match.index);
        firstLine = upTo.split('\n').length;
      }
      if (samples.length < 3) samples.push(match[2].trim());
      count += 1;
      if (count > 200) break;
    }
    if (count > 0 && !/\.(md|mdx|rst|txt|json|ya?ml|lock)$/i.test(file)) {
      out.push(
        finding({
          rule: 'todo-debt',
          title: `${count} unresolved ${count === 1 ? 'marker' : 'markers'}`,
          description: `Found ${count} TODO/FIXME/HACK comment(s).${samples.length ? ` Examples: ${samples.map((s) => `"${s}"`).join('; ')}` : ''}`,
          severity: count > 10 ? 'medium' : 'low',
          confidence: 'confirmed',
          file,
          line: firstLine,
          metric: count,
          suggestion: 'Triage these markers into issues or resolve them before large refactors.',
        }),
      );
    }
  }
}

function scanLongFunctions(analysis: FileAnalysis, ctx: RuleContext, out: Finding[]) {
  const source = ctx.rawSources.get(analysis.path);
  if (!source) return;
  const lines = source.split('\n');
  const fnStart = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+(\w+)|^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\(|^\s*(?:export\s+)?(?:class)\s+(\w+)|^(\s*)def\s+(\w+)|^func\s+\(?[^)]*\)?\s*(\w+)/;
  let current: { name: string; start: number; indent: number } | null = null;
  const flush = (end: number) => {
    if (!current) return;
    const length = end - current.start;
    if (length >= LONG_FUNCTION_LINES) {
      out.push(
        finding({
          rule: 'long-function',
          title: `Long function \`${current.name}\` (${length} lines)`,
          description: `Function spans ${length} lines, which hurts readability and testability.`,
          severity: length > 250 ? 'high' : 'medium',
          confidence: 'heuristic',
          file: analysis.path,
          line: current.start,
          endLine: end,
          metric: length,
          suggestion: 'Extract cohesive steps into named helper functions.',
        }),
      );
    }
    current = null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const match = fnStart.exec(line);
    if (match) {
      flush(i);
      const name = match[1] ?? match[2] ?? match[3] ?? match[5] ?? match[6] ?? 'anonymous';
      current = { name, start: i + 1, indent: (match[4] ?? '').length };
    } else if (current) {
      if (analysis.language === 'python') {
        const trimmed = line.trim();
        const indent = line.length - line.trimStart().length;
        if (trimmed && indent <= current.indent && !trimmed.startsWith('#') && !trimmed.startsWith(')') && !trimmed.startsWith(']')) {
          flush(i);
        }
      } else if (line.trim() === '}') {
        flush(i + 1);
      }
    }
  }
  flush(lines.length);
}

function detectSuspiciousDependencies(ctx: RuleContext, out: Finding[]) {
  const byPackage = new Map<string, FileAnalysis[]>();
  for (const analysis of ctx.analyses) {
    if (!['typescript', 'tsx', 'javascript', 'jsx'].includes(analysis.language)) continue;
    for (const imp of analysis.imports) {
      if (!imp.isExternal) continue;
      const name = imp.specifier.startsWith('@') ? imp.specifier.split('/').slice(0, 2).join('/') : imp.specifier.split('/')[0];
      if (!name || name.startsWith('.') || name.startsWith('/')) continue;
      if (!byPackage.has(name)) byPackage.set(name, []);
      byPackage.get(name)!.push(analysis);
    }
  }
  const declared = new Set([...ctx.project.dependencies, ...ctx.project.devDependencies].map((d) => d.name));
  const hasManifest = declared.size > 0;

  // Imported but not declared in any manifest.
  const undeclared = [...byPackage.entries()]
    .filter(([name]) => hasManifest && !declared.has(name) && !isTypicalUndeclared(name))
    .map(([name, files]) => ({ name, files }))
    .sort((a, b) => b.files.length - a.files.length)
    .slice(0, 10);

  for (const item of undeclared) {
    out.push(
      finding({
        rule: 'suspicious-dependency',
        title: `Undeclared dependency \`${item.name}\``,
        description: `\`${item.name}\` is imported by ${item.files.length} file(s) but is not listed in the project manifest. It may be a transitive dependency or missing from package.json.`,
        severity: 'medium',
        confidence: 'heuristic',
        file: item.files[0].path,
        line: item.files[0].imports.find((i) => i.isExternal && i.specifier.startsWith(item.name))?.line,
        relatedFiles: item.files.slice(0, 8).map((f) => f.path),
        suggestion: 'Declare the dependency explicitly so installs are reproducible.',
      }),
    );
  }

  // Python: imports of non-stdlib modules that are missing from requirements.txt.
  const pyDeclared = new Set([...ctx.project.dependencies, ...ctx.project.devDependencies].map((d) => d.name.toLowerCase()));
  if (pyDeclared.size > 0 && ctx.project.languages.some((l) => l.id === 'python')) {
    const pyUndeclared = new Map<string, FileAnalysis[]>();
    for (const analysis of ctx.analyses) {
      if (analysis.language !== 'python') continue;
      for (const imp of analysis.imports) {
        if (!imp.isExternal) continue;
        const root = imp.specifier.split('.')[0];
        if (!root || PYTHON_STDLIB.has(root) || root.startsWith('_')) continue;
        if (pyDeclared.has(root.toLowerCase())) continue;
        pyUndeclared.set(root, [...(pyUndeclared.get(root) ?? []), analysis]);
      }
    }
    for (const [name, files] of pyUndeclared) {
      out.push(
        finding({
          rule: 'suspicious-dependency',
          title: `Undeclared Python dependency \`${name}\``,
          description: `\`${name}\` is imported by ${files.length} file(s) but is not listed in requirements.txt or pyproject.toml and is not in the Python standard library.`,
          severity: 'medium',
          confidence: 'heuristic',
          file: files[0].path,
          line: files[0].imports.find((i) => i.specifier.startsWith(name))?.line,
          relatedFiles: files.slice(0, 8).map((f) => f.path),
          suggestion: 'Pin the dependency in your manifest so environments are reproducible.',
        }),
      );
    }
  }

  // Relative imports escaping the project root, or deep `../../..` chains.
  for (const analysis of ctx.analyses) {
    for (const imp of analysis.imports) {
      const ups = /^((?:\.\.\/)+)/.exec(imp.specifier);
      if (ups && ups[1].split('../').length - 1 >= 4) {
        out.push(
          finding({
            rule: 'suspicious-dependency',
            title: 'Deep relative import',
            description: `\`${imp.specifier}\` climbs more than three directories, which makes the module graph fragile.`,
            severity: 'low',
            confidence: 'confirmed',
            file: analysis.path,
            line: imp.line,
            suggestion: 'Use a path alias or restructure the module boundary.',
          }),
        );
      }
      if (imp.specifier.includes('node_modules')) {
        out.push(
          finding({
            rule: 'suspicious-dependency',
            title: 'Direct node_modules import',
            description: `Importing \`${imp.specifier}\` reaches into node_modules directly.`,
            severity: 'high',
            confidence: 'confirmed',
            file: analysis.path,
            line: imp.line,
            suggestion: 'Import the package by name so resolution stays portable.',
          }),
        );
      }
    }
  }
}

const PYTHON_STDLIB = new Set([
  'abc','argparse','ast','asyncio','base64','binascii','bisect','builtins','calendar','collections','concurrent','contextlib','copy','csv','ctypes','dataclasses','datetime','decimal','difflib','dis','email','enum','errno','fnmatch','fractions','functools','gc','getpass','glob','gzip','hashlib','heapq','hmac','html','http','importlib','inspect','io','ipaddress','itertools','json','logging','lzma','math','mimetypes','multiprocessing','numbers','operator','os','pathlib','pickle','pkgutil','platform','pprint','queue','random','re','secrets','shlex','shutil','signal','socket','sqlite3','ssl','statistics','string','struct','subprocess','sys','tempfile','textwrap','threading','time','timezone','token','traceback','types','typing','unittest','urllib','uuid','venv','warnings','weakref','xml','zipfile','zlib','zoneinfo',
]);

function isTypicalUndeclared(name: string): boolean {
  // Built-ins and tool-provided virtual modules that legitimately have no manifest entry.
  return (
    name === 'node' ||
    name === 'react' ||
    name.startsWith('node:') ||
    ['fs', 'path', 'os', 'crypto', 'url', 'util', 'http', 'https', 'stream', 'events', 'child_process', 'assert', 'buffer', 'zlib', 'net', 'tty', 'worker_threads', 'perf_hooks', 'readline', 'process', 'v8', 'dns', 'vm', 'timers', 'querystring', 'string_decoder', 'module', 'constants'].includes(name) ||
    ['vitest', 'vite', '@vitejs/plugin-react', 'typescript'].includes(name)
  );
}

export function runRules(ctx: RuleContext): Finding[] {
  counter = 0;
  const disabled = new Set(ctx.options.rules.disabled);
  const enabled = (id: string) => RULE_IDS.has(id) && !disabled.has(id);
  const out: Finding[] = [];
  const add = (f: Finding) => {
    if (enabled(f.rule)) out.push(f);
  };

  // --- Confirmed: circular imports -----------------------------------------
  if (enabled('circular-import')) {
    for (const cycle of ctx.cycles.slice(0, 60)) {
      const severity: Severity = cycle.length === 1 ? 'high' : cycle.length <= 3 ? 'high' : 'medium';
      add(
        finding({
          rule: 'circular-import',
          title: `Circular dependency (${cycle.length} module${cycle.length === 1 ? '' : 's'})`,
          description: `Dependency cycle detected: ${cycle.cycle.join(' → ')} → ${cycle.cycle[0]}. Static resolve confirms each edge in this cycle.`,
          severity,
          confidence: 'confirmed',
          file: cycle.cycle[0],
          relatedFiles: cycle.cycle,
          metric: cycle.length,
          suggestion: 'Break the cycle by extracting shared types or moving the shared code into a lower-level module.',
        }),
      );
    }
  }

  // --- Confirmed: oversized files ------------------------------------------
  if (enabled('oversized-file')) {
    for (const analysis of ctx.analyses) {
      if (analysis.sloc < OVERSIZED_SLOC) continue;
      if (analysis.language === 'json' || analysis.language === 'markdown') continue;
      const severity: Severity = analysis.sloc > 1500 ? 'high' : analysis.sloc > 800 ? 'medium' : 'low';
      add(
        finding({
          rule: 'oversized-file',
          title: `Oversized file (${analysis.sloc} lines)`,
          description: `This file has ${analysis.sloc} significant lines and ${analysis.functionCount} functions. Large files are harder to review, test and navigate.`,
          severity,
          confidence: 'confirmed',
          file: analysis.path,
          metric: analysis.sloc,
          suggestion: 'Split along responsibility boundaries — for example extract helpers, types and constants into their own modules.',
        }),
      );
    }
  }

  // --- Heuristic: complexity & nesting --------------------------------------
  if (enabled('excessive-complexity')) {
    for (const analysis of ctx.analyses) {
      if (analysis.complexity < COMPLEXITY_THRESHOLD) continue;
      add(
        finding({
          rule: 'excessive-complexity',
          title: `High cyclomatic complexity (${analysis.complexity})`,
          description: `Branching constructs sum to ${analysis.complexity} decision points across ${analysis.loc} lines. High complexity correlates with defect density.`,
          severity: analysis.complexity > 120 ? 'high' : analysis.complexity > 70 ? 'medium' : 'low',
          confidence: 'heuristic',
          file: analysis.path,
          metric: analysis.complexity,
          suggestion: 'Look for nested conditionals that can be flattened with early returns or extracted predicates.',
        }),
      );
    }
  }
  if (enabled('deep-nesting')) {
    for (const analysis of ctx.analyses) {
      if (analysis.maxNesting <= NESTING_THRESHOLD) continue;
      add(
        finding({
          rule: 'deep-nesting',
          title: `Deeply nested control flow (depth ${analysis.maxNesting})`,
          description: `Functions nest ${analysis.maxNesting} levels deep. Deep nesting raises the amount of context a reader must hold.`,
          severity: analysis.maxNesting >= 8 ? 'high' : 'medium',
          confidence: 'heuristic',
          file: analysis.path,
          metric: analysis.maxNesting,
          suggestion: 'Extract inner branches into helper functions or use guard clauses.',
        }),
      );
    }
  }
  if (enabled('long-function')) {
    for (const analysis of ctx.analyses) scanLongFunctions(analysis, ctx, out);
  }

  // --- Confirmed: unused exports (with heuristics for framework magics) -----
  if (enabled('unused-export')) {
    const exportUse = new Map<string, Set<string>>();
    for (const edge of ctx.edges) {
      const list = exportUse.get(edge.to) ?? new Set<string>();
      for (const symbol of edge.symbols) {
        const cleaned = symbol.replace(/^\*\s+as\s+/, '');
        list.add(cleaned);
        if (symbol.startsWith('*')) {
          list.add('*');
          list.add('namespace');
        }
      }
      exportUse.set(edge.to, list);
    }
    for (const analysis of ctx.analyses) {
      if (analysis.exports.length === 0) continue;
      if (ENTRY_FILE.test(analysis.path)) continue;
      if (fileKindOf(analysis.path) === 'test') continue;
      if (/\.(d\.ts|config\.[a-z]+|test\.[a-z]+|spec\.[a-z]+)$/i.test(analysis.path)) continue;
      if (/^(pages|app|routes|commands)\//.test(analysis.path)) continue;
      const used = exportUse.get(analysis.path) ?? new Set<string>();
      // Without symbol-level information from any importer we cannot judge individual
      // exports; the unused-module rule covers that case instead.
      if (used.size === 0) continue;
      if (used.has('*') || used.has('namespace')) continue;
      const unused = analysis.exports.filter((exp) =>
        exp.kind === 'default' ? !used.has('default') : !used.has(exp.name),
      );
      if (unused.length === 0) continue;
      add(
        finding({
          rule: 'unused-export',
          title: `${unused.length} unused export${unused.length === 1 ? '' : 's'}`,
          description: `No module in the project imports ${unused.slice(0, 6).map((u) => `\`${u.name}\``).join(', ')}${unused.length > 6 ? ` and ${unused.length - 6} more` : ''}. Framework auto-imports and dynamic references cannot be detected statically.`,
          severity: unused.length > 5 ? 'medium' : 'low',
          confidence: 'heuristic',
          file: analysis.path,
          line: unused[0].line,
          metric: unused.length,
          suggestion: 'Remove dead exports, or document why they are part of the public surface.',
        }),
      );
    }
  }

  // --- Documentation --------------------------------------------------------
  if (enabled('missing-documentation')) {
    const undocumented = ctx.analyses.filter(
      (a) =>
        a.sloc >= 40 &&
        !a.hasDocComment &&
        a.commentLines / Math.max(1, a.loc) < 0.03 &&
        a.language !== 'json' &&
        !/\.(config|test|spec|d)\.[a-z]+$/i.test(a.path),
    );
    for (const analysis of undocumented.slice(0, 60)) {
      add(
        finding({
          rule: 'missing-documentation',
          title: 'No module documentation',
          description: `This file (${analysis.sloc} significant lines) has no leading comment and few or no inline comments.`,
          severity: analysis.sloc > 300 ? 'medium' : 'low',
          confidence: 'confirmed',
          file: analysis.path,
          metric: analysis.sloc,
          suggestion: 'Add a short header comment describing responsibility and public API.',
        }),
      );
    }
  }
  if (enabled('missing-readme')) {
    if (!ctx.files.some((f) => /^readme(\.md|\.mdx|\.rst|\.txt)?$/i.test(f.path))) {
      add(
        finding({
          rule: 'missing-readme',
          title: 'Project has no README',
          description: 'No README file was found at the repository root.',
          severity: 'medium',
          confidence: 'confirmed',
          file: '.',
          suggestion: 'Use the documentation generator to produce a README draft.',
        }),
      );
    }
  }

  // --- Structure ------------------------------------------------------------
  if (enabled('likely-unused-module')) {
    for (const path of ctx.graph.likelyUnused.slice(0, 40)) {
      const analysis = ctx.analysisByPath.get(path);
      add(
        finding({
          rule: 'likely-unused-module',
          title: 'Potentially unused module',
          description: `Nothing in the resolved dependency graph imports this file${analysis ? ` (${analysis.exports.length} export(s))` : ''}. It may be loaded dynamically, referenced by config, or genuinely dead.`,
          severity: 'low',
          confidence: 'heuristic',
          file: path,
          suggestion: 'Verify with `git log` whether this file is still needed, then remove or document it.',
        }),
      );
    }
  }
  if (enabled('test-only-module')) {
    for (const analysis of ctx.analyses) {
      if (analysis.language === 'json' || analysis.language === 'markdown') continue;
      if (fileKindOf(analysis.path) === 'test') continue;
      if (analysis.exports.length === 0) continue;
      const dependents = [...(ctx.adjacencyIn.get(analysis.path) ?? [])];
      if (dependents.length === 0) continue;
      if (!dependents.every((d) => /\.(test|spec)\.[a-z]+$|(^|\/)(__tests__|tests?)\//.test(d))) continue;
      add(
        finding({
          rule: 'test-only-module',
          title: 'Module only used by tests',
          description: `\`${analysis.path}\` is imported only from test files. It may be production code that nothing wires up, or a test helper that belongs in a test directory.`,
          severity: 'low',
          confidence: 'heuristic',
          file: analysis.path,
          relatedFiles: dependents,
        }),
      );
    }
  }
  if (enabled('high-fan-in')) {
    for (const hub of ctx.graph.hubs) {
      if (hub.inDegree < FAN_IN_THRESHOLD) continue;
      add(
        finding({
          rule: 'high-fan-in',
          title: `Highly connected module (${hub.inDegree} dependents)`,
          description: `${hub.inDegree} modules import this file and it imports ${hub.outDegree}. Changes ripple widely, so treat it as part of the core contract.`,
          severity: hub.inDegree > 40 ? 'high' : 'medium',
          confidence: 'confirmed',
          file: hub.path,
          metric: hub.inDegree,
          suggestion: 'Consider splitting into a stable interface plus implementation modules.',
        }),
      );
    }
  }
  if (enabled('barrel-overreach')) {
    for (const analysis of ctx.analyses) {
      if (!/(^|\/)index\.[a-z]+$/.test(analysis.path)) continue;
      const reexports = analysis.imports.filter((i) => i.kind === 're-export');
      if (reexports.length < 15) continue;
      add(
        finding({
          rule: 'barrel-overreach',
          title: `Barrel file re-exports ${reexports.length} modules`,
          description: 'A large barrel file forces bundlers to consider the whole subtree and obscures where symbols really live.',
          severity: 'low',
          confidence: 'confirmed',
          file: analysis.path,
          metric: reexports.length,
          suggestion: 'Import directly from source modules, or split the barrel by feature.',
        }),
      );
    }
  }

  // --- Security ------------------------------------------------------------
  if (enabled('env-file-committed')) {
    for (const file of ctx.files) {
      if (!/(^|\/)\.env(\.|$)/.test(file.path)) continue;
      if (/\.(example|sample|template)$/.test(file.path)) continue;
      add(
        finding({
          rule: 'env-file-committed',
          title: 'Environment file present',
          description: `\`${file.path}\` may contain secrets. RepoPilot excludes env files from analysis by default; seeing one means it was explicitly included.`,
          severity: 'critical',
          confidence: 'confirmed',
          file: file.path,
          suggestion: 'Remove the file from version control and rotate any exposed credentials.',
        }),
      );
    }
  }

  // --- Testing --------------------------------------------------------------
  // --- Ignored directories (declared in project settings) -------------------
  for (const file of ctx.ignoredFiles ?? []) {
    add(
      finding({
        rule: 'excluded-directory',
        title: 'File excluded by project rules',
        description: `\`${file}\` matches a project exclusion rule, so it was skipped and dependencies pointing into it remain unresolved by design.`,
        severity: 'info',
        confidence: 'confirmed',
        file,
        suggestion: 'Remove the exclusion rule in project settings to include this file.',
      }),
    );
  }

  if (enabled('missing-tests')) {
    if (!ctx.project.hasTests && ctx.project.analyzedFiles > 5) {
      add(
        finding({
          rule: 'missing-tests',
          title: 'No test files detected',
          description: `${ctx.project.analyzedFiles} source files analysed, none matched common test naming conventions.`,
          severity: 'medium',
          confidence: 'heuristic',
          file: '.',
          suggestion: 'Add unit tests for the core parsers and business rules.',
        }),
      );
    }
  }

  // --- Duplicates -----------------------------------------------------------
  if (enabled('duplicate-code')) {
    for (const block of ctx.duplicates.blocks.slice(0, 25)) {
      add(
        finding({
          rule: 'duplicate-code',
          title: `Duplicated block (${block.lines} lines)`,
          description: `Normalised code at ${block.a.file}:${block.a.start} repeats at ${block.b.file}:${block.b.start}. Identifiers and literals were folded before comparison.`,
          severity: block.lines >= 40 ? 'high' : block.lines >= 20 ? 'medium' : 'low',
          confidence: 'confirmed',
          file: block.a.file,
          line: block.a.start,
          endLine: block.a.end,
          relatedFiles: [block.b.file],
          metric: block.lines,
          suggestion: 'Extract the shared behaviour into one module and call it from both places.',
        }),
      );
    }
  }

  // --- Suspicious dependencies ----------------------------------------------
  if (enabled('suspicious-dependency')) detectSuspiciousDependencies(ctx, out);

  if (enabled('todo-debt')) scanTodoMarkers(ctx, out);

  // Sort: severity desc, then confirmed first, then path.
  out.sort((a, b) => {
    const s = severityRank[b.severity] - severityRank[a.severity];
    if (s !== 0) return s;
    if (a.confidence !== b.confidence) return a.confidence === 'confirmed' ? -1 : 1;
    const p = a.file.localeCompare(b.file);
    if (p !== 0) return p;
    return (a.line ?? 0) - (b.line ?? 0);
  });
  out.forEach((f, i) => {
    f.id = `f${i + 1}`;
  });

  return out;
}

export function summariseQuality(findings: Finding[], rulesRun: number): { score: number; grade: 'A' | 'B' | 'C' | 'D' | 'F'; bySeverity: Record<Severity, number>; byConfidence: Record<FindingConfidence, number>; rulesRun: number } {
  const bySeverity: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  const byConfidence: Record<FindingConfidence, number> = { confirmed: 0, heuristic: 0 };
  for (const f of findings) {
    bySeverity[f.severity] += 1;
    byConfidence[f.confidence] += 1;
  }
  const penalty =
    bySeverity.critical * 12 +
    bySeverity.high * 5 +
    bySeverity.medium * 2 +
    bySeverity.low * 0.6 +
    bySeverity.info * 0.1;
  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  const grade = score >= 90 ? 'A' : score >= 78 ? 'B' : score >= 65 ? 'C' : score >= 50 ? 'D' : 'F';
  return { score, grade, bySeverity, byConfidence, rulesRun };
}
