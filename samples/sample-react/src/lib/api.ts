import { normalizeProject } from '@/lib/normalize';
import type { Project } from '@/types/project';

// In the sample this simulates a fetch; the real app reads from the RepoPilot server.
export async function loadProjects(): Promise<Project[]> {
  const response = await fetch('/api/projects');
  if (!response.ok) return [];
  const payload = (await response.json()) as { projects: unknown[] };
  return payload.projects.map((raw) => normalizeProject(raw as Record<string, unknown>));
}
