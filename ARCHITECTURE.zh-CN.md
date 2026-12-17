# eazo-project 架构解读（中文）

> 基于源码逐模块阅读整理，解读日期：2026-12-17。
> 适用对象：想接手、二次开发或部署本项目的开发者。
> 配套入口：源码事实以 `src/` 为准，README 仅为脚手架模板原文，与本项目实际功能存在出入（见第 2 节）。

---

## 1. 一句话定位

这是一个运行在 **Eazo 平台**内的移动端音乐节奏游戏社区，产品名为 **「午夜霓虹」**。用户可以用一句话生成、或导入本地音频，得到一首 48 秒的合成音乐和配套谱面，发布到社区广场供他人点赞、游玩与 Remix 再创作。

技术形态是一个 Next.js App Router 应用，前端是"手机框 + 底部三 Tab"的沉浸式 UI，后端用 PostgreSQL 存储作品/用户/点赞数据，认证完全托管给 Eazo SDK。

---

## 2. 先纠正一个误区：README 与真实功能不符

`README.md` 写的是「一个最小的 Next.js 起步模板，演示 Eazo session token 流程」。这是**脚手架原始文案**，没有随应用开发更新。实际源码远比它描述得丰富：

| 维度 | README 描述 | 源码实际 |
|---|---|---|
| 定位 | 最小 starter | 完整的音乐创作 + 节奏游戏社区 |
| 核心功能 | session token 解密示例 | 创作工作台、谱面生成、音频合成、游玩判定、社区互动、Remix、通知、i18n |
| 数据 | 无 | 3 张 PostgreSQL 表 + Drizzle ORM |
| 首页 | 模板介绍页 | TikTok 式全屏作品信息流 |

`.eazo/scaffold-state.json` 记录了模板来源：`https://github.com/EazoAI/eazo-creator-nextjs-template`。**解读本项目请以 `src/` 和本文件为准。**

---

## 3. 技术栈

| 层次 | 选型 |
|---|---|
| 框架 | Next.js 16.2.4（App Router）+ React 19.2.4 + TypeScript 5 |
| 运行时/包管理 | Bun 1.3.9（`bun.lock` 已提交） |
| 样式 | Tailwind CSS 4 + `@tailwindcss/postcss` + `tw-animate-css`，大量 CSS 变量构成"霓虹"主题 |
| UI 组件 | shadcn 风格，基于 `@base-ui/react`，另有 `lucide-react` 图标、`sonner` toast、framer-motion 动效 |
| 数据库 | PostgreSQL + Drizzle ORM（`postgres-js` 驱动）+ drizzle-kit 迁移 |
| 平台 SDK | `@eazo/sdk`（认证、用户、通知、埋点）、`@modelcontextprotocol/sdk`（MCP） |
| 国际化 | i18next + react-i18next，中英双语 |
| 校验/工具 | zod（API 入参）、dotenv、clsx、tailwind-merge |
| 部署 | Vercel（`vercel.json` 配置构建命令、CSP 头、Cron） |

---

## 4. 核心设计：**一切皆确定性（Determinism）**

这是理解整个项目的钥匙。项目的音乐、谱面、封面**都不是真实 AI 生成的**，而是由少量参数通过伪随机数**确定性推导**出来的：

```
(bpm, difficulty, seed, template)  ──确定性──▶  谱面 Chart（音符序列）
(bpm, seed)                        ──确定性──▶  48 秒合成音乐 AudioBuffer
coverSeed                          ──确定性──▶  CSS 渐变封面 + 波形柱
```

- 随机数统一用 `mulberry32`（`src/lib/game/rng.ts`）种子 PRNG，同样的输入永远得到同样的输出。
- 因此数据库**只存参数**（`bpm` / `difficulty` / `coverSeed` / `chartSeed` / `templateId`），不存音频文件和谱面文件。任何客户端都能凭这些参数重现完全一致的作品——这是"分享/复现/Remix"能成立的根本原因。
- `coverSeed` 决定视觉（封面渐变、波形），`chartSeed` 决定谱面与合成音乐的旋律走向，两者分工明确。

> **关键结论**：所谓"AI 生成"目前是**本地模拟**——进度条是 `setInterval` 每 320ms 递增的动画，BPM 和难度来自对 prompt 的正则/关键词推断，并没有调用任何大模型。详见 9.1 与 10.1。

---

## 5. 目录结构

