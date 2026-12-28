import { createCrazyGamesAdapter, loadCrazyGamesSdk } from './crazygames.ts';
import { createLocalAdapter } from './local.ts';
import type { PlatformAdapter } from './types.ts';

/** An American site: one language, US spelling (the texts already use it). */
export const ENGLISH_ONLY = import.meta.env.VITE_PLATFORM === 'coolmath';

// Vite inlines VITE_PLATFORM, so each build keeps only its own adapter.
export function createPlatform(showFakeAd: (kind: 'rewarded' | 'midgame') => Promise<void>): PlatformAdapter {
  const openStorage = () => localStorage;
  if (import.meta.env.VITE_PLATFORM === 'crazygames') {
    const launch = import.meta.env.VITE_CRAZYGAMES_LAUNCH === 'full' ? 'full' : 'basic';
    return createCrazyGamesAdapter({ launch, openStorage, loadSdk: loadCrazyGamesSdk });
  }
  // Coolmath Games hosts the plain build: no portal SDK, no simulated ads.
  if (ENGLISH_ONLY) return createLocalAdapter({ search: '', openStorage, showFakeAd: () => Promise.resolve() });
  return createLocalAdapter({ search: location.search, openStorage, showFakeAd });
}
