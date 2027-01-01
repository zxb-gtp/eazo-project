import { Studio } from "@/components/create/studio";

export default async function CreatePage({
  searchParams,
}: {
  searchParams: Promise<{ remix?: string | string[] }>;
}) {
  const sp = await searchParams;
  const remix = typeof sp.remix === "string" ? sp.remix : null;
  return <Studio remixParam={remix} />;
}
