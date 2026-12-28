/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_PLATFORM?: 'local' | 'crazygames' | 'coolmath';
  readonly VITE_CRAZYGAMES_LAUNCH?: 'basic' | 'full';
}
