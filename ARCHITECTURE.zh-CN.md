# eazo-project 架构解读（中文）

> 基于源码逐模块核对整理，更新日期：**2026-12-31**（对应 P1 收尾：AI 音乐生成、游标分页、跨实例熔断、内容审核治理）。
> 适用对象：想接手、二次开发或部署本项目的开发者。
> 事实来源：`src/`、`package.json`、`vercel.json`、`.env.example` 与 `src/lib/db/migrations/`。PRD 见 `docs/`（v1.2）。

---

## 1. 一句话定位

**「午夜霓虹」**是一个最初运行于 **Eazo 平台**（Eazo Mobile WebView / Web，未来规划独立部署与原生 App 化）的**移动端 AI 音乐 + 节奏游戏社区**。

用户有三条创作路径：
1. **AI 生成（V1 默认）**：输入一句 prompt（可指定纯音乐/人声、曲风、BPM、时长等），调用阿里云百炼 **HappyShrimp 2.0**（`happyshrimp-2.0`，仅 `cn-beijing`）异步生成真实歌曲（目标 45–60s，单首模型自然决定时长；音频持久化到对象存储），并自动回填歌词/分时歌词。
2. **本地合成兜底**：不调用外部模型，用浏览器 `OfflineAudioContext` 按 `(bpm, chartSeed)` 确定性合成 synthwave 音轨（AI 失败、超时或配额不足时可一键降级；发布时诚实标 `本地合成`）。
3. **导入本地音频**：在浏览器解码音频、RMS/onset 估算 BPM、试玩后发布（V1 导入音频**不持久化到对象存储**，见 10.5）。

作品发布到社区广场后，支持全站服务端筛选/搜索/游标无限滚动、点赞、内容举报、按 `audioDurationMs` 动态生成的节奏谱面试玩、Remix 再创作，以及只读 MCP 工具对外提供作品查询。

技术形态：Next.js App Router + React 19 单仓应用；前端是深色沉浸式「居中手机框 + 底部三 Tab（社区 / 创作 / 我的）」（游玩页隐藏 Tab 保持全屏），后端用 Drizzle ORM + PostgreSQL 持久化，认证默认托管给 `@eazo/sdk`（本地可用 `EAZO_LOCAL_PREVIEW_MOCK=1` 无库预览）。

---

## 2. 与脚手架 README / 旧版文档的关系

本仓库源自模板 `https://github.com/EazoAI/eazo-creator-nextjs-template`（见 `.eazo/scaffold-state.json`）。当前 `README.md` 已同步 AI 生成能力说明；**更早版本的 README/架构文档中以下结论已全部失效**，以本文件为准：

- 「AI 生成只是本地 `setInterval` 假进度 + 固定 48s `renderSynthwave`，没有调用大模型」→ **已接入真实百炼 HappyShrimp 2.0 异步任务流**，本地合成保留为降级路径（见 6.1、7.7）。
- 「只有 3 张表 / 仅 `0000` 迁移」→ **7 张业务表、`0000`–`0005` 共 6 个迁移文件**（见 9.1）。
- 「MCP 是空壳、没有任何 tool」→ `src/lib/mcp/tools/tracks.ts` 注册了 **3 个只读工具**：`list_tracks`、`get_track`、`list_my_tracks`（见 7.12）。
- 「API 只有 9 条」「通知文案还是模板默认」→ 现有 **4 个页面路由 + 20 个 API 路由**，每日推送已改为「午夜霓虹 · 今日热门」真实榜单文案（`src/lib/notifications/messages.ts`）。
- 「键盘监听每次渲染重注册」→ `rhythm-game.tsx` 键盘监听已带依赖数组（`[]` 与 `[active, boxRef]`），不再每次渲染重绑。

---

## 3. 技术栈与运行环境

| 层次 | 选型 |
|---|---|
| 框架 | Next.js 16.2.4（App Router，React Server Components + Route Handlers）+ React 19.2.4 + TypeScript 5 |
| 包管理/运行时 | 项目脚本以 **Bun** 为默认（`bun.lock`、`vercel.json` `buildCommand: "bun run build"`、`db:migrate` 用 bun）；同时提供 Node 等价命令（`npm run db:migrate:node` 用 `node --import tsx`；`npm run build/lint/db:verify` 不依赖 Bun）。**本机若无 Bun，直接用 `npm run ...` / `npx next ...`** |
| 样式 | Tailwind CSS v4（`@import "tailwindcss"`，无 `tailwind.config.js`）+ 深黑红氛围 CSS 变量 |
| UI 组件 | `@base-ui/react`（shadcn 风格目录 `src/components/ui/`）、`lucide-react`、`sonner` toast、`framer-motion` |
| 数据库 | PostgreSQL + Drizzle ORM（`drizzle-orm` + `postgres`（postgres.js）驱动）+ drizzle-kit SQL 迁移 |
| 平台 SDK | `@eazo/sdk`（认证 `auth` / `useEazo` / `requireAuth`、`device`、`memory.reportAction`、通知 `notifications`、对象存储凭据）；平台 `@eazo/sdk` 公开面之外的能力通过服务端 fetch 调用 Eazo 开放接口（对象存储签名/上传） |
| AI 音乐 | 阿里云百炼 **HappyShrimp 2.0**（DashScope 异步任务 API：`/api/v1/services/aigc/music-generation/music-synthesis` 建任务、`/api/v1/tasks/{id}` 查询），端点 `https://{workspaceId}.cn-beijing.maas.aliyuncs.com` |
| 协议/校验 | `@modelcontextprotocol/sdk`（`WebStandardStreamableHTTPServerTransport`）、`zod` |
| 国际化 | `i18next` + `react-i18next`（`en-US` / `zh-CN`） |
| 部署 | Vercel（`vercel.json`：CSP `frame-ancestors https: http:` 允许嵌入 Eazo Creator iframe，3 条 Cron） |

---

## 4. 核心设计：双轨音频与可信来源标识

项目同时存在「外部 AI 真实音轨」和「种子确定性本地合成音轨」，关键是**来源诚实标注 + 统一谱面/播放抽象**：

### 4.1 两种音轨来源与字段正交关系

- `tracks.sourceType`：创作入口类型，仅 `"generated"`（创作台生成，含 AI 与本地合成）或 `"imported"`（导入本地音频）。
- `tracks.audioSource`：音轨真实来源，三种取值：
  - `"ai"`：HappyShrimp 2.0 生成、音频字节已上传到对象存储（`audioStorageKey` 非空），发布自 `generationJobId` 绑定的成功任务。
  - `"local_synth"`：浏览器 `OfflineAudioContext` 本地 `renderSynthwave()` 合成（或 AI 失败后本地合成兜底），无 `audioStorageKey`，播放端凭 `(bpm, chartSeed, audioDurationMs)` 确定性重现。
  - `"imported"`：用户导入的本地音频。V1 发布时 `audioStorageKey = null`（不持久化导入文件）；其他设备/刷新后凭谱面参数回退本地合成播放。
- 标签诚实标识：`POST /api/tracks` 的 `withTruthfulSourceTag` 强制清理并置顶 `"AI 生成"`（`audioSource="ai"`）或 `"本地合成"`（`audioSource="local_synth"`）标签，防止把本地合成伪装成 AI 或反之。

### 4.2 确定性谱面与视觉（`src/lib/game/`）

```
(bpm, difficulty, chartSeed, mode/lanes/noteStyle, durationMs) ──确定性──▶ 谱面 Chart
(bpm, chartSeed)                                                ──确定性──▶ 本地合成音轨（OfflineAudioContext）
coverSeed                                                       ──确定性──▶ 封面渐变 + 波形柱
```

- 随机数用 `mulberry32`（`lib/game/rng.ts`），同样参数永远得到同样谱面。
- 曲长：`chart.ts` 的 `DEFAULT_SONG_MS = 48_000`（48s），`generateChart(..., durationMsRaw)` 支持 **10s–600s**（内部夹紧 `10_000..600_000`）动态窗口；`chartForTemplate` 优先使用作品/音轨的 `audioDurationMs`（AI 歌曲按时长 45–60s 生成匹配谱面，不再是写死 48s）。
- `coverSeed` 决定封面与波形，`chartSeed` 决定谱面与本地合成旋律。

---

## 5. 目录结构（按当前真实代码）

```
src/
├── app/                                # 4 个页面路由 + 20 个 API 路由（详见第 8 节）
│   ├── page.tsx                        # 广场 <Feed/>
│   ├── create/page.tsx                 # 创作台 <Studio/>
│   ├── me/page.tsx                     # 我的作品 <MyTracks/>
│   ├── play/[id]/page.tsx              # 游玩页（id=preview 走 URL 草稿试玩）
│   ├── layout.tsx                      # 平台必需 Provider 链 + 字体 + 品牌横幅 Script + Inspector + Toaster
│   └── api/                            # tracks / generations / me / user / notifications / internal / mcp
├── components/
│   ├── layout/app-shell.tsx            # 深色手机框外壳 + 底部三 Tab（SCROLL_CACHE 记忆各 Tab 滚动位置）
│   ├── community/                      # feed.tsx（筛选+无限滚动）、feed-toolbar.tsx、feed-filters.tsx、track-card.tsx（含举报弹窗、点赞）
│   ├── create/                         # studio.tsx（创作台主状态机）、pending-generations-banner.tsx（完成提醒横幅）
│   ├── rhythm/                         # rhythm-game.tsx（三模式判定主逻辑）、lyrics-ticker.tsx（分时歌词滚动）等
│   ├── i18n/ / user-profile/ / eazo/   # 语言同步、用户资料同步（UserSyncEffect）、Canvas 点选桥接
│   └── ui/                             # shadcn/ui 原子组件
├── i18n/locales/                       # en-US.json / zh-CN.json（所有用户可见文案必须双语文档化）
└── lib/
    ├── api/                            # 前端类型化 API 封装（request.ts 注入 x-eazo-session / x-app-locale）
    ├── auth/index.ts                   # requireAuth 转发 @eazo/sdk/server
    ├── community/                      # feed-query.ts（参数与游标编解码）、filter-tracks.ts（内存筛选/排序/游标比较）
    ├── db/                             # schema/（7 张表）、queries/、client.ts、migrate.ts、migrations/（0000–0005）
    ├── game/                           # chart.ts、templates.ts、audio-engine.ts、audio-session.ts、bpm.ts、rng.ts、cover.ts、constants.ts
    ├── mcp/                            # server.ts（buildMcpServer(userId)）、tools/tracks.ts（3 个只读工具）
    ├── moderation/                     # moderation.ts（举报/下架纯函数与枚举）、internal-auth.ts（CRON_SECRET 校验）
    ├── music/                          # AI 生成全链路（见 7.7）：happyshrimp / generation-service / generation-runtime /
    │                                   # audio-storage / audio-duration / lyrics / cost-monitor / signed-url-cache /
    │                                   # poll-schedule / provider-circuit-breaker / playback / sweep-scheduler
    └── notifications/                  # messages.ts（热门摘要文案）、user-notifier.ts（notifyUser 端口）
scripts/
├── migrate / verify-db-migrations.mjs  # db:verify：迁移 sha256/表/列/键集冒烟只读校验（回滚事务）
├── cleanup-demo.ts                     # ⚠️ 破坏性脚手架清理脚本，切勿执行（见 10.2）
└── sdk-watch.ts
```

