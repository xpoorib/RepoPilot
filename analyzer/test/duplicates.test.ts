import { describe, expect, it } from 'vitest';
import { findDuplicates, normalizeLine } from '../src/duplicates.js';

const block = (name: string) =>
  [
    `function ${name}(items) {`,
    `  const total = items.reduce((sum, item) => sum + item.price, 0);`,
    `  const tax = Math.round(total * 0.2 * 100) / 100;`,
    `  if (total > 1000) {`,
    `    return { total, tax, discounted: true };`,
    `  }`,
    `  return { total, tax, discounted: false };`,
    `}`,
  ].join('\n');

describe('normalizeLine', () => {
  it('folds identifiers and literals', () => {
    expect(normalizeLine('const value = compute(42);', 'typescript')).toBe(normalizeLine('const other = compute(7);', 'typescript'));
  });

  it('drops comments and blank lines', () => {
    expect(normalizeLine('// a comment', 'typescript')).toBeNull();
    expect(normalizeLine('   ', 'typescript')).toBeNull();
    expect(normalizeLine('   # python comment', 'python')).toBeNull();
  });

  it('keeps keywords intact', () => {
    expect(normalizeLine('if (ready) return;', 'typescript')).toContain('if');
    expect(normalizeLine('if (ready) return;', 'typescript')).toContain('return');
  });
});

describe('findDuplicates', () => {
  it('detects the same block in two files despite renamed identifiers', () => {
    const result = findDuplicates([
      { path: 'src/a.ts', content: block('alpha'), language: 'typescript' },
      { path: 'src/b.ts', content: block('beta'), language: 'typescript' },
    ]);
    expect(result.blocks.length).toBeGreaterThanOrEqual(1);
    expect(result.blocks[0].lines).toBeGreaterThanOrEqual(6);
    expect(result.blocks[0].a.file).toBe('src/a.ts');
    expect(result.blocks[0].b.file).toBe('src/b.ts');
  });

  it('does not flag unique code', () => {
    const result = findDuplicates([
      { path: 'a.ts', content: 'export const a = 1;\nexport const b = 2;\n', language: 'typescript' },
      { path: 'b.ts', content: 'export const c = 3;\nexport const d = 4;\n', language: 'typescript' },
    ]);
    expect(result.blocks).toHaveLength(0);
  });

  it('does not compare test files with production files', () => {
    const result = findDuplicates([
      { path: 'src/a.ts', content: block('alpha'), language: 'typescript' },
      { path: 'tests/a.test.ts', content: block('alpha'), language: 'typescript' },
    ]);
    expect(result.blocks).toHaveLength(0);
  });

  it('does not report near-identical overlapping windows twice', () => {
    const result = findDuplicates([
      { path: 'src/a.ts', content: block('alpha') + '\n' + block('alpha2'), language: 'typescript' },
      { path: 'src/b.ts', content: block('beta') + '\n' + block('beta2'), language: 'typescript' },
    ]);
    const filePairs = new Set(result.blocks.map((b) => `${b.a.start}-${b.b.start}`));
    expect(result.blocks.length).toBeLessThanOrEqual(3);
    expect(filePairs.size).toBe(result.blocks.length);
  });
});
