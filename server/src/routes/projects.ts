import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Store, ProjectSettings } from '../db.js';
import { DEFAULT_SETTINGS } from '../db.js';
import type { AnalysisRunner } from '../jobs.js';
import { readZipEntries, ZipSecurityError } from '../security/zip.js';
import { assertAllowedDirectory, PathDeniedError, readFolder } from '../security/paths.js';
import { downloadRepoArchive, fetchRepoInfo, parseRepoInput } from '../github.js';
import type { TokenVault } from '../github.js';

export interface RouteContext {
  store: Store;
  runner: AnalysisRunner;
  vault: TokenVault;
  allowedRoots: string[];
  denyRoots: string[];
  serverStartedAt: number;
}

interface CreateProjectBody {
  name?: string;
  sourceType: 'zip' | 'github' | 'folder';
  settings?: Partial<ProjectSettings>;
  // zip
  zipBase64?: string;
  zipFilename?: string;
  // folder
  folderPath?: string;
  // github
  repo?: string;
  ref?: string;
}

const MAX_BASE64_LENGTH = 420 * 1024 * 1024; // ~300 MB decoded

export async function registerProjectRoutes(app: FastifyInstance, ctx: RouteContext) {
  const { store, runner } = ctx;

  const publicProject = (row: ReturnType<Store['getProject']>) => {
    if (!row) return null;
    const settings = JSON.parse(row.settings_json) as ProjectSettings;
    const meta = store.getSnapshotMeta(row.id);
    const lastAnalysis = row.last_analysis_id ? store.getAnalysis(row.last_analysis_id) : null;
    return {
      id: row.id,
      name: row.name,
      sourceType: row.source_type,
      sourceRef: row.source_ref,
      gitUrl: row.git_url,
      defaultBranch: row.default_branch,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      settings,
      lastAnalysisId: row.last_analysis_id,
      fileCount: row.file_count,
      primaryLanguage: row.primary_language,
      snapshot: meta ? { files: meta.files, bytes: meta.bytes, createdAt: meta.createdAt } : null,
      lastAnalysis: lastAnalysis
        ? { id: lastAnalysis.id, status: lastAnalysis.status, qualityScore: lastAnalysis.quality_score, findings: lastAnalysis.findings_count, finishedAt: lastAnalysis.finished_at, createdAt: lastAnalysis.created_at }
        : null,
    };
  };

  app.get('/api/projects', async () => ({ projects: store.listProjects().map(publicProject) }));

  app.get<{ Params: { id: string } }>('/api/projects/:id', async (request, reply) => {
    const project = publicProject(store.getProject(request.params.id));
    if (!project) {
      reply.code(404);
      return { error: 'not_found', message: 'Project not found' };
    }
    return { project };
  });

  app.post<{ Body: CreateProjectBody }>('/api/projects', async (request, reply) => {
    const body = request.body;
    if (!body || !['zip', 'github', 'folder'].includes(body.sourceType)) {
      reply.code(400);
      return { error: 'invalid_source', message: 'sourceType must be one of zip, github, folder' };
    }

    let files: Record<string, string> = {};
    let sourceRef = '';
    let name = body.name?.trim() || '';
    let gitUrl: string | null = null;
    let defaultBranch: string | null = null;
    const warnings: string[] = [];

    try {
      if (body.sourceType === 'zip') {
        if (!body.zipBase64) {
          reply.code(400);
          return { error: 'missing_archive', message: 'zipBase64 is required for ZIP imports' };
        }
        if (body.zipBase64.length > MAX_BASE64_LENGTH) {
          reply.code(413);
          return { error: 'archive_too_large', message: 'Archive exceeds the 300 MB import limit' };
        }
        const buffer = Buffer.from(body.zipBase64, 'base64');
        if (buffer.length === 0) {
          reply.code(400);
          return { error: 'empty_archive', message: 'The uploaded archive is empty' };
        }
        const result = await readZipEntries(buffer);
        files = result.files;
        warnings.push(...result.warnings);
        const cleanName = (body.zipFilename ?? 'archive.zip').replace(/\.zip$/i, '').replace(/[^\w.-]+/g, '-');
        sourceRef = body.zipFilename ?? 'archive.zip';
        name = name || cleanName || 'Imported archive';
      } else if (body.sourceType === 'folder') {
        if (!body.folderPath) {
          reply.code(400);
          return { error: 'missing_path', message: 'folderPath is required for folder imports' };
        }
        if (process.env.REPOPILOT_ALLOW_FOLDER_IMPORT === 'false') {
          reply.code(403);
          return { error: 'folder_import_disabled', message: 'Folder import is disabled on this deployment' };
        }
        const real = assertAllowedDirectory(body.folderPath, ctx.allowedRoots, ctx.denyRoots);
        const result = readFolder(real);
        files = result.files;
        warnings.push(...result.warnings);
        sourceRef = real;
        name = name || path.basename(real);
      } else {
        const parsed = parseRepoInput(body.repo ?? '');
        if (!parsed) {
          reply.code(400);
          return { error: 'invalid_repo', message: 'Provide a GitHub repository as owner/repo or a full URL' };
        }
        const session = ctx.vault.get(request.githubSession);
        const info = await fetchRepoInfo(parsed, session?.accessToken);
        const ref = body.ref?.trim() || info.defaultBranch;
        const archive = await downloadRepoArchive(parsed, ref, session?.accessToken);
        const result = await readZipEntries(archive.buffer);
        files = result.files;
        warnings.push(...result.warnings);
        sourceRef = `${parsed.owner}/${parsed.repo}@${ref}`;
        gitUrl = parsed.url;
        defaultBranch = info.defaultBranch;
        name = name || parsed.repo;
      }
    } catch (err) {
      if (err instanceof ZipSecurityError) {
        reply.code(422);
        return { error: 'unsafe_archive', message: err.message };
      }
      if (err instanceof PathDeniedError) {
        reply.code(403);
        return { error: 'path_denied', message: err.message };
      }
      reply.code(422);
      return { error: 'import_failed', message: (err as Error).message };
    }

    const fileCount = Object.keys(files).length;
    if (fileCount === 0) {
      reply.code(422);
      return { error: 'no_files', message: 'No readable files were found in the import. Check the archive contents and exclusions.' };
    }

    const id = randomUUID();
    const settings: ProjectSettings = { ...DEFAULT_SETTINGS, ...(body.settings ?? {}) };
    const project = store.createProject({
      id,
      name,
      sourceType: body.sourceType,
      sourceRef,
      gitUrl,
      defaultBranch,
      settings,
    });
    store.saveSnapshot(id, files);

    const analysisId = randomUUID();
    store.createAnalysis({ id: analysisId, projectId: id, status: 'queued', profile: settings.profile, incremental: false });
    runner.enqueue({ analysisId, projectId: id, profileId: settings.profile, incremental: false });

    reply.code(201);
    return {
      project: publicProject(store.getProject(id)),
      analysis: { id: analysisId, status: 'queued' },
      import: { files: fileCount, warnings: warnings.slice(0, 50) },
    };
  });

  app.patch<{ Params: { id: string }; Body: { name?: string; settings?: Partial<ProjectSettings> } }>('/api/projects/:id', async (request, reply) => {
    const existing = store.getProject(request.params.id);
    if (!existing) {
      reply.code(404);
      return { error: 'not_found', message: 'Project not found' };
    }
    if (request.body?.settings?.ignore) {
      const invalid = request.body.settings.ignore.filter((rule) => rule.includes('\u0000') || rule.length > 200);
      if (invalid.length) {
        reply.code(400);
        return { error: 'invalid_ignore', message: 'Exclusion rules must be shorter than 200 characters and contain no NUL bytes' };
      }
    }
    if (request.body?.settings?.maxFileSizeBytes !== undefined) {
      const size = request.body.settings.maxFileSizeBytes;
      if (!Number.isFinite(size) || size < 1024 || size > 20 * 1024 * 1024) {
        reply.code(400);
        return { error: 'invalid_size', message: 'maxFileSizeBytes must be between 1 KB and 20 MB' };
      }
    }
    const updated = store.updateProject(request.params.id, {
      name: request.body?.name?.trim() || undefined,
      settings: request.body?.settings,
    });
    return { project: publicProject(updated) };
  });

  app.delete<{ Params: { id: string } }>('/api/projects/:id', async (request, reply) => {
    const deleted = store.deleteProject(request.params.id);
    if (!deleted) {
      reply.code(404);
      return { error: 'not_found', message: 'Project not found' };
    }
    reply.code(204);
    return null;
  });

  // ------------------------------------------------------------- re-analysis
  app.post<{ Params: { id: string }; Body: { incremental?: boolean; profile?: string } }>('/api/projects/:id/analyze', async (request, reply) => {
    const project = store.getProject(request.params.id);
    if (!project) {
      reply.code(404);
      return { error: 'not_found', message: 'Project not found' };
    }
    const settings = JSON.parse(project.settings_json) as ProjectSettings;
    const profileId = request.body?.profile ?? settings.profile ?? 'default';
    if (!store.listProfiles().some((p) => p.id === profileId)) {
      reply.code(400);
      return { error: 'unknown_profile', message: `Unknown analysis profile: ${profileId}` };
    }
    const active = store.listAnalyses(project.id, 10).find((a) => a.status === 'queued' || a.status === 'running');
    if (active) {
      reply.code(409);
      return { error: 'analysis_in_progress', message: 'An analysis is already running for this project', analysisId: active.id };
    }
    const analysisId = randomUUID();
    const incremental = Boolean(request.body?.incremental);
    store.createAnalysis({ id: analysisId, projectId: project.id, status: 'queued', profile: profileId, incremental });
    runner.enqueue({ analysisId, projectId: project.id, profileId, incremental });
    reply.code(202);
    return { analysis: { id: analysisId, status: 'queued', incremental, profile: profileId } };
  });

  // -------------------------------------------------------------- file access
  app.get<{ Params: { id: string }; Querystring: { path: string } }>('/api/projects/:id/file', async (request, reply) => {
    const { id } = request.params;
    const filePath = request.query.path;
    if (!filePath) {
      reply.code(400);
      return { error: 'missing_path', message: 'path query parameter is required' };
    }
    if (!store.getProject(id)) {
      reply.code(404);
      return { error: 'not_found', message: 'Project not found' };
    }
    const content = store.getSnapshotFile(id, filePath);
    if (content === null) {
      reply.code(404);
      return { error: 'file_not_found', message: 'File is not part of the stored snapshot (it may be excluded).' };
    }
    // Snapshot content is served as data only; the client renders it as plain text.
    reply.header('Content-Type', 'application/json; charset=utf-8');
    reply.header('X-Content-Type-Options', 'nosniff');
    return { path: filePath, content, size: Buffer.byteLength(content, 'utf8') };
  });

  app.get<{ Params: { id: string }; Querystring: { q?: string; limit?: string } }>('/api/projects/:id/search', async (request, reply) => {
    const { id } = request.params;
    if (!store.getProject(id)) {
      reply.code(404);
      return { error: 'not_found', message: 'Project not found' };
    }
    const query = (request.query.q ?? '').trim();
    const limit = Math.min(Number(request.query.limit ?? 100) || 100, 500);
    if (query.length < 2) {
      reply.code(400);
      return { error: 'query_too_short', message: 'Search requires at least two characters' };
    }
    const files = store.getSnapshotFiles(id) ?? {};
    const lower = query.toLowerCase();
    const results: Array<{ path: string; line: number; preview: string; matchStart: number; matchLength: number }> = [];
    let truncated = false;
    for (const [filePath, content] of Object.entries(files)) {
      if (results.length >= limit) {
        truncated = true;
        break;
      }
      if (!content.toLowerCase().includes(lower)) continue;
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const idx = lines[i].toLowerCase().indexOf(lower);
        if (idx === -1) continue;
        results.push({ path: filePath, line: i + 1, preview: lines[i].slice(0, 240), matchStart: idx, matchLength: query.length });
        if (results.length >= limit) break;
      }
    }
    return { query, results, truncated, filesSearched: Object.keys(files).length };
  });
}

export function resolveImportRoots(env: NodeJS.ProcessEnv = process.env): string[] {
  const roots = (env.REPOPILOT_IMPORT_ROOTS ?? '')
    .split(path.delimiter)
    .map((r) => r.trim())
    .filter(Boolean);
  if (roots.length > 0) return roots;
  // Default to the operator's home directory so local folder imports work out of the box.
  const home = env.HOME ?? env.USERPROFILE;
  const fallback = [home, '/workspace', '/tmp', process.cwd()].filter(Boolean) as string[];
  return fallback;
}

export function existsAsDirectory(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}