`studio.tsx`（约 1559 行）与 `rhythm-game.tsx`（约 2262 行）是当前最大的两个客户端组件，承载核心状态机与跨帧逻辑；新增独立弹窗/面板时优先拆分为同级 `*-dialog.tsx` / `*-sheet.tsx` 子组件（遵循 AGENTS.md 的文件职责约束）。

---

## 6. 端到端数据流

### 6.1 AI 音乐生成 → 发布（V1 主链路）

1. **预占与防重（服务端）**：`POST /api/generations`（需 `requireAuth`）→ `GenerationService.createJob` → 先检查存储配置与 AI 开关，再进 `reserveGenerationJob`：在 PostgreSQL 事务中用 `pg_advisory_xact_lock(hashtextextended(userId, 0))` 按用户串行化：
   - 先查 `clientRequestId` 幂等重放（命中直接返回已有 job）；
   - 再查当日已用配额（Asia/Shanghai 自然日，排除 `failed`/`canceled`；上限 `GENERATION_DAILY_LIMIT`，默认 3）；
   - 再查 `queued`/`generating` 在途任务数（上限 `GENERATION_MAX_ACTIVE_PER_USER`，默认 2，超限抛 `too_many_active_jobs` / HTTP 429）。
   通过后插入 `generation_jobs`（`status='queued'`、`provider_task_id=NULL`）预占行并立即提交事务释放锁。
2. **建任务（付费外部调用）**：事务外调 HappyShrimp `createTask`（`makeInstrumental` 由用户选择「纯音乐/人声」决定；纯音乐自动追加「纯音乐，全程无人声、无歌词。」约束；prompt ≤500 字，可写具体秒数/乐器/BPM）。拿到 `providerTaskId` 后回写 `generation_jobs` 转为 `generating`。
   - **自定义歌词（`lyricMode='user'`，对齐参考原型，走 HappyShrimp 2.0 官方原生 `input.lyrics`）**：`POST /api/generations` 可选 `customLyrics`（zod ≤500 字）。`createJob` 在 **`store.reserve` 与付费 `createTask` 之前**校验：纯音乐带词抛 `custom_lyrics_instrumental`（400）；原文超 500 字（`CUSTOM_LYRICS_MAX_INPUT_CHARS`）抛 `custom_lyrics_too_long`（400）；按参考 HTML `splitLyricsInput` 规则去项目符号、过滤结构标签行（`[主歌]`/`[副歌]`/`[Verse]` 等）后无有效行抛 `custom_lyrics_empty`（400）；有效行超 8 行截断保留前 8 行（`USER_LYRICS_MAX_LINES=8`）得到 `customLyricsText`（以上失败均**不落预占行、不占配额、不请求上游**）。通过后 `generation_jobs.custom_lyrics` 存规范化后的用户行文本、`lyric_source='user'`（人声未传自定义词则 `'ai'`、纯音乐 `null`）；`providerPrompt` 为风格描述经 `buildInitialDurationPrompt` 追加时长约束（产品侧 prompt ≤ `HAPPYSHRIMP_PROMPT_MAX_CHARS`(500) 字；上游官方 `input.prompt` 上限 5000 字超出自动截断），**风格 prompt 不再拼接歌词原句**；首次与时长不合格免费重试（`handleInvalidAudio`）调 `client.createTask` 时均传 `customLyrics`（`happyshrimp.ts` 将其映射到上游请求体 `input.lyrics`——官方字段上限 5000 字、传入后歌词内容**不做改写**、支持段落标签，与风格 prompt 的 500 字预算相互独立；`parameters.enable_aigc_watermark` 默认 `false`，产品默认不带结尾语音水印播报，设 `GENERATION_AIGC_WATERMARK=1` 可显式开启）。旧版「把歌词拼进 prompt」方案的错误码 `custom_lyrics_prompt_too_long` **已不再由 `createJob` 抛出**（仅保留在 `create.genError` locale 映射中向后兼容）。已在真实生产构建 + 浏览器 E2E 中实测上游收到 `input.lyrics` 含用户原词且 `input.prompt` 不含歌词原句。
   - 确定性失败（如 `invalid_request`、`insufficient_balance`）：置 `failed`、释放当日配额、不计熔断。
   - 自动重试仅限明确限流 `rate_limited`：带指数退避最多 `HAPPYSHRIMP_MAX_ATTEMPTS=2` 次尝试。HTTP 5xx（`provider_unavailable`）与网络不可达 `provider_unreachable`、响应异常 `invalid_response` 一样**不自动重试**，直接落 `uncertain`（`errorCode=PROVIDER_CREATE_UNCERTAIN`、`providerStatus=UNKNOWN`、未抢救到 `task_id` 时 `providerTaskId=null` 不可续查、暂占当日配额）以避免供应商已受理却二次建单重复扣费；未抢救到 `task_id` 的 `provider_unavailable`/`provider_unreachable` 仍照常计入熔断失败（跨实例共享，见 7.7；带 `task_id` 被抢救成功的请求调用 `recordSuccess` 清零熔断计数）。
   - **`task_id` 抢救与 `request_id` 排障凭证（C 方案）**：`HappyShrimpError` 额外携带 `requestId`（优先响应体 `request_id`，兜底响应头 `x-request-id`，≤128 字符）与 `providerTaskId`（优先 `body.output.task_id`，兜底顶层 `body.task_id`，trim 非空且 ≤128 字符；`error.message` 保持纯上游 message 不变）。`submitCreateTask` 在熔断计数与重试判断之前判断：`isUncertainCreateError(error)`（5xx / `provider_unreachable` / `invalid_response`）且带有合法 `providerTaskId` → 直接 `recordSuccess` 并返回 `{ ok: true, taskId, status: "PENDING" }` 接管为正常轮询任务（**只发 1 次建单请求、不落 `uncertain`**）；确定性 4xx（如 `invalid_request`/`insufficient_balance`）即使响应里意外带 `task_id` 也不抢救。未抢救到而落库的失败任务，其 `errorMessage` 以 `[request_id: xxx] ` 开头（前缀后拼上游 message，总长截断 1000），避免 240 字预览截断丢失排障凭证。
   - 不确定结果（`provider_unreachable` 网络无有效响应 / `invalid_response`）：置 **`uncertain`**（不自动重建付费任务）。恢复分两种：**已拿到 `providerTaskId` 且 `errorCode !== PROVIDER_CREATE_UNCERTAIN`**（如查状态阶段断网 `PROVIDER_QUERY_FAILED`）时，前端「继续查询」调 `GET /api/generations/[id]?resume=1` 会将其转回 `generating` 并继续向原 taskId 同步进度；**未拿到 `providerTaskId` 或属于建单结果未确认（`PROVIDER_CREATE_UNCERTAIN`）**时 `resume=1` 不会恢复（即使历史遗留行残留了 `providerTaskId` 也拒绝恢复，防止误续查/重发）。此外时长重生成失败落 `uncertain` 时会同步清空残留的 `providerTaskId: null`。
   - **放弃退回次数（C 方案，`uncertain` 本地配额释放，零 schema 迁移）**：针对无 `providerTaskId` 的 `uncertain`（服务端判定条件为 `status='uncertain' AND providerTaskId IS NULL`，涵盖建单未确认 `PROVIDER_CREATE_UNCERTAIN` 与孤儿预占超时 `PROVIDER_SUBMIT_INTERRUPTED`）提供 `abandonUncertainJob(userId, jobId)` 与 `POST /api/generations/[id]/abandon`（POST 无 body，走 `getGenerationReadService()`，因此百炼欠费/未配 key 时也能退次数；未登录 401、非本人/非法 UUID 格式 id 一律 404 `not_found`）：
     - 落库写法：把该行更新为 `status='canceled'`、`errorCode='USER_ABANDONED_UNCERTAIN'`（常量 `ABANDONED_UNCERTAIN_ERROR_CODE`）、`completedAt=now`、`updatedAt=now`、`resultAcknowledgedAt=now`（设了确认时间所以不会进 `/pending` 提醒横幅；`providerStatus` 保持原值不伪造上游 `CANCELED`）。因配额 SQL 排除 `failed`/`canceled`，释放当日配额且不占在途并发。
     - 并发与互斥：复用 `reserveGenerationJob` 相同的 `pg_advisory_xact_lock(hashtextextended(userId, 0))` 事务锁，使「放弃释放配额」与「新建预占配额」按用户严格串行，杜绝超退/超发。统计当日已退回次数条件为 `status='canceled' AND errorCode='USER_ABANDONED_UNCERTAIN' AND completedAt >= startOfShanghaiDay(now)`（特意用参数显式写入且终态不变的 `completedAt` 而非 `updatedAt`）。
     - 限次与跨天规则：上限取 `GENERATION_DAILY_ABANDON_LIMIT`（默认 2，0 表示完全关闭退回，最大允许配 50），按北京时间零点重置；`job.createdAt` 早于今日起点（昨天遗留、本就不占今日配额的行）直接允许放弃且**不消耗今日退回名额**（响应 `abandonsUsed` 不增）。非 `uncertain` 或已有 `providerTaskId` 的任务拒绝放弃（409 `job_not_abandonable`）；超当日退回上限拒绝（429 `abandon_limit_reached`，`create.genError.abandon_limit_reached` 映射已就绪）。幂等：对已 `canceled` 且 `errorCode` 为该标记值的行重复放弃返回 `alreadyAbandoned: true` 成功，不重复计数、即使名额已满也不报错。
     - 响应与前端口径：放弃成功响应 `{ ok: true, job, quota, abandon: { limit, remaining }, alreadyAbandoned }`；`GET /api/generations/quota` 顶层新增 `abandon: { limit }`（`quota` 子对象不变），前端 `studio.tsx` 的 `refreshQuota` 已把 `abandon.limit` 读入 `abandonLimit` state 供错误文案插值。客户端 helper `abandonGeneration(id)` 已就绪；**当前 100% 还原 UI 未另加 `data-el="generation-abandon"` 自定义放弃按钮或 `uncertain` 专属卡片**（避免偏离参考原型视觉与结构），任务进入 `uncertain` 时由 `handleJobUpdate` 弹出 `create.genError.PROVIDER_CREATE_UNCERTAIN`（已插值每日退回上限 `abandonLimit`）toast 告知退回规则，用户可使用重发或「本地合成」入口。注意**放弃只是本地配额账务释放，上游若已实际建单仍可能继续运行并计费**，文案已对用户明示。
   - **活动任务取消（对齐参考原型「取消生成 / 改用本地合成，本次不扣次数」，零 schema 迁移）**：`GenerationService.cancelJob(userId, { jobId?, clientRequestId? })`（`cancel` 存根接口 + `cancel-http.ts` 共享 HTTP 映射）支持三种入口：`POST /api/generations/[id]/cancel`（body 无要求）、`POST /api/generations/cancel`（JSON `{ jobId?, clientRequestId? }`，二者至少传一；`jobId` 必须 UUID 否则 400 `invalid_input`）：
     - 目标状态：仅活动态 `queued`/`generating` 可取消。成功后落 `status='canceled'`、`errorCode='USER_CANCELED'`（常量 `USER_CANCELED_ERROR_CODE`）、`completedAt=now`、`resultAcknowledgedAt=now`（不进 `/pending` 提醒、不触发完成推送）。配额 SQL 排除 `canceled`，故**同时释放当日配额与 `maxActivePerUser` 在途并发槽**。
     - `clientRequestId` 取消与预取消墓碑（防「建单响应未返回就点取消/本地合成」窗口漏单）：在 `pg_advisory_xact_lock(hashtextextended(userId, 0))` 事务内按 `(userId, clientRequestId)` 查行——查到活动行则取消；**未查到**（`create` 请求尚在途或预占事务未提交）且未传 `jobId` 时插入**预取消墓碑行**（`status='canceled'`、`errorCode='USER_CANCELED_PRE_SUBMIT'`、`prompt=''`、`attemptCount=0`、`completedAt=resultAcknowledgedAt=now`），不占当日配额、**不消耗取消退回名额**；随后到达的 `reserveGenerationJob` 在同一咨询锁下查到该行返回 `reused`，`createJob` 对 `reused` 直接返回而**完全不调付费 `createTask`**。若同时传 `jobId` 与 `clientRequestId` 必须指向同一行（不一致或跨用户一律 404 `not_found`）。传了 `jobId` 但查不到时不建墓碑，直接 404。
     - 取消退回防刷上限：今日创建（`job.createdAt >= startOfShanghaiDay(now)`）的活动任务取消退回受 `GENERATION_DAILY_CANCEL_LIMIT`（默认 **3**，0 关闭，上限 50，北京零点重置）约束，当日已退回次数按 `status='canceled' AND errorCode='USER_CANCELED' AND completedAt >= startOfShanghaiDay(now)` 统计。超上限返回 **429 `cancel_limit_reached` 且不改任务状态**（任务继续原样运行）；昨天遗留活动任务取消不占今日退回名额（本就不占今日配额）。幂等：对已 `canceled` 行重复取消返回 `alreadyCanceled: true`（200 成功、不计数、满额也不报 429；若 `errorCode` 非本标记如 `USER_ABANDONED_UNCERTAIN` 也按已取消幂等返回）。终态（`succeeded`/`failed`）及 `uncertain` 拒绝取消返回 409 `job_not_cancelable`（`uncertain` 无 `taskId` 仍走 `/abandon`）。数学上界：每用户每日上游 `createTask` 付费建单次数 ≤ `dailyLimit + dailyCancelLimit + dailyAbandonLimit`（默认 3+3+2=8）。
     - 防「取消后被在途回写复活」：`GenerationStore.updateIfStatus(id, expectedStatuses, patch)` 原子条件更新，服务内私有 `updateJob` 全部只写 `status IN ('queued','generating')` 的行；若写入期间已被取消/进入终态则返回 `undefined`，`updateJob` 重读最新行返回且**不发完成通知**。`createJob` 的 `createTask` 在途被取消（包括 `reused` 命中墓碑之外的普通在途取消）时仅做审计补记 `providerTaskId/providerStatus`（`updateIfStatus(id, ['canceled'], ...)`）并 fire-and-forget 调上游取消，不复活本地状态；`handleInvalidAudio` 在发起**付费重生成替换单之前**重新 `findById` 确认仍为活动态，否则立即返回当前行不再建替换任务。
     - 上游取消语义（已核对阿里云百炼官方文档）：`HappyShrimpClient.cancelTask(taskId)` 调 `POST {baseUrl}/api/v1/tasks/{task_id}/cancel`（10s 超时，非 2xx 抛 `HappyShrimpError`）。百炼**仅支持取消上游 `PENDING` 排队态任务**，`RUNNING` 返回 400 `UnsupportedOperation`。因此取消后 best-effort 异步调 `client.cancelTask` 并吞错（绝不阻塞或导致本地取消失败）；本地立即停轮询、不交付音频、不占配额，但上游 `RUNNING` 任务若已实际受理仍可能跑完并产生供应商费用（此成本事实必须对运营/用户口径诚实）。本地取消不依赖上游配置：上游未配置（`provider_not_configured`/`provider_disabled`）时 `cancel-http.ts` 回退 `getGenerationReadService()`（`client=null`）仍可正常取消。
     - 响应与配额接口：取消成功返回 `{ ok: true, job, alreadyCanceled, preCanceled, cancel: { limit, remaining }, quota: { limit, used, remaining } }`；`GET /api/generations/quota` 顶层同步新增 `cancel: { limit }`。客户端 `src/lib/api/generations.ts` 提供 `cancelGeneration(id)` 与 `cancelGenerationByClientRequest(clientRequestId, jobId?)`（抛 `GenerationApiError`，`.code` 可直接映射 `create.genError.cancel_limit_reached` 等文案）。
   - 熔断打开中：建任务前短路直接落 `failed`（`errorCode='provider_circuit_open'`、`attemptCount=0`、`costEstimate=0`、不占当日配额、不请求百炼）。
