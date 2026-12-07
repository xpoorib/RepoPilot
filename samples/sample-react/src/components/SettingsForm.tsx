import { useState } from 'react';
import { validateSettings } from '@/lib/validation';
import type { Settings } from '@/types/settings';

export function SettingsForm({ value, onChange }: { value: Settings; onChange: (next: Settings) => void }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const result = validateSettings(draft);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    onChange(result.value);
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block text-sm">
        Excluded paths
        <input
          className="mt-1 w-full rounded bg-slate-900 p-2 font-mono text-xs"
          value={draft.exclude.join(', ')}
          onChange={(e) => setDraft({ ...draft, exclude: e.target.value.split(',').map((s) => s.trim()) })}
        />
      </label>
      {error && <p className="text-sm text-rose-400">{error}</p>}
      <button type="submit" className="rounded bg-teal-600 px-4 py-2 text-sm">Save</button>
    </form>
  );
}
