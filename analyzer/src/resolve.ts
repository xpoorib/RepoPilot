import { builtinModules } from 'node:module';
import path from 'node:path';

/**
 * Static module resolution. Nothing is required or executed — the resolver only
 * maps import specifiers onto files that already exist in the analysed snapshot.
 */

export const JS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json', '.vue', '.svelte'];

const NODE_BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

export interface TsConfigPaths {
  baseUrl: string | null;
  paths: Array<{ pattern: string; targets: string[] }>;
}

export interface WorkspacePackage {
  name: string;
  dir: string;
}

export interface ResolveContext {
  /** Repo-relative path of the importing file. */
  from: string;
  files: Set<string>;
  byLower: Map<string, string>;
  dirs: Set<string>;
  tsPaths: TsConfigPaths;
  workspaces: WorkspacePackage[];
  goModule: string | null;
  /** Python package roots (repo-relative dirs containing top-level packages). */
  pythonRoots: string[];
}

export interface ResolveResult {
  resolved: string | null;
  external: boolean;
  /** Bare package name for external imports. */
  packageName?: string;
  builtin?: boolean;
  reason?:
    | 'relative'
    | 'alias'
    | 'workspace'
    | 'baseUrl'
    | 'absolute'
    | 'external'
    | 'builtin'
    | 'go-module'
    | 'python-relative'
    | 'python-absolute'
    | 'out-of-root';
}

const posixDir = (p: string) => {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? '' : p.slice(0, idx);
};

