/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** Address of the realtime (Socket.IO) service. Leave unset to use polling only. */
  readonly VITE_REALTIME_URL?: string;
  readonly VITE_IMAGE_HOST?: string;
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** Share of page views (0 to 1) that report their slowest interaction. Default 0.05; 0 turns it off. */
  readonly VITE_VITALS_SAMPLE_RATE?: string;
  readonly VITE_ADSENSE_CLIENT?: string;
  readonly VITE_ADSENSE_FEED_SLOT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
