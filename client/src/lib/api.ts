import type {
  AnalysisProfile,
  AnalysisResponse,
  AnalysisSummary,
  DocumentationBundle,
  ImpactResponse,
  JobProgress,
  MetaInfo,
  Project,
} from './types';

/**
 * Typed API client. Every call goes through `request` so error shapes, aborts and
 * JSON parsing stay consistent. Paths are relative so the Vite dev proxy and the
 * production single-origin deployment both work.
 */

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text.slice(0, 400) };
    }
  }
  if (!response.ok) {
    const data = (payload ?? {}) as { message?: string; error?: string };
    throw new ApiError(data.message ?? `Request failed with ${response.status}`, response.status, data.error);
  }
  return payload as T;
}

export const api = {
  health: () => request<{ status: string; uptimeSeconds: number; version: string; treeSitter: boolean }>('/api/health'),
  meta: () => request<MetaInfo>('/api/meta'),
  stats: () => request<{ projects: number; analyses: number; completedAnalyses: number; filesAnalyzed: number; averageQuality: number | null; findings: number }>('/api/stats'),

  projects: {
    list: () => request<{ projects: Project[] }>('/api/projects'),
    get: (id: string) => request<{ project: Project }>(`/api/projects/${id}`),
    create: (body: {
      name?: string;
      sourceType: 'zip' | 'github' | 'folder';
      settings?: Partial<Project['settings']>;
      zipBase64?: string;
      zipFilename?: string;
      folderPath?: string;
      repo?: string;
      ref?: string;
    }) =>
      request<{ project: Project; analysis: { id: string; status: string }; import: { files: number; warnings: string[] } }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    uploadZip: async (file: File, opts: { name?: string; settings?: Partial<Project['settings']> } = {}) => {
      const form = new FormData();
      form.append('file', file);
      const query = new URLSearchParams();
      if (opts.name) query.set('name', opts.name);
      if (opts.settings?.profile) query.set('profile', opts.settings.profile);
      if (opts.settings?.ignore?.length) query.set('ignore', opts.settings.ignore.join(','));
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return request<{ projectId: string; analysisId: string; files: number; warnings: string[]; status: string }>(`/api/import/zip${suffix}`, {
        method: 'POST',
        body: form,
      });
    },
    update: (id: string, body: { name?: string; settings?: Partial<Project['settings']> }) =>
      request<{ project: Project }>(`/api/projects/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    remove: (id: string) => request<void>(`/api/projects/${id}`, { method: 'DELETE' }),
    analyze: (id: string, body: { incremental?: boolean; profile?: string } = {}) =>
      request<{ analysis: { id: string; status: string } }>(`/api/projects/${id}/analyze`, { method: 'POST', body: JSON.stringify(body) }),
    file: (id: string, path: string) => request<{ path: string; content: string; size: number }>(`/api/projects/${id}/file?path=${encodeURIComponent(path)}`),
    search: (id: string, q: string, limit = 100) =>
      request<{ query: string; results: Array<{ path: string; line: number; preview: string; matchStart: number; matchLength: number }>; truncated: boolean; filesSearched: number }>(
        `/api/projects/${id}/search?q=${encodeURIComponent(q)}&limit=${limit}`,
      ),
    analyses: (id: string) => request<{ analyses: AnalysisSummary[] }>(`/api/projects/${id}/analyses`),
  },

  analyses: {
    all: (limit = 50) => request<{ analyses: AnalysisSummary[] }>(`/api/analyses?limit=${limit}`),
    get: (id: string) => request<AnalysisResponse>(`/api/analyses/${id}`),
    progress: (id: string) => request<{ id: string; status: AnalysisSummary['status']; progress: JobProgress | null; error: string | null }>(`/api/analyses/${id}/progress`),
    cancel: (id: string) => request<{ cancelled: boolean }>(`/api/analyses/${id}/cancel`, { method: 'POST' }),
    remove: (id: string) => request<void>(`/api/analyses/${id}`, { method: 'DELETE' }),
    impact: (id: string, path: string) => request<ImpactResponse>(`/api/analyses/${id}/impact/${path.split('/').map(encodeURIComponent).join('/')}`),
    documentation: (id: string, target?: string) => request<{ documentation: DocumentationBundle }>(`/api/analyses/${id}/documentation${target ? `?target=${encodeURIComponent(target)}` : ''}`),
    downloadReportUrl: (id: string) => `/api/analyses/${id}/report.json`,
    downloadMermaidUrl: (id: string) => `/api/analyses/${id}/export/mermaid`,
  },

  profiles: {
    list: () => request<{ profiles: AnalysisProfile[] }>('/api/profiles'),
    create: (body: { name: string; description?: string; disabledRules?: string[]; ignore?: string[] }) =>
      request<{ profile: AnalysisProfile }>('/api/profiles', { method: 'POST', body: JSON.stringify(body) }),
    remove: (id: string) => request<void>(`/api/profiles/${id}`, { method: 'DELETE' }),
  },

  github: {
    status: () => request<{ oauthEnabled: boolean; connected: boolean; login: string | null; scopes: string | null }>('/api/github/status'),
    authorize: (returnTo = '/') => request<{ url: string }>(`/api/github/authorize?returnTo=${encodeURIComponent(returnTo)}`),
    repos: (q = '') => request<{ repos: Array<{ fullName: string; private: boolean; description: string | null; defaultBranch: string; updatedAt: string; language: string | null; stars: number }> }>(`/api/github/repos?q=${encodeURIComponent(q)}`),
    disconnect: () => request<{ connected: boolean }>('/api/github/disconnect', { method: 'POST' }),
  },

  fs: {
    list: (dir?: string) => request<{ path: string; parent: string | null; roots: string[]; entries: Array<{ name: string; path: string; isDirectory: boolean; hasPackageJson: boolean }> }>(`/api/fs/list${dir ? `?path=${encodeURIComponent(dir)}` : ''}`),
  },
};
