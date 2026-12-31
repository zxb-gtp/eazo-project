import { createHash, createHmac } from "node:crypto";

export interface AudioStorage {
  putObject(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  getSignedUrl(key: string, ttlSec?: number): Promise<string>;
}

export class AudioStorageError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = "AudioStorageError";
    this.code = code;
    this.status = status;
  }
}

export interface S3StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export type AudioStorageEnv = Record<string, string | undefined>;

export const DEFAULT_SIGNED_URL_TTL_SEC = 15 * 60;

export function getS3StorageConfig(env: AudioStorageEnv = process.env): S3StorageConfig | null {
  const endpoint = (env.AUDIO_STORAGE_ENDPOINT ?? "").trim();
  const region = (env.AUDIO_STORAGE_REGION ?? "").trim();
  const bucket = (env.AUDIO_STORAGE_BUCKET ?? "").trim();
  const accessKeyId = (env.AUDIO_STORAGE_ACCESS_KEY_ID ?? "").trim();
  const secretAccessKey = (env.AUDIO_STORAGE_SECRET_ACCESS_KEY ?? "").trim();
  if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) return null;
  const forcePathStyleRaw = (env.AUDIO_STORAGE_FORCE_PATH_STYLE ?? "true").trim().toLowerCase();
  return {
    endpoint,
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle: !["false", "0", "off"].includes(forcePathStyleRaw),
  };
}

export interface EazoStorageConfig {
  appId: string;
  apiBase: string;
}

export interface EazoStorageCredentials {
  uploadUrl: string;
  publicUrl: string;
  key: string;
  bucket?: string;
  region?: string;
  expiration?: string;
}

export type AudioStorageDriver = "auto" | "s3" | "eazo";

export function getEazoStorageConfig(env: AudioStorageEnv = process.env): EazoStorageConfig | null {
  const appId = (env.EAZO_APP_ID ?? "").trim();
  if (!appId) return null;
  const apiBase = (
    env.EAZO_PLATFORM_API_BASE ??
    env.EAZO_API_BASE ??
    env.NEXT_PUBLIC_EAZO_API_BASE ??
    env.NEXT_PUBLIC_EAZO_PLATFORM_API_BASE ??
    "https://eazo.ai"
  )
    .trim()
    .replace(/\/+$/, "");
  if (!apiBase) return null;
  return { appId, apiBase };
}

