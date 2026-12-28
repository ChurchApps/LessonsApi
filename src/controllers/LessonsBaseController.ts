import express from "express";
import { Repositories } from "../repositories";
import { AuthenticatedUser, Principal } from "../shared";
import { HttpController } from "../http";

export class LessonsBaseController extends HttpController {
  public repositories: Repositories;

  constructor() {
    super();
    this.repositories = Repositories.getCurrent();
  }

  public denyAccess(errors: string[]) {
    return this.json({ errors }, 401);
  }

  public authUser() {
    return new AuthenticatedUser(this.httpContext.user ?? new Principal({}));
  }

  public async actionWrapper(_req: express.Request, res: express.Response, fetchFunction: (au: AuthenticatedUser) => unknown): Promise<unknown> {
    return this.orNotFound(res, await fetchFunction(this.authUser()));
  }

  public async actionWrapperAnon(_req: express.Request, res: express.Response, fetchFunction: () => unknown): Promise<unknown> {
    return this.orNotFound(res, await fetchFunction());
  }

  // The router never answers an undefined result, so a missing row would hang until the gateway times out.
  // Handlers that already answered (redirects) are left alone.
  private orNotFound(res: express.Response, result: unknown) {
    return (result === undefined || result === null) && !res.headersSent ? this.json({}, 404) : result;
  }
}