3. **轮询与后台收尾**：客户端按 2s → 4s → 8s → 10s 退避轮询 `GET /api/generations/[id]`（页面隐藏时暂停轮询，恢复可见立即查一次）。与此同时：
   - 生成相关路由响应后通过 Next `after()` 触发节流 `sweepActiveJobs()`（每实例间隔 ≥`GENERATION_SWEEP_MIN_INTERVAL_MS` 默认 60s）；
   - Vercel Cron `/api/internal/generation-sweep` 每 2 分钟兜底推进（防用户关页面导致任务烂尾）。
   - 120s（`GENERATION_SOFT_TIMEOUT_MS`）软超时提示用户可继续等或重试；10 分钟（`GENERATION_ABSOLUTE_TIMEOUT_MS`）绝对超时判失败。
4. **收尾落库（下载 → 时长校验 → 存对象存储）**：`SUCCEEDED` 后下载音频字节 → 校验格式/可解码性与实际时长：
   - **时长判定口径（2027-01-01 真实百炼重调后修正）**：当 `enable_aigc_watermark=true` 时，下载的 MP3 会在正歌后附带约 2.3s 可听水印尾音「当前内容由AI生成」（实测正歌 53.03s → 文件 55.301s；`usage.output_audio_duration` 本身不含该语音尾音）。**产品自 2027-01-02 起默认关闭该语音尾音**（`GENERATION_AIGC_WATERMARK` 默认 false，`createJob` 显式落库 `aigcWatermarkEnabled` 并由初次建单与时长重生成统一传给 `submitCreateTask` → `client.createTask`），但 45–60s 区间判定仍保持**优先使用上游正歌时长 `usage.output_audio_duration`（`providerDurationMs`）**、仅当上游未返回有效值时回退文件解析 `parsed.durationMs`，对无水印编码 padding 或历史带尾音歌曲均稳健。落库 `actualDurationMs` 与歌词兜底排时仍用**文件实际播放时长** `playbackDurationMs`（`parsed.durationMs` 优先、缺失时用 `providerDurationMs`），与播放器进度一致。
   - **时长/格式不合格**（按上述正歌口径不在 45–60s、`AUDIO_FORMAT_UNSUPPORTED`、`AUDIO_INVALID`）：**自动用同 job 重生成 1 次**（`duration_retry_count=1`、`attempt_count+1`、`cost_estimate += 0.2`，不额外扣用户日配额；上游若产出成功歌曲仍按百炼成功首数计费，诊断失败记录的 `actualDurationMs` 为判超范围的时长）；第二次仍不合格 → `failed`（释放配额）。发起付费替换单前先 `findById` 复查仍为 `queued/generating`（若下载音频期间已被用户取消则放弃重生成，不再多花一次建单费）；替换 `createTask` 在途被取消同样走「不覆盖 `canceled`、仅审计补记 taskId + best-effort 上游取消」。所有任务状态推进统一经 `updateJob` → `store.updateIfStatus(id, ['queued','generating'], ...)` 原子条件更新，杜绝并发取消后状态复活。
   - **下载/上传瞬时失败**：不重新向百炼建单（不重复付费），保持 `generating` 下轮继续收尾；累计连续失败达到 `GENERATION_FINALIZE_MAX_ATTEMPTS`（默认 5）→ 置 `failed`，`errorCode` 为 `AUDIO_DOWNLOAD_FAILED_EXHAUSTED` 或 `AUDIO_STORAGE_FAILED_EXHAUSTED`、写 `completedAt`、**释放当日配额**并触发一次完成通知。
   - 成功：`audioStorageKey`（仅存相对 key，如 `generation/<jobId>/audio.mp3`，**绝不把签名/CDN URL 写库**）+ `actualDurationMs` + 清洗后的 `lyrics` / `timedLyrics` 落库，`status='succeeded'`。清洗规则（2027-01-01 真实百炼重调后补齐）：上游 `lyrics` 与 `timed_lyrics` 常含独占整行的段落标签（`[Verse]`/`[Pre-Chorus]`/`[Chorus]`/`[副歌]` 等），`sanitizeLyrics`/`sanitizeTimedLyrics`（`src/lib/music/lyrics.ts`）用 `isSectionMarkerLine` 剔除这些纯标签行、保留句内提及（如 `把 [Chorus] 写进这首歌`）。当 `lyricSource='user'` 时 `resolveCustomLyricResult` 先同样过滤 `providerTimedLyrics` 中的纯标签项并强制保留用户规范化原句：剔除标签后的上游有效时间轴条数与用户行数相等则逐行借用其 `startMs/endMs`（实测 6 行自定义词偏差 0.00s）；不等但非标签时间轴非空则在上游真实首末唱词区间 `[spanStart, spanEnd]` 内用 `buildUserTimedLyrics` 分摊并标 `estimated: true`；上游无有效时间轴则按 `input.durationMs` 确定性排时。
5. **完成通知与试听**：终态触发 `notifyUser` 端口（当前 V1 输出结构化日志 `[user-notify]`，便于接推送）。`GET /api/generations/pending` 与 `POST /api/generations/ack`（写 `result_acknowledged_at`）接口保留可用，但**当前 100% 还原 UI 已移除旧的 `PendingGenerationsBanner` 自定义横幅**。创作页在任务进行中展示状态卡（`generation-status-card.tsx`：含「改用本地合成」`#gen-fallback` 与「取消生成」`#gen-cancel`），完成后展示结果卡（`generation-result-card.tsx`：`#result-play-btn` 去试玩、`#result-publish-btn` 发布到广场）；生成失败/超时/不确定由 `showDemoToast(resolveGenerationErrorText(...))` 弹出本地化错误文案，用户可重新点 `#generate-btn` 重试或切「本地合成」（`[data-cmode="local"]`）。试听与音频链换取走 `GET /api/generations/[id]/audio-url`（校验 `userId` 归属后 `storage.getSignedUrl` 取链，`SignedUrlCache` 进程内缓存 5 分钟）。AI 音轨发布前必须试听确认：未试听点发布前端弹 `create.previewRequiredToast`，绕过前端直接调接口时服务端强制 `previewConfirmed` 校验返回 400 `preview_required`。
6. **发布**：`POST /api/tracks` 携带 `generationJobId` → 服务端校验任务归属本人（非本人 404 `generation_not_found`）、`status==='succeeded'` 且有音频 key（否则 409 `generation_not_ready`）、未发布过（`generationJobId` 唯一约束 + 先查防重，重复发布 409 `generation_already_published`）→ 复制音频 key、时长、`aiProvider`/`aiModel` 到 `tracks` 并打上 `"AI 生成"` 标签。歌词经 `resolvePublishLyrics` 处理：省略 `lyrics` 覆盖时沿用任务原歌词并推导 `lyricSource`（`job.lyricSource` 或 `'ai'`）；传入 `lyrics`（≤2000 字字符串）则按同一规则解析为非空行（写入 `tracks.lyrics` 与同步替换 `text` 后的 `timedLyrics`——句数不变保留原时间槽 `startMs/endMs`，句数变化重排确定性时间，避免前端 `trackToDemoTrack` 优先读 `timedLyrics` 导致显示旧词），人声作品解析为空返回 **400 `lyrics_required` 且不落 track 行**；`lyricSource='user'` 的作品编辑后仍保持 `'user'`，`lyricEdited` 记录是否修改（显式传入或比较规范化文本自动判定）。路由 `route.ts` 只导出 HTTP 方法（`createTrackSchema` 统一定义并由 `src/lib/tracks/publish-input.ts` 导出，不在路由文件 re-export，否则 `next build` 的 `.next/types` 路由类型检查会报错）。

