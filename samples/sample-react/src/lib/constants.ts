import type { Settings } from '@/types/settings';

export const DEFAULT_SETTINGS: Settings = {
  exclude: ['node_modules', 'dist'],
  maxFileSizeMb: 1.5,
  followDynamicImports: true,
};

export const LANGUAGE_COLORS: Record<string, string> = {
  typescript: '#3178c6',
  python: '#3572A5',
  go: '#00ADD8',
};