```
src/
├── app/                          # Next.js App Router 页面与 API
│   ├── page.tsx                  # 首页 = 社区广场 <Feed/>
│   ├── create/page.tsx           # 创作页 = <Studio/>
│   ├── me/page.tsx               # 我的作品 = <MyTracks/>
│   ├── play/[id]/page.tsx        # 游玩页（id=preview 时从 URL 参数构建草稿）
│   ├── layout.tsx                # 根布局：Provider、字体、metadata、品牌横幅、Inspector
│   ├── globals.css               # 霓虹主题变量与动效关键帧
│   ├── error.tsx / not-found.tsx # 错误与 404 页
│   └── api/                      # 后端路由（见 8）
├── components/
│   ├── layout/app-shell.tsx      # 手机框外壳 + 底部三 Tab 导航
│   ├── community/                # 信息流与作品卡片
│   ├── create/studio.tsx         # 创作工作台（核心，约 540 行）
│   ├── rhythm/rhythm-game.tsx    # 节奏游戏主逻辑（核心，约 1070 行）
│   ├── i18n/                     # Provider / 语言切换 / locale 同步
│   ├── user-profile/             # 用户徽章 / 移动端用户同步
│   ├── eazo/preview-inspector.tsx# Creator Canvas 点选桥接
│   └── ui/                       # 通用 UI 原子组件
├── i18n/locales/                 # en-US.json / zh-CN.json
└── lib/
    ├── api/                      # 前端类型化请求封装
    ├── auth/index.ts             # 转发 @eazo/sdk/server 的 requireAuth
    ├── db/                       # schema / queries / client / migrations
    ├── game/                     # 游戏引擎：chart/templates/audio-engine/bpm/rng/cover/constants
    ├── mcp/server.ts             # MCP Server 骨架（当前为空）
    └── eazo-ai-billing.ts        # AI 计费层（当前未被调用）
```

---

## 6. 端到端数据流

### 6.1 创作 → 发布

1. **输入**：用户在 `Studio` 输入 prompt，或导入本地音频文件。
2. **生成参数**：
   - prompt 路径：`parseBpm()` 用正则 `\b(\d{2,3})\s*bpm\b` 提取 BPM（缺省按 seed 取 82–169），`estimateDifficulty()` 用关键词（"狂飙/hard/双押/lofi…"）在 1–12 间加减难度，`hashSeed(prompt)` 生成种子，最后 `setInterval` 播放假进度动画。
   - 导入路径：`decodeAudioData()` 解码 → `detectBpm()` 用 50ms 窗口 RMS 峰值 + onset 间隔直方图估算 BPM → 音频 buffer 存入客户端内存 `audioSession`。
   - Remix 路径：`/create?remix=<id>` 拉取原作品，用它的 BPM/难度并在其 seed 上做偏移（`chartSeed+7`、`coverSeed+13`），保证"像但不完全一样"。
3. **预览**：把参数序列化进 URL query，跳转 `/play/preview?...` 用同一套引擎试玩，不入库。
4. **发布**：`publishTrack()` → `POST /api/tracks`，zod 校验后 `createTrack()` 写入数据库，随后 `memory.reportAction()` 向 Eazo 平台上报埋点，跳回首页。

### 6.2 社区 → 游玩

1. `Feed` 调 `GET /api/tracks` 拉取最新 50 条；若已登录，`listTracks` 会额外查一次点赞表，给每条作品标注 `liked`。
2. `TrackCard` 用 `coverStyle(coverSeed)` + `CITY_SKYLINE` 画封面，用 seed 生成 28 根波形柱，呈现 TikTok 式 snap 滚动卡片。
3. 点击播放 → `/play/<id>`：服务端 `getTrackById()` 读库 → 客户端 `RhythmGame` 用 `chartForTemplate()` 重建谱面 → `RhythmAudio` 载入音频：
   - 生成类：用 `(bpm, chartSeed)` 现场 `renderSynthwave()` 合成；
   - 导入类：优先从 `audioSession` 内存 Map 取 buffer，取不到则回退到合成音轨。
4. 游玩过程中注册播放数（`POST /api/tracks/<id>/play`，best-effort，不阻塞游戏）。
5. 点赞由 `Feed` 做乐观更新，再调 `POST /api/tracks/<id>/like` 落库。
6. Remix → 回到创作页并预填原作品参数，形成闭环。

---

## 7. 核心模块逐个解读

