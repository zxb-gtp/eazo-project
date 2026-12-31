# AI 音乐生成：存储与数据库决策

> 日期：2026-12-31｜对应 PRD v1.2、迁移 `0002_ai_generation_jobs.sql`、`0003_ai_generation_workflow.sql`（另有治理 `0004` 与共享熔断 `0005`）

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

- 表结构与迁移：`src/lib/db/schema/generation-jobs.ts`、`tracks.ts` 扩展、`src/lib/db/migrations/0002_ai_generation_jobs.sql`、`0003_ai_generation_workflow.sql`（`generation_jobs` 新增 `lyrics` / `timed_lyrics` / `duration_retry_count` / `result_acknowledged_at`，`tracks` 新增 `lyrics` / `timed_lyrics`）；后续迁移 `0004_track_moderation.sql`（下架与举报治理）、`0005_provider_circuit_breaker.sql`（跨实例熔断状态表 `provider_circuit_breakers`）。
- 迁移脚本会依次读取 `.env.local`、`.env`，也直接读取进程环境变量（dotenv 默认不覆盖已存在的进程 env，因此部署环境注入的 `DATABASE_URL` 优先生效）。
- 执行与核验命令：
  - 迁移：`bun run db:migrate` 或 `npm run db:migrate:node`（等价于 `node --import tsx src/lib/db/migrate.ts`，适合无 Bun 环境）。
  - 核验：`npm run db:verify`（`node scripts/verify-db-migrations.mjs`）。只执行 SELECT，冒烟 SQL 在必定回滚的事务内运行，不打印密码（只打印 `host:port/database`）。8 项检查：迁移 sha256 与 `drizzle.__drizzle_migrations` 一致（覆盖磁盘全部迁移）、7 张业务表存在、`tracks`/`generation_jobs`/`track_reports`/`moderation_logs`/`provider_circuit_breakers` 关键列齐全、键集排序与 BPM `int4` 上界绑定冒烟。也可显式指定目标库：`$env:DATABASE_URL="postgresql://..."; npm run db:verify`（PowerShell）。
- 本地当前状态（2026-12-31 更新）：本机便携版 PostgreSQL 16.16（`%LOCALAPPDATA%\neon-pg`，`127.0.0.1:55432/neon`）已应用 **`0000`–`0005` 全部 6 个迁移**，`npm run db:verify` **8/8 通过**；`.env.local` 保留 `EAZO_LOCAL_PREVIEW_MOCK=1` 供无登录预览，真实库 API 验证以进程环境 `EAZO_LOCAL_PREVIEW_MOCK=0` 覆盖启动（不改文件）。
- **部署库状态（未完成，外部条件待满足）**：本机没有部署环境的 `DATABASE_URL`，尚未在部署库执行迁移与 `db:verify`。上线前必须在注入了部署 `DATABASE_URL` 的环境执行 `bun run db:migrate`（或 `npm run db:migrate:node`）+ `npm run db:verify`，确认 7 张表与 `provider_circuit_breakers` 等列就绪后再开放 AI 生成与共享熔断。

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
- P1 成本与稳定性护栏已落地（单用户在途并发上限、**跨实例共享**供应商熔断、存储/下载失败重试上限、create 重试退避仅对 429 生效、HTTP 5xx 转 `uncertain` 不自动重试以防重复计费，见下一节）。已明确不做：全站硬预算拦截（用户拍板只告警不拦截）。

## P1 成本与稳定性护栏（2026-12-31）

