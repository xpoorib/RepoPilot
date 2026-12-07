#!/usr/bin/env node
/**
 * End-to-end smoke test against a running RepoPilot server.
 *
 *   node tests/e2e/smoke.mjs http://127.0.0.1:8787 /path/inside/REPOPILOT_IMPORT_ROOTS
 *
 * Builds a tiny fixture project on disk, imports it, waits for the analysis and
 * exercises every read endpoint the UI depends on. Exits non-zero on failure.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const base = (process.argv[2] ?? process.env.REPOPILOT_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
// The fixture must live inside a directory the server is allowed to import.
const rootDir = process.argv[3] ?? process.env.REPOPILOT_SMOKE_ROOT ?? os.tmpdir();
const sandbox = fs.mkdtempSync(path.join(path.resolve(rootDir), 'repopilot-smoke-'));
const projectDir = path.join(sandbox, 'smoke-project');

let failures = 0;
function check(label, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? ` — ${detail}` : ''}`);
}

async function json(pathname, init) {
  const res = await fetch(`${base}${pathname}`, init);
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { res, body };
}

function writeFixture() {
  fs.mkdirSync(path.join(projectDir, 'src', 'services'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'test'), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, 'package.json'),
    JSON.stringify({ name: 'smoke-project', version: '1.0.0', main: 'src/server.js', scripts: { start: 'node src/server.js' }, dependencies: { fastify: '^4.0.0' } }, null, 2),
  );
  fs.writeFileSync(path.join(projectDir, 'README.md'), '# smoke-project\n\nFixture used by the RepoPilot end-to-end smoke test.\n');
  fs.writeFileSync(
    path.join(projectDir, 'src', 'server.js'),
    "const { loadUser } = require('./services/user');\n\nfunction build() {\n  return loadUser(1);\n}\n\nmodule.exports = { build };\n",
  );
  fs.writeFileSync(
    path.join(projectDir, 'src', 'services', 'user.js'),
    "const { loadOrder } = require('./order');\n\nfunction loadUser(id) {\n  return { id, orders: loadOrder(id) };\n}\n\nmodule.exports = { loadUser };\n",
  );
  fs.writeFileSync(
    path.join(projectDir, 'src', 'services', 'order.js'),
    "const { loadUser } = require('./user');\n\nfunction loadOrder(id) {\n  return [{ id, user: loadUser(id) }];\n}\n\nmodule.exports = { loadOrder };\n",
  );
  fs.writeFileSync(path.join(projectDir, 'src', 'orphan.js'), 'module.exports.neverUsed = () => 42;\n');
  fs.writeFileSync(path.join(projectDir, 'test', 'user.test.js'), "const { loadUser } = require('../src/services/user');\n\nif (!loadUser(1)) throw new Error('broken');\n");
  fs.writeFileSync(path.join(projectDir, '.env'), 'SECRET_TOKEN=should-never-be-imported\n');
}

async function waitForAnalysis(id, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { body } = await json(`/api/analyses/${id}/progress`);
    if (body && ['completed', 'failed', 'cancelled'].includes(body.status)) return body;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return null;
}

async function main() {
  console.log(`RepoPilot smoke test against ${base}\n`);

  const health = await json('/api/health');
  check('health endpoint is ok', health.res.ok && health.body?.status === 'ok', JSON.stringify(health.body));

  const meta = await json('/api/meta');
  check('meta lists analysis rules', meta.body?.rules?.length >= 10);
  check('meta lists profiles', (meta.body?.profiles ?? []).length >= 1);
  const langs = (meta.body?.capabilities?.parsedLanguages ?? []).join(' ');
  check(
    'capabilities only advertise implemented parsers',
    /TypeScript/.test(langs) && /Python/.test(langs) && /Go/.test(langs) && !/Rust|Ruby|Kotlin|Swift|PHP|C#/.test(langs),
    langs,
  );

  writeFixture();
  const imported = await json('/api/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceType: 'folder', folderPath: projectDir, name: 'smoke-project' }),
  });
  if (!imported.res.ok) {
    console.log(`\nImport failed (${imported.res.status}). Does REPOPILOT_IMPORT_ROOTS include ${sandbox}?`);
    failures += 1;
    return;
  }
  const projectId = imported.body.project.id;
  const analysisId = imported.body.analysis.id;
  check('project import accepted', Boolean(projectId && analysisId));

  const progress = await waitForAnalysis(analysisId);
  check('analysis completes', progress?.status === 'completed', JSON.stringify(progress));

  const detail = await json(`/api/analyses/${analysisId}`);
  const report = detail.body?.report;
  // package.json, README.md, 4 source files, 1 test file.
  check('report has files', (report?.files ?? []).length === 7, `got ${report?.files?.length}`);
  check('report has dependency edges', (report?.edges ?? []).length >= 3);
  check('cycle between user/order services detected', (report?.cycles ?? []).length === 1);
  check('orphan module flagged as likely unused', (report?.graph?.likelyUnused ?? []).includes('src/orphan.js'));
  check('quality score in range', typeof report?.quality?.score === 'number' && report.quality.score >= 0 && report.quality.score <= 100);
  const findings = report?.findings ?? [];
  check('findings separate confirmed from heuristic', findings.some((f) => f.confidence === 'confirmed') && findings.some((f) => f.confidence === 'heuristic'));
  check('mermaid architecture exported', String(report?.architecture?.mermaid?.folderGraph ?? '').includes('flowchart'));
  check('entry points detected', (report?.architecture?.entryPoints ?? []).length >= 1);

  const snapshotFiles = (report?.files ?? []).map((f) => f.path);
  check('.env is excluded from the snapshot', !snapshotFiles.some((p) => p === '.env' || p.endsWith('/.env')), snapshotFiles.join(','));

  const file = await json(`/api/projects/${projectId}/file?path=${encodeURIComponent('src/server.js')}`);
  check('file preview served as data', file.res.ok && String(file.body?.content).includes('loadUser'));

  const traversal = await json(`/api/projects/${projectId}/file?path=${encodeURIComponent('../../../etc/passwd')}`);
  check('path traversal on file preview rejected', traversal.res.status >= 400);

  const search = await json(`/api/projects/${projectId}/search?q=loadUser`);
  check('content search returns matches', (search.body?.results ?? []).length >= 2);

  const impact = await json(`/api/analyses/${analysisId}/impact/${encodeURIComponent('src/services/user.js')}`);
  check('impact analysis returns dependents', (impact.body?.impact?.directDependents ?? []).includes('src/server.js'));
  check('impact analysis explains its risk score', (impact.body?.impact?.factors ?? []).length > 0);

  const docs = await json(`/api/analyses/${analysisId}/documentation`);
  const bundle = docs.body?.documentation ?? {};
  check('all documentation documents generated', ['readme', 'architecture', 'modules', 'dependencies', 'onboarding', 'jsonReport'].every((key) => Boolean(bundle[key])));

  const findingsFiltered = await json(`/api/analyses/${analysisId}/findings?confidence=heuristic`);
  check('findings filter by confidence', (findingsFiltered.body?.findings ?? []).every((f) => f.confidence === 'heuristic'));

  const mermaid = await fetch(`${base}/api/analyses/${analysisId}/export/mermaid`);
  check('mermaid export downloads text', mermaid.ok && (mermaid.headers.get('content-type') ?? '').includes('text/plain'));

  const reportJson = await fetch(`${base}/api/analyses/${analysisId}/report.json`);
  check('json report downloads as attachment', reportJson.ok && (reportJson.headers.get('content-disposition') ?? '').includes('attachment'));

  const rerun = await json(`/api/projects/${projectId}/analyze`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profile: 'default' }) });
  check('re-analysis accepted (202)', rerun.res.status === 202, `status ${rerun.res.status}`);
  if (rerun.res.ok) await waitForAnalysis(rerun.body.analysis.id);

  const history = await json(`/api/projects/${projectId}/analyses`);
  check('analysis history recorded', (history.body?.analyses ?? []).length >= 2);

  const stats = await json('/api/stats');
  check('workspace stats aggregate runs', (stats.body?.completedAnalyses ?? 0) >= 2);

  const shell = await fetch(`${base}/projects/${projectId}/explorer`);
  check('SPA shell served for deep links', shell.ok && (shell.headers.get('content-type') ?? '').includes('text/html'));

  const removed = await fetch(`${base}/api/projects/${projectId}`, { method: 'DELETE' });
  check('project deletion works', removed.status === 204, `status ${removed.status}`);
}

try {
  await main();
} catch (err) {
  failures += 1;
  console.error('\nSmoke test crashed:', err);
} finally {
  fs.rmSync(sandbox, { recursive: true, force: true });
  console.log(`\n${failures === 0 ? 'All smoke checks passed.' : `${failures} check(s) failed.`}`);
  process.exit(failures === 0 ? 0 : 1);
}