### 7.1 创作工作台 `components/create/studio.tsx`
React 客户端组件，管理 8 个 state 和多个 ref。三个关键动作：`handleGenerate`（本地模拟生成）、`handleImport`（真实解码音频 + BPM 检测）、`handlePublish`（带登录检查的发布）。模板选择器是三段独立选择：**模式 → 轨道数（仅 lane 模式）→ 音符样式**，发布后模板即固定，玩家不可更改。发布前会把模板名追加到 tags（最多 6 个）。

### 7.2 谱面生成 `lib/game/chart.ts`
`generateChart(bpm, difficulty, seed, mode, lanes, noteStyle)`：
- PRNG 种子由 `seed * 2654435761 + bpm*17 + difficulty*101 + modeBits + styleBits*131071` 混合而成，其中 modeBits/lane 数使用质数（7919 / 104729 / 1299709）以充分扩散。
- 曲长固定 `SONG_MS = 48s`，开头留 `CHART_LEAD_MS` 静音让首个音符有下落时间。
- 按 BPM 转成 beat，逐拍放置音符：`quarterProb = 0.5 + difficulty*0.035`（上限 .88），难度≥5 时加入八分音符（`eighthProb`）与双押（`doubleProb`）。lane 模式用中间偏重的权重分布，双押会避开同轨。
- 音符数上限 `60 + difficulty*55`；音符类型 tap/hold，hold 概率 dot=0 / mixed=0.15 / hold=0.42，并用 `busyUntil` 防止同轨重叠。

### 7.3 游戏模板 `lib/game/templates.ts`
三种展示模式：`lane`（4/6/8 轨，键位 D F J K / S D F J K L / A S D F J K L ;）、`trackless`（8 向辐射）、`ring`（12 扇区圆环）；三种音符样式 dot/hold/mixed。共 15 种组合，由 `buildTemplates()` 自动生成而非手写。`templateId` 形如 `lane4-dot` / `ring-mixed`，并保留 `lane6-mix` 等旧 ID 别名以兼容历史作品。

### 7.4 音频引擎 `lib/game/audio-engine.ts`
`renderSynthwave()` 用 `OfflineAudioContext` 离线渲染 48 秒、44.1kHz、双声道音乐：
- 和声进行为 A 小调的 **i–VI–III–VII**（Am–F–C–G），由 seed 选一个根音偏移 `rootMul`。
- 六个合成声部：kick（正弦扫频）、snare（噪声带通 + 三角波）、hat（噪声高通）、bass（锯齿波低通）、pad（三和弦长音）、lead（三角波 + delay 反馈），旋律取小调五声音阶 `[0,3,5,7,10]`。
- `RhythmAudio` 类封装播放：`play()` 用 `AudioBufferSourceNode` 播放，`songTime()` 提供判定用的精确时间基准，`dispose()` 在卸载时关闭 AudioContext。

### 7.5 节奏游戏与判定 `components/rhythm/rhythm-game.tsx`
- 状态机：`loading → ready → starting → playing → finished`，另可 `restart` / `exit`。
- 判定：`WINDOW_MS = 200`，`|st - note.timeMs| ≤ 55` 为 perfect、≤120 为 great、其余为 good；超过窗口未击中自动 miss 并断连击。hold 音符需要按住到尾端，提前松手按 miss。
- 计分：perfect 1000 / great 700 / good 300 / hold 完成 600，叠加 `combo*5~10`；准确率按 perfect=1、great=0.75、good=0.5 加权，评级 S≥95% / A≥90% / B≥80% / C≥65% / D。
- 三种模式各自独立的音符运动与命中几何：lane 用 DOM 元素纵向位移 + 键盘/触摸轨道键；trackless 用极坐标向中心汇聚，按落点距离判定；ring 用 SVG `<circle>` + `stroke-dasharray` 画扇形，按角度差判定。
- 性能：用 `useRef` 持有判定状态避免重渲染，`requestAnimationFrame` 驱动逐帧动画；键盘事件监听每次渲染都重新注册（见 10.4）。

### 7.6 数据层 `lib/db/`
- `schema/`：3 张表（见第 9 节），Drizzle 类型推导。
- `queries/tracks.ts`：信息流查询（批量查 liked 状态避免 N+1）、创建、我发布的、点赞切换、播放数自增。
- `client.ts`：读取 `.env` 的 `DATABASE_URL`，缺省连接本地 `postgres:postgres@localhost:5432/myapp`。
- `migrations/0000_*.sql` + `meta/0000_snapshot.json`：drizzle-kit 生成的初始迁移。

