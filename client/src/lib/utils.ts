import type { FindingConfidence, Severity } from './types';

export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export function formatBytes(bytes: number, precise = false): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 || precise ? 0 : 1)} ${units[unit]}`;
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-GB').format(value);
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${seconds}s`;
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'unknown';
  const diff = Date.now() - then;
  const abs = Math.abs(diff);
  if (abs < 45_000) return diff >= 0 ? 'just now' : 'in a moment';
  const minutes = Math.round(abs / 60_000);
  if (minutes < 60) return diff >= 0 ? `${minutes}m ago` : `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return diff >= 0 ? `${hours}h ago` : `in ${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return diff >= 0 ? `${days}d ago` : `in ${days}d`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export const SEVERITY_STYLE: Record<Severity, { label: string; text: string; bg: string; border: string; dot: string; bar: string }> = {
  critical: { label: 'Critical', text: 'text-rose-300', bg: 'bg-rose-500/10', border: 'border-rose-500/30', dot: 'bg-rose-400', bar: 'bg-rose-400' },
  high: { label: 'High', text: 'text-orange-300', bg: 'bg-orange-500/10', border: 'border-orange-500/30', dot: 'bg-orange-400', bar: 'bg-orange-400' },
  medium: { label: 'Medium', text: 'text-yellow-300', bg: 'bg-yellow-500/10', border: 'border-yellow-500/30', dot: 'bg-yellow-400', bar: 'bg-yellow-400' },
  low: { label: 'Low', text: 'text-sky-300', bg: 'bg-sky-500/10', border: 'border-sky-500/30', dot: 'bg-sky-400', bar: 'bg-sky-400' },
  info: { label: 'Info', text: 'text-ink-300', bg: 'bg-ink-700/30', border: 'border-ink-600/50', dot: 'bg-ink-400', bar: 'bg-ink-400' },
};

export const CONFIDENCE_STYLE: Record<FindingConfidence, { label: string; className: string; description: string }> = {
  confirmed: {
    label: 'Confirmed',
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    description: 'Derived directly from static analysis of resolved imports and parsed syntax.',
  },
  heuristic: {
    label: 'Heuristic',
    className: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300',
    description: 'A pattern-based suggestion. Verify before acting — dynamic references cannot be seen statically.',
  },
};

export const RISK_STYLE: Record<'low' | 'moderate' | 'high' | 'critical', { text: string; bg: string; border: string; ring: string }> = {
  low: { text: 'text-emerald-300', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', ring: '#34d399' },
  moderate: { text: 'text-sky-300', bg: 'bg-sky-500/10', border: 'border-sky-500/30', ring: '#38bdf8' },
  high: { text: 'text-orange-300', bg: 'bg-orange-500/10', border: 'border-orange-500/30', ring: '#fb923c' },
  critical: { text: 'text-rose-300', bg: 'bg-rose-500/10', border: 'border-rose-500/30', ring: '#f43f5e' },
};

export function gradeColor(grade: string): string {
  switch (grade) {
    case 'A':
      return 'text-emerald-300';
    case 'B':
      return 'text-accent-300';
    case 'C':
      return 'text-yellow-300';
    case 'D':
      return 'text-orange-300';
    default:
      return 'text-rose-300';
  }
}

export function riskColor(score: number): string {
  if (score >= 75) return '#f43f5e';
  if (score >= 50) return '#fb923c';
  if (score >= 25) return '#38bdf8';
  return '#34d399';
}

export function languageColor(languageId: string, known?: Array<{ id: string; color: string }>): string {
  const hit = known?.find((l) => l.id === languageId);
  if (hit) return hit.color;
  const fallback: Record<string, string> = {
    typescript: '#3178c6',
    tsx: '#61dafb',
    javascript: '#f1e05a',
    jsx: '#f1e05a',
    python: '#3572A5',
    go: '#00ADD8',
    rust: '#dea584',
    java: '#b07219',
    css: '#563d7c',
    markdown: '#083fa1',
    json: '#cbcb41',
    yaml: '#cb171e',
    html: '#e34c26',
    shell: '#89e051',
  };
  return fallback[languageId] ?? '#8798b3';
}

export function truncatePath(path: string, max = 42): string {
  if (path.length <= max) return path;
  const parts = path.split('/');
  const file = parts[parts.length - 1];
  let out = file;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const candidate = `${parts[i]}/${out}`;
    if (candidate.length > max - 2) return `…/${out}`;
    out = candidate;
  }
  return out;
}

export function dirname(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '.' : path.slice(0, idx);
}

export function basename(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? path : path.slice(idx + 1);
}

export function extname(path: string): string {
  const base = basename(path);
  const idx = base.lastIndexOf('.');
  return idx <= 0 ? '' : base.slice(idx + 1).toLowerCase();
}

export function fileIcon(path: string): string {
  const ext = extname(path);
  const map: Record<string, string> = {
    ts: 'TS',
    tsx: 'TSX',
    js: 'JS',
    jsx: 'JSX',
    mjs: 'MJS',
    cjs: 'CJS',
    py: 'PY',
    go: 'GO',
    rs: 'RS',
    java: 'JV',
    json: '{}',
    md: 'MD',
    css: 'CSS',
    scss: 'SCSS',
    html: 'HT',
    yml: 'YML',
    yaml: 'YML',
    toml: 'TML',
    sql: 'SQL',
    sh: 'SH',
    svg: 'SVG',
    lock: 'LCK',
  };
  if (basename(path) === 'Dockerfile') return 'DK';
  return map[ext] ?? (ext ? ext.slice(0, 3).toUpperCase() : '·');
}

export function download(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      resolve();
    } catch (err) {
      reject(err);
    } finally {
      area.remove();
    }
  });
}

export function pluralise(count: number, singular: string, plural?: string): string {
  return `${count} ${count === 1 ? singular : plural ?? `${singular}s`}`;
}

/** Debounce helper for search inputs. */
export function debounce<T extends (...args: never[]) => void>(fn: T, wait = 250): (...args: Parameters<T>) => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return (...args: Parameters<T>) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}
