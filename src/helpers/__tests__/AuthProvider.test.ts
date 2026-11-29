import "reflect-metadata";

class JsonWebTokenError extends Error { constructor(message: string) { super(message); this.name = "JsonWebTokenError"; } }
class TokenExpiredError extends JsonWebTokenError { constructor(message: string) { super(message); this.name = "TokenExpiredError"; } }

// apihelper 0.7's CustomAuthProvider lets jwt.verify throw from getUser, which inversify-express-utils never catches.
const verify = jest.fn();
jest.mock("@churchapps/apihelper", () => ({
  __esModule: true,
  CustomAuthProvider: class {
    async getUser(req: { headers: { authorization?: string } }) {
      if (!req.headers.authorization) return null;
      return verify(req.headers.authorization);
    }
  }
}));

import { AuthProvider } from "../AuthProvider";

const call = (authorization?: string) => new AuthProvider().getUser({ headers: { authorization } } as never, {} as never, (() => {}) as never);

describe("AuthProvider", () => {
  beforeEach(() => verify.mockReset());

  it("treats a token with an invalid signature as an anonymous caller", async () => {
    verify.mockImplementation(() => { throw new JsonWebTokenError("invalid signature"); });
    await expect(call("Bearer forged")).resolves.toBeNull();
  });

  it("treats an expired token as an anonymous caller", async () => {
    verify.mockImplementation(() => { throw new TokenExpiredError("jwt expired"); });
    await expect(call("Bearer old")).resolves.toBeNull();
  });

  it("still returns the principal for a valid token", async () => {
    const principal = { details: { id: "u1" } };
    verify.mockReturnValue(principal);
    await expect(call("Bearer good")).resolves.toBe(principal);
  });

  it("does not hide errors that are not about the token", async () => {
    verify.mockImplementation(() => { throw new Error("secret not loaded"); });
    await expect(call("Bearer good")).rejects.toThrow("secret not loaded");
  });
});
