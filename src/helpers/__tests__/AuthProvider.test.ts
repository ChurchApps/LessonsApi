import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { EnvironmentBase } from "../../shared";
import { getPrincipal } from "../AuthProvider";
import { verifyJwt } from "../JwtHelper";

const secret = "test-secret";
const now = 1_800_000_000_000;
const seconds = now / 1000;
const encode = (value: unknown) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
function sign(claims: unknown, header: unknown = { alg: "HS256", typ: "JWT" }, key = secret, digest = "sha256") {
  const body = encode(header) + "." + encode(claims);
  return body + "." + createHmac(digest, key).update(body).digest("base64url");
}

describe("verifyJwt", () => {
  it("accepts a token signed by jsonwebtoken", () => {
    // jwt.sign({ id: "u1", churchId: "c1", name: "東京", iat: 1700000000 }, "test-secret")
    const token = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6InUxIiwiY2h1cmNoSWQiOiJjMSIsIm5hbWUiOiLmnbHkuqwiLCJpYXQiOjE3MDAwMDAwMDB9.obBFmgJG2ioLQWAlyoSXoE6e0x0FbP3jy3quYCZFWho";
    assert.deepStrictEqual(verifyJwt(token, secret), { id: "u1", churchId: "c1", name: "東京", iat: 1700000000 });
  });

  it("rejects a wrong key, a changed payload and a truncated signature", () => {
    const token = sign({ id: "u1" });
    const [header, , signature] = token.split(".");
    assert.strictEqual(verifyJwt(token, "other"), null);
    assert.strictEqual(verifyJwt([header, encode({ id: "admin" }), signature].join("."), secret), null);
    assert.strictEqual(verifyJwt(token.slice(0, -1), secret), null);
    assert.strictEqual(verifyJwt(token + "A", secret), null);
  });

  it("accepts no algorithm but HS256", () => {
    const unsigned = encode({ alg: "none" }) + "." + encode({ id: "u1" }) + ".";
    assert.strictEqual(verifyJwt(unsigned, secret), null);
    assert.strictEqual(verifyJwt(sign({ id: "u1" }, { alg: "none" }), secret), null);
    assert.strictEqual(verifyJwt(sign({ id: "u1" }, { alg: "HS512" }, secret, "sha512"), secret), null);
    assert.strictEqual(verifyJwt(sign({ id: "u1" }, { alg: "RS256" }), secret), null);
    assert.strictEqual(verifyJwt(sign({ id: "u1" }, {}), secret), null);
  });

  it("never verifies against a missing secret", () => {
    for (const key of ["", undefined]) assert.strictEqual(verifyJwt(sign({ id: "u1" }, undefined, ""), key), null);
  });

  it("enforces exp and nbf", () => {
    const check = (claims: object) => verifyJwt(sign(claims), secret, now) !== null;
    assert.ok(check({ exp: seconds + 1, nbf: seconds }));
    assert.ok(!check({ exp: seconds }));
    assert.ok(!check({ nbf: seconds + 1 }));
    assert.ok(!check({ exp: String(seconds + 100) }));
    assert.ok(!check({ nbf: null }));
  });

  it("rejects malformed tokens without throwing", () => {
    for (const token of [
      "", "a", "a.b", "a.b.c", "a.b.c.d", "..", sign("not json"), sign([1]), sign("null"), sign({ id: "u1" }) + "\n"
    ]) assert.strictEqual(verifyJwt(token, secret), null);
  });
});

describe("getPrincipal", () => {
  EnvironmentBase.jwtSecret = secret;

  it("returns the claims and the token itself for a valid header", () => {
    const token = sign({ id: "u1", churchId: "c1" });
    assert.deepStrictEqual(getPrincipal("Bearer " + token).details, { id: "u1", churchId: "c1", jwt: token });
  });

  it("treats a missing, forged or expired token as an anonymous caller", () => {
    for (const header of [undefined, "", "Bearer", "Bearer ", "Bearer forged", "Bearer " + sign({ id: "u1" }, undefined, "other"), "Bearer " + sign({ id: "u1", exp: 1 })]) assert.strictEqual(getPrincipal(header), null);
  });
});
