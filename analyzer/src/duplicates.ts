/**
 * Normalised duplicate-block detection.
 *
 * Lines are normalised (trimmed, identifier/literal folding, comment stripping)
 * and hashed into windows. Windows that occur in more than one place form
 * candidate blocks, which are then grown line by line. This is a lightweight
 * clone detector: it reliably finds copy/paste style duplication and does not
 * claim semantic equivalence.
 */

export interface DuplicateBlock {
  a: { file: string; start: number; end: number };
  b: { file: string; start: number; end: number };
  lines: number;
  similarity: number;
  snippet: string;
}

export interface DuplicateResult {
  blocks: DuplicateBlock[];
  duplicatedLines: number;
  totalLines: number;
}

const WINDOW = 6;
const isTestFile = (p: string) => /(^|\/)(__tests__|tests?|spec|e2e)(\/|$)|\.(test|spec)\.[a-z]+$/i.test(p);
const MIN_LINES = 6;

/** Lines that carry no real logic should not seed a duplicate block. */
const TRIVIAL = /^(?:[{}()\[\];,]*|\/\/.*|\/\*.*\*\/|\*.*|#.*|import .*|from .* import .*|use .*|package .*|<\/?[a-z][^>]*>;?)?$/i;

export function normalizeLine(line: string, language: string): string | null {
  let text = line.trim();
  if (!text) return null;
  if (/^(\/\/|#(?!\{)|--\s|\/\*|\*\/|\* )/.test(text)) return null;
  if (TRIVIAL.test(text)) return null;
  // Strip trailing comments conservatively (do not touch URLs).
  if (language !== 'python') {
    const idx = text.indexOf('//');
    if (idx > 0 && !text.slice(idx).includes('http')) text = text.slice(0, idx).trim();
  }
  if (!text) return null;

  text = text
    .replace(/'(?:[^'\\]|\\.)*'/g, "'S'")
    .replace(/"(?:[^"\\]|\\.)*"/g, '"S"')
    .replace(/`(?:[^`\\]|\\.)*`/g, '`S`')
    .replace(/\b\d+(\.\d+)?\b/g, 'N')
    .replace(/\s+/g, ' ');

  // Fold multi-character identifiers to a stable token so renames still match.
  text = text.replace(/\b[A-Za-z_$][A-Za-z0-9_$]*\b/g, (word) => {
    if (/^(if|else|for|while|return|const|let|var|function|class|new|await|async|import|export|from|def|self|this|true|false|null|None|True|False|try|catch|except|finally|switch|case|break|continue|in|of|not|and|or|is|with|as|yield|raise|pass|lambda|public|private|protected|static|void|int|string|bool|type|interface|extends|implements)$/.test(word)) {
      return word;
    }
    return 'ID';
  });
  return text;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface DuplicateInput {
  path: string;
  content: string;
  language: string;
}

export function findDuplicates(inputs: DuplicateInput[], opts: { minLines?: number; window?: number; maxBlocks?: number } = {}): DuplicateResult {
  const window = opts.window ?? WINDOW;
  const minLines = opts.minLines ?? MIN_LINES;
  const maxBlocks = opts.maxBlocks ?? 40;

  const perFile: Array<{ path: string; lines: string[] }> = [];
  const buckets = new Map<number, Array<{ file: string; line: number }>>();
  let totalLines = 0;

  for (const input of inputs) {
    const raw = input.content.split('\n');
    totalLines += raw.length;
    const norm: Array<string | null> = raw.map((l) => normalizeLine(l, input.language));
    // Trivial lines are replaced with a sentinel so windows keep their line numbers and
    // structural lines (braces) can still participate in a match.
    perFile.push({ path: input.path, lines: norm.map((l) => l ?? '\u0000') });
    for (let i = 0; i + window <= norm.length; i += 1) {
      const slice = norm.slice(i, i + window);
      const meaningful = slice.filter((l) => l && l !== '\u0000').length;
      // Windows dominated by blank lines, braces or other trivia carry no signal.
      if (meaningful < Math.max(3, Math.ceil(window * 0.5))) continue;
      const key = hashString(slice.map((l) => l ?? '').join('\n'));
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push({ file: input.path, line: i });
    }
  }

  const fileLines = new Map(perFile.map((f) => [f.path, f.lines]));
  const reported = new Set<string>();
  const covered = new Map<string, Set<number>>();
  const coverage = (file: string) => {
    let set = covered.get(file);
    if (!set) {
      set = new Set<number>();
      covered.set(file, set);
    }
    return set;
  };
  const overlapRatio = (file: string, start: number, end: number) => {
    const set = coverage(file);
    if (set.size === 0) return 0;
    let hits = 0;
    for (let i = start; i <= end; i += 1) if (set.has(i)) hits += 1;
    return hits / Math.max(1, end - start + 1);
  };
  const blocks: DuplicateBlock[] = [];

  const bucketEntries = [...buckets.entries()]
    .filter(([, list]) => list.length > 1 && list.length < 200)
    .sort((a, b) => b[1].length - a[1].length);

  for (const [, occurrences] of bucketEntries) {
    if (blocks.length >= maxBlocks) break;
    for (let a = 0; a < occurrences.length && blocks.length < maxBlocks; a += 1) {
      for (let b = a + 1; b < occurrences.length && blocks.length < maxBlocks; b += 1) {
        const first = occurrences[a];
        const second = occurrences[b];
        if (first.file === second.file && Math.abs(first.line - second.line) < minLines) continue;
        if (isTestFile(first.file) !== isTestFile(second.file)) continue;
        if (isTestFile(first.file) && isTestFile(second.file) && first.file !== second.file) continue;
        const key = `${first.file}:${first.line}|${second.file}:${second.line}`;
        if (reported.has(key)) continue;

        const linesA = fileLines.get(first.file)!;
        const linesB = fileLines.get(second.file)!;
        let length = window;
        while (
          first.line + length + 1 < linesA.length &&
          second.line + length + 1 < linesB.length &&
          (linesA[first.line + length] ?? '') === (linesB[second.line + length] ?? '')
        ) {
          length += 1;
        }
        // Trim leading/trailing trivial lines.
        let startOffset = 0;
        while (startOffset < length && (linesA[first.line + startOffset] === '\u0000' || linesB[second.line + startOffset] === '\u0000')) startOffset += 1;
        const effective = length - startOffset;
        if (effective < minLines) continue;

        const startA = first.line + 1 + startOffset;
        const startB = second.line + 1 + startOffset;
        const endA = startA + effective - 1;
        const endB = startB + effective - 1;
        // Skip blocks that mostly restate duplication we have already reported.
        if (overlapRatio(first.file, startA, endA) > 0.5 && overlapRatio(second.file, startB, endB) > 0.5) continue;
        for (let i = startA; i <= endA; i += 1) coverage(first.file).add(i);
        for (let i = startB; i <= endB; i += 1) coverage(second.file).add(i);
        reported.add(key);
        blocks.push({
          a: { file: first.file, start: startA, end: startA + effective - 1 },
          b: { file: second.file, start: startB, end: startB + effective - 1 },
          lines: effective,
          similarity: 1,
          snippet: linesA.slice(startA - 1, startA - 1 + Math.min(6, effective)).join('\n'),
        });
      }
    }
  }

  const duplicatedLines = blocks.reduce((sum, b) => sum + b.lines * 2, 0);
  return {
    blocks: blocks.sort((x, y) => y.lines - x.lines),
    duplicatedLines,
    totalLines,
  };
}
