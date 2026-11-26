// node --test   (from /server)
import { test } from "node:test";
import assert from "node:assert/strict";
import { signJwt, verifyJwt } from "./jwt.js";

const token = signJwt({ sub: "u1", name: "Anna", role: "Architect" }, "s", 60);

test("round-trips claims", () => {
  const p = verifyJwt(token, "s");
  assert.equal(p.name, "Anna");
  assert.equal(p.role, "Architect");
});
test("rejects wrong secret", () => assert.throws(() => verifyJwt(token, "other"), /bad signature/));
test("rejects tampered payload", () => {
  const [h, , s] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ sub: "u1", name: "Mallory", exp: 9e9 })).toString("base64url");
  assert.throws(() => verifyJwt(`${h}.${forged}.${s}`, "s"), /bad signature/);
});
test("rejects expired", () => assert.throws(() => verifyJwt(signJwt({ sub: "u" }, "s", -5), "s"), /expired/));
test("rejects alg=none", () => {
  const h = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  assert.throws(() => verifyJwt(`${h}.${token.split(".")[1]}.`, "s"), /unsupported alg/);
});
test("rejects malformed", () => assert.throws(() => verifyJwt("abc", "s"), /malformed/));
