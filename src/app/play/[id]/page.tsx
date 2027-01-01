import { notFound } from "next/navigation";
import { RhythmGame, type GameTrack } from "@/components/rhythm/rhythm-game";
import { getTrackById } from "@/lib/db/queries";
import { DEFAULT_TEMPLATE_ID } from "@/lib/game/templates";
import { DEFAULT_SIGNED_URL_TTL_SEC, getAudioStorage } from "@/lib/music/audio-storage";
import { resolveTrackPlayback, sharedPlaybackSignedUrlCache } from "@/lib/music/playback";
import { previewMockEnabled } from "@/lib/preview-mock";

function toInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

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
      sp.audioSource === "ai"
        ? "ai"
        : sp.audioSource === "local_synth"
          ? "local_synth"
          : sourceType === "imported"
            ? "imported"
            : "local_synth";
    const durationParam = Number(sp.durationMs);
    const track: GameTrack = {
      id: "preview",
      title: typeof sp.title === "string" ? sp.title.slice(0, 40) : "未命名作品",
      artist: typeof sp.artist === "string" ? sp.artist.slice(0, 40) : "夜行客",
      bpm: toInt(typeof sp.bpm === "string" ? sp.bpm : undefined, 120),
      difficulty: Math.min(12, Math.max(1, toInt(typeof sp.difficulty === "string" ? sp.difficulty : undefined, 6))),
      coverSeed: toInt(typeof sp.coverSeed === "string" ? sp.coverSeed : undefined, 1),
      chartSeed: toInt(typeof sp.chartSeed === "string" ? sp.chartSeed : undefined, 1),
      templateId: tpl,
      sourceType,
      audioSource,
      audioDurationMs: Number.isFinite(durationParam) && durationParam > 0 ? durationParam : null,
      generationJobId: typeof sp.generationJobId === "string" ? sp.generationJobId : null,
      phaseSec: typeof sp.phaseSec === "string" && Number.isFinite(Number(sp.phaseSec)) ? Number(sp.phaseSec) : null,
      hasVocals: sp.hasVocals === "1",
      lyrics: typeof sp.lyrics === "string" ? sp.lyrics.slice(0, 2000) : null,
      lyricSource: typeof sp.lyricSource === "string" ? sp.lyricSource : null,
      lyricEdited: sp.lyricEdited === "1",
    };
    return <RhythmGame track={track} preview demoSynth={previewMockEnabled()} />;
  }

  const row = await getTrackById(id);
  if (!row) notFound();

  const audioSource =
    row.audioSource === "ai" ? "ai" : row.audioSource === "local_synth" ? "local_synth" : "imported";

  const playback = await resolveTrackPlayback(
    { audioSource, audioStorageKey: row.audioStorageKey },
    {
      storage: getAudioStorage(),
      ttlSec: DEFAULT_SIGNED_URL_TTL_SEC,
      signedUrlCache: sharedPlaybackSignedUrlCache,
      onSignedUrlError: () => {
        // Fallback to local synth silently in gameplay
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
    audioUrl: (row as { audioUrl?: string | null }).audioUrl || playback.audioUrl,
    coverUrl: (row as { coverUrl?: string | null }).coverUrl ?? null,
    audioFallback: playback.audioFallback,
    lyrics: row.lyrics,
    timedLyrics: row.timedLyrics,
    hasVocals: row.hasVocals,
    lyricSource: row.lyricSource,
    lyricEdited: row.lyricEdited,
  };

  return <RhythmGame track={track} demoSynth={previewMockEnabled()} />;
}
