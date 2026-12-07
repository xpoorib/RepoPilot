import { useState } from 'react';
import { DEFAULT_SETTINGS } from '@/lib/constants';
import type { Settings } from '@/types/settings';

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const update = (next: Settings) => setSettings(next);
  return { settings, update };
}
