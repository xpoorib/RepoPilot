import { cx } from '../lib/utils';

export function Toast({ toast }: { toast: { message: string; tone: 'info' | 'success' | 'error' } | null }) {
  if (!toast) return null;
  const tone = {
    info: 'border-ink-600 bg-ink-850 text-ink-100',
    success: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
    error: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  }[toast.tone];
  return (
    <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 animate-slide-up" role="status" aria-live="polite">
      <div className={cx('pointer-events-auto flex items-center gap-2 rounded-lg border px-4 py-2.5 text-xs shadow-2xl backdrop-blur', tone)}>
        <span className="h-1.5 w-1.5 rounded-full bg-current" />
        {toast.message}
      </div>
    </div>
  );
}
