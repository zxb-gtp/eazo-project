import { Suspense } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { Studio } from "@/components/create/studio";

export default function CreatePage() {
  return (
    <AppShell>
      <Suspense fallback={<div className="h-full bg-[var(--neon-bg)]" />}>
        <Studio />
      </Suspense>
    </AppShell>
  );
}
