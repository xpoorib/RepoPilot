import { describe, expect, it } from 'vitest';
import { IgnoreMatcher, DEFAULT_IGNORES, globToRegExp, fileKind } from '../src/fsutils.js';

describe('globToRegExp', () => {
  it('matches basename globs at any depth', () => {
    const re = globToRegExp('*.log', false);
    expect(re.test('debug.log')).toBe(true);
    expect(re.test('logs/debug.log')).toBe(true);
    expect(re.test('debug.txt')).toBe(false);
  });

  it('supports ** globs', () => {
    const re = globToRegExp('src/**/test/*.ts', false);
    expect(re.test('src/a/b/test/x.ts')).toBe(true);
    expect(re.test('src/test/x.ts')).toBe(true);
    expect(re.test('lib/test/x.ts')).toBe(false);
  });

  it('anchors patterns containing a slash', () => {
    const re = globToRegExp('docs/build', false);
    expect(re.test('docs/build')).toBe(true);
    expect(re.test('other/docs/build')).toBe(false);
  });
});

describe('IgnoreMatcher', () => {
  it('ignores node_modules and build output by default', () => {
    const matcher = new IgnoreMatcher();
    expect(matcher.ignored('node_modules/react/index.js')).toBe(true);
    expect(matcher.ignored('dist/bundle.js')).toBe(true);
    expect(matcher.ignored('src/index.ts')).toBe(false);
  });

  it('always excludes env and secret files', () => {
    const matcher = new IgnoreMatcher();
    for (const p of ['.env', '.env.local', 'config/.env.production', 'certs/server.pem', 'id_rsa', '.npmrc']) {
      expect(matcher.ignored(p), p).toBe(true);
    }
    expect(matcher.ignored('.env.example')).toBe(true);
  });

  it('honours user patterns and negation', () => {
    const matcher = new IgnoreMatcher([...DEFAULT_IGNORES, 'samples/', '!samples/keep.ts']);
    expect(matcher.ignored('samples/a/b.ts')).toBe(true);
    expect(matcher.ignored('samples/keep.ts')).toBe(false);
    expect(matcher.ignored('src/main.ts')).toBe(false);
  });

  it('applies leading-slash anchoring', () => {
    const matcher = new IgnoreMatcher(['/root-only.txt']);
    expect(matcher.ignored('root-only.txt')).toBe(true);
    expect(matcher.ignored('nested/root-only.txt')).toBe(false);
  });

  it('keeps nested node_modules out when a rule is wildcarded', () => {
    const matcher = new IgnoreMatcher(['**/node_modules/**']);
    expect(matcher.ignored('packages/a/node_modules/x/index.js')).toBe(true);
  });
});

describe('fileKind', () => {
  it('classifies tests, code, config and docs', () => {
    expect(fileKind('src/app.test.ts')).toBe('test');
    expect(fileKind('tests/test_users.py')).toBe('test');
    expect(fileKind('pkg/server_test.go')).toBe('test');
    expect(fileKind('src/app.ts')).toBe('code');
    expect(fileKind('README.md')).toBe('docs');
    expect(fileKind('tsconfig.json')).toBe('config');
    expect(fileKind('styles.css')).toBe('style');
    expect(fileKind('logo.png')).toBe('asset');
  });
});
