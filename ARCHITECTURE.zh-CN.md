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
   - 确定性失败（如 `invalid_request`、`insufficient_balance`）：置 `failed`、释放当日配额、不计熔断。
   - 自动重试仅限明确限流 `rate_limited`：带指数退避最多 `HAPPYSHRIMP_MAX_ATTEMPTS=2` 次尝试。HTTP 5xx（`provider_unavailable`）与网络不可达 `provider_unreachable`、响应异常 `invalid_response` 一样**不自动重试**，直接落 `uncertain`（`errorCode=PROVIDER_CREATE_UNCERTAIN`、`providerStatus=UNKNOWN`、未抢救到 `task_id` 时 `providerTaskId=null` 不可续查、暂占当日配额）以避免供应商已受理却二次建单重复扣费；未抢救到 `task_id` 的 `provider_unavailable`/`provider_unreachable` 仍照常计入熔断失败（跨实例共享，见 7.7；带 `task_id` 被抢救成功的请求调用 `recordSuccess` 清零熔断计数）。
   - **`task_id` 抢救与 `request_id` 排障凭证（C 方案）**：`HappyShrimpError` 额外携带 `requestId`（优先响应体 `request_id`，兜底响应头 `x-request-id`，≤128 字符）与 `providerTaskId`（优先 `body.output.task_id`，兜底顶层 `body.task_id`，trim 非空且 ≤128 字符；`error.message` 保持纯上游 message 不变）。`submitCreateTask` 在熔断计数与重试判断之前判断：`isUncertainCreateError(error)`（5xx / `provider_unreachable` / `invalid_response`）且带有合法 `providerTaskId` → 直接 `recordSuccess` 并返回 `{ ok: true, taskId, status: "PENDING" }` 接管为正常轮询任务（**只发 1 次建单请求、不落 `uncertain`**）；确定性 4xx（如 `invalid_request`/`insufficient_balance`）即使响应里意外带 `task_id` 也不抢救。未抢救到而落库的失败任务，其 `errorMessage` 以 `[request_id: xxx] ` 开头（前缀后拼上游 message，总长截断 1000），避免 240 字预览截断丢失排障凭证。
   - 不确定结果（`provider_unreachable` 网络无有效响应 / `invalid_response`）：置 **`uncertain`**（不自动重建付费任务）。恢复分两种：**已拿到 `providerTaskId` 且 `errorCode !== PROVIDER_CREATE_UNCERTAIN`**（如查状态阶段断网 `PROVIDER_QUERY_FAILED`）时，前端「继续查询」调 `GET /api/generations/[id]?resume=1` 会将其转回 `generating` 并继续向原 taskId 同步进度；**未拿到 `providerTaskId` 或属于建单结果未确认（`PROVIDER_CREATE_UNCERTAIN`）**时 `resume=1` 不会恢复（即使历史遗留行残留了 `providerTaskId` 也拒绝恢复，防止误续查/重发）。此外时长重生成失败落 `uncertain` 时会同步清空残留的 `providerTaskId: null`。
   - **放弃退回次数（C 方案，`uncertain` 本地配额释放，零 schema 迁移）**：针对无 `providerTaskId` 的 `uncertain`（服务端判定条件为 `status='uncertain' AND providerTaskId IS NULL`，涵盖建单未确认 `PROVIDER_CREATE_UNCERTAIN` 与孤儿预占超时 `PROVIDER_SUBMIT_INTERRUPTED`；前端对这两个 `errorCode` 展示入口）提供 `abandonUncertainJob(userId, jobId)` 与 `POST /api/generations/[id]/abandon`（POST 无 body，走 `getGenerationReadService()`，因此百炼欠费/未配 key 时也能退次数；未登录 401、非本人/非法 UUID 格式 id 一律 404 `not_found`）：
     - 落库写法：把该行更新为 `status='canceled'`、`errorCode='USER_ABANDONED_UNCERTAIN'`（常量 `ABANDONED_UNCERTAIN_ERROR_CODE`）、`completedAt=now`、`updatedAt=now`、`resultAcknowledgedAt=now`（设了确认时间所以不会进 `/pending` 提醒横幅；`providerStatus` 保持原值不伪造上游 `CANCELED`）。因配额 SQL 排除 `failed`/`canceled`，释放当日配额且不占在途并发。
     - 并发与互斥：复用 `reserveGenerationJob` 相同的 `pg_advisory_xact_lock(hashtextextended(userId, 0))` 事务锁，使「放弃释放配额」与「新建预占配额」按用户严格串行，杜绝超退/超发。统计当日已退回次数条件为 `status='canceled' AND errorCode='USER_ABANDONED_UNCERTAIN' AND completedAt >= startOfShanghaiDay(now)`（特意用参数显式写入且终态不变的 `completedAt` 而非 `updatedAt`）。
     - 限次与跨天规则：上限取 `GENERATION_DAILY_ABANDON_LIMIT`（默认 2，0 表示完全关闭退回，最大允许配 50），按北京时间零点重置；`job.createdAt` 早于今日起点（昨天遗留、本就不占今日配额的行）直接允许放弃且**不消耗今日退回名额**（响应 `abandonsUsed` 不增）。非 `uncertain` 或已有 `providerTaskId` 的任务拒绝放弃（409 `job_not_abandonable`）；超当日退回上限拒绝（429 `abandon_limit_reached`，前端 toast 提示且保留原 `uncertain` 卡片与重试/本地合成按钮）。幂等：对已 `canceled` 且 `errorCode` 为该标记值的行重复放弃返回 `alreadyAbandoned: true` 成功，不重复计数、即使名额已满也不报错。
     - 响应与前端口径：放弃成功响应 `{ ok: true, job, quota, abandon: { limit, remaining }, alreadyAbandoned }`；`GET /api/generations/quota` 顶层新增 `abandon: { limit }`（`quota` 子对象不变）。前端按钮 `data-el="generation-abandon"`，成功后卡片切换为 `USER_ABANDONED_UNCERTAIN` 提示「已放弃本次未确认任务并退回今日次数；上游若已实际接单仍可能继续运行」，隐藏放弃按钮、保留「重试」「改用本地合成」。注意**放弃只是本地配额账务释放，上游若已实际建单仍可能继续运行并计费**，文案已对用户明示。
   - 熔断打开中：建任务前短路直接落 `failed`（`errorCode='provider_circuit_open'`、`attemptCount=0`、`costEstimate=0`、不占当日配额、不请求百炼）。
