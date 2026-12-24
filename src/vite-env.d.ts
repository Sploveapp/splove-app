/// <reference types="vite/client" />

interface ImportMetaEnv {
    readonly VITE_SUPABASE_URL: string
    readonly VITE_SUPABASE_ANON_KEY: string
    readonly VITE_APP_ENV?: string
    readonly VITE_BETA_MODE?: string
    readonly VITE_COUP_FRANC_ENABLED?: string
    readonly VITE_LEGAL_NOTICE_FORCE_SHOW?: string
  
    readonly DEV: boolean
    readonly PROD: boolean
    readonly MODE: string
    readonly BASE_URL: string
    readonly SSR: boolean
  }
  
  interface ImportMeta {
    readonly env: ImportMetaEnv
  }

  interface Window {
    __SPLOVE_OAUTH_PROCESSING__?: boolean;
  }