**前端错误文案映射与点赞状态一致性约定（100% 还原接线，不改参考 DOM/CSS/视觉文案）**：
- **生成错误本地化**：`src/lib/create/gen-error-text.ts` 的 `resolveGenerationErrorText(t, { code?, status? }, { abandonLimit?, cancelLimit? })` 把后端业务码 / HTTP 状态映射到 `create.genError`（中英 44 键一一对应，locale parity 测试锁定），接入 `studio.tsx` 的 `startAiGeneration` catch、`handleJobUpdate` 的 `failed`/`uncertain` 分支与 `onPollFailed(error)` 三处：**HTTP 429 不再一律弹「今日次数已用完」**（`too_many_active_jobs` 显示并发在途上限专属文案，`daily_limit_reached` 才显示日配额文案），未命中白名单时才按 status 429/401/503 或 `create.genFailedToast` 回退，**绝不直弹后端英文 `message`**。`PROVIDER_CREATE_UNCERTAIN` 插值 `abandonLimit`（默认 2，从 `/quota` 的 `abandon.limit` 水合），`cancel_limit_reached` 插值 `cancelLimit`（默认 3）。别名兼容：`quota_exceeded`→`daily_limit_reached`、`provider_error`/`invalid_request`→`provider_failed`、`invalid_response`/`invalid_task_id`→`provider_unavailable`。
- **点赞基数与跨组件同步**：`DemoTrack.likes` 统一存「不含当前用户赞的基数」（`baseLikesFromTotal(likesCount, liked)`），卡片、详情与「我的」卡片沿用参考 HTML `likes + (liked ? 1 : 0)` 公式渲染，刷新后 `liked` 从服务端水合不会二次 `+1`；广场（`feed.tsx`）、详情播放器（`player-context.tsx` 含 `session.track`/`session.queue`）与「我的」（`my-tracks.tsx`）通过 `mn:track-like` 事件（detail 可携带权威 `likesCount`）与幂等函数 `applyLikeToDemoTrack` 同步。未登录点赞/评论弹提示 toast 并调 `auth.login()` 唤起 SDK 登录 UI（不本地伪造红心、不入库假评论）；已登录点赞乐观更新 + 失败回滚 + `pending` ref 防连点；评论拉取合并本地刚发而分页响应尚未收录的评论防「发完即消失」，`comment_rate_limited` 有专属 toast（`player.commentRateLimitToast`）；「我的」三格统计取 `/api/me/tracks` 的 `stats`（SQL 全量聚合，不受列表 100 条截断影响）；`listMyTracks(userId)` 返回 `TrackWithLike[]`（补 `liked` 标注，已在真实 PG 实测）。

### 6.2 本地合成与导入路径

- **本地合成**：前端本地用 `hashSeed(prompt)` + 正则/关键词推断 BPM/难度 → `renderSynthwave` 合成（无需登录、不花钱）；发布 `sourceType='generated'` 且不带 `generationJobId`，落 `audioSource='local_synth'`，标签强制 `"本地合成"`。
- **导入音频**：`decodeAudioData` 解码 + `detectBpm()` 估算 BPM → `audioSession` 内存 Map 暂存 AudioBuffer → 试玩（跳转 `/play/preview?...`）→ 发布落 `sourceType='imported', audioSource='imported', audioStorageKey=null`（其他端播放回退本地合成）。
- **Remix**：`/create?remix=<id>` 拉取原作品参数，`chartSeed+7`、`coverSeed+13` 偏移预填创作台。

### 6.3 社区浏览 → 游玩 → 互动

1. **广场查询**：`GET /api/tracks` 公开可读（有有效 session 时 `viewerId = auth.user.id`，经 `getViewerTrackFlags` 用 3 条 `IN` 批量查询零 N+1 标注 `liked` / `followingAuthor` / `reported`；匿名与 mock 模式三者均为 `false`），服务端 SQL 完成 `visible` 过滤、模式/难度/BPM 区间（对齐原型：`low ≤105 / mid 106–125 / high ≥126`；难度 `1–4 / 5–8 / 9–12`）/`ILIKE` 关键词筛选、`latest`/`hot` 排序与 **keyset 游标分页**（详见 `docs/community-feed-query.md`）。**单曲精确查询**：`GET /api/tracks/[id]` 公开可读 `visible` 作品并同样标注 `liked` / `followingAuthor` / `reported`（可选登录），本人可额外读取自己的 `hidden` 作品（供「我的」对已下架作品点 Remix），他人/匿名对 `hidden` 及非 UUID id 一律 404 不泄露存在性（`getTrackById` 内部也已加 UUID 守卫避免 PG `22P02` 500）。响应统一经 `stripTrackSecrets` 剔除 `audioStorageKey` / `hiddenReason` 等内部字段（播放页在服务端按需换取签名 URL）。
2. **前端无限滚动**：`Feed` 页大小 `FEED_PAGE_LIMIT = 20`；挂载或筛选变化（关键词 250ms 防抖）请求第一页；滚动距底 ≤2 屏自动预取下一页，同时底部保留悬浮 `feed-load-more` 按钮（`data-load-more-state` 区分 `ready`/`error`），失败保留已加载列表并提供重试；按 `id` 去重追加，`requestSeqRef` + `appliedFilters` 防止快速切筛选时旧响应覆盖新结果。
3. **游玩**：`/play/[id]` 服务端读 `tracks`（`status='visible'`，否则 404），经 `resolveTrackPlayback()` 解析：
   - `audioSource='ai'`：服务端即时 `getSignedUrl(audioStorageKey)`；若缺 key、存储未配置或签名抛错，返回 `audioUrl=null, audioFallback=true` 并保留 `"ai"` 来源标识（UI 显示 `play.localFallback` 提示并用本地合成演奏，不进加载失败页）。
   - `local_synth` / `imported`：`audioUrl=null`，客户端本地合成（导入音频仅在当前会话 `audioSession` 有缓存时优先播原音频）。
   - `RhythmGame` 用 `chartForTemplate` 按 `(bpm, chartSeed, templateId, audioDurationMs)` 构建谱面；演出中有 `lyrics-ticker` 按 `startMs <= t < endMs` 显示分时歌词。
4. **互动与治理**：
   - 点赞 `POST /api/tracks/[id]/like`（需登录）在**同一事务**内完成 `track_likes` 增删与 `likesCount` 同步：先取 `(trackId:userId)` 咨询锁，再 `SELECT ... FOR UPDATE` 锁定 `visible` 作品行，减赞用 SQL `GREATEST(0, likes_count - 1)` 兜底非负，非 UUID id 返回 404；并发双击不会撞唯一约束 500 或造成计数漂移；
   - 播放计数 `POST /api/tracks/[id]/play`（公开，best-effort）；
   - 举报 `POST /api/tracks/[id]/report`（需登录）：8 种原因 `sexual / violence / hate / illegal / copyright / privacy / spam / other`，可选详情 ≤500 字；`(reporter_id, track_id)` 有数据库唯一约束 `track_reports_reporter_track_unique` 保证**每个用户对每个作品终身只产生一条举报记录**：首次返回 `201 { duplicate: false }`（初始 `status='open'`），重复提交幂等返回 `200 { duplicate: true, report }` 不新增行；举报状态同时通过 `row.reported` 跨刷新回传给前端；
   - **评论持久化（对齐参考 HTML 评论弹窗）**：`GET /api/tracks/[id]/comments`（公开可选登录，支持 `limit` 默认 50/上限 100、`offset` 分页，非法参数 400 `invalid_input`）按 `createdAt DESC, id DESC` 返回最新在前（对齐 HTML `unshift`），条目 `{ id, trackId, userId, user, avatarUrl, text, likes, mine, createdAt, time }`；`user` 实时 `LEFT JOIN users` 取 `users.name`，为空回退本地化 `"乐迷"`/`"Listener"`（不硬编码演示昵称），`time` 由 SQL `now()` 与 `created_at` 计算相对标签（`刚刚`/`N 分钟前`/`N 小时前`/`N 天前`，`en-US` 对应英文），`mine` 由可选 `viewerId` 判定。`POST /api/tracks/[id]/comments`（需登录，body 接受 `{ content }` 或 `{ text }`）成功返回 **201 `{ ok, comment }`**：`normalizeCommentContent` 去 NUL、折叠换行、trim、限 1–200 字（空/非法 400 `invalid_comment`、超 200 字 400 `comment_too_long`）；事务内 `pg_advisory_xact_lock` 按用户加锁 + `SELECT ... FOR UPDATE` 锁作品行，`ensureLocalUser`（`onConflictDoNothing`，**绝不覆盖已有昵称/头像**）补齐 `users` FK 后用 **DB `defaultNow()` 单一时钟**写入 `created_at`，限流窗口按 SQL `now()` 比较统计该用户**跨曲目**最近 60s 评论数 ≥20 时抛 429 `comment_rate_limited` 并整体回滚（第 21 条绝不落库）；`hidden`、不存在、非 UUID 曲目读/写一律 404 `track_not_found` 不泄露存在性；
   - **关注作者持久化（对齐参考 HTML 关注按钮）**：以作者的 **`users.id`** 建模而非昵称字符串（改名不丢关注，同名不同人不错误合并）；`POST /api/tracks/[id]/follow`（需登录）传 `{ follow: boolean }` 显式设置、省略 `follow` 或空 body 则在事务内以 `(viewerId, trackId)` 命名空间咨询锁串行化**原子 toggle**（配合 `(follower_id, following_id)` 唯一索引防重复），成功返回 `{ ok, followed, authorId, trackArtist, changed }`；关注本人作品作者返回 **400 `cannot_follow_self`**（对应前端禁用按钮「我的作品」）；`hidden`/非 UUID 404 `track_not_found`；`GET /api/me/follows`（需登录）返回 `{ ok, authorIds }` 供登录后批量水合关注态；
   - **「我的」全量统计**：`GET /api/me/tracks` 在原 `{ ok, tracks }` 上**纯增量**新增 `stats: { tracks, likes, plays }`（SQL `count`/`sum` 聚合全部本人作品含 `hidden`，不受列表 `limit 100` 截断；对应参考 HTML 的 `me-stats` 三格数字）；`incrementTrackPlays` 同步补非 UUID 守卫直接返回 `false`；
   - 后台治理 `/api/internal/moderation/*`（`Authorization: Bearer $CRON_SECRET`）：查看举报收件箱 `reports`、操作日志 `logs`，对作品执行 `hide`（下架）/ `restore`（恢复）。下架将 `tracks.status` 改为 `hidden` 并把该作品 `open` 举报标记为 `actioned`、写 `moderation_logs`（`track_hidden` / `track_restored` / `report_dismissed`）。`hidden` 作品立即从公开广场、`getTrackById` 默认查询、MCP 和点赞中消失。

