# Architecture

RepoPilot is three packages with one direction of dependency:

```
client (React SPA)  ──HTTP/JSON──▶  server (Fastify)  ──in-process──▶  analyzer (pure library)
        │                               │                                   ▲
        └── static build served ────────┘                                   │
                                     SQLite (node:sqlite)                   │
                                     + snapshot files ◀──── job worker ─────┘
```

- **analyzer** has no I/O: you give it `{ path, content }[]` and it returns a full `AnalysisReport`.
  That makes it trivially testable and impossible for it to execute imported code.
- **server** owns persistence, the job queue, import transport (ZIP/folder/GitHub) and HTTP contracts.
- **client** never talks to the filesystem; every byte it shows came through `/api`.

---

## 1. Import pipeline

```
ZIP upload ────┐
local folder ──┼─▶ zip/folder reader ─▶ path normalise + validate ─▶ snapshot (SQLite)
GitHub repo ───┘        │                       │                          │
                        │                       └─ rejects: traversal,     │
                        │                          symlinks, absolute      │
                        │                          paths, oversized files  │
                        └─ excludes: node_modules, build output, binaries,
                           .env*, keys/credentials, project ignore rules
```

Key decisions:

- **Snapshot-first.** Once imported, the original folder/archive is never read again. File previews, search
  and analysis all serve from the stored snapshot, so a hostile project cannot change shape after review,
  and deleting the source folder cannot break a saved report.
- **Exclusions happen at import**, before anything is stored, and the analysis re-applies the project's
  ignore rules on top. Excluded files are reported in `warnings`, not silently dropped.
- **Folder imports are allow-listed** (`REPOPILOT_IMPORT_ROOTS`) and the server's own checkout is a deny root.
- **Archives are validated entry-by-entry** (`server/src/security/zip.ts`): name normalisation, no absolute
  paths, no `..`, no symlinks, per-file and total size caps, entry-count cap, and a no-files error instead of
  an empty project.

---

## 2. Analysis pipeline

`analyzer/src/analyze.ts` runs a phased job that reports progress at each step:

| Phase | Work | Output |
| --- | --- | --- |
| read | language/kind classification, binary + size filtering, ignore matcher | `files[]`, warnings |
| parse | tree-sitter (ts, tsx, js, jsx, python, go) + regex fallbacks | `fileAnalyses[]`, imports/exports |
| resolve | relative paths, tsconfig aliases, Python module roots, Go module paths | `edges[]` |
| graph | SCCs, cycles, degrees, hubs, roots, likely-unused | `graph`, `cycles` |
| rules | 18 rules over the graph and per-file metrics | `findings[]`, `quality` |
| architecture | folders, modules, entry points, Mermaid sources | `architecture` |

Everything is deterministic and cancellable (`AbortSignal`), and every phase is timed into `report.timings`
so the UI can explain where time went.

### Confidence model

```ts
type FindingConfidence = 'confirmed' | 'heuristic';
```

- **confirmed** — proven by the parser/graph: an import cycle with a concrete path, a file over the size
  threshold, a duplicate window, a missing test suite when source files exist.
