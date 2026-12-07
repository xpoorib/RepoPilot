/**
 * Path filtering and file classification.
 *
 * The ignore matcher implements a pragmatic subset of .gitignore syntax:
 * comments, `!` negation, `*`, `**`, `?`, character classes, leading `/`
 * anchoring and trailing `/` directory-only patterns.
 */

export const DEFAULT_IGNORES = [
  'node_modules/',
  '**/node_modules/',
  '.git/',
  '.hg/',
  '.svn/',
  'dist/',
  'build/',
  'out/',
  'coverage/',
  '.next/',
  '.nuxt/',
  '.svelte-kit/',
  '.turbo/',
  '.cache/',
  '.parcel-cache/',
  '.vite/',
  '.output/',
  'target/',
  'bin/',
  'obj/',
  'vendor/',
  '__pycache__/',
  '*.pyc',
  '.venv/',
  'venv/',
  'env/',
  '.mypy_cache/',
  '.pytest_cache/',
  '.ruff_cache/',
  '.tox/',
  '.nox/',
  '.idea/',
  '.vscode/',
  '.DS_Store',
  'Thumbs.db',
  '*.min.js',
  '*.min.css',
  '*.map',
  '*.lock',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'Cargo.lock',
  'poetry.lock',
  'Gemfile.lock',
  'composer.lock',
  'go.sum',
  '*.wasm',
  '*.so',
  '*.dll',
  '*.dylib',
  '*.exe',
  '*.bin',
  '*.zip',
  '*.tar',
  '*.gz',
  '*.7z',
  '*.pdf',
  '*.png',
  '*.jpg',
  '*.jpeg',
  '*.gif',
  '*.webp',
  '*.ico',
  '*.bmp',
  '*.tiff',
  '*.mp3',
  '*.mp4',
  '*.mov',
  '*.wav',
  '*.woff',
  '*.woff2',
  '*.ttf',
  '*.eot',
  '*.otf',
  '*.db',
  '*.sqlite',
  '*.sqlite3',
  '*.h5',
  '*.onnx',
  '*.pt',
  '*.pkl',
  // Secrets and environment files are excluded by default (security requirement).
  '.env',
  '.env.*',
  '*.env',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.jks',
  '*.keystore',
  'id_rsa',
  'id_dsa',
  'id_ed25519',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  'credentials.json',
  'secrets.json',
  '*.secret',
  '*.secrets',
];

interface CompiledRule {
  regex: RegExp;
  negated: boolean;
  dirOnly: boolean;
  source: string;
}

const regexCache = new Map<string, RegExp>();

