# AI 音乐生成：存储与数据库决策

> 日期：2026-12-31｜对应 PRD v1.2、迁移 `0002_ai_generation_jobs.sql`、`0003_ai_generation_workflow.sql`

## 决策

| 项 | 结论 |
|---|---|
| 对象存储 | 默认用 **Eazo 内置对象存储**（平台自带，不需要另购桶、AK/SK 或填连接地址）。保留 `AUDIO_STORAGE_*` S3 兼容适配器，作为严格私有桶的升级路径。 |
| 数据库 | 用 **Eazo 内置 PostgreSQL**（平台在部署环境注入 `DATABASE_URL`）。本地无 `DATABASE_URL` 时保持 `EAZO_LOCAL_PREVIEW_MOCK=1` 预览模式。 |
| 不采用的方案 | 现阶段不新开阿里云 OSS：需要额外创建私有桶和 RAM Key，且当前账户余额需优先留给百炼音乐生成。 |

## 存储驱动选择

`src/lib/music/audio-storage.ts` 的 `getAudioStorage()` 按以下顺序选择（`AUDIO_STORAGE_DRIVER` 默认 `auto`）：

1. `AUDIO_STORAGE_DRIVER=s3`：只用 S3 兼容私有桶；缺字段则视为未配置。
2. `AUDIO_STORAGE_DRIVER=eazo`：只用 Eazo 内置对象存储，要求有 `EAZO_APP_ID`。
3. `AUDIO_STORAGE_DRIVER=none`：关闭 AI 音频存储。
4. `auto`：
   - `AUDIO_STORAGE_ENDPOINT/REGION/BUCKET/ACCESS_KEY_ID/SECRET_ACCESS_KEY` 齐全 → S3 私有桶（优先）；
   - `EAZO_LOCAL_PREVIEW_MOCK=1` → 不启用（本地预览不会误调平台）；
   - 同时有 `EAZO_APP_ID` 与 `EAZO_PRIVATE_KEY` → Eazo 内置对象存储；
   - 否则未配置，创建 AI 任务时返回 `storage_not_configured`，不会调用付费生成。

Eazo 运行时只需要平台已有的 `EAZO_APP_ID`；API 基地址取 `EAZO_PLATFORM_API_BASE` / `EAZO_API_BASE` / `NEXT_PUBLIC_EAZO_API_BASE`，默认 `https://eazo.ai`。

## Eazo 存储读写流程

- 上传（生成成功后）：`POST {apiBase}/api/open/storage-credentials`，请求体 `{ appId, path }`，其中 `path = generation/<jobId>/audio.<mp3|wav>`；拿到 `uploadUrl` 后带 `Content-Type` PUT 音频字节。
- 数据库保存：`generation_jobs.audio_storage_key` / `tracks.audio_storage_key` 只保存相对路径 `generation/<jobId>/audio.<format>`（播放真相源）。
- 播放：试听接口 `GET /api/generations/:id/audio-url` 或作品页 `/play/[id]` 在通过登录/归属校验后，由服务端即时调用 `storage.getSignedUrl(key)` 换取 Eazo 返回的 `publicUrl`；该 URL 不写库、不返回给未授权用户。
- 平台限制：Eazo 内置存储返回的是持久 CDN URL，复制出去可能被公开访问，平台文档明确提醒“不要把 URL 本身当授权”。音乐预览/作品属于可分享内容，V1 接受此限制；若后续需要严格私有 ACL 或短时签名 URL，填入 `AUDIO_STORAGE_*`（如阿里云 OSS 的 S3 兼容 Endpoint `https://s3.oss-{region}.aliyuncs.com`，`AUDIO_STORAGE_FORCE_PATH_STYLE=false`）即可切换，业务代码不变。

## 数据库与迁移

