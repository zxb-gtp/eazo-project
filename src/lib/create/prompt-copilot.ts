/**
 * Deterministic prompt copilot ported 1:1 from the reference Demo (new build).
 * - Smart suggestion chips: genre knowledge base × modifier intent.
 * - "AI 补全灵感": 3 direction tabs built locally (no network), preview before replace.
 */

export type CopilotVoice = "vocal" | "instrumental";

interface SubStyle {
  label: string;
  style: string;
  bpm: number;
  inst: string;
  lead: string;
  genderVox?: string;
  voxSuffix?: string;
}

interface VoxSet {
  m: string;
  f: string;
  n: string;
}

export interface PromptFamily {
  key: string;
  label: string;
  re: RegExp;
  simpleRe: RegExp;
  subs: SubStyle[];
  vox: { rock: VoxSet };
}

export interface PromptModifier {
  k: string;
  label: string;
}

export interface PromptIntent {
  fams: PromptFamily[];
  primary: PromptFamily | null;
  mods: PromptModifier[];
  modKeys: string[];
  bpmOverride: number | null;
  raw: string;
}

export interface PromptChip {
  label: string;
  text: string;
}

export interface PromptChipsResult {
  label: string;
  chips: PromptChip[];
  ai: boolean;
}

export interface PromptDirectionTab {
  label: string;
  recommended: boolean;
  bpm: number;
  badges: string[];
  text: string;
  tags: string[];
}

export interface PromptExpansion {
  tabs: PromptDirectionTab[];
  aiChips: PromptChip[];
  voiceSettingNote: string;
  sourceText: string;
}

