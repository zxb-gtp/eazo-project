import { AppShell } from "@/components/layout/app-shell";
import { Feed } from "@/components/community/feed";

export default function HomePage() {
  return (
    <AppShell>
      <Feed />
    </AppShell>
  );
}