function isTruthyFlag(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

/**
 * Decides which storage backend to use.
 * - auto (default): an explicit S3-compatible configuration wins; otherwise Eazo's
 *   built-in object storage is used in a real Eazo runtime (real app id + private key,
 *   never in local preview mock).
 * - s3 / eazo: force one backend.
 */
export function resolveAudioStorageDriver(env: AudioStorageEnv = process.env): AudioStorageDriver | null {
  const raw = (env.AUDIO_STORAGE_DRIVER ?? "auto").trim().toLowerCase();
  if (raw === "none" || raw === "off" || raw === "disabled") return null;
  if (raw === "s3") return getS3StorageConfig(env) ? "s3" : null;
  if (raw === "eazo") return getEazoStorageConfig(env) ? "eazo" : null;
  if (getS3StorageConfig(env)) return "s3";
  if (isTruthyFlag(env.EAZO_LOCAL_PREVIEW_MOCK)) return null;
  if (getEazoStorageConfig(env) && (env.EAZO_PRIVATE_KEY ?? "").trim()) return "eazo";
  return null;
}

export function storageKeyForGeneration(jobId: string, format: "mp3" | "wav"): string {
  return `generation/${jobId}/audio.${format}`;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hmac(key: string | Buffer, value: string): Buffer {
  return createHmac("sha256", key).update(value, "utf8").digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeKeyPath(key: string): string {
  return key
    .split("/")
    .filter((segment) => segment.length > 0)
    .map(encodeRfc3986)
    .join("/");
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

function normalizeHeaderValue(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export interface PresignInput {
  method: "GET" | "PUT" | "DELETE";
  key: string;
  expiresSec: number;
  now?: Date;
  extraHeaders?: Record<string, string>;
}

/** AWS SigV4 query-string presigning for S3-compatible private buckets. */
export function presignS3Url(config: S3StorageConfig, input: PresignInput): string {
  const endpoint = new URL(config.endpoint);
  const protocol = endpoint.protocol;
  let host = endpoint.host;
  const basePath = endpoint.pathname.replace(/\/+$/, "");
  const encodedKey = encodeKeyPath(input.key);
  const canonicalUri = config.forcePathStyle
    ? `${basePath}/${encodeRfc3986(config.bucket)}/${encodedKey}`
    : `${basePath}/${encodedKey}`;
  if (!config.forcePathStyle) host = `${config.bucket}.${endpoint.host}`;

  const now = input.now ?? new Date();
  const { amzDate, dateStamp } = formatAmzDate(now);
  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const expires = Math.max(1, Math.min(604_800, Math.floor(input.expiresSec)));

  const params: Array<[string, string]> = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${config.accessKeyId}/${credentialScope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expires)],
    ["X-Amz-SignedHeaders", ""],
  ];

  const headers = new Map<string, string>();
  headers.set("host", host);
  for (const [name, value] of Object.entries(input.extraHeaders ?? {})) {
    headers.set(name.toLowerCase(), normalizeHeaderValue(value));
  }
  const signedHeaderNames = [...headers.keys()].sort();
  params[4] = ["X-Amz-SignedHeaders", signedHeaderNames.join(";")];
  const canonicalHeaders = signedHeaderNames
    .map((name) => `${name}:${headers.get(name) ?? ""}\n`)
    .join("");
  const canonicalQuery = params
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
    .sort(([ak, av], [bk, bv]) =>
      ak === bk ? (av < bv ? -1 : av > bv ? 1 : 0) : ak < bk ? -1 : 1
    )
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

  const canonicalRequest = [
    input.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaderNames.join(";"),
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, config.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  return `${protocol}//${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export class S3AudioStorage implements AudioStorage {
  private readonly config: S3StorageConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;

  constructor(
    config: S3StorageConfig,
    options: { fetchImpl?: typeof fetch; now?: () => Date } = {}
  ) {
    this.config = config;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  async putObject(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const url = presignS3Url(this.config, {
      method: "PUT",
      key,
      expiresSec: 300,
      now: this.now(),
      extraHeaders: { "content-type": contentType },
    });
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: Buffer.from(bytes),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      throw new AudioStorageError(
        "storage_unreachable",
        error instanceof Error ? error.message : "Audio storage upload failed"
      );
    }
    if (!response.ok) {
      throw new AudioStorageError(
        "storage_upload_failed",
        `Audio storage rejected upload (HTTP ${response.status})`,
        response.status
      );
    }
  }

  async getSignedUrl(key: string, ttlSec = DEFAULT_SIGNED_URL_TTL_SEC): Promise<string> {
    return presignS3Url(this.config, {
      method: "GET",
      key,
      expiresSec: Math.max(60, Math.min(3600, ttlSec)),
      now: this.now(),
    });
  }
}

/**
 * Eazo built-in object storage adapter.
 *
 * Uploads use the platform-issued presigned PUT URL (same contract as
 * `@eazo/sdk`'s `storage.getCredentials`). The object key persisted in our DB is
 * the relative path we choose; playback asks the platform for the durable CDN
 * URL on demand, so no storage URL is ever written to the database.
 *
 * Platform note: Eazo object-storage URLs are durable and may be publicly
 * reachable if copied out. Access is gated by our authenticated API routes; if
 * strict private ACLs become a hard requirement, point AUDIO_STORAGE_* at a
 * private S3-compatible bucket instead (same AudioStorage interface).
 */
export class EazoAudioStorage implements AudioStorage {
  private readonly config: EazoStorageConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(
    config: EazoStorageConfig,
    options: { fetchImpl?: typeof fetch } = {}
  ) {
    this.config = config;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async fetchCredentials(path: string): Promise<EazoStorageCredentials> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.apiBase}/api/open/storage-credentials`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appId: this.config.appId, path }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new AudioStorageError(
        "storage_unreachable",
        error instanceof Error ? error.message : "Eazo storage is unreachable"
      );
    }
    if (!response.ok) {
      let message = `Eazo storage credentials failed (HTTP ${response.status})`;
      try {
        const body = (await response.json()) as { message?: unknown };
        if (typeof body?.message === "string" && body.message) message = body.message;
      } catch {
        // Keep the status-based message.
      }
      throw new AudioStorageError("storage_upload_failed", message, response.status);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new AudioStorageError("storage_invalid_response", "Eazo storage returned invalid JSON");
    }
    const data = (payload as { data?: unknown })?.data ?? payload;
    const credentials = data as Partial<EazoStorageCredentials> | null;
    if (
      !credentials ||
      typeof credentials.uploadUrl !== "string" ||
      typeof credentials.publicUrl !== "string"
    ) {
      throw new AudioStorageError(
        "storage_invalid_response",
        "Eazo storage response is missing uploadUrl/publicUrl"
      );
    }
    return credentials as EazoStorageCredentials;
  }

  async putObject(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const credentials = await this.fetchCredentials(key);
    let response: Response;
    try {
      response = await this.fetchImpl(credentials.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: Buffer.from(bytes),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      throw new AudioStorageError(
        "storage_unreachable",
        error instanceof Error ? error.message : "Eazo storage upload failed"
      );
    }
    if (!response.ok) {
      throw new AudioStorageError(
        "storage_upload_failed",
        `Eazo storage rejected upload (HTTP ${response.status})`,
        response.status
      );
    }
  }

  async getSignedUrl(key: string): Promise<string> {
    const credentials = await this.fetchCredentials(key);
    return credentials.publicUrl;
  }
}

export function getAudioStorage(env: AudioStorageEnv = process.env): AudioStorage | null {
  const driver = resolveAudioStorageDriver(env);
  if (driver === "s3") {
    const config = getS3StorageConfig(env);
    return config ? new S3AudioStorage(config) : null;
  }
  if (driver === "eazo") {
    const config = getEazoStorageConfig(env);
    return config ? new EazoAudioStorage(config) : null;
  }
  return null;
}
