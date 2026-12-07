import { ProjectCard } from '@/components/ProjectCard';
import { StatGrid } from '@/components/StatGrid';
import { EmptyState } from '@/components/EmptyState';
import type { Project } from '@/types/project';

interface DashboardPageProps {
  project?: Project;
}

export function DashboardPage({ project }: DashboardPageProps) {
  if (!project) {
    return <EmptyState title="No projects yet" description="Import a repository to begin." />;
  }

  return (
    <section className="space-y-6">
      <StatGrid
        stats={[
          { label: 'Files', value: project.files },
          { label: 'Modules', value: project.modules },
          { label: 'Issues', value: project.findings },
        ]}
      />
      <div className="grid gap-4 md:grid-cols-2">
        {project.children.map((child) => (
          <ProjectCard key={child.id} project={child} />
        ))}
      </div>
    </section>
  );
}