### 7.7 认证体系 `lib/auth/index.ts` + `lib/api/request.ts`
- 服务端 `requireAuth` 直接转发 `@eazo/sdk/server`，解密请求头中的加密 session。
- 客户端 `request()` 是 `fetch` 的包装：注入 `x-eazo-session`（SDK 从移动端 host bridge 或 web localStorage 解析）与 `x-app-locale`，再经 `appAIRequest()` 统一处理 App AI 的 402 不可用人。
- `POST /api/tracks`、点赞、`/api/me/*`、MCP、通知测试均需认证；读信息流、播放计数、试玩为公开。

### 7.8 Eazo 平台集成
- **用户同步**：`GET /api/user/profile` 解密 session 后异步 `upsertUser()`；移动端因不走 web bootstrap，由 `UserSyncEffect` 登录后手动触发一次。
- **埋点**：发布、游玩等动作通过 `memory.reportAction()` 上报（fire-and-forget，失败忽略）。
- **品牌横幅**：`layout.tsx` 从 CDN 加载 `eazo-brand-banner.js`，仅在有 `EAZO_APP_ID` 时渲染，脚本自保护不在 iframe/WebView 内重复挂载。
- **Creator Canvas 点选**：`NEXT_PUBLIC_EAZO_INSPECTOR=1` 时挂载 `PreviewInspector`，仅在 Creator iframe 内激活，供可视化点选元素（`data-el` 属性遍布各组件）。

### 7.9 AI 计费层 `lib/eazo-ai-billing.ts`（**已实现但当前未被调用**）
完整的 chat 客户端，支持两种模式：
- `eazo`（默认）：走 Eazo creator 代理 `/api/app-ai/chat`，用应用创建者的额度计费；`402 / credits_exhausted / app_ai_unavailable` 统一抛 `AppAIUnavailableError`。
- `byok`：走开发者自配的 `AI_PROVIDER_BASE_URL` / key / model。
两者都支持 SSE 流式。但全项目搜索 `appAi.chat` **没有任何调用点**——这是脚手架预留的基础设施，当前"生成音乐"功能并未使用它。若日后要接真实大模型，这里是现成入口。

### 7.10 国际化
`i18n/index.ts` 管理 locale 解析（系统/手动/URL 同步），`I18nProvider` 注入 react-i18next，`LocaleSyncEffect` 同步服务端与客户端偏好；`getServerLocale()` 从 cookie/偏好读取以决定 `<html lang>`。文案集中在 `src/i18n/locales/*.json`，中英文各 158 行左右，覆盖导航、创作、游玩、结果、错误等场景。

### 7.11 通知与 Cron
- `POST /api/notifications/test`：需认证，向本应用所有订阅者发一条测试推送。
- `GET /api/notifications/cron/daily-digest`：由 `vercel.json` 配置每天 UTC 17:00 触发，用 `CRON_SECRET` Bearer 鉴权。
- 目前标题/正文是模板默认文案（"Daily reminder…"），**尚未与音乐社区业务结合**。

### 7.12 MCP Server `lib/mcp/server.ts` + `app/api/mcp/route.ts`
用 `WebStandardStreamableHTTPServerTransport` 无状态模式（每次 serverless 调用独立），支持 GET/POST/DELETE。但 `buildMcpServer()` 目前**没有注册任何 tool**，是个空壳；`cleanup-demo.ts` 甚至会把它重写成同样的空壳。要暴露 MCP 能力需自行在 `src/lib/mcp/tools/` 下添加并注册。

---

## 8. API 路由清单

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET | `/api/tracks?limit=` | 可选 | 社区信息流，登录时标注 liked |
| POST | `/api/tracks` | 必需 | 发布作品（zod 校验 11 个字段） |
| POST | `/api/tracks/[id]/like` | 必需 | 切换点赞并同步计数 |
| POST | `/api/tracks/[id]/play` | 公开 | 播放数 +1（best-effort） |
| GET | `/api/me/tracks` | 必需 | 我发布的作品 |
| GET | `/api/user/profile` | 必需 | 返回并 upsert 用户资料 |
| POST | `/api/notifications/test` | 必需 | 测试推送 |
| GET | `/api/notifications/cron/daily-digest` | CRON_SECRET | Vercel 定时推送 |
| GET/POST/DELETE | `/api/mcp` | 必需 | MCP 协议端点（空实现） |

---

## 9. 数据库模型与配置

