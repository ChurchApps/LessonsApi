import { readOnly } from "../db/readOnly";
import Axios, { AxiosResponse } from "axios";
import { Environment } from "./Environment";
import { ExternalVideo } from "../models";
import { Repositories } from "../repositories";

// The parts of Vimeo's GET /videos/:id response that we read.
interface VimeoLink {
  rendition?: string;
  link?: string;
  expires?: string;
}

interface VimeoVideoResponse {
  duration?: number;
  pictures?: { sizes?: { width?: number; link_with_play_button?: string }[] };
  files?: VimeoLink[];
  download?: VimeoLink[];
}

export class VimeoHelper {
  public static async updateVimeoLinks(ev: ExternalVideo) {
    if (!Environment.vimeoToken) return ev;
    const vimeo = await VimeoHelper.getVideoDetails(ev.videoId);
    // Vimeo omits file entries mid-transcode; keep the old link rather than blanking a working one.
    ev.download1080 = vimeo.download1080p || ev.download1080;
    ev.download4k = vimeo.download4k || ev.download4k;
    ev.download720 = vimeo.download720p || ev.download720;
    ev.play1080 = vimeo.play1080p || ev.play1080;
    ev.play4k = vimeo.play4k || ev.play4k;
    ev.play720 = vimeo.play720p || ev.play720;
    ev.thumbnail = vimeo.thumbnail || ev.thumbnail;
    ev.downloadsExpire = vimeo.downloadsExpire;
    console.log(`VIMEO_REFRESH ${ev.id} ${Math.round((vimeo.downloadsExpire.getTime() - Date.now()) / 60000)}m`);
    if (!readOnly()) await Repositories.getCurrent().externalVideo.save(ev);
    return ev;
  }

  private static getAxiosConfig() {
    return { headers: { Authorization: "Bearer " + Environment.vimeoToken } };
  }

  public static async getVideoDetails(videoId: string) {
    // The request carries our token, so the id must not be able to name another API path.
    if (!new URL("https://api.vimeo.com/videos/" + videoId).pathname.startsWith("/videos/")) throw new Error("Invalid Vimeo video id");
    const resp = await Axios.get<VimeoVideoResponse>("https://api.vimeo.com/videos/" + videoId, this.getAxiosConfig());
    const result = {
      duration: resp.data.duration,
      download720p: this.getDownloadDetails(resp, "720p"),
      download1080p: this.getDownloadDetails(resp, "1080p"),
      download4k: this.getDownloadDetails(resp, "4k"),
      play720p: this.getFileDetails(resp, "720p"),
      play1080p: this.getFileDetails(resp, "1080p"),
      play4k: this.getFileDetails(resp, "4k"),
      thumbnail: this.getPictureDetails(resp, 640),
      downloadsExpire: this.getDownloadExpiration(resp)
    };
    return result;
  }

  private static getPictureDetails(resp: AxiosResponse<VimeoVideoResponse>, width: number) {
    let result = "";
    resp.data.pictures.sizes?.forEach(s => {
      if (s.width === width) result = s.link_with_play_button;
    });
    return result;
  }

  private static getFileDetails(resp: AxiosResponse<VimeoVideoResponse>, rendition: string) {
    let result = "";
    resp.data.files?.forEach(f => {
      if (f.rendition === rendition) result = f.link;
    });
    return result;
  }

  private static getDownloadDetails(resp: AxiosResponse<VimeoVideoResponse>, rendition: string) {
    let result = "";
    resp.data.download?.forEach(f => {
      if (f.rendition === rendition) result = f.link;
    });
    return result;
  }

  // Any download link we keep can serve a request, so a video with no 720p must not look expired.
  private static getDownloadExpiration(resp: AxiosResponse<VimeoVideoResponse>) {
    const kept = ["720p", "1080p", "4k"];
    const expires = (resp.data.download || []).filter((f: VimeoLink) => kept.includes(f.rendition) && f.expires).map((f: VimeoLink) => new Date(f.expires).getTime());
    return new Date(expires.length > 0 ? Math.min(...expires) : Date.now());
  }
}
