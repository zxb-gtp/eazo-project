#!/usr/bin/env node
/**
 * HappyShrimp 2.0 小额付费 PoC（默认 dry-run，绝不默认发请求）。
 *
 * 安全约束：
 * 1. 不加 `--execute` 时只打印用例、请求体预览与预算计划，零 HTTP 请求，退出码 0。
 * 2. 真执行必须同时提供 `--execute` 与 `--confirm-budget-cny <金额>`，且确认预算 >= 套件预估费用。
 * 3. 硬预算顶 `--max-budget-cny` 默认 20 元，且代码硬夹紧到 <= 50 元，单次运行提交费用永不超过预算顶。
 * 4. 结果与下载 MP3 强制写到仓库外目录（默认 C:\Users\15203\Desktop\eazo-project-backups\paid-poc-results\<ts>\），
 *    若解析路径落在工程仓库目录内则直接拒绝运行，防止污染 git status 或误提交大文件。
 * 5. 创建任务接口遇到网络错误 / 超时 / 5xx 时【绝不自动重试】，立即停止提交新任务，防止 5xx 已建单导致重复扣费。
 * 6. 并发默认 2，上限夹紧 <= 4（官方账号任务并发上限 5，预留 1 个余量）；查询间隔默认 3 秒（远低于 20 QPS 限制）。
 *
 * 官方接口与计费依据（阿里云百炼 HappyShrimp API 文档）：
 * - 模型 happyshrimp-2.0；异步创建 POST /api/v1/services/aigc/music-generation/music-synthesis（头 X-DashScope-Async: enable）
 * - 查询 GET /api/v1/tasks/{task_id}；取消 POST /api/v1/tasks/{task_id}/cancel（仅 PENDING 可取消）
 * - input.prompt 官方上限 5000（工程产品上限自限 500）；input.lyrics 独立 <=5000（传入后模型不改写歌词，支持 [Verse] 等标签）
 * - parameters.enable_aigc_watermark 默认 true（结尾约 3 秒「当前内容由AI生成」语音水印）
 * - 单价：无参考音频 0.2 元/首（带参考音频 0.4 元）；音频 URL 24h 有效；usage.output_audio_duration 为实际音频秒数
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODEL = "happyshrimp-2.0";
const REGION = "cn-beijing";
const CREATE_PATH = "/api/v1/services/aigc/music-generation/music-synthesis";
const TASKS_PATH = "/api/v1/tasks";
const PROMPT_MAX_CHARS = 500; // 工程产品自限（官方为 5000）
const LYRICS_MAX_CHARS = 5000;
const USER_LYRICS_MAX_LINES = 8;
const USER_LYRICS_MAX_CHARS = 500;
const COST_PER_SONG_CNY = 0.2;
const HARD_BUDGET_CAP_CNY = 50;
const DEFAULT_MAX_BUDGET_CNY = 20;
const OFFICIAL_MAX_CONCURRENCY = 5;
const INSTRUMENTAL_DIRECTIVE = "纯音乐，全程无人声、无歌词。";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const DEFAULT_OUT_BASE = "C:\\Users\\15203\\Desktop\\eazo-project-backups\\paid-poc-results";

// ---------- CLI 参数解析 ----------
function parseArgs(argv) {
  const args = {
    execute: false,
    suite: "quick",
    confirmBudgetCny: null,
    maxBudgetCny: DEFAULT_MAX_BUDGET_CNY,
    concurrency: 2,
    timeoutSec: 180,
    pollIntervalSec: 3,
    targetMinSec: 45,
    targetMaxSec: 60,
    watermark: true,
    outDir: null,
    outBase: DEFAULT_OUT_BASE,
    help: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    switch (a) {
      case "--execute": args.execute = true; break;
      case "--help": case "-h": args.help = true; break;
      case "--suite": args.suite = String(next() ?? ""); break;
      case "--confirm-budget-cny": args.confirmBudgetCny = Number(next()); break;
      case "--max-budget-cny": args.maxBudgetCny = Number(next()); break;
      case "--concurrency": args.concurrency = Number(next()); break;
      case "--timeout-sec": args.timeoutSec = Number(next()); break;
      case "--poll-interval-sec": args.pollIntervalSec = Number(next()); break;
      case "--target-min-sec": args.targetMinSec = Number(next()); break;
      case "--target-max-sec": args.targetMaxSec = Number(next()); break;
      case "--no-watermark": args.watermark = false; break;
      case "--out-dir": args.outDir = next(); break;
      case "--out-base": args.outBase = next(); break;
      default:
        throw new Error(`未知参数: ${a}（用 --help 查看用法）`);
    }
  }
  if (!Number.isFinite(args.maxBudgetCny) || args.maxBudgetCny <= 0) {
    throw new Error("--max-budget-cny 必须是正数");
  }
  // 硬顶夹紧：即便用户误传 10000，也强制不超过 50 元
  args.effectiveMaxBudgetCny = Math.min(HARD_BUDGET_CAP_CNY, args.maxBudgetCny);
  if (!Number.isFinite(args.concurrency) || args.concurrency < 1) {
    throw new Error("--concurrency 必须 >= 1");
  }
  args.effectiveConcurrency = Math.min(OFFICIAL_MAX_CONCURRENCY - 1, Math.floor(args.concurrency));
  if (!Number.isFinite(args.timeoutSec) || args.timeoutSec < 30) args.timeoutSec = 180;
  if (!Number.isFinite(args.pollIntervalSec) || args.pollIntervalSec < 1.5) args.pollIntervalSec = 3;
  return args;
}

// ---------- 工程同源文案函数（与 src/lib/music/duration-prompt.ts、happyshrimp.ts 保持一致） ----------
function buildInitialDurationPrompt(prompt, minMs, maxMs) {
  const targetSec = Math.round((minMs + maxMs) / 2000);
  const minSec = Math.round(minMs / 1000);
  const maxSec = Math.round(maxMs / 1000);
  const hint = `（全曲总时长约${targetSec}秒，控制在${minSec}到${maxSec}秒内，前奏尾奏简短紧凑）`;
  const clean = prompt.trim();
  const maxBase = Math.max(0, PROMPT_MAX_CHARS - hint.length - 1);
  const base = clean.length > maxBase ? clean.slice(0, maxBase) : clean;
  return `${base} ${hint}`.trim().slice(0, PROMPT_MAX_CHARS);
}

function buildHappyShrimpPrompt(prompt, makeInstrumental) {
  const trimmed = prompt.trim();
  if (!trimmed) throw new Error("prompt 不能为空");
  if (trimmed.length > PROMPT_MAX_CHARS) throw new Error(`prompt 超过工程上限 ${PROMPT_MAX_CHARS}`);
  if (!makeInstrumental) return trimmed;
  if (/(纯音乐|纯器乐|无人声|无歌词|instrumental)/i.test(trimmed)) return trimmed;
  const remaining = PROMPT_MAX_CHARS - INSTRUMENTAL_DIRECTIVE.length;
  const body = trimmed.slice(0, remaining).trimEnd();
  return `${INSTRUMENTAL_DIRECTIVE}${body}`;
}

// ---------- 测试用例集（聚焦待验证假设：自然时长分布 / 时长注入有效性 / input.lyrics 不改写与对齐） ----------
const BASE_PAIRS = [
  { id: "p1-inst-rain-house", makeInstrumental: true, prompt: "雨夜霓虹都市，深屋浩室 Deep House，温暖电钢琴和弦，弹性贝斯，123 BPM，适合夜跑节奏游戏" },
  { id: "p2-inst-synthwave", makeInstrumental: true, prompt: "复古合成器浪潮 Synthwave，模拟合成器铺底，有力底鼓与军鼓，118 BPM，赛博朋克公路感" },
  { id: "p3-inst-chiptune", makeInstrumental: true, prompt: "8-bit 芯片音乐 Chiptune 融合电子摇滚，高能量方波旋律，快速鼓点，150 BPM，街机闯关感" },
  { id: "p4-vocal-citypop", makeInstrumental: false, prompt: "中文女声 City Pop，下班晚风与便利店灯光，轻快节奏，清亮电吉他切音，112 BPM，温柔治愈" },
  { id: "p5-vocal-emo-pop", makeInstrumental: false, prompt: "中文男声流行抒情摇滚，深夜未寄出的信与霓虹灯牌，钢琴前奏渐进到副歌爆发，96 BPM，真挚克制" },
];

const CUSTOM_LYRICS_CASES = [
  {
    id: "lyrics-4-lines",
    makeInstrumental: false,
    prompt: "中文女声流行，雨夜霓虹氛围，112 BPM，清亮温柔",
    lyrics: ["霓虹落进雨里 城市还没睡", "我们沿着光走 不问终点", "把心跳调成 午夜的频率", "在最后一盏灯熄灭之前"].join("\n"),
  },
  {
    id: "lyrics-5-lines",
    makeInstrumental: false,
    prompt: "中文男声城市流行，午夜末班车主题，118 BPM，律动轻快",
    lyrics: ["末班车穿过 午夜的环线", "车窗外的灯 一盏接一盏", "把今天的疲惫 留在站台", "跟着低音 再走远一点", "别急着回家 夜还很长"].join("\n"),
  },
  {
    id: "lyrics-6-lines",
    makeInstrumental: false,
    prompt: "中文女声电子流行，星空宇宙漫游感，124 BPM，空灵合成器",
    lyrics: ["我们漂浮在 星港的背面", "远处的光 像没寄出的信", "把呼吸交给 无声的引力", "穿过云层 再靠近一点", "在银河尽头 等一次回声", "让星光替我们 记住今夜"].join("\n"),
  },
  {
    id: "lyrics-7-lines",
    makeInstrumental: false,
    prompt: "中文女声夏日海风流行，120 BPM，清爽吉他",
    lyrics: ["海风把黄昏 吹成了蓝色", "浪花一遍遍 擦掉脚印", "我们在岸边 等到灯亮起", "把夏天装进 随身的耳机", "再听一次 潮汐的回声", "咸咸的风 吹过白T恤", "明天醒来 还记得这片海"].join("\n"),
  },
  {
    id: "lyrics-8-lines-max",
    makeInstrumental: false,
    prompt: "中文女声高能电玩流行，节奏明快，128 BPM，副歌有记忆点",
    lyrics: ["按下开始键 进入这一夜", "像素的光 在屏幕里跳跃", "心跳对齐 八拍的鼓点", "别管分数 只管往前冲", "再来一局 把青春打通关", "霓虹闪烁 像星星落人间", "手柄握紧 别松开指尖", "最后一关 我们一起并肩"].join("\n"),
  },
];

function buildSuiteCases(suite, args) {
  const minMs = args.targetMinSec * 1000;
  const maxMs = args.targetMaxSec * 1000;
  const cases = [];
  if (suite === "smoke") {
    const p = BASE_PAIRS[0];
    cases.push(
      { group: "natural", caseId: `${p.id}--natural`, makeInstrumental: p.makeInstrumental, prompt: p.prompt },
      { group: "duration-hint", caseId: `${p.id}--duration-hint`, makeInstrumental: p.makeInstrumental, prompt: buildInitialDurationPrompt(p.prompt, minMs, maxMs) },
      { group: "custom-lyrics", ...CUSTOM_LYRICS_CASES[0] },
    );
    return cases;
  }
  if (suite === "quick") {
    for (const p of BASE_PAIRS) {
      cases.push({ group: "natural", caseId: `${p.id}--natural`, makeInstrumental: p.makeInstrumental, prompt: p.prompt });
    }
    for (const p of BASE_PAIRS) {
      cases.push({ group: "duration-hint", caseId: `${p.id}--duration-hint`, makeInstrumental: p.makeInstrumental, prompt: buildInitialDurationPrompt(p.prompt, minMs, maxMs) });
    }
    for (const c of CUSTOM_LYRICS_CASES) {
      cases.push({ ...c, caseId: c.id });
    }
    return cases;
  }
  throw new Error(`未知套件: ${suite}（可选 quick | smoke）`);
}

function buildPayload(c, args) {
  const input = {
    prompt: buildHappyShrimpPrompt(c.prompt, c.makeInstrumental),
    ...(c.lyrics && !c.makeInstrumental ? { lyrics: c.lyrics.trim() } : {}),
  };
  return {
    model: MODEL,
    input,
    parameters: { enable_aigc_watermark: args.watermark },
  };
}

// ---------- 本地环境变量读取（只读取，不打印密钥） ----------
function loadDotEnv(filePath) {
  const env = {};
  if (!fs.existsSync(filePath)) return env;
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

function resolveCredentials() {
  const dotenv = loadDotEnv(path.join(REPO_ROOT, ".env.local"));
  const apiKey = (process.env.DASHSCOPE_API_KEY || dotenv.DASHSCOPE_API_KEY || "").trim();
  const workspaceId = (process.env.HAPPYSHRIMP_WORKSPACE_ID || dotenv.HAPPYSHRIMP_WORKSPACE_ID || "").trim();
  if (!apiKey) throw new Error("缺少 DASHSCOPE_API_KEY（环境变量或 .env.local）");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,127}$/.test(workspaceId)) {
    throw new Error("HAPPYSHRIMP_WORKSPACE_ID 缺失或格式不合法（应为字母数字与连字符）");
  }
  return { apiKey, workspaceId };
}

// ---------- 工具函数 ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function formatTs(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function parseBjTimeToMs(s) {
  if (typeof s !== "string" || !s.trim()) return null;
  const iso = s.trim().replace(" ", "T") + (s.includes("+") || s.endsWith("Z") ? "" : "+08:00");
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** 解析 MP3 帧头估算时长（支持 MPEG1/2 Layer III 与 Xing/Info VBR 头），失败返回 null 不编造。 */
function estimateMp3DurationSec(buf) {
  try {
    let i = 0;
    // skip ID3v2 tag
    if (buf.length > 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
      const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
      i = 10 + size;
    }
    for (; i + 4 < buf.length; i++) {
      if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) continue;
      const ver = (buf[i + 1] >> 3) & 3; // 3=MPEG1, 2=MPEG2, 0=MPEG2.5
      const layer = (buf[i + 1] >> 1) & 3; // 1=LayerIII
      if (ver === 1 || layer !== 1) continue;
      const brIdx = (buf[i + 2] >> 4) & 15;
      const srIdx = (buf[i + 2] >> 2) & 3;
      if (brIdx === 0 || brIdx === 15 || srIdx === 3) continue;
      const brTable = ver === 3
        ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0]
        : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
      const srBase = [44100, 48000, 32000][srIdx];
      const sampleRate = ver === 3 ? srBase : ver === 2 ? srBase / 2 : srBase / 4;
      const bitrate = brTable[brIdx] * 1000;
      const spf = ver === 3 ? 1152 : 576;
      const frameSize = Math.floor((spf / 8) * bitrate / sampleRate) + ((buf[i + 2] >> 1) & 1);
      // Check Xing/Info tag
      const sideInfo = ver === 3 ? 17 : 9; // mono=17/9, stereo=32/17 — check both common offsets
      const offsets = ver === 3 ? [i + 4 + 32, i + 4 + 17] : [i + 4 + 17, i + 4 + 9];
      void sideInfo;
      for (const off of offsets) {
        const tag = buf.toString("ascii", off, off + 4);
        if (tag === "Xing" || tag === "Info") {
          const flags = buf.readUInt32BE(off + 4);
          if (flags & 1) {
            const frames = buf.readUInt32BE(off + 8);
            if (frames > 0) return Number(((frames * spf) / sampleRate).toFixed(3));
          }
        }
      }
      // CBR fallback: estimate from remaining bytes
      const audioBytes = buf.length - i;
      return Number((audioBytes / (bitrate / 8)).toFixed(3));
      void frameSize;
    }
    return null;
  } catch {
    return null;
  }
}