### 9.1 Schema（3 张表）
- **users**：`id`(varchar128, PK，来自 Eazo)、`email`(唯一)、`name`、`avatarUrl`、`createdAt`、`updatedAt`。
- **tracks**：`id`(uuid)、`userId`(FK→users, cascade)、`title`、`artist`、`bpm`、`difficulty`、`tags`(text[])、`prompt`、`sourceType`(generated/imported)、`coverSeed`、`chartSeed`、`templateId`、`likesCount`、`playsCount`、`createdAt`；索引 `created_at`、`user_id`。
- **track_likes**：`id`(uuid)、`userId`、`trackId`(FK×2, cascade)、`createdAt`；`(userId, trackId)` 唯一约束防重复点赞。

### 9.2 环境变量（见 `.env.example`）
`EAZO_PRIVATE_KEY`（解密 session，64 位 hex）、`EAZO_APP_ID`、`EAZO_APP_AI_API_BASE`、`EAZO_AI_PROVIDER_MODE`(eazo/byok)、`EAZO_AI_MODEL_KEY`、`AI_PROVIDER_{BASE_URL,API_KEY,MODEL}`、`NEXT_PUBLIC_APP_{TITLE,DESCRIPTION}`、`NEXT_PUBLIC_EAZO_INSPECTOR`、`DATABASE_URL`、`CRON_SECRET`。

---

## 10. 代码审阅发现（值得留意）

1. **"AI 生成"名不副实**：`handleGenerate` 只用正则/关键词解析 prompt，进度条是假的，音乐是本地 `renderSynthwave` 合成。若产品承诺"AI 作曲"，需接入 7.9 的 AI 层或自研模型。
2. **`cleanup:demo` 引用但未定义**：通知路由和 cleanup 脚本都提到 `bun run cleanup:demo`，但 `package.json` 没有该脚本。
3. **`cleanup-demo.ts` 是破坏性脚本**：它会删除 migrations、MCP tools、todos 等目录，并把首页、语言包、通知路由、MCP server **重写回模板通用版**。一旦误执行，会摧毁"午夜霓虹"的全部业务代码。建议删除该脚本或在文件头加显著警告。
4. **点赞计数非原子**：`toggleTrackLike` 先查后删/插、再用 SQL 表达式增减计数，无事务包裹，并发下可能与 `track_likes` 表不一致；`Math.max(0, …)` 只做了显示兜底。
5. **导入音频不持久化**：导入的 AudioBuffer 只存在浏览器内存 `Map` 中，刷新页面或换设备即丢失，会回退到合成音轨。数据库也未存音频文件——这是设计取舍，不是 bug，但需向用户说明。
6. **播放数无防刷**：`/api/tracks/[id]/play` 公开且无去重，任何请求都会 +1。
7. **键盘监听每次渲染重注册**：`rhythm-game.tsx` 末尾的 `useEffect` 没有依赖数组，每次 render 都会解绑重绑（功能正确但有性能开销）。
8. **通知内容仍是模板默认**：cron 与测试推送的文案与音乐社区无关，需替换。
9. **MCP 空壳**：暴露了端点但没有任何 tool，调用方拿不到实际能力。
10. **README 过时**：见第 2 节，建议用本文件替换或补充 README。

---

## 11. 运行与部署

```bash
bun install                        # 若 sharp 卡住：SHARP_IGNORE_GLOBAL_LIBVIPS=1 bun install
cp .env.example .env               # 填入 EAZO_PRIVATE_KEY / EAZO_APP_ID / DATABASE_URL / CRON_SECRET
bun run db:push                    # 或 bun run db:migrate，需先有 PostgreSQL
bun dev                            # http://localhost:3000
```
- 生产构建 `bun run build`，Vercel 部署已在 `vercel.json` 配好；注意 CSP 头 `frame-ancestors https: http:` 是为嵌入 Eazo Creator iframe 而放宽的。
- 真机/平台内运行依赖 Eazo 宿主注入 session；纯本地浏览器未登录时，发布、点赞、MCP 等会触发 `auth.login()`。

---

## 12. 术语速查

| 术语 | 含义 |
|---|---|
| Chart | 谱面，音符时间序列 |
| Seed | 确定性生成的随机种子（coverSeed 视觉 / chartSeed 谱面+旋律） |
| Template | 谱面呈现方式（模式 + 轨道数 + 音符样式） |
| Hold | 长按音符 |
| App AI | Eazo 平台提供的、按应用创作者额度计费的模型代理 |
| BYOK | Bring Your Own Key，开发者自带模型服务商 |
| Remix | 基于他人作品参数派生新作品 |
| Inspector | Creator Canvas 的可视化元素点选桥接 |
