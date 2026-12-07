import { formatBytes } from '@/lib/format';
import type { Project } from '@/types/project';

export interface ProjectCardProps {
  project: Project;
}

export function ProjectCard({ project }: ProjectCardProps) {
  return (
    <article className="rounded-lg border border-slate-800 bg-slate-900 p-4">
      <h3 className="font-medium">{project.name}</h3>
      <p className="text-sm text-slate-400">
        {project.files} files · {formatBytes(project.bytes)}
      </p>
    </article>
  );
}