3. **轮询与后台收尾**：客户端按 2s → 4s → 8s → 10s 退避轮询 `GET /api/generations/[id]`（页面隐藏时暂停轮询，恢复可见立即查一次）。与此同时：
   - 生成相关路由响应后通过 Next `after()` 触发节流 `sweepActiveJobs()`（每实例间隔 ≥`GENERATION_SWEEP_MIN_INTERVAL_MS` 默认 60s）；
   - Vercel Cron `/api/internal/generation-sweep` 每 2 分钟兜底推进（防用户关页面导致任务烂尾）。
   - 120s（`GENERATION_SOFT_TIMEOUT_MS`）软超时提示用户可继续等或重试；10 分钟（`GENERATION_ABSOLUTE_TIMEOUT_MS`）绝对超时判失败。
4. **收尾落库（下载 → 时长校验 → 存对象存储）**：`SUCCEEDED` 后下载音频字节 → 校验格式/可解码性与实际时长：
   - **时长/格式不合格**（不在 45–60s、`AUDIO_FORMAT_UNSUPPORTED`、`AUDIO_INVALID`）：**自动用同 job 免费重生成 1 次**（`duration_retry_count=1`、`attempt_count+1`、`cost_estimate += 0.2`，不额外扣用户日配额）；第二次仍不合格 → `failed`（释放配额）。
   - **下载/上传瞬时失败**：不重新向百炼建单（不重复付费），保持 `generating` 下轮继续收尾；累计连续失败达到 `GENERATION_FINALIZE_MAX_ATTEMPTS`（默认 5）→ 置 `failed`，`errorCode` 为 `AUDIO_DOWNLOAD_FAILED_EXHAUSTED` 或 `AUDIO_STORAGE_FAILED_EXHAUSTED`、写 `completedAt`、**释放当日配额**并触发一次完成通知。
   - 成功：`audioStorageKey`（仅存相对 key，如 `generation/<jobId>/audio.mp3`，**绝不把签名/CDN URL 写库**）+ `actualDurationMs` + 清洗后的 `lyrics` / `timedLyrics`（`src/lib/music/lyrics.ts`）落库，`status='succeeded'`。
