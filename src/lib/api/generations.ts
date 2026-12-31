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
  softTimeoutMs: number;
}> {
  const res = await request("/api/generations/quota", { method: "GET" });
  if (!res.ok) throw await parseError(res, "quota_unavailable");
  const body = (await res.json()) as {
    ok: boolean;
    quota: GenerationQuota;
    abandon?: { limit: number };
    softTimeoutMs: number;
  };
  return { quota: body.quota, abandon: body.abandon, softTimeoutMs: body.softTimeoutMs };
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
