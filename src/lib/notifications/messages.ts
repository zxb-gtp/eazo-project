import type { Track } from "@/lib/db/schema/tracks";

/** 通知文案的最小契约，供 cron 与 test 两条路由共享。 */
export interface NotificationMessage {
  title: string;
  body: string;
}

type DigestItem = Pick<Track, "title" | "artist" | "likesCount">;

/** 点赞数格式化：>=1000 显示为一位小数的 k，否则原样输出。 */
function formatLikes(count: number): string {
  return count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);
}

/**
 * 构造每日摘要文案（服务端中文直出，不进 i18next）。
 * 作品不足 3 条时只列已有；0 条时走业务兜底，绝不出现模板话术。
 */
export function buildDailyDigestMessage(
  tracks: readonly DigestItem[]
): NotificationMessage {
  const title = "午夜霓虹 · 今日热门";

  if (tracks.length === 0) {
    return {
      title,
      body: "广场还没有作品，去合成站点亮第一首歌吧。",
    };
  }

  const lines = tracks.map(
    (track, index) =>
      `${index + 1}. 《${track.title}》 @${track.artist} · ${formatLikes(track.likesCount)} 赞`
  );

  return {
    title,
    body: `今夜最亮的 ${tracks.length} 首：\n${lines.join("\n")}\n来广场听听大家都在玩什么。`,
  };
}

/** 构造测试推送文案。 */
export function buildTestMessage(callerLabel: string): NotificationMessage {
  return {
    title: "午夜霓虹 · 测试推送",
    body: `${callerLabel}，这是一条来自午夜霓虹的测试推送。去广场看看今天的热门作品吧。`,
  };
}
