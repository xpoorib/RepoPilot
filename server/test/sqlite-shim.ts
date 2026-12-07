import { createRequire } from 'node:module';

// Vite strips the "node:" prefix from builtin specifiers, so we load node:sqlite
// through require() at runtime instead of letting the bundler resolve it.
const require = createRequire(import.meta.url);
const sqlite = require('node:sqlite') as typeof import('node:sqlite');

export const DatabaseSync = sqlite.DatabaseSync;
export default sqlite;
