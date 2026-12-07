import React, { useMemo } from 'react';

/**
 * Minimal, dependency-free Markdown renderer for generated documents.
 * Supports headings, paragraphs, lists, tables, fenced code, inline code,
 * bold/italic and links. All text is escaped, so generated content is inert.
 */

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code class="rounded bg-ink-800/80 px-1 py-0.5 font-mono text-[0.85em] text-accent-200">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-ink-100">$1</strong>')
    .replace(/(^|\s)\*([^*\s][^*]*)\*/g, '$1<em class="italic text-ink-200">$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a class="text-accent-300 underline decoration-accent-500/40 hover:text-accent-200" href="$2" target="_blank" rel="noreferrer noopener">$1</a>');
}

interface Block {
  type: 'heading' | 'paragraph' | 'list' | 'ordered' | 'code' | 'table' | 'hr' | 'quote';
  level?: number;
  content: string;
  items?: string[];
  rows?: string[][];
  language?: string;
}

function parse(markdown: string): Block[] {
  const lines = markdown.split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    if (line.startsWith('```')) {
      const language = line.slice(3).trim();
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith('```')) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({ type: 'code', content: body.join('\n'), language });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, content: heading[2] });
      i += 1;
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      blocks.push({ type: 'hr', content: '' });
      i += 1;
      continue;
    }
    if (line.trim().startsWith('>')) {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        body.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', content: body.join(' ') });
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && (/^\s*[-*+]\s+/.test(lines[i]) || (lines[i].startsWith('  ') && items.length > 0 && lines[i].trim()))) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, '').trim());
        i += 1;
      }
      blocks.push({ type: 'list', content: '', items });
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && (/^\s*\d+\.\s+/.test(lines[i]) || (lines[i].startsWith('  ') && items.length > 0 && lines[i].trim()))) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, '').trim());
        i += 1;
      }
      blocks.push({ type: 'ordered', content: '', items });
      continue;
    }
    if (line.trim().startsWith('|') && lines[i + 1]?.includes('---')) {
      const rows: string[][] = [];
      const split = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
      rows.push(split(line));
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(split(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', content: '', rows });
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*[-*+]\s|\s*\d+\.\s)/.test(lines[i])) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', content: paragraph.join(' ') });
  }
  return blocks;
}

export function MarkdownView({ markdown, className }: { markdown: string; className?: string }) {
  const blocks = useMemo(() => parse(markdown), [markdown]);
  return (
    <div className={className}>
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading': {
            const sizes: Record<number, string> = {
              1: 'text-xl font-semibold mt-1 mb-3',
              2: 'text-base font-semibold mt-5 mb-2',
              3: 'text-sm font-semibold mt-4 mb-1.5',
              4: 'text-xs font-semibold mt-3 mb-1',
              5: 'text-xs font-medium mt-2 mb-1',
              6: 'text-2xs font-medium uppercase tracking-wider mt-2 mb-1',
            };
            const Tag = (`h${Math.min(6, block.level ?? 1)}`) as 'h1';
            return <Tag key={index} className={`${sizes[block.level ?? 1]} text-ink-50`} dangerouslySetInnerHTML={{ __html: inline(block.content) }} />;
          }
          case 'paragraph':
            return <p key={index} className="mb-2 text-xs leading-relaxed text-ink-300" dangerouslySetInnerHTML={{ __html: inline(block.content) }} />;
          case 'list':
            return (
              <ul key={index} className="mb-2 list-disc space-y-0.5 pl-5 text-xs leading-relaxed text-ink-300">
                {block.items?.map((item, itemIndex) => <li key={itemIndex} dangerouslySetInnerHTML={{ __html: inline(item) }} />)}
              </ul>
            );
          case 'ordered':
            return (
              <ol key={index} className="mb-2 list-decimal space-y-0.5 pl-5 text-xs leading-relaxed text-ink-300">
                {block.items?.map((item, itemIndex) => <li key={itemIndex} dangerouslySetInnerHTML={{ __html: inline(item) }} />)}
              </ol>
            );
          case 'code':
            return (
              <pre key={index} className="code-block mb-3">
                <code>{block.content}</code>
              </pre>
            );
          case 'table':
            return (
              <div key={index} className="mb-3 overflow-x-auto">
                <table className="table-base">
                  <thead>
                    <tr>
                      {block.rows?.[0]?.map((cell, cellIndex) => (
                        <th key={cellIndex} dangerouslySetInnerHTML={{ __html: inline(cell) }} />
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows?.slice(1).map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {row.map((cell, cellIndex) => (
                          <td key={cellIndex} className="text-2xs" dangerouslySetInnerHTML={{ __html: inline(cell) }} />
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'hr':
            return <hr key={index} className="my-3 border-ink-800" />;
          case 'quote':
            return (
              <blockquote key={index} className="mb-2 border-l-2 border-accent-500/40 bg-ink-900/40 py-1 pl-3 text-xs italic text-ink-400" dangerouslySetInnerHTML={{ __html: inline(block.content) }} />
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