---

## 7. 核心模块逐个解读

### 7.1 创作工作台 `components/create/studio.tsx`
三入口并列（**AI 生成默认**、本地合成、导入音频），纯音乐/人声切换、prompt 模板与 BPM/乐器提示、模板三段选择（模式 → 轨道数 → 音符样式）、草稿本地持久化、真实轮询与软/硬超时提示、错误码到 `create.genError.*` 双语映射、完成提醒横幅挂载（`pending-generations-banner.tsx`）。
报错态细节：错误面板 `data-el="generation-error"` 展示时隐藏底部「先生成歌曲」提示并让其 `pointer-events-none`，同时在 `jobError` 出现后自动 `scrollIntoView({ block: "center" })` 把错误与「重试 / 改用本地合成」按钮滚到悬浮操作栏上方（2026-12-31 修复了黄色提示叠压按钮的问题）。本地合成与 AI 失败降级都写入 `localSynthAudio` 供预览与发布。

### 7.2 谱面与模板 `lib/game/chart.ts`、`templates.ts`
- 三种模式：`lane`（4/6/8 轨，键位 D F J K 等）、`trackless`（8 向辐射）、`ring`（12 扇区圆环）；音符样式 `dot` / `hold` / `mixed`，由 `buildTemplates()` 生成组合并兼容旧模板 ID 别名（`lane6-mix` 等），`templateIdsForMode` 与 `FALLBACK_TEMPLATE_MODE`（= `lane`）保证 SQL 过滤与客户端 `templateById` 解析一致。
- `generateChart` 支持 `durationMs` 参数（默认 48s，范围 10s–600s），难度 1–12 影响音符密度/八分音符/双押/长按概率。

### 7.3 音频引擎 `lib/game/audio-engine.ts` 与 `audio-session.ts`
`renderSynthwave` 用 `OfflineAudioContext` 渲染 A 小调 i–VI–III–VII（Am–F–C–G）六声部 synthwave（kick/snare/hat/bass/pad/lead），时长跟随 `durationMs`。`RhythmAudio` 封装播放时钟 `songTime()` 供判定与歌词同步。`audio-session.ts` 是内存 Map，保存当前会话解码/合成的 `AudioBuffer` 供本地试玩快速取用。

### 7.4 节奏游戏与判定 `components/rhythm/rhythm-game.tsx`
状态机 `loading → ready → starting → playing → finished`（支持 `restart`、暂停/后台自动暂停不自动恢复）；判定窗 200ms（perfect ≤55ms / great ≤120ms / good 其余），评级 S/A/B/C/D；三种模式各有独立命中几何，判定状态存 `useRef` 避免逐帧 React 重渲染，`requestAnimationFrame` 驱动；键盘监听依赖数组稳定（`[]` / `[active, boxRef]`）；切后台（`visibilitychange` / `pagehide`）自动暂停；`lyrics-ticker` 独立读 `engine.songTime()` 只在行变化时渲染。

### 7.5 数据层 `lib/db/`
- `client.ts`：读取 `process.env.DATABASE_URL`（未设置时回退默认本地连接串；`EAZO_LOCAL_PREVIEW_MOCK=1` 时查询层走内存 mock，不连库）。
- `schema/`：9 张表定义（见 9.1）；迁移 `0000`–`0006`（含 `meta/*.json` 快照与 `_journal.json`），切勿手改已执行的迁移 SQL（`db:verify` 会按文件 sha256 与 `drizzle.__drizzle_migrations.hash` 比对）。
- 查询 `queries/tracks.ts`：`queryTracks`（筛选 + 游标分页 + `getViewerTrackFlags` 批量标注 `liked`/`followingAuthor`/`reported`）、`createTrack`、`findTrackByGenerationJobId`（`generation_jobs` 与 `tracks` 一对一防重）、`listMyTracks`、`getMyTrackStats`（不受 100 条截断的全量统计）、`listTopLikedTracks`、`toggleTrackLike`、`incrementTrackPlays`（含 UUID 守卫）；`stripTrackSecrets` 剥离私有字段。
- 查询 `queries/track-comments.ts` 与 `queries/follows.ts`：评论读写、DB 时钟限流回滚与关注原子切换/关注列表；`queries/users.ts` 新增 `ensureLocalUser`（`onConflictDoNothing` 补齐 FK 不抹已有资料）。客户端纯函数与常量集中在 `src/lib/tracks/social.ts`（无 DB 依赖，类型可被 `src/lib/api/` 安全引用）与 `src/lib/music/user-lyrics.ts`。

### 7.6 认证与平台集成 `lib/auth`、`lib/api/request.ts`
- `requireAuth`（`src/lib/auth/index.ts` 转发 `@eazo/sdk/server`）解密请求头 `x-eazo-session`；私有数据查询一律按 `auth.user.id` 过滤，**绝不信任请求体/参数传入的 userId**。
- `request()` 统一注入 `x-eazo-session` 与 `x-app-locale`（服务端经 `getRequestLocale` 解析），组件只调用 `src/lib/api/` 下的类型化 helper。
- 平台必需约束（AGENTS.md）：`layout.tsx` 的 `I18nProvider → EazoProvider → UserSyncEffect → LocaleSyncEffect` 链、`html/body` 的 `h-full`、CDN `eazo-brand-banner.js` `Script`（`strategy="afterInteractive"`）、`PreviewInspector` 与 `data-eazo-preview-inspector-runtime`、`GET /api/user/profile` upsert 本地 `users`、本地 `users` 表均完整保留。
- `memory.reportAction`：发布/游玩等业务变更后在客户端上报，链 `.catch(() => {})` 吞错不阻塞主流程。
- `lib/eazo-ai-billing.ts` 是脚手架预留的 LLM chat 计费客户端（App AI 代理或 BYOK），当前音乐生成**不经过它**（音乐走百炼 HappyShrimp 专用异步协议）。
- 国际化：所有 UI 文案在 `src/i18n/locales/en-US.json` 与 `zh-CN.json` 同步维护（`feed.*`、`create.genError.*`、`play.localFallback`、`report.*` 等）；日期/数字格式化显式传 BCP-47 locale。

### 7.7 AI 生成核心 `lib/music/`（重点子系统）

| 模块 | 职责 |
|---|---|
| `happyshrimp.ts` | 百炼 HappyShrimp 2.0 客户端与配置：`getHappyShrimpConfig`（开发闸门：`NODE_ENV=development` 或 `EAZO_LOCAL_PREVIEW_MOCK=1` 时默认拒绝付费调用返回 `disabled`，需显式 `HAPPYSHRIMP_ALLOW_DEV_CALLS=1`）、`createTask`/`getTask`（60s 请求超时）、错误归一化（`invalid_request`、`invalid_api_key`、`provider_forbidden`、`insufficient_balance`、`rate_limited`、`provider_unavailable`、`provider_unreachable`、`invalid_response` 等）与 `retryable`/`uncertain` 分类、`costEstimate` 常量 0.2 元/首 |
| `generation-service.ts` | `GenerationService` 业务核心：`createJob`（预占→熔断检查→建任务→状态回写/失败分类）、`refreshJob`（轮询 + 时长/格式校验 + 一次自动重生成 + 下载/上传重试上限 + 通知）、`getAudioUrl`、`acknowledgeResults`、`listPendingResults`、`sweepActiveJobs`。依赖通过 `GenerationServiceDeps`（`store`、`provider`、`storage`、`fetchAudio`、`breaker`、`alertNotifier`、`now` 等）注入，便于测试替身验证 |
| `generation-runtime.ts` | 生产装配：用 Drizzle store、真实百炼 client、`getAudioStorage()`、`PostgresCircuitBreaker`（共享单例缓存 key `${threshold}:${cooldown}`）、`CostMonitor` 组装单例服务；`runThrottledGenerationSweep` 供 `after()` 节流触发 |
| `provider-circuit-breaker.ts` | 熔断状态机与存储抽象：`CircuitBreaker` 接口（`isBlocked` / `tryAcquire` / `recordFailure` / `recordSuccess` 返回 `Awaitable`），同步内存实现 `ProviderCircuitBreaker`（含 `snapshot`）+ 异步 `PostgresCircuitBreaker`（委托 `CircuitBreakerStore`，半开探测带 `probeExpiresAt` 租约，默认 `max(cooldownMs, 90_000)`；store 报错时 `console.warn` 并**降级到本进程内存熔断**继续工作，不打断业务）。默认阈值 5 次连续供应商级失败（`provider_unavailable`/`provider_unreachable`/`rate_limited`）、冷却 300s；半开只放行 1 个探测（跨实例由 DB 咨询锁保证，见 9.1）；`invalid_request`/`insufficient_balance`/`invalid_api_key` 等「供应商已明确应答」的错误不计入熔断 |
| `audio-storage.ts` | `AudioStorage` 接口与 `getAudioStorage()` 驱动选择：`AUDIO_STORAGE_DRIVER=auto` 时 S3 私有桶 5 项配置齐全优先走 S3（SigV4 预签名 PUT/GET）；否则非预览且具备 `EAZO_APP_ID` + `EAZO_PRIVATE_KEY` 时走 Eazo 内置对象存储（`POST {apiBase}/api/open/storage-credentials` 取 `uploadUrl` 上传，`getSignedUrl` 返回平台持久 CDN `publicUrl`）；`none` 关闭（创建任务返回 `storage_not_configured`）。对象 key 固定 `generation/<jobId>/audio.<ext>` |
| `audio-duration.ts` | 无第三方解码依赖解析 MP3/WAV 容器与音频帧头计算实际时长、检测文件格式与大小上限（`GENERATION_AUDIO_MAX_BYTES`，默认 20MB） |
| `lyrics.ts` | 清洗模型返回的 `lyrics` / `timedLyrics`（非法结构降级 `null` 不使任务失败），`findActiveLyricIndex` 计算当前行 |
| `cost-monitor.ts` | **只告警不拦截**：日估算成本阈值（`GENERATION_DAILY_BUDGET_CNY` 默认 50 × `GENERATION_COST_ALERT_RATIO` 默认 0.8）按上海自然日去重、日终成本摘要、余额不足（`critical` 去重）、连续下载/查询失败尖峰告警；输出 stdout `[cost-alert]` 并可 POST `COST_ALERT_WEBHOOK_URL`（5s 超时静默失败）。**产品明确决策：不做全站硬预算拦截** |
| `signed-url-cache.ts` | 进程内签名 URL 缓存（默认 TTL 5 分钟，带提前 60s 安全余量与并发请求合并） |
| `poll-schedule.ts` / `sweep-scheduler.ts` | 客户端轮询退避计算（2/4/8/10s）与后台 sweeper 节流器 |
| `playback.ts` | `/play/[id]` 播放解析（AI 签名 URL 或降级本地合成 `audioFallback`） |
| `user-notifier.ts`（`lib/notifications/`） | `notifyUser` 通知端口（V1 结构化日志 `[user-notify]`，异常吞掉不影响任务状态） |

