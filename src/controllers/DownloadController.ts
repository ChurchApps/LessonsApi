import { controller, httpGet, httpPost, requestParam } from "inversify-express-utils";
import express from "express";
import { LessonsBaseController } from "./LessonsBaseController";
import { Download } from "../models";
import { Environment, MauticHelper } from "../helpers";
import { HubspotHelper } from "../helpers/HubspotHelper";

@controller("/downloads")
export class DownloadController extends LessonsBaseController {
  @httpPost("/")
  public async save(req: express.Request<{}, {}, Download[]>, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async au => {
      const promises: Promise<Download>[] = [];
      req.body.forEach(download => {
        download.churchId = au.churchId;
        download.userId = au.id;
        if (!download.id) {
          download.ipAddress = (req.headers["x-forwarded-for"] || req.socket.remoteAddress).toString().split(",")[0];
          download.downloadDate = new Date();
        }
        promises.push(this.repositories.download.save(download));
      });
      const result = await Promise.all(promises);
      if (au.churchId && au.churchId.trim() !== "") {
        await this.updateHubspot(au.churchId);
        await MauticHelper.queueLessonDownload(au.churchId, req.body[0].lessonId, au);
      }
      return result;
    });
  }

  private async updateHubspot(churchId: string) {
    if (Environment.hubspotKey && churchId && churchId.trim() !== "") {
      const countRow = await this.repositories.download.getDownloadCount(churchId);
      if (!countRow || !countRow.downloadCount) return;
      const downloadDate = new Date(countRow.lastDownload).toISOString().split("T")[0];
      const properties = { lessons_downloaded: countRow.downloadCount, last_lesson_downloaded: downloadDate };
      const company = await HubspotHelper.lookupCompanByChurchId(churchId);
      // Use company.id instead of churchId when setting properties
      if (company) await HubspotHelper.setProperties(company.id, properties);
    }
  }

  @httpGet("/:programId/geo")
  public async geoData(@requestParam("programId") programId: string, req: express.Request, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async au => {
      const program = await this.repositories.program.load(au.churchId, programId);
      if (!program) return this.denyAccess(["Access denied"]);
      else {
        const range = DownloadController.dateRange(req);
        if (!range) return this.json({ error: "startDate and endDate are required" }, 400);
        const { startDate, endDate } = range;
        return await this.repositories.download.geo(programId, startDate, endDate);
      }
    });
  }

  @httpGet("/:programId/studies")
  public async programStudies(@requestParam("programId") programId: string, req: express.Request, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async au => {
      const program = await this.repositories.program.load(au.churchId, programId);
      if (!program) return this.denyAccess(["Access denied"]);
      else {
        const range = DownloadController.dateRange(req);
        if (!range) return this.json({ error: "startDate and endDate are required" }, 400);
        const { startDate, endDate } = range;
        return await this.repositories.download.countsByStudy(programId, startDate, endDate);
      }
    });
  }

  @httpGet("/:programId/churches")
  public async programChurches(@requestParam("programId") programId: string, req: express.Request, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async au => {
      const program = await this.repositories.program.load(au.churchId, programId);
      if (!program) return this.denyAccess(["Access denied"]);
      else {
        const range = DownloadController.dateRange(req);
        if (!range) return this.json({ error: "startDate and endDate are required" }, 400);
        const { startDate, endDate } = range;
        return await this.repositories.download.uniqueChurches(programId, startDate, endDate);
      }
    });
  }

  // Stats ranges are whole days: startDate 00:00 through the last second of endDate. Missing or unparseable → null.
  private static dateRange(req: express.Request): { startDate: Date; endDate: Date } | null {
    const { startDate: start, endDate: end } = req.query;
    if (typeof start !== "string" || typeof end !== "string") return null;
    const startDate = new Date(start);
    const endDate = new Date(end);
    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) return null;
    endDate.setDate(endDate.getDate() + 1);
    endDate.setSeconds(endDate.getSeconds() - 1);
    return { startDate, endDate };
  }
}
