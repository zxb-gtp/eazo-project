import { notFound } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { RhythmGame, type GameTrack } from "@/components/rhythm/rhythm-game";
import { getTrackById } from "@/lib/db/queries";
import { DEFAULT_TEMPLATE_ID } from "@/lib/game/templates";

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
    const track: GameTrack = {
      id: "preview",
      title: typeof sp.title === "string" ? sp.title.slice(0, 40) : "未命名作品",
      bpm: toInt(typeof sp.bpm === "string" ? sp.bpm : undefined, 120),
      difficulty: Math.min(12, Math.max(1, toInt(typeof sp.difficulty === "string" ? sp.difficulty : undefined, 6))),
      coverSeed: toInt(typeof sp.coverSeed === "string" ? sp.coverSeed : undefined, 1),
      chartSeed: toInt(typeof sp.chartSeed === "string" ? sp.chartSeed : undefined, 1),
      templateId: tpl,
      sourceType,
    };
    return (
      <AppShell>
        <RhythmGame track={track} preview />
      </AppShell>
    );
  }

  const row = await getTrackById(id);
  if (!row) notFound();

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
  };

  return (
    <AppShell>
      <RhythmGame track={track} />
    </AppShell>
  );
}
