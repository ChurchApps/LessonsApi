import { AwsHelper, EnvironmentBase } from "@churchapps/apihelper";
import { readFileSync } from "node:fs";

export class Environment extends EnvironmentBase {
  static transcodePipeline: string;
  static transcodePreset: string;
  static ipGeoKey: string;
  static vimeoToken: string;
  static hubspotKey: string;
  static mauticUrl: string;
  static mauticUser: string;
  static mauticPassword: string;
  static retryDelayMs = 250;

  // apihelper turns many SSM failures (including throttling) into empty values.
  // Retry required keys during cold starts and fail closed if still unavailable.
  private static async required(name: string, param: string, env: string) {
    const file = process.env[name + "_FILE"];
    const value = file ? readFileSync(file, "utf8").trim() : process.env[name];
    if (value) return value;
    if (env !== "prod") throw new Error("Missing " + name);
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, this.retryDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random())));
      const secret = await AwsHelper.readParameter("/prod/" + param);
      if (secret) return secret;
    }
    throw new Error("Missing /prod/" + param);
  }

  static override async populateBase(data: Record<string, unknown>, _app: string, env: string) {
    Object.assign(EnvironmentBase, {
      appName: data.appName,
      appEnv: data.appEnv,
      fileStore: data.fileStore,
      contentRoot: process.env.CONTENT_ROOT || data.contentRoot,
      s3Bucket: data.s3Bucket,
      mailSystem: data.mailSystem,
      encryptionKey: await this.required("ENCRYPTION_KEY", "encryptionKey", env),
      jwtSecret: await this.required("JWT_SECRET", "jwtSecret", env)
    });
  }

  static async init(environment: string) {
    const data = await this.initBase(environment, { appName: "lessonsApi", fileMap: { selfhost: "selfhost.json" } });
    this.transcodePipeline = data.transcodePipeline;
    this.transcodePreset = data.transcodePreset;
    const optional = async (name: string, param: string) => process.env[name] ||
      (environment === "prod" ? await AwsHelper.readParameter("/prod/" + param) : "");
    this.hubspotKey = await optional("HUBSPOT_KEY", "hubspotKey");
    this.ipGeoKey = await optional("IP_GEO_KEY", "ipGeoKey");
    this.vimeoToken = await optional("VIMEO_TOKEN", "vimeoToken");
    this.mauticUrl = await optional("MAUTIC_URL", "mauticUrl");
    this.mauticUser = await optional("MAUTIC_USER", "mauticUser");
    this.mauticPassword = await optional("MAUTIC_PASSWORD", "mauticPassword");
  }
}
