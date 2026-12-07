# API reference

Base URL: `http://localhost:8787`. Everything is under `/api` and returns JSON unless stated otherwise.
Errors are `{ "error": "code", "message": "human readable" }` with an HTTP status (`400`, `403`, `404`,
`409`, `413`, `422`, `429`, `500`).

Conventions:

- IDs are UUID strings.
- Timestamps are ISO-8601 UTC strings.
- `status` of an analysis is one of `queued | running | completed | failed | cancelled`.
- `confidence` of a finding is `confirmed | heuristic`.
- All `/api` responses are sent with `Cache-Control: no-store`.

---

## Health, metadata and workspace statistics

### `GET /api/health`
```json
{ "status": "ok", "uptimeSeconds": 42, "version": "1.0.0", "database": "ok", "treeSitter": true }
```

### `GET /api/meta`
Drives the UI (filters, settings, capabilities).

```json
{
  "version": "1.0.0",
  "rules": [{ "id": "circular-import", "title": "Circular import", "description": "…", "category": "dependencies" }],
  "languages": [{ "id": "typescript", "label": "TypeScript", "extensions": [".ts"], "color": "#3178c6" }],
  "defaultIgnores": ["node_modules/", "dist/", ".env"],
  "profiles": [{ "id": "default", "name": "Default", "description": "…", "disabledRules": [], "ignore": [] }],
  "github": { "oauthEnabled": false, "clientIdConfigured": false, "scopes": ["repo"] },
  "import": { "folderImportEnabled": true, "allowedRoots": ["/home/me"], "maxZipBytes": 320000000, "maxFileBytes": 1500000 },
  "capabilities": {
    "parsedLanguages": ["TypeScript / TSX", "JavaScript / JSX", "Python", "Go"],
    "resolvableImports": ["TypeScript / JavaScript (relative, aliases, workspaces)", "…"],
    "analysis": "Static only — imported code is never executed or installed."
  }
}
```

`capabilities` is the single source of truth for what the product claims to parse.

### `GET /api/stats`
```json
{ "projects": 3, "analyses": 12, "completedAnalyses": 10, "filesAnalyzed": 66, "averageQuality": 91, "findings": 27 }
```

---

## Projects

### `GET /api/projects`
```json
{ "projects": [{
  "id": "…", "name": "sample-api", "sourceType": "folder", "sourceRef": "/tmp/demo-src/sample-api",
  "primaryLanguage": "javascript", "fileCount": 20,
  "lastAnalysis": { "id": "…", "status": "completed", "qualityScore": 87, "findings": 14, "finishedAt": "…" },
  "settings": { "profile": "default", "ignore": [], "maxFileSizeBytes": 1500000, "includeAssets": false, "disabledRules": [] }
}] }
```

### `GET /api/projects/:id`
`{ "project": {…} }` — same shape as a list item. `404` when unknown.

### `POST /api/projects`
Creates a project from one of three sources and immediately queues the first analysis. `201`.

```jsonc
// folder import
{ "sourceType": "folder", "folderPath": "/tmp/demo-src/sample-api", "name": "sample-api" }

// zip import (base64)
{ "sourceType": "zip", "zipBase64": "UEsDBB…", "zipFilename": "repo.zip", "name": "repo" }

// GitHub import (public repo works without OAuth; private needs a session cookie)
{ "sourceType": "github", "repo": "owner/repo", "ref": "main" }
```

```json
{
  "project": { "id": "…", "name": "sample-api" },
  "analysis": { "id": "…", "status": "queued" },
  "import": { "files": 20, "warnings": ["Skipped .env (excluded by default)"] }
}
```

Failures: `403 path_denied` (outside allowed roots), `403 folder_import_disabled`,
`422 unsafe_archive` (traversal / symlink / oversize), `400 invalid_repo`, `422 no_files`.

### `POST /api/import/zip`
`multipart/form-data` with a single `file` field. Streams to disk, enforces the upload cap, then behaves like a
ZIP import. `201` with `{ projectId, analysisId, files, warnings, status }`.

### `PATCH /api/projects/:id`
```json
{ "name": "new name", "settings": { "profile": "strict", "ignore": ["dist/**"], "maxFileSizeBytes": 800000, "includeAssets": true, "disabledRules": ["todo-debt"] } }
```
Returns `{ "project": {…} }`. Settings are applied to the next analysis.

### `DELETE /api/projects/:id`
Deletes the project, its snapshots and analyses. `204`.

### `POST /api/projects/:id/analyze`
```json
{ "profile": "default", "incremental": true }
```
`202` → `{ "analysis": { "id": "…", "status": "queued" } }`. `409` if a run is already active for the project
(response includes the active `analysisId`).

### `GET /api/projects/:id/analyses`
`{ "analyses": [AnalysisSummary] }` — newest first.

### `GET /api/projects/:id/file?path=src/server.js`
```json
{ "path": "src/server.js", "content": "…", "size": 4210 }
```
Content comes from the stored snapshot only; the source filesystem is never read. `404` if the path is not in
the snapshot (excluded or unknown).

### `GET /api/projects/:id/search?q=loadUser&limit=100`
```json
{ "query": "loadUser", "results": [{ "path": "src/server.js", "line": 1, "preview": "const { loadUser } = …", "matchStart": 6, "matchLength": 8 }], "truncated": false, "filesSearched": 20 }
```
`400` when the query is shorter than two characters.