5. **完成通知与试听**：终态触发 `notifyUser` 端口（当前 V1 输出结构化日志 `[user-notify]`，便于接推送）；前端 `PendingGenerationsBanner` 在创作页展示未确认结果（`GET /api/generations/pending`），点击回填试听或错误面板，`POST /api/generations/ack` 写入 `result_acknowledged_at`。试听走 `GET /api/generations/[id]/audio-url`（校验 `userId` 归属后 `storage.getSignedUrl` 取链，`SignedUrlCache` 进程内缓存 5 分钟）。`Studio` 报错面板提供「重试」「改用本地合成」以及「AI 音轨试听/下载前必须试听确认」的产品约束。
6. **发布**：`POST /api/tracks` 携带 `generationJobId` → 服务端校验任务归属本人（非本人 404 `generation_not_found`）、`status==='succeeded'` 且有音频 key（否则 409 `generation_not_ready`）、未发布过（`generationJobId` 唯一约束 + 先查防重，重复发布 409 `generation_already_published`）→ 复制音频 key、时长、歌词、`aiProvider`/`aiModel` 到 `tracks` 并打上 `"AI 生成"` 标签。

### 6.2 本地合成与导入路径

- **本地合成**：前端本地用 `hashSeed(prompt)` + 正则/关键词推断 BPM/难度 → `renderSynthwave` 合成（无需登录、不花钱）；发布 `sourceType='generated'` 且不带 `generationJobId`，落 `audioSource='local_synth'`，标签强制 `"本地合成"`。
- **导入音频**：`decodeAudioData` 解码 + `detectBpm()` 估算 BPM → `audioSession` 内存 Map 暂存 AudioBuffer → 试玩（跳转 `/play/preview?...`）→ 发布落 `sourceType='imported', audioSource='imported', audioStorageKey=null`（其他端播放回退本地合成）。
- **Remix**：`/create?remix=<id>` 拉取原作品参数，`chartSeed+7`、`coverSeed+13` 偏移预填创作台。

### 6.3 社区浏览 → 游玩 → 互动

1. **广场查询**：`GET /api/tracks` 公开可读（有有效 session 时 `viewerId = auth.user.id` 并批量标注 `liked`），服务端 SQL 完成 `visible` 过滤、模式/难度/BPM 区间/`ILIKE` 关键词筛选、`latest`/`hot` 排序与 **keyset 游标分页**（详见 `docs/community-feed-query.md`）。响应统一经 `stripTrackSecrets` 剔除 `audioStorageKey` / `hiddenReason` 等内部字段（播放页在服务端按需换取签名 URL）。
2. **前端无限滚动**：`Feed` 页大小 `FEED_PAGE_LIMIT = 20`；挂载或筛选变化（关键词 250ms 防抖）请求第一页；滚动距底 ≤2 屏自动预取下一页，同时底部保留悬浮 `feed-load-more` 按钮（`data-load-more-state` 区分 `ready`/`error`），失败保留已加载列表并提供重试；按 `id` 去重追加，`requestSeqRef` + `appliedFilters` 防止快速切筛选时旧响应覆盖新结果。
3. **游玩**：`/play/[id]` 服务端读 `tracks`（`status='visible'`，否则 404），经 `resolveTrackPlayback()` 解析：
   - `audioSource='ai'`：服务端即时 `getSignedUrl(audioStorageKey)`；若缺 key、存储未配置或签名抛错，返回 `audioUrl=null, audioFallback=true` 并保留 `"ai"` 来源标识（UI 显示 `play.localFallback` 提示并用本地合成演奏，不进加载失败页）。
   - `local_synth` / `imported`：`audioUrl=null`，客户端本地合成（导入音频仅在当前会话 `audioSession` 有缓存时优先播原音频）。
   - `RhythmGame` 用 `chartForTemplate` 按 `(bpm, chartSeed, templateId, audioDurationMs)` 构建谱面；演出中有 `lyrics-ticker` 按 `startMs <= t < endMs` 显示分时歌词。
