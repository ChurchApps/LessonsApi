const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export class UniqueIdHelper {
  static isMissing(obj: unknown) {
    return obj === undefined || obj === null || obj.toString() === "";
  }

  // Row ids, not secrets.
  static shortId() {
    let result = "";
    for (let i = 0; i < 11; i++) result += CHARS[Math.floor(Math.random() * CHARS.length)];
    return result;
  }
}
