import { readOnly } from "../db/readOnly";
import { controller, httpPost, httpGet, requestParam, httpDelete } from "inversify-express-utils";
import express from "express";
import { LessonsBaseController } from "./LessonsBaseController";
import { Venue, Section, Action, Role, ExternalVideo, Lesson, Download, PlanItem, PlaylistFile, PlaylistMessage, PlaylistMessageFile, VenueActionsSection, VenueActionSummary } from "../models";
import { Permissions } from "../helpers/Permissions";
import { ArrayHelper } from "@churchapps/apihelper";
import { DurationHelper, Environment } from "../helpers";
import { PlaylistHelper } from "../helpers/PlaylistHelper";
import { LessonFeedHelper } from "../helpers/LessonFeedHelper";
import { LibraryHelper } from "../helpers/LibraryHelper";

@controller("/venues")
export class VenueController extends LessonsBaseController {
  @httpGet("/timeline")
  public async getPosts(req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async _au => {
      const venueIds = req.query.venueIds ? req.query.venueIds.toString().split(",") : [];
      return await this.repositories.venue.loadTimeline(venueIds);
    });
  }

  // churchId is the church that played the lesson (blank when signed out), never the venue's own provider church.
  public async logDownload(lessonId: string, venueName: string, churchId: string, ipAddress: string) {
    if (readOnly()) return;
    const download: Download = { lessonId, churchId, ipAddress, downloadDate: new Date(), fileName: "Playlist: " + venueName };
    const existing = await this.repositories.download.loadExisting(download);
    if (!existing) await this.repositories.download.save(download);
  }

  @httpGet("/playlistNew/:venueId")
  public async getPlaylistNew(@requestParam("venueId") venueId: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapperAnon(req, res, async () => {
      const venue: Venue = await this.repositories.venue.loadPublic(venueId);
      if (!venue) return this.json({}, 404);
      const lesson: Lesson = await this.repositories.lesson.loadPublic(venue.lessonId);
      if (!lesson) return this.json({}, 404);
      const sections = await this.repositories.section.loadForPlaylist(venue.churchId, venue.id, venue.churchId);
      const actions = await this.repositories.action.loadPlaylistActions(venue.id, venue.churchId);
      const availableFiles = await PlaylistHelper.loadPlaylistFiles(actions);
      const availableVideos = await PlaylistHelper.loadPlaylistVideos(actions);
      let resolution: "720" | "1080" = "720";
      if (req.query.resolution && req.query.resolution === "1080") resolution = "1080";

      const ipAddress = (req.headers["x-forwarded-for"] || req.socket.remoteAddress).toString().split(",")[0];
      await this.logDownload(venue.lessonId, venue.name, this.authUser().churchId, ipAddress);
      return await LibraryHelper.getPlaylist(venue, lesson, sections, actions, availableFiles, availableVideos, req.query.mode === "web", resolution);
    });
  }

  @httpGet("/playlist/:venueId")
  public async getPlaylist(@requestParam("venueId") venueId: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapperAnon(req, res, async () => {
      const venue: Venue = await this.repositories.venue.loadPublic(venueId);
      if (!venue) return this.json({}, 404);
      const lesson: Lesson = await this.repositories.lesson.loadPublic(venue.lessonId);
      if (!lesson) return this.json({}, 404);
      const sections = await this.repositories.section.loadForPlaylist(venue.churchId, venue.id, venue.churchId);
      const actions = await this.repositories.action.loadPlaylistActions(venue.id, venue.churchId);
      const availableFiles = await PlaylistHelper.loadPlaylistFiles(actions);
      const availableVideos = await PlaylistHelper.loadPlaylistVideos(actions);
      let resolution: "720" | "1080" = "720";
      if (req.query.resolution && req.query.resolution === "1080") resolution = "1080";

      const ipAddress = (req.headers["x-forwarded-for"] || req.socket.remoteAddress).toString().split(",")[0];
      await this.logDownload(venue.lessonId, venue.name, this.authUser().churchId, ipAddress);

      const messages: PlaylistMessage[] = [];

      sections.forEach(s => {
        const sectionActions: Action[] = ArrayHelper.getAll(actions, "sectionId", s.id);
        const itemFiles: PlaylistMessageFile[] = [];
        sectionActions.forEach(a => {
          if (a.externalVideoId || a.actionType === "Add-on") {
            let video: ExternalVideo = ArrayHelper.getOne(availableVideos, "id", a.externalVideoId);
            if (!video && a.actionType === "Add-on") video = ArrayHelper.getOne(availableVideos, "contentId", a.addOnId);
            if (video) {
              const seconds = video.loopVideo ? 3600 : video.seconds;
              if (req.query.mode === "web") {
                itemFiles.push({ name: video.name, url: video.videoProvider.toLowerCase() + ":" + video.videoId, seconds, loopVideo: video.loopVideo, thumbnail: video.thumbnail });
              } else {
                itemFiles.push({ name: video.name, url: resolution === "1080" ? video.play1080 : video.play720, seconds, loopVideo: video.loopVideo, thumbnail: video.thumbnail });
              }
            }
          } else {
            const files: PlaylistFile[] = PlaylistHelper.getBestFiles(a, availableFiles);
            files.forEach(file => {
              const contentPath = file.contentPath.indexOf("://") === -1 ? Environment.contentRoot + file.contentPath : file.contentPath;
              const thumbnail = file.thumbPath ? (file.thumbPath.indexOf("://") === -1 ? Environment.contentRoot + file.thumbPath : file.thumbPath) : null;
              let seconds = parseInt(String(file.seconds), 0);
              const loopVideo = file.loopVideo ? true : false;
              if (!seconds || seconds === 0 || loopVideo) seconds = 3600;
              itemFiles.push({ name: file.resourceName, url: contentPath, seconds, loopVideo, thumbnail });
            });
          }
        });
        messages.push({ name: s.name, files: itemFiles });
      });

      return { messages, lessonName: lesson.name, lessonTitle: lesson.title, lessonImage: lesson.image, lessonDescription: lesson.description, venueName: venue.name };
    });
  }

  @httpGet("/:id")
  public async get(@requestParam("id") id: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async au => {
      return await this.repositories.venue.load(au.churchId, id);
    });
  }

  @httpGet("/public/feed/:id")
  public async getPublicFeed(@requestParam("id") id: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapperAnon(req, res, async () => {
      const venue = await this.repositories.venue.loadPublic(id);
      if (!venue) return this.json({}, 404);
      const lesson = await this.repositories.lesson.loadPublic(venue.lessonId);
      if (!lesson) return this.json({}, 404);
      const study = await this.repositories.study.loadPublic(lesson.studyId);
      if (!study) return this.json({}, 404);
      const program = await this.repositories.program.loadPublic(study.programId);

      const data = await LessonFeedHelper.getExpandedLessonData(program, study, lesson);

      const expandedVenue = ArrayHelper.getOne(data.venues, "id", venue.id);

      const result = await LessonFeedHelper.convertToFeed(data.lesson, data.study, data.program, expandedVenue, data.bundles, data.resources, data.externalVideos, data.addOns);
      return result;
    });
  }

  @httpGet("/public/images")
  public async getPublicImages(req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapperAnon(req, res, async () => {
      const ids = req.query.ids ? req.query.ids.toString().split(",") : [];
      return await this.repositories.venue.loadPublicImages(ids);
    });
  }

  @httpGet("/public/:id")
  public async getPublic(@requestParam("id") id: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapperAnon(req, res, async () => {
      const venue = await this.repositories.venue.loadPublic(id);
      if (!venue) return this.json({}, 404);
      const sections = await this.repositories.section.loadByLessonId(venue.lessonId);
      const roles = await this.repositories.role.loadByLessonId(venue.lessonId);
      const actions = await this.repositories.action.loadByLessonId(venue.lessonId);
      this.appendSections(venue, sections, roles, actions);
      return venue;
    });
  }

  @httpGet("/public/actions/:id")
  public async getPublicActions(@requestParam("id") id: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapperAnon(req, res, async () => {
      const venue = await this.repositories.venue.loadPublic(id);
      if (!venue) return this.json({}, 404);
      const sections = await this.repositories.section.loadByVenueIdPublic(id);
      const roles = await this.repositories.role.loadByLessonId(venue.lessonId);
      const actions = await this.repositories.action.loadByLessonId(venue.lessonId);
      const durationData = await DurationHelper.loadDurationData(actions, venue.churchId, this.repositories);

      const result = { venueName: venue.name, sections: [] as VenueActionsSection[] };

      sections.forEach(section => {
        const sectionRoles = ArrayHelper.getAll(roles, "sectionId", section.id);
        const sectionActions: VenueActionSummary[] = [];

        sectionRoles.forEach(role => {
          ArrayHelper.getAll(actions, "roleId", role.id).forEach((action: Action) => {
            sectionActions.push({
              id: action.id,
              name: action.content?.substring(0, 50) + (action.content?.length > 50 ? "..." : "") || action.actionType,
              actionType: action.actionType,
              roleName: role.name,
              seconds: DurationHelper.calculateSeconds(action, durationData.externalVideos, durationData.assets, durationData.files)
            });
          });
        });

        if (sectionActions.length > 0) {
          result.sections.push({ id: section.id, name: section.name, actions: sectionActions });
        }
      });

      return result;
    });
  }

  @httpGet("/public/lesson/:lessonId")
  public async getPublicForLesson(@requestParam("lessonId") lessonId: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapperAnon(req, res, async () => {
      const venues = await this.repositories.venue.loadPublicByLessonId(lessonId);
      const sections = await this.repositories.section.loadByLessonId(lessonId);
      const roles = await this.repositories.role.loadByLessonId(lessonId);
      const actions = await this.repositories.action.loadByLessonId(lessonId);
      venues.forEach(v => this.appendSections(v, sections, roles, actions));
      return venues;
    });
  }

  @httpGet("/lesson/:lessonId")
  public async getForLesson(@requestParam("lessonId") lessonId: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async au => {
      if (!au.checkAccess(Permissions.lessons.edit)) return this.json({}, 401);
      else return await this.repositories.venue.loadByLessonId(au.churchId, lessonId);
    });
  }

  @httpGet("/names/classroom/:classroomId")
  public async getNameByClassroom(@requestParam("classroomId") classroomId: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async au => {
      return await this.repositories.venue.loadNamesForClassroom(au.churchId, classroomId);
    });
  }

  @httpGet("/")
  public async getAll(req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async au => {
      if (!au.checkAccess(Permissions.lessons.edit)) return this.json({}, 401);
      else return await this.repositories.venue.loadAll(au.churchId);
    });
  }

  @httpPost("/")
  public async save(req: express.Request<{}, {}, Venue[]>, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async au => {
      if (!au.checkAccess(Permissions.lessons.edit)) return this.json({}, 401);
      else {
        // Parents must belong to the caller's church; public playlists and feeds join children by parent id.
        for (const venue of req.body) {
          if (venue.lessonId && !(await this.repositories.lesson.load(au.churchId, venue.lessonId))) return this.json({}, 404);
        }
        const promises: Promise<Venue>[] = [];
        req.body.forEach(venue => {
          venue.churchId = au.churchId;
          promises.push(this.repositories.venue.save(venue));
        });
        const result = await Promise.all(promises);
        return result;
      }
    });
  }

  @httpDelete("/:id")
  public async delete(@requestParam("id") id: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapper(req, res, async au => {
      if (!au.checkAccess(Permissions.lessons.edit)) return this.json({}, 401);
      else {
        const sections = await this.repositories.section.loadByVenueId(au.churchId, id);
        await this.repositories.section.deleteWithChildren(au.churchId, sections.map(s => s.id));
        await this.repositories.venue.delete(au.churchId, id);
        return this.json({});
      }
    });
  }

  @httpGet("/public/planItems/:id")
  public async getPublicPlanItems(@requestParam("id") id: string, req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapperAnon(req, res, async () => {
      const venue = await this.repositories.venue.loadPublic(id);
      if (!venue) return this.json({}, 404);
      const lesson = await this.repositories.lesson.loadPublic(venue.lessonId);
      const sections = await this.repositories.section.loadByVenueIdPublic(id);
      const roles = await this.repositories.role.loadByLessonId(venue.lessonId);
      const actions = await this.repositories.action.loadByLessonId(venue.lessonId);
      const durationData = await DurationHelper.loadDurationData(actions, venue.churchId, this.repositories);

      const lessonHeader: PlanItem = {
        id: venue.id,
        churchId: venue.churchId,
        planId: venue.id,
        parentId: null,
        sort: 1,
        itemType: "header",
        relatedId: venue.id,
        label: lesson.name + " - " + venue.name,
        description: lesson.title || lesson.name,
        seconds: null,
        children: []
      };

      sections.forEach(section => {
        const sectionRoles = roles.filter(r => r.sectionId === section.id);
        const sectionActions: Action[] = [];
        sectionRoles.forEach(role => {
          sectionActions.push(...actions.filter(a => a.roleId === role.id));
        });
        const sectionSeconds = DurationHelper.calculateSectionSeconds(sectionActions, durationData.externalVideos, durationData.assets, durationData.files);
        lessonHeader.children.push({
          id: section.id,
          churchId: venue.churchId,
          planId: venue.id,
          parentId: venue.id,
          sort: section.sort,
          itemType: "lessonSection",
          relatedId: section.id,
          label: section.name,
          description: "",
          seconds: sectionSeconds,
          link: null,
          children: []
        });
      });

      return { venueName: venue.name, items: [lessonHeader] };
    });
  }

  public async appendSections(venue: Venue, allSections: Section[], allRoles: Role[], allActions: Action[]) {
    venue.sections = ArrayHelper.getAll(allSections, "venueId", venue.id);

    venue.sections.forEach(s => {
      s.roles = ArrayHelper.getAll(allRoles, "sectionId", s.id);
      s.roles.forEach(r => {
        r.actions = ArrayHelper.getAll(allActions, "roleId", r.id);
      });
    });
  }
}