export const PROMPT_KB: PromptFamily[] = [
  {
    key: "rock",
    label: "摇滚",
    re: /摇滚|(?<![\u4e00-\u9fa5])rock|朋克|英伦摇滚|硬摇/i,
    simpleRe: /摇滚|朋克|硬摇|rock/i,
    subs: [
      { label: "热血朋克", style: "热血朋克流行摇滚", bpm: 140, inst: "失真电吉他强力扫弦与急促双踩鼓组推进", lead: "尖锐的吉他 riff 反复冲顶" },
      { label: "英伦独立", style: "英伦独立摇滚", bpm: 118, inst: "清音电吉他分解和弦与弹性贝斯律动，鼓点松弛", lead: "朦胧的合唱效果电吉他铺底" },
      { label: "抒情摇滚", style: "抒情摇滚", bpm: 86, inst: "木吉他指弹与钢琴前奏铺底，副歌鼓组与失真电吉他长音推高", lead: "弦乐群托住电吉他独奏旋律" },
      { label: "硬摇滚", style: "经典硬摇滚", bpm: 128, inst: "厚重贝斯线条与双吉他 riff 对飙，鼓点扎实有冲击力", lead: "带哇音踏板的布鲁斯吉他 solo" },
      { label: "日系摇滚", style: "日系摇滚（J-Rock）", bpm: 152, inst: "高速十六分音符吉他闷音与贝斯切分，鼓组密集推进", lead: "清亮过载吉他主音飞速跑动" },
      { label: "后摇氛围", style: "后摇氛围摇滚", bpm: 96, inst: "大混响电吉他音墙缓慢堆叠，鼓组从稀疏到爆发", lead: "绵长延音吉他旋律一层层铺开" },
      { label: "国风摇滚", style: "国风摇滚", bpm: 122, inst: "古筝刮奏与竹笛点缀融合失真电吉他扫弦，中国鼓与架子鼓齐奏", lead: "戏韵笛声与摇滚吉他互相对答" },
      { label: "不插电", style: "不插电木吉他摇滚", bpm: 100, inst: "原木吉他扫弦、手鼓与贝斯现场合奏，不带厚重失真", lead: "温暖干净的木吉他指弹旋律" },
    ],
    vox: {
      rock: {
        m: "略带沙哑的青年男声，主歌压低克制、副歌高亢嘶吼全开",
        f: "清亮高亢的女声，主歌冷冽、副歌爆发力强，带一点摇滚颗粒感",
        n: "乐队齐唱感强的人声，粗粝直接有现场感染力",
      },
    },
  },
  {
    key: "guofeng",
    label: "国风",
    re: /国风|古风|古筝|中国风|汉服|戏腔|民乐|山水|仙侠/i,
    simpleRe: /国风|古风|古筝|中国风|戏腔|民乐/i,
    subs: [
      { label: "江南烟雨", style: "江南烟雨国风流行", bpm: 92, inst: "古筝泛音与竹笛前奏铺底，琵琶轮指点缀，弦乐轻托", lead: "清亮竹笛主旋律与流水般的古筝声交织" },
      { label: "江湖侠气", style: "江湖侠气国风摇滚", bpm: 120, inst: "中国大鼓与琵琶扫弦开场，电吉他失真与笛声并进", lead: "苍凉竹笛与电吉他合奏江湖号角" },
      { label: "戏腔国风", style: "戏腔国风歌曲", bpm: 88, inst: "二胡与古筝铺底，京剧锣鼓点轻敲，弦乐层层推进", lead: "二胡揉弦演奏婉转戏韵旋律" },
      { label: "盛唐气象", style: "大气盛唐国风", bpm: 104, inst: "编钟与管乐齐鸣，古筝快速刮奏，弦乐群恢弘铺底", lead: "高亢唢呐与弦乐齐奏盛世画卷" },
      { label: "竹林禅意", style: "禅意古风纯器乐", bpm: 76, inst: "古琴泛音与箫声悠远呼应，颂钵与雨点环境音铺底", lead: "古琴散音与洞箫低吟的留白旋律" },
      { label: "边塞苍凉", style: "边塞史诗国风", bpm: 108, inst: "马头琴长调与战鼓低频推进，琵琶扫弦肃杀有力", lead: "苍凉马头琴与埙声在弦乐中穿行" },
      { label: "国风电子", style: "国风电子融合（Guofeng EDM）", bpm: 126, inst: "四四拍电子底鼓与中国鼓叠加，合成器琶音融合古筝采样", lead: "带电音效果的竹笛与古筝 cut 旋律" },
      { label: "敦煌飞天", style: "敦煌异域国风", bpm: 112, inst: "琵琶反弹拨弦节奏与手鼓达布卡律动，神秘打击乐铺底", lead: "高把位二胡与琵琶快板的异域旋律" },
    ],
    vox: {
      rock: {
        m: "温润戏腔男声，咬字带古风韵白",
        f: "空灵清越的女声，尾音带一点婉转戏腔",
        n: "醇厚戏腔念白穿插",
      },
    },
  },
  {
    key: "electronic",
    label: "电子",
    re: /电子|电音|edm|synth|赛博|cyber|house|techno|dubstep|电音|合成器/i,
    simpleRe: /电子|电音|synth|赛博|house|合成器/i,
    subs: [
      { label: "赛博 Synth", style: "Synthwave 赛博电子", bpm: 112, inst: "复古模拟合成器铺底，琶音器脉冲循环，门限混响鼓机", lead: "霓虹感十足的模拟合成器主音" },
      { label: "House 律动", style: "Deep House 深邃电子", bpm: 124, inst: "四四拍底鼓与弹性贝斯线，滤波器缓慢开合的 chord 采样", lead: "切分节奏的合成器和弦 stabs" },
      { label: "像素 Chiptune", style: "8-bit Chiptune 芯片电子", bpm: 140, inst: "方波与三角波芯片音色，高速琶音与红白机鼓点", lead: "跳跃的 8-bit 方波旋律" },
      { label: "未来低音", style: "Future Bass 未来电子", bpm: 150, inst: "侧链压缩的肥美和弦，明亮的 supersaw 锯齿波与 trap 鼓组", lead: "音高滑动的彩色和弦 lead" },
      { label: "旋律电音", style: "Melodic House 旋律电音", bpm: 122, inst: "深邃 pluck 琶音循环与饱满底鼓贝斯，空间感混响铺底", lead: "空灵反复吟唱的 pluck 旋律动机" },
      { label: "蒸汽波", style: "Vaporwave 蒸汽波电子", bpm: 88, inst: "降速处理的 80 年代放克采样，磁带闪避与朦胧合成器 pad", lead: "怀旧延迟的萨克斯采样切片" },
    ],
    vox: {
      rock: {
        m: "带声码器/Auto-Tune 质感的未来感人声，空灵飘忽",
        f: "甜酷电音女声切片，带电子处理颗粒感",
        n: "空灵缥缈的合成器处理人声切片",
      },
    },
  },
  {
    key: "hiphop",
    label: "说唱",
    re: /说唱|嘻哈|hip|rap|trap|boombap|饶舌/i,
    simpleRe: /说唱|嘻哈|hip|rap|trap/i,
    subs: [
      { label: "Boombap 老街", style: "90s Boombap 说唱", bpm: 94, inst: "黑胶底噪爵士采样与硬朗碎拍鼓机，贝斯厚重", lead: "爵士钢琴 loop 与黑胶 scratch 音效" },
      { label: "旋律说唱", style: "旋律说唱（Melodic Rap）", bpm: 108, inst: "梦幻电钢琴和弦与 808 低音滑音，hi-hat 三连音滚动", lead: "氛围感电钢琴琶音与 808 低频共振" },
      { label: "硬核炸场", style: "硬核说唱（Hardcore Hip-Hop）", bpm: 136, inst: "重型失真鼓组与压迫感合成器 bass，警笛采样", lead: "尖锐合成器脉冲制造紧张感" },
    ],
    vox: {
      rock: {
        m: "低沉有磁性的男声，flow 密集多变、押韵干脆",
        f: "酷飒利落的女声，吐字清晰、flow 节奏感强",
        n: "自信有力的说唱嗓音，重音干净利落",
      },
    },
  },
  {
    key: "jazz",
    label: "爵士",
    re: /爵士|jazz|蓝调|布鲁斯|萨克斯|swing/i,
    simpleRe: /爵士|jazz|蓝调|萨克斯/i,
    subs: [
      { label: "蓝调咖啡馆", style: "慵懒蓝调爵士", bpm: 84, inst: "walking bass 低音提琴行走、钢琴七和弦 comping 与轻刷镲片", lead: "沙哑温暖的次中音萨克斯即兴独奏" },
      { label: "摇摆 Swing", style: "摇摆爵士（Swing）", bpm: 132, inst: "大乐队铜管齐奏切分，钢琴跳跃和弦与摇摆鼓点", lead: "明亮小号与长号铜管呼应" },
    ],
    vox: {
      rock: {
        m: "慵懒醇厚的爵士烟嗓，像贴着耳边的低语",
        f: "丝绒质感的爵士女声，即兴转音慵懒迷人",
        n: "松弛随性的爵士即兴哼唱",
      },
    },
  },
  {
    key: "folk",
    label: "民谣",
    re: /民谣|木吉他|指弹|folk/i,
    simpleRe: /民谣|木吉他|folk/i,
    subs: [
      { label: "城市民谣", style: "城市叙事民谣", bpm: 96, inst: "木吉他指弹分解和弦，口琴间奏，大提琴长音垫底", lead: "悠远口琴与木吉他分解和弦" },
      { label: "公路民谣", style: "公路旅行民谣", bpm: 112, inst: "木吉他轻扫弦与班卓琴跳跃音色，手鼓轻快伴奏", lead: "班卓琴清脆的旋律线条" },
    ],
    vox: {
      rock: {
        m: "朴素干净的民谣男声，像讲故事一样自然",
        f: "清澈素净的民谣女声，气声轻柔贴近麦克风",
        n: "真诚质朴的原声嗓音",
      },
    },
  },
  {
    key: "rnb",
    label: "R&B",
    re: /r&b|rnb|节奏布鲁斯|灵魂乐|soul/i,
    simpleRe: /r&b|rnb|布鲁斯/i,
    subs: [
      { label: "微醺 R&B", style: "微醺律动 R&B", bpm: 98, inst: "丝滑电钢琴 Rhodes 和弦，弹性贝斯与闷音吉他切分，鼓机轻律动", lead: "慵懒 Rhodes 电钢琴与合成器 pad 铺底" },
      { label: "复古灵魂", style: "复古灵魂乐（Soul）", bpm: 90, inst: "复古铜管点缀、 Hammond 风琴与灵魂乐鼓组", lead: "铜管 group 短促有力的呼应" },
    ],
    vox: {
      rock: {
        m: "丝滑慵懒的男声 R&B 唱腔，真假音转换细腻",
        f: "甜润丝滑的女声，气声转音丰富、微醺感十足",
        n: "丝滑细腻的灵魂乐唱腔",
      },
    },
  },
  {
    key: "lofi",
    label: "Lo-fi",
    re: /lo-?fi|低保真|助眠|学习|放松|晚风/i,
    simpleRe: /lo-?fi|低保真|助眠/i,
    subs: [
      { label: "雨夜 Lo-fi", style: "雨夜 Lo-fi Hip-Hop", bpm: 78, inst: "带黑胶噪点的电钢琴和弦，慵懒 loose 鼓点与雨声环境采样", lead: "柔和 Rhodes 电钢琴重复动机" },
      { label: "复古磁带", style: "蒸汽波复古 Lo-fi", bpm: 84, inst: "降速处理的复古合成器采样，磁带颤音质感与柔和底鼓", lead: "朦胧失真的复古合成器长音" },
    ],
    vox: {
      rock: {
        m: "慵懒气声男声哼唱，像半梦半醒的自言自语",
        f: "轻柔气声女声哼唱，像睡前耳边低语",
        n: "朦胧遥远的环境人声哼唱",
      },
    },
  },
  {
    key: "pop",
    label: "流行",
    re: /流行|pop|情歌|抒情|kpop|cpop/i,
    simpleRe: /流行|情歌|pop/i,
    subs: [
      { label: "华语抒情流行", style: "华语抒情流行", bpm: 94, inst: "钢琴与弦乐前奏铺底，副歌鼓组与电吉他长音推起情绪", lead: "清亮弦乐群与钢琴主旋律呼应" },
      { label: "轻快节奏流行", style: "轻快都市流行", bpm: 118, inst: "清脆木吉他扫弦与贝斯律动，明亮合成器点缀", lead: "跳跃的合成器 pluck 音色" },
    ],
    vox: {
      rock: {
        m: "温暖有故事感的男声，中音区叙事、副歌高亢",
        f: "清亮有穿透力的女声，情感细腻层层递进",
        n: "清澈有感染力的流行人声",
      },
    },
  },
  {
    key: "light",
    label: "轻音乐",
    re: /纯钢琴|钢琴独奏|轻音乐|纯音乐|古典|大提琴|小提琴/i,
    simpleRe: /纯钢琴|钢琴独奏|轻音乐|纯音乐/i,
    subs: [
      { label: "窗边钢琴", style: "极简治愈钢琴独奏", bpm: 72, inst: "温暖原声钢琴独奏，踏板延音干净，房间自然混响", lead: "清澈的钢琴高音区旋律像雨滴落下" },
      { label: "弦乐夜曲", style: "温柔弦乐夜曲", bpm: 80, inst: "弦乐四重奏与大提琴低音长弓铺底，钢琴轻轻点缀", lead: "深情的大提琴独奏与高音小提琴对话" },
    ],
    vox: {
      rock: {
        m: "无歌词的轻柔哼唱（vocalise）",
        f: "空灵无歌词女声哼唱",
        n: "无歌词空灵哼唱",
      },
    },
  },
];