- **单用户在途并发上限**：`GENERATION_MAX_ACTIVE_PER_USER`（默认 2）。`reserveGenerationJob` 在同一 `pg_advisory_xact_lock` 事务里，先查 `clientRequestId` 重放（`reused`）、再查当日配额（`limit_reached`）、再统计该用户 `queued` / `generating` 行数，达到上限返回 `too_many_active`；`GenerationService.createJob` 映射为 HTTP 429 `too_many_active_jobs`（不插入任务、不扣配额、不调用供应商）；用户在途任务完成/失败/取消后自动释放名额；`GET /api/generations/quota` 结构不变。客户端 i18n 文案 `create.genError.too_many_active_jobs`（中英文）。
- **create 重试退避与 5xx 不自动重试**：自动重试仅限 `rate_limited`（最多 `HAPPYSHRIMP_MAX_ATTEMPTS=2` 次），两次之间等待 `createRetryDelayMs(attempt, GENERATION_CREATE_RETRY_BASE_DELAY_MS)`（默认 500ms，指数增长、封顶 60s，设 0 可关闭）；`invalid_request` 等不可重试错误不等待；若失败已触发熔断，本次不再继续第二次尝试。**HTTP 5xx（`provider_unavailable`）、网络不可达 `provider_unreachable`、响应解析异常 `invalid_response` 一律不自动重试，直接落 `uncertain`**（`errorCode=PROVIDER_CREATE_UNCERTAIN`、`providerStatus=UNKNOWN`、`providerTaskId=null`、`completedAt=null`、`attemptCount=实际尝试次数`；时长重生成分支的 `attemptCount` 为累加），由 `isUncertainCreateError` 与 `isRetryableCreateError` 两个谓词分别控制（`isProviderCircuitFailure` 保持不变，5xx 仍计入熔断失败）。前端对 `PROVIDER_CREATE_UNCERTAIN` 隐藏「继续查询」、展示「重试」（生成新 `clientRequestId` 手动重提）与「改用本地合成」，文案提示「未确认是否已接单、未自动重试以免重复扣费、暂占今日额度」；有 `providerTaskId` 的其他 `uncertain`（如查询阶段 `PROVIDER_QUERY_FAILED`）仍显示「继续查询」且不显示普通重试。
- **供应商熔断（已升级为跨实例共享，不再是纯进程内）**：
  - 抽象与实现：`src/lib/music/provider-circuit-breaker.ts` 定义 `CircuitBreaker` 接口（`isBlocked` / `tryAcquire` / `recordFailure` / `recordSuccess`，返回 `Awaitable`）、同步内存实现 `ProviderCircuitBreaker`（兜底与测试用）和异步 `PostgresCircuitBreaker`（委托 `CircuitBreakerStore` 端口）。数据库实现在 `src/lib/db/queries/provider-circuit-breaker.ts`（`drizzleCircuitBreakerStore`），表为 `provider_circuit_breakers`（迁移 `0005`，6 列：`provider` PK、`state`(`closed`/`open`/`half_open`)、`consecutive_failures`、`opened_until`、`probe_expires_at`、`updated_at`）。
  - 规则不变：连续 `GENERATION_BREAKER_FAILURE_THRESHOLD`（默认 5）次供应商级 create 失败（`provider_unavailable` / `provider_unreachable` / `rate_limited`）打开熔断 `GENERATION_BREAKER_COOLDOWN_MS`（默认 300000ms = 5 分钟）；打开期间 `submitCreateTask` 不调用供应商，任务直接落 `failed`（`errorCode=provider_circuit_open`、`attemptCount=0`、`costEstimate=0`、不消耗当日配额），时长重试的替换建任务遇到熔断同样直接失败；`invalid_request` / `invalid_api_key` / `provider_forbidden` / `insufficient_balance` 等“供应商已应答”的错误不计入熔断（本次百炼真实重调返回余额不足即未计入熔断）。
  - **跨实例一致性与半开租约**：`drizzleCircuitBreakerStore` 在事务内通过 `pg_advisory_xact_lock` 按 `provider` 串行化 `tryAcquire` / `recordFailure` / `recordSuccess` 状态迁移，因此**所有连同一数据库的服务实例共享同一熔断开关**。冷却结束后只允许 1 个实例拿到半开探测权（DB 状态置 `half_open` 并写入 `probe_expires_at` 租约，默认 `max(cooldownMs, 90_000)`ms，探测进程崩溃时租约到期后其他实例可接管，不会永久卡死）；探测成功 `closed` 清零计数，失败重新 `open` 一个冷却周期。`isBlocked` 为只读查询。
  - **装配与降级**：`generation-runtime.ts` 的 `getSharedProviderBreaker` 按 `${threshold}:${cooldown}` 为 key 在模块级缓存无状态 `PostgresCircuitBreaker`（注入 `drizzleCircuitBreakerStore`），多请求共享。若 breaker store 因数据库异常抛错，捕获后 `console.warn` 并降级到**当前进程内存熔断器**继续工作，不因熔断存储故障中断生成主流程（降级期间跨实例一致性退化为进程内）。
  - 客户端 i18n `create.genError.provider_circuit_open`（中英文），重试结果映射到已有 `create.genError.*` 文案。
