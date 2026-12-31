# V1 合规基线：举报、下架（软删）与持续 AI 标识

> 日期：2026-12-31｜对应迁移 `0004_track_moderation.sql`
> 依据：2026-12-31 设计问答第 4 问按现行政策确定的 V1 合规基线（《人工智能生成合成内容标识办法》《生成式人工智能服务管理暂行办法》《网络音视频信息服务管理规定》《网络信息内容生态治理规定》等）。

## 范围

本轮落地工程侧能实现的三项基线；协议/隐私说明文案、实名核验与生成式 AI 备案登记属于上线前产品/合规确认事项（见文末）。

| 基线 | 实现方式 |
|---|---|
| 播放页持续可见的 AI 提示 | 播放页 HUD 顶部中央在 `audioSource === "ai"`（或预览页带 `generationJobId`）时持续显示「AI 生成」徽标 `data-el="ai-disclosure-badge"`；发布时仍由 `withTruthfulSourceTag` 强制写入「AI 生成」标签并保留 HappyShrimp 水印/元数据 |
| 便捷举报入口 | 社区作品卡片操作栏新增「举报」按钮（`data-el="track-report"`）；播放页准备界面新增「举报该作品」（`data-el="play-report"`）；登录后打开举报底部弹层，选择原因（8 类）并可填写最多 500 字补充说明 |
| 下架（软删）与处置记录留存 ≥60 日 | `tracks.status` 软删标记 + `track_reports` 举报表 + `moderation_logs` 追加写审计表；内部管理接口可按举报箱查看、执行下架/恢复、查询处置记录；下架作品从所有公开读路径消失，创作者「我的」列表保留并标注「已下架」 |

## 数据结构（迁移 `0004_track_moderation.sql`）

- `tracks` 新增 `status varchar(16) NOT NULL DEFAULT 'visible'`（`visible` / `hidden`）、`hidden_at timestamp`、`hidden_reason text`，并新增索引 `tracks_status_created_at_idx(status, created_at)`。
- 新表 `track_reports`：`id`、`track_id`（FK → `tracks.id`，级联删除）、`reporter_id`（FK → `users.id`，级联删除）、`reason varchar(32)`、`detail text`、`status varchar(16) DEFAULT 'open'`（`open` / `actioned` / `dismissed`）、`handled_at`、`handled_by`、`created_at`。唯一索引 `track_reports_reporter_track_unique(reporter_id, track_id)` 保证同一用户对同一作品的重复提交幂等；另有 `track_id` 与 `(status, created_at)` 索引。
- 新表 `moderation_logs`（处置记录，仅追加）：`id`、`track_id`（刻意不加外键，作品后续清理后记录仍在）、`report_id`、`action varchar(32)`（`track_hidden` / `track_restored`，保留 `report_dismissed` 枚举）、`actor_id varchar(128)`（内部操作固定 `admin`；举报人 ID 记录在 `track_reports.reporter_id`）、`note text`、`created_at`。不设自动清理任务，至少留存 60 日。
- 业务常量与纯函数在 `src/lib/moderation/moderation.ts`：举报原因枚举 `REPORT_REASONS`（`sexual` / `violence` / `hate` / `illegal` / `copyright` / `privacy` / `spam` / `other`）、`parseReportInput`（拒绝未知原因、非字符串、超过 500 字的补充说明；纯空白折叠为 `null`）、`moderationPatchFor` / `normalizeModerationNote`、`isPubliclyVisible`。

## 公开读路径的可见性

下架（`status = 'hidden'`）后，以下路径过滤隐藏作品或返回 404：

