# Screenshots

The screenshots are generated from a running instance rather than committed, so they always match the code
you are looking at.

```bash
npm install
npm install --prefix analyzer && npm install --prefix server && npm install --prefix client
npm run build

# Playwright is only needed for capture
npm i -D playwright && npx playwright install chromium

# Serve with a writable data dir and an import root that contains samples/
REPOPILOT_DATA_DIR=/tmp/rp-shots REPOPILOT_IMPORT_ROOTS=/tmp NODE_ENV=production npm start &
node scripts/screenshots.mjs http://127.0.0.1:8787 /tmp
```

The script stages `samples/sample-api`, `samples/sample-react` and `samples/sample-python` into a temporary
folder inside the import root, analyses them, then writes these files at 1440×900 (2× DPI):

| File | Screen |
| --- | --- |
| `dashboard.png` | Projects dashboard with hero stats and project cards |
| `import.png` | Import flow (ZIP / folder / GitHub) |
| `overview.png` | Project overview: detection, frameworks, priority findings |
| `explorer.png` | File tree + metrics + file preview |
| `dependency-graph.png` | React Flow dependency map with cycles panel |
| `architecture.png` | Mermaid diagrams + dependency matrix |
| `quality.png` | Quality score, filters and findings |
| `change-impact.png` | Risk ring, dependents, chains |
| `documentation.png` | Generated documents with live diagram |
| `project-settings.png` | Exclusions, profile, rule toggles, history |
| `activity.png` | Workspace activity timeline |
| `global-settings.png` | Engine health, GitHub, profiles, shortcuts |

If a run fails at `chromium.launch()`, the sandbox is missing Chromium system libraries
(`libnss3`, `libatk-1.0-0`, `libgbm1`, …). Install them or run the script on a desktop machine.