function levenshteinRatio(a, b) {
  const m = a.length, n = b.length;
  if (m === 0 && n === 0) return 1;
  if (m === 0 || n === 0) return 0;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return Number((1 - dp[m][n] / Math.max(m, n)).toFixed(4));
}

function analyzeLyricsMatch(inputLyrics, outputLyrics, timedLyrics) {
  if (!inputLyrics) return null;
  const stripTag = (line) => line.replace(/^\s*\[[^\]]*\]\s*/g, "").trim();
  const inLines = inputLyrics.split(/\r?\n/).map(stripTag).filter(Boolean);
  const outText = (outputLyrics && outputLyrics.trim())
    ? outputLyrics
    : Array.isArray(timedLyrics) ? timedLyrics.map((t) => t.text).join("\n") : "";
  const outLines = outText.split(/\r?\n/).map(stripTag).filter(Boolean);
  const exactLineCount = inLines.filter((line) => outLines.includes(line)).length;
  const inJoined = inLines.join("");
  const outJoined = outLines.join("");
  const estimatedCount = Array.isArray(timedLyrics) ? timedLyrics.filter((t) => t.estimated === true).length : null;
  const estimatedFieldMissing = Array.isArray(timedLyrics) ? timedLyrics.filter((t) => typeof t.estimated !== "boolean").length : null;
  return {
    inputLines: inLines.length,
    inputCharsExcludingTags: inJoined.length,
    outputLines: outLines.length,
    exactLineMatchRate: inLines.length ? Number((exactLineCount / inLines.length).toFixed(4)) : null,
    charSimilarityRatio: levenshteinRatio(inJoined, outJoined),
    timedLyricCount: Array.isArray(timedLyrics) ? timedLyrics.length : null,
    estimatedTrueCount: estimatedCount,
    estimatedFieldMissingCount: estimatedFieldMissing,
  };
}

