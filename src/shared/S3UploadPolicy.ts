const PUBLIC_CONTENT_TYPE_PREFIXES = [
  "image/", "video/", "audio/", "application/pdf", "font/", "application/font-", "application/vnd.ms-fontobject", "text/css", "application/zip"
];
const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;
const DEFAULT_CONTENT_TYPE = "application/octet-stream";
// RFC 7231 type/subtype using RFC 7230 token characters, after parameters are stripped.
const CONTENT_TYPE_PATTERN = /^[a-z0-9!#$%&'*+.^_`|~-]+\/[a-z0-9!#$%&'*+.^_`|~-]+$/;

const EXT_TO_CONTENT_TYPE: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  avif: "image/avif",
  bmp: "image/bmp",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  css: "text/css",
  zip: "application/zip"
};

// public: the calling server marks the object public-read whatever its type. Unset, the ACL follows the content type.
export interface S3ObjectOptions {
  public?: boolean;
}

function normalizeContentType(contentType?: string) {
  return (contentType || "").split(";")[0].trim().toLowerCase();
}

function isAllowedContentType(contentType?: string) {
  const ct = normalizeContentType(contentType);
  if (!ct || ct === "image/svg+xml" || ct === "image/svg") return false;
  return PUBLIC_CONTENT_TYPE_PREFIXES.some(prefix => ct.startsWith(prefix));
}

export function inferContentTypeFromKey(key: string) {
  const base = key.split("?")[0].split("#")[0];
  const ext = base.includes(".") ? base.split(".").pop().toLowerCase() : "";
  return EXT_TO_CONTENT_TYPE[ext] || "";
}

export function s3ObjectAcl(contentType?: string, options?: S3ObjectOptions): "public-read" | undefined {
  return options?.public === true || isAllowedContentType(contentType) ? "public-read" : undefined;
}

// The ACL comes from the resolved type or from the calling server, never from the client.
export function buildS3UploadPolicy(input: { key: string; contentType?: string; size?: number; public?: boolean }) {
  const provided = normalizeContentType(input.contentType);
  const contentType = CONTENT_TYPE_PATTERN.test(provided) ? provided : inferContentTypeFromKey(input.key) || DEFAULT_CONTENT_TYPE;
  const acl = s3ObjectAcl(contentType, { public: input.public });
  const maxBytes = Number.isFinite(input.size) && input.size > 0 ? Math.min(Math.floor(input.size), MAX_UPLOAD_BYTES) : MAX_UPLOAD_BYTES;
  const conditions: (["eq", string, string] | ["content-length-range", number, number] | { acl: string })[] = [["eq", "$Content-Type", contentType], ["content-length-range", 1, maxBytes]];
  if (acl) conditions.push({ acl });
  return { contentType, conditions, acl };
}