- 表结构与迁移：`src/lib/db/schema/generation-jobs.ts`、`tracks.ts` 扩展、`src/lib/db/migrations/0002_ai_generation_jobs.sql`、`0003_ai_generation_workflow.sql`（`generation_jobs` 新增 `lyrics` / `timed_lyrics` / `duration_retry_count` / `result_acknowledged_at`，`tracks` 新增 `lyrics` / `timed_lyrics`）。
- 迁移脚本会依次读取 `.env.local`、`.env`，也直接读取进程环境变量（部署环境由平台注入 `DATABASE_URL`）。
- 执行命令（二选一）：
  - `bun run db:migrate`
  - `npm run db:migrate:node`（等价于 `node --import tsx src/lib/db/migrate.ts`）
- 本地当前状态（2026-12-31 更新）：已在本机装好便携版 PostgreSQL 16.16（`%LOCALAPPDATA%\neon-pg`，`127.0.0.1:55432/neon`），`.env.local` 已写入对应 `DATABASE_URL`；`0002` / `0003` / `0004` 已在该本地库执行成功（`npm run db:migrate:node`）。`.env.local` 仍保留 `EAZO_LOCAL_PREVIEW_MOCK=1` 用于无登录预览，做真实库 API 验证时临时以环境变量 `EAZO_LOCAL_PREVIEW_MOCK=0` 启动。部署到 Eazo 后仍需在有平台 `DATABASE_URL` 的运行时执行迁移命令（或在发布流程里执行），确认 `generation_jobs` 表与 `tracks` 新列存在后再开启 AI 生成。

## 成本控制（只告警，不拦截）

- 开发闸门：`getHappyShrimpConfig` 在 `NODE_ENV=development` 或 `EAZO_LOCAL_PREVIEW_MOCK=1` 时默认抛出 `disabled`（接口返回 503 `provider_disabled`），不会调用百炼；确需在本地真实调用时显式设置 `HAPPYSHRIMP_ALLOW_DEV_CALLS=1`。生产 / 测试 / 裸脚本（未设 `NODE_ENV`）不受影响。建议 dev / staging / prod 使用独立百炼 workspace 或子账号 key，dev key 保持低余额。
- 轮询退避与可见性暂停：客户端轮询间隔 2s → 4s → 8s → 10s（封顶），`document.hidden` 时停止计时，重新可见立即刷新一次；失败重试仍为 3s（`src/lib/music/poll-schedule.ts`、`studio.tsx`）。
- 签名 URL 缓存：`GenerationService.getAudioUrl` 经 `SignedUrlCache` 在进程内缓存 5 分钟（短于 15 分钟签名 TTL，到期前 60s 安全余量），同 key 并发请求合并为一次 `getSignedUrl`（`src/lib/music/signed-url-cache.ts`）。
- 成本告警：`GENERATION_DAILY_BUDGET_CNY`（默认 50，仅作阈值参考，不拦截请求）× `GENERATION_COST_ALERT_RATIO`（默认 0.8）= 日成本提醒线；估算值取 `generation_jobs.cost_estimate` 之和（0.2 元/首，来自 `src/lib/music/happyshrimp.ts` 常量，不是官方账单）。
  - `daily_cost_threshold`：当日（Asia/Shanghai）累计估算成本达到提醒线，每日去重一次。
  - `daily_cost_digest`：`GET /api/internal/cost-digest` 每日汇总，`vercel.json` cron `55 15 * * *`（UTC，即上海 23:55），需 `Authorization: Bearer $CRON_SECRET`。
  - `provider_insufficient_balance`：创建或查询阶段遇到余额不足（`critical`，同上海自然日去重）。
  - `finalize_retry_spike` / `poll_failure_spike`：单任务连续下载/上传失败达到 `GENERATION_FINALIZE_RETRY_ALERT_THRESHOLD`（默认 3）或连续查询失败达到 `GENERATION_POLL_FAILURE_THRESHOLD`。
  - 输出：stdout `[cost-alert] <type> {json}`；配置 `COST_ALERT_WEBHOOK_URL` 时额外 POST JSON（5s 超时，失败静默，不影响生成流程）。
- P1 成本与稳定性护栏已落地（单用户在途并发上限、供应商熔断、存储/下载失败重试上限、create 重试退避，见下一节）；仍待确认/未实施：全站硬预算拦截（已确认只告警不做）、5xx `provider_unavailable` 自动重试一次的重复计费口径（现状保留，待产品拍板）。

## P1 成本与稳定性护栏（2026-12-31）