- **存储/下载失败重试上限**：`GENERATION_FINALIZE_MAX_ATTEMPTS`（默认 5，建议 ≥ `GENERATION_FINALIZE_RETRY_ALERT_THRESHOLD`）。`recordTransientAudioFailure` 只累计 `providerStatus=SUCCEEDED` 之后的连续收尾失败（复用 `consecutive_poll_failures` 列计数）；未达上限保持 `generating` 继续重试（不重复付费，`finalize_retry_spike` 仍在 `GENERATION_FINALIZE_RETRY_ALERT_THRESHOLD` 触发一次），达到上限则任务置 `failed`、`errorCode` 为 `AUDIO_STORAGE_FAILED_EXHAUSTED` / `AUDIO_DOWNLOAD_FAILED_EXHAUSTED`、写 `completedAt`、释放当日配额并触发一次 `generation_finished` 通知；失败后不再被 sweeper 扫描。同名中英文 i18n 文案已落地。
- **验证（更新至 2026-12-31 本轮实测）**：
  - 单测：`provider-circuit-breaker.test.ts` **7 项全过**（原 4 项内存状态机测试 + 新增共享/降级/租约相关测试）；全量非 timing、非 `bun:test` `.test.ts` 回归 **100/100 通过**（含 ③ 落地后 `generation-service.test.ts` 21 项）（`node --import tsx --test ...`，排除 `happyshrimp.test.ts` 与 `locale-sync-effect.test.tsx` 两个 `bun:test` 文件及 timing 测试，本机无 Bun）；`npx tsc --noEmit`（0 错）、`npx eslint .`（0 错）、`npx next build`（通过）。
  - **跨进程/跨实例真实 PostgreSQL 验证**（非同一进程内存状态，测试后已清理现场）：3 个独立 OS 子进程分别记录供应商失败后，第 4 个全新进程 `isBlocked` 立即读到 `true`（状态经 DB 跨进程共享）；冷却到期后并发启动 8 个独立 OS 进程同时 `tryAcquire`，恰好 **1 个 ACQUIRED、7 个 DENIED**（`pg_advisory_xact_lock` 串行化 + 半开租约生效）；探测失败重新打开、探测成功关闭同样对其他新进程立即可见。
  - `reserveGenerationJob` SQL 级并发互斥此前已实测通过：5 个并发事务得到 2 `reserved` + 3 `too_many_active` 且恰好 2 行（在途上限并发互斥已验证，见下方修正）。
  - **新错误文案界面走查（已在本机真实登录态链路下完成，口径说明见下节）**：`too_many_active_jobs`、`provider_circuit_open`、`AUDIO_DOWNLOAD_FAILED_EXHAUSTED`、`AUDIO_STORAGE_FAILED_EXHAUSTED` 4 个文案在中英双语下逐字精确匹配、按钮可点、ack 落库与「不扣次数」配额行为均已实测通过；走查中顺带发现并修复了 Studio 报错面板被底部「先生成歌曲」提示叠压的 UI bug。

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
- **验证**：`npx tsx --test src/lib/music/generation-service.test.ts src/lib/music/generation-workflow.test.ts src/lib/music/sweep-scheduler.test.ts src/lib/music/lyrics.test.ts src/lib/music/playback.test.ts src/lib/music/audio-duration.test.ts src/lib/music/audio-storage.test.ts src/lib/music/cost-monitor.test.ts src/lib/music/signed-url-cache.test.ts src/lib/music/poll-schedule.test.ts src/lib/music/happyshrimp-dev-gate.test.ts`（62 项全绿，含 `findActiveLyricIndex` 与 `resolveTrackPlayback` 降级分支）；`npx tsc --noEmit`、`npx eslint .`、`npx next build` 通过。`0002`–`0004` 迁移已于 2026-12-31 在本机便携版 PostgreSQL 16.16 上执行成功（后续 `0005` 亦已应用，`npm run db:verify` 8/8 通过）。
- **P0 验证边界更新（2026-12-31）**：`reserveGenerationJob` 的 SQL 级并发互斥**已实测通过**（5 并发事务 2 `reserved` + 3 `too_many_active` 且恰 2 行）；Studio 完成提醒横幅（`pending-generations-banner`）的打开、查看结果、回填错误面板、`ack` 落库移除已在下方真实库端到端走查中覆盖通过；`uncertain` 的「继续查询」（`resume=1`）分支本轮未专门在浏览器复测；**歌词滚动条（`lyrics-ticker`）仍未在浏览器窗口走查**（仅有 `findActiveLyricIndex` 单测覆盖）。