4. **互动与治理**：
   - 点赞 `POST /api/tracks/[id]/like`（需登录）写 `track_likes` 并同步 `likesCount`；
   - 播放计数 `POST /api/tracks/[id]/play`（公开，best-effort）；
   - 举报 `POST /api/tracks/[id]/report`（需登录）：8 种原因 `sexual / violence / hate / illegal / copyright / privacy / spam / other`，可选详情 ≤500 字；`(reporter_id, track_id)` 有数据库唯一约束 `track_reports_reporter_track_unique` 保证**每个用户对每个作品终身只产生一条举报记录**：首次返回 `201 { duplicate: false }`（初始 `status='open'`），重复提交幂等返回 `200 { duplicate: true, report }` 不新增行；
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
- `schema/`：7 张表定义（见 9.1）；迁移 `0000`–`0005` 已提交（含 `meta/*.json` 快照与 `_journal.json`），切勿手改已执行的迁移 SQL（`db:verify` 会按文件 sha256 与 `drizzle.__drizzle_migrations.hash` 比对）。
- 查询 `queries/tracks.ts`：`queryTracks`（筛选 + 游标分页 + 批量 `liked` 标注）、`createTrack`、`findTrackByGenerationJobId`（`generation_jobs` 与 `tracks` 一对一防重）、`listMyTracks`、`listTopLikedTracks`、`toggleTrackLike`、`incrementTrackPlays`；`stripTrackSecrets` 剥离私有字段。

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

## 8. API 路由清单（4 个页面 + 20 个 API）

页面（均为动态渲染 `ƒ`）：`/`（广场）、`/create`（创作台）、`/me`（我的作品）、`/play/[id]`（游玩/试玩）。

| 方法 | 路径 | 认证 | 说明 |
|---|---|---|---|
| GET | `/api/tracks` | 可选 | 社区信息流：`sort`/`mode`/`difficulty`/`bpm`/`q`/`limit`（默认 50，1–100）/`cursor`；返回 `{ ok, tracks, total, limit, nextCursor, hasMore }`；登录态标注 `liked` |
| POST | `/api/tracks` | 必需 | 发布作品（zod 校验；带 `generationJobId` 校验本人归属/完成态/唯一性并复制 AI 音频与歌词） |
| POST | `/api/tracks/[id]/like` | 必需 | 切换点赞（已下架返回 404/null 语义）并返回最新 `likesCount` |
| POST | `/api/tracks/[id]/play` | 公开 | 播放数 +1（best-effort，无防刷） |
| POST | `/api/tracks/[id]/report` | 必需 | 内容举报（8 种 reason，详情 ≤500 字，默认 `open`） |
| GET | `/api/me/tracks` | 必需 | 我发布的作品（含本人下架记录展示由页面处理，上限 100 条） |
| POST | `/api/generations` | 必需 | 创建 AI 生成任务（原子配额预占 + 在途并发上限 + `clientRequestId` 幂等 + 熔断短路） |
| GET | `/api/generations/[id]` | 必需 | 查询本人任务并 `syncJob` 同步进度（`?resume=1` 且有 `providerTaskId` 且 `errorCode !== PROVIDER_CREATE_UNCERTAIN` 时把 `uncertain` 恢复为 `generating`；非本人 404 `not_found`；响应后 `after` 节流触发后台 sweeper） |
| POST | `/api/generations/[id]/abandon` | 必需 | 放弃无 `providerTaskId` 的本人 `uncertain` 任务以退回本地当日配额（无 body；落 `canceled` + `errorCode='USER_ABANDONED_UNCERTAIN'`，受 `GENERATION_DAILY_ABANDON_LIMIT` 限次；成功返回 `{ ok, job, quota, abandon: { limit, remaining }, alreadyAbandoned }`，超限 429 `abandon_limit_reached`，不可放弃 409 `job_not_abandonable`，非本人/非法 id 404，未登录 401） |
| GET | `/api/generations/[id]/audio-url` | 必需 | 换取本人已成功任务的音频 URL（`{ url, expiresInSec }`，未成功 409 `audio_not_ready`，未配置存储 503，经 5 分钟签名缓存） |
| GET | `/api/generations/quota` | 必需 | 查询当日配额与放弃退回上限：`{ quota: { limit, used, remaining }, abandon: { limit } }` 结构（配额统计排除 `failed`/`canceled`） |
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

### 9.1 Schema（7 张表，迁移 `0000`–`0005`）

