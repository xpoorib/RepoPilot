import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { AnalysisReport } from '@repopilot/analyzer';

/**
 * Persistence layer. Uses Node's built-in SQLite driver (node:sqlite, Node >= 22.5),
 * so no native module compilation is required. All access is synchronous and
 * wrapped in small helpers to keep route handlers readable.
 */

export interface ProjectRow {
  id: string;
  name: string;
  source_type: 'zip' | 'github' | 'folder';
  source_ref: string;
  git_url: string | null;
  default_branch: string | null;
  created_at: string;
  updated_at: string;
  settings_json: string;
  last_analysis_id: string | null;
  file_count: number;
  primary_language: string | null;
}

export interface AnalysisRow {
  id: string;
  project_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  duration_ms: number | null;
  files_analyzed: number;
  findings_count: number;
  quality_score: number | null;
  profile: string;
  incremental: number;
  report_json: string | null;
  warnings_json: string | null;
  summary_json: string | null;
}

export interface ProjectSettings {
  ignore: string[];
  maxFileSizeBytes: number;
  includeAssets: boolean;
  disabledRules: string[];
  profile: string;
}

export const DEFAULT_SETTINGS: ProjectSettings = {
  ignore: [],
  maxFileSizeBytes: 1_500_000,
  includeAssets: false,
  disabledRules: [],
  profile: 'default',
};

export interface AnalysisProfile {
  id: string;
  name: string;
  description: string;
  disabledRules: string[];
  ignore: string[];
}

export const BUILTIN_PROFILES: AnalysisProfile[] = [
  { id: 'default', name: 'Default', description: 'All rules enabled with standard thresholds.', disabledRules: [], ignore: [] },
  {
    id: 'strict',
    name: 'Strict review',
    description: 'Everything enabled — use before a release or an architecture review.',
    disabledRules: [],
    ignore: [],
  },
  {
    id: 'fast',
    name: 'Fast scan',
    description: 'Skips duplicate detection and documentation rules for large repositories.',
    disabledRules: ['duplicate-code', 'missing-documentation', 'todo-debt', 'long-function'],
    ignore: [],
  },
  {
    id: 'security',
    name: 'Security focus',
    description: 'Only dependency, secret-file and undocumented-env findings.',
    disabledRules: [
      'duplicate-code',
      'oversized-file',
      'excessive-complexity',
      'unused-export',
      'missing-documentation',
      'likely-unused-module',
      'high-fan-in',
      'barrel-overreach',
      'todo-debt',
      'long-function',
      'deep-nesting',
      'test-only-module',
      'missing-tests',
    ],
    ignore: [],
  },
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  git_url TEXT,
  default_branch TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  settings_json TEXT NOT NULL,
  last_analysis_id TEXT,
  file_count INTEGER NOT NULL DEFAULT 0,
  primary_language TEXT
);

