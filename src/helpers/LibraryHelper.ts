import { Action, ExternalVideo, Lesson, PlaylistFile, Section, Venue } from "../models";

import { publicCatalogue } from "./PublicCatalogue";

interface PlaylistSlide {
  id: string;
  seconds: number;
  type: string;
  url: string;
  loop?: boolean;
}
import { Repositories } from "../repositories";
import { ArrayHelper, Environment } from ".";
import { PlaylistHelper } from "./PlaylistHelper";

export class LibraryHelper {
  static loadLibrary = async () => {
    const { programs, byProgram, byStudy, byLesson } = await publicCatalogue(Repositories.getCurrent());
    const playlists = programs.map(program => ({
      id: program.id,
      name: program.name,
      description: program.description,
      image: program.image,
      children: byProgram(program.id).map(study => ({
        id: study.id,
        name: study.name,
        description: study.description,
        image: study.image,
        children: byStudy(study.id).map(lesson => ({
          id: lesson.id,
          name: lesson.name,
          description: lesson.description,
          image: lesson.image,
          children: byLesson(lesson.id).map(venue => ({ id: venue.id, name: venue.name, description: "", image: lesson.image, apiUrl: "/venues/playlistNew/" + venue.id }))
        }))
      }))
    }));
    return { treeLabels: ["Program", "Study", "Lesson", "Playlist"], playlists };
  };

  static getPlaylist = async (venue: Venue, _lesson: Lesson, sections: Section[], actions: Action[], availableFiles: PlaylistFile[], availableVideos: ExternalVideo[], stream: boolean, resolution: string) => {
    const result = { id: venue.id, name: venue.name, prefetch: false, playOrder: "sequential", messages: [] };

    sections.forEach(s => {
      const sectionActions: Action[] = ArrayHelper.getAll(actions, "sectionId", s.id);
      sectionActions.forEach(a => {
        if (a.externalVideoId || a.actionType === "Add-on") {
          const msg = this.getExternalVideoMessage(a, availableVideos, stream, resolution);
          if (msg) result.messages.push(msg);
        } else {
          result.messages = result.messages.concat(this.getFileMessage(a, availableFiles));
        }
      });
    });
    return result;
  };

  static getFileMessage = (action: Action, availableFiles: PlaylistFile[]) => {
    const result: { name: string; thumbnail: string; slides: PlaylistSlide[] }[] = [];
    const files: PlaylistFile[] = PlaylistHelper.getBestFiles(action, availableFiles);
    if (!files || files.length === 0) return result;

    const cp = files[0].contentPath.indexOf("://") === -1 ? Environment.contentRoot + files[0].contentPath : files[0].contentPath;
    const message = { name: action.content, thumbnail: files[0].thumbnail || cp, slides: [] as PlaylistSlide[] };

    files.forEach(file => {
      const contentPath = file.contentPath.indexOf("://") === -1 ? Environment.contentRoot + file.contentPath : file.contentPath;
      let seconds = parseInt(String(file.seconds), 0);
      const loopVideo = file.loopVideo ? true : false;
      if (!seconds || seconds === 0 || loopVideo) seconds = 3600;

      const slide: PlaylistSlide = { id: file.id, seconds, type: file.fileType.split("/")[0], url: contentPath };
      if (loopVideo) slide.loop = true;
      message.slides.push(slide);
    });

    result.push(message);
    return result;
  };

  static getExternalVideoMessage = (action: Action, availableVideos: ExternalVideo[], stream: boolean, resolution: string) => {
    let video: ExternalVideo = ArrayHelper.getOne(availableVideos, "id", action.externalVideoId);
    if (!video && action.actionType === "Add-on") video = ArrayHelper.getOne(availableVideos, "contentId", action.addOnId);

    if (video) {
      const slide = { id: video.id, name: video.name, seconds: video.seconds, type: stream ? "stream" : "video", loop: video.loopVideo, files: [] };

      if (stream) slide.files.push(video.videoProvider.toLowerCase() + ":" + video.videoId);
      else slide.files.push(resolution === "1080" ? video.play1080 : video.play720);
      return { name: action.content, slides: [slide], thumbnail: video.thumbnail };
    }
    return null;
  };
}