| 路径 | 行为 |
|---|---|
| `GET /api/tracks` | 仅返回 `visible`（`listTracks` 加 `status = 'visible'` 条件） |
| `/play/[id]` | `getTrackById(id)` 默认排除隐藏 → `notFound()` |
| MCP `list_tracks` / `get_track` | 复用 `listTracks` / `getTrackById`，隐藏作品不可见 |
| `POST /api/tracks/[id]/like` | 对隐藏或不存在的作品返回 404（`toggleTrackLike` 先校验可见） |
| `POST /api/tracks/[id]/play` | 仅对可见作品计数，否则 404；非法 UUID 直接 404（`incrementTrackPlays` 返回 boolean） |
| 每日热榜 `listTopLikedTracks` | 仅统计 `visible` |
| `GET /api/me/tracks` | 本人作品包含隐藏项（响应中剥离 `audioStorageKey` 与 `hiddenReason`），客户端显示「已下架」标签并禁用试玩按钮 |
| 发布 `POST /api/tracks` | 新作品默认 `visible`；同一 `generationJobId` 仍只能发布一次（即使已下架） |

## 接口

### 公开举报（需登录）

`POST /api/tracks/[id]/report`，请求体 `{ reason: ReportReason, detail?: string }`。

| 情况 | 响应 |
|---|---|
| 新建成功 | `201 { ok: true, duplicate: false, report: { id, trackId, reason, status: "open", createdAt } }` |
| 同一用户重复举报同一作品 | `200 { ok: true, duplicate: true, report: { ... } }`（不新增行） |
| 非 UUID 或作品不存在 / 已下架 | `404 { ok: false, error: "track_not_found" }` |
| 原因非法 / 说明非字符串 / 超过 500 字 | `400 { ok: false, error: "invalid_reason" \| "invalid_detail" \| "detail_too_long" }` |
| 缺少登录态 | 由 `requireAuth` 返回 401 |

### 内部管理（`Authorization: Bearer $CRON_SECRET`，与其他 `/api/internal/*` 一致）

- `GET /api/internal/moderation/reports?status=open|actioned|dismissed|all&limit=50`：举报箱（默认 `open`，`limit` 夹在 1–100），每条带 `track: { id, title, artist, status, hiddenReason }`。
- `POST /api/internal/moderation/tracks/[id]`，请求体 `{ action: "hide" | "restore", note?: string }`：
  - `hide`：事务内写 `tracks.status = 'hidden'`、`hidden_at = now`、`hidden_reason = note`，把该作品所有 `open` 举报置为 `actioned`（记录 `handled_at` / `handled_by`），并追加 `moderation_logs(action = 'track_hidden')`；返回 `{ ok, track: { id, status, hiddenAt, hiddenReason }, updatedReports, log }`。
  - `restore`：恢复 `status = 'visible'` 并清空 `hidden_at` / `hidden_reason`，追加 `track_restored` 记录。
  - 作品不存在 → 404；`action` 非法或 `note` 超过 500 字 → 400。
- `GET /api/internal/moderation/logs?trackId=&limit=50`：按时间倒序返回处置记录（`trackId` 需为 UUID）。

## 界面

- 举报弹层：`src/components/moderation/report-track-dialog.tsx`（`data-el="report-dialog"`，底部弹层，绝对定位在宿主容器内；原因按钮 `report-reason-<code>`、补充说明 `report-detail`、提交 `report-submit`）。提交成功后 toast 提示；重复举报提示「你已举报过该作品」；未登录由调用方提示并触发 `auth.login()`。
- 社区卡片：`src/components/community/track-card.tsx` 操作栏第四个按钮 `track-report`；`feed.tsx` 管理 `reportTrackId` 状态并挂载弹层。
- 播放页：`src/components/rhythm/rhythm-game.tsx` HUD 徽标 `ai-disclosure-badge`（所有阶段持续可见）、准备界面「举报该作品」`play-report`（仅已发布作品显示；预览草稿不显示）。
- 我的作品：`src/components/me/my-tracks.tsx` 下架标签 `my-track-taken-down` 与禁用试玩按钮。
- 文案：`src/i18n/locales/zh-CN.json` / `en-US.json` 新增顶层 `report.*`、`play.aiBadge`、`me.takenDownTag`。

## 验证

