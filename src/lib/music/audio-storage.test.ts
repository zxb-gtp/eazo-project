import test from "node:test";
import assert from "node:assert/strict";
import {
  presignS3Url,
  getS3StorageConfig,
  S3AudioStorage,
  EazoAudioStorage,
  getAudioStorage,
  resolveAudioStorageDriver,
  AudioStorageError,
} from "./audio-storage";

const baseConfig = {
  endpoint: "https://s3.example.test",
  region: "cn-beijing",
  bucket: "private-audio",
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "SECRETEXAMPLE",
  forcePathStyle: true,
};

test("returns null config unless every storage field is present", () => {
  assert.equal(getS3StorageConfig({}), null);
  assert.equal(
    getS3StorageConfig({
      AUDIO_STORAGE_ENDPOINT: "https://s3.example.test",
      AUDIO_STORAGE_REGION: "cn-beijing",
      AUDIO_STORAGE_BUCKET: "bucket",
      AUDIO_STORAGE_ACCESS_KEY_ID: "key",
    }),
    null
  );
  const config = getS3StorageConfig({
    AUDIO_STORAGE_ENDPOINT: "https://s3.example.test",
    AUDIO_STORAGE_REGION: "cn-beijing",
    AUDIO_STORAGE_BUCKET: "bucket",
    AUDIO_STORAGE_ACCESS_KEY_ID: "key",
    AUDIO_STORAGE_SECRET_ACCESS_KEY: "secret",
  });
  assert.ok(config?.forcePathStyle);
});

test("presigns path-style GET URLs deterministically with SigV4 query params", () => {
  const url = new URL(
    presignS3Url(baseConfig, {
      method: "GET",
      key: "generation/job-1/audio.mp3",
      expiresSec: 900,
      now: new Date("2026-12-31T00:00:00Z"),
    })
  );
  assert.equal(url.origin, "https://s3.example.test");
  assert.equal(url.pathname, "/private-audio/generation/job-1/audio.mp3");
  assert.equal(url.searchParams.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
  assert.equal(
    url.searchParams.get("X-Amz-Credential"),
    "AKIDEXAMPLE/20261231/cn-beijing/s3/aws4_request"
  );
  assert.equal(url.searchParams.get("X-Amz-Date"), "20261231T000000Z");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "900");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "host");
  assert.match(url.searchParams.get("X-Amz-Signature") ?? "", /^[0-9a-f]{64}$/);
  const again = presignS3Url(baseConfig, {
    method: "GET",
    key: "generation/job-1/audio.mp3",
    expiresSec: 900,
    now: new Date("2026-12-31T00:00:00Z"),
  });
  assert.equal(url.toString(), again);
});

test("presigns virtual-hosted PUT with signed content-type header", () => {
  const url = new URL(
    presignS3Url(
      { ...baseConfig, forcePathStyle: false },
      {
        method: "PUT",
        key: "generation/job 1/audio.wav",
        expiresSec: 300,
        now: new Date("2026-12-31T00:00:00Z"),
        extraHeaders: { "content-type": "audio/wav" },
      }
    )
  );
  assert.equal(url.host, "private-audio.s3.example.test");
  assert.equal(url.pathname, "/generation/job%201/audio.wav");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-type;host");
});

test("putObject signs and sends content-type, and surfaces storage errors", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const storage = new S3AudioStorage(baseConfig, {
    now: () => new Date("2026-12-31T00:00:00Z"),
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(null, { status: 200 });
    }) as typeof fetch,
  });
  await storage.putObject("generation/j1/audio.mp3", new Uint8Array([1, 2, 3]), "audio/mpeg");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init?.method, "PUT");
  assert.deepEqual((calls[0].init?.headers as Record<string, string>)["Content-Type"], "audio/mpeg");
  assert.ok(new URL(calls[0].url).searchParams.get("X-Amz-Signature"));

  const failing = new S3AudioStorage(baseConfig, {
    fetchImpl: (async () => new Response("denied", { status: 403 })) as typeof fetch,
  });
  await assert.rejects(
    () => failing.putObject("k", new Uint8Array([1]), "audio/mpeg"),
    (error: unknown) => error instanceof AudioStorageError && error.code === "storage_upload_failed"
  );
});

