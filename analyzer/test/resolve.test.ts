import { describe, expect, it } from 'vitest';
import { resolveJsImport, resolvePythonImport, resolveGoImport, type ResolveContext } from '../src/resolve.js';

function context(from: string, paths: string[], extra: Partial<ResolveContext> = {}): ResolveContext {
  const files = new Set(paths);
  const byLower = new Map(paths.map((p) => [p.toLowerCase(), p]));
  const dirs = new Set<string>(['']);
  for (const p of paths) {
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'));
  }
  return {
    from,
    files,
    byLower,
    dirs,
    tsPaths: { baseUrl: null, paths: [] },
    workspaces: [],
    goModule: null,
    pythonRoots: [''],
    ...extra,
  };
}

describe('resolveJsImport', () => {
  const files = [
    'src/index.ts',
    'src/util/format.ts',
    'src/util/index.ts',
    'src/legacy.js',
    'src/component.tsx',
    'src/data.json',
    'packages/ui/src/index.ts',
    'packages/ui/package.json',
  ];

  it('resolves relative imports with extension resolution', () => {
    expect(resolveJsImport(context('src/index.ts', files), './util/format').resolved).toBe('src/util/format.ts');
  });

  it('maps ESM .js specifiers onto .ts/.tsx files', () => {
    expect(resolveJsImport(context('src/index.ts', files), './util/format.js').resolved).toBe('src/util/format.ts');
    expect(resolveJsImport(context('src/index.ts', files), './component.js').resolved).toBe('src/component.tsx');
    expect(resolveJsImport(context('src/index.ts', files), './data.json').resolved).toBe('src/data.json');
  });

  it('falls back to directory index files', () => {
    expect(resolveJsImport(context('src/index.ts', files), './util').resolved).toBe('src/util/index.ts');
  });

  it('classifies node builtins and packages as external', () => {
    const builtin = resolveJsImport(context('src/index.ts', files), 'node:path');
    expect(builtin.external).toBe(true);
    expect(builtin.builtin).toBe(true);
    expect(resolveJsImport(context('src/index.ts', files), 'fs').builtin).toBe(true);
    const pkg = resolveJsImport(context('src/index.ts', files), '@scope/pkg/deep/path');
    expect(pkg.external).toBe(true);
    expect(pkg.packageName).toBe('@scope/pkg');
  });

  it('resolves tsconfig path aliases', () => {
    const ctx = context('src/index.ts', files, {
      tsPaths: { baseUrl: '.', paths: [{ pattern: '@/*', targets: ['src/*'] }] },
    });
    expect(resolveJsImport(ctx, '@/util/format').resolved).toBe('src/util/format.ts');
    expect(resolveJsImport(ctx, '@/missing').resolved).toBeNull();
  });

  it('resolves monorepo workspace packages', () => {
    const ctx = context('src/index.ts', files, {
      workspaces: [{ name: '@acme/ui', dir: 'packages/ui' }],
    });
    expect(resolveJsImport(ctx, '@acme/ui').resolved).toBe('packages/ui/src/index.ts');
  });

  it('never escapes the repository root', () => {
    const result = resolveJsImport(context('src/index.ts', files), '../../../etc/passwd');
    expect(result.resolved).toBeNull();
    expect(result.reason).toBe('out-of-root');
  });
});

describe('resolvePythonImport', () => {
  const files = ['app/__init__.py', 'app/main.py', 'app/models/__init__.py', 'app/models/user.py', 'lib/helper.py', 'scripts/run.py'];

  it('resolves absolute dotted imports from the repo root', () => {
    expect(resolvePythonImport(context('app/main.py', files), 'app.models.user').resolved).toBe('app/models/user.py');
    expect(resolvePythonImport(context('app/main.py', files), 'app.models').resolved).toBe('app/models/__init__.py');
    expect(resolvePythonImport(context('app/main.py', files), 'lib.helper').resolved).toBe('lib/helper.py');
  });

  it('resolves explicit relative imports', () => {
    expect(resolvePythonImport(context('app/models/user.py', files), '..main').resolved).toBe('app/main.py');
    expect(resolvePythonImport(context('app/models/user.py', files), '.user').resolved).toBe('app/models/user.py');
  });

  it('treats third-party modules as external', () => {
    const result = resolvePythonImport(context('app/main.py', files), 'fastapi');
    expect(result.external).toBe(true);
    expect(result.packageName).toBe('fastapi');
  });

  it('resolves script imports through the repo root root', () => {
    expect(resolvePythonImport(context('scripts/run.py', files), 'app.main').resolved).toBe('app/main.py');
  });
});

describe('resolveGoImport', () => {
  it('maps module imports to repository directories', () => {
    const ctx = context('cmd/app/main.go', ['cmd/app/main.go', 'internal/store/store.go'], { goModule: 'github.com/acme/demo' });
    const result = resolveGoImport(ctx, 'github.com/acme/demo/internal/store');
    expect(result.resolved).toBe('internal/store');
    expect(result.external).toBe(false);
  });

  it('marks third-party modules external', () => {
    const ctx = context('main.go', ['main.go'], { goModule: 'github.com/acme/demo' });
    const result = resolveGoImport(ctx, 'github.com/spf13/cobra');
    expect(result.external).toBe(true);
    expect(result.packageName).toBe('github.com/spf13/cobra');
  });
});
