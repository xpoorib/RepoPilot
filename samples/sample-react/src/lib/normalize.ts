import type { Project } from '@/types/project';
import { formatBytes } from '@/lib/format';

export function normalizeProject(raw: Record<string, unknown>): Project {
  const files = Number(raw.files ?? 0);
  return {
    id: String(raw.id ?? crypto.randomUUID()),
    name: String(raw.name ?? 'Untitled'),
    files,
    modules: Number(raw.modules ?? 0),
    findings: Number(raw.findings ?? 0),
    bytes: Number(raw.bytes ?? 0),
    active: Boolean(raw.active),
    children: [],
    sizeLabel: formatBytes(Number(raw.bytes ?? 0)),
  };
}