## V1 收尾验证与剩余项（2026-12-31 补充）

### 已完成的实测

1. **真实百炼重调（已发起 1 次，卡账户余额）**：临时进程环境设 `HAPPYSHRIMP_ALLOW_DEV_CALLS=1`、`EAZO_LOCAL_PREVIEW_MOCK=0`，用 `.env.local` 的真实 `DASHSCOPE_API_KEY` 与 `HAPPYSHRIMP_WORKSPACE_ID` 构造真实 `createHappyShrimpClient`，发起 1 次纯音乐（赛博朋克 synthwave、128 BPM、约 50s）`createTask`：**716ms 返回 HTTP 400**，`code: "insufficient_balance"`、`providerCode: "INSUFFICIENT_BALANCE_FOR_POSTPAY_ORDER"`、`retryable: false`。
   - 结论：百炼北京 endpoint 网络可达、API Key 与 Workspace 鉴权通过；当前阻塞为**阿里云百炼账户可用余额不足**（非代码 bug）。
   - 未发生扣费、未重试、未计入熔断失败计数；探针临时脚本已删除。
   - 待账户充值后需补跑完整链路：建任务 → 轮询 SUCCEEDED → 音频下载 → 45–60s 时长/格式校验（及不达标自动重生成 1 次分支）→ 上传存储 → 试听取链 → 发布与 AI 音轨游玩。
