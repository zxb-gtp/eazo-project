import { splitUserLyricsLines, validateConfirmedLyrics } from "@/lib/music/user-lyrics";
import { HAPPYSHRIMP_PROMPT_MAX_CHARS } from "@/lib/music/happyshrimp";

/**
 * Server-only text AI helper (Bailian OpenAI-compatible chat endpoint, `qwen-flash`).
 * - Never imports or touches HappyShrimp paid music quota/jobs.
 * - Never silently truncates confirmed lyrics: over-limit input/outputs are rejected.
 * - Never fakes AI success on upstream failure or malformed output.
 */

export type TextAiErrorCode =
  | "text_ai_unavailable"
  | "text_ai_invalid_output"
  | "custom_lyrics_empty"
  | "custom_lyrics_too_long"
  | "custom_lyrics_too_many_lines";

export class TextAiError extends Error {
  readonly code: TextAiErrorCode;
  readonly httpStatus: number;

  constructor(code: TextAiErrorCode, httpStatus: number, message?: string) {
    super(message ?? code);
    this.name = "TextAiError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface TextAssistRateLimitOptions {
  perMinute: number;
  perDay: number;
  now?: () => number;
}

export class TextAssistRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly perMinute: number;
  private readonly perDay: number;
  private readonly now: () => number;

  constructor(opts: TextAssistRateLimitOptions) {
    this.perMinute = opts.perMinute;
    this.perDay = opts.perDay;
    this.now = opts.now ?? (() => Date.now());
  }

  consume(userId: string): { ok: true } | { ok: false; retryAfterSec: number } {
    const now = this.now();
    const minuteStart = now - 60_000;
    const dayStart = now - 86_400_000;
    const list = (this.buckets.get(userId) ?? []).filter((ts) => ts > dayStart);

    const inMinute = list.filter((ts) => ts > minuteStart);
    if (inMinute.length >= this.perMinute) {
      this.buckets.set(userId, list);
      const oldest = inMinute[0] ?? now;
      return {
        ok: false,
        retryAfterSec: Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000)),
      };
    }
    if (list.length >= this.perDay) {
      this.buckets.set(userId, list);
      return {
        ok: false,
        retryAfterSec: Math.max(1, Math.ceil((list[0] + 86_400_000 - now) / 1000)),
      };
    }

    list.push(now);
    this.buckets.set(userId, list);
    if (this.buckets.size > 10_000) {
      for (const [k, arr] of this.buckets) {
        if (!arr.length || arr[arr.length - 1] <= dayStart) this.buckets.delete(k);
      }
    }
    return { ok: true };
  }
}

export type ChatTransport = (
  systemPrompt: string,
  userPrompt: string,
  opts: { maxTokens: number; temperature?: number }
) => Promise<unknown>;

export interface TextAssistDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  transport?: ChatTransport;
}

export interface PromptDirectionTab {
  label: string;
  recommended: boolean;
  bpm: number;
  badges: string[];
  text: string;
  tags: string[];
}

export interface LyricsAssistResult {
  lyrics: string;
  lines: string[];
  addedLines?: string[];
}

const MAX_ATTEMPTS = 2;
const TIMEOUT_MS = 25_000;

function extractJsonObject(text: string): unknown {
  const raw = String(text ?? "").trim();
  if (!raw) throw new TextAiError("text_ai_invalid_output", 502);
  try {
    return JSON.parse(raw);
  } catch {
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(raw.slice(first, last + 1));
      } catch {
        throw new TextAiError("text_ai_invalid_output", 502);
      }
    }
    throw new TextAiError("text_ai_invalid_output", 502);
  }
}

