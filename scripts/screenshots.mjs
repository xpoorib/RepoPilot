#!/usr/bin/env node
/**
 * Captures every RepoPilot screen into docs/screenshots/.
 *
 *   npm run build
 *   REPOPILOT_IMPORT_ROOTS=/tmp REPOPILOT_DATA_DIR=/tmp/rp-shots npm start &
 *   node scripts/screenshots.mjs http://127.0.0.1:8787 /tmp
 *
 * Requires Playwright (`npm i -D playwright && npx playwright install chromium`).
 * The script imports three sample projects, then walks the app at 1440x900.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const base = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const importRoot = process.argv[3] ?? os.tmpdir();
const outDir = path.resolve('docs/screenshots');
const repoRoot = path.resolve(import.meta.dirname, '..');

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(1);
}

async function api(pathname, init) {
  const res = await fetch(`${base}${pathname}`, init);
  return res.status === 204 ? null : res.json();
}

async function waitFor(id) {
  for (let i = 0; i < 400; i += 1) {
    const progress = await api(`/api/analyses/${id}/progress`);
    if (['completed', 'failed', 'cancelled'].includes(progress.status)) return progress;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`analysis ${id} timed out`);
}

fs.mkdirSync(outDir, { recursive: true });

// Stage the samples inside an importable root.
const staging = fs.mkdtempSync(path.join(importRoot, 'repopilot-shots-'));
const projects = [];
for (const name of ['sample-api', 'sample-react', 'sample-python']) {
  const source = path.join(repoRoot, 'samples', name);
  if (!fs.existsSync(source)) continue;
  const target = path.join(staging, name);
  fs.cpSync(source, target, { recursive: true });
  const created = await api('/api/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceType: 'folder', folderPath: target, name }),
  });
  await waitFor(created.analysis.id);
  projects.push({ id: created.project.id, name });
}

if (projects.length === 0) {
  console.error('No sample projects found in samples/.');
  process.exit(1);
}

const primary = projects[0];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

async function shot(file, url, { fullPage = false, wait = 1200 } = {}) {
  await page.goto(`${base}${url}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(wait);
  await page.screenshot({ path: path.join(outDir, file), fullPage });
  console.log(`  ${file}`);
}

console.log('Capturing screens…');
await shot('dashboard.png', '/');
await shot('import.png', '/import');
await shot('overview.png', `/projects/${primary.id}`);
await shot('explorer.png', `/projects/${primary.id}/explorer`, { wait: 1600 });
await shot('dependency-graph.png', `/projects/${primary.id}/graph`, { wait: 2600 });
await shot('architecture.png', `/projects/${primary.id}/architecture`, { wait: 2600 });
await shot('quality.png', `/projects/${primary.id}/quality`);
await shot('change-impact.png', `/projects/${primary.id}/impact`);
await shot('documentation.png', `/projects/${primary.id}/docs`, { wait: 1800 });
await shot('project-settings.png', `/projects/${primary.id}/settings`);
await shot('activity.png', '/activity');
await shot('global-settings.png', '/settings');

await browser.close();
fs.rmSync(staging, { recursive: true, force: true });
console.log(`\nSaved to ${outDir}`);