// ---------- 真实 HTTP 调用（仅在 --execute 且预算校验全部通过后调用） ----------
async function httpJson(url, init, label) {
  const res = await fetch(url, init);
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  const code = body && typeof body.code === "string" ? body.code : null;
  if (!res.ok || code) {
    const err = new Error(`${label} failed: HTTP ${res.status}, code=${code ?? "-"}, message=${body?.message ?? text.slice(0, 200)}`);
    err.httpStatus = res.status;
    err.providerCode = code;
    err.body = body;
    throw err;
  }
  return body;
}

function makeProviderClient({ apiKey, workspaceId }) {
  const baseUrl = `https://${workspaceId}.${REGION}.maas.aliyuncs.com`;
  const authHeaders = { Authorization: `Bearer ${apiKey}` };
  return {
    async createTask(payload) {
      return httpJson(`${baseUrl}${CREATE_PATH}`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json", "X-DashScope-Async": "enable" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(60_000),
      }, "createTask");
    },
    async getTask(taskId) {
      return httpJson(`${baseUrl}${TASKS_PATH}/${encodeURIComponent(taskId)}`, {
        method: "GET",
        headers: { ...authHeaders },
        signal: AbortSignal.timeout(60_000),
      }, "getTask");
    },
    async cancelTask(taskId) {
      try {
        await httpJson(`${baseUrl}${TASKS_PATH}/${encodeURIComponent(taskId)}/cancel`, {
          method: "POST",
          headers: { ...authHeaders },
          signal: AbortSignal.timeout(10_000),
        }, "cancelTask");
        return true;
      } catch {
        return false;
      }
    },
  };
}

