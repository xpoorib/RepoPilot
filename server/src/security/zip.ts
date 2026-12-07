import yauzl from 'yauzl';
import path from 'node:path';

/**
 * ZIP import hardening.
 *
 * Every entry is validated before a single byte of content is read:
 *  - absolute paths, drive letters and NUL bytes are rejected
 *  - any `..` segment after normalisation is rejected (zip-slip)
 *  - symlinks are skipped
 *  - entry count, single-entry size and total uncompressed size are capped
 *    (zip-bomb protection)
 *  - a single shared root directory is stripped so repos zipped from GitHub
 *    behave exactly like local folders
 */

export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  maxCompressionRatio: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 40_000,
  maxEntryBytes: 8 * 1024 * 1024,
  maxTotalBytes: 400 * 1024 * 1024,
  maxCompressionRatio: 200,
};

export class ZipSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipSecurityError';
  }
}

/** Return a safe repo-relative path, or null when the entry must be skipped. */
export function sanitizeZipPath(rawName: string): string | null {
  if (!rawName || rawName.includes('\u0000')) return null;
  const unified = rawName.replace(/\\/g, '/');
  if (unified.startsWith('/')) return null;
  if (/^[a-zA-Z]:/.test(unified)) return null;
  const normalized = path.posix.normalize(unified);
  if (normalized === '.' || normalized === '') return null;
  if (normalized.startsWith('../') || normalized === '..' || normalized.includes('/../')) return null;
  const segments = normalized.split('/');
  if (segments.some((s) => s === '..' || s === '')) return null;
  return normalized.replace(/\/$/, '');
}

/** Strip a redundant single top-level folder shared by every entry. */
export function stripCommonRoot(paths: string[]): (p: string) => string {
  if (paths.length === 0) return (p) => p;
  const firstSegments = new Set(paths.map((p) => p.split('/')[0]));
  if (firstSegments.size !== 1) return (p) => p;
  const root = [...firstSegments][0];
  if (!root) return (p) => p;
  // Only strip when every path actually lives under that folder.
  if (!paths.every((p) => p.startsWith(root + '/'))) return (p) => p;
  return (p) => p.slice(root.length + 1);
}

export interface ZipExtractResult {
  files: Record<string, string>;
  skipped: number;
  warnings: string[];
  totalBytes: number;
}

export function readZipEntries(buffer: Buffer, limits: Partial<ZipLimits> = {}): Promise<ZipExtractResult> {
  const config: ZipLimits = { ...DEFAULT_ZIP_LIMITS, ...limits };
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, decodeStrings: true, validateEntrySizes: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(new ZipSecurityError(`Unable to read ZIP archive: ${err?.message ?? 'unknown error'}`));
        return;
      }
      const candidates: Array<{ entry: yauzl.Entry; path: string }> = [];
      let skipped = 0;
      let totalDeclared = 0;
      const warnings: string[] = [];

      zipfile.on('error', (zipErr) => reject(new ZipSecurityError(`Corrupt ZIP archive: ${zipErr.message}`)));
      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (candidates.length + skipped >= config.maxEntries) {
          reject(new ZipSecurityError(`Archive contains more than ${config.maxEntries} entries.`));
          return;
        }
        // Directory records are not files.
        if (entry.fileName.endsWith('/')) {
          zipfile.readEntry();
          return;
        }
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (mode === 0o120000) {
          skipped += 1;
          warnings.push(`Skipped symlink ${entry.fileName}`);
          zipfile.readEntry();
          return;
        }
        const safe = sanitizeZipPath(entry.fileName);
        if (!safe) {
          skipped += 1;
          warnings.push(`Skipped unsafe path ${JSON.stringify(entry.fileName)}`);
          zipfile.readEntry();
          return;
        }
        if (entry.uncompressedSize > config.maxEntryBytes) {
          skipped += 1;
          warnings.push(`Skipped ${safe}: ${(entry.uncompressedSize / 1024 / 1024).toFixed(1)} MB exceeds the per-file limit`);
          zipfile.readEntry();
          return;
        }
        if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > config.maxCompressionRatio) {
          skipped += 1;
          warnings.push(`Skipped ${safe}: suspicious compression ratio`);
          zipfile.readEntry();
          return;
        }
        totalDeclared += entry.uncompressedSize;
        if (totalDeclared > config.maxTotalBytes) {
          reject(new ZipSecurityError(`Archive expands beyond ${(config.maxTotalBytes / 1024 / 1024).toFixed(0)} MB.`));
          return;
        }
        candidates.push({ entry, path: safe });
        zipfile.readEntry();
      });

      zipfile.on('end', () => {
        if (candidates.length === 0) {
          resolve({ files: {}, skipped, warnings, totalBytes: 0 });
          return;
        }
        const rewrite = stripCommonRoot(candidates.map((c) => c.path));
        const files: Record<string, string> = {};
        let totalBytes = 0;
        let index = 0;

        const readNext = () => {
          if (index >= candidates.length) {
            resolve({ files, skipped, warnings, totalBytes });
            return;
          }
          const candidate = candidates[index];
          index += 1;
          zipfile.openReadStream(candidate.entry, (openErr, stream) => {
            if (openErr || !stream) {
              reject(new ZipSecurityError(`Unable to read ${candidate.path}: ${openErr?.message ?? 'stream error'}`));
              return;
            }
            const chunks: Buffer[] = [];
            let received = 0;
            stream.on('data', (chunk: Buffer) => {
              received += chunk.length;
              if (received > config.maxEntryBytes) {
                stream.destroy();
                reject(new ZipSecurityError(`Entry ${candidate.path} exceeds the per-file limit while decompressing.`));
                return;
              }
              chunks.push(chunk);
            });
            stream.on('end', () => {
              const content = Buffer.concat(chunks);
              totalBytes += content.length;
              // Binary content is dropped later by the analyzer; keep decode lossless for text.
              const target = rewrite(candidate.path);
              if (target && !target.startsWith('..')) files[target] = content.toString('utf8');
              readNext();
            });
            stream.on('error', (streamErr) => reject(new ZipSecurityError(`Error reading ${candidate.path}: ${streamErr.message}`)));
          });
        };
        readNext();
      });

      zipfile.readEntry();
    });
  });
}