export const DEFAULT_PROMPT_CHIPS: PromptChip[] = [
  { label: "赛博雨夜", text: "赛博朋克雨夜，112 BPM，合成器前奏铺底，带一点孤独感，45–60 秒" },
  { label: "午夜环线", text: "午夜城市环线，128 BPM，Deep House 律动，副歌明亮，像一场没有终点的夜行" },
  { label: "像素心跳", text: "复古像素游戏，140 BPM，8-bit 主旋律，高能电子鼓，纯音乐" },
  { label: "下班以后", text: "下班后的晚风，96 BPM，lo-fi 鼓点，松弛的合成器铺底，45 秒" },
  { label: "摇滚现场", text: "热血摇滚现场，132 BPM，失真电吉他扫弦与贝斯鼓组推进，充满不服输的力量感" },
  { label: "国风山水", text: "江南国风流行，94 BPM，古筝与竹笛铺底，琵琶点缀，温柔诗意的水墨画意境" },
  { label: "慵懒爵士", text: "深夜爵士咖啡馆，84 BPM，低音提琴 walking bass、钢琴和弦与柔和萨克斯独奏" },
  { label: "说唱态度", text: "Boombap 说唱，95 BPM，黑胶爵士采样与沉重鼓点，flow 干脆有力" },
];

