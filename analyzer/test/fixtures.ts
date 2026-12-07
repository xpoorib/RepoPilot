import type { RawFile } from '../src/types.js';

export function file(path: string, content: string): RawFile {
  return { path, content, size: Buffer.byteLength(content, 'utf8') };
}

export const tsCycleRepo: RawFile[] = [
  file(
    'package.json',
    JSON.stringify({ name: 'cycle-demo', dependencies: { react: '^18.0.0' }, scripts: { dev: 'vite src/main.ts' } }, null, 2),
  ),
  file('src/main.ts', `import { a } from './a';\nimport { b } from './b';\nconsole.log(a(), b());\n`),
  file('src/a.ts', `import { b } from './b';\nexport const a = () => b() + 1;\n`),
  file('src/b.ts', `import { a } from './a';\nexport const b = () => a() + 1;\n`),
  file('src/c.ts', `export function c() {\n  return 42;\n}\n`),
];

export const aliasedRepo: RawFile[] = [
  file('package.json', JSON.stringify({ name: 'alias-demo' })),
  file('tsconfig.json', JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } })),
  file('src/index.ts', `import { util } from '@/lib/util';\nexport const run = () => util();\n`),
  file('src/lib/util.ts', `export function util() {\n  return 'ok';\n}\n`),
];
