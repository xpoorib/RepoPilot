# RepoPilot

**Codebase intelligence for repositories you didn't write.**

RepoPilot imports a repository (ZIP, local folder, GitHub OAuth or public URL), parses it statically with
tree-sitter, resolves its import graph, and turns that into the things you actually need when joining or
refactoring a codebase: a dependency map, an architecture view, a quality report, a change-impact analysis,
and generated documentation.

It is a developer tool, not a chatbot. **Imported code is never executed, installed or sent to any network
service.**

---

## Why it is different

| Principle | What that means in practice |
| --- | --- |
| **Static only** | Parsing uses tree-sitter grammars and regex-based resolvers. Nothing from the imported project is executed — no `npm install`, no shell commands, no dynamic evaluation. |
| **Confirmed vs. heuristic** | Every finding carries a `confidence` of `confirmed` (a fact the parser proved, e.g. a real import cycle) or `heuristic` (a suggestion, e.g. "nothing imports this file"). The UI and the JSON report always separate the two. |
| **Honest language support** | Tree-sitter grammars are shipped for TypeScript, TSX, JavaScript, JSX, Python and Go only. Other languages are listed, counted and shown in the file tree, but no import resolution or rule claims are made for them. `/api/meta` publishes exactly which languages are parsed. |
| **No repo exfiltration** | Analysis is entirely local. The GitHub integration uses OAuth only to download a tarball of the repo you pick; no analysis data leaves the server. |
| **Secrets stay out** | `.env*`, key material, credentials and binaries are excluded by default (configurable per project), and the exclusion is verifiable in the report, not just the UI. |

---

## Feature tour

### 1. Project import
- **ZIP upload** with traversal, symlink, size and entry-count validation.
- **Local folder** import restricted to operator-configured roots (`REPOPILOT_IMPORT_ROOTS`); the RepoPilot
  checkout itself is always denied.
- **GitHub**: OAuth device-free web flow (`GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`), your repo list, plus
  plain `owner/repo` public clones. Tokens live in an in-memory vault, never in the database or a response.
- Automatic language, framework, package-manager and entry-point detection.

### 2. Codebase explorer
Interactive file tree plus a sortable flat table (size, lines, complexity, language, kind). Per-file detail
shows parsed imports/exports, metrics and a plain-text preview — rendered as text, never executed.

### 3. Dependency intelligence
Import/export resolution across relative imports, TS path aliases, Python absolute/relative imports and Go
module paths. Circular dependencies (SCC + concrete cycle paths), hubs by fan-in/fan-out, likely-unused
modules, and dependency chains — filterable by directory, language and file kind.

### 4. Architecture visualization
React Flow graph of the file network (directory-clustered, layered) and Mermaid diagrams for the folder
graph, module map and entry-point map, with `.mmd` and `.json` downloads.

### 5. Code quality
18 rules covering circular imports, duplicate blocks, oversized files, complexity/nesting, long functions,
unused exports, missing docs and tests, TODO debt, suspicious dependency patterns and more. Each finding
carries severity, confidence, path, line numbers, an explanation and a suggested fix.

### 6. Change impact analysis
Pick any file to see direct and indirect dependents, direct and transitive dependencies, shortest dependency
chains, related modules, and a transparent risk score where every contributing factor is listed with its weight.

### 7. Documentation generator
README draft, architecture document, module reference, dependency report, onboarding guide and a raw JSON
report — all generated from the analysis, copyable and downloadable.

### 8. Workspace
Multiple projects, analysis history with per-run stats, activity timeline, saved exclusion rules, four built-in
analysis profiles plus custom ones, and global settings (engine health, GitHub account, profiles, shortcuts).

### 9. Performance
Analysis runs in a background worker queue with progress events (SSE + polling), is cancelable, caches
snapshots by content hash for incremental re-runs, and streams large ZIPs to disk instead of holding them
in a request body. Repos of tens of thousands of files are bounded by explicit file/binary/size limits.

### 10. Security
ZIP traversal/symlink/size validation, path allow-listing for folder imports, snapshot-only file access
(the live filesystem is never read after import), no `eval`, no imported-code execution, `nosniff` and
`no-store` headers, rate limiting, and secrets/`.env` excluded by default.

---

## Screens

| Screen | What it is for |
| --- | --- |
| Projects dashboard | Hero stats, language mix, project cards with quality score and last run. |
| Import | ZIP / folder / GitHub, with clear explanations of what will be excluded. |
| Overview | Detection summary, frameworks, entry points, language mix, priority findings, timings. |
| Explorer | File tree + metrics table + file detail. |
| Dependency graph | Interactive React Flow map, cycles and unused-module panels. |
| Architecture | Mermaid diagrams, dependency matrix, entry points, folder relationships. |
| Quality | Score ring, severity/confidence/rule filters, grouped expandable findings. |
| Change impact | Risk ring with factor breakdown, dependents, chains, affected components. |
| Documentation | Six generated documents with live diagram preview and export. |
| Settings (project) | Name, profile, exclusions, size limits, per-rule toggles, analysis history. |
| Activity | Every run across the workspace, grouped by day, live while jobs run. |
| Settings (global) | Engine health, GitHub OAuth, analysis profiles, keyboard shortcuts. |