### `GET /api/projects/:id/events` (SSE)
Server-sent events for the project: `progress` frames with `JobProgress`, `done` when the run finishes, and
`error` on failure. The client falls back to polling `/api/analyses/:id/progress`.

---

## Analyses

### `GET /api/analyses?limit=50`
Workspace-wide history across all projects.

### `GET /api/analyses/:id`
```json
{ "analysis": AnalysisSummary, "progress": { "phase": "parse", "processed": 12, "total": 20 } | null, "report": ReportView }
```
`report` is `null` until the run completes.

### `GET /api/analyses/:id/progress`
```json
{ "id": "…", "status": "running", "progress": { "phase": "rules", "processed": 18, "total": 20, "currentFile": "src/utils/db.js" }, "error": null }
```

### `POST /api/analyses/:id/cancel`
`202` → `{ "analysis": { "id": "…", "status": "cancelled" } }`. Aborts the analyzer between phases.

### `DELETE /api/analyses/:id`
Deletes a stored run. `204`.

### `GET /api/analyses/:id/impact/*`
Path after `impact/` is the file to analyse, URL-encoded:

`GET /api/analyses/abc/impact/src%2Fservices%2Fuser.js`

```json
{
  "impact": {
    "target": "src/services/user.js",
    "directDependents": ["src/server.js", "src/services/order.js"],
    "indirectDependents": [],
    "directDependencies": ["src/services/order.js"],
    "transitiveDependencies": ["src/services/order.js"],
    "relatedModules": ["src", "src/services"],
    "riskScore": 62,
    "riskLevel": "high",
    "factors": [{ "label": "Direct dependents", "detail": "2 files import this module", "weight": 8 }]
  },
  "findings": [Finding],
  "chains": [{ "from": "src/server.js", "path": ["src/server.js", "src/services/user.js"] }],
  "entryPoints": ["src/server.js"]
}
```

`factors` sum (capped at 100) to `riskScore`; the UI displays each weight so the number is explainable.

### `GET /api/analyses/:id/findings?severity=high&confidence=confirmed&rule=circular-import`
Filtered findings for CI integration.

### `GET /api/analyses/:id/documentation?target=src/App.tsx`
```json
{ "documentation": { "readme": "# …", "architecture": "# …", "modules": "# …", "dependencies": "# …", "onboarding": "# …", "jsonReport": "{…}" } }
```
`target` is optional and adds a change-impact appendix to the onboarding guide.

### `GET /api/analyses/:id/report.json`
Full report as a downloadable attachment (`Content-Disposition: attachment`).

### `GET /api/analyses/:id/export/mermaid`
Combined `.mmd` bundle of every generated diagram (`text/plain`).

---

## Profiles

### `GET /api/profiles`
`{ "profiles": [{ "id": "default", "name": "Default", "description": "…", "disabledRules": [], "ignore": [], "builtIn": true }] }`

### `POST /api/profiles`
```json
{ "name": "Strict CI", "description": "Only confirmed findings block the build", "disabledRules": ["todo-debt"], "ignore": ["**/__snapshots__/**"] }
```
`201` → `{ "profile": {…} }`.

### `DELETE /api/profiles/:id`
`204`. Built-in profiles cannot be deleted (`400`).

---

## GitHub

### `GET /api/github/status`
```json
{ "oauthEnabled": true, "clientIdConfigured": true, "connected": true, "login": "octocat", "scopes": ["repo"] }
```
Never returns a token.

### `GET /api/github/authorize`
Redirects to GitHub OAuth with a signed `state` cookie. `400` when OAuth is not configured.

### `GET /api/github/callback?code=…&state=…`
Validates state, exchanges the code, stores the token in the in-memory vault behind an HttpOnly session
cookie, then redirects to `/import?github=connected`.

### `POST /api/github/disconnect`
`204`. Drops the session token.

### `GET /api/github/repos`
```json
{ "repos": [{ "fullName": "octocat/hello", "private": true, "defaultBranch": "main", "updatedAt": "…", "language": "Go" }] }
```
`401` when not connected.

---

## Filesystem browsing (import helper)

### `GET /api/fs/list?path=/tmp`
```json
{ "path": "/tmp", "parent": "/", "roots": ["/tmp"], "entries": [{ "name": "demo-src", "path": "/tmp/demo-src", "isDirectory": true, "hasPackageJson": false }] }
```
Only directories inside the configured import roots are listed; anything else is `403 path_denied`.

---

## Types

```ts
type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
type Confidence = 'confirmed' | 'heuristic';

interface AnalysisSummary {
  id: string; projectId: string; projectName?: string; status: JobStatus;
  createdAt: string; startedAt: string | null; finishedAt: string | null;
  durationMs: number | null; filesAnalyzed: number | null; findingsCount: number | null;
  qualityScore: number | null; profile: string; incremental: boolean; error: string | null;
  summary: Record<string, number> | null;
}

interface Finding {
  id: string; rule: string; title: string; description: string;
  severity: Severity; confidence: Confidence; file: string;
  line?: number; endLine?: number; relatedFiles?: string[];
  metric?: number; suggestion?: string;
}
```
