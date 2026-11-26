/**
 * Live-review server (Hocuspocus). Empty (the default) = the single-user app:
 * files open and save like Acrobat, nothing leaves the device.
 */
export const COLLAB_URL: string = import.meta.env.VITE_COLLAB_URL ?? "";

/** HTTP base of the auth endpoint; defaults to the collab server's origin. */
export const AUTH_URL: string =
  import.meta.env.VITE_AUTH_URL ?? (COLLAB_URL ? new URL(COLLAB_URL.replace(/^ws/, "http")).origin : "");

/** Vision service (services/vision). Empty string disables AI features. */
export const VISION_URL: string = import.meta.env.VITE_VISION_URL ?? "";