function cleanMatchText(s: unknown): string {
  return String(s || "").replace(/赛博朋克|cyberpunk/gi, "赛博");
}

export function extractPromptModifiers(text: string): PromptModifier[] {
  const t = String(text || "").toLowerCase();
  const m: PromptModifier[] = [];
  const add = (k: string, re: RegExp, label: string) => {
    if (re.test(t)) m.push({ k, label });
  };
  add("female", /女声|女嗓|女生唱|女歌手|女声版/, "女声");
  add("male", /男声|男嗓|男生唱|男歌手/, "男声");
  add("smoky", /烟嗓|沙哑/, "烟嗓");
  add("opera", /戏腔|戏曲|京剧/, "戏腔");
  add("ballad", /抒情|情歌|慢歌|温柔|悲伤|伤感|失恋/, "抒情");
  add("rain", /雨|潮湿/, "雨夜");
  add("night", /深夜|凌晨|午夜|失眠/, "深夜");
  add("hype", /热血|燃|炸|亢奋|战斗/, "热血");
  add("heal", /治愈|放松|助眠|安静|温柔/, "治愈");
  add("retro", /复古|怀旧|港风|80年代/, "复古");
  add("romance", /浪漫|恋爱|甜|心动/, "浪漫");
  return m;
}

export function extractBpmText(text: string): number | null {
  const m = String(text || "").match(/(\d{2,3})\s*(?:bpm|拍)/i);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 60 && n <= 200) return n;
  }
  return null;
}

export function analyzePromptIntent(text: string): PromptIntent {
  const clean = cleanMatchText(text);
  const lower = clean.toLowerCase();
  const fams: { fam: PromptFamily; idx: number; weight: number }[] = [];
  for (const f of PROMPT_KB) {
    const idx = lower.search(f.simpleRe);
    const weight = f.key === "pop" ? 1 : 2;
    if (idx >= 0) fams.push({ fam: f, idx, weight });
  }
  fams.sort((a, b) => b.weight - a.weight || a.idx - b.idx);
  const mods = extractPromptModifiers(clean);
  const modKeys = mods.map((m) => m.k);
  const bpmOverride = extractBpmText(clean);
  return {
    fams: fams.map((x) => x.fam),
    primary: fams.length ? fams[0].fam : null,
    mods,
    modKeys,
    bpmOverride,
    raw: String(text || "").trim(),
  };
}

