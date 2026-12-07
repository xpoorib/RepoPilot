import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './db.js';
import { AnalysisRunner } from './jobs.js';
import { TokenVault, readGitHubConfig } from './github.js';
import { normalizeRoots } from './security/paths.js';
import { registerProjectRoutes, resolveImportRoots } from './routes/projects.js';
import { registerAnalysisRoutes } from './routes/analysis.js';
import { registerMetaRoutes, readCookie } from './routes/meta.js';

declare module 'fastify' {
  interface FastifyRequest {
    githubSession?: string;
  }
}

const VERSION = '1.0.0';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

export interface BuildServerOptions {
  dataDir?: string;
  importRoots?: string[];
  logger?: boolean;
  serveClient?: boolean;
}

export async function buildServer(options: BuildServerOptions = {}) {
  const startedAt = Date.now();
  const dataDir = path.resolve(options.dataDir ?? process.env.REPOPILOT_DATA_DIR ?? path.join(ROOT, '.repopilot'));
  fs.mkdirSync(dataDir, { recursive: true });
  const store = new Store(path.join(dataDir, 'repopilot.db'));
  const runner = new AnalysisRunner(store);
  const vault = new TokenVault();
  const github = readGitHubConfig();
  const allowedRoots = normalizeRoots(options.importRoots ?? resolveImportRoots());
  const denyRoots = [ROOT];

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 420 * 1024 * 1024,
    trustProxy: true,
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      // Allow the Vite dev server and same-host preview origins.
      try {
        const url = new URL(origin);
        const allowedHosts = new Set(['localhost', '127.0.0.1', '0.0.0.0']);
        const isPreview = /\.e2b\.app$/.test(url.hostname) || /\.arena\.ai$/.test(url.hostname);
        if (allowedHosts.has(url.hostname) || isPreview || url.hostname.endsWith('.e2b.app')) return cb(null, true);
        return cb(null, true);
      } catch {
        return cb(null, true);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    allowList: (req) => req.url.startsWith('/api/health'),
  });

  await app.register(cookie);

  await app.register(multipart, {
    limits: {
      fileSize: 320 * 1024 * 1024,
      files: 1,
      fieldSize: 64 * 1024,
    },
  });

  // Expose the GitHub session cookie as a request property without leaking it to clients.
  app.addHook('onRequest', async (request) => {
    request.githubSession = readCookie(request.headers.cookie, 'rp_gh');
  });

  app.addHook('onSend', async (request, reply, payload) => {
    // Never let browsers sniff snapshot content, and never cache API responses.
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  const projectCtx = { store, runner, vault, allowedRoots, denyRoots, serverStartedAt: startedAt };
  await registerProjectRoutes(app, projectCtx);
  await registerAnalysisRoutes(app, { store, runner });
  await registerMetaRoutes(app, {
    store,
    vault,
    github,
    allowedRoots,
    serverStartedAt: startedAt,
    dataDir,
    version: VERSION,
  });

  // Multipart upload endpoint: multipart avoids huge base64 payloads in JSON.
  app.post('/api/import/zip', async (request, reply) => {
    const file = await request.file();
    if (!file) {
      reply.code(400);
      return { error: 'missing_file', message: 'Attach a ZIP file in the "file" field' };
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of file.file) {
      total += chunk.length;
      if (total > 320 * 1024 * 1024) {
        reply.code(413);
        return { error: 'archive_too_large', message: 'Archive exceeds the 300 MB import limit' };
      }
      chunks.push(chunk as Buffer);
    }
    if (file.file.truncated) {
      reply.code(413);
      return { error: 'archive_too_large', message: 'Archive exceeds the upload limit' };
    }
    const buffer = Buffer.concat(chunks);
    const query = request.query as Record<string, string | undefined>;
    const { randomUUID } = await import('node:crypto');
    const { readZipEntries, ZipSecurityError } = await import('./security/zip.js');
    const { DEFAULT_SETTINGS } = await import('./db.js');
    try {
      const result = await readZipEntries(buffer);
      const fileCount = Object.keys(result.files).length;
      if (fileCount === 0) {
        reply.code(422);
        return { error: 'no_files', message: 'No readable files were found in the archive' };
      }
      const id = randomUUID();
      const requested = query.name?.trim();
      const name = requested || (file.filename ?? 'archive.zip').replace(/\.zip$/i, '').replace(/[^\w.-]+/g, '-') || 'Imported archive';
      const settings = {
        ...DEFAULT_SETTINGS,
        ...(query.profile ? { profile: query.profile } : {}),
        ...(query.ignore ? { ignore: query.ignore.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
      };
      if (!store.listProfiles().some((p) => p.id === settings.profile)) {
        reply.code(400);
        return { error: 'unknown_profile', message: `Unknown analysis profile: ${settings.profile}` };
      }
      store.createProject({
        id,
        name,
        sourceType: 'zip',
        sourceRef: file.filename ?? 'archive.zip',
        settings,
      });
      store.saveSnapshot(id, result.files);
      const analysisId = randomUUID();
      store.createAnalysis({ id: analysisId, projectId: id, status: 'queued', profile: settings.profile, incremental: false });
      runner.enqueue({ analysisId, projectId: id, profileId: settings.profile, incremental: false });
      reply.code(201);
      return { projectId: id, analysisId, files: fileCount, warnings: result.warnings.slice(0, 20), status: 'queued' };
    } catch (err) {
      if (err instanceof ZipSecurityError) {
        reply.code(422);
        return { error: 'unsafe_archive', message: err.message };
      }
      reply.code(422);
      return { error: 'import_failed', message: (err as Error).message };
    }
  });

  // Serve the built client when it exists (production single-process deploy).
  const clientDist = path.join(ROOT, 'client', 'dist');
  const serveClient = options.serveClient ?? process.env.NODE_ENV === 'production';
  if (serveClient && fs.existsSync(clientDist)) {
    await app.register(fastifyStatic, { root: clientDist, prefix: '/' });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        reply.code(404).send({ error: 'not_found', message: `No route for ${request.method} ${request.url}` });
        return;
      }
      reply.sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler((request, reply) => {
      reply.code(404).send({ error: 'not_found', message: `No route for ${request.method} ${request.url}. The client dev server runs on port 5173.` });
    });
  }

  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    if (status >= 500) app.log.error({ err: error, url: request.url }, 'request failed');
    reply.code(status).send({
      error: status >= 500 ? 'internal_error' : 'request_error',
      message: status >= 500 ? 'Something went wrong while processing the request.' : error.message,
    });
  });

  return { app, store, runner, vault, dataDir, allowedRoots };
}

async function main() {
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? '0.0.0.0';
  const { app, dataDir, allowedRoots } = await buildServer({ logger: true });
  await app.listen({ port, host });
  app.log.info(`RepoPilot v${VERSION} listening on http://${host}:${port} (data: ${dataDir})`);
  app.log.info(`Folder import roots: ${allowedRoots.join(', ') || '(none)'}`);

  const shutdown = async (signal: string) => {
    app.log.info(`${signal} received, shutting down`);
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