| 迁移文件 | 内容 |
|---|---|
| `0000_daffy_moira_mactaggert.sql` | 初始 `users` / `tracks` / `track_likes` |
| `0001_public_alex_wilder.sql` | 初始演进（模板与字段调整，以 SQL 原文为准） |
| `0002_ai_generation_jobs.sql` | 新增 `generation_jobs` 及 `tracks` AI 相关列（`audio_storage_key`、`audio_source`、`audio_duration_ms`、`generation_job_id` 唯一约束等） |
| `0003_ai_generation_workflow.sql` | 工作流补齐：`generation_jobs` 增 `lyrics` / `timed_lyrics` / `duration_retry_count` / `result_acknowledged_at`，`tracks` 增 `lyrics` / `timed_lyrics` |
| `0004_track_moderation.sql` | 治理：`tracks.status` / `hidden_reason` / `hidden_at` 等，新增 `track_reports` 与 `moderation_logs` |
| `0005_provider_circuit_breaker.sql` | 新增 `provider_circuit_breakers`（跨实例共享熔断状态） |

7 张表概览：
- **users**：`id`（varchar128 PK，Eazo userId）、`email`（唯一）、`name`、`avatarUrl`、`createdAt`、`updatedAt`。
- **tracks**：`id`(uuid PK)、`userId`(FK→users cascade)、`title`、`artist`、`bpm`(int)、`difficulty`、`tags`(text[])、`prompt`、`sourceType`(`generated`/`imported`)、`coverSeed`、`chartSeed`、`templateId`、`likesCount`、`playsCount`、`createdAt`；扩展列 `audioStorageKey`、`audioSource`(`local_synth`/`ai`/`imported`)、`audioDurationMs`、`audioFormat`、`audioSizeBytes`、`aiProvider`、`aiModel`、`generationJobId`（唯一）、`hasVocals`、`lyrics`、`timedLyrics`(jsonb)、`status`(`visible`/`hidden`)、`hiddenReason`、`hiddenAt`；索引含 `created_at`、`user_id`、`status` 等。
- **track_likes**：`id`、`userId`、`trackId`（FK cascade）、`createdAt`；`(userId, trackId)` 唯一防重复点赞。
- **generation_jobs**：AI 任务状态机持久化：`id`、`userId`(FK cascade)、`clientRequestId`（与 `user_id` 组成唯一索引 `generation_jobs_user_client_request_idx` 实现用户内幂等）、`status`(`queued`/`generating`/`succeeded`/`failed`/`canceled`/`uncertain`)、`provider`（默认 `happyshrimp`）、`model`（默认 `happyshrimp-2.0`）、`providerRegion`（默认 `cn-beijing`）、`providerTaskId`、`providerStatus`、`prompt`、`makeInstrumental`、`aigcWatermarkEnabled`（AIGC 水印开关，默认 true）、`requestedDurationMinMs`（默认 45000）/`requestedDurationMaxMs`（默认 60000）、`actualDurationMs`、`attemptCount`（建任务尝试次数，默认 1）、`audioStorageKey`、`audioFormat`、`audioSizeBytes`、`lyrics`、`timedLyrics`(jsonb `{text,startMs,endMs,confidence?,estimated?}[]`)、`durationRetryCount`（时长不合格免费重生成次数，上限 1）、`errorCode`、`errorMessage`、`costEstimate`(float8)、`lastPolledAt`、`consecutivePollFailures`（轮询失败计数；`providerStatus='SUCCEEDED'` 后的收尾瞬时失败也复用此列累计，用于 `GENERATION_FINALIZE_MAX_ATTEMPTS` 判定）、`resultAcknowledgedAt`、时间戳（`createdAt`/`updatedAt`/`completedAt`）。索引含 `(user_id, created_at)`、`provider_task_id` 等；所有归属查询过滤 `userId`。
- **track_reports**：`id`、`trackId`(FK cascade)、`reporterId`(FK→users cascade)、`reason`（8 枚举）、`detail`、`status`（`open`/`actioned`/`dismissed`）、`handledAt`、`handledBy`、`createdAt`；`(reporter_id, track_id)` 唯一索引 + `(status, created_at)`、`track_id` 索引。
- **moderation_logs**：`id`、`trackId`（**故意不设外键**，使作品数据清理后审计记录仍能保留，V1 合规留存基线 ≥60 天）、`reportId`（可空）、`action`（`track_hidden`/`track_restored`/`report_dismissed`）、`actorId`（操作者标识，非空）、`note`（≤500 字处置备注）、`createdAt`；append-only 审计轨迹，索引 `(track_id)`、`(created_at)`。
- **provider_circuit_breakers**：仅 6 列——`provider`（varchar32 PK，如 `"happyshrimp"`）、`state`（`closed`/`open`/`half_open`，默认 `closed`）、`consecutiveFailures`（int，默认 0）、`openedUntil`（timestamptz 可空，熔断冷却截止时间）、`probeExpiresAt`（timestamptz 可空，**半开探测租约过期时间**；`state='half_open'` 且租约未过期即代表已有探测在途，若探测进程崩溃，租约到期后其他实例可接管探测，避免永久卡死半开）、`updatedAt`。`drizzleCircuitBreakerStore` 在事务内用 `pg_advisory_xact_lock` 按 provider 串行化状态迁移：多实例并发 `tryAcquire` 冷却结束时**全库只有一个实例拿到半开探测权**（其余立即拒绝）。