export function vocalLineFor(
  fam: PromptFamily,
  intent: PromptIntent,
  kind: { lead?: string; genderVox?: string; voxSuffix?: string; label?: string },
  voiceMode: CopilotVoice
): string {
  const hasVocal = voiceMode === "vocal" || intent.modKeys.some((k) => ["female", "male", "smoky", "opera"].includes(k));
  const v = fam.vox.rock || { m: "温暖有磁性的男声", f: "清亮细腻的女声", n: "自然耐听的人声" };
  let base: string;
  if (!hasVocal) {
    base = "纯器乐编排：" + (kind.lead || "") + " 担任主旋律担当，不带人声演唱";
  } else {
    const gender = intent.modKeys.includes("female")
      ? v.f
      : intent.modKeys.includes("male")
        ? v.m
        : kind.genderVox || v.m;
    if (intent.modKeys.includes("smoky")) {
      base = "沙哑烟嗓" + (intent.modKeys.includes("female") ? "女声" : "男声") + "，粗粝有颗粒感、情绪爆发力强";
    } else if (intent.modKeys.includes("opera")) {
      base = "融合戏曲腔调的人声，真假声转换婉转、戏韵十足";
    } else {
      base = gender;
    }
    if (kind.voxSuffix) base += "，" + kind.voxSuffix;
  }
  return base;
}

export function sceneAndMoodPhrase(intent: PromptIntent, fallbackScene: string): string {
  const parts: string[] = [];
  const k = intent.modKeys;
  if (k.includes("rain")) parts.push("潮湿雨夜的氛围");
  if (k.includes("night")) parts.push("深夜城市灯光未熄的画面");
  if (k.includes("retro")) parts.push("复古怀旧的胶片质感");
  if (k.includes("romance")) parts.push("怦然心动的浪漫情愫");
  if (k.includes("hype")) parts.push("热血高燃、层层推向高潮");
  if (k.includes("ballad")) parts.push("克制到爆发再归于平静的遗憾情绪");
  if (k.includes("heal")) parts.push("温柔治愈、让人慢下来的松弛感");
  return parts.length ? parts.join("，") : fallbackScene;
}

export interface SmartChipsOptions {
  voice: CopilotVoice;
  aiChips?: PromptChip[] | null;
  aiChipsSource?: string;
}

