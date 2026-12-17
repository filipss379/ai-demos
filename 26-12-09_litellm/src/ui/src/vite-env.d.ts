/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_TITLE?: string;
  readonly VITE_DEMO_USER_ID?: string;
  readonly VITE_DEMO_TENANT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