- **单用户在途并发上限**：`GENERATION_MAX_ACTIVE_PER_USER`（默认 2）。`reserveGenerationJob` 在同一 `pg_advisory_xact_lock` 事务里，先查 `clientRequestId` 重放（`reused`）、再查当日配额（`limit_reached`）、再统计该用户 `queued` / `generating` 行数，达到上限返回 `too_many_active`；`GenerationService.createJob` 映射为 HTTP 429 `too_many_active_jobs`（不插入任务、不扣配额、不调用供应商）；用户在途任务完成/失败/取消后自动释放名额；`GET /api/generations/quota` 结构不变。客户端 i18n 文案 `create.genError.too_many_active_jobs`（中英文）。
- **create 重试退避**：可重试的 create 失败（仅 `rate_limited`、`provider_unavailable`，最多 `HAPPYSHRIMP_MAX_ATTEMPTS=2` 次）之间等待 `createRetryDelayMs(attempt, GENERATION_CREATE_RETRY_BASE_DELAY_MS)`（默认 500ms，指数增长、封顶 60s，设 0 可关闭）；`invalid_request` 等不可重试错误不等待；若失败已触发熔断，本次不再继续第二次尝试。**5xx 口径暂未改变**：HTTP 5xx 仍按 `provider_unavailable` 自动重试一次（可能重复计费），`provider_unreachable` / `invalid_response` 仍直接 `uncertain` 不重试，待产品确认是否把 5xx 也改成不自动重试。
- **供应商熔断**：`src/lib/music/provider-circuit-breaker.ts`（`ProviderCircuitBreaker`，进程内状态机）：连续 `GENERATION_BREAKER_FAILURE_THRESHOLD`（默认 5）次供应商级 create 失败（`provider_unavailable` / `provider_unreachable` / `rate_limited`）后打开熔断 `GENERATION_BREAKER_COOLDOWN_MS`（默认 300000ms = 5 分钟）；打开期间 `submitCreateTask` 不调用供应商，`createJob` 返回 `failed` 任务（`errorCode=provider_circuit_open`、`attemptCount=0`、不消耗配额），时长重试的替换建任务遇到熔断同样直接失败；冷却结束后只放行一个半开探测，成功关闭并清零失败计数，失败重新打开一个冷却周期。`invalid_request` / `invalid_api_key` / `provider_forbidden` / `insufficient_balance` 等“供应商已应答”的错误不计入熔断。`generation-runtime.ts` 在模块级按阈值+冷却共享同一熔断器，避免每次请求新建 `GenerationService` 导致熔断失效。**边界**：仅进程内生效，多实例/Serverless 冷启动各自独立（未做数据库/Redis 共享熔断）；客户端 i18n `create.genError.provider_circuit_open`；重试结果映射到已有 `create.genError.*` 文案。
- **存储/下载失败重试上限**：`GENERATION_FINALIZE_MAX_ATTEMPTS`（默认 5，建议 ≥ `GENERATION_FINALIZE_RETRY_ALERT_THRESHOLD`）。`recordTransientAudioFailure` 只累计 `providerStatus=SUCCEEDED` 之后的连续收尾失败；未达上限保持 `generating` 继续重试（不重复付费，`finalize_retry_spike` 仍在 `GENERATION_FINALIZE_RETRY_ALERT_THRESHOLD` 触发一次），达到上限则任务置 `failed`、`errorCode` 为 `AUDIO_STORAGE_FAILED_EXHAUSTED` / `AUDIO_DOWNLOAD_FAILED_EXHAUSTED`、写 `completedAt`、释放当日配额并触发一次 `generation_finished` 通知；失败后不再被 sweeper 扫描。新增同名中英文 i18n 文案。
- **验证**：`npx tsx --test ...` 全量非 timing 回归 **88/88 通过**（新增 `src/lib/music/provider-circuit-breaker.test.ts` 4 项；`generation-service.test.ts` 新增 6 项：默认在途并发上限、create 退避、5xx 仍重试一次、退避公式、熔断打开/半开探测/恢复、收尾重试上限；`generation-workflow.test.ts` 新增并发在途上限 1 项，原有并发配额测试显式把 `maxActivePerUser` 提高到 5 以继续专测日配额）；`npx --no-install tsc --noEmit`、`npx --no-install eslint .`、`npx --no-install next build` 通过。**本地真实 PostgreSQL 16.16 验证**（`reserveGenerationJob` 直调，临时脚本已删除、测试用户与任务已清理）：首单/次单 `reserved`、第三单 `too_many_active` 且仅 2 行、达到上限时 `clientRequestId` 重放仍 `reused`、一单置 `failed` 后释放名额可再建、日配额先于在途上限检查（`limit_reached`）、5 个并发事务 `reserve` 得到 2 `reserved` + 3 `too_many_active` 且恰好 2 行（同时实测了原来未验证的 SQL 级并发互斥）。仍未验证：真实 Eazo 登录态下新错误文案展示、多实例部署下熔断的跨实例行为（当前设计即进程内）。