### 9.2 环境变量（完整注释见 `.env.example`）

- **平台必需**：`EAZO_PRIVATE_KEY`（64 位 hex 解 session 私钥，仅服务端）、`EAZO_APP_ID`、`DATABASE_URL`、`CRON_SECRET`（内部 Cron / 治理接口共用 Bearer）、`NEXT_PUBLIC_APP_TITLE`、`NEXT_PUBLIC_APP_DESCRIPTION`（平台盖章注入，`layout.tsx` 不硬编码标题）、`NEXT_PUBLIC_EAZO_INSPECTOR`（仅 Creator 沙箱注入 `1`）。
- **HappyShrimp 百炼**：`HAPPYSHRIMP_ENABLED`（默认 true，false 直接走本地合成不请求外部）、`HAPPYSHRIMP_WORKSPACE_ID`、`DASHSCOPE_API_KEY`（必须同属 `cn-beijing` 与对应 workspace 已开通模型）、`HAPPYSHRIMP_ALLOW_DEV_CALLS`（仅本地有意真实测试时设 `1`，**生产禁止设**）。
- **音频存储**：`AUDIO_STORAGE_DRIVER`（`auto`/`eazo`/`s3`/`none`）、S3 兼容私有桶 `AUDIO_STORAGE_ENDPOINT` / `REGION` / `BUCKET` / `ACCESS_KEY_ID` / `SECRET_ACCESS_KEY` / `FORCE_PATH_STYLE`（阿里云 OSS 填 `https://s3.oss-{region}.aliyuncs.com` 并设 `FORCE_PATH_STYLE=false`）。
- **配额与超时**：`GENERATION_DAILY_LIMIT`（默认 3）、`GENERATION_MAX_ACTIVE_PER_USER`（默认 2）、`GENERATION_SOFT_TIMEOUT_MS`（120000）、`GENERATION_ABSOLUTE_TIMEOUT_MS`（600000）、`GENERATION_POLL_FAILURE_THRESHOLD`（默认 3）、`GENERATION_POLL_MIN_INTERVAL_MS`、`GENERATION_AUDIO_MAX_BYTES`（默认 20971520）、`GENERATION_SUBMIT_STALE_MS`（默认 120000，无 providerTaskId 孤儿预占行转 `uncertain` 的超时阈值）、`GENERATION_DAILY_ABANDON_LIMIT`（默认 2，每日允许「放弃退回本地配额」的次数上限，按北京时间零点重置，0 表示关闭）。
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

`scripts/verify-db-migrations.mjs` 加载 `.env.local` / `.env`（不覆盖已存在的进程环境变量，因此可用 `$env:DATABASE_URL="..."; npm run db:verify` 指定目标库），执行 8 项检查：
1. `drizzle.__drizzle_migrations` 已应用记录覆盖磁盘全部迁移且 sha256 一致；
2. 7 张业务表全部存在；
3–7. `tracks`（10 个关键列）、`generation_jobs`（7 列）、`track_reports`（4 列）、`moderation_logs`（3 列）、`provider_circuit_breakers`（5 列）关键列齐全；
8. 在**必定回滚的事务**内跑游标排序键集 SQL 与 `int4` 上界（`2_147_483_647`）BPM 绑定冒烟。

本地便携 PostgreSQL 16.16（`127.0.0.1:55432/neon`）已执行 `0000`–`0005` 全量迁移并通过 8/8 校验；**部署库的迁移执行与 `db:verify` 需在具备部署 `DATABASE_URL` 的环境再跑一次确认**。

---

## 10. 代码审阅与运维注意事项（2026-12-31 复核）

以下按当前源码逐条复核，**已解决的问题不再列为现状缺陷**，保留项均附证据位置：

