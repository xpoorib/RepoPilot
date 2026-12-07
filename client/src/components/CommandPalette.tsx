import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cx } from '../lib/utils';
import type { Project } from '../lib/types';
import { Icon } from './AppShell';

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  group: string;
  keywords?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  projects: Project[];
  activeProjectId?: string;
  onToggleTheme?: () => void;
  extraActions?: PaletteAction[];
}

/** Simple subsequence scorer: rewards prefix and word-boundary matches. */
function score(text: string, query: string): number {
  if (!query) return 1;
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  if (lower === q) return 1000;
  if (lower.startsWith(q)) return 600;
  if (lower.includes(q)) return 400;
  let ti = 0;
  let matched = 0;
  for (const ch of q) {
    const found = lower.indexOf(ch, ti);
    if (found === -1) return 0;
    matched += 1;
    ti = found + 1;
  }
  return matched === q.length ? 100 : 0;
}

export function CommandPalette({ open, onClose, projects, activeProjectId, extraActions = [] }: CommandPaletteProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const active = projects.find((p) => p.id === activeProjectId);

  const actions = useMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      { id: 'go-projects', label: 'Go to projects', group: 'Navigation', hint: 'All imported repositories', run: () => navigate('/') },
      { id: 'go-activity', label: 'Go to activity', group: 'Navigation', run: () => navigate('/activity') },
      { id: 'go-settings', label: 'Go to settings', group: 'Navigation', run: () => navigate('/settings') },
      { id: 'import', label: 'Import a project', group: 'Actions', hint: 'ZIP, folder or GitHub', run: () => navigate('/import') },
    ];
    if (active) {
      const id = active.id;
      for (const [suffix, label] of [
        ['', 'Open project overview'],
        ['explorer', 'Explorer'],
        ['graph', 'Dependency graph'],
        ['architecture', 'Architecture'],
        ['quality', 'Quality report'],
        ['impact', 'Change impact'],
        ['docs', 'Documentation'],
        ['settings', 'Project settings'],
      ] as const) {
        base.push({
          id: `nav-${active.id}-${suffix || 'overview'}`,
          label: `Go to ${label}`,
          group: 'Current project',
          hint: active.name,
          run: () => navigate(`/projects/${id}${suffix ? `/${suffix}` : ''}`),
        });
      }
    }
    for (const project of projects) {
      base.push({
        id: `project-${project.id}`,
        label: project.name,
        hint: `${project.fileCount} files · ${project.sourceType}`,
        group: 'Projects',
        keywords: project.primaryLanguage ?? '',
        run: () => navigate(`/projects/${project.id}`),
      });
    }
    return [...base, ...extraActions];
  }, [projects, active, navigate, extraActions]);

  const results = useMemo(() => {
    const scored = actions
      .map((action) => ({ action, s: score(`${action.label} ${action.hint ?? ''} ${action.keywords ?? ''}`, query.trim()) }))
      .filter((r) => r.s > 0);
    scored.sort((a, b) => b.s - a.s);
    return scored.slice(0, 40).map((r) => r.action);
  }, [actions, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setIndex(0);
      const timer = setTimeout(() => inputRef.current?.focus(), 30);
      return () => clearTimeout(timer);
    }
  }, [open]);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setIndex((i) => Math.min(results.length - 1, i + 1));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setIndex((i) => Math.max(0, i - 1));
      } else if (event.key === 'Enter') {
        event.preventDefault();
        const chosen = results[index];
        if (chosen) {
          chosen.run();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, results, index, onClose]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  if (!open) return null;

  let lastGroup = '';
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-sm" onMouseDown={onClose} role="dialog" aria-modal="true" aria-label="Command palette">
      <div className="w-full max-w-xl animate-slide-up overflow-hidden rounded-xl border border-ink-700 bg-ink-900/95 shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-ink-800 px-4">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            className="h-12 flex-1 bg-transparent text-sm text-ink-100 placeholder-ink-500 outline-none"
            placeholder="Jump to a project, screen or action…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Command palette query"
          />
          <kbd className="kbd">esc</kbd>
        </div>
        <div ref={listRef} className="max-h-[52vh] overflow-y-auto py-1">
          {results.length === 0 && <p className="px-4 py-6 text-center text-xs text-ink-500">No matches. Try a project name or “graph”.</p>}
          {results.map((action, i) => {
            const showGroup = action.group !== lastGroup;
            lastGroup = action.group;
            return (
              <React.Fragment key={action.id}>
                {showGroup && <p className="px-4 pb-1 pt-2 text-[0.6rem] font-semibold uppercase tracking-widest text-ink-600">{action.group}</p>}
                <button
                  data-index={i}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => {
                    action.run();
                    onClose();
                  }}
                  className={cx('flex w-full items-center gap-3 px-4 py-2 text-left text-xs', i === index ? 'bg-accent-500/10 text-accent-100' : 'text-ink-300 hover:bg-ink-800/60')}
                >
                  <span className="flex-1 truncate">{action.label}</span>
                  {action.hint && <span className="truncate text-2xs text-ink-500">{action.hint}</span>}
                  {i === index && <kbd className="kbd">↵</kbd>}
                </button>
              </React.Fragment>
            );
          })}
        </div>
        <div className="flex items-center gap-3 border-t border-ink-800 px-4 py-2 text-[0.65rem] text-ink-500">
          <span className="flex items-center gap-1"><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> navigate</span>
          <span className="flex items-center gap-1"><kbd className="kbd">↵</kbd> open</span>
          <span className="ml-auto flex items-center gap-1"><kbd className="kbd">⌘</kbd><kbd className="kbd">K</kbd> toggle</span>
        </div>
      </div>
    </div>
  );
}