Screenshots are not committed to this repository. Generate a full set against your own instance with
`npm run screenshots` (see [`docs/screenshots/README.md`](docs/screenshots/README.md)) — the script imports the
three sample projects and captures all twelve screens at 1440×900.

---

## Quick start

```bash
git clone <repo> && cd repopilot
npm install                       # installs root dev tooling
npm install --prefix analyzer
npm install --prefix server
npm install --prefix client

npm run build                     # analyzer -> server -> client
REPOPILOT_IMPORT_ROOTS=/path/to/projects npm start
# open http://localhost:8787
```

Development with hot reload:

```bash
npm run dev
# client on http://localhost:5173 (proxies /api to :8787), server on :8787
```

Requirements: Node.js **22.5+** (uses the built-in `node:sqlite`), npm 10+.

---

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port. |
| `HOST` | `0.0.0.0` | Bind address. |
| `REPOPILOT_DATA_DIR` | `./.repopilot` | SQLite database and snapshot storage. |
| `REPOPILOT_IMPORT_ROOTS` | home dir, `/workspace`, `/tmp`, cwd | `path.delimiter`-separated allow-list for folder imports. |
| `REPOPILOT_ALLOW_FOLDER_IMPORT` | `true` | Set `false` to disable folder imports entirely (hosted deployments). |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | — | Enable GitHub OAuth import. |
| `PUBLIC_URL` | request origin | OAuth callback base URL behind a proxy. |
| `NODE_ENV` | — | `production` serves `client/dist` from the API process. |

The server refuses to import its own checkout, and every filesystem read after import is served from the
stored snapshot rather than the original folder.

---

## Project layout

```
analyzer/          @repopilot/analyzer — parsing, graph, rules, docs (pure, no I/O side effects)
  src/parsers/     tree-sitter grammars (ts, tsx, js, jsx, python, go) + fallbacks
  src/{graph,duplicates,rules,architecture,docs,analyze}.ts
  test/            107 unit tests
server/            Fastify API, SQLite store, job queue, GitHub OAuth, zip security
  src/routes/      projects, analysis, meta
  src/security/    zip.ts (traversal/size guards), paths.ts (allow-list)
  test/            23 integration tests against a real in-memory HTTP server
client/            React + TypeScript + Vite + Tailwind UI
  src/views/       13 screens
  src/components/  AppShell, primitives, React Flow wrappers, Mermaid, Markdown
  src/test/        17 render/interaction tests (Testing Library)
samples/           sample-api, sample-react, sample-python fixtures
tests/e2e/         browser-free end-to-end smoke test against a running server
docs/              architecture notes and screenshots
```

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the data flow, report schema and design decisions.

---

## Testing

```bash
npm test                 # analyzer + server + client (147 tests)
npm run test:analyzer    # unit tests for parsers, resolver, graph, rules
npm run test:server      # integration tests: import -> analyze -> every endpoint
npm run test:client      # render + interaction tests for each screen

# end-to-end against a running server (needs a folder inside REPOPILOT_IMPORT_ROOTS)
npm run build && REPOPILOT_IMPORT_ROOTS=/tmp npm start &
node tests/e2e/smoke.mjs http://127.0.0.1:8787 /tmp
```

The sample projects act as regression fixtures — with the current rules they produce:

| Sample | Files | Edges | Cycles | Findings (confirmed / heuristic) | Score |
| --- | --- | --- | --- | --- | --- |
| sample-api | 20 | 22 | 1 | 14 (8 / 6) | 87 (B) |
| sample-react | 22 | 26 | 0 | 6 (0 / 6) | 95 (A) |
| sample-python | 24 | 19 | 1 | 7 (6 / 1) | 91 (A) |

---

## API surface

All routes are under `/api`. Full reference: [`docs/API.md`](docs/API.md).

```
GET    /health | /meta | /stats
GET    /projects                              POST   /projects            (zip | folder | github)
GET    /projects/:id | PATCH | DELETE         POST   /projects/:id/analyze
GET    /projects/:id/analyses | /file?path= | /search?q= | /events (SSE)
POST   /import/zip (multipart)                GET    /fs/list?path=
GET    /analyses | /analyses/:id | /progress | /findings | /documentation | /report.json | /export/mermaid
GET    /analyses/:id/impact/:path             POST   /analyses/:id/cancel
GET    /profiles | POST /profiles             DELETE /profiles/:id
GET    /github/status | /repos | /authorize   GET    /github/callback    POST /github/disconnect
```

---

## Limitations (read before trusting a report)

- **Languages**: only TypeScript/TSX, JavaScript/JSX, Python and Go get real import parsing. Other files are
  counted and displayed but contribute no edges.
- **Import resolution** covers relative paths, TS path aliases, Python absolute/relative imports and Go module
  paths. Dynamic imports, runtime `require` strings, dependency injection and monorepo workspace aliases
  outside `tsconfig` are not resolved.
- **"Likely unused"** is a graph heuristic: entry points, tests, config files and dynamic loaders can look
  unused. It is always reported as `heuristic`.
- **Duplicate detection** works on normalised 6+ line windows — it finds copy-paste, not semantic clones.
- **Risk scores** rank review effort. They do not predict defects.
- **Documentation drafts** are assembled from templates and the report; treat them as a first pass to edit.

---

## License

MIT