function buildDefaultTransport(deps: TextAssistDeps): ChatTransport {
  const fetchFn =
    deps.fetchImpl ??
    ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      fetch(input, init));
  return async (systemPrompt, userPrompt, opts) => {
    const env = deps.env ?? process.env;
    const apiKey = env.DASHSCOPE_API_KEY?.trim();
    if (!apiKey) {
      throw new TextAiError("text_ai_unavailable", 503, "DASHSCOPE_API_KEY is not configured");
    }
    const rawBase = (env.TEXT_AI_BASE_URL?.trim() || "https://dashscope.aliyuncs.com/compatible-mode/v1").replace(/\/+$/, "");
    const url = rawBase.endsWith("/chat/completions") ? rawBase : `${rawBase}/chat/completions`;
    const model = env.TEXT_AI_MODEL?.trim() || "qwen-flash";

    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: opts.temperature ?? 0.85,
          max_tokens: opts.maxTokens,
          response_format: { type: "json_object" },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new TextAiError("text_ai_unavailable", 503, "Upstream network/timeout error");
    }

    if (!res.ok) {
      // Read & discard body briefly without logging secrets; map 429/5xx as retryable upstream errors.
      await res.text().catch(() => "");
      if (res.status === 429 || res.status >= 500) {
        throw new TextAiError("text_ai_unavailable", 503, `Upstream HTTP ${res.status}`);
      }
      throw new TextAiError("text_ai_unavailable", 503, `Upstream HTTP ${res.status}`);
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new TextAiError("text_ai_invalid_output", 502, "Non-JSON HTTP body");
    }
    const content = (json as { choices?: Array<{ message?: { content?: unknown } }> })
      ?.choices?.[0]?.message?.content;
    if (typeof content !== "string") {
      throw new TextAiError("text_ai_invalid_output", 502, "Missing choices[0].message.content");
    }
    return extractJsonObject(content);
  };
}

async function runWithRetry<T>(task: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await task();
    } catch (err) {
      lastError = err;
      // 400-level domain rejections (e.g. explicit lyrics budget) never retry.
      if (err instanceof TextAiError && err.httpStatus < 500) throw err;
    }
  }
  if (lastError instanceof TextAiError) throw lastError;
  throw new TextAiError("text_ai_unavailable", 503);
}

function cleanStr(value: unknown, maxLen: number): string {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, maxLen);
}