async function runOneCase(c, args, client, outDir, preCompleted) {
  const payload = buildPayload(c, args);
  const record = {
    caseId: c.caseId,
    group: c.group,
    makeInstrumental: c.makeInstrumental,
    requestedPrompt: c.prompt,
    sentPayload: payload,
    status: "pending",
    taskId: null,
    requestId: null,
    submittedAtMs: null,
    firstRunningAtMs: null,
    completedAtMs: null,
    wallClockTotalSec: null,
    queueWaitSec: null,
    runDurationSec: null,
    providerDurationSec: null,
    mp3EstimatedDurationSec: null,
    durationWithinTarget: null,
    providerCode: null,
    providerMessage: null,
    lyricsMatch: null,
    audioFile: null,
    timedLyricsTailWarning: null,
    error: null,
  };

  // 支持断点续跑（同一 outDir 已有成功结果且 taskId 一致时直接复用，不重复扣费）
  const done = preCompleted.get(c.caseId);
  if (done && done.status === "succeeded" && done.audioFile && fs.existsSync(path.join(outDir, done.audioFile))) {
    console.log(`[skip] ${c.caseId} 已有本目录成功结果，直接复用（不重复扣费）`);
    return { ...done, reusedFromLocalDir: true };
  }

  record.submittedAtMs = Date.now();
  let created;
  try {
    created = await client.createTask(payload);
  } catch (err) {
    // 5xx 或网络超时：任务可能已在服务端创建，绝不自动重试，标 uncertain 并向上抛出熔断信号
    const uncertain = err.httpStatus === undefined || err.httpStatus >= 500;
    record.status = uncertain ? "submit_uncertain" : "submit_failed";
    record.providerCode = err.providerCode ?? null;
    record.error = err.message;
    if (err.body?.output?.task_id) record.taskId = err.body.output.task_id;
    console.error(`[submit-error] ${c.caseId}: ${err.message}${uncertain ? "（状态不确定，禁止自动重试！）" : ""}`);
    return { record, stopSubmitting: true, stopReason: uncertain ? "submit_uncertain_possible_duplicate_charge" : "provider_rejected_request" };
  }

  const taskId = created.output?.task_id;
  record.taskId = taskId ?? null;
  record.requestId = created.request_id ?? null;
  if (!taskId) {
    record.status = "submit_uncertain";
    record.error = "创建响应缺少 output.task_id";
    return { record, stopSubmitting: true, stopReason: "missing_task_id" };
  }
  console.log(`[submitted] ${c.caseId} -> task_id=${taskId}`);

  const deadline = Date.now() + args.timeoutSec * 1000;
  let lastStatus = created.output?.task_status ?? "PENDING";
  let body = null;

  while (Date.now() < deadline) {
    await sleep(args.pollIntervalSec * 1000);
    try {
      body = await client.getTask(taskId);
    } catch (err) {
      // 查询失败按 20 QPS 限流/瞬时网络错误容忍，记录并继续轮询到 deadline
      record.queryErrorCount = (record.queryErrorCount ?? 0) + 1;
      record.lastQueryError = err.message;
      continue;
    }
    const st = String(body?.output?.task_status ?? "UNKNOWN").toUpperCase();
    if (st === "RUNNING" && record.firstRunningAtMs === null) record.firstRunningAtMs = Date.now();
    lastStatus = st;
    if (["SUCCEEDED", "FAILED", "CANCELED", "CANCELLED"].includes(st)) break;
  }

  record.completedAtMs = Date.now();
  record.wallClockTotalSec = Number(((record.completedAtMs - record.submittedAtMs) / 1000).toFixed(2));

  const output = body?.output ?? {};
  const usage = body?.usage ?? {};
  const submitMs = parseBjTimeToMs(output.submit_time) ?? record.submittedAtMs;
  const schedMs = parseBjTimeToMs(output.scheduled_time) ?? record.firstRunningAtMs;
  const endMs = parseBjTimeToMs(output.end_time) ?? record.completedAtMs;
  if (schedMs !== null) record.queueWaitSec = Number(((schedMs - submitMs) / 1000).toFixed(2));
  if (schedMs !== null && endMs !== null) record.runDurationSec = Number(((endMs - schedMs) / 1000).toFixed(2));

  record.status = lastStatus === "SUCCEEDED" ? "succeeded" : lastStatus.toLowerCase();
  record.providerCode = output.code ?? null;
  record.providerMessage = output.message ? String(output.message).slice(0, 300) : null;

  if (lastStatus !== "SUCCEEDED" && lastStatus !== "FAILED" && lastStatus !== "CANCELED" && lastStatus !== "CANCELLED") {
    // 超时未完成：best-effort 取消（仅 PENDING 可被官方取消）
    record.timedOut = true;
    if (lastStatus === "PENDING") {
      record.cancelAttempted = true;
      record.cancelSucceeded = await client.cancelTask(taskId);
    }
  }

  if (lastStatus === "SUCCEEDED") {
    const provDur = Number(usage.output_audio_duration);
    record.providerDurationSec = Number.isFinite(provDur) ? provDur : null;
    const minMs = args.targetMinSec * 1000;
    const maxMs = args.targetMaxSec * 1000;
    if (record.providerDurationSec !== null) {
      record.durationWithinTarget = record.providerDurationSec * 1000 >= minMs && record.providerDurationSec * 1000 <= maxMs;
    }
    record.lyricsMatch = analyzeLyricsMatch(payload.input.lyrics, output.lyrics, output.timed_lyrics);
    if (Array.isArray(output.timed_lyrics) && output.timed_lyrics.length > 0 && record.providerDurationSec !== null) {
      const maxEndSec = Math.max(...output.timed_lyrics.map((t) => Number(t.end_ms) || 0)) / 1000;
      // 水印在结尾约 3 秒语音播报：若最后一句歌词结束时间贴近音频末尾，游戏按原时间戳排歌词即可，提示人工试听核对
      if (record.providerDurationSec - maxEndSec < 1.0) {
        record.timedLyricsTailWarning = `最后一句歌词结束(${maxEndSec.toFixed(1)}s)距音频结束(${record.providerDurationSec}s)不足 1 秒，注意结尾 AI 水印语音重叠`;
      }
    }

    const audioUrl = output.audio_url || output.raw_audio_url;
    if (audioUrl) {
      try {
        const audioRes = await fetch(audioUrl, { signal: AbortSignal.timeout(60_000) });
        if (audioRes.ok) {
          const ab = Buffer.from(await audioRes.arrayBuffer());
          const fileName = `${c.caseId}.mp3`;
          fs.writeFileSync(path.join(outDir, fileName), ab);
          record.audioFile = fileName;
          record.audioBytes = ab.length;
          record.mp3EstimatedDurationSec = estimateMp3DurationSec(ab);
        } else {
          record.downloadError = `HTTP ${audioRes.status}`;
        }
      } catch (err) {
        record.downloadError = err.message;
      }
    }
  }

  // 保存单条原始响应，方便追溯 timed_lyrics / request_id 而不泄露 Authorization
  fs.writeFileSync(path.join(outDir, `${c.caseId}.raw.json`), JSON.stringify(body ?? { note: "no task body captured", lastStatus }, null, 2), "utf8");
  console.log(`[done] ${c.caseId} -> ${record.status} | providerDur=${record.providerDurationSec ?? "-"}s | mp3Dur=${record.mp3EstimatedDurationSec ?? "-"}s | inTarget=${record.durationWithinTarget ?? "-"} | wall=${record.wallClockTotalSec}s`);
  return { record, stopSubmitting: false };
}

