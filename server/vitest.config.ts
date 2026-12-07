import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      // node:sqlite is a Node 22+ builtin that Vite mangles; route it via a shim.
      { find: /^node:sqlite$/, replacement: path.resolve(__dirname, 'test/sqlite-shim.ts') },
      { find: /^sqlite$/, replacement: path.resolve(__dirname, 'test/sqlite-shim.ts') },
    ],
  },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