## P0 后端补齐（2026-12-31）

对应设计问答里已确认、但此前未落地的服务端切片（迁移 `0003_ai_generation_workflow.sql` + 服务层/路由/定时任务 + 单测）：

- **原子配额预占**：`POST /api/generations` 先在 `db.transaction` 内用 `pg_advisory_xact_lock(hashtextextended(userId, 0))` 按用户串行化，检查当日配额（Asia/Shanghai，排除 failed/canceled）后插入 `generation_jobs` 预占行（`status=queued`、`provider_task_id NULL`），再发起付费建任务；并发请求不会超过每日上限，`clientRequestId` 重复直接返回已有任务。建任务确定性失败 → 行变 `failed` 释放配额；`provider_unreachable` / `invalid_response` → `uncertain`（计配额）。预占后超 `GENERATION_SUBMIT_STALE_MS`（默认 120s）仍无 `provider_task_id` 的孤儿行由收尾任务置为 `uncertain`（`PROVIDER_SUBMIT_INTERRUPTED`），不自动重建。
- **后台收尾 sweeper**：`GenerationService.sweepActiveJobs()` 顺序推进 `queued` / `generating` 任务（单批 `GENERATION_SWEEP_BATCH_SIZE`，默认 20；单个任务异常只计入 `errors` 不中断批次）。触发入口：
  - `GET /api/internal/generation-sweep`（`Authorization: Bearer $CRON_SECRET`，`vercel.json` cron `*/2 * * * *`；若部署方不支持亚日级 cron，把该 schedule 改为每日并依赖下面的请求后兜底）。
  - 生成相关路由（`POST /api/generations`、`GET /api/generations/[id]`、`GET /api/generations/quota`）成功后通过 Next `after()` 调 `runThrottledGenerationSweep()`：每个服务实例至少间隔 `GENERATION_SWEEP_MIN_INTERVAL_MS`（默认 60s）且不并发，失败不抛出。