// ---------- 汇总与报告 ----------
function summarize(records, args) {
  const groups = {};
  for (const r of records) {
    if (!groups[r.group]) groups[r.group] = [];
    groups[r.group].push(r);
  }
  const groupSummary = {};
  for (const [g, list] of Object.entries(groups)) {
    const succ = list.filter((r) => r.status === "succeeded");
    const durs = succ.map((r) => r.providerDurationSec).filter((v) => typeof v === "number");
    const inTarget = succ.filter((r) => r.durationWithinTarget === true).length;
    groupSummary[g] = {
      total: list.length,
      succeeded: succ.length,
      failedOrOther: list.length - succ.length,
      durationSamples: durs.length,
      durationMinSec: durs.length ? Math.min(...durs) : null,
      durationMaxSec: durs.length ? Math.max(...durs) : null,
      durationMeanSec: durs.length ? Number((durs.reduce((a, b) => a + b, 0) / durs.length).toFixed(2)) : null,
      durationHitRateWithinTarget: succ.length ? Number((inTarget / succ.length).toFixed(4)) : null,
      wallClockMeanSec: succ.length ? Number((succ.reduce((a, r) => a + r.wallClockTotalSec, 0) / succ.length).toFixed(2)) : null,
      avgExactLyricLineMatchRate: (() => {
        const arr = succ.map((r) => r.lyricsMatch?.exactLineMatchRate).filter((v) => typeof v === "number");
        return arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(4)) : null;
      })(),
      avgCharSimilarityRatio: (() => {
        const arr = succ.map((r) => r.lyricsMatch?.charSimilarityRatio).filter((v) => typeof v === "number");
        return arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(4)) : null;
      })(),
    };
  }
  const submittedCount = records.filter((r) => r.taskId).length;
  return {
    generatedAt: new Date().toISOString(),
    targetRangeSec: [args.targetMinSec, args.targetMaxSec],
    watermarkEnabled: args.watermark,
    totalCasesPlanned: records.length,
    submittedTaskCount: submittedCount,
    estimatedSubmitCostCny: Number((submittedCount * COST_PER_SONG_CNY).toFixed(2)),
    billingDisclaimer: "估算费用仅按 0.2 元/首 × 已获取 task_id 数计算。失败/取消/uncertain 任务是否扣费，以及余额与 100 元风险保证金冻结规则，请前往阿里云百炼控制台「费用中心-账单明细」核对。",
    groupSummary,
  };
}