### 7.8 通知与定时任务 `vercel.json`
`vercel.json` 声明 3 个 Cron（全部要求 `Authorization: Bearer ${CRON_SECRET}`，Vercel 自动注入）：

| 路径 | Cron 表达式（UTC） | 北京时间 | 用途 |
|---|---|---|---|
| `/api/notifications/cron/daily-digest` | `0 17 * * *` | 次日 01:00 | 读取历史点赞 Top 作品生成「午夜霓虹 · 今日热门」文案，通过 `notifications.publish`（`@eazo/sdk/server`）向订阅用户发推送 |
| `/api/internal/cost-digest` | `55 15 * * *` | 23:55 | 当日（上海时区）AI 生成成本汇总与告警（只读统计） |
| `/api/internal/generation-sweep` | `*/2 * * * *` | 每 2 分钟 | 后台推进 `queued`/`generating` 任务、收尾超时孤儿行 |

> 注意：若部署平台不支持 `*/2` 亚日级 Cron（部分套餐限制），需把该 Cron 调稀，依靠生成路由 `after()` 节流兜底推进活跃任务。

### 7.9 MCP Server `lib/mcp/` + `app/api/mcp/route.ts`
- 端点 `/api/mcp`：需 `requireAuth`（401 未登录），无状态 `WebStandardStreamableHTTPServerTransport`（`sessionIdGenerator: undefined`），支持 GET/POST/DELETE。
- `buildMcpServer(userId)` 把鉴权后的 `userId` 以**闭包**注入 `registerReadOnlyTrackTools(server, userId)`（`src/lib/mcp/tools/tracks.ts`），`inputSchema` 一律**不含 `userId`**（防越权）。
- 3 个只读工具（均已剥离私有字段、过滤下架 `hidden` 作品）：
  - `list_tracks`：支持 `sort`（`latest`/`hot`）、`mode`（`all`/`lane`/`trackless`/`ring`）、`difficulty`（`all`/`low`/`mid`/`high`）、`bpm`（`all`/`low`/`mid`/`high` 区间枚举，非具体 BPM 数值）、`q`（≤100 字关键词）、`limit`（1–100，默认 50）、`cursor`（上一页返回的 `nextCursor`，**必须与首次请求保持相同 `sort`**，非法或跨 sort 游标返回 `isError: true` 中文错误提示）。返回 `{ tracks, count, total, nextCursor, hasMore }`，底层直接复用 `queryTracks`。
  - `get_track`：按 `id` 查可见作品详情（下架不可见）。
  - `list_my_tracks`：入参仅 `limit`（默认 20，1–100），按闭包 `userId` 调 `listMyTracks`（过滤 `user_id = userId`、不按 `status` 过滤，因此本人能看到自己已被下架的作品），经 `toSummary` 摘要映射后返回 `{ tracks, count }`（同样不暴露 `audioStorageKey`）。

---

## 8. API 路由清单（4 个页面 + 27 个 API 路由文件）

页面（均为动态渲染 `ƒ`）：`/`（广场）、`/create`（创作台）、`/me`（我的作品）、`/play/[id]`（游玩/试玩）。

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET | `/api/tracks` | 可选 | 社区信息流：`sort`/`mode`/`difficulty`/`bpm`/`q`/`limit`（默认 50，1–100）/`cursor`；返回 `{ ok, tracks, total, limit, nextCursor, hasMore }`；登录态批量标注 `liked` / `followingAuthor` / `reported` |
| POST | `/api/tracks` | 必需 | 发布作品（zod 校验：`tags` 每项 trim 后 1–32 字、最多 6 个；`coverSeed`/`chartSeed` 接收 `0..4294967295` 整数并经 `normalizePublishSeed` 折入 `int4` 安全区 `[0, 2147483646]`；`audioDurationMs` `1000..600000`；`title` ≤60 字；带 `generationJobId` 校验本人归属/完成态/唯一性并复制 AI 音频；可选 `lyrics`/`lyricEdited` 覆盖发布歌词并同步 `timedLyrics` 文本，人声空覆盖 400 `lyrics_required`；返回 `{ ok, track }` 201，含 `lyricSource`/`lyricEdited`） |
| GET | `/api/tracks/[id]` | 可选 | 单曲精确查询：`visible` 人人可读并标 `liked`/`followingAuthor`/`reported`；`hidden` 仅本人可读，他人/匿名/非 UUID 一律 404 `not_found`（供 Remix 按 ID 精确拉取老作品或本人下架作品） |
| GET | `/api/tracks/[id]/comments` | 可选 | 曲目评论列表（仅 `visible` 曲目）：`limit`（默认 50，1–100）/`offset`；返回 `{ ok, comments, total, limit, offset, hasMore }`；`comments` 按最新在前含 `user`/`avatarUrl`/`text`/`likes`/`mine`/`time`；hidden/非 UUID 404 `track_not_found` |
| POST | `/api/tracks/[id]/comments` | 必需 | 发表评论（body `{ content }` 或 `{ text }`，trim 后 1–200 字）：201 `{ ok, comment }`；错误码 `invalid_comment`/`comment_too_long`（400）、`comment_rate_limited`（429，60s 跨曲目限 20 条且事务回滚）、`track_not_found`（404） |
| POST | `/api/tracks/[id]/follow` | 必需 | 关注作品作者（按作者 `userId`）：body `{ follow: boolean }` 显式设置，省略或空 body 原子 toggle；返回 `{ ok, followed, authorId, trackArtist, changed }`；自关注 400 `cannot_follow_self`；hidden/非 UUID 404 |
| GET | `/api/me/follows` | 必需 | 返回 `{ ok, authorIds: string[] }`（本人已关注作者的 `userId` 列表，供刷新后水合） |
| POST | `/api/tracks/[id]/like` | 必需 | 切换点赞（事务+咨询锁原子化，已下架/非 UUID 返回 404）并返回最新 `likesCount` |
| POST | `/api/tracks/[id]/play` | 公开 | 播放数 +1（best-effort，无防刷） |
| POST | `/api/tracks/[id]/report` | 必需 | 内容举报（8 种 reason，详情 ≤500 字，默认 `open`） |
| GET | `/api/me/tracks` | 必需 | 我发布的作品（列表上限 100 条）+ 增量 `stats: { tracks, likes, plays }`（全量 SQL 聚合含 `hidden`，不受 100 条截断）；mock 模式由 mock 行汇总同形 `stats` |
| POST | `/api/generations` | 必需 | 创建 AI 生成任务（原子配额预占 + 在途并发上限 + `clientRequestId` 幂等 + 熔断短路；可选 `customLyrics` ≤500 字自定义歌词经上游原生 `input.lyrics` 发送，校验失败 400 `custom_lyrics_instrumental`/`custom_lyrics_too_long`/`custom_lyrics_empty` 均发生在配额预占前） |
| GET | `/api/generations/[id]` | 必需 | 查询本人任务并 `syncJob` 同步进度（`?resume=1` 且有 `providerTaskId` 且 `errorCode !== PROVIDER_CREATE_UNCERTAIN` 时把 `uncertain` 恢复为 `generating`；非本人 404 `not_found`；响应后 `after` 节流触发后台 sweeper） |
| POST | `/api/generations/[id]/abandon` | 必需 | 放弃无 `providerTaskId` 的本人 `uncertain` 任务以退回本地当日配额（无 body；落 `canceled` + `errorCode='USER_ABANDONED_UNCERTAIN'`，受 `GENERATION_DAILY_ABANDON_LIMIT` 限次；成功返回 `{ ok, job, quota, abandon: { limit, remaining }, alreadyAbandoned }`，超限 429 `abandon_limit_reached`，不可放弃 409 `job_not_abandonable`，非本人/非法 id 404，未登录 401） |
| POST | `/api/generations/[id]/cancel` | 必需 | 取消本人活动任务（`queued`/`generating` → `canceled`，`errorCode='USER_CANCELED'`，释放当日配额与并发槽，当日取消退回限 `GENERATION_DAILY_CANCEL_LIMIT` 默认 3；已 `canceled` 幂等 200；终态/`uncertain` 409 `job_not_cancelable`；超退回上限 429 `cancel_limit_reached` 不改状态；非本人/非法 id 404；未登录 401） |
| POST | `/api/generations/cancel` | 必需 | 按 body `{ jobId?, clientRequestId? }`（至少传一）取消：支持建单响应未返回时按 `clientRequestId` 预取消（写 `USER_CANCELED_PRE_SUBMIT` 墓碑阻止在途/后续 `reserveGenerationJob` 付费建单，不占配额不计取消退回名额） |
| GET | `/api/generations/[id]/audio-url` | 必需 | 换取本人已成功任务的音频 URL（`{ url, expiresInSec }`，未成功 409 `audio_not_ready`，未配置存储 503，经 5 分钟签名缓存） |
| GET | `/api/generations/quota` | 必需 | 查询当日配额、放弃退回与活动取消退回上限：`{ quota: { limit, used, remaining }, abandon: { limit }, cancel: { limit }, softTimeoutMs }`（配额统计排除 `failed`/`canceled`） |
| GET | `/api/generations/pending` | 必需 | 本人已完成且未确认（`result_acknowledged_at IS NULL`）的任务（默认 20、上限 50） |
| POST | `/api/generations/ack` | 必需 | 批量确认本人已完成任务 `{ jobIds }`，返回 `{ acknowledged }`，幂等 |
| GET | `/api/user/profile` | 必需 | 解密 session 返回用户资料并 upsert 本地 `users` |
| POST | `/api/notifications/test` | 必需 | 向订阅者发一条「午夜霓虹 · 测试推送」 |
| GET | `/api/notifications/cron/daily-digest` | CRON_SECRET | 每日热门推送 Cron |
| GET | `/api/internal/cost-digest` | CRON_SECRET | 每日成本摘要 Cron（只读） |
| GET | `/api/internal/generation-sweep` | CRON_SECRET | 后台任务收尾 sweeper Cron |
| GET | `/api/internal/moderation/reports` | CRON_SECRET | 举报收件箱（按状态/时间查询） |
| GET | `/api/internal/moderation/logs` | CRON_SECRET | 治理操作审计日志 |
| POST | `/api/internal/moderation/tracks/[id]` | CRON_SECRET | 治理处置 `hide` / `restore`（支持驳回处置备注），联动举报状态与审计日志 |
| GET/POST/DELETE | `/api/mcp` | 必需 | MCP Streamable HTTP 端点（3 个只读工具） |

---

## 9. 数据库模型、迁移与环境变量

### 9.1 Schema（9 张表，迁移 `0000`–`0006`）

| 迁移文件 | 内容 |
|---|---|
| `0000_daffy_moira_mactaggert.sql` | 初始 `users` / `tracks` / `track_likes` |
| `0001_public_alex_wilder.sql` | 初始演进（模板与字段调整，以 SQL 原文为准） |
| `0002_ai_generation_jobs.sql` | 新增 `generation_jobs` 及 `tracks` AI 相关列（`audio_storage_key`、`audio_source`、`audio_duration_ms`、`generation_job_id` 唯一约束等） |
| `0003_ai_generation_workflow.sql` | 工作流补齐：`generation_jobs` 增 `lyrics` / `timed_lyrics` / `duration_retry_count` / `result_acknowledged_at`，`tracks` 增 `lyrics` / `timed_lyrics` |
| `0004_track_moderation.sql` | 治理：`tracks.status` / `hidden_reason` / `hidden_at` 等，新增 `track_reports` 与 `moderation_logs` |
| `0005_provider_circuit_breaker.sql` | 新增 `provider_circuit_breakers`（跨实例共享熔断状态） |
| `0006_wild_ares.sql` | 原型对齐：`track_comments`、`artist_follows` 两张新表；`generation_jobs` 增 `custom_lyrics`、`lyric_source`；`tracks` 增 `lyric_source`、`lyric_edited` |

