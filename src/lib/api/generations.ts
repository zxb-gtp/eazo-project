"use client";

import { request } from "./request";

export type GenerationJobStatus =
  | "queued"
  | "generating"
  | "succeeded"
  | "failed"
  | "canceled"
  | "uncertain";

export type GenerationTimedLyricView = {
  text: string;
  startMs: number;
  endMs: number;
  confidence?: number;
  estimated?: boolean;
};

export interface GenerationJobView {
  id: string;
  status: GenerationJobStatus;
  prompt: string;
  makeInstrumental: boolean;
  aigcWatermarkEnabled: boolean;
  requestedDurationMinMs: number;
  requestedDurationMaxMs: number;
  actualDurationMs: number | null;
  attemptCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  lyrics: string | null;
  timedLyrics: GenerationTimedLyricView[] | null;
  customLyrics?: string | null;
  lyricSource?: "user" | "ai" | null;
  elapsedMs: number;
  softTimeoutReached: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface GenerationQuota {
  limit: number;
  used: number;
  remaining: number;
}

export class GenerationApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "GenerationApiError";
    this.code = code;
    this.status = status;
  }
}

async function parseError(res: Response, fallback: string): Promise<GenerationApiError> {
  const body = (await res.json().catch(() => null)) as
    | { error?: string; message?: string }
    | null;
  return new GenerationApiError(body?.error ?? fallback, res.status, body?.message ?? fallback);
}

export async function createGeneration(input: {
  prompt: string;
  makeInstrumental: boolean;
  clientRequestId: string;
  /** Confirmed lyrics passed verbatim to native `input.lyrics` (used for both AI-written and user-written confirmed drafts). */
  customLyrics?: string;
  /** Origin of the confirmed lyrics: `'ai'` when AI-drafted (possibly user-edited), `'user'` when user-written. */
  lyricSource?: "user" | "ai";
  /** New vocal flow: reject with `lyrics_required` when confirmed lyrics are missing instead of letting the model improvise. */
  requireConfirmedLyrics?: boolean;
}): Promise<{ job: GenerationJobView; reused: boolean }> {
  const res = await request("/api/generations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await parseError(res, "generation_failed");
  const body = (await res.json()) as {
    ok: boolean;
    job: GenerationJobView;
    reused: boolean;
  };
  return { job: body.job, reused: body.reused };
}

export async function fetchGeneration(
  id: string,
  options: { resume?: boolean } = {}
): Promise<GenerationJobView> {
  const suffix = options.resume ? "?resume=1" : "";
  const res = await request(`/api/generations/${encodeURIComponent(id)}${suffix}`, {
    method: "GET",
  });
  if (!res.ok) throw await parseError(res, "generation_unavailable");
  const body = (await res.json()) as { ok: boolean; job: GenerationJobView };
  return body.job;
}

export async function fetchGenerationQuota(): Promise<{
  quota: GenerationQuota;
  abandon?: { limit: number };
  cancel?: { limit: number };
  softTimeoutMs: number;
}> {
  const res = await request("/api/generations/quota", { method: "GET" });
  if (!res.ok) throw await parseError(res, "quota_unavailable");
  const body = (await res.json()) as {
    ok: boolean;
    quota: GenerationQuota;
    abandon?: { limit: number };
    cancel?: { limit: number };
    softTimeoutMs: number;
  };
  return {
    quota: body.quota,
    abandon: body.abandon,
    cancel: body.cancel,
    softTimeoutMs: body.softTimeoutMs,
  };
}

/**
 * Abandons one unconfirmed `uncertain` job (no providerTaskId) for its owner and
 * refunds its daily quota slot, subject to the server-side daily refund cap.
 */
export async function abandonGeneration(id: string): Promise<{
  job: GenerationJobView;
  quota: GenerationQuota;
  abandonRemaining: number;
  abandonLimit: number;
  alreadyAbandoned: boolean;
}> {
  const res = await request(`/api/generations/${encodeURIComponent(id)}/abandon`, {
    method: "POST",
  });
  if (!res.ok) throw await parseError(res, "generation_unavailable");
  const body = (await res.json()) as {
    ok: boolean;
    job: GenerationJobView;
    quota: GenerationQuota;
    abandon?: { limit: number; remaining: number };
    alreadyAbandoned?: boolean;
  };
  return {
    job: body.job,
    quota: body.quota,
    abandonRemaining: body.abandon?.remaining ?? 0,
    abandonLimit: body.abandon?.limit ?? 0,
    alreadyAbandoned: body.alreadyAbandoned === true,
  };
}

export async function fetchGenerationAudioUrl(
  id: string
): Promise<{ url: string; expiresInSec: number }> {
  const res = await request(`/api/generations/${encodeURIComponent(id)}/audio-url`, {
    method: "GET",
  });
  if (!res.ok) throw await parseError(res, "audio_not_ready");
  const body = (await res.json()) as { ok: boolean; url: string; expiresInSec: number };
  return { url: body.url, expiresInSec: body.expiresInSec };
}

export interface CancelGenerationResult {
  job: GenerationJobView;
  alreadyCanceled: boolean;
  preCanceled: boolean;
  cancel: { limit: number; remaining: number };
  quota: GenerationQuota;
}

/**
 * Cancels an active (`queued`/`generating`) job owned by the signed-in user.
 * Releases today's quota and concurrency slot; best-effort cancels upstream
 * `PENDING` tasks. Throws `GenerationApiError` with `code`:
 * `job_not_cancelable` (409), `cancel_limit_reached` (429), `not_found` (404).
 */
export async function cancelGeneration(id: string): Promise<CancelGenerationResult> {
  const res = await request(`/api/generations/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
  });
  if (!res.ok) throw await parseError(res, "cancel_failed");
  return (await res.json()) as CancelGenerationResult;
}

/**
 * Cancels by `clientRequestId` (and optional `jobId`) before the create response
 * has returned. Calling with `clientRequestId` right when the user taps cancel
 * or "use local synth" prevents an in-flight AI submission from billing quota
 * or resurrecting after local fallback.
 */
export async function cancelGenerationByClientRequest(
  clientRequestId: string,
  jobId?: string
): Promise<CancelGenerationResult> {
  const res = await request("/api/generations/cancel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientRequestId, ...(jobId ? { jobId } : {}) }),
  });
  if (!res.ok) throw await parseError(res, "cancel_failed");
  return (await res.json()) as CancelGenerationResult;
}

/** Completed results not yet acknowledged in-app (for the completion reminder). */
export async function fetchPendingGenerations(): Promise<GenerationJobView[]> {
  const res = await request("/api/generations/pending", { method: "GET" });
  if (!res.ok) throw await parseError(res, "generation_unavailable");
  const body = (await res.json()) as { ok: boolean; jobs: GenerationJobView[] };
  return body.jobs;
}

/** Acknowledges completed results so they stop appearing in the pending list. */
export async function acknowledgeGenerations(
  jobIds: string[]
): Promise<{ acknowledged: number }> {
  const res = await request("/api/generations/ack", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobIds }),
  });
  if (!res.ok) throw await parseError(res, "generation_unavailable");
  const body = (await res.json()) as { ok: boolean; acknowledged: number };
  return { acknowledged: body.acknowledged };
}