1. ~~AI 假生成 / MCP 空壳 / 通知默认文案 / 键盘监听重绑 / 熔断仅进程内~~ → **均已解决**（分别见 6.1、7.9、7.8、7.4、7.7）。
2. **`scripts/cleanup-demo.ts` 破坏性脚本仍在仓库中**：它会删除 migrations、业务目录并把首页/语言包/MCP 重置回脚手架模板（`package.json` 中虽无 `cleanup:demo` script，但直接 `bun scripts/cleanup-demo.ts` 仍可执行）。**不要执行**；后续可单独提 PR 删除。
3. **点赞计数非事务原子**：`toggleTrackLike`（`queries/tracks.ts`）先查再删/插 `track_likes`、再 `UPDATE tracks SET likes_count = likes_count ± 1`，未包裹在同一事务中。同一用户双击受 `(userId, trackId)` 唯一约束保护不会重复插入（重复 insert 会抛错而非静默加赞），但极端并发/异常中断下 `likesCount` 与明细行可能短暂漂移（读取时用 `Math.max(0, …)` 兜底）。社区未上线高并发点赞前属可接受技术债。
4. **导入音频 V1 不持久化**（明确设计取舍，PRD 后置）：`audioSource='imported'` 发布时 `audioStorageKey=null`，原音频只在浏览器会话 `audioSession` 内存中；换设备或刷新后其他人试玩走本地合成回退（与 AI 标识不混淆）。
5. **播放数无防刷**：`/api/tracks/[id]/play` 公开接口每次请求 `+1`，不去重不鉴权。
6. **5xx 建任务口径已拍板落地，并经 C 方案补齐补偿（2026-12-31）**：产品已拍板优先避免盲目二次建单重复付费。HTTP 5xx（`provider_unavailable`）在 `submitCreateTask` **不做自动重发建单**；若 5xx（含 `provider_unreachable`/`invalid_response`）响应中**带有合法 `task_id` 则直接抢救接管**为正常轮询任务（`recordSuccess` 清零熔断计数、只发 1 次建单请求、不占 `uncertain`）；仅未拿到 `task_id` 时才落 `uncertain`（`errorCode=PROVIDER_CREATE_UNCERTAIN`、`providerStatus=UNKNOWN`、`providerTaskId=null`、`errorMessage` 带 `[request_id: ...]` 前缀）。补偿机制：未拿到 `taskId` 的建单 `uncertain` 暂占当日配额（`countQuotaGenerationJobs` 仅排除 `failed`/`canceled`）但不占在途并发；前端对 `PROVIDER_CREATE_UNCERTAIN` 与 `PROVIDER_SUBMIT_INTERRUPTED` 隐藏「继续查询」，展示「放弃退回次数」（本地 `canceled` 释放配额，`GENERATION_DAILY_ABANDON_LIMIT` 默认每日 2 次，0 关闭）、「重试」（新 `clientRequestId` 由用户主动发起全新提交）与「改用本地合成」；放弃仅为本地配额账务释放，上游若已实际建单仍可能继续运行并扣费（文案已明示）。`PROVIDER_CREATE_UNCERTAIN` 禁止 `resume=1`（含历史脏行防御），时长重生成落 `uncertain` 也会清空残留 `providerTaskId`。5xx 未抢救成功仍计入共享熔断失败（默认连续 5 次打开熔断 5 分钟）。已知边界：孤儿 `uncertain` 依赖 `GENERATION_SUBMIT_STALE_MS` 兜底扫描。
7. **Eazo 内置存储 URL 特性**：`auto` 用 Eazo 内置存储时，`getSignedUrl` 返回的是平台持久 CDN URL（`publicUrl`），一旦外泄可被直接访问；V1 因音乐属可分享内容而接受该取舍，严格私有需切 S3 私有桶。
8. **成本估算非官方账单**：`costEstimate` 按常量 0.2 元/首（参考音频 0.4 元/首）估算，且失败预占/孤儿 `uncertain` 处理依赖 `GENERATION_SUBMIT_STALE_MS` 兜底；成本告警只做观测参考。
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
# 无 Bun 的 Node 环境跑全部非 timing、非 bun:test 单测（2026-12-31 实测 100/100 通过）
node --import tsx --test <各非 timing 且非 happyshrimp.test.ts 的 .test.ts 路径>
```

- 部署前（遵循 AGENTS.md）：必须保证 `bun run lint`、`bun run build` 通过，并在目标部署库执行迁移 + `npm run db:verify`。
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
