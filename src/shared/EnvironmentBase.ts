import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Settings shared by the storage and auth helpers. Environment.init fills them in.
export class EnvironmentBase {
  static appEnv: string;
  static appName: string;
  static s3Bucket: string;
  static contentRoot: string;
  static encryptionKey: string;
  static fileStore: string;
  static jwtSecret: string;
  static mailSystem: string;

  // Reads config/<env>.json from the working directory, which is right both locally and in Lambda (/var/task/config).
  static readConfig(environment: string): Record<string, string> {
    const env = environment.toLowerCase();
    const file = ["dev", "demo", "staging", "prod", "selfhost"].includes(env) ? env : "dev";
    return JSON.parse(readFileSync(resolve("config", file + ".json"), "utf8"));
  }
}