export function normalizePath(p: string): string {
  const normalized = path.posix.normalize(p.replace(/\\\\/g, '/'));
  return normalized.replace(/^\.\//, '').replace(/\/$/, '');
}

export function packageNameOf(specifier: string): string {
  const parts = specifier.split('/');
  if (specifier.startsWith('@')) return parts.slice(0, 2).join('/');
  return parts[0];
}

function has(ctx: ResolveContext, p: string): string | null {
  const norm = normalizePath(p);
  if (ctx.files.has(norm)) return norm;
  const lower = ctx.byLower.get(norm.toLowerCase());
  return lower ?? null;
}

function isDir(ctx: ResolveContext, p: string): boolean {
  const norm = normalizePath(p);
  if (norm === '') return true;
  return ctx.dirs.has(norm);
}

/** Resolve a path-ish specifier (already joined to an absolute-in-repo base). */
export function resolveFileCandidate(ctx: ResolveContext, base: string): string | null {
  const clean = normalizePath(base);
  if (clean.startsWith('..')) return null;

  const direct = has(ctx, clean);
  if (direct) return direct;

  // TypeScript ESM style: `./x.js` may really be `./x.ts`.
  const jsStyle = /\.(js|jsx|mjs|cjs)$/.exec(clean);
  if (jsStyle) {
    const stem = clean.slice(0, -jsStyle[0].length);
    for (const ext of ['.ts', '.tsx', '.d.ts', '.mts', '.cts']) {
      const hit = has(ctx, stem + ext);
      if (hit) return hit;
    }
  }
  const mjsStyle = /\.mjs$/.exec(clean);
  if (mjsStyle) {
    const hit = has(ctx, clean.slice(0, -4) + '.mts');
    if (hit) return hit;
  }

  for (const ext of JS_EXTENSIONS) {
    const hit = has(ctx, clean + ext);
    if (hit) return hit;
  }
  for (const ext of JS_EXTENSIONS) {
    const hit = has(ctx, `${clean}/index${ext}`);
    if (hit) return hit;
  }
  // CSS / asset imports inside code
  for (const ext of ['.css', '.scss', '.svg', '.png', '.jpg', '.webp', '.gif']) {
    const hit = has(ctx, clean + ext);
    if (hit) return hit;
  }
  return null;
}

export function resolveJsImport(ctx: ResolveContext, specifier: string): ResolveResult {
  if (!specifier) return { resolved: null, external: true, reason: 'external' };
  const fromDir = posixDir(ctx.from);

  if (specifier.startsWith('node:') || NODE_BUILTINS.has(specifier) || NODE_BUILTINS.has(specifier.split('/')[0])) {
    return { resolved: null, external: true, builtin: true, packageName: specifier, reason: 'builtin' };
  }

  if (specifier.startsWith('./') || specifier.startsWith('../') || specifier === '.' || specifier === '..') {
    const joined = path.posix.join(fromDir, specifier);
    if (joined.startsWith('..')) {
      return { resolved: null, external: false, reason: 'out-of-root' };
    }
    const resolved = resolveFileCandidate(ctx, joined);
    return { resolved, external: false, reason: 'relative' };
  }

  if (specifier.startsWith('/')) {
    const resolved = resolveFileCandidate(ctx, specifier.slice(1));
    return { resolved, external: false, reason: 'absolute' };
  }

  // tsconfig `path` aliases (longest matching prefix wins).
  const aliases = ctx.tsPaths.paths
    .map((entry) => {
      const starIndex = entry.pattern.indexOf('*');
      return { ...entry, prefix: starIndex === -1 ? entry.pattern : entry.pattern.slice(0, starIndex), starIndex };
    })
    .sort((a, b) => b.prefix.length - a.prefix.length);

  for (const alias of aliases) {
    let remainder: string | null = null;
    if (alias.starIndex === -1) {
      if (specifier === alias.pattern) remainder = '';
    } else if (specifier.startsWith(alias.prefix)) {
      const suffix = specifier.slice(alias.prefix.length);
      const after = alias.pattern.slice(alias.starIndex + 1);
      if (after === '' || suffix.endsWith(after)) {
        remainder = after === '' ? suffix : suffix.slice(0, -after.length);
      }
    }
    if (remainder === null) continue;
    for (const target of alias.targets) {
      const substituted = target.includes('*') ? target.replace('*', remainder) : target;
      const base = ctx.tsPaths.baseUrl ? path.posix.join(ctx.tsPaths.baseUrl, substituted) : substituted;
      const resolved = resolveFileCandidate(ctx, base);
      if (resolved) return { resolved, external: false, reason: 'alias' };
      // Directory mapping: target may be a folder that needs an index file.
      const idx = resolveFileCandidate(ctx, `${base}/index`);
      if (idx) return { resolved: idx, external: false, reason: 'alias' };
    }
  }

  // Monorepo workspace package names: `@acme/ui` -> `packages/ui`.
  const ws = [...ctx.workspaces].sort((a, b) => b.name.length - a.name.length).find((w) => specifier === w.name || specifier.startsWith(w.name + '/'));
  if (ws) {
    const rest = specifier.slice(ws.name.length).replace(/^\//, '');
    const target = rest ? `${ws.dir}/${rest}` : ws.dir;
    const resolved = resolveFileCandidate(ctx, target) ?? resolveFileCandidate(ctx, `${target}/index`) ?? resolveFileCandidate(ctx, `${ws.dir}/src/index`);
    if (resolved) return { resolved, external: false, reason: 'workspace' };
  }

  // tsconfig baseUrl style imports (`import { x } from 'lib/foo'`).
  if (ctx.tsPaths.baseUrl) {
    const resolved = resolveFileCandidate(ctx, `${ctx.tsPaths.baseUrl}/${specifier}`);
    if (resolved) return { resolved, external: false, reason: 'baseUrl' };
  }

  return { resolved: null, external: true, packageName: packageNameOf(specifier), reason: 'external' };
}

export function resolvePythonImport(ctx: ResolveContext, specifier: string): ResolveResult {
  const fromDir = posixDir(ctx.from);

  const isRelative = specifier.startsWith('.');
  const dots = isRelative ? /^\.+/.exec(specifier)?.[0].length ?? 0 : 0;
  const rest = isRelative ? specifier.slice(dots) : specifier;
  const parts = rest ? rest.split('.').filter(Boolean) : [];

  const bases: string[] = [];
  if (isRelative) {
    let base = fromDir;
    for (let i = 1; i < dots; i += 1) base = posixDir(base);
    bases.push(base);
  } else {
    bases.push('', ...ctx.pythonRoots);
    // A module imported from inside its own package may be addressed by short name.
    let pkgDir = fromDir;
    while (pkgDir && ctx.files.has(`${pkgDir}/__init__.py`)) {
      const parent = posixDir(pkgDir);
      bases.push(parent);
      if (parent === pkgDir) break;
      pkgDir = parent;
    }
  }

  for (const base of bases) {
    const target = [base, ...parts].filter(Boolean).join('/');
    const moduleFile = resolveFileCandidate(ctx, `${target}.py`);
    if (moduleFile) return { resolved: moduleFile, external: false, reason: isRelative ? 'python-relative' : 'python-absolute' };
    if (target) {
      const init = resolveFileCandidate(ctx, `${target}/__init__.py`);
      if (init) return { resolved: init, external: false, reason: isRelative ? 'python-relative' : 'python-absolute' };
    }
  }

  if (isRelative) return { resolved: null, external: false, reason: 'python-relative' };
  return { resolved: null, external: true, packageName: parts[0] ?? specifier, reason: 'external' };
}

export function resolveGoImport(ctx: ResolveContext, specifier: string): ResolveResult {
  if (ctx.goModule && (specifier === ctx.goModule || specifier.startsWith(ctx.goModule + '/'))) {
    const rest = specifier.slice(ctx.goModule.length).replace(/^\//, '');
    const dir = normalizePath(rest);
    // Go packages are directories; attach every .go file in the directory.
    return { resolved: dir === '' ? null : `${dir}`, external: false, reason: 'go-module' };
  }
  return { resolved: null, external: true, packageName: specifier, reason: 'external' };
}

export function isGoStandardLibrary(specifier: string): boolean {
  return !specifier.includes('.');
}