- `npx tsx --test src/lib/moderation/moderation.test.ts`：4/4 通过（原因枚举与拒绝未知原因、补充说明裁剪/500 字上限/类型校验、hide/restore 补丁与备注截断、可见性判定）。
- 回归：`npx tsx --test` 跑 `src/lib/music` 11 个测试文件 + 合规测试共 **66/66 通过**。
- `npx tsc --noEmit`、`npx eslint .`、`npx next build` 通过（构建路由表包含 `/api/tracks/[id]/report`、`/api/internal/moderation/reports`、`/api/internal/moderation/tracks/[id]`、`/api/internal/moderation/logs`）。
- **真实 PostgreSQL 16.16 验证**（本地便携库 `%LOCALAPPDATA%\neon-pg`，`127.0.0.1:55432/neon`，关闭 mock）：
  - `node --import tsx src/lib/db/migrate.ts` 执行 5 个迁移（含 `0004_track_moderation.sql`）全部成功；核对库结构：`tracks.status/hidden_at/hidden_reason` 与 `tracks_status_created_at_idx`、`track_reports`（唯一索引 `track_reports_reporter_track_unique`、外键级联）、`moderation_logs`（无外键）均存在。
  - 直调查询函数 30 项断言全部通过：举报幂等（重复提交返回原记录，`(reporter, track)` 仅 1 行）、收件箱 join 曲目状态、下架事务（写 `status/hidden_at/hidden_reason` + 把 open 举报置 `actioned` 并记录 `handledBy/handledAt` + 追加 `track_hidden` 日志）、隐藏后 `getTrackById`/`queryTracks`/`listTopLikedTracks`/`toggleTrackLike`/`incrementTrackPlays` 全部排除而 `listMyTracks` 仍对作者可见、恢复清空隐藏字段并追加 `track_restored` 日志、未知 id 返回 `null` 且不写日志。
  - `next start -p 3100`（`EAZO_LOCAL_PREVIEW_MOCK=0`）HTTP 检查 22 项全部通过：`GET /api/internal/moderation/reports` 无 Bearer 401 / 有 Bearer 200，`POST /api/internal/moderation/tracks/[id]` 无 Bearer 401、下架 200（`updatedReports=1`）、恢复 200、非法 action 400、未知曲目 404，下架后公开 `/api/tracks` 隐藏该曲、恢复后重新出现，`GET /api/internal/moderation/logs` 两条记录顺序正确；`POST /api/tracks/[id]/report` 未登录 401。
  - 测试数据与日志已清理，库里各表 0 行残留。

### 未验证 / 边界

- 真实 Eazo 登录态下通过 App 内登录用户提交举报（`POST /api/tracks/[id]/report` 成功分支）尚未端到端走查：当前覆盖了查询函数直调的成功路径与未登录 401；举报弹层真实窗口点击仍受本地无登录态限制。
- 本地库为便携版 PostgreSQL 16.16；部署环境（Eazo 注入的 PostgreSQL）仍需在发布流程里执行 `0002`–`0004` 迁移并复验一次。
- 处理反馈时限、隐私说明/用户协议文案、Eazo 登录是否满足实名要求、生成式 AI 服务备案/登记与安全评估：按设计问答结论列为上线前产品/合规确认事项，未在本轮代码中实现。

## 本轮未包含（此前讨论中仍待办）

- 成本控制 P1：单用户在途并发上限、供应商熔断、存储失败重试上限、create 重试退避仅对 429 生效、HTTP 5xx 转 `uncertain` 不自动重试以防重复计费均已落地（全站硬预算拦截按用户选择不做，仅告警）。无 `providerTaskId` 的建单 `uncertain`（`PROVIDER_CREATE_UNCERTAIN` / `PROVIDER_SUBMIT_INTERRUPTED`）另支持用户主动「放弃退回次数」（`POST /api/generations/[id]/abandon`，默认每日限退 2 次，`GENERATION_DAILY_ABANDON_LIMIT` 可调/0 关闭）：仅释放本地当日配额，界面与文案明确提示「上游若已实际接单仍可能继续运行/计费」，并在落库 `errorMessage` 保留 `[request_id: ...]` 供向百炼提交工单核查。
- 架构评审遗留「社区只取最新 50 条客户端筛选」已在同日后续提交完成，见 `docs/community-feed-query.md`。
