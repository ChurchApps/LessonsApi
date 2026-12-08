import "reflect-metadata";
import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

class JsonWebTokenError extends Error { constructor(message: string) { super(message); this.name = "JsonWebTokenError"; } }
class TokenExpiredError extends JsonWebTokenError { constructor(message: string) { super(message); this.name = "TokenExpiredError"; } }

// apihelper 0.7's CustomAuthProvider lets jwt.verify throw from getUser, which inversify-express-utils never catches.
const verify = mock.fn((_authorization: string): unknown => undefined);
mock.module("@churchapps/apihelper", {
  exports: {
    CustomAuthProvider: class {
      async getUser(req: { headers: { authorization?: string } }) {
        if (!req.headers.authorization) return null;
        return verify(req.headers.authorization);
      }
    }
  }
});

const { AuthProvider } = await import("../AuthProvider");

const call = (authorization?: string) => new AuthProvider().getUser({ headers: { authorization } } as never, {} as never, (() => {}) as never);

describe("AuthProvider", () => {
  beforeEach(() => { verify.mock.resetCalls(); verify.mock.restore(); });

  it("treats a token with an invalid signature as an anonymous caller", async () => {
    verify.mock.mockImplementation(() => { throw new JsonWebTokenError("invalid signature"); });
    assert.strictEqual(await call("Bearer forged"), null);
  });

  it("treats an expired token as an anonymous caller", async () => {
    verify.mock.mockImplementation(() => { throw new TokenExpiredError("jwt expired"); });
    assert.strictEqual(await call("Bearer old"), null);
  });

  it("still returns the principal for a valid token", async () => {
    const principal = { details: { id: "u1" } };
    verify.mock.mockImplementation(() => principal);
    assert.strictEqual(await call("Bearer good"), principal);
  });

  it("does not hide errors that are not about the token", async () => {
    verify.mock.mockImplementation(() => { throw new Error("secret not loaded"); });
    await assert.rejects(call("Bearer good"), /secret not loaded/);
  });
});