- **heuristic** — inferred: "nothing imports this file" (dynamic loaders/tests/entry points can hide usage),
  "this export is unused" (string-based dynamic access isn't visible to us), TODO/comment debt.

The rule engine sets this per rule, the API keeps it, and the UI offers a confidence filter on every screen
that lists findings. The JSON report keeps the flag so CI can gate only on confirmed findings.

### Quality score

```
score = 100 − (critical×12 + high×5 + medium×2 + low×0.6 + info×0.1)   clamped to 0..100
grade = A ≥ 90, B ≥ 78, C ≥ 65, D ≥ 50, else F
```

Weights live in `analyzer/src/rules.ts` next to the thresholds (oversized 400 sloc, complexity 40, nesting 4,
fan-in 15, long function 120 lines, barrel 15 exports, duplicate window 6 lines) so the score is auditable.

---

## 3. Report schema

`AnalysisReport` (see `analyzer/src/types.ts`, mirrored in `client/src/lib/types.ts`):

```
version, project{…, languages[], frameworks[], dependencies[]}
files[]        path, size, language, kind, lines, isEntryPoint, isTest, hash
fileAnalyses[] imports[], exports[], complexity, maxNesting, parser, sloc, parseErrors
edges[]        from, to, specifier, symbols[], kind, isTestSource
graph          nodes, edges, inDegree, outDegree, roots, leaves, hubs[], likelyUnused[], externalModules[]
cycles[]       cycle[], length
findings[]     id, rule, title, description, severity, confidence, file, relatedFiles[], suggestion
quality        score, grade, bySeverity, byConfidence, rulesRun
modules[]      path, files, lines, complexity, imports, importedBy, dir
architecture   entryPoints[], folders{nodes,edges}, modules{nodes,edges}, mermaid{folderGraph,moduleGraph,entryPointMap}
warnings[], timings{}
```

`reportView()` on the server trims the heaviest fields for list endpoints; the detail endpoint returns the
full report.

---

## 4. Job execution

```
POST /projects/:id/analyze ─▶ store.createAnalysis(status=queued) ─▶ runner.enqueue()
                                                                       │
                    worker (serial queue, cancelable) ──▶ analyzeProject()
                                                                       │
              progress events ─▶ SSE /projects/:id/events ─▶ UI + polls
                                                                       │
              completed ─▶ store.saveReport() ─▶ project.lastAnalysis updated
```

- One worker at a time keeps memory bounded on large repos; a second request while a run is active returns
  `409` with the active analysis id so the UI can attach to the existing run instead of duplicating work.
- Cancellation aborts the `AbortSignal` inside the analyzer; partial results are discarded deliberately.
- Incremental mode reuses the previous report when every file hash is unchanged, and otherwise re-parses only
  the files whose `hash` changed.

---

## 5. Client architecture

```
App (router)
└── AppShell ── sidebar, top status bar, command palette, toasts
    ├── ProjectsDashboard / ImportProject / Activity / GlobalSettings
    └── AnalysisGate (per /projects/:id route)
        └── Outlet context: { project, report, analysis, reload, startAnalysis, impactCache, docsCache }
            ├── ProjectOverview   Explorer   DependencyGraph   Architecture
            ├── QualityReport     ChangeImpact   Documentation   ProjectSettings
```

- `AnalysisGate` owns loading, the "analysis in progress" state, error recovery and the shared caches, so
  every project view is a pure function of the report.
- `useWorkspace` is the only global store: projects, meta, stats, toast, live progress (SSE with polling
  fallback).
- API calls go through `client/src/lib/api.ts`; URLs are always relative so the same bundle works behind the
  Vite proxy and from the production server.
- Heavy libraries are isolated: React Flow only in `DependencyGraph`, Mermaid only in `MermaidDiagram`
  (a single `mermaid.initialize` with `securityLevel: 'strict'`), markdown rendered by a small
  dependency-free parser that escapes all HTML.

---

## 6. Security model

| Threat | Control |
| --- | --- |
| Executing imported code | The analyzer only ever tokenises text. No `child_process`, no `eval`, no dynamic `import()` of project files. |
| ZIP traversal / zip bombs | Name normalisation, `..` rejection, symlink rejection, entry-count and byte caps, streamed upload limits. |
| Reading arbitrary server files | Snapshot-only reads plus path normalisation; folder import restricted to configured roots. |
| Leaking repo contents | No outbound calls with project data; GitHub tokens are request-scoped; `Cache-Control: no-store` on `/api`. |
| Storing secrets | `.env*`, `*.pem`, `*.key`, credential files excluded by default; the smoke test asserts `.env` never reaches the snapshot. |
| XSS through generated docs | Markdown rendered by an escaping parser; Mermaid runs with `securityLevel: 'strict'`; diagram HTML restricted to `<br>`/`<small>`. |
| Abuse | Rate limit (300 req/min, health exempt), request body limits, `nosniff`, `same-origin` referrer policy. |

---

## 7. Deliberate omissions

- No LLM calls. Every sentence in the generated documentation comes from the report.
- No runtime dependency-graph (e.g. tracing executed modules) — that would require executing code.
- No cross-file semantic clone detection; duplicates are normalised text windows.
- No claimed support for languages without a shipped grammar.
