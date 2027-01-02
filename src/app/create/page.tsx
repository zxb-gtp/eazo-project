import { Studio } from "@/components/create/studio";
import { previewMockEnabled } from "@/lib/preview-mock";

export default async function CreatePage({
  searchParams,
}: {
  searchParams: Promise<{ remix?: string | string[] }>;
}) {
  const sp = await searchParams;
  const remix = typeof sp.remix === "string" ? sp.remix : null;
  return <Studio remixParam={remix} demoMode={previewMockEnabled()} />;
}