const s3Env = {
  AUDIO_STORAGE_ENDPOINT: "https://s3.example.test",
  AUDIO_STORAGE_REGION: "cn-beijing",
  AUDIO_STORAGE_BUCKET: "private-audio",
  AUDIO_STORAGE_ACCESS_KEY_ID: "AKIDEXAMPLE",
  AUDIO_STORAGE_SECRET_ACCESS_KEY: "SECRETEXAMPLE",
};

test("auto storage driver prefers explicit S3, otherwise uses Eazo built-in storage only in a real Eazo runtime", () => {
  assert.equal(resolveAudioStorageDriver({ ...s3Env, EAZO_APP_ID: "app-real", EAZO_PRIVATE_KEY: "k" }), "s3");
  assert.equal(resolveAudioStorageDriver({ EAZO_APP_ID: "app-real", EAZO_PRIVATE_KEY: "k" }), "eazo");
  assert.equal(
    resolveAudioStorageDriver({ EAZO_APP_ID: "local-preview", EAZO_PRIVATE_KEY: "k", EAZO_LOCAL_PREVIEW_MOCK: "1" }),
    null
  );
  assert.equal(resolveAudioStorageDriver({ EAZO_APP_ID: "app-real" }), null);
  assert.equal(
    resolveAudioStorageDriver({ EAZO_APP_ID: "local-preview", AUDIO_STORAGE_DRIVER: "eazo" }),
    "eazo"
  );
  assert.equal(resolveAudioStorageDriver({ AUDIO_STORAGE_DRIVER: "s3" }), null);
  assert.equal(resolveAudioStorageDriver({ AUDIO_STORAGE_DRIVER: "none", ...s3Env }), null);
  assert.ok(getAudioStorage(s3Env) instanceof S3AudioStorage);
  assert.ok(getAudioStorage({ EAZO_APP_ID: "app-real", EAZO_PRIVATE_KEY: "k" }) instanceof EazoAudioStorage);
  assert.equal(getAudioStorage({ EAZO_APP_ID: "local-preview", EAZO_LOCAL_PREVIEW_MOCK: "1" }), null);
});

test("Eazo storage requests credentials, uploads with content-type, and resolves playback URL on demand", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const storage = new EazoAudioStorage(
    { appId: "app-123", apiBase: "https://eazo.example.test" },
    {
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });
        if (url.endsWith("/api/open/storage-credentials")) {
          return new Response(
            JSON.stringify({
              data: {
                uploadUrl: "https://s3.example.test/presigned-put",
                publicUrl: "https://cdn.example.test/app-contents/abc/generation/j1/audio.mp3",
                key: "app-contents/abc/generation/j1/audio.mp3",
                bucket: "eazo-app-contents",
                region: "auto",
                expiration: "2026-12-31T00:15:00Z",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(null, { status: 200 });
      }) as typeof fetch,
    }
  );

  await storage.putObject("generation/j1/audio.mp3", new Uint8Array([1, 2, 3]), "audio/mpeg");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://eazo.example.test/api/open/storage-credentials");
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    appId: "app-123",
    path: "generation/j1/audio.mp3",
  });
  assert.equal(calls[1].url, "https://s3.example.test/presigned-put");
  assert.equal(calls[1].init?.method, "PUT");
  assert.equal((calls[1].init?.headers as Record<string, string>)["Content-Type"], "audio/mpeg");

  const playbackUrl = await storage.getSignedUrl("generation/j1/audio.mp3");
  assert.equal(playbackUrl, "https://cdn.example.test/app-contents/abc/generation/j1/audio.mp3");
  assert.equal(calls.length, 3);

  const rejecting = new EazoAudioStorage(
    { appId: "app-123", apiBase: "https://eazo.example.test" },
    {
      fetchImpl: (async () =>
        new Response(JSON.stringify({ message: "storage quota exceeded" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch,
    }
  );
  await assert.rejects(
    () => rejecting.putObject("generation/j1/audio.mp3", new Uint8Array([1]), "audio/mpeg"),
    (error: unknown) =>
      error instanceof AudioStorageError &&
      error.code === "storage_upload_failed" &&
      error.message.includes("storage quota exceeded")
  );

  const malformed = new EazoAudioStorage(
    { appId: "app-123", apiBase: "https://eazo.example.test" },
    {
      fetchImpl: (async () => new Response(JSON.stringify({ data: {} }), { status: 200 })) as typeof fetch,
    }
  );
  await assert.rejects(
    () => malformed.putObject("k", new Uint8Array([1]), "audio/mpeg"),
    (error: unknown) => error instanceof AudioStorageError && error.code === "storage_invalid_response"
  );
});
