import { DEFAULT_SETTINGS } from '@/lib/constants';

// This module is never imported: RepoPilot should list it as potentially unused.
export function legacySettings() {
  return { ...DEFAULT_SETTINGS, legacy: true };
}
