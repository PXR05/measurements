/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SNAPSHOT_MODE?: string;
}

interface Window {
  __MEASUREMENTS_SNAPSHOT__?: boolean;
}
