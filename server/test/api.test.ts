import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildServer } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLES = path.resolve(__dirname, '../../samples');

let app: Awaited<ReturnType<typeof buildServer>>['app'];
let dataDir: string;
let fixturesDir: string;
let projectId = '';
let analysisId = '';

async function waitForAnalysis(id: string, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await app.inject({ method: 'GET', url: `/api/analyses/${id}/progress` });
    const body = res.json() as { status: string };
    if (body.status === 'completed' || body.status === 'failed' || body.status === 'cancelled') return body;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`analysis ${id} did not finish in time`);
}

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repopilot-test-'));
  // The repo checkout itself is a denied import root, so import from a copy.
  fixturesDir = path.join(dataDir, 'fixtures');
  fs.mkdirSync(fixturesDir, { recursive: true });
  fs.cpSync(SAMPLES, fixturesDir, { recursive: true });
  const built = await buildServer({ dataDir, importRoots: [fixturesDir], serveClient: false });
  app = built.app;
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('health and metadata', () => {
  it('reports service health', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { status: string; database: string; treeSitter: boolean };
    expect(body.status).toBe('ok');
    expect(body.database).toBe('ok');
    expect(body.treeSitter).toBe(true);
  });

  it('exposes rules, profiles and capabilities', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/meta' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { rules: Array<{ id: string; title: string }>; profiles: unknown[]; capabilities: { parsedLanguages: string[] } };
    expect(body.rules.length).toBeGreaterThan(5);
    expect(body.rules.every((rule) => typeof rule.id === 'string' && typeof rule.title === 'string')).toBe(true);
    expect(body.profiles.length).toBeGreaterThan(0);
    expect(body.capabilities.parsedLanguages.join(' ')).toContain('TypeScript');
  });
});

