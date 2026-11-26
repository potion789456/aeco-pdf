/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** ws(s):// URL of the Hocuspocus server, e.g. ws://localhost:1234/collab. Empty string = local-only. */
  readonly VITE_COLLAB_URL?: string;
  /** http(s) origin serving POST /auth/login. Defaults to the collab server's origin. */
  readonly VITE_AUTH_URL?: string;
  /** http(s) origin of the vision service (services/vision). Empty string disables AI features. */
  readonly VITE_VISION_URL?: string;
}
