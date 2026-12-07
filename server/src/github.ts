import { createHash, randomBytes } from 'node:crypto';

/**
 * GitHub integration.
 *
 * Two paths are supported:
 *  1. Public repositories over anonymous HTTPS (no credentials at all).
 *  2. OAuth App flow when GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET are configured.
 *     Tokens stay server-side; the browser only ever receives an opaque session id
 *     (delivered as an HttpOnly, SameSite=Lax cookie).
 */

export interface GitHubConfig {
  clientId: string | null;
  clientSecret: string | null;
  /** Public URL of this deployment, used to build the OAuth callback. */
  publicUrl: string;
  scopes: string[];
}

export function readGitHubConfig(env: NodeJS.ProcessEnv = process.env): GitHubConfig {
  return {
    clientId: env.GITHUB_CLIENT_ID?.trim() || null,
    clientSecret: env.GITHUB_CLIENT_SECRET?.trim() || null,
    publicUrl: (env.PUBLIC_URL ?? `http://localhost:${env.PORT ?? 8787}`).replace(/\/$/, ''),
    scopes: ['read:user', 'repo'],
  };
}

export function oauthEnabled(config: GitHubConfig): boolean {
  return Boolean(config.clientId && config.clientSecret);
}

export interface ParsedRepo {
  owner: string;
  repo: string;
  url: string;
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

/** Accepts `owner/repo`, full URLs, and URLs with `.git` or trailing slashes. */
export function parseRepoInput(input: string): ParsedRepo | null {
  let text = input.trim();
  if (!text) return null;
  text = text.replace(/^git\+/, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const urlMatch = /^(?:https?:\/\/)?(?:www\.)?github\.com[/:]([^/]+)\/([^/?#]+)(?:\/.*)?$/i.exec(text);
  if (urlMatch) {
    const [, owner, repo] = urlMatch;
    if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) return null;
    return { owner, repo, url: `https://github.com/${owner}/${repo}` };
  }
  if (text.startsWith('git@github.com:')) {
    const rest = text.slice('git@github.com:'.length);
    const [owner, repo] = rest.split('/');
    if (owner && repo && OWNER_RE.test(owner) && REPO_RE.test(repo.replace(/\.git$/, ''))) {
      return { owner, repo: repo.replace(/\.git$/, ''), url: `https://github.com/${owner}/${repo.replace(/\.git$/, '')}` };
    }
  }
  const short = /^([^/\s]+)\/([^/\s]+)$/.exec(text);
  if (short && OWNER_RE.test(short[1]) && REPO_RE.test(short[2])) {
    return { owner: short[1], repo: short[2], url: `https://github.com/${short[1]}/${short[2]}` };
  }
  return null;
}

export interface GitHubRepoInfo {
  owner: string;
  repo: string;
  defaultBranch: string;
  description: string | null;
  stars: number;
  private: boolean;
  language: string | null;
  sizeKb: number;
}

const GITHUB_API = 'https://api.github.com';
const ALLOWED_API_PREFIX = 'https://api.github.com/';

/** Guard against SSRF: only ever call api.github.com or codeload.github.com. */
export function assertAllowedUrl(raw: string): URL {
  const url = new URL(raw);
  const allowed = url.protocol === 'https:' && (url.hostname === 'api.github.com' || url.hostname === 'codeload.github.com' || url.hostname === 'github.com');
  if (!allowed) throw new Error(`Blocked outbound request to ${url.hostname}`);
  if (!url.href.startsWith(ALLOWED_API_PREFIX) && !url.href.startsWith('https://codeload.github.com/')) {
    // Archive downloads redirect to codeload; anything else must be the REST API.
    if (url.hostname !== 'github.com') throw new Error(`Blocked outbound request to ${url.href}`);
  }
  return url;
}

function authHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RepoPilot',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function fetchRepoInfo(parsed: ParsedRepo, token?: string | null): Promise<GitHubRepoInfo> {
  const url = assertAllowedUrl(`${GITHUB_API}/repos/${parsed.owner}/${parsed.repo}`);
  const response = await fetch(url, { headers: authHeaders(token) });
  if (response.status === 404) throw new Error('Repository not found (it may be private). Connect GitHub to import private repositories.');
  if (response.status === 403 || response.status === 429) throw new Error('GitHub rate limit reached. Try again later or connect GitHub for a higher limit.');
  if (!response.ok) throw new Error(`GitHub API error: ${response.status}`);
  const data = (await response.json()) as {
    default_branch?: string;
    description?: string | null;
    stargazers_count?: number;
    private?: boolean;
    language?: string | null;
    size?: number;
    full_name?: string;
  };
  return {
    owner: parsed.owner,
    repo: parsed.repo,
    defaultBranch: data.default_branch ?? 'main',
    description: data.description ?? null,
    stars: data.stargazers_count ?? 0,
    private: Boolean(data.private),
    language: data.language ?? null,
    sizeKb: data.size ?? 0,
  };
}

export interface DownloadedArchive {
  buffer: Buffer;
  extractedFrom: string;
}

const MAX_ARCHIVE_BYTES = 300 * 1024 * 1024;

/** Download a repository tarball/zipball and return the raw archive bytes. */
export async function downloadRepoArchive(parsed: ParsedRepo, ref: string, token?: string | null): Promise<DownloadedArchive> {
  const url = assertAllowedUrl(`${GITHUB_API}/repos/${parsed.owner}/${parsed.repo}/zipball/${encodeURIComponent(ref)}`);
  const response = await fetch(url, { headers: authHeaders(token ?? null), redirect: 'follow' });
  if (response.status === 404) throw new Error('Branch or tag not found.');
  if (!response.ok) throw new Error(`Unable to download repository archive: ${response.status}`);
  const contentLength = Number(response.headers.get('content-length') ?? 0);
  if (contentLength > MAX_ARCHIVE_BYTES) throw new Error('Repository archive is too large to import.');
  const finalUrl = assertAllowedUrl(response.url || url.href);
  const chunks: Uint8Array[] = [];
  let received = 0;
  const reader = response.body?.getReader();
  if (!reader) throw new Error('GitHub returned an empty archive.');
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      received += value.byteLength;
      if (received > MAX_ARCHIVE_BYTES) throw new Error('Repository archive exceeded the size limit while downloading.');
      chunks.push(value);
    }
  }
  return { buffer: Buffer.concat(chunks.map((c) => Buffer.from(c))), extractedFrom: finalUrl.href };
}

