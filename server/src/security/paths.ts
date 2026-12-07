import fs from 'node:fs';
import path from 'node:path';

/**
 * Filesystem sandbox for local folder imports.
 *
 * Only directories beneath one of the configured roots may be imported, and the
 * repository's own source tree is blocked so a user cannot recursively analyse
 * the server that is running the analysis.
 */

export class PathDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathDeniedError';
  }
}

export function normalizeRoots(roots: string[]): string[] {
  return roots
    .map((root) => path.resolve(root))
    .filter((root) => {
      try {
        return fs.statSync(root).isDirectory();
      } catch {
        return false;
      }
    });
}

export function assertAllowedDirectory(target: string, allowedRoots: string[], denyRoots: string[] = []): string {
  const resolved = path.resolve(target);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new PathDeniedError(`Path does not exist: ${target}`);
  }
  if (!stat.isDirectory()) throw new PathDeniedError(`Not a directory: ${target}`);
  // Resolve symlinks so a link cannot point outside an allowed root.
  const real = fs.realpathSync(resolved);
  const within = allowedRoots.some((root) => {
    const realRoot = fs.realpathSync(root);
    return real === realRoot || real.startsWith(realRoot + path.sep);
  });
  if (!within) {
    throw new PathDeniedError(`Directory is outside the configured import roots: ${target}`);
  }
  for (const denied of denyRoots) {
    let realDenied = denied;
    try {
      realDenied = fs.realpathSync(denied);
    } catch {
      /* ignore missing deny root */
    }
    if (real === realDenied || real.startsWith(realDenied + path.sep)) {
      throw new PathDeniedError('Importing the RepoPilot source tree itself is not allowed.');
    }
  }
  return real;
}

export interface FolderReadResult {
  files: Record<string, string>;
  skipped: number;
  warnings: string[];
  totalBytes: number;
}

const ALWAYS_SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.next', '.nuxt', 'dist', 'build', 'coverage', 'target', '__pycache__', '.venv', 'venv', '.cache']);

export function readFolder(root: string, options: { maxFiles?: number; maxTotalBytes?: number; maxFileBytes?: number } = {}): FolderReadResult {
  const maxFiles = options.maxFiles ?? 20_000;
  const maxTotalBytes = options.maxTotalBytes ?? 200 * 1024 * 1024;
  const maxFileBytes = options.maxFileBytes ?? 2 * 1024 * 1024;
  const files: Record<string, string> = {};
  const warnings: string[] = [];
  let skipped = 0;
  let totalBytes = 0;

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      warnings.push(`Cannot read directory ${dir}: ${(err as Error).message}`);
      return;
    }
    for (const entry of entries) {
      if (Object.keys(files).length >= maxFiles) {
        warnings.push(`File limit of ${maxFiles} reached; remaining files were skipped.`);
        return;
      }
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        skipped += 1;
        continue;
      }
      if (entry.isDirectory()) {
        if (ALWAYS_SKIP_DIRS.has(entry.name)) {
          skipped += 1;
          continue;
        }
        walk(full);
        continue;
      }
      if (!entry.isFile()) {
        skipped += 1;
        continue;
      }
      let stat: fs.Stats;
      try {
        stat = fs.statSync(full);
      } catch {
        skipped += 1;
        continue;
      }
      if (stat.size > maxFileBytes) {
        skipped += 1;
        warnings.push(`Skipped ${path.relative(root, full)}: larger than ${(maxFileBytes / 1024 / 1024).toFixed(1)} MB`);
        continue;
      }
      if (totalBytes + stat.size > maxTotalBytes) {
        warnings.push('Total import size limit reached; remaining files were skipped.');
        return;
      }
      try {
        const buffer = fs.readFileSync(full);
        // Skip obvious binaries early to keep memory bounded.
        if (buffer.subarray(0, 4000).includes(0)) {
          skipped += 1;
          continue;
        }
        const relative = path.relative(root, full).split(path.sep).join('/');
        files[relative] = buffer.toString('utf8');
        totalBytes += buffer.length;
      } catch (err) {
        skipped += 1;
        warnings.push(`Cannot read ${path.relative(root, full)}: ${(err as Error).message}`);
      }
    }
  };

  walk(root);
  return { files, skipped, warnings, totalBytes };
}
