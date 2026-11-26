import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteStaticCopy } from "vite-plugin-static-copy";

// pdf.js needs a few binary assets at runtime (CJK CMaps, the 14 standard
// fonts, ICC profiles and the WASM JPX/JBIG2 decoders). We self-host them
// under pdfjs/ so the app works offline / inside the desktop app with no CDN.
const PDFJS = "node_modules/pdfjs-dist";
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

export default defineConfig({
  // Relative by default so the same build works in the desktop app, on GitHub
  // Pages (https://<you>.github.io/<repo>/) and from any folder.
  base: process.env.BASE_PATH ?? "./",
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    react(),
    viteStaticCopy({
      targets: [
        { src: `${PDFJS}/cmaps/*`, dest: "pdfjs/cmaps" },
        { src: `${PDFJS}/standard_fonts/*`, dest: "pdfjs/standard_fonts" },
        { src: `${PDFJS}/iccs/*`, dest: "pdfjs/iccs" },
        { src: `${PDFJS}/wasm/*`, dest: "pdfjs/wasm" },
      ],
    }),
  ],
  // pdf.js ships modern ESM; don't let Vite's dep optimizer re-bundle the worker.
  optimizeDeps: { exclude: ["pdfjs-dist"] },
  build: { target: "es2022", chunkSizeWarningLimit: 2500 },
  worker: { format: "es" },
  // Tauri dev server expectations.
  server: { port: 5173, strictPort: true },
  clearScreen: false,
});