describe('project import and analysis', () => {
  it('imports a local sample folder and analyzes it', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { sourceType: 'folder', folderPath: path.join(fixturesDir, 'sample-api'), name: 'sample-api' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { project: { id: string }; analysis: { id: string } };
    projectId = body.project.id;
    analysisId = body.analysis.id;
    expect(projectId).toBeTruthy();

    const progress = await waitForAnalysis(analysisId);
    expect(progress.status).toBe('completed');
  });

  it('returns the completed report with graph, architecture and quality data', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/analyses/${analysisId}` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { report: Record<string, any>; analysis: { status: string; qualityScore: number } };
    expect(body.analysis.status).toBe('completed');
    expect(body.report.files.length).toBe(20);
    expect(body.report.edges.length).toBe(22);
    expect(body.report.cycles.length).toBe(1);
    expect(body.report.quality.score).toBe(87);
    expect(body.report.quality.grade).toBe('B');
    expect(body.report.findings.length).toBe(14);
    // Confirmed static-analysis findings must be distinguishable from heuristics.
    expect(body.report.findings.filter((f: { confidence: string }) => f.confidence === 'confirmed').length).toBeGreaterThan(0);
    expect(body.report.findings.filter((f: { confidence: string }) => f.confidence === 'heuristic').length).toBeGreaterThan(0);
    expect(body.report.architecture.mermaid.folderGraph).toContain('flowchart');
    expect(body.report.timings.totalMs).toBeGreaterThan(0);
    expect(body.report.warnings).toBeInstanceOf(Array);
    expect(body.report.graph.likelyUnused.length).toBeGreaterThan(0);
  });

  it('lists analysis history for the project', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/analyses` });
    const body = res.json() as { analyses: Array<{ id: string; status: string }> };
    expect(body.analyses[0].id).toBe(analysisId);
    expect(body.analyses[0].status).toBe('completed');
  });

  it('serves file previews without executing code', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/file?path=src%2Fserver.js` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { content: string; path: string };
    expect(body.path).toBe('src/server.js');
    expect(body.content).toContain('fastify');
  });

  it('rejects path traversal on file previews', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/file?path=${encodeURIComponent('../../etc/passwd')}` });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('searches file contents across the snapshot', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/search?q=fastify` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { results: Array<{ path: string; line: number }> };
    expect(body.results.length).toBeGreaterThan(0);
    expect(body.results[0].path).toBeTruthy();
  });

  it('computes change impact for a module', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/analyses/${analysisId}/impact/${encodeURIComponent('src/services/userService.js')}` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { impact: { target: string; riskScore: number; directDependents: string[]; factors: unknown[] }; chains: unknown[] };
    expect(body.impact.target).toBe('src/services/userService.js');
    expect(body.impact.riskScore).toBeGreaterThanOrEqual(0);
    expect(body.impact.riskScore).toBeLessThanOrEqual(100);
    expect(body.impact.factors.length).toBeGreaterThan(0);
    expect(Array.isArray(body.chains)).toBe(true);
  });

  it('generates every documentation document', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/analyses/${analysisId}/documentation` });
    expect(res.statusCode).toBe(200);
    const { documentation } = res.json() as { documentation: Record<string, string> };
    for (const key of ['readme', 'architecture', 'modules', 'dependencies', 'onboarding', 'jsonReport']) {
      expect(documentation[key]).toBeTruthy();
    }
    expect(documentation.readme).toContain('#');
    expect(JSON.parse(documentation.jsonReport)).toBeTruthy();
  });

  it('exports mermaid diagrams and the raw JSON report', async () => {
    const mermaid = await app.inject({ method: 'GET', url: `/api/analyses/${analysisId}/export/mermaid` });
    expect(mermaid.statusCode).toBe(200);
    expect(mermaid.headers['content-type']).toContain('text/plain');
    expect(mermaid.body).toContain('flowchart');

    const json = await app.inject({ method: 'GET', url: `/api/analyses/${analysisId}/report.json` });
    expect(json.statusCode).toBe(200);
    expect(json.headers['content-disposition']).toContain('attachment');
    expect(JSON.parse(json.body).files.length).toBe(20);
  });

  it('filters findings by severity and confidence', async () => {
    const confirmed = await app.inject({ method: 'GET', url: `/api/analyses/${analysisId}/findings?confidence=confirmed` });
    const body = confirmed.json() as { findings: Array<{ confidence: string }> };
    expect(body.findings.length).toBeGreaterThan(0);
    expect(body.findings.every((finding) => finding.confidence === 'confirmed')).toBe(true);
  });

  it('updates project settings and re-runs analysis', async () => {
    const patch = await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}`, payload: { name: 'sample-api-renamed', settings: { ignore: ['dist/**'] } } });
    expect(patch.statusCode).toBe(200);
    const { project } = patch.json() as { project: { name: string; settings: { ignore: string[] } } };
    expect(project.name).toBe('sample-api-renamed');
    expect(project.settings.ignore).toContain('dist/**');

    const rerun = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/analyze`, payload: { profile: 'default' } });
    expect(rerun.statusCode).toBe(202);
    const { analysis: second } = rerun.json() as { analysis: { id: string } };
    const secondId = second.id;
    const progress = await waitForAnalysis(secondId);
    expect(progress.status).toBe('completed');

    const history = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/analyses` });
    expect((history.json() as { analyses: unknown[] }).analyses.length).toBe(2);
  });

  it('refuses folder imports outside the allowed roots', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/projects', payload: { sourceType: 'folder', folderPath: path.resolve(fixturesDir, '../../..') } });
    expect([400, 403]).toContain(res.statusCode);
  });

  it('never serves the server source tree as a project', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/projects', payload: { sourceType: 'folder', folderPath: path.resolve(__dirname, '..', 'src') } });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('deletes a project and its analyses', async () => {
    const res = await app.inject({ method: 'DELETE', url: `/api/projects/${projectId}` });
    expect(res.statusCode).toBe(204);
    const gone = await app.inject({ method: 'GET', url: `/api/projects/${projectId}` });
    expect(gone.statusCode).toBe(404);
  });
});

