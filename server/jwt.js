// Minimal HS256 JWT (RFC 7519) using only node:crypto — no dependency to audit.
// Swap for your IdP's tokens (Azure AD / Okta / Autodesk) by replacing verifyJwt.
import { createHmac, timingSafeEqual } from "node:crypto";

const b64u = (input) => Buffer.from(typeof input === "string" ? input : JSON.stringify(input)).toString("base64url");
const hmac = (data, secret) => createHmac("sha256", secret).update(data).digest();

/** Sign `payload` for `ttlSeconds`. Adds iat/exp. */
export function signJwt(payload, secret, ttlSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u({ alg: "HS256", typ: "JWT" });
  const body = b64u({ ...payload, iat: now, exp: now + ttlSeconds });
  return `${head}.${body}.${hmac(`${head}.${body}`, secret).toString("base64url")}`;
}

/** Verify signature + expiry; returns the payload or throws with a short reason. */
export function verifyJwt(token, secret) {
  if (typeof token !== "string") throw new Error("missing token");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  const [head, body, sig] = parts;
  const header = JSON.parse(Buffer.from(head, "base64url").toString());
  if (header.alg !== "HS256") throw new Error("unsupported alg"); // never accept "none"
  const expected = hmac(`${head}.${body}`, secret);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error("bad signature");
  const payload = JSON.parse(Buffer.from(body, "base64url").toString());
  if (typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) throw new Error("token expired");
  return payload;
}