2. **新错误文案真实界面走查（6/6 场景通过）**：
   - 环境：`next build` + `next start -p 3100` 连真实本地 PG，进程 env 覆盖 `EAZO_LOCAL_PREVIEW_MOCK=0`，存储驱动临时指 `s3`（dummy 配置使 `getAudioStorage` 非 null），百炼 key 故意置无效占位 `wt-no-paid-calls-allowed`（物理阻断测试期间任何意外真实百炼付费调用）。测试数据、临时脚本、测试密钥、Edge profile 与截图目录在走查后已全部清理（清理后各业务表计数 0，3100/9333 端口无残留监听），`.env.local` 未改动。
   - 登录态口径：本机临时生成 secp256k1 测试密钥对作为 `EAZO_PRIVATE_KEY`，用与 `@eazo/sdk` 完全一致的 ECIES 格式（secp256k1 ECDH 共享密钥 SHA256 → AES-256-CBC 包裹 32B 密钥 → AES-256-GCM 加密 user payload）加密 session，走真实 `@eazo/sdk` `bootstrapWeb`（`/api/user/profile` 200 且 upsert `users`）与服务端 `requireAuth`。**即加解密与鉴权代码链路全真，但密钥非 Eazo 线上平台签发私钥**；线上正式环境建议再用平台真实 session 抽查一次。
   - 各场景结果：
     - `too_many_active_jobs`：造 2 个在途任务后点生成 → HTTP 429/`too_many_active_jobs`（本轮实测响应体含 `{ok:false, error:"too_many_active_jobs", message:"Too many generations in progress for this user"}`），zh 精确显示「你还有 AI 歌曲在生成中，等它完成后再试」、en 精确显示 `"You already have AI songs in progress. Wait for one to finish before starting another"`；显示「重试」「改用本地合成」，点本地合成后错误面板消失。
     - `provider_circuit_open`：真实 DB `provider_circuit_breakers` 行置 `open` 后点生成 → 短路在调百炼之前：新任务 `status='failed'`、`errorCode='provider_circuit_open'`、`attemptCount=0`、`providerTaskId=null`、`costEstimate=0`；`GET /api/generations/quota` 的 `used` 保持 0（不扣配额）；zh「AI 生成服务暂时不可用，请稍后再试或先用本地合成」、en `"AI generation is temporarily unavailable. Try again later or use local synth"` 逐字匹配。
     - `AUDIO_DOWNLOAD_FAILED_EXHAUSTED` / `AUDIO_STORAGE_FAILED_EXHAUSTED`：通过真实 `GenerationService` + 真实 Drizzle store + stub provider（PENDING→SUCCEEDED）+ 受控 `fetchAudio`/storage 故障与受控时钟推进到收尾重试耗尽（`status='failed'`、`resultAcknowledgedAt=null`）共 4 个任务，在创作页顶部完成提醒横幅逐条点击回填：中英文下两种 `*_EXHAUSTED` 主标题文案逐字匹配，点「查看结果」后异步 `POST /api/generations/ack` 将 4 行 `result_acknowledged_at` 全部写为非空、横幅从 DOM 消失，`quota.used` 为 0（实证「本次不扣次数」）。注意横幅一次最多渲染 3 行（`MAX_VISIBLE=3`），第 4 条在前序移除后才出现。
   - **走查发现并修复的 UI bug**（`src/components/create/studio.tsx`）：底部悬浮操作栏内 `studio-publish-hint`（「先生成歌曲」）原先仅判断 `!pending` 就渲染，纯文字无底色，正好叠压在错误面板的「改用本地合成」按钮上；修复为 `!pending && genState !== "error"` 才渲染并加 `pointer-events-none`，同时在 `genState === "error" && jobError` 时 `setTimeout(50ms)` 自动把 `[data-el="generation-error"]` `scrollIntoView({ block: "center" })`（带清理，无 setState）。重跑 build 后 6/6 场景复测通过，所有截图中 `generation-retry` / `fallback-local` 均完整可见且通过 `elementFromPoint` 中心命中测试（无遮挡）。
