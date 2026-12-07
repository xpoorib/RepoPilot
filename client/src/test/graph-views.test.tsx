import { describe, expect, it, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { WorkspaceProvider } from '../hooks/useWorkspace';
import { ChangeImpact } from '../views/ChangeImpact';
import { DependencyGraph } from '../views/DependencyGraph';
import { Architecture } from '../views/Architecture';
import type { ProjectOutletContext } from '../views/AnalysisGate';
import { analysis, meta, project, report } from './fixtures';

// Keep the graph and diagram libraries out of jsdom: we assert on our own text output.
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (id: string, source: string) => ({ svg: `<svg data-testid="mermaid-svg"><title>${source.slice(0, 20)}</title></svg>` })),
  },
}));

vi.mock('@xyflow/react', async () => {
  const React = await import('react');
  const passthrough = (name: string) => (props: Record<string, unknown>) =>
    React.createElement('div', { 'data-testid': name }, props.children as React.ReactNode);
  return {
    ReactFlowProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    ReactFlow: ({ nodes, edges, onNodeClick }: { nodes: Array<{ id: string }>; edges: Array<{ id: string }>; onNodeClick?: (e: unknown, n: unknown) => void }) =>
      React.createElement(
        'div',
        { 'data-testid': 'react-flow', 'data-nodes': nodes.length, 'data-edges': edges.length },
        nodes.map((node) =>
          React.createElement(
            'button',
            { key: node.id, 'data-node-id': node.id, onClick: () => onNodeClick?.({}, node) },
            node.id,
          ),
        ),
      ),
    Background: passthrough('rf-background'),
    Controls: passthrough('rf-controls'),
    MiniMap: passthrough('rf-minimap'),
    Handle: passthrough('rf-handle'),
    Position: { Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' },
    BackgroundVariant: { Dots: 'dots' },
    useReactFlow: () => ({ fitView: vi.fn(), setCenter: vi.fn(), getZoom: () => 1 }),
  };
});

const outletContext: ProjectOutletContext = {
  project,
  report,
  analysis: analysis as ProjectOutletContext['analysis'],
  reload: async () => undefined,
  startAnalysis: async () => undefined,
  refreshProject: async () => undefined,
  impactCache: { current: new Map() },
  docsCache: { current: null },
};

function mockApi(overrides: Record<string, unknown> = {}) {
  const handlers: Array<[RegExp, (url: string) => unknown]> = [
    [/\/api\/meta$/, () => meta],
    [/\/api\/projects$/, () => ({ projects: [project] })],
    [/\/api\/stats$/, () => ({ projects: 1, analyses: 3, completedAnalyses: 2, filesAnalyzed: 6, averageQuality: 87, findings: 4 })],
    [/\/api\/projects\/p1\/analyses$/, () => ({ analyses: [analysis] })],
    [/\/api\/projects\/p1$/, () => ({ project })],
    [/\/api\/projects\/p1\/file/, () => ({ path: 'src/server.js', content: 'const fastify = require("fastify");\n\nfunction buildServer() {\n  return fastify();\n}\n', size: 90 })],
    [/\/api\/projects\/p1\/search/, () => ({ query: 'fastify', results: [{ path: 'src/server.js', line: 1, preview: 'const fastify = require("fastify");', matchStart: 6, matchLength: 7 }], truncated: false, filesSearched: 6 })],
    [/\/api\/analyses\/a1\/impact\//, () => ({
      impact: {
        target: 'src/services/userService.js',
        directDependents: ['src/server.js', 'src/services/orderService.js'],
        indirectDependents: [],
        directDependencies: ['src/services/orderService.js'],
        transitiveDependencies: ['src/services/orderService.js'],
        relatedModules: ['src', 'src/services'],
        riskScore: 62,
        riskLevel: 'high',
        factors: [{ label: 'Direct dependents', detail: '2 files import this module', weight: 8 }],
      },
      findings: [],
      chains: [{ from: 'src/server.js', path: ['src/server.js', 'src/services/userService.js'] }],
      entryPoints: ['src/server.js'],
    })],
    [/\/api\/analyses\/a1\/documentation/, () => ({
      documentation: {
        readme: '# sample-api\n\nDetected stack: Fastify.\n\n## Getting started\n\n1. Install dependencies.',
        architecture: '# Architecture\n\n```mermaid\nflowchart LR\n  a --> b\n```',
        modules: '# Module reference\n\n## Directory summary',
        dependencies: '# Dependency report',
        onboarding: '# Onboarding guide\n\n## 1. Orientation',
        jsonReport: '{"generator":"RepoPilot"}',
      },
    })],
    [/\/api\/analyses\/a1$/, () => ({ analysis, progress: null, report })],
    [/\/api\/analyses\?limit=/, () => ({ analyses: [analysis] })],
    [/\/api\/profiles$/, () => ({ profiles: meta.profiles })],
    [/\/api\/github\/status$/, () => ({ oauthEnabled: false, connected: false, login: null, scopes: null })],
    [/\/api\/health$/, () => ({ status: 'ok', uptimeSeconds: 60, version: '1.0.0', treeSitter: true })],
    [/\/api\/fs\/list/, () => ({ path: '/home/user', parent: null, roots: ['/home/user'], entries: [{ name: 'demo', path: '/home/user/demo', isDirectory: true, hasPackageJson: true }] })],
    [/\/api\/analyses\/a1\/progress$/, () => ({ id: 'a1', status: 'completed', progress: null, error: null })],
  ];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [pattern, handler] of handlers) {
      if (pattern.test(url)) {
        if (overrides[pattern.source]) return { ok: true, status: 200, text: async () => JSON.stringify(overrides[pattern.source]) } as Response;
        return { ok: true, status: 200, text: async () => JSON.stringify(handler(url)) } as Response;
      }
    }
    return { ok: false, status: 404, text: async () => JSON.stringify({ message: `unmocked ${url}` }) } as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function wrap(view: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <WorkspaceProvider>
        <Routes>
          <Route path="/" element={<Outlet context={outletContext} />}>
            <Route index element={view} />
          </Route>
          <Route path="*" element={view} />
        </Routes>
      </WorkspaceProvider>
    </MemoryRouter>,
  );
}


beforeEach(() => {
  mockApi();
});

describe('dependency graph', () => {
  it('renders nodes, cycles and unused modules', async () => {
    wrap(<DependencyGraph />);
    expect(await screen.findByTestId('react-flow')).toBeTruthy();
    expect(screen.getByText(/circular dependencies/i)).toBeTruthy();
    expect(screen.getAllByText(/userService\.js/).length).toBeGreaterThan(0);
    expect(screen.getByText(/likely unused modules/i)).toBeTruthy();
  });
});

describe('architecture', () => {
  it('renders the mermaid diagram and matrix', async () => {
    wrap(<Architecture />);
    expect(await screen.findByText(/project architecture/i)).toBeTruthy();
    await waitFor(() => expect(screen.getAllByTestId('mermaid-svg').length).toBeGreaterThan(0));
    expect(screen.getByText(/dependency matrix/i)).toBeTruthy();
    expect(screen.getAllByText(/entry points/i).length).toBeGreaterThan(0);
  });
});

describe('change impact', () => {
  it('computes impact for a hub and shows the risk score', async () => {
    wrap(<ChangeImpact />);
    expect(await screen.findByText(/risk factors/i)).toBeTruthy();
    expect(screen.getByText('62')).toBeTruthy();
    expect(screen.getByText(/direct dependents \(2\)/i)).toBeTruthy();
    expect(screen.getByText(/affected components/i)).toBeTruthy();
  });
});