// ---------------------------------------------------------------------- OAuth
export interface OAuthState {
  value: string;
  returnTo: string;
  createdAt: number;
}

const stateStore = new Map<string, OAuthState>();

export function createOAuthState(returnTo: string): OAuthState {
  const state: OAuthState = { value: randomBytes(24).toString('hex'), returnTo, createdAt: Date.now() };
  stateStore.set(state.value, state);
  // Prune stale states (10 minute window).
  for (const [key, value] of stateStore) {
    if (Date.now() - value.createdAt > 10 * 60 * 1000) stateStore.delete(key);
  }
  return state;
}

export function consumeOAuthState(value: string): OAuthState | null {
  const state = stateStore.get(value);
  if (!state) return null;
  stateStore.delete(value);
  if (Date.now() - state.createdAt > 10 * 60 * 1000) return null;
  return state;
}

export function authorizeUrl(config: GitHubConfig, state: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId ?? '',
    redirect_uri: `${config.publicUrl}/api/github/callback`,
    scope: config.scopes.join(' '),
    state,
    allow_signup: 'true',
  });
  return `https://github.com/login/oauth/authorize?${params.toString()}`;
}

export interface TokenSet {
  accessToken: string;
  tokenType: string;
  scope: string;
  login: string;
}

export async function exchangeCodeForToken(config: GitHubConfig, code: string): Promise<TokenSet> {
  if (!config.clientId || !config.clientSecret) throw new Error('GitHub OAuth is not configured on this server.');
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'RepoPilot' },
    body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, code, redirect_uri: `${config.publicUrl}/api/github/callback` }),
  });
  if (!response.ok) throw new Error(`GitHub token exchange failed: ${response.status}`);
  const data = (await response.json()) as { access_token?: string; token_type?: string; scope?: string; error?: string; error_description?: string };
  if (!data.access_token) throw new Error(data.error_description ?? data.error ?? 'GitHub did not return an access token.');
  const login = await fetchViewerLogin(data.access_token);
  return { accessToken: data.access_token, tokenType: data.token_type ?? 'bearer', scope: data.scope ?? '', login };
}

export async function fetchViewerLogin(token: string): Promise<string> {
  const response = await fetch(assertAllowedUrl(`${GITHUB_API}/user`), { headers: authHeaders(token) });
  if (!response.ok) return 'unknown';
  const data = (await response.json()) as { login?: string };
  return data.login ?? 'unknown';
}

/**
 * Server-side token vault. Tokens are never written to the database in plaintext
 * or sent to the browser: the browser holds an opaque session id and the server
 * keeps the mapping in memory. Restarting the server requires reconnecting.
 */
export class TokenVault {
  private sessions = new Map<string, { accessToken: string; login: string; scopes: string; createdAt: number }>();

  create(tokens: TokenSet): string {
    const id = randomBytes(24).toString('hex');
    this.sessions.set(id, { accessToken: tokens.accessToken, login: tokens.login, scopes: tokens.scope, createdAt: Date.now() });
    return id;
  }

  get(sessionId: string | undefined): { accessToken: string; login: string; scopes: string } | null {
    if (!sessionId) return null;
    const entry = this.sessions.get(sessionId);
    if (!entry) return null;
    if (Date.now() - entry.createdAt > 30 * 24 * 60 * 60 * 1000) {
      this.sessions.delete(sessionId);
      return null;
    }
    return entry;
  }

  revoke(sessionId: string | undefined) {
    if (sessionId) this.sessions.delete(sessionId);
  }

  /** Deterministic, non-reversible id for display purposes. */
  fingerprint(sessionId: string): string {
    return createHash('sha256').update(sessionId).digest('hex').slice(0, 12);
  }
}
