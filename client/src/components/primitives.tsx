import React from 'react';
import { cx, SEVERITY_STYLE, CONFIDENCE_STYLE, RISK_STYLE } from '../lib/utils';
import type { FindingConfidence, Severity } from '../lib/types';

/** Small, dependency-free UI primitives shared by every screen. */

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg className={cx('animate-spin', className)} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Badge({ children, className, tone = 'default' }: { children: React.ReactNode; className?: string; tone?: 'default' | 'accent' | 'success' | 'warning' | 'danger' | 'muted' }) {
  const tones: Record<string, string> = {
    default: 'border-ink-700 bg-ink-800/70 text-ink-200',
    accent: 'border-accent-500/30 bg-accent-500/10 text-accent-200',
    success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    warning: 'border-yellow-500/30 bg-yellow-500/10 text-yellow-200',
    danger: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
    muted: 'border-ink-700/60 bg-ink-850/60 text-ink-400',
  };
  return <span className={cx('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-2xs font-medium', tones[tone], className)}>{children}</span>;
}

export function SeverityBadge({ severity, compact = false }: { severity: Severity; compact?: boolean }) {
  const style = SEVERITY_STYLE[severity];
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-2xs font-semibold uppercase tracking-wide', style.border, style.bg, style.text)}>
      <span className={cx('h-1.5 w-1.5 rounded-full', style.dot)} />
      {compact ? severity.slice(0, 4) : style.label}
    </span>
  );
}

export function ConfidenceBadge({ confidence, withHint = false }: { confidence: FindingConfidence; withHint?: boolean }) {
  const style = CONFIDENCE_STYLE[confidence];
  return (
    <span
      className={cx('inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-2xs font-medium', style.className)}
      title={withHint ? style.description : undefined}
    >
      {confidence === 'confirmed' ? (
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="2" />
        </svg>
      )}
      {style.label}
    </span>
  );
}

export function RiskPill({ level }: { level: 'low' | 'moderate' | 'high' | 'critical' }) {
  const style = RISK_STYLE[level];
  return <span className={cx('inline-flex items-center rounded-full border px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wide', style.border, style.bg, style.text)}>{level}</span>;
}

export function StatCard({
  label,
  value,
  hint,
  accent,
  icon,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  accent?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="panel relative overflow-hidden p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="stat-label">{label}</p>
        {icon ? <span className="text-ink-500">{icon}</span> : null}
      </div>
      <p className="stat-value mt-1.5" style={accent ? { color: accent } : undefined}>
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-ink-400">{hint}</p> : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-ink-700/70 bg-ink-900/40 px-6 py-14 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-ink-700 bg-ink-850 text-ink-400">{icon ?? <span className="text-lg">◎</span>}</div>
      <p className="text-sm font-semibold text-ink-100">{title}</p>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-ink-400">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ProgressBar({ value, max = 100, color = '#1fdfc4', height = 6, className }: { value: number; max?: number; color?: string; height?: number; className?: string }) {
  const pct = max <= 0 ? 0 : Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <div className={cx('w-full overflow-hidden rounded-full bg-ink-800', className)} style={{ height }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full transition-[width] duration-500 ease-out" style={{ width: `${pct}%`, backgroundColor: color }} />
    </div>
  );
}

export function ScoreRing({ score, grade, size = 96 }: { score: number; grade: string; size?: number }) {
  const radius = size / 2 - 6;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.min(100, Math.max(0, score)) / 100);
  const color = score >= 90 ? '#34d399' : score >= 78 ? '#1fdfc4' : score >= 65 ? '#facc15' : score >= 50 ? '#fb923c' : '#f43f5e';
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} stroke="#1e2a3d" strokeWidth="7" fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth="7"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 700ms cubic-bezier(0.16,1,0.3,1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono text-xl font-semibold" style={{ color }}>
          {score}
        </span>
        <span className="text-2xs uppercase tracking-widest text-ink-400">{grade}</span>
      </div>
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
  className,
}: {
  tabs: Array<{ id: T; label: string; count?: number }>;
  active: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div className={cx('flex items-center gap-1 overflow-x-auto rounded-lg border border-ink-700/60 bg-ink-900/60 p-1', className)} role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          role="tab"
          aria-selected={active === tab.id}
          onClick={() => onChange(tab.id)}
          className={cx(
            'shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            active === tab.id ? 'bg-ink-700/80 text-ink-50 shadow-sm' : 'text-ink-400 hover:bg-ink-800/60 hover:text-ink-200',
          )}
        >
          {tab.label}
          {tab.count !== undefined ? <span className="ml-1.5 font-mono text-2xs text-ink-500">{tab.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Tooltip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="group relative inline-flex">
      {children}
      <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 w-56 -translate-x-1/2 rounded-lg border border-ink-700 bg-ink-900 px-2.5 py-1.5 text-2xs leading-relaxed text-ink-200 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
        {label}
      </span>
    </span>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <button
      className="btn btn-ghost px-2 py-1 text-2xs"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-md bg-ink-800/70', className)} />;
}

export function SectionHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-sm font-semibold tracking-tight text-ink-100">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs text-ink-400">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