describe('zip import', () => {
  it('imports a zip archive and analyzes it', async () => {
    // Build a tiny zip in memory using the yazl-free approach: reuse a stored ZIP written by hand.
    const { createZipFixture } = await import('./zip-fixture.js');
    const buffer = await createZipFixture({
      'src/index.js': "const { add } = require('./math');\n\nconsole.log(add(1, 2));\n",
      'src/math.js': 'exports.add = (a, b) => a + b;\n',
      'README.md': '# zip fixture\n',
    });
    const boundary = '----repopilottestboundary';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="fixture.zip"\r\nContent-Type: application/zip\r\n\r\n`),
      buffer,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: 'POST',
      url: '/api/import/zip',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { projectId: string; analysisId: string; files: number };
    expect(body.files).toBe(3);
    const progress = await waitForAnalysis(body.analysisId);
    expect(progress.status).toBe('completed');

    const report = await app.inject({ method: 'GET', url: `/api/analyses/${body.analysisId}` });
    expect((report.json() as { report: { edges: unknown[] } }).report.edges.length).toBe(1);
  });

  it('applies an analysis profile to a zip import', async () => {
    const { createZipFixture } = await import('./zip-fixture.js');
    const buffer = await createZipFixture({
      'src/a.js': 'exports.a = 1;\n',
      'src/dup1.js': Array.from({ length: 8 }, (_, i) => `const value${i} = compute(${i});`).join('\n'),
      'src/dup2.js': Array.from({ length: 8 }, (_, i) => `const value${i} = compute(${i});`).join('\n'),
    });
    const boundary = '----repopilotprofilezip';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="profile.zip"\r\nContent-Type: application/zip\r\n\r\n`),
      buffer,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: 'POST',
      url: '/api/import/zip?profile=fast&name=profile-test',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { projectId: string; analysisId: string };
    await waitForAnalysis(body.analysisId);

    const project = (await app.inject({ method: 'GET', url: `/api/projects/${body.projectId}` })).json() as {
      project: { name: string; settings: { profile: string } };
    };
    expect(project.project.name).toBe('profile-test');
    expect(project.project.settings.profile).toBe('fast');

    const detail = (await app.inject({ method: 'GET', url: `/api/analyses/${body.analysisId}` })).json() as {
      analysis: { profile: string };
      report: { findings: Array<{ rule: string }>; quality: { rulesRun: number } };
    };
    expect(detail.analysis.profile).toBe('fast');
    // The fast profile disables duplicate detection and documentation rules.
    expect(detail.report.findings.some((finding) => finding.rule === 'duplicate-code')).toBe(false);
    expect(detail.report.quality.rulesRun).toBeLessThan(18);
  });

  it('rejects an unknown analysis profile on zip import', async () => {
    const boundary = '----repopilotbadprofile';
    const { createZipFixture } = await import('./zip-fixture.js');
    const buffer = await createZipFixture({ 'index.js': 'exports.x = 1;\n' });
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.zip"\r\nContent-Type: application/zip\r\n\r\n`),
      buffer,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: 'POST',
      url: '/api/import/zip?profile=does-not-exist',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe('unknown_profile');
  });

  it('rejects an archive containing path traversal', async () => {
    const { createZipFixture } = await import('./zip-fixture.js');
    const buffer = await createZipFixture({ '../../evil.js': 'console.log("nope");\n' });
    const boundary = '----repopilotbadzip';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="evil.zip"\r\nContent-Type: application/zip\r\n\r\n`),
      buffer,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: 'POST',
      url: '/api/import/zip',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(res.statusCode).toBe(422);
    expect((res.json() as { error: string }).error).toBe('unsafe_archive');
  });
});

describe('workspace endpoints', () => {
  it('lists profiles and creates a custom one', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/profiles' });
    expect((list.json() as { profiles: unknown[] }).profiles.length).toBeGreaterThan(0);

    const created = await app.inject({ method: 'POST', url: '/api/profiles', payload: { name: 'Strict CI', description: 'Skip duplicates', disabledRules: ['duplicate-code'] } });
    expect(created.statusCode).toBe(201);
    const profile = (created.json() as { profile: { id: string; name: string } }).profile;
    expect(profile.name).toBe('Strict CI');

    const removed = await app.inject({ method: 'DELETE', url: `/api/profiles/${profile.id}` });
    expect(removed.statusCode).toBe(204);
  });

  it('reports GitHub status without leaking credentials', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/github/status' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body).not.toHaveProperty('clientSecret');
    expect(body).toHaveProperty('oauthEnabled');
  });

  it('exposes workspace statistics', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { projects: number; analyses: number };
    expect(typeof body.projects).toBe('number');
    expect(typeof body.analyses).toBe('number');
  });
});
