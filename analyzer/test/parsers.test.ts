import { beforeAll, describe, expect, it } from 'vitest';
import { createParser } from '../src/parsers/treesitter.js';
import { parseJsLike } from '../src/parsers/js.js';
import { parsePython } from '../src/parsers/python.js';
import { parseGo } from '../src/parsers/go.js';

describe('parseJsLike', () => {
  it('finds static, dynamic, type-only and re-export imports', async () => {
    const parser = await createParser('typescript');
    const result = parseJsLike(
      parser,
      [
        `import defaultExport from './a';`,
        `import { x, y as z } from "../b";`,
        `import * as ns from './c';`,
        `import type { T } from './types';`,
        `import './side-effect.css';`,
        `const later = await import('./lazy');`,
        `export { thing } from './thing';`,
      ].join('\n'),
    );
    const specifiers = result.imports.map((i) => `${i.kind}:${i.specifier}`);
    expect(specifiers).toContain('static:./a');
    expect(specifiers).toContain('static:../b');
    expect(specifiers).toContain('type-only:./types');
    expect(specifiers).toContain('static:./side-effect.css');
    expect(specifiers).toContain('dynamic:./lazy');
    expect(specifiers).toContain('re-export:./thing');
    const named = result.imports.find((i) => i.specifier === '../b');
    expect(named?.symbols).toEqual(['x', 'y as z']);
    const ns = result.imports.find((i) => i.specifier === './c');
    expect(ns?.symbols).toEqual(['* as ns']);
  });

  it('reports ESM exports including default and types', async () => {
    const parser = await createParser('typescript');
    const result = parseJsLike(
      parser,
      [
        `export const one = 1, two = 2;`,
        `export function fn() {}`,
        `export class Klass {}`,
        `export interface Shape {}`,
        `export type Alias = string;`,
        `export default function main() {}`,
      ].join('\n'),
    );
    const names = result.exports.map((e) => e.name);
    expect(names).toContain('one');
    expect(names).toContain('two');
    expect(names).toContain('fn');
    expect(names).toContain('Klass');
    expect(names).toContain('Shape');
    expect(names).toContain('Alias');
    expect(names).toContain('default');
  });

  it('reports CommonJS exports and destructured requires', async () => {
    const parser = await createParser('typescript');
    const result = parseJsLike(
      parser,
      [
        `const { a, b: alias } = require('./mod');`,
        `const whole = require('./whole');`,
        `module.exports = { a, renamed: alias, plain: 1 };`,
        `exports.extra = function () {};`,
      ].join('\n'),
    );
    const names = result.exports.map((e) => e.name);
    expect(names).toContain('a');
    expect(names).toContain('renamed');
    expect(names).toContain('plain');
    expect(names).toContain('extra');
    const destructured = result.imports.find((i) => i.specifier === './mod');
    expect(destructured?.symbols).toEqual(['a', 'b']);
    const wholeImport = result.imports.find((i) => i.specifier === './whole');
    expect(wholeImport?.symbols).toEqual(['default']);
  });

  it('counts complexity, functions and comments', async () => {
    const parser = await createParser('typescript');
    const result = parseJsLike(
      parser,
      [
        `// leading comment`,
        `export function f(a: number) {`,
        `  if (a > 0 && a < 10) return 1;`,
        `  for (const x of [1, 2]) { if (x) return x; }`,
        `  return a ? 2 : 3;`,
        `}`,
      ].join('\n'),
    );
    expect(result.functionCount).toBe(1);
    expect(result.complexity).toBeGreaterThanOrEqual(5);
    expect(result.commentLines).toBe(1);
    expect(result.parseErrors).toBe(0);
  });

  it('handles TSX syntax', async () => {
    const parser = await createParser('tsx');
    const result = parseJsLike(parser, `import React from 'react';\nexport const C = () => <div className="x">{1}</div>;\n`);
    expect(result.imports[0].specifier).toBe('react');
    expect(result.exports.map((e) => e.name)).toContain('C');
    expect(result.parseErrors).toBe(0);
  });
});

describe('parsePython', () => {
  it('parses absolute, relative and aliased imports', async () => {
    const parser = await createParser('python');
    const result = parsePython(
      parser,
      [
        `import os, sys`,
        `import numpy as np`,
        `from app.models import User, Item as I`,
        `from . import sibling`,
        `from ..pkg.mod import thing`,
        `from x import *`,
      ].join('\n'),
    );
    const specifiers = result.imports.map((i) => i.specifier);
    expect(specifiers).toContain('os');
    expect(specifiers).toContain('sys');
    expect(specifiers).toContain('numpy');
    expect(specifiers).toContain('app.models');
    expect(specifiers).toContain('.');
    expect(specifiers).toContain('..pkg.mod');
    const fromApp = result.imports.find((i) => i.specifier === 'app.models');
    expect(fromApp?.symbols).toEqual(['User', 'Item']);
    const wildcard = result.imports.find((i) => i.specifier === 'x');
    expect(wildcard?.symbols).toEqual(['*']);
  });

  it('reports public definitions and __all__', async () => {
    const parser = await createParser('python');
    const result = parsePython(
      parser,
      [
        `__all__ = ["alpha", "beta"]`,
        `PUBLIC = 1`,
        `_private = 2`,
        `def alpha():`,
        `    pass`,
        `class Beta:`,
        `    pass`,
        `def _hidden():`,
        `    pass`,
      ].join('\n'),
    );
    const names = result.exports.map((e) => e.name);
    expect(names).toContain('alpha');
    expect(names).toContain('beta');
    expect(names).toContain('Beta');
    expect(names).toContain('PUBLIC');
    expect(names).not.toContain('_hidden');
  });

  it('counts decision points', async () => {
    const parser = await createParser('python');
    const result = parsePython(
      parser,
      [`def f(x):`, `    if x and x > 1:`, `        return 1`, `    for i in range(3):`, `        while i:`, `            i -= 1`, `    return 0`].join('\n'),
    );
    expect(result.complexity).toBeGreaterThanOrEqual(4);
    expect(result.functionCount).toBe(1);
  });
});

describe('parseGo', () => {
  it('parses grouped and single imports plus exported identifiers', async () => {
    const parser = await createParser('go');
    const result = parseGo(
      parser,
      [
        `package demo`,
        `import (`,
        `  "fmt"`,
        `  alias "example.com/pkg/util"`,
        `)`,
        `import "strings"`,
        `func Exported() {}`,
        `func unexported() {}`,
        `type Widget struct{}`,
      ].join('\n'),
    );
    const specifiers = result.imports.map((i) => i.specifier);
    expect(specifiers).toContain('fmt');
    expect(specifiers).toContain('example.com/pkg/util');
    expect(specifiers).toContain('strings');
    const names = result.exports.map((e) => e.name);
    expect(names).toContain('Exported');
    expect(names).toContain('Widget');
    expect(names).not.toContain('unexported');
  });

  it('counts branching constructs', async () => {
    const parser = await createParser('go');
    const result = parseGo(
      parser,
      [`package demo`, `func Run(n int) int {`, `  total := 0`, `  for i := 0; i < n; i++ {`, `    if i%2 == 0 {`, `      total += i`, `    }`, `  }`, `  return total`, `}`].join('\n'),
    );
    expect(result.complexity).toBeGreaterThanOrEqual(2);
    expect(result.functionCount).toBe(1);
  });
});