export function buildSmartChips(text: string, offset: number, opts: SmartChipsOptions): PromptChipsResult {
  const input = String(text || "").trim();
  if (!input) {
    const pool = DEFAULT_PROMPT_CHIPS;
    const start = (offset * 4) % pool.length;
    const out: PromptChip[] = [];
    for (let i = 0; i < 4; i++) out.push(pool[(start + i) % pool.length]);
    return { label: "灵感推荐 · 点击填入", chips: out, ai: false };
  }
  if (opts.aiChips && opts.aiChipsSource === input && offset === 0) {
    return { label: "AI 定制灵感 · 点击填入", chips: opts.aiChips.slice(0, 4), ai: true };
  }
  const intent = analyzePromptIntent(input);
  const pool: PromptChip[] = [];
  const seen = new Set<string>();
  const pushChip = (label: string, textVal: string) => {
    const l = label.slice(0, 8);
    if (!seen.has(l) && textVal) {
      seen.add(l);
      pool.push({ label: l, text: textVal });
    }
  };

  const primary = intent.primary || PROMPT_KB.find((f) => f.key === "pop")!;
  const k = intent.modKeys;
  const vMode = opts.voice;

  if (primary.key === "rock" && (k.includes("ballad") || k.includes("rain"))) {
    const balladSubs: SubStyle[] = [
      { label: "抒情摇滚", style: "抒情摇滚", bpm: 86, inst: "钢琴与木吉他分解前奏铺底，副歌加入鼓组和电吉他失真长音推高", lead: "弦乐群托起电吉他独奏长音" },
      { label: "雨夜摇滚", style: "雨夜氛围摇滚慢歌", bpm: 80, inst: "带雨声采样的木吉他前奏，贝斯缓慢行走，副歌鼓组有力推进", lead: "大混响电吉他尾奏像雨点砸落" },
      { label: "钢琴摇滚", style: "钢琴主导抒情摇滚", bpm: 92, inst: "力量感钢琴柱式和弦与弦乐群铺底，副歌鼓组与电吉他全开", lead: "钢琴高音与电吉他双旋律齐奏" },
      { label: "不插电摇滚", style: "不插电摇滚慢版", bpm: 96, inst: "纯木吉他指弹与人声近距离收录，口琴间奏点缀", lead: "干净温暖的原声木吉他分解和弦" },
      { label: "弦乐摇滚", style: "弦乐史诗摇滚", bpm: 102, inst: "大提琴与弦乐群层层铺垫，电吉他过载音墙在后半段进入", lead: "小提琴与电吉他交替拉升的旋律" },
    ];
    for (const s of balladSubs) {
      const t = `${s.style}，${intent.bpmOverride || s.bpm} BPM，${s.inst}，${vocalLineFor(primary, intent, s, vMode)}，${sceneAndMoodPhrase(intent, "写雨夜分别后舍不得说出口的遗憾与释怀")}`;
      const lbl = k.includes("female") && !s.label.includes("女声") ? "女声" + s.label.slice(0, 4) : s.label;
      pushChip(lbl, t);
    }
  }

  for (const s of primary.subs) {
    let bpm = intent.bpmOverride || s.bpm;
    const scene = sceneAndMoodPhrase(
      intent,
      {
        rock: "写平凡人不肯认输、迎着逆光的自由劲儿",
        guofeng: "写水墨山水间的一场久别重逢",
        electronic: "写午夜霓虹下穿梭未来城市的孤独与自由",
        hiphop: "唱普通人一路打拼的真实态度与街头烟火",
        jazz: "像周五深夜小酒馆里微醺的一场慢舞",
        folk: "写远方站台、旧书信和回不去的故乡小镇",
        rnb: "写暧昧拉扯时欲言又止的心动",
        lofi: "像周末午后蜷在沙发里发呆的慵懒时光",
        pop: "写城市日常里闪闪发光的瞬间",
        light: "像月光落在湖面上的安静画面",
      }[primary.key] || "写此刻最真实的情绪与画面"
    );
    if (k.includes("hype") && bpm < 120) bpm += 14;
    if (k.includes("heal") && bpm > 100) bpm -= 14;
    const txt = `${s.style}，${bpm} BPM，${s.inst}，${vocalLineFor(primary, intent, s, vMode)}，${scene}`;
    pushChip(s.label, txt);
  }

  const secondary = intent.fams.find((f) => f.key !== primary.key);
  if (secondary) {
    const cross = secondary.subs[0];
    pushChip(
      primary.label.slice(0, 2) + "×" + secondary.label.slice(0, 2),
      `${primary.subs[0].style}融合${secondary.label}元素，${intent.bpmOverride || primary.subs[0].bpm} BPM，${primary.subs[0].inst}，融入${cross.inst.split("，")[0]}，${vocalLineFor(primary, intent, primary.subs[0], vMode)}，跨界碰撞的新鲜听感`
    );
  }

  const modLabels: Record<string, string> = {
    female: "女声版", male: "男声版", smoky: "烟嗓版", opera: "戏腔版", rain: "雨夜版", night: "深夜版",
    retro: "复古版", hype: "高燃版", heal: "治愈版", ballad: "抒情版", romance: "浪漫版",
  };
  for (const mk of intent.modKeys) {
    const extra = modLabels[mk];
    const s = primary.subs[1 % primary.subs.length];
    if (extra) {
      pushChip(
        extra + primary.label.slice(0, 2),
        `${primary.subs[0].style}，${intent.bpmOverride || s.bpm} BPM，${s.inst}，${vocalLineFor(primary, intent, { ...s, label: extra }, vMode)}，突出${extra.replace("版", "")}特色，情绪细腻耐听`
      );
    }
  }

  const variantExtras = [
    { tag: "live", label: primary.label + "现场", desc: "带现场欢呼采样与更宽的鼓组空间，像音乐节主舞台大合唱" },
    { tag: "slow", label: "慢版" + primary.label.slice(0, 2), desc: "节奏放慢、留白更多的深夜版本" },
    { tag: "dual", label: primary.subs[1] ? primary.subs[1].label : primary.label + "双声", desc: "主副歌音色对比更鲜明的编曲层次" },
  ];
  for (const ve of variantExtras) {
    if (pool.length >= 8) break;
    const s = primary.subs[(pool.length + 1) % primary.subs.length];
    const bpmVal = intent.bpmOverride || (ve.tag === "slow" ? Math.max(68, s.bpm - 16) : s.bpm);
    pushChip(ve.label, `${s.style}，${bpmVal} BPM，${s.inst}，${vocalLineFor(primary, intent, s, vMode)}，${ve.desc}`);
  }

  const total = pool.length;
  const start = offset * 4;
  const out: PromptChip[] = [];
  for (let i = 0; i < Math.min(4, total); i++) out.push(pool[(start + i) % total]);
  const tagsLabel = intent.fams.slice(0, 2).map((f) => f.label).join(" × ") || "智能";
  const modText = intent.mods.length ? " · " + intent.mods.slice(0, 2).map((m) => m.label).join("") : "";
  return { label: `相关灵感 · ${tagsLabel}${modText}`, chips: out, ai: false };
}

function bpmOverrideText(bp: number | null): string {
  return bp ? `速度约 ${bp} BPM` : "节奏鲜明耐听";
}

