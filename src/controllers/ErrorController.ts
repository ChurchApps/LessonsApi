import { controller, httpPost } from "../http";
import express from "express";
import { LessonsBaseController } from "./LessonsBaseController";

interface ErrorReport {
  application?: string;
  level?: string;
  message?: string;
  additionalDetails?: string;
}

// Client apps report their errors here. On Lambda the console goes to the function's CloudWatch log.
@controller("/errors")
export class ErrorController extends LessonsBaseController {
  @httpPost("/")
  public async save(req: express.Request<{}, {}, ErrorReport[]>, res: express.Response): Promise<unknown> {
    return this.actionWrapperAnon(req, res, async () => {
      req.body.forEach(({ application, level, message, additionalDetails }) => {
        const text = (message || "") + (additionalDetails !== undefined ? "\n" + additionalDetails : "");
        // One JSON line per report, so its text can't forge other log lines.
        const line = JSON.stringify({ application: application || "unknown", message: text });
        if (level === "info") console.info(line);
        else console.error(line);
      });
      return req.body;
    });
  }
}
