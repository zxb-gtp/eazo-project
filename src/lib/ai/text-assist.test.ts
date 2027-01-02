import test from "node:test";
import assert from "node:assert/strict";
import {
  TextAiError,
  TextAssistRateLimiter,
  createTextAssistService,
} from "./text-assist";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(
    JSON.stringify({
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(payload) } }],
      usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 },
    }),
    { status, headers: { "Content-Type": "application/json" } }
  );
}

const ENV = {
  DASHSCOPE_API_KEY: "sk-test-only-not-real",
  TEXT_AI_MODEL: "qwen-flash",
  TEXT_AI_BASE_URL: "https://dashscope.example.test/compatible-mode/v1",
};

test("expandPrompt parses 3 directions, cleans tags/bpm/text and marks exactly one recommended", async () => {
  const calls: string[] = [];
  const svc = createTextAssistService({
    env: ENV,
    fetchImpl: async (_url, init) => {
      calls.push(String(init?.body));
      return jsonResponse({
        tabs: [
          { label: "摇滚雨夜", recommended: false, bpm: 999, badges: ["摇滚", "雨"], text: "失真电吉他与骤雨般的鼓点，副歌高亢爆发，雨天街道霓虹反光。".repeat(2), tags: ["#摇滚", "雨夜"] },
          { label: "复古慢摇", recommended: true, bpm: 92, badges: ["复古"], text: "慢速布鲁斯摇滚，电钢琴与暖色失真，怀旧霓虹酒吧氛围，适合低吟。", tags: ["复古", "慢摇"] },
          { label: "电子律动", recommended: true, bpm: 124, badges: [], text: "合成器琶音与四四拍底鼓，冷调电子摇滚融合，速度感强，适合驾驶夜景。", tags: ["电子", "Synth"] },
        ],
      });
    },
  });
  const out = await svc.expandPrompt({ prompt: "雨夜摇滚", makeInstrumental: false, locale: "zh-CN" });
  assert.equal(out.tabs.length, 3);
  assert.equal(calls.length, 1);
  assert.equal(out.tabs[0].bpm, 180); // clamped
  assert.equal(out.tabs[0].tags[0], "摇滚"); // '#' stripped
  assert.equal(out.tabs.filter((t) => t.recommended).length, 1);
  assert.equal(out.tabs[1].recommended, true); // first recommended wins
  assert.equal(out.tabs[2].recommended, false);
  assert.ok(out.voiceSettingNote.includes("带人声"));
});

test("expandPrompt retries once on 5xx and parses on second try; persistent failure throws TextAiError without faking output", async () => {
  let n = 0;
  const good = () =>
    jsonResponse({
      tabs: [1, 2, 3].map((i) => ({
        label: `方向${i}`,
        recommended: i === 1,
        bpm: 110,
        badges: ["B"],
        text: `第${i}种有画面感的音乐编曲描述，包含主奏乐器、节奏型与情绪氛围，足够具体可生成音乐。`,
        tags: [`tag${i}`],
      })),
    });
  const svc = createTextAssistService({
    env: ENV,
    fetchImpl: async () => {
      n += 1;
      if (n === 1) return new Response("upstream busy", { status: 503 });
      return good();
    },
  });
  const ok = await svc.expandPrompt({ prompt: "国风", makeInstrumental: true, locale: "zh-CN" });
  assert.equal(n, 2);
  assert.equal(ok.tabs.length, 3);
  assert.ok(ok.voiceSettingNote.includes("纯音乐"));

  const failing = createTextAssistService({
    env: ENV,
    fetchImpl: async () => new Response("boom", { status: 500 }),
  });
  await assert.rejects(
    failing.expandPrompt({ prompt: "国风", makeInstrumental: false, locale: "zh-CN" }),
    (err: unknown) => {
      assert.ok(err instanceof TextAiError);
      assert.equal(err.code, "text_ai_unavailable");
      assert.equal(err.httpStatus, 503);
      return true;
    }
  );
});

