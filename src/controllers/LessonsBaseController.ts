import express from "express";
import { Repositories } from "../repositories";
import { AuthenticatedUser, CustomBaseController } from "@churchapps/apihelper";

export class LessonsBaseController extends CustomBaseController {
  public repositories: Repositories;

  constructor() {
    super();
    this.repositories = Repositories.getCurrent();
  }

  public async actionWrapper(req: express.Request, res: express.Response, fetchFunction: (au: AuthenticatedUser) => unknown): Promise<unknown> {
    return this.orNotFound(res, await super.actionWrapper(req, res, fetchFunction));
  }

  public async actionWrapperAnon(req: express.Request, res: express.Response, fetchFunction: () => unknown): Promise<unknown> {
    return this.orNotFound(res, await super.actionWrapperAnon(req, res, fetchFunction));
  }

  // The router never answers an undefined result, so a missing row would hang until the gateway times out.
  // Handlers that already answered (redirects) are left alone.
  private orNotFound(res: express.Response, result: unknown) {
    return (result === undefined || result === null) && !res.headersSent ? this.json({}, 404) : result;
  }
}
