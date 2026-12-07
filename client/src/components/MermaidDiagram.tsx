import React, { useEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';
import { cx } from '../lib/utils';
import { Spinner, CopyButton } from './primitives';

let initialised = false;
function ensureInit() {
  if (initialised) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
    flowchart: { curve: 'basis', htmlLabels: true, padding: 12, nodeSpacing: 26, rankSpacing: 56 },
    themeVariables: {
      darkMode: true,
      background: '#0b111c',
      primaryColor: '#131c2c',
      primaryTextColor: '#dbe3ee',
      primaryBorderColor: '#2a3a52',
      lineColor: '#3b4f6d',
      secondaryColor: '#0f1624',
      tertiaryColor: '#0f1624',
      fontSize: '12px',
      edgeLabelBackground: '#0b111c',
      clusterBkg: '#0f1624',
      clusterBorder: '#1e2a3d',
    },
  });
  initialised = true;
}

/**
 * Renders mermaid source with strict security settings (labels are sanitised by
 * mermaid itself; HTML in node labels is intentionally limited to <br/> and <small>).
 */
export function MermaidDiagram({ source, className, maxHeight = 520 }: { source: string; className?: string; maxHeight?: number }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const idRef = useRef(`mmd-${Math.random().toString(36).slice(2, 9)}`);
  const [state, setState] = useState<'idle' | 'rendering' | 'ready' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    ensureInit();
    setState('rendering');
    setError(null);
    (async () => {
      try {
        const { svg } = await mermaid.render(idRef.current, source.trim());
        if (cancelled) return;
        if (hostRef.current) hostRef.current.innerHTML = svg;
        // Make the SVG responsive and remove fixed heights mermaid sets.
        const svgEl = hostRef.current?.querySelector('svg');
        if (svgEl) {
          svgEl.removeAttribute('height');
          svgEl.style.maxWidth = '100%';
          svgEl.style.height = 'auto';
        }
        setState('ready');
      } catch (err) {
        if (!cancelled) {
          setError((err as Error).message);
          setState('error');
          document.getElementById(`d${idRef.current}`)?.remove();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [source]);

  return (
    <div className={cx('relative', className)}>
      <div className="absolute right-1 top-1 z-10 opacity-70 hover:opacity-100">
        <CopyButton text={source} label="Copy mermaid" />
      </div>
      {state === 'rendering' && (
        <div className="flex h-32 items-center justify-center gap-2 text-2xs text-ink-500">
          <Spinner size={14} /> rendering diagram…
        </div>
      )}
      {state === 'error' && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
          <p className="text-2xs font-medium text-rose-200">Diagram could not be rendered</p>
          <p className="mt-1 font-mono text-[0.65rem] text-rose-300/80">{error}</p>
          <pre className="mt-2 max-h-40 overflow-auto rounded bg-ink-950/80 p-2 font-mono text-[0.6rem] text-ink-400">{source}</pre>
        </div>
      )}
      <div ref={hostRef} className="mermaid-host overflow-auto" style={{ maxHeight, display: state === 'ready' ? 'block' : 'none' }} />
    </div>
  );
}