9 张表概览：
- **users**：`id`（varchar128 PK，Eazo userId）、`email`（唯一）、`name`、`avatarUrl`、`createdAt`、`updatedAt`。
- **tracks**：`id`(uuid PK)、`userId`(FK→users cascade)、`title`、`artist`、`bpm`(int)、`difficulty`、`tags`(text[])、`prompt`、`sourceType`(`generated`/`imported`)、`coverSeed`、`chartSeed`、`templateId`、`likesCount`、`playsCount`、`createdAt`；扩展列 `audioStorageKey`、`audioSource`(`local_synth`/`ai`/`imported`)、`audioDurationMs`、`audioFormat`、`audioSizeBytes`、`aiProvider`、`aiModel`、`generationJobId`（唯一）、`hasVocals`、`lyrics`、`timedLyrics`(jsonb)、`lyricSource`(`user`/`ai`/null)、`lyricEdited`(bool 默认 false)、`status`(`visible`/`hidden`)、`hiddenReason`、`hiddenAt`；索引含 `created_at`、`user_id`、`status` 等。
- **track_likes**：`id`、`userId`、`trackId`（FK cascade）、`createdAt`；`(userId, trackId)` 唯一防重复点赞。
- **track_comments**：`id`(uuid PK)、`trackId`(FK→tracks cascade)、`userId`(varchar128 FK→users cascade)、`content`(text，1–200 字由服务端保证)、`likesCount`(int 默认 0，对应 HTML 静态心形计数)、`createdAt`(`defaultNow()`)；索引 `(track_id, created_at)` 与 `(user_id, created_at)`（后者支撑 60s 限流窗口统计）。**故意不写假种子评论**；时间戳统一走 DB `defaultNow()`，避免 Drizzle `Date.toISOString()` 写入 `timestamp without time zone` 剥离 `Z` 造成与 `now()` 相差时区偏移。
- **artist_follows**：`id`(uuid PK)、`followerId`(varchar128 FK→users cascade，关注者)、`followingId`(varchar128 FK→users cascade，被关注作者 `userId`)、`createdAt`；唯一索引 `artist_follows_follower_following_unique(follower_id, following_id)` + 普通索引 `(following_id)`。
- **generation_jobs**：AI 任务状态机持久化：`id`、`userId`(FK cascade)、`clientRequestId`（与 `user_id` 组成唯一索引 `generation_jobs_user_client_request_idx` 实现用户内幂等）、`status`(`queued`/`generating`/`succeeded`/`failed`/`canceled`/`uncertain`)、`provider`（默认 `happyshrimp`）、`model`（默认 `happyshrimp-2.0`）、`providerRegion`（默认 `cn-beijing`）、`providerTaskId`、`providerStatus`、`prompt`、`makeInstrumental`、`aigcWatermarkEnabled`（可听语音水印开关，service 按配置默认显式写入 false；列 default(true) 仅为避免历史迁移改动）、`requestedDurationMinMs`（默认 45000）/`requestedDurationMaxMs`（默认 60000）、`actualDurationMs`、`attemptCount`（建任务尝试次数，默认 1）、`audioStorageKey`、`audioFormat`、`audioSizeBytes`、`lyrics`、`timedLyrics`(jsonb `{text,startMs,endMs,confidence?,estimated?}[]`)、`customLyrics`(text 可空，规范化后的用户自定义歌词)、`lyricSource`(`user`/`ai`/null)、`durationRetryCount`（时长不合格免费重生成次数，上限 1）、`errorCode`、`errorMessage`、`costEstimate`(float8)、`lastPolledAt`、`consecutivePollFailures`（轮询失败计数；`providerStatus='SUCCEEDED'` 后的收尾瞬时失败也复用此列累计，用于 `GENERATION_FINALIZE_MAX_ATTEMPTS` 判定）、`resultAcknowledgedAt`、时间戳（`createdAt`/`updatedAt`/`completedAt`）。索引含 `(user_id, created_at)`、`provider_task_id` 等；所有归属查询过滤 `userId`。
- **track_reports**：`id`、`trackId`(FK cascade)、`reporterId`(FK→users cascade)、`reason`（8 枚举）、`detail`、`status`（`open`/`actioned`/`dismissed`）、`handledAt`、`handledBy`、`createdAt`；`(reporter_id, track_id)` 唯一索引 + `(status, created_at)`、`track_id` 索引。
- **moderation_logs**：`id`、`trackId`（**故意不设外键**，使作品数据清理后审计记录仍能保留，V1 合规留存基线 ≥60 天）、`reportId`（可空）、`action`（`track_hidden`/`track_restored`/`report_dismissed`）、`actorId`（操作者标识，非空）、`note`（≤500 字处置备注）、`createdAt`；append-only 审计轨迹，索引 `(track_id)`、`(created_at)`。
- **provider_circuit_breakers**：仅 6 列——`provider`（varchar32 PK，如 `"happyshrimp"`）、`state`（`closed`/`open`/`half_open`，默认 `closed`）、`consecutiveFailures`（int，默认 0）、`openedUntil`（timestamptz 可空，熔断冷却截止时间）、`probeExpiresAt`（timestamptz 可空，**半开探测租约过期时间**；`state='half_open'` 且租约未过期即代表已有探测在途，若探测进程崩溃，租约到期后其他实例可接管探测，避免永久卡死半开）、`updatedAt`。`drizzleCircuitBreakerStore` 在事务内用 `pg_advisory_xact_lock` 按 provider 串行化状态迁移：多实例并发 `tryAcquire` 冷却结束时**全库只有一个实例拿到半开探测权**（其余立即拒绝）。

### 9.2 环境变量（完整注释见 `.env.example`）

- **平台必需**：`EAZO_PRIVATE_KEY`（64 位 hex 解 session 私钥，仅服务端）、`EAZO_APP_ID`、`DATABASE_URL`、`CRON_SECRET`（内部 Cron / 治理接口共用 Bearer）、`NEXT_PUBLIC_APP_TITLE`、`NEXT_PUBLIC_APP_DESCRIPTION`（平台盖章注入，`layout.tsx` 不硬编码标题）、`NEXT_PUBLIC_EAZO_INSPECTOR`（仅 Creator 沙箱注入 `1`）。
- **HappyShrimp 百炼**：`HAPPYSHRIMP_ENABLED`（默认 true，false 直接走本地合成不请求外部）、`HAPPYSHRIMP_WORKSPACE_ID`、`DASHSCOPE_API_KEY`（必须同属 `cn-beijing` 与对应 workspace 已开通模型）、`HAPPYSHRIMP_ALLOW_DEV_CALLS`（仅本地有意真实测试时设 `1`，**生产禁止设**）、`HAPPYSHRIMP_BASE_URL`（可选覆盖项，留空使用默认工作空间地址 `https://<workspaceId>.cn-beijing.maas.aliyuncs.com`；用于网关代理或本地协议联调，**生产默认不设**）。
- **音频存储**：`AUDIO_STORAGE_DRIVER`（`auto`/`eazo`/`s3`/`none`）、S3 兼容私有桶 `AUDIO_STORAGE_ENDPOINT` / `REGION` / `BUCKET` / `ACCESS_KEY_ID` / `SECRET_ACCESS_KEY` / `FORCE_PATH_STYLE`（阿里云 OSS 填 `https://s3.oss-{region}.aliyuncs.com` 并设 `FORCE_PATH_STYLE=false`）。
- **配额与超时**：`GENERATION_DAILY_LIMIT`（默认 3）、`GENERATION_MAX_ACTIVE_PER_USER`（默认 2）、`GENERATION_SOFT_TIMEOUT_MS`（120000）、`GENERATION_ABSOLUTE_TIMEOUT_MS`（600000）、`GENERATION_POLL_FAILURE_THRESHOLD`（默认 3）、`GENERATION_POLL_MIN_INTERVAL_MS`、`GENERATION_AUDIO_MAX_BYTES`（默认 20971520）、`GENERATION_SUBMIT_STALE_MS`（默认 120000，无 providerTaskId 孤儿预占行转 `uncertain` 的超时阈值）、`GENERATION_DAILY_ABANDON_LIMIT`（默认 2，每日允许「放弃退回本地配额」的次数上限，按北京时间零点重置，0 表示关闭）、`GENERATION_DAILY_CANCEL_LIMIT`（默认 3，每日允许「今日创建的活动任务取消退回本地配额」的次数上限，按北京时间零点重置，0 表示关闭，上限 50）。
- **P1 稳定性护栏**：`GENERATION_CREATE_RETRY_BASE_DELAY_MS`（默认 500ms，指数退避封顶 60s，设 0 关闭退避）、`GENERATION_BREAKER_FAILURE_THRESHOLD`（默认 5）、`GENERATION_BREAKER_COOLDOWN_MS`（默认 300000）、`GENERATION_FINALIZE_MAX_ATTEMPTS`（默认 5，建议 ≥ `GENERATION_FINALIZE_RETRY_ALERT_THRESHOLD`）。
- **后台收尾与成本告警**：`GENERATION_SWEEP_BATCH_SIZE`（默认 20）、`GENERATION_SWEEP_MIN_INTERVAL_MS`（默认 60000）、`GENERATION_DAILY_BUDGET_CNY`（默认 50，仅告警阈值）、`GENERATION_COST_ALERT_RATIO`（默认 0.8）、`GENERATION_FINALIZE_RETRY_ALERT_THRESHOLD`（默认 3）、`COST_ALERT_WEBHOOK_URL`。
- **本地预览开关**：`EAZO_LOCAL_PREVIEW_MOCK=1` 时广场/点赞走内存 mock、AI 任务默认拒绝外部调用；做真实 DB/API 测试需以进程环境 `EAZO_LOCAL_PREVIEW_MOCK=0` 覆盖启动（不改 `.env.local` 也可生效，因进程 env 优先于 dotenv）。
- 平台预留 App AI（未用于音乐）：`EAZO_APP_AI_API_BASE`、`EAZO_AI_PROVIDER_MODE`（`eazo`/`byok`）、`EAZO_AI_MODEL_KEY`、`AI_PROVIDER_{BASE_URL,API_KEY,MODEL}`。

### 9.3 迁移与 schema 校验命令

```bash
# 部署环境（已注入平台 DATABASE_URL）：
bun run db:migrate          # 或 Node 环境：npm run db:migrate:node

# 迁移与表结构核验（只读 SELECT + 回滚事务内冒烟，不打印密码）：
npm run db:verify           # 等价 node scripts/verify-db-migrations.mjs
```