export function createTextAssistService(deps: TextAssistDeps = {}) {
  const transport = deps.transport ?? buildDefaultTransport(deps);

  async function expandPrompt(input: {
    prompt: string;
    makeInstrumental: boolean;
    locale?: string;
  }): Promise<{ tabs: PromptDirectionTab[]; voiceSettingNote: string }> {
    const prompt = input.prompt.trim();
    const makeInstrumental = Boolean(input.makeInstrumental);
    const voiceRule = makeInstrumental
      ? "用户选择了「带人声」：描述中可以包含人声演唱质感（如清亮女声/沙哑男声/合唱），但不要直接写歌词句子。"
      : "用户选择了「纯音乐（无人声）」：绝对不要写歌声、歌词或人声演唱，只描述旋律、乐器、节奏与编曲氛围。";

    const system = [
      "你是资深音乐制作人与作曲助理。用户给一个简短灵感，你要扩写成 3 个风格鲜明、可直接用于 AI 作曲模型的音乐描述方向。",
      "只输出一个合法 JSON 对象，格式为：{\"tabs\":[{\"label\":\"...\",\"recommended\":true,\"bpm\":110,\"badges\":[\"...\"],\"text\":\"...\",\"tags\":[\"...\"]}]}，tabs 数组必须恰好 3 个元素。",
      "硬性要求：",
      "1. 三个方向必须有明显差异（例如编曲配器、节奏速度、情绪色彩不同），但都紧扣用户输入的核心关键词。",
      "2. label 为 2–6 个汉字的方向名（如「雨夜合成器」「复古磁带」「热血摇滚」）；recommended 恰好一个为 true（最贴合用户原意的一个），其余为 false。",
      "3. bpm 为整数且落在 70–160（如摇滚 115–145、电子 110–135、国风 78–105、说唱 85–100、抒情 72–95）。",
      "4. badges 为 2–3 个 2–8 字的短语标签（如「Synthwave」「强节奏」「雨夜氛围」），不带 # 号。",
      "5. text 为 60–140 字的完整音乐描述，具体写出曲风、主奏乐器/音色、鼓组与节奏、情绪氛围，可直接放入音乐描述输入框。不要输出歌词文本本身。",
      "6. tags 为 3–4 个短标签（每个 2–12 字），不带 # 号。",
      voiceRule,
      input.locale === "en-US"
        ? "The app UI locale is English; however write `text` and `tags` in Chinese if the user prompt is Chinese, and match the language of the user's prompt."
        : "使用中文输出。",
    ].join("\n");

    return runWithRetry(async () => {
      const raw = await transport(system, `用户灵感：${prompt}`, { maxTokens: 1100, temperature: 0.85 });
      const list = (raw as { tabs?: unknown })?.tabs;
      if (!Array.isArray(list) || list.length < 3) {
        throw new TextAiError("text_ai_invalid_output", 502, "Expected 3 tabs");
      }
      const first3 = list.slice(0, 3);
      const cleaned: PromptDirectionTab[] = first3.map((item, i) => {
        const obj = (item ?? {}) as Record<string, unknown>;
        const text = cleanStr(obj.text, HAPPYSHRIMP_PROMPT_MAX_CHARS);
        if (text.length < 15) {
          throw new TextAiError("text_ai_invalid_output", 502, `Tab ${i} text too short`);
        }
        const bpmNum = Math.round(Number(obj.bpm));
        const bpm = Number.isFinite(bpmNum) ? Math.min(180, Math.max(60, bpmNum)) : 110;
        const badges = Array.isArray(obj.badges)
          ? obj.badges.map((b) => cleanStr(b, 12)).filter(Boolean).slice(0, 3)
          : [];
        const tags = Array.isArray(obj.tags)
          ? obj.tags.map((t) => cleanStr(t, 16).replace(/^#+/, "")).filter(Boolean).slice(0, 4)
          : [];
        return {
          label: cleanStr(obj.label, 10) || `方向 ${i + 1}`,
          recommended: Boolean(obj.recommended),
          bpm,
          badges: badges.length ? badges : [`${bpm} BPM`],
          text,
          tags,
        };
      });
      // Enforce exactly one recommended tab (prefer model's first choice, else index 0).
      let recIdx = cleaned.findIndex((t) => t.recommended);
      if (recIdx < 0) recIdx = 0;
      cleaned.forEach((t, i) => {
        t.recommended = i === recIdx;
      });
      return {
        tabs: cleaned,
        voiceSettingNote: makeInstrumental
          ? "已按当前「纯音乐」设置补齐，无人声歌词"
          : "已按当前「带人声」设置补齐人声氛围描述（不含歌词）",
      };
    });
  }

  async function writeLyricsInternal(input: {
    prompt: string;
    variant?: string | number;
    locale?: string;
  }): Promise<LyricsAssistResult> {
    const theme = input.prompt.trim() || "午夜霓虹";
    const variantHint =
      input.variant !== undefined && input.variant !== ""
        ? `本次是第 ${input.variant} 次换一版创作，请换一个新颖的角度、意象组合或韵脚，避免与常见陈词滥调雷同。`
        : "";
    const system = [
      "你是擅长意象与画面感的华语流行歌词作者。根据用户的音乐描述创作一版完整歌词草稿，供用户修改后再确认生成歌曲。",
      "只输出合法 JSON：{\"lines\":[\"第一句\",\"第二句\",...]}。",
      "硬性要求：",
      "1. 写 12–15 行歌词（最少 10 行，最多 16 行，总字数控制在 850 字以内）。",
      "2. lines 数组的每个元素是一整句歌词正文：不带任何 `[主歌]`、`[副歌]`、`[Verse]`、`(Chorus)` 标签，不带序号、bullet 符号或空字符串。",
      "3. 结构完整有层次（主歌铺垫意象 → 预副歌推进 → 副歌记忆点与情绪高潮 → 尾声留白），意象具体鲜活，避免空洞口号与套话堆砌。",
      "4. 不要在 JSON 之外输出任何解释或开场白。",
    ].join("\n");

    return runWithRetry(async () => {
      const raw = await transport(system, `音乐描述：${theme}${variantHint ? `\n${variantHint}` : ""}`, {
        maxTokens: 1200,
        temperature: 0.9,
      });
      const obj = (raw ?? {}) as { lines?: unknown; lyrics?: unknown };
      const candidateText = Array.isArray(obj.lines)
        ? obj.lines.map((x) => String(x ?? "")).join("\n")
        : typeof obj.lyrics === "string"
          ? obj.lyrics
          : "";
      const cleanLines = splitUserLyricsLines(candidateText);
      if (cleanLines.length < 4 || cleanLines.length > 32) {
        throw new TextAiError("text_ai_invalid_output", 502, `Unexpected line count ${cleanLines.length}`);
      }
      const validated = validateConfirmedLyrics(candidateText);
      if (!validated.ok) {
        // Never slice a model draft into budget — ask model again via retry, then fail honestly.
        throw new TextAiError("text_ai_invalid_output", 502, "Model draft exceeded budget");
      }
      return { lyrics: validated.text, lines: validated.lines };
    });
  }

  async function lyrics(input: {
    action: "write" | "complete";
    prompt: string;
    existingLyrics?: string;
    variant?: string | number;
    makeInstrumental?: boolean;
    locale?: string;
  }): Promise<LyricsAssistResult> {
    if (input.action === "write") {
      return writeLyricsInternal(input);
    }

    const existingRaw = String(input.existingLyrics ?? "").replace(/\u0000/g, "");
    const existingLines = splitUserLyricsLines(existingRaw);

    // Zero-cost preflight rejects before calling any paid token model.
    if (existingLines.length >= 32) {
      throw new TextAiError("custom_lyrics_too_many_lines", 400);
    }
    if (existingRaw.length > 1000) {
      throw new TextAiError("custom_lyrics_too_long", 400);
    }
    if (existingLines.length === 0) {
      return writeLyricsInternal(input);
    }

    const remainingLines = Math.min(2, 32 - existingLines.length);
    const system = [
      "你是中文歌词续写助手。用户正在写歌词，请你只在末尾续写新句子，绝对不要改写、重排或重复用户已有的句子。",
      `本次只能续写 1 到 ${remainingLines} 句新歌词（不要多写）。`,
      "只输出合法 JSON：{\"addedLines\":[\"新句子1\"]}，数组元素为纯歌词句子正文，不带 `[主歌]`/`[副歌]` 标签、不带序号、不带引号说明。",
      "新句子必须承接用户已有歌词的主题意象、情绪与叙事推进，句式长度与已有句子相近。",
    ].join("\n");
    const userPrompt = `音乐描述：${input.prompt.trim() || "午夜霓虹"}\n\n已有歌词（原样保留，请勿重复）：\n${existingRaw.slice(0, 1000)}`;

    return runWithRetry(async () => {
      const raw = await transport(system, userPrompt, { maxTokens: 300, temperature: 0.85 });
      const arr = (raw as { addedLines?: unknown })?.addedLines;
      if (!Array.isArray(arr)) {
        throw new TextAiError("text_ai_invalid_output", 502, "Missing addedLines array");
      }
      const existingSet = new Set(existingLines);
      const additions: string[] = [];
      for (const item of arr) {
        const line = splitUserLyricsLines(String(item ?? "")).join(" ").trim();
        if (!line || line.length > 120 || existingSet.has(line) || additions.includes(line)) continue;
        additions.push(line);
        if (additions.length >= remainingLines) break;
      }
      if (!additions.length) {
        throw new TextAiError("text_ai_invalid_output", 502, "No novel continuation lines produced");
      }
      // Byte-preserve user's original text formatting (blank lines, punctuation) and append only new lines.
      const base = existingRaw.replace(/\s+$/, "");
      const next = (base ? `${base}\n` : "") + additions.join("\n");
      const validated = validateConfirmedLyrics(next);
      if (!validated.ok) {
        throw new TextAiError(validated.error, 400);
      }
      return { lyrics: next, lines: validated.lines, addedLines: additions };
    });
  }

  return { expandPrompt, lyrics };
}

let defaultService: ReturnType<typeof createTextAssistService> | null = null;
export function getDefaultTextAssistService() {
  if (!defaultService) defaultService = createTextAssistService();
  return defaultService;
}

export const textAssistRateLimiter = new TextAssistRateLimiter({
  perMinute: 10,
  perDay: 100,
});
