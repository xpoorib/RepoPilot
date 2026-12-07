import { useMemo, useState } from 'react';
import { DashboardPage } from '@/pages/DashboardPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { useProjects } from '@/hooks/useProjects';

type Route = 'dashboard' | 'settings';

export function App() {
  const [route, setRoute] = useState<Route>('dashboard');
  const projects = useProjects();

  const activeProject = useMemo(() => projects.find((p) => p.active) ?? projects[0], [projects]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <header className="flex items-center gap-4 border-b border-slate-800 px-6 py-3">
        <h1 className="text-lg font-semibold">RepoPilot Sample</h1>
        <nav className="ml-auto flex gap-2">
          <button onClick={() => setRoute('dashboard')} className="rounded px-3 py-1 hover:bg-slate-800">Dashboard</button>
          <button onClick={() => setRoute('settings')} className="rounded px-3 py-1 hover:bg-slate-800">Settings</button>
        </nav>
      </header>
      <main className="flex-1 p-6">
        {route === 'dashboard' ? <DashboardPage project={activeProject} /> : <SettingsPage />}
      </main>
    </div>
  );
}
