import { Feed } from "@/components/community/feed";
import { previewMockEnabled } from "@/lib/preview-mock";

export default function HomePage() {
  return <Feed demoMode={previewMockEnabled()} />;
}