`scripts/verify-db-migrations.mjs` 加载 `.env.local` / `.env`（不覆盖已存在的进程环境变量，因此可用 `$env:DATABASE_URL="..."; npm run db:verify` 指定目标库），执行 10 项检查：
1. `drizzle.__drizzle_migrations` 已应用记录覆盖磁盘全部迁移且 sha256 一致；
2. 9 张业务表全部存在；
3–9. `tracks`（12 个关键列）、`generation_jobs`（9 列）、`track_comments`（5 列）、`artist_follows`（3 列）、`track_reports`（4 列）、`moderation_logs`（3 列）、`provider_circuit_breakers`（5 列）关键列齐全；
10. 在**必定回滚的事务**内跑游标排序键集 SQL 与 `int4` 上界（`2_147_483_647`）BPM 绑定冒烟。

本地便携 PostgreSQL 16.16（`127.0.0.1:55432/neon`）已执行 `0000`–`0006` 全量迁移（applied 7/7）并通过 **10/10** 校验；**部署库的迁移执行与 `db:verify` 需在具备部署 `DATABASE_URL` 的环境再跑一次确认**。

---

## 10. 代码审阅与运维注意事项（2026-12-31 复核）

以下按当前源码逐条复核，**已解决的问题不再列为现状缺陷**，保留项均附证据位置：

1. ~~AI 假生成 / MCP 空壳 / 通知默认文案 / 键盘监听重绑 / 熔断仅进程内~~ → **均已解决**（分别见 6.1、7.9、7.8、7.4、7.7）。
2. **`scripts/cleanup-demo.ts` 破坏性脚本仍在仓库中**：它会删除 migrations、业务目录并把首页/语言包/MCP 重置回脚手架模板（`package.json` 中虽无 `cleanup:demo` script，但直接 `bun scripts/cleanup-demo.ts` 仍可执行）。**不要执行**；后续可单独提 PR 删除。
3. ~~点赞计数非事务原子~~ → **已解决（2026-12-31）**：`toggleTrackLike`（`queries/tracks.ts`）改为单事务执行，内部用 `(trackId:userId)` 咨询锁 + `SELECT ... FOR UPDATE` 锁作品行串行化同一用户对同一作品的并发切换，减赞写 SQL `greatest(0, likes_count - 1)`，非 UUID id 直接返回 `null`；`track_likes` 行数与 `likesCount` 保持一致。
4. **导入音频 V1 不持久化**（明确设计取舍，PRD 后置）：`audioSource='imported'` 发布时 `audioStorageKey=null`，原音频只在浏览器会话 `audioSession` 内存中；换设备或刷新后其他人试玩走本地合成回退（与 AI 标识不混淆）。
5. **播放数无防刷**：`/api/tracks/[id]/play` 公开接口每次请求 `+1`，不去重不鉴权。
6. **5xx 建任务口径已拍板落地，并经 C 方案补齐补偿（2026-12-31）**：产品已拍板优先避免盲目二次建单重复付费。HTTP 5xx（`provider_unavailable`）在 `submitCreateTask` **不做自动重发建单**；若 5xx（含 `provider_unreachable`/`invalid_response`）响应中**带有合法 `task_id` 则直接抢救接管**为正常轮询任务（`recordSuccess` 清零熔断计数、只发 1 次建单请求、不占 `uncertain`）；仅未拿到 `task_id` 时才落 `uncertain`（`errorCode=PROVIDER_CREATE_UNCERTAIN`、`providerStatus=UNKNOWN`、`providerTaskId=null`、`errorMessage` 带 `[request_id: ...]` 前缀）。补偿机制：未拿到 `taskId` 的建单 `uncertain` 暂占当日配额（`countQuotaGenerationJobs` 仅排除 `failed`/`canceled`）但不占在途并发；前端对 `PROVIDER_CREATE_UNCERTAIN` 与 `PROVIDER_SUBMIT_INTERRUPTED` 隐藏「继续查询」，展示「放弃退回次数」（本地 `canceled` 释放配额，`GENERATION_DAILY_ABANDON_LIMIT` 默认每日 2 次，0 关闭）、「重试」（新 `clientRequestId` 由用户主动发起全新提交）与「改用本地合成」；放弃仅为本地配额账务释放，上游若已实际建单仍可能继续运行并扣费（文案已明示）。`PROVIDER_CREATE_UNCERTAIN` 禁止 `resume=1`（含历史脏行防御），时长重生成落 `uncertain` 也会清空残留 `providerTaskId`。5xx 未抢救成功仍计入共享熔断失败（默认连续 5 次打开熔断 5 分钟）。已知边界：孤儿 `uncertain` 依赖 `GENERATION_SUBMIT_STALE_MS` 兜底扫描。
7. **Eazo 内置存储 URL 特性**：`auto` 用 Eazo 内置存储时，`getSignedUrl` 返回的是平台持久 CDN URL（`publicUrl`），一旦外泄可被直接访问；V1 因音乐属可分享内容而接受该取舍，严格私有需切 S3 私有桶。
8. **成本估算非官方账单**：`costEstimate` 按常量 0.2 元/首（参考音频 0.4 元/首）估算，且失败预占/孤儿 `uncertain` 处理依赖 `GENERATION_SUBMIT_STALE_MS` 兜底；成本告警只做观测参考。
9. **上游取消仅覆盖 `PENDING`（2026-12-31 活动取消口径）**：百炼取消接口不支持取消 `RUNNING` 任务。用户取消本地活动任务（`cancelJob`）后本地立即置 `canceled`、释放本地配额/并发并停止轮询，且仅 best-effort 请求上游取消 `PENDING` 任务；若上游已进入 `RUNNING` 或接口拒绝，上游仍可能跑完并产生供应商费用（本地不会因此扣用户配额，也不会把音频交付给用户）。防本地配额被无限刷导致上游建单费失控的边界为 `GENERATION_DAILY_CANCEL_LIMIT`（默认每日 3 次退回）+ `clientRequestId` 预取消墓碑。
9. **跨实例熔断的降级边界**：正常路径状态存 `provider_circuit_breakers` 表跨实例共享；若数据库连接异常导致 breaker store 读写抛错，单个请求会降级到当前进程内存熔断继续尝试，避免存储故障把整个 AI 生成功能锁死（此时跨实例一致性暂时退化为进程级）。
10. **README 与文档同步**：`README.md`、本文档、`docs/ai-generation-infrastructure.md`、`docs/community-feed-query.md` 已同步至本轮状态；历史 PRD/QA 报告类文档记录的是当时节点结论，阅读时注意日期。

---

## 11. 运行、测试与部署

```bash
# 安装依赖（有 Bun 推荐 bun install；无 Bun 也可 npm install）
bun install

# 配置环境变量（本地无库预览设 EAZO_LOCAL_PREVIEW_MOCK=1；真实功能配 DATABASE_URL 与密钥）
cp .env.example .env.local

# 数据库迁移与校验（本机无 Bun 用 npm run db:migrate:node）
bun run db:migrate
npm run db:verify

# 本地开发 / 生产构建 / Lint
bun dev
bun run build        # 或 npm run build（Next.js 16 Turbopack 构建）
bun run lint         # 或 npx eslint .
```

测试说明：
- 测试运行器混用：`src/lib/music/happyshrimp.test.ts` 与 `src/components/i18n/locale-sync-effect.test.tsx` 使用 **`bun:test`**（须在装有 Bun 的环境运行 `bun test <file>`）；其余 `*.test.ts` 均基于 `node:test`，可用 Node 原生 test runner 运行（含 `*.timing.test.ts` 的计时类测试按惯例单独跑或排除）：

```bash
# 无 Bun 的 Node 环境跑全部非 timing、非 bun:test 单测（2027-01-01 实测 37 个测试文件 209/209 通过）
# 排除使用 bun:test 的 2 个文件：src/lib/music/happyshrimp.test.ts、src/components/i18n/locale-sync-effect.test.tsx
node --import tsx --test <上述筛选后的 .test.ts 路径>
```

- 部署前（遵循 AGENTS.md）：必须保证 `bun run lint`、`bun run build` 通过，并在目标部署库执行迁移 + `npm run db:verify`。
  - **本机（无 Bun）2027-01-01 实测边界**：`npx tsc --noEmit`（0 错）与全仓 `npx eslint`（0 错 0 警告）通过；生产构建 `next build` 因本机 3100 端口已有旧生产预览（`next start -p 3100`）占用默认 `.next` 目录且不能覆盖它，已在 `Temp` 独立源码副本（非 `.next` 隔离目录）中实测 **`next build --webpack` 生产构建通过（约 62s）**，随后以该产物 `next start` 启动生产服务器，接真实本机 PG、测试用加密 session、本地假 HappyShrimp/假 S3 服务完成了 **6/6 真实 Chromium 浏览器 E2E 走查通过**。构建过程发现并修复了 `src/app/api/tracks/route.ts` 多余 re-export `createTrackSchema` 导致 `next build` 生成路由类型校验失败的问题（`tsc --noEmit` 不检查 `.next/types` 因此无法提前发现）。默认 Turbopack 版 `bun run build` 仍建议在装有 Bun 或隔离干净的部署环境再跑一次确认（本机 Turbopack dev/build 会强制使用 `.next` 目录与项目根内 `node_modules`）。
- Vercel 部署注意：`vercel.json` 构建命令为 `bun run build`，环境变量需包含 `EAZO_PRIVATE_KEY`、`EAZO_APP_ID`、`DATABASE_URL`、`CRON_SECRET`、`DASHSCOPE_API_KEY`、`HAPPYSHRIMP_WORKSPACE_ID`（以及存储配置，或确认平台自动注入 Eazo 存储凭据）；上线前按 PRD 完成 Gate 1 盲测（10 个中文 prompt、3–5 位目标创作者盲选 AI 版发布意愿）与内容举报/下架值守流程。

---

## 12. 术语速查

| 术语 | 含义 |
|---|---|
| HappyShrimp 2.0 | 阿里云百炼音乐生成模型（`happyshrimp-2.0`，`cn-beijing`），异步任务制 |
| 预占行 / `reserveGenerationJob` | 在事务+咨询锁内先落 `queued` 占位任务以原子检查/占用用户日配额与在途名额 |
| `uncertain` | 建任务请求发出后未获明确结果且未抢救到 `task_id`（或轮询/查状态失败且未达失败阈值），为避免重复付费不自动重建；有 `providerTaskId` 且非 `PROVIDER_CREATE_UNCERTAIN` 可 `resume=1` 续查，无 `providerTaskId` 可由用户在每日限次内「放弃退回次数」（`canceled` + `USER_ABANDONED_UNCERTAIN`） |
| 熔断 / 半开探测 | 连续供应商级失败达到阈值后暂停调用一段时间（open），冷却后只放行 1 个试探请求（half-open），成功恢复、失败再熔断 |
| 收尾（finalize） | 百炼任务 `SUCCEEDED` 后的下载音频、时长/格式校验、上传对象存储落 `audioStorageKey` 阶段 |
| `sourceType` / `audioSource` | 前者是创作入口（generated/imported），后者是音轨真实来源（ai/local_synth/imported） |
| Keyset 游标分页 | 不用 OFFSET，而是记录上一页末条的 `(createdAt, likesCount, id)` 编码为 base64url `cursor` 定位下一页，深分页性能与并发稳定性更好 |
| `templateId` / `audioDurationMs` | 谱面模板标识 / 音轨实际毫秒时长（谱面窗口与判定边界依据） |
| Chart / Hold / Remix | 谱面 / 长按音符 / 基于原作品参数派生新创作 |
| BYOK / App AI | 开发者自带模型 key / Eazo 按创作者额度计费的模型代理（脚手架预留，音乐未走此通道） |