/** Convert a gitignore-style glob to a RegExp matching a repo-relative path. */
export function globToRegExp(glob: string, dirOnly: boolean): RegExp {
  const cacheKey = `${glob}|${dirOnly}`;
  const cached = regexCache.get(cacheKey);
  if (cached) return cached;

  let pattern = glob.trim();
  const anchored = pattern.startsWith('/');
  if (anchored) pattern = pattern.slice(1);
  pattern = pattern.replace(/\/+$/, '');

  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        const isSlashAfter = pattern[i + 2] === '/';
        if (isSlashAfter) {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '[') {
      const end = pattern.indexOf(']', i + 1);
      if (end === -1) {
        out += '\\[';
      } else {
        let cls = pattern.slice(i + 1, end).replace(/^!/, '^');
        cls = cls.replace(/\\/g, '\\\\');
        out += `[${cls}]`;
        i = end;
      }
    } else if (ch === '\\' && i + 1 < pattern.length) {
      out += pattern[i + 1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      i += 1;
    } else {
      out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }

  const dirPart = dirOnly ? '(?:/.*)?' : '(?:/.*)?';
  const prefix = anchored || pattern.includes('/') ? '^' : '^(?:.*/)?';
  const regex = new RegExp(`${prefix}${out}${dirPart}$`);
  regexCache.set(cacheKey, regex);
  return regex;
}

export class IgnoreMatcher {
  private rules: CompiledRule[] = [];

  constructor(patterns: string[] = DEFAULT_IGNORES) {
    this.addPatterns(patterns);
  }

  addPatterns(patterns: string[]) {
    for (const raw of patterns) {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const negated = trimmed.startsWith('!');
      let body = negated ? trimmed.slice(1) : trimmed;
      const dirOnly = body.endsWith('/');
      body = body.replace(/\/+$/, '');
      if (!body) continue;
      this.rules.push({ regex: globToRegExp(body, dirOnly), negated, dirOnly, source: trimmed });
    }
  }

  /** True when the path should be skipped. `isDir` affects directory-only rules. */
  ignored(path: string, isDir = false): boolean {
    const clean = path.replace(/^\.\//, '').replace(/^\/+/, '');
    if (!clean) return false;
    let ignored = false;
    for (const rule of this.rules) {
      if (rule.dirOnly && !isDir) {
        // A directory-only rule can still ignore files inside that directory,
        // which the `(?:/.*)?` suffix already handles.
      }
      if (rule.regex.test(clean)) ignored = !rule.negated;
    }
    return ignored;
  }

  rulesList(): string[] {
    return this.rules.map((r) => r.source);
  }
}

const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'mts', 'cts', 'js', 'mjs', 'cjs', 'jsx', 'py', 'pyi', 'go', 'rs', 'java', 'kt', 'kts', 'c', 'h',
  'cpp', 'cc', 'cxx', 'hpp', 'hh', 'cs', 'rb', 'php', 'swift', 'dart', 'scala', 'ex', 'exs', 'lua', 'sh', 'bash',
  'zsh', 'vue', 'svelte', 'sql', 'graphql', 'gql', 'proto',
]);
const CONFIG_EXTENSIONS = new Set(['json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'xml', 'plist', 'properties']);
const DOC_EXTENSIONS = new Set(['md', 'mdx', 'markdown', 'txt', 'rst', 'adoc']);
const STYLE_EXTENSIONS = new Set(['css', 'scss', 'sass', 'less', 'styl']);

export function fileKind(filePath: string): 'code' | 'config' | 'docs' | 'test' | 'style' | 'asset' | 'other' {
  const base = filePath.split('/').pop() ?? filePath;
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';
  if (/(^|\/)(__tests__|tests?|spec|e2e|cypress)(\/|$)/i.test(filePath) || /\.(test|spec|e2e)\.[a-z]+$/i.test(base) || /^test_.*\.py$/i.test(base) || /_test\.(py|go)$/i.test(base)) {
    return 'test';
  }
  if (CODE_EXTENSIONS.has(ext)) return 'code';
  if (STYLE_EXTENSIONS.has(ext)) return 'style';
  if (CONFIG_EXTENSIONS.has(ext) || /^(Dockerfile|Makefile|CMakeLists\.txt|Procfile|Rakefile|Gemfile)$/i.test(base)) return 'config';
  if (DOC_EXTENSIONS.has(ext)) return 'docs';
  if (/\.(png|jpe?g|gif|webp|svg|ico|bmp|woff2?|ttf|eot|mp3|mp4|pdf)$/i.test(base)) return 'asset';
  return 'other';
}

/** Detect files we should never read into memory for analysis. */
export function isBinaryPath(filePath: string): boolean {
  return /\.(png|jpe?g|gif|webp|ico|bmp|tiff|mp3|mp4|mov|wav|woff2?|ttf|eot|otf|pdf|zip|tar|gz|7z|db|sqlite3?|wasm|so|dll|dylib|exe|bin|onnx|pt|pkl|h5)$/i.test(filePath);
}

export function looksBinary(buffer: Buffer): boolean {
  const len = Math.min(buffer.length, 8000);
  for (let i = 0; i < len; i += 1) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export function countLines(content: string): { lines: number; nonBlank: number; comment: number } {
  if (!content) return { lines: 0, nonBlank: 0, comment: 0 };
  const lines = content.split('\n');
  let nonBlank = 0;
  let comment = 0;
  let inBlock = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    nonBlank += 1;
    if (inBlock) {
      comment += 1;
      if (line.includes('*/')) inBlock = false;
      continue;
    }
    if (line.startsWith('//') || line.startsWith('#') || line.startsWith('--') || line.startsWith(';') || line.startsWith('<!--')) {
      comment += 1;
    } else if (line.startsWith('/*') || line.startsWith('"""') || line.startsWith("'''")) {
      comment += 1;
      if (!(line.length > 3 && line.endsWith('*/'))) inBlock = true;
    }
  }
  return { lines: lines.length, nonBlank, comment };
}
