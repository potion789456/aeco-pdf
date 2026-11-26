// AECO Viewer — collaboration server
// ------------------------------------------------------------------------------------------
// One Express app hosting:
//   ws://HOST:PORT/collab   Hocuspocus (Yjs sync + awareness) — one "document" per review room
//   POST /auth/login        mock sign-in: {name, role, id?} → signed JWT (Phase 5: real IdP)
//   GET /health             liveness probe
//   GET /rooms              which rooms are live and how many people are in each (debugging)
//
// Persistence: each room's Yjs state is written to ./data/<room>.ydoc (debounced). That's
// plenty for local dev and small teams; swap the Database extension's fetch/store for
// Postgres/S3 in production — the client doesn't change.
//
// Run:  npm install && npm start          (from /server)
// Env:  PORT=1234  DATA_DIR=./data  JWT_SECRET=<long random>  TOKEN_TTL_HOURS=12
//       ALLOWED_ORIGINS=http://localhost:5173   (comma-separated; empty = allow any origin, dev only)

import express from "express";
import expressWebsockets from "express-ws";
import { Hocuspocus } from "@hocuspocus/server";
import { Database } from "@hocuspocus/extension-database";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { signJwt, verifyJwt } from "./jwt.js";

const PORT = Number(process.env.PORT ?? 1234);
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "./data");
const DEV_SECRET = "dev-only-secret-change-me";
const JWT_SECRET = process.env.JWT_SECRET ?? DEV_SECRET;
const TOKEN_TTL = Number(process.env.TOKEN_TTL_HOURS ?? 12) * 3600;
const ROLES = new Set(["Architect", "Engineer", "Contractor", "Client", "Consultant", "Other"]);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);

await mkdir(DATA_DIR, { recursive: true });

// Room names come from clients — never let them escape DATA_DIR.
const fileFor = (room) => path.join(DATA_DIR, `${room.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120)}.ydoc`);

const hocuspocus = new Hocuspocus({
  name: "aeco-collab",
  // Batch writes: a busy review produces many tiny updates per second.
  debounce: 2000,
  maxDebounce: 10000,
  quiet: true,

  extensions: [
    new Database({
      // Called once when the first client opens a room: return the stored Yjs update (or null).
      fetch: async ({ documentName }) => {
        try {
          return new Uint8Array(await readFile(fileFor(documentName)));
        } catch (err) {
          if (err.code === "ENOENT") return null;
          throw err;
        }
      },
      // Called (debounced) after changes: `state` is the full encoded document.
      store: async ({ documentName, state }) => {
        const file = fileFor(documentName);
        const tmp = `${file}.tmp`;
        await writeFile(tmp, state);
        await rename(tmp, file); // atomic replace — never leaves a half-written file
      },
    }),
  ],

  // Every WebSocket must present a valid, unexpired JWT before it can read or
  // write a room. What we return becomes `context` in all later hooks.
  // Phase 5: also check the user is a member of the project owning this room.
  async onAuthenticate({ token, documentName }) {
    let claims;
    try {
      claims = verifyJwt(token, JWT_SECRET);
    } catch (err) {
      log("auth-deny", documentName, err.message);
      throw new Error(`Unauthorized: ${err.message}`);
    }
    const user = { id: claims.sub, name: claims.name, role: claims.role };
    log("auth-ok", documentName, `${user.name} (${user.role})`);
    return { user, room: documentName };
  },

  async onConnect({ documentName, requestHeaders }) {
    const origin = requestHeaders.origin;
    if (ALLOWED_ORIGINS.length && origin && !ALLOWED_ORIGINS.includes(origin)) {
      throw new Error(`Origin ${origin} not allowed`);
    }
    log("connect", documentName);
  },

  async onDisconnect({ documentName, clientsCount, context }) {
    log("disconnect", documentName, `${context?.user?.name ?? "?"} · ${clientsCount} left`);
  },

  async onLoadDocument({ documentName }) {
    log("load", documentName);
  },
});

const { app } = expressWebsockets(express());
app.use(express.json({ limit: "8kb" }));

// CORS for the HTTP endpoints (the Vite dev server runs on another port).
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (!ALLOWED_ORIGINS.length || ALLOWED_ORIGINS.includes(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// Mock sign-in. Trusts the name/role it's given — it exists so the rest of the
// stack (token → provider → onAuthenticate → context.user) is real today.
// Replace with an OAuth/OIDC callback that mints the same token shape.
app.post("/auth/login", (req, res) => {
  const name = String(req.body?.name ?? "").trim().slice(0, 60);
  const role = ROLES.has(req.body?.role) ? req.body.role : "Other";
  const id = /^[0-9a-f-]{36}$/i.test(req.body?.id ?? "") ? req.body.id : randomUUID();
  if (!name) return res.status(400).json({ error: "Name is required" });
  const token = signJwt({ sub: id, name, role }, JWT_SECRET, TOKEN_TTL);
  log("login", "-", `${name} (${role})`);
  res.json({ token, user: { id, name, role }, expiresAt: Date.now() + TOKEN_TTL * 1000 });
});

app.get("/health", (_req, res) => res.json({ ok: true }));

app.get("/rooms", (_req, res) => {
  const rooms = [...hocuspocus.documents.values()].map((doc) => ({
    room: doc.name,
    connections: doc.getConnectionsCount(),
    markups: doc.getMap("markups").size,
    presets: doc.getMap("presets").size,
  }));
  res.json({ documents: hocuspocus.getDocumentsCount(), connections: hocuspocus.getConnectionsCount(), rooms });
});

// Hand every WebSocket on /collab to Hocuspocus. The room is chosen by the client
// (provider `name`), so one endpoint serves every drawing set.
app.ws("/collab", (websocket, request) => {
  hocuspocus.handleConnection(websocket, request);
});

app.listen(PORT, () => {
  console.log(`\n  AECO collab server  →  ws://localhost:${PORT}/collab`);
  console.log(`  persistence        →  ${DATA_DIR}`);
  console.log(`  auth               →  JWT (HS256), ${TOKEN_TTL / 3600} h tokens`);
  if (JWT_SECRET === DEV_SECRET) console.log("  ⚠  using the built-in dev JWT secret — set JWT_SECRET before deploying");
  console.log("");
});

function log(event, room, extra = "") {
  console.log(`${new Date().toISOString().slice(11, 19)}  ${event.padEnd(10)} ${room} ${extra}`);
}

// Flush pending (debounced) writes before exiting.
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    console.log("\nFlushing documents…");
    await hocuspocus.closeConnections?.();
    await Promise.all([...hocuspocus.documents.values()].map((d) => hocuspocus.unloadDocument?.(d)));
    process.exit(0);
  });
}
