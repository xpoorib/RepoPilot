import { describe, expect, it, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { WorkspaceProvider } from '../hooks/useWorkspace';
import { AppShell } from '../components/AppShell';
import { CommandPalette } from '../components/CommandPalette';
import { analysis, meta, project } from './fixtures';

function mockApi() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes('/api/meta')
        ? meta
        : url.includes('/api/stats')
          ? { projects: 1, analyses: 2, completedAnalyses: 2, filesAnalyzed: 6, averageQuality: 90, findings: 3 }
          : url.includes('/api/analyses')
            ? { analyses: [analysis] }
            : url.includes('/api/projects')
              ? { projects: [project] }
              : {};
      return { ok: true, status: 200, text: async () => JSON.stringify(body) } as Response;
    }),
  );
}

const shellContent = (
  <MemoryRouter>
    <AppShell meta={meta} projects={[project]} activeAnalysis={null} onOpenPalette={() => undefined} onRefreshProjects={() => undefined}>
      <div>view body</div>
    </AppShell>
  </MemoryRouter>
);

describe('app shell', () => {
  beforeEach(() => mockApi());

  it('shows navigation, engine status and recent runs', async () => {
    render(<WorkspaceProvider>{shellContent}</WorkspaceProvider>);
    expect(await screen.findByText('view body')).toBeTruthy();
    expect(screen.getByRole('link', { name: /projects/i })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText(/sample-api/).length).toBeGreaterThan(0));
  });

  it('collapses and expands the sidebar', async () => {
    render(<WorkspaceProvider>{shellContent}</WorkspaceProvider>);
    const toggle = await screen.findByRole('button', { name: /toggle sidebar/i });
    fireEvent.click(toggle);
    expect(screen.getByText('view body')).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.getByRole('link', { name: /projects/i })).toBeTruthy();
  });
});

describe('command palette', () => {
  beforeEach(() => mockApi());

  it('filters actions as you type and runs the highlighted one', async () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <CommandPalette open onClose={onClose} projects={[project]} activeProjectId={project.id} extraActions={[]} />
      </MemoryRouter>,
    );
    const input = await screen.findByLabelText(/command palette query/i);
    fireEvent.change(input, { target: { value: 'quality' } });
    await waitFor(() => expect(screen.getByText(/quality report/i)).toBeTruthy());
    expect(screen.queryByText(/import a project/i)).toBeFalsy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onClose).toHaveBeenCalled();
  });

  it('lists project-specific actions for the active project', async () => {
    render(
      <MemoryRouter>
        <CommandPalette open onClose={() => undefined} projects={[project]} activeProjectId={project.id} extraActions={[]} />
      </MemoryRouter>,
    );
    expect(await screen.findAllByText(/dependency graph/i)).toBeTruthy();
    expect(screen.getAllByText(/change impact/i).length).toBeGreaterThan(0);
  });
});