test("expandPrompt never fakes success on non-JSON garbage output", async () => {
  const svc = createTextAssistService({
    env: ENV,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { role: "assistant", content: "抱歉，我无法理解这个请求……" } }] }),
        { status: 200 }
      ),
  });
  await assert.rejects(
    svc.expandPrompt({ prompt: "雨夜", makeInstrumental: false, locale: "zh-CN" }),
    (err: unknown) => {
      assert.ok(err instanceof TextAiError);
      assert.ok(err.code === "text_ai_invalid_output" || err.code === "text_ai_unavailable");
      return true;
    }
  );
});

test("lyrics write strips tags/bullets and preserves 14 lines verbatim without slicing", async () => {
  const lines14 = [
    "[主歌]",
    ...Array.from({ length: 14 }, (_, i) => `• 月光落在第${i + 1}句`) ,
  ];
  const svc = createTextAssistService({
    env: ENV,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "好的，给你一版歌词：\n```json\n" + JSON.stringify({ lines: lines14 }) + "\n```" } }],
        }),
        { status: 200 }
      ),
  });
  const out = await svc.lyrics({ action: "write", prompt: "月光", makeInstrumental: false, locale: "zh-CN" } as never);
  assert.equal(out.lines.length, 14);
  assert.equal(out.lyrics.split("\n").length, 14);
  assert.ok(!out.lyrics.includes("[主歌]"));
  assert.ok(!out.lyrics.includes("•"));
  assert.equal(out.lines[0], "月光落在第1句");
});

test("lyrics complete appends only 1-2 non-duplicate lines and NEVER rewrites existing lines or formatting", async () => {
  const existing = "第一句原词\n\n第二句 ！标点保留\n第三句副歌";
  const svc = createTextAssistService({
    env: ENV,
    fetchImpl: async () => jsonResponse({ addedLines: ["第三句副歌", "新增的第四句", "新增的第五句", "第六句不该出现"] }),
  });
  const out = await svc.lyrics({ action: "complete", prompt: "副歌", existingLyrics: existing, locale: "zh-CN" });
  assert.ok(out.lyrics.startsWith("第一句原词\n\n第二句 ！标点保留\n第三句副歌\n"), "original text formatting must stay byte-identical");
  assert.deepEqual(out.addedLines, ["新增的第四句", "新增的第五句"]);
  assert.ok(!out.lines.includes("第六句不该出现"));
  assert.equal(out.addedLines?.length, 2);
});

test("lyrics complete rejects >=32 lines or >=1000 chars with 400 and ZERO model calls", async () => {
  let calls = 0;
  const svc = createTextAssistService({
    env: ENV,
    fetchImpl: async () => {
      calls++;
      return jsonResponse({ addedLines: ["新句"] });
    },
  });
  await assert.rejects(
    svc.lyrics({
      action: "complete",
      prompt: "主题",
      existingLyrics: Array.from({ length: 32 }, (_, i) => `第${i + 1}句`).join("\n"),
      locale: "zh-CN",
    }),
    (err: unknown) => {
      assert.ok(err instanceof TextAiError);
      assert.equal(err.code, "custom_lyrics_too_many_lines");
      assert.equal(err.httpStatus, 400);
      return true;
    }
  );
  assert.equal(calls, 0);
});

test("TextAssistRateLimiter enforces per-minute and daily ceilings deterministically", () => {
  let clock = 1_000_000;
  const limiter = new TextAssistRateLimiter({ perMinute: 3, perDay: 5, now: () => clock });
  assert.equal(limiter.consume("u1").ok, true);
  assert.equal(limiter.consume("u1").ok, true);
  assert.equal(limiter.consume("u1").ok, true);
  const fourth = limiter.consume("u1");
  assert.equal(fourth.ok, false);
  // Different user unaffected.
  assert.equal(limiter.consume("u2").ok, true);
  // Advance past the 60s minute window.
  clock += 61_000;
  assert.equal(limiter.consume("u1").ok, true);
  assert.equal(limiter.consume("u1").ok, true);
  // Daily cap now reached for u1 (5/day): 3 before + 2 after = 5.
  assert.equal(limiter.consume("u1").ok, false);
});