function renderMarkdown(summary, records) {
  const lines = [
    `# HappyShrimp 2.0 小额付费 PoC 实测结果`,
    ``,
    `- 生成时间：${summary.generatedAt}`,
    `- 目标时长区间：${summary.targetRangeSec[0]}–${summary.targetRangeSec[1]} 秒`,
    `- AI 语音水印 enable_aigc_watermark：${summary.watermarkEnabled}（官方默认开启，结尾约 3 秒语音播报）`,
    `- 已提交 task_id 数：${summary.submittedTaskCount}（按 0.2 元/首估算提交费用 ¥${summary.estimatedSubmitCostCny}）`,
    `- **扣费口径提醒**：${summary.billingDisclaimer}`,
    ``,
    `## 分组汇总`,
    ``,
    `| 分组 | 用例数 | 成功数 | 时长 min / mean / max (s) | 45–60s 命中率 | 端到端平均耗时 (s) | 自定义歌词逐行一致率 | 字符相似度 |`,
    `| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |`,
  ];
  for (const [g, s] of Object.entries(summary.groupSummary)) {
    const durStr = s.durationSamples ? `${s.durationMinSec} / ${s.durationMeanSec} / ${s.durationMaxSec}` : "-";
    const hit = s.durationHitRateWithinTarget !== null ? `${(s.durationHitRateWithinTarget * 100).toFixed(1)}%` : "-";
    const lr = s.avgExactLyricLineMatchRate !== null ? `${(s.avgExactLyricLineMatchRate * 100).toFixed(1)}%` : "-";
    const cr = s.avgCharSimilarityRatio !== null ? s.avgCharSimilarityRatio : "-";
    lines.push(`| ${g} | ${s.total} | ${s.succeeded} | ${durStr} | ${hit} | ${s.wallClockMeanSec ?? "-"} | ${lr} | ${cr} |`);
  }
  lines.push(``, `## 逐条明细`, ``, `| caseId | 状态 | provider时长(s) | MP3实测(s) | 命中目标 | 端到端(s) | 排队(s) | 运行(s) | 歌词逐行一致率 | estimated行占比/缺失 |`, `| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | --- |`);
  for (const r of records) {
    const lm = r.lyricsMatch;
    const estStr = lm && lm.timedLyricCount ? `${lm.estimatedTrueCount}true / ${lm.estimatedFieldMissingCount}missing (共${lm.timedLyricCount})` : "-";
    lines.push(`| ${r.caseId} | ${r.status} | ${r.providerDurationSec ?? "-"} | ${r.mp3EstimatedDurationSec ?? "-"} | ${r.durationWithinTarget ?? "-"} | ${r.wallClockTotalSec ?? "-"} | ${r.queueWaitSec ?? "-"} | ${r.runDurationSec ?? "-"} | ${lm?.exactLineMatchRate ?? "-"} | ${estStr} |`);
  }
  lines.push(``);
  return lines.join("\n");
}