CREATE TABLE IF NOT EXISTS analyses (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  error TEXT,
  duration_ms INTEGER,
  files_analyzed INTEGER NOT NULL DEFAULT 0,
  findings_count INTEGER NOT NULL DEFAULT 0,
  quality_score REAL,
  profile TEXT NOT NULL DEFAULT 'default',
  incremental INTEGER NOT NULL DEFAULT 0,
  report_json TEXT,
  warnings_json TEXT,
  summary_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_analyses_project ON analyses(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  disabled_rules_json TEXT NOT NULL,
  ignore_json TEXT NOT NULL,
  builtin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  files_json TEXT NOT NULL
);
`;

export class Store {
  readonly db: DatabaseSync;
  private fileCache = new Map<string, Record<string, string>>();

  constructor(filename: string) {
    if (filename !== ':memory:') fs.mkdirSync(path.dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    this.seedProfiles();
  }

  private seedProfiles() {
    const insert = this.db.prepare(
      'INSERT INTO profiles (id, name, description, disabled_rules_json, ignore_json, builtin, created_at) VALUES (?, ?, ?, ?, ?, 1, ?) ON CONFLICT(id) DO NOTHING',
    );
    for (const profile of BUILTIN_PROFILES) {
      insert.run(profile.id, profile.name, profile.description, JSON.stringify(profile.disabledRules), JSON.stringify(profile.ignore), new Date().toISOString());
    }
  }

  close() {
    try {
      this.db.close();
    } catch {
      /* already closed */
    }
  }

  // ------------------------------------------------------------------ projects
  createProject(input: { id: string; name: string; sourceType: 'zip' | 'github' | 'folder'; sourceRef: string; gitUrl?: string | null; defaultBranch?: string | null; settings?: Partial<ProjectSettings> }): ProjectRow {
    const now = new Date().toISOString();
    const settings: ProjectSettings = { ...DEFAULT_SETTINGS, ...input.settings };
    this.db
      .prepare(
        `INSERT INTO projects (id, name, source_type, source_ref, git_url, default_branch, created_at, updated_at, settings_json, last_analysis_id, file_count, primary_language)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL)`,
      )
      .run(input.id, input.name, input.sourceType, input.sourceRef, input.gitUrl ?? null, input.defaultBranch ?? null, now, now, JSON.stringify(settings));
    return this.getProject(input.id)!;
  }

  getProject(id: string): ProjectRow | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined;
    return row ?? null;
  }

  listProjects(): ProjectRow[] {
    return this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as unknown as ProjectRow[];
  }

  updateProject(id: string, patch: { name?: string; settings?: Partial<ProjectSettings>; lastAnalysisId?: string | null; fileCount?: number; primaryLanguage?: string | null }): ProjectRow | null {
    const existing = this.getProject(id);
    if (!existing) return null;
    const settings = patch.settings ? { ...(JSON.parse(existing.settings_json) as ProjectSettings), ...patch.settings } : (JSON.parse(existing.settings_json) as ProjectSettings);
    this.db
      .prepare(
        `UPDATE projects SET name = ?, settings_json = ?, last_analysis_id = ?, file_count = ?, primary_language = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        patch.name ?? existing.name,
        JSON.stringify(settings),
        patch.lastAnalysisId !== undefined ? patch.lastAnalysisId : existing.last_analysis_id,
        patch.fileCount ?? existing.file_count,
        patch.primaryLanguage !== undefined ? patch.primaryLanguage : existing.primary_language,
        new Date().toISOString(),
        id,
      );
    return this.getProject(id);
  }

  deleteProject(id: string): boolean {
    this.fileCache.delete(id);
    const info = this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    return Number(info.changes) > 0;
  }

  // ----------------------------------------------------------------- analyses
  createAnalysis(input: { id: string; projectId: string; status: AnalysisRow['status']; profile: string; incremental: boolean }): AnalysisRow {
    this.db
      .prepare(
        `INSERT INTO analyses (id, project_id, status, created_at, started_at, finished_at, error, duration_ms, files_analyzed, findings_count, quality_score, profile, incremental, report_json, warnings_json, summary_json)
         VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, 0, NULL, ?, ?, NULL, NULL, NULL)`,
      )
      .run(input.id, input.projectId, input.status, new Date().toISOString(), input.profile, input.incremental ? 1 : 0);
    return this.getAnalysis(input.id)!;
  }

  getAnalysis(id: string): AnalysisRow | null {
    const row = this.db.prepare('SELECT * FROM analyses WHERE id = ?').get(id) as AnalysisRow | undefined;
    return row ?? null;
  }

  getAnalysisReport(id: string): AnalysisReport | null {
    const row = this.db.prepare('SELECT report_json FROM analyses WHERE id = ?').get(id) as { report_json: string | null } | undefined;
    if (!row?.report_json) return null;
    try {
      return JSON.parse(row.report_json) as AnalysisReport;
    } catch {
      return null;
    }
  }

  listAnalyses(projectId: string, limit = 50): AnalysisRow[] {
    return this.db
      .prepare('SELECT id, project_id, status, created_at, started_at, finished_at, error, duration_ms, files_analyzed, findings_count, quality_score, profile, incremental, NULL as report_json, NULL as warnings_json, NULL as summary_json FROM analyses WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(projectId, limit) as unknown as AnalysisRow[];
  }

  listAllAnalyses(limit = 100): AnalysisRow[] {
    return this.db
      .prepare(
        'SELECT a.id, a.project_id, a.status, a.created_at, a.started_at, a.finished_at, a.error, a.duration_ms, a.files_analyzed, a.findings_count, a.quality_score, a.profile, a.incremental, NULL as report_json, NULL as warnings_json, NULL as summary_json, p.name as project_name FROM analyses a JOIN projects p ON p.id = a.project_id ORDER BY a.created_at DESC LIMIT ?',
      )
      .all(limit) as unknown as AnalysisRow[];
  }

  completeAnalysis(id: string, report: AnalysisReport) {
    const summary = {
      quality: report.quality,
      project: report.project.name,
      primaryLanguage: report.project.primaryLanguage,
      frameworks: report.project.frameworks.map((f) => f.label),
      cycles: report.cycles.length,
      topFindings: report.findings.slice(0, 5).map((f) => ({ title: f.title, severity: f.severity, file: f.file })),
    };
    this.db
      .prepare(
        `UPDATE analyses SET status = 'completed', finished_at = ?, duration_ms = ?, files_analyzed = ?, findings_count = ?, quality_score = ?, report_json = ?, warnings_json = ?, summary_json = ? WHERE id = ?`,
      )
      .run(
        new Date().toISOString(),
        report.timings.totalMs,
        report.project.analyzedFiles,
        report.findings.length,
        report.quality.score,
        JSON.stringify(report),
        JSON.stringify(report.warnings),
        JSON.stringify(summary),
        id,
      );
  }

  failAnalysis(id: string, error: string) {
    this.db.prepare("UPDATE analyses SET status = 'failed', finished_at = ?, error = ? WHERE id = ?").run(new Date().toISOString(), error.slice(0, 2000), id);
  }

  markAnalysisStarted(id: string) {
    this.db.prepare("UPDATE analyses SET status = 'running', started_at = ? WHERE id = ?").run(new Date().toISOString(), id);
  }

  cancelAnalysis(id: string) {
    this.db.prepare("UPDATE analyses SET status = 'cancelled', finished_at = ? WHERE id = ? AND status IN ('queued','running')").run(new Date().toISOString(), id);
  }

  // ----------------------------------------------------------------- profiles
  listProfiles(): AnalysisProfile[] {
    const rows = this.db.prepare('SELECT * FROM profiles ORDER BY builtin DESC, name ASC').all() as unknown as Array<{
      id: string;
      name: string;
      description: string;
      disabled_rules_json: string;
      ignore_json: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      disabledRules: JSON.parse(r.disabled_rules_json) as string[],
      ignore: JSON.parse(r.ignore_json) as string[],
    }));
  }

  saveProfile(profile: AnalysisProfile, builtin = false): AnalysisProfile {
    this.db
      .prepare(
        'INSERT INTO profiles (id, name, description, disabled_rules_json, ignore_json, builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, disabled_rules_json = excluded.disabled_rules_json, ignore_json = excluded.ignore_json',
      )
      .run(profile.id, profile.name, profile.description, JSON.stringify(profile.disabledRules), JSON.stringify(profile.ignore), builtin ? 1 : 0, new Date().toISOString());
    return profile;
  }

  deleteProfile(id: string): boolean {
    const info = this.db.prepare('DELETE FROM profiles WHERE id = ? AND builtin = 0').run(id);
    return Number(info.changes) > 0;
  }

  // ---------------------------------------------------------------- snapshots
  saveSnapshot(projectId: string, files: Record<string, string>) {
    const manifest = Object.fromEntries(
      Object.entries(files).map(([p, content]) => [p, { size: Buffer.byteLength(content, 'utf8'), hash: hashContent(content) }]),
    );
    this.db
      .prepare('INSERT INTO snapshots (project_id, created_at, manifest_json, files_json) VALUES (?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET created_at = excluded.created_at, manifest_json = excluded.manifest_json, files_json = excluded.files_json')
      .run(projectId, new Date().toISOString(), JSON.stringify(manifest), JSON.stringify(files));
    this.fileCache.delete(projectId);
  }

  getSnapshotMeta(projectId: string): { createdAt: string; files: number; bytes: number; paths: string[] } | null {
    const row = this.db.prepare('SELECT created_at, manifest_json FROM snapshots WHERE project_id = ?').get(projectId) as { created_at: string; manifest_json: string } | undefined;
    if (!row) return null;
    const manifest = JSON.parse(row.manifest_json) as Record<string, { size: number; hash: string }>;
    const paths = Object.keys(manifest);
    return { createdAt: row.created_at, files: paths.length, bytes: Object.values(manifest).reduce((s, m) => s + m.size, 0), paths };
  }

  getSnapshotFiles(projectId: string): Record<string, string> | null {
    const cached = this.fileCache.get(projectId);
    if (cached) return cached;
    const row = this.db.prepare('SELECT files_json FROM snapshots WHERE project_id = ?').get(projectId) as { files_json: string } | undefined;
    if (!row) return null;
    const files = JSON.parse(row.files_json) as Record<string, string>;
    this.fileCache.set(projectId, files);
    return files;
  }

  getSnapshotFile(projectId: string, filePath: string): string | null {
    const files = this.getSnapshotFiles(projectId);
    if (!files) return null;
    return files[filePath] ?? null;
  }
}

export function hashContent(content: string): string {
  return createHash('sha1').update(content).digest('hex').slice(0, 16);
}
