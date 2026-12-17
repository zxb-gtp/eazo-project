import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  getTrackById,
  listMyTracks,
  listTracks,
} from "@/lib/db/queries/tracks";
import type { Track } from "@/lib/db/schema/tracks";

/** 列表摘要：裁剪掉 liked / prompt / seed 等无关字段。 */
export interface TrackSummary {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  difficulty: number;
  tags: string[];
  templateId: string;
  likesCount: number;
  playsCount: number;
  /** ISO 8601 字符串，兼容 DB(Date) 与 JSON(string) 两种 createdAt 形态。 */
  createdAt: string;
}

/** 详情：创作 / 复现所需的完整参数。 */
export interface TrackDetail extends TrackSummary {
  userId: string;
  prompt: string | null;
  sourceType: "generated" | "imported";
  coverSeed: number;
  chartSeed: number;
}

/** 与 filter-tracks.timeOf 同源的时间归一化，输出稳定 ISO 字符串。 */
function toIsoString(value: Date | string): string {
  const ms = typeof value === "string" ? Date.parse(value) : value.getTime();
  return new Date(Number.isFinite(ms) ? ms : 0).toISOString();
}

function toSummary(track: Track): TrackSummary {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    bpm: track.bpm,
    difficulty: track.difficulty,
    tags: track.tags ?? [],
    templateId: track.templateId,
    likesCount: track.likesCount,
    playsCount: track.playsCount,
    createdAt: toIsoString(track.createdAt),
  };
}

function toDetail(track: Track): TrackDetail {
  return {
    ...toSummary(track),
    userId: track.userId,
    prompt: track.prompt,
    sourceType: track.sourceType as "generated" | "imported",
    coverSeed: track.coverSeed,
    chartSeed: track.chartSeed,
  };
}

function jsonResult(payload: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function errorResult(text: string): CallToolResult {
  return {
    content: [{ type: "text", text }],
    isError: true,
  };
}

/**
 * 注册三个只读作品工具。
 *
 * 安全约定：list_my_tracks 的 userId 只从本闭包注入，绝不进入 inputSchema，
 * 因此调用方无法传入他人 userId 越权读取。本模块不含任何写工具。
 */
export function registerReadOnlyTrackTools(server: McpServer, userId: string): void {
  server.registerTool(
    "list_tracks",
    {
      title: "列出广场作品",
      description: "列出社区广场最新作品摘要。只读，不修改任何数据。",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(10)
          .describe("返回条数 1-50，默认 10"),
      },
    },
    async ({ limit }) => {
      try {
        const tracks = await listTracks({ limit });
        const summaries = tracks.map(toSummary);
        return jsonResult({ tracks: summaries, count: summaries.length });
      } catch (err) {
        console.error("[mcp] list_tracks failed", err);
        return errorResult("列出作品失败");
      }
    }
  );

  server.registerTool(
    "get_track",
    {
      title: "查询作品详情",
      description: "按 UUID 查询一首作品的完整参数。只读。",
      inputSchema: {
        id: z.string().uuid().describe("作品 UUID"),
      },
    },
    async ({ id }) => {
      try {
        const track = await getTrackById(id);
        if (!track) return errorResult(`未找到该作品：${id}`);
        return jsonResult({ track: toDetail(track) });
      } catch (err) {
        console.error("[mcp] get_track failed", err);
        return errorResult(`查询作品失败：${id}`);
      }
    }
  );

  server.registerTool(
    "list_my_tracks",
    {
      title: "列出我的作品",
      description: "列出当前已认证用户发布的作品。只读。",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(20)
          .describe("返回条数 1-100，默认 20"),
      },
    },
    async ({ limit }) => {
      try {
        const rows = await listMyTracks(userId);
        const summaries = rows.slice(0, limit).map(toSummary);
        return jsonResult({ tracks: summaries, count: summaries.length });
      } catch (err) {
        console.error("[mcp] list_my_tracks failed", err);
        return errorResult("列出我的作品失败");
      }
    }
  );
}
