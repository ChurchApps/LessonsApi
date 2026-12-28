import { EnvironmentBase, Principal } from "../shared";
import { verifyJwt } from "./JwtHelper";

/**
 * The caller an Authorization header stands for, or null for an anonymous caller. A bad token is anonymous too:
 * throwing here once crashed the Lambda container (431 times in prod, 2026-11-22 to 11-26). Authenticated routes answer 401.
 */
export function getPrincipal(authorization?: string): Principal | null {
  const token = authorization?.split(" ")[1];
  if (!token) return null;
  const claims = verifyJwt(token, EnvironmentBase.jwtSecret);
  return claims ? new Principal({ ...claims, jwt: token }) : null;
}
