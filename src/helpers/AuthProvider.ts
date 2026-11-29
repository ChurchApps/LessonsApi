import { injectable } from "inversify";
import express from "express";
import { CustomAuthProvider } from "@churchapps/apihelper";

// jwt.verify throws these for a forged, malformed, expired or not-yet-valid token.
const TOKEN_ERRORS = ["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"];

/**
 * apihelper 0.7's CustomAuthProvider lets jwt.verify throw from getUser. inversify-express-utils does not
 * catch it, so one bad Authorization header crashed the Lambda container with Runtime.UnhandledPromiseRejection
 * (431 crashes in prod, 2026-11-22 to 11-26). A caller with a bad token is anonymous; authenticated routes answer 401.
 * apihelper 1.x does the same in principalFromAuthorizationHeader; drop this when LessonsApi moves to 1.x.
 */
@injectable()
export class AuthProvider extends CustomAuthProvider {
  public async getUser(req: express.Request, res: express.Response, next: express.NextFunction) {
    try {
      return await super.getUser(req, res, next);
    } catch (e) {
      if (TOKEN_ERRORS.includes((e as Error)?.name)) return null;
      throw e;
    }
  }
}
