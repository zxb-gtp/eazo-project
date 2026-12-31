import { notFound } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { RhythmGame, type GameTrack } from "@/components/rhythm/rhythm-game";
import { getTrackById } from "@/lib/db/queries";
import { DEFAULT_TEMPLATE_ID } from "@/lib/game/templates";
import { DEFAULT_SIGNED_URL_TTL_SEC, getAudioStorage } from "@/lib/music/audio-storage";
import { resolveTrackPlayback } from "@/lib/music/playback";

function toInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

/**
 * /play/[id] — rhythm gameplay.
 * id === "preview" renders an unpublished draft from query params
 * (bpm, difficulty, coverSeed, chartSeed, sourceType, title, tpl).
 * Published tracks always use their creator-assigned templateId —
 * players cannot switch templates.
 */
export default async function PlayPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;

  if (id === "preview") {
    const sp = await searchParams;
    const sourceType = sp.sourceType === "imported" ? "imported" : "generated";
    const tpl = typeof sp.tpl === "string" ? sp.tpl : DEFAULT_TEMPLATE_ID;
    const audioSource =
      sp.audioSource === "ai" ? "ai" : sourceType === "imported" ? "imported" : "local_synth";
    const durationParam = Number(sp.durationMs);
    const track: GameTrack = {
      id: "preview",
      title: typeof sp.title === "string" ? sp.title.slice(0, 40) : "未命名作品",
      bpm: toInt(typeof sp.bpm === "string" ? sp.bpm : undefined, 120),
      difficulty: Math.min(12, Math.max(1, toInt(typeof sp.difficulty === "string" ? sp.difficulty : undefined, 6))),
      coverSeed: toInt(typeof sp.coverSeed === "string" ? sp.coverSeed : undefined, 1),
      chartSeed: toInt(typeof sp.chartSeed === "string" ? sp.chartSeed : undefined, 1),
      templateId: tpl,
      sourceType,
      audioSource,
      audioDurationMs: Number.isFinite(durationParam) && durationParam > 0 ? durationParam : null,
      generationJobId: typeof sp.generationJobId === "string" ? sp.generationJobId : null,
    };
    return (
      <AppShell>
        <RhythmGame track={track} preview />
      </AppShell>
    );
  }

  const row = await getTrackById(id);
  if (!row) notFound();

  const audioSource =
    row.audioSource === "ai"
      ? "ai"
      : row.audioSource === "imported" || row.sourceType === "imported"
        ? "imported"
        : "local_synth";
  // 取链降级: if the AI audio link can't be resolved (storage off, missing key,
  // or getSignedUrl throws), play local synth instead of failing the load screen.
  const playback = await resolveTrackPlayback(
    { audioSource, audioStorageKey: row.audioStorageKey },
    {
      storage: getAudioStorage(),
      ttlSec: DEFAULT_SIGNED_URL_TTL_SEC,
      onSignedUrlError: (error) => {
        console.warn(
          "[play] ai audio link unavailable, falling back to local synth",
          id,
          error instanceof Error ? error.message : error
        );
      },
    }
  );

  const track: GameTrack = {
    id: row.id,
    title: row.title,
    artist: row.artist,
    bpm: row.bpm,
    difficulty: row.difficulty,
    coverSeed: row.coverSeed,
    chartSeed: row.chartSeed,
    templateId: row.templateId,
    sourceType: row.sourceType === "imported" ? "imported" : "generated",
    audioSource: playback.audioSource,
    audioDurationMs: row.audioDurationMs,
    audioUrl: playback.audioUrl,
    audioFallback: playback.audioFallback,
    lyrics: row.lyrics,
    timedLyrics: row.timedLyrics,
  };

  return (
    <AppShell>
      <RhythmGame track={track} />
    </AppShell>
  );
}
