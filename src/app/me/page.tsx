import { MyTracks } from "@/components/me/my-tracks";
import { previewMockEnabled } from "@/lib/preview-mock";

export default function MePage() {
  return <MyTracks demoMode={previewMockEnabled()} />;
}