3. **③ 5xx 建任务转 `uncertain` 不自动重试（2026-12-31 已拍板并落地，单测 + 生产端到端实测通过）**：
   - 拍板结论：用户明确选择「HTTP 5xx 转 `uncertain`、不自动重试」，优先避免供应商可能已接单时盲目二次建单重复付费；接受代价为该 `uncertain` 暂占当日配额、无 `providerTaskId` 时不能自动续查、由用户手动决定是否重试。
   - 实现：`generation-service.ts` 的 `isUncertainCreateError` 纳入 `provider_unavailable`，`isRetryableCreateError` 收窄为仅 `error.retryable && error.code === "rate_limited"`（`happyshrimp.ts` 与 `isProviderCircuitFailure` 未改动，5xx 仍计熔断失败）；`studio.tsx` 以 `isUnconfirmedSubmission = currentJob?.status === "uncertain" && jobError?.code === "PROVIDER_CREATE_UNCERTAIN"` 区分无 taskId 的建单 `uncertain` 与有 taskId 的可续查 `uncertain`；中英文 `create.genError.PROVIDER_CREATE_UNCERTAIN` 文案同步更新。
   - 单测证明（先红后绿）：在旧实现上先写入 2 个新契约测试跑出预期失败（`pass 19 / fail 2`，5xx 仍调 2 次返回 `failed` 而非 `uncertain`）；改生产代码后 `generation-service.test.ts` **21/21** 通过（含：5xx 单次尝试落 `uncertain`/`attemptCount=1` 且 429 仍退避重试、5xx 计入熔断达阈值打开后不调用上游且熔断任务 `failed` 不占配额、连续 5 次 5xx 后第 6 次被熔断拦截）。全量非 timing、非 `bun:test` `.test.ts` **100/100 通过**；`npx tsc --noEmit`、`npx eslint .`、`npm run build` 全 0 通过；本地库 `npm run db:verify` **8/8** 通过。
   - 生产端到端实测（真实 `next build` + `next start` 连真实本地 PG，无头 Edge CDP 移动视口 430×932，登录态用本机临时 secp256k1 测试私钥按 SDK ECIES 格式签发 session，密钥非 Eazo 线上平台签发私钥）：用 `NODE_OPTIONS --import` 在服务进程内包装 `globalThis.fetch`，仅对百炼域名返回真实 HTTP 503 `Response`（`code:"InternalError"`，绝不发外网；其他非本地外部 fetch 一律阻断并计数），并通过原生 `node:http` 上报到独立计数端口统计**真实到达外部 HTTP 边界的建单请求次数**。实测结果：
     - 首次点击生成：HTTP 边界计数 `interceptCount` 初始 0 → 返回 503 后恰为 **1**，等待 2.6 秒（远超旧退避 500ms）后仍为 **1**（证明零自动重发建单）；
     - 真实 PG `generation_jobs` 恰 1 行：`status='uncertain'`、`errorCode='PROVIDER_CREATE_UNCERTAIN'`、`providerStatus='UNKNOWN'`、`attemptCount=1`、`providerTaskId=null`、`completedAt=null`；`GET /api/generations/quota` 的 `used` 由 0 变 **1**（页面同步显示「今日剩余 9/10 次」，limit 为测试 env 覆盖的 10）；
     - 中文界面主标题逐字等于「上游服务异常，未确认是否已接单，未自动重试以免重复扣费（暂占今日额度）；可手动重试或先用本地合成」；英文界面（通过 `#app-locale` 切换不刷新页面）逐字等于 `"Upstream error before confirmation. Not auto-retried to avoid double billing (counts toward daily quota). Retry manually or use local synth"`；两种语言下 `generation-resume` 均**不存在**，`generation-retry` 与 `fallback-local` 均存在且 `elementFromPoint` 命中无遮挡（截图人工复核无叠字）；
     - 用户主动点击「重试」（CDP `Input.dispatchMouseEvent` 真实鼠标事件）：HTTP 边界 `interceptCount` 由 1 变 **2**，PG 新增**不同 job id** 的第 2 条 `uncertain`（`attemptCount=1`，未命中旧 `clientRequestId` 幂等重放），`quota.used` 由 1 变 **2**；
     - 全程百炼真实外呼 0 次（全部被本地 hook 拦截返回 503），测试结束后删除测试 job/user/breaker 行并核验残留均为 0，`wt5xx` 临时目录（含测试私钥）与临时 hook 文件已全部删除，3105/3116/3117/9336 端口监听数为 0。

### 仍未完成 / 外部依赖
- **⑦ 百炼完整链路**：待阿里云百炼账户充值到账后重跑（见上）。
- **⑧ 部署库迁移与复验**：需在有部署 `DATABASE_URL` 的环境执行迁移 + `npm run db:verify`。
- **线上平台真实 session 抽查**：本轮新错误文案、广场与 5xx 走查使用密码学格式一致的本地测试私钥 session，建议在 Eazo 线上正式环境再抽查一次真实平台签发 session。
- **其他未验证项**：歌词滚动条（`lyrics-ticker`）浏览器实机走查、**有 `providerTaskId` 的 `uncertain`**（如查询阶段超时 `PROVIDER_QUERY_FAILED`）点击「继续查询」触发 `resume=1` 恢复 `generating` 的浏览器分支（无 `taskId` 的 `PROVIDER_CREATE_UNCERTAIN` 分支已在上方 ③ 覆盖）、Gate 1 创作者盲测。
