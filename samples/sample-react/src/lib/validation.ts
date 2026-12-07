import type { Settings } from '@/types/settings';

export function validateSettings(input: Settings): { ok: true; value: Settings } | { ok: false; error: string } {
  if (input.exclude.some((p) => p.includes('..'))) {
    return { ok: false, error: 'Exclusion rules cannot contain ".."' };
  }
  if (input.maxFileSizeMb <= 0) {
    return { ok: false, error: 'Max file size must be positive' };
  }
  return { ok: true, value: input };
}

// Unused in the sample: exercises the unused-export heuristic.
export function normaliseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}
