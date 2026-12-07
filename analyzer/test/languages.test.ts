import { describe, expect, it } from 'vitest';
import { detectLanguage, detectFrameworks } from '../src/languages.js';

describe('detectLanguage', () => {
  it('maps common extensions', () => {
    expect(detectLanguage('src/app.tsx').id).toBe('tsx');
    expect(detectLanguage('src/app.ts').id).toBe('typescript');
    expect(detectLanguage('lib/mod.py').id).toBe('python');
    expect(detectLanguage('cmd/main.go').id).toBe('go');
    expect(detectLanguage('styles/app.scss').id).toBe('css');
  });

  it('recognises extensionless files by name', () => {
    expect(detectLanguage('Dockerfile').id).toBe('dockerfile');
    expect(detectLanguage('docker/Dockerfile.prod').id).toBe('dockerfile');
    expect(detectLanguage('Makefile').id).toBe('shell');
    expect(detectLanguage('Gemfile').id).toBe('ruby');
  });

  it('falls back to unknown', () => {
    expect(detectLanguage('weird.filetype').id).toBe('unknown');
    expect(detectLanguage('LICENSE').id).toBe('unknown');
  });

  it('is case insensitive for extensions', () => {
    expect(detectLanguage('SRC/App.TS').id).toBe('typescript');
  });
});

describe('detectFrameworks', () => {
  it('detects frameworks from package.json dependencies', () => {
    const pkg = { dependencies: { react: '18', fastify: '4' }, devDependencies: { vitest: '2' } };
    const frameworks = detectFrameworks(['package.json'], new Map([['package.json', pkg]]));
    const ids = frameworks.map((f) => f.id);
    expect(ids).toContain('react');
    expect(ids).toContain('fastify');
    expect(ids).toContain('vitest');
  });

  it('detects marker files', () => {
    const frameworks = detectFrameworks(['go.mod', 'Dockerfile', '.github/workflows/ci.yml', 'README.md'], new Map());
    const ids = frameworks.map((f) => f.id);
    expect(ids).toContain('go-modules');
    expect(ids).toContain('docker');
    expect(ids).toContain('github-actions');
  });

  it('marks evidence for every detection', () => {
    const frameworks = detectFrameworks(['Cargo.toml'], new Map());
    expect(frameworks[0].evidence.length).toBeGreaterThan(0);
  });
});
