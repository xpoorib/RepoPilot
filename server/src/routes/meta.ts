import type { FastifyInstance } from 'fastify';
import os from 'node:os';
import path from 'node:path';
import type { Store, AnalysisProfile } from '../db.js';
import { RULES, LANGUAGES, DEFAULT_IGNORES, treeSitterAvailable } from '../analyzer-bridge.js';
import { authorizeUrl, consumeOAuthState, createOAuthState, exchangeCodeForToken, oauthEnabled, readGitHubConfig, type GitHubConfig, type TokenVault } from '../github.js';

export interface MetaContext {
  store: Store;
  vault: TokenVault;
  github: GitHubConfig;
  allowedRoots: string[];
  serverStartedAt: number;
  dataDir: string;
  version: string;
}

const COOKIE_NAME = 'rp_gh';

export async function registerMetaRoutes(app: FastifyInstance, ctx: MetaContext) {
  const { store, github, vault } = ctx;

  app.get('/api/health', async () => ({
    status: 'ok',
    uptimeSeconds: Math.round((Date.now() - ctx.serverStartedAt) / 1000),
    version: ctx.version,
    database: 'ok',
    treeSitter: await treeSitterAvailable(),
  }));

  app.get('/api/meta', async () => ({
    version: ctx.version,
    rules: RULES,
    languages: LANGUAGES.filter((l) => l.id !== 'unknown'),
    defaultIgnores: DEFAULT_IGNORES,
    profiles: store.listProfiles(),
    github: {
      oauthEnabled: oauthEnabled(github),
      clientIdConfigured: Boolean(github.clientId),
      scopes: github.scopes,
      session: (() => {
        return { connected: false, login: null };
      })(),
    },
    import: {
      folderImportEnabled: process.env.REPOPILOT_ALLOW_FOLDER_IMPORT !== 'false',
      allowedRoots: ctx.allowedRoots,
      maxZipBytes: 300 * 1024 * 1024,
      maxFileBytes: 1_500_000,
    },
    capabilities: {
      parsedLanguages: ['TypeScript / TSX', 'JavaScript / JSX', 'Python', 'Go'],
      resolvableImports: ['TypeScript / JavaScript (relative, aliases, workspaces)', 'Python (absolute + relative)', 'Go (module paths)'],
      analysis: 'Static only — imported code is never executed or installed.',
    },
  }));

  app.get('/api/fs/list', async (request, reply) => {
    if (process.env.REPOPILOT_ALLOW_FOLDER_IMPORT === 'false') {
      reply.code(403);
      return { error: 'folder_import_disabled', message: 'Folder import is disabled on this deployment' };
    }
    const requested = request.query && typeof request.query === 'object' && 'path' in request.query ? String((request.query as { path?: string }).path ?? '') : '';
    const target = requested ? path.resolve(requested) : os.homedir();
    const fs = await import('node:fs');
    // Resolve symlinks and confirm the directory is inside an allowed root.
    let real: string;
    try {
      real = fs.realpathSync(target);
    } catch {
      reply.code(404);
      return { error: 'not_found', message: 'Directory not found' };
    }
    const allowed = ctx.allowedRoots.some((root) => {
      try {
        const realRoot = fs.realpathSync(root);
        return real === realRoot || real.startsWith(realRoot + path.sep);
      } catch {
        return false;
      }
    });
    if (!allowed) {
      reply.code(403);
      return { error: 'path_denied', message: 'That directory is outside the configured import roots' };
    }
    let entries: Array<{ name: string; path: string; isDirectory: boolean; hasPackageJson: boolean }>;
    try {
      entries = fs
        .readdirSync(real, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
        .slice(0, 400)
        .map((entry) => {
          const full = path.join(real, entry.name);
          let hasPackageJson = false;
          try {
            hasPackageJson = fs.existsSync(path.join(full, 'package.json')) || fs.existsSync(path.join(full, 'pyproject.toml')) || fs.existsSync(path.join(full, 'go.mod'));
          } catch {
            /* ignore */
          }
          return { name: entry.name, path: full, isDirectory: true, hasPackageJson };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch (err) {
      reply.code(500);
      return { error: 'read_failed', message: (err as Error).message };
    }
    return {
      path: real,
      parent: path.dirname(real) === real ? null : path.dirname(real),
      roots: ctx.allowedRoots,
      entries,
    };
  });

  // --------------------------------------------------------------- profiles
  app.get('/api/profiles', async () => ({ profiles: store.listProfiles() }));

  app.post<{ Body: Partial<AnalysisProfile> & { id?: string } }>('/api/profiles', async (request, reply) => {
    const body = request.body ?? {};
    const name = (body.name ?? '').trim();
    if (!name) {
      reply.code(400);
      return { error: 'missing_name', message: 'Profile name is required' };
    }
    const known = new Set(RULES.map((r) => r.id));
    const disabled = (body.disabledRules ?? []).filter((r) => known.has(r));
    const id = (body.id ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 60);
    if (store.listProfiles().some((p) => p.id === id)) {
      reply.code(409);
      return { error: 'profile_exists', message: `A profile with id "${id}" already exists` };
    }
    const profile: AnalysisProfile = {
      id,
      name,
      description: (body.description ?? `Custom profile: ${name}`).slice(0, 300),
      disabledRules: disabled,
      ignore: body.ignore ?? [],
    };
    store.saveProfile(profile);
    reply.code(201);
    return { profile };
  });

  app.delete<{ Params: { id: string } }>('/api/profiles/:id', async (request, reply) => {
    const deleted = store.deleteProfile(request.params.id);
    if (!deleted) {
      reply.code(400);
      return { error: 'not_deletable', message: 'Built-in profiles cannot be deleted, or the profile does not exist' };
    }
    reply.code(204);
    return null;
  });

  // ------------------------------------------------------------------ GitHub
  app.get('/api/github/status', async (request) => {
    const session = vault.get(request.githubSession);
    return {
      oauthEnabled: oauthEnabled(github),
      connected: Boolean(session),
      login: session?.login ?? null,
      scopes: session?.scopes ?? null,
    };
  });

  app.get<{ Querystring: { returnTo?: string } }>('/api/github/authorize', async (request, reply) => {
    if (!oauthEnabled(github)) {
      reply.code(503);
      return {
        error: 'oauth_not_configured',
        message: 'GitHub OAuth is not configured. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or import a public repository by URL.',
      };
    }
    const returnTo = request.query.returnTo?.startsWith('/') ? request.query.returnTo : '/';
    const state = createOAuthState(returnTo);
    return { url: authorizeUrl(github, state.value), state: state.value };
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>('/api/github/callback', async (request, reply) => {
    const { code, state, error } = request.query;
    if (error) {
      reply.redirect(`/?github=denied`);
      return reply;
    }
    if (!code || !state) {
      reply.code(400);
      return { error: 'invalid_callback', message: 'Missing code or state parameter' };
    }
    const consumed = consumeOAuthState(state);
    if (!consumed) {
      reply.code(400);
      return { error: 'invalid_state', message: 'OAuth state is invalid or expired. Start the connection again.' };
    }
    try {
      const tokens = await exchangeCodeForToken(github, code);
      const sessionId = vault.create(tokens);
      reply.setCookie(COOKIE_NAME, sessionId, {
        httpOnly: true,
        sameSite: 'lax',
        secure: github.publicUrl.startsWith('https://'),
        path: '/',
        maxAge: 30 * 24 * 60 * 60,
      });
      reply.redirect(`${consumed.returnTo}${consumed.returnTo.includes('?') ? '&' : '?'}github=connected`);
      return reply;
    } catch (err) {
      reply.code(502);
      return { error: 'oauth_failed', message: (err as Error).message };
    }
  });

  app.post('/api/github/disconnect', async (request, reply) => {
    vault.revoke(request.githubSession);
    reply.clearCookie(COOKIE_NAME, { path: '/' });
    return { connected: false };
  });

  app.get<{ Querystring: { q?: string } }>('/api/github/repos', async (request, reply) => {
    const session = vault.get(request.githubSession);
    if (!session) {
      reply.code(401);
      return { error: 'not_connected', message: 'Connect GitHub to list your repositories' };
    }
    const response = await fetch('https://api.github.com/user/repos?sort=updated&per_page=60', {
      headers: { Authorization: `Bearer ${session.accessToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'RepoPilot' },
    });
    if (!response.ok) {
      reply.code(502);
      return { error: 'github_error', message: `GitHub responded with ${response.status}` };
    }
    const repos = (await response.json()) as Array<{ full_name: string; private: boolean; description: string | null; default_branch: string; updated_at: string; language: string | null; stargazers_count: number }>;
    const q = (request.query.q ?? '').toLowerCase();
    return {
      repos: repos
        .filter((r) => !q || r.full_name.toLowerCase().includes(q))
        .map((r) => ({
          fullName: r.full_name,
          private: r.private,
          description: r.description,
          defaultBranch: r.default_branch,
          updatedAt: r.updated_at,
          language: r.language,
          stars: r.stargazers_count,
        })),
    };
  });

  app.get('/api/stats', async () => {
    const projects = store.listProjects();
    const analyses = store.listAllAnalyses(500);
    const completed = analyses.filter((a) => a.status === 'completed');
    return {
      projects: projects.length,
      analyses: analyses.length,
      completedAnalyses: completed.length,
      filesAnalyzed: projects.reduce((sum, p) => sum + p.file_count, 0),
      averageQuality: completed.length ? Math.round(completed.reduce((s, a) => s + (a.quality_score ?? 0), 0) / completed.length) : null,
      findings: completed.reduce((s, a) => s + a.findings_count, 0),
    };
  });
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}