- **应用内完成提醒 + notifyUser 端口**：任务从 `queued`/`generating` 进入终态（`succeeded` / `failed` / `canceled`）时调用 `src/lib/notifications/user-notifier.ts` 的 `notifyUser(userId, payload)`（V1 仅结构化日志 `[user-notify] generation_finished`，调用失败被吞掉不影响生成）。`GET /api/generations/pending`（需登录，`limit` 默认 20、上限 50）返回本人已完成且 `result_acknowledged_at IS NULL` 的任务；`POST /api/generations/ack` `{ jobIds: uuid[] }` 只标记本人已完成行（返回 `acknowledged`），可重复调用。客户端 helper 见 `src/lib/api/generations.ts` 的 `fetchPendingGenerations` / `acknowledgeGenerations`。**Studio 完成提醒 UI**：`src/components/create/pending-generations-banner.tsx` 挂在创作页顶部（`data-el="pending-generations-banner"`），进入创作页和切回前台时拉取 pending，最多列出 3 条（提示词、已生成/未完成、`查看结果` 回填结果或错误面板、`知道了` 批量 ack）；Studio 内轮询到终态（含失败/取消）时也会立即 ack 并从提醒里移除。
- **分时歌词（落库、透传与播放页滚动）**：成功收尾时用 `src/lib/music/lyrics.ts` 防御式清洗 provider 的 `lyrics` / `timedLyrics`（空/非数组/坏时间行丢弃，按 `startMs` 排序，最多 200 行，文本上限 8000 / 500 字），异常结构降级为 `null` 不让任务失败；`generation_jobs` 保存并在公开任务 JSON（含 pending）返回 `lyrics` / `timedLyrics`；发布 `POST /api/tracks` 时复制到 `tracks.lyrics` / `tracks.timed_lyrics`。**播放页滚动**：`RhythmGame` 在 HUD 下方渲染 `src/components/rhythm/lyrics-ticker.tsx`（`data-el="lyrics-ticker"`），演出中用自己的 rAF 读 `engine.songTime()` 并用 `findActiveLyricIndex`（`src/lib/music/lyrics.ts`，`startMs <= t < endMs`，间奏返回 -1 隐藏）只在行切换时重渲染；正式播放页直接读 `tracks.timed_lyrics`，`/play/preview` 仅带 `generationJobId` 时额外 `fetchGeneration(jobId)` 补拉一次（失败静默，不阻塞演出）。
- **取链降级**：`/play/[id]` 改由 `src/lib/music/playback.ts` 的 `resolveTrackPlayback()` 解析音频：非 AI 轨原样；AI 轨无 `audioStorageKey`、未配置存储或 `getSignedUrl` 抛错时保留 `audioSource="ai"`（保留 AI 标识）但返回 `audioUrl=null`、`audioFallback=true`（降级原因 `missing_storage_key` / `storage_not_configured` / `signed_url_failed`，后者在服务端 `console.warn` 一条）。`RhythmGame` 收到 `audioFallback` 直接 `loadSynth(bpm, chartSeed)`；未标记但客户端取链（`audioUrl` 缺失或 `fetchGenerationAudioUrl` 失败）或 `loadAudioUrl` 失败时同样回退本地合成，并提示 `play.localFallback`（"AI 音轨暂不可用，已改用本地合成试玩"，开始前浮层同步显示 `data-el="audio-fallback-note"`），不再进入音轨加载失败页。
- **时长/可解码校验自动重试一次（PRD US-1）**：收尾下载后若格式无法识别（`AUDIO_FORMAT_UNSUPPORTED`）、时长无法确定（`AUDIO_INVALID`）或时长不在 45–60s（`AUDIO_DURATION_OUT_OF_RANGE`），第一次会以同一 job 重新向百炼提交 1 个新任务（`duration_retry_count=1`、`attempt_count += 1`、`cost_estimate += 0.2`、保留被拒音频的 `actual_duration_ms`，不额外扣用户配额），第二次仍不通过才 `failed` 并释放配额；重试建任务遇到 `uncertain` 同样按 `uncertain` 处理。不重试的场景：空文件、超大小限制、下载/上传瞬时失败（继续轮询原音频，不重复付费；连续失败达到 `GENERATION_FINALIZE_MAX_ATTEMPTS` 后任务失败并释放配额，见 P1 节）。
- **验证**：`npx tsx --test src/lib/music/generation-service.test.ts src/lib/music/generation-workflow.test.ts src/lib/music/sweep-scheduler.test.ts src/lib/music/lyrics.test.ts src/lib/music/playback.test.ts src/lib/music/audio-duration.test.ts src/lib/music/audio-storage.test.ts src/lib/music/cost-monitor.test.ts src/lib/music/signed-url-cache.test.ts src/lib/music/poll-schedule.test.ts src/lib/music/happyshrimp-dev-gate.test.ts`（62 项全绿，含 `findActiveLyricIndex` 与 `resolveTrackPlayback` 降级分支）；`npx tsc --noEmit`、`npx eslint .`、`npx next build` 通过。`0002`–`0004` 迁移已于 2026-12-31 在本机便携版 PostgreSQL 16.16 上执行成功（`generation_jobs` 表与 `tracks` 新列已建出）；`reserveGenerationJob` 的 SQL 级并发互斥仍未做并发实测；Studio 完成提醒横幅与歌词滚动条仍未在真实登录态窗口走查。