export function buildPromptExpansion(sourceText: string, vMode: CopilotVoice): PromptExpansion {
  const text = String(sourceText || "").trim();
  const intent = analyzePromptIntent(text);
  const voiceSettingNote = vMode === "vocal" ? "带人声" : "纯音乐";
  const bp = intent.bpmOverride;
  const k = intent.modKeys;
  const tabs: PromptDirectionTab[] = [];

  const primary = intent.primary;
  const hasVocalPrompt = vMode === "vocal" || k.some((x) => ["female", "male", "smoky", "opera"].includes(x));
  if (primary && primary.key === "rock") {
    const b0 = bp || 126;
    const b1 = bp || 88;
    const b2 = bp || 118;
    const scene0 = k.includes("rain") ? "雨夜里霓虹被车灯打碎" : "下班后冲破城市夜色";
    const rockVoice0 = !hasVocalPrompt
      ? "电吉他 lead 旋律主歌低沉压抑、副歌高亢嘶吼式独奏拉开对比"
      : k.includes("smoky")
        ? "沙哑烟嗓主歌低吼、副歌炸裂嘶吼"
        : k.includes("female")
          ? "女声主歌冷冽压低、副歌爆发力十足地嘶吼拉长音"
          : k.includes("male")
            ? "男声主歌低沉压抑、副歌高亢嘶吼全开"
            : "男声主歌低沉克制、副歌全开嘶吼形成强烈反差";
    const rockHypeTab: PromptDirectionTab = {
      label: k.includes("ballad") ? "热血反差" : "热血燃系",
      recommended: !k.includes("ballad"),
      bpm: b0,
      badges: ["流行摇滚", b0 + " BPM", hasVocalPrompt ? "高燃人声" : "纯器乐吉他 lead", "副歌爆发"],
      text: `热血流行摇滚，${b0} BPM，失真电吉他强力扫弦与紧实贝斯鼓组推进，${rockVoice0}，写${scene0}、不认输的那股劲，桥段短暂停顿后全乐器齐奏冲上最高点`,
      tags: ["摇滚", "热血"],
    };
    const rockVoice1 = !hasVocalPrompt
      ? "主旋律由温暖过载电吉他代替人声吟唱、像把遗憾慢慢说开"
      : (k.includes("female") ? "沙哑深情的女声" : k.includes("male") ? "低沉沙哑的男声" : "沙哑深情的嗓音") + "从低语唱到呐喊";
    const rockBalladTab: PromptDirectionTab = {
      label: "抒情摇滚",
      recommended: k.includes("ballad"),
      bpm: b1,
      badges: ["抒情摇滚", b1 + " BPM", hasVocalPrompt ? "叙事人声" : "钢琴吉他", "遗憾到释怀"],
      text: `抒情摇滚，${b1} BPM，钢琴与木吉他分解前奏铺底，第二段鼓组和弦乐渐入，副歌电吉他长音 solo 推上高潮，${rockVoice1}，写雨夜分别后舍不得说出口的遗憾与最后释然`,
      tags: ["摇滚", "遗憾"],
    };
    const rockBritTab: PromptDirectionTab = {
      label: "英伦独立",
      recommended: false,
      bpm: b2,
      badges: ["英伦摇滚", b2 + " BPM", "清音吉他", "松弛复古"],
      text: hasVocalPrompt
        ? `英伦独立摇滚，${b2} BPM，清音电吉他分解和弦与弹性贝斯律动，鼓点干净利落带一点复古混响，${k.includes("female") ? "慵懒中带点冷感的青年女声" : "慵懒松弛的青年男声"}，写傍晚沿海公路兜风、微风与旧唱片店的画面`
        : `英伦独立摇滚，${b2} BPM，清音电吉他分解和弦与弹性贝斯律动，鼓点干净利落带一点复古混响，明亮的 Rickenbacker 吉他旋律线轻快跳跃，写傍晚沿海公路兜风、微风与旧唱片店的松弛画面`,
      tags: ["摇滚", "复古"],
    };
    if (k.includes("ballad")) tabs.push(rockBalladTab, rockHypeTab, rockBritTab);
    else tabs.push(rockHypeTab, rockBalladTab, rockBritTab);
  } else if (primary) {
    const s0 = primary.subs[0];
    const s1 = primary.subs[Math.min(2, primary.subs.length - 1)] || primary.subs[0];
    const s2 = primary.subs[1 % primary.subs.length];
    const b0 = bp || s0.bpm;
    const b1 = bp || Math.max(68, s1.bpm - 10);
    const b2 = bp || s2.bpm;
    const mkText = (s: SubStyle, b: number, moodTxt: string) => {
      const hasVocal = vMode === "vocal" || k.some((x) => ["female", "male", "smoky", "opera"].includes(x));
      const vLine = hasVocal
        ? vocalLineFor(primary, intent, { ...s, voxSuffix: moodTxt.split("，")[0] }, "vocal")
        : "纯器乐编排：" + s.lead + "，不带人声演唱";
      return `${s.style}，${b} BPM，${s.inst}，${vLine}，${moodTxt}`;
    };
    tabs.push(
      {
        label: s0.label + "主打",
        recommended: true,
        bpm: b0,
        badges: [primary.label, b0 + " BPM", vMode === "vocal" ? "带人声" : "纯器乐", "招牌听感"],
        text: mkText(s0, b0, sceneAndMoodPhrase(intent, "突出这一曲风最抓耳的律动与记忆点")),
        tags: [primary.label],
      },
      {
        label: "温柔抒情向",
        recommended: false,
        bpm: b1,
        badges: [primary.label + "抒情", b1 + " BPM", "细腻编曲", "慢速耐听"],
        text: mkText(s1, b1, "整体情绪收敛温柔、娓娓道来的故事感，间奏再慢慢推起层次"),
        tags: [primary.label, "治愈"],
      },
      {
        label: "跨界融合向",
        recommended: false,
        bpm: b2,
        badges: [primary.label + "跨界", b2 + " BPM", "新鲜编曲", "氛围感"],
        text: mkText(s2, b2, "融入一点意想不到的音色碰撞，副歌和声色彩更明亮开阔"),
        tags: [primary.label],
      }
    );
  } else {
    const sceneKw = text.slice(0, 12).replace(/[，,。.\s]/g, "");
    const b0 = bp || 118;
    const b1 = bp || 86;
    const b2 = bp || 128;
    const makeScene = (style: string, b: number, inst: string, mood: string) => {
      const hasVocal = vMode === "vocal" || k.some((x) => ["female", "male", "smoky", "opera"].includes(x));
      const vLine = hasVocal
        ? k.includes("female")
          ? "清透细腻的女声娓娓道来"
          : "温暖有故事感的男声，真假声转换自然"
        : "纯器乐旋律担当清晰，编曲层次分明、不带人声";
      return `${style}，${b} BPM，${inst}，${vLine}，围绕「${sceneKw}」展开，${mood}`;
    };
    tabs.push(
      {
        label: "氛围流行主打",
        recommended: true,
        bpm: b0,
        badges: ["氛围流行", b0 + " BPM", vMode === "vocal" ? "带人声" : "纯器乐", "画面感"],
        text: makeScene("画面感氛围流行", b0, "钢琴与电钢琴铺底，贝斯律动轻盈，鼓点干净带混响", "情绪从铺垫到温暖释放"),
        tags: ["流行"],
      },
      {
        label: "轻电子律动",
        recommended: false,
        bpm: b2,
        badges: ["轻电子", b2 + " BPM", "合成器律动", "轻快"],
        text: makeScene("轻电子律动（Electronic Pop）", b2, "脉冲合成器琶音与弹性电子鼓组，贝斯简洁有力", "像夜色里车流穿梭一样有向前推进的律动感"),
        tags: ["电子"],
      },
      {
        label: "安静抒情版",
        recommended: false,
        bpm: b1,
        badges: ["抒情慢歌", b1 + " BPM", "原声乐器", "治愈"],
        text: makeScene("原声抒情慢歌", b1, "木吉他指弹与大提琴长弓铺底，钢琴高音点缀，空间感混响", "安静克制、越听越有回味的深夜质感"),
        tags: ["治愈"],
      }
    );
  }

  const aiChips: PromptChip[] = [];
  const seenL = new Set<string>();
  const addC = (l: string, t: string) => {
    if (!seenL.has(l)) {
      seenL.add(l);
      aiChips.push({ label: l.slice(0, 8), text: t });
    }
  };
  tabs.forEach((t) => addC(t.label.replace("主打", ""), t.text));
  if (primary && primary.subs.length) {
    const extraS = primary.subs[primary.subs.length - 1];
    addC(
      extraS.label,
      `${extraS.style}，${bp || extraS.bpm} BPM，${extraS.inst}，${vocalLineFor(primary, intent, extraS, vMode)}，${sceneAndMoodPhrase(intent, "意想不到的编曲细节让人单曲循环")}`
    );
  }
  while (aiChips.length < 4) {
    const s = primary ? primary.subs[aiChips.length % primary.subs.length] : null;
    if (s && primary) {
      addC(
        s.label + "版",
        `${s.style}，${bp || s.bpm} BPM，${s.inst}，${vocalLineFor(primary, intent, s, vMode)}，更多乐器层次与和声色彩`
      );
    } else {
      addC("换种情绪", `${text}，换一种截然不同的编曲情绪与速度，${bpmOverrideText(bp)}`);
    }
  }

  return { tabs, aiChips, voiceSettingNote, sourceText: text };
}