// ---------- 主入口 ----------
async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(`HappyShrimp 小额付费 PoC（默认 dry-run，不发任何请求）
用法：
  node scripts/research/happyshrimp-paid-poc.mjs [--suite quick|smoke]
  node scripts/research/happyshrimp-paid-poc.mjs --suite smoke --execute --confirm-budget-cny 1

选项：
  --suite quick|smoke           quick=15 首（预估 ¥3.00，默认）；smoke=3 首冒烟（预估 ¥0.60）
  --execute                     真正发起付费 API 请求（缺省为 dry-run）
  --confirm-budget-cny <n>      真执行必填：确认本次允许花费的预算（必须 >= 套件预估费用）
  --max-budget-cny <n>          本次提交费用硬熔断顶（默认 20，代码硬上限 50 元）
  --concurrency <n>             并发提交数（默认 2，上限夹紧到 4，官方账号并发上限 5）
  --timeout-sec <n>             单任务最长等待秒数（默认 180，超时对 PENDING 任务尝试取消）
  --target-min-sec / --target-max-sec   时长判定区间（默认 45 / 60）
  --no-watermark                关闭 enable_aigc_watermark（默认 true 对齐官方默认与线上）
  --out-dir <路径>              结果目录（必须在仓库外；默认 ${DEFAULT_OUT_BASE}\\<时间戳>）
`);
    return;
  }

  if (!["quick", "smoke"].includes(args.suite)) throw new Error("--suite 仅支持 quick 或 smoke");
  const cases = buildSuiteCases(args.suite, args);
  const plannedCost = Number((cases.length * COST_PER_SONG_CNY).toFixed(2));
  const affordableByCap = Math.floor((args.effectiveMaxBudgetCny + 1e-9) / COST_PER_SONG_CNY);

  // 预算硬校验（在解析密钥、发起任何网络请求之前完成）
  if (args.execute) {
    if (args.confirmBudgetCny === null || !Number.isFinite(args.confirmBudgetCny)) {
      console.error("[REFUSED] 真执行必须显式提供 --confirm-budget-cny <金额>。");
      process.exit(2);
    }
    if (args.confirmBudgetCny + 1e-9 < plannedCost) {
      console.error(`[REFUSED] 确认预算 ¥${args.confirmBudgetCny} 低于套件 ${cases.length} 首预估费用 ¥${plannedCost}。未发出任何请求。`);
      process.exit(2);
    }
    if (args.confirmBudgetCny > HARD_BUDGET_CAP_CNY + 1e-9) {
      console.error(`[REFUSED] 确认预算 ¥${args.confirmBudgetCny} 超过硬预算顶 ¥${HARD_BUDGET_CAP_CNY}。未发出任何请求。`);
      process.exit(2);
    }
  }

  const budgetCapForRun = args.execute
    ? Math.min(args.confirmBudgetCny, args.effectiveMaxBudgetCny)
    : Math.min(plannedCost, args.effectiveMaxBudgetCny);

  const ts = formatTs();
  const outDir = path.resolve(args.outDir || path.join(args.outBase, ts));
  const relToRepo = path.relative(REPO_ROOT, outDir);
  const insideRepo = relToRepo === "" || (!relToRepo.startsWith("..") && !path.isAbsolute(relToRepo));
  if (insideRepo) {
    console.error(`[REFUSED] 结果目录必须位于工程仓库之外，当前 ${outDir} 在仓库内。`);
    process.exit(2);
  }

  // 预校验每条 payload 构造合法（纯内存，不联网）
  for (const c of cases) {
    const p = buildPayload(c, args);
    if (c.lyrics) {
      if (p.input.lyrics.length > LYRICS_MAX_CHARS) throw new Error(`${c.caseId} lyrics 超过官方 5000 上限`);
      if (p.input.lyrics.length > USER_LYRICS_MAX_CHARS) {
        console.warn(`[note] ${c.caseId} 歌词 ${p.input.lyrics.length} 字符，超过前端输入上限 ${USER_LYRICS_MAX_CHARS}（本 PoC 直连接口测模型行为）`);
      }
      const lineCount = p.input.lyrics.split(/\r?\n/).filter(Boolean).length;
      if (lineCount > USER_LYRICS_MAX_LINES) throw new Error(`${c.caseId} 超过 ${USER_LYRICS_MAX_LINES} 行上限`);
    }
  }

  console.log("================================================================");
  console.log(`HappyShrimp 2.0 小额付费 PoC | 模式：${args.execute ? "真实执行（付费！）" : "DRY-RUN（零网络请求、零扣费）"}`);
  console.log(`套件：${args.suite} | 用例数：${cases.length} | 按 0.2 元/首预估费用：¥${plannedCost}`);
  console.log(`硬预算顶：¥${args.effectiveMaxBudgetCny}（单次上限夹紧 ${HARD_BUDGET_CAP_CNY} 元） | 本次预算上限：¥${budgetCapForRun.toFixed(2)} | 预算允许最大提交首数：${affordableByCap}`);
  console.log(`并发：${args.effectiveConcurrency}（官方上限 ${OFFICIAL_MAX_CONCURRENCY}） | 轮询间隔：${args.pollIntervalSec}s | 单任务超时：${args.timeoutSec}s`);
  console.log(`时长目标区间：${args.targetMinSec}–${args.targetMaxSec}s | 结尾 AI 水印：${args.watermark ? "开启（官方默认）" : "关闭"}`);
  console.log(`结果输出目录（仓库外）：${outDir}`);
  console.log("----------------------------------------------------------------");
  for (const c of cases) {
    const p = buildPayload(c, args);
    console.log(`[${c.group}] ${c.caseId} | makeInstrumental=${c.makeInstrumental} | promptLen=${p.input.prompt.length}${p.input.lyrics ? ` | lyricsLines=${p.input.lyrics.split(/\r?\n/).length}, lyricsChars=${p.input.lyrics.length}` : ""}`);
    console.log(`  input.prompt = ${p.input.prompt}`);
    if (p.input.lyrics) console.log(`  input.lyrics = ${JSON.stringify(p.input.lyrics)}`);
  }
  console.log("================================================================");

  if (!args.execute) {
    console.log("[DRY-RUN 完成] 未发出任何 HTTP 请求，未产生任何费用。确认预算与充值状态后，可加 --execute --confirm-budget-cny <金额> 执行。");
    return;
  }

  // 以下为真执行路径
  fs.mkdirSync(outDir, { recursive: true });
  const cred = resolveCredentials();
  const client = makeProviderClient(cred);
  console.log(`凭据检查通过：workspaceId=${cred.workspaceId}，apiKey=***${cred.apiKey.slice(-4)}（已脱敏，不会写入结果文件）`);

  const preCompleted = new Map();
  const prevResultsPath = path.join(outDir, "results.json");
  if (fs.existsSync(prevResultsPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(prevResultsPath, "utf8"));
      for (const r of prev.records || []) if (r.caseId) preCompleted.set(r.caseId, r);
    } catch {}
  }

  const records = [];
  const queue = [...cases];
  let stopSubmitting = false;
  let stopReason = null;
  let activeSubmitsCost = 0;

  async function worker() {
    while (queue.length > 0 && !stopSubmitting) {
      const nextCost = activeSubmitsCost + COST_PER_SONG_CNY;
      if (nextCost > budgetCapForRun + 1e-9) {
        stopSubmitting = true;
        stopReason = "hard_budget_cap_reached";
        console.warn(`[BUDGET STOP] 达到预算硬顶 ¥${budgetCapForRun}，停止提交剩余 ${queue.length} 首。`);
        break;
      }
      const c = queue.shift();
      activeSubmitsCost = Number((activeSubmitsCost + COST_PER_SONG_CNY).toFixed(2));
      const res = await runOneCase(c, args, client, outDir, preCompleted);
      if (res.reusedFromLocalDir) {
        activeSubmitsCost = Number(Math.max(0, activeSubmitsCost - COST_PER_SONG_CNY).toFixed(2));
        records.push(res.record);
        continue;
      }
      records.push(res.record);
      fs.writeFileSync(prevResultsPath, JSON.stringify({ summary: summarize(records, args), records }, null, 2), "utf8");
      if (res.stopSubmitting) {
        stopSubmitting = true;
        stopReason = res.stopReason;
        break;
      }
    }
  }

  const workers = Array.from({ length: Math.min(args.effectiveConcurrency, cases.length) }, () => worker());
  await Promise.all(workers);

  // 按原始用例顺序排序输出
  const orderMap = new Map(cases.map((c, i) => [c.caseId, i]));
  records.sort((a, b) => (orderMap.get(a.caseId) ?? 999) - (orderMap.get(b.caseId) ?? 999));
  const summary = summarize(records, args);
  summary.stopReason = stopReason;
  summary.actualOutDir = outDir;

  fs.writeFileSync(prevResultsPath, JSON.stringify({ summary, records }, null, 2), "utf8");
  fs.writeFileSync(path.join(outDir, "summary.md"), renderMarkdown(summary, records), "utf8");

  console.log("\n================ PoC 执行汇总 ================");
  console.log(JSON.stringify(summary, null, 2));
  console.log(`结果已写入仓库外目录：${outDir}`);
  if (stopReason) {
    console.warn(`⚠️ 中途停止原因：${stopReason}。如存在 submit_uncertain，请务必先登录百炼控制台确认是否已建单，再决定是否补跑（同目录重跑会自动跳过本目录已成功项，但 uncertain 项不会自动跳过，需人工核查后换目录或清理记录）。`);
  }
}

main().catch((err) => {
  console.error(`[FATAL] ${err.message}`);
  process.exit(1);
});
