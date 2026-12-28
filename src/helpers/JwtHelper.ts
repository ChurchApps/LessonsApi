import { createHmac, timingSafeEqual } from "node:crypto";
import type { PrincipalDetails } from "../shared";

const parse = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
const isObject = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The claims of an HS256 token signed with secret, or null when it is malformed, forged, expired or not yet valid.
 * HS256 is the only algorithm MembershipApi signs with; the header may not choose another.
 */
export function verifyJwt(token: string, secret: string, now = Date.now()): PrincipalDetails | null {
  // An empty HMAC key is valid to node:crypto and known to everyone.
  if (!secret || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  const [header, payload, signature] = token.split(".");
  try {
    if (parse(header)?.alg !== "HS256") return null;
    const expected = Buffer.from(createHmac("sha256", secret).update(header + "." + payload).digest("base64url"));
    const actual = Buffer.from(signature);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

    const claims = parse(payload);
    if (!isObject(claims)) return null;
    const seconds = Math.floor(now / 1000);
    if (claims.nbf !== undefined && !(typeof claims.nbf === "number" && claims.nbf <= seconds)) return null;
    if (claims.exp !== undefined && !(typeof claims.exp === "number" && claims.exp > seconds)) return null;
    return claims;
  } catch {
    return null;
  }
}
