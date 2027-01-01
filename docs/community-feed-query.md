# 社区广场服务端筛选、游标分页与 MCP 筛选

> 更新日期：2026-12-31｜对应 V1 收尾：服务端全站筛选 → keyset 游标分页 + 无限滚动 → MCP `list_tracks` 筛选/游标 → 登录态端到端走查

## 背景与演进

1. **最初**：`GET /api/tracks` 只取 `created_at DESC LIMIT 50` 最新 50 条，`feed.tsx` 在客户端用 `filterAndSortTracks` 筛选 → 超过 50 首后旧作品搜不到、命中数非全站、`total` 失真。
2. **第一阶段（服务端筛选）**：把筛选与排序下推 SQL，返回全站 `total`，但仍是单页（无游标），超过 100 条的作品仍看不到，MCP `list_tracks` 只支持 `limit`。
3. **本轮（已完成）**：
   - `GET /api/tracks` 与查询层 `queryTracks` 支持 **keyset（键集）游标分页**（`cursor` → `nextCursor` / `hasMore`）；
   - 广场 `feed.tsx` 支持**无限滚动预取 + 悬浮「加载更多」兜底按钮**，加载失败保留已加载列表并可重试；
   - MCP `list_tracks` 支持完整筛选参数（`sort`/`mode`/`difficulty`/`bpm`/`q`）与游标 `cursor`（`userId` 仍只从服务端闭包注入，不进 `inputSchema`）；
   - 补齐了真实登录态（session 鉴权链路）下的 HTTP / 浏览器 UI / MCP 传输端到端验证。

## 接口契约

### 1. REST：`GET /api/tracks`（公开，可选登录态标注 `liked`）

| 参数 | 取值 | 默认 | 说明 |
|---|---|---|---|
| `sort` | `latest` \| `hot` | `latest` | `latest` 按发布时间倒序；`hot` 按 `likes_count` 倒序、再按发布时间倒序、最后按 `id` 倒序 tie-break |
| `mode` | `all` \| `lane` \| `trackless` \| `ring` | `all` | 通过 `templateIdsForMode` 解析当前模板 + 旧别名（`lane6-mix` 等），未知模板按 `templateById` 兜底归入 `lane`（`FALLBACK_TEMPLATE_MODE`） |
| `difficulty` | `all` \| `low`(1–4) \| `mid`(5–8) \| `high`(9–12) | `all` | 闭区间 |
| `bpm` | `all` \| `low`(≤105) \| `mid`(106–125) \| `high`(≥126) | `all` | **区间枚举**（非具体 BPM 数值）；2026-12-31 起对齐参考原型 `bpmBucket`（原为 `<100 / 100–139 / ≥140`）；上界绑定值为 `2_147_483_647`（PostgreSQL `int4` 上限，避免 `22003` 越界）。难度区间 `low 1–4 / mid 5–8 / high 9–12` 与原型一致 |
| `q` | 关键词（去首尾空格，≤100 字） | 空 | 标题 / 作者 / 标签 `ILIKE` 大小写不敏感子串匹配；`%`、`_`、`\` 经 `escapeLikePattern` 转义按字面量匹配 |
| `limit` | 1–100 | 50 | 服务端 `clampFeedLimit`：超出范围夹紧到 1–100，非数字/缺省回退 `FEED_DEFAULT_LIMIT = 50`。**前端 `Feed` 显式传 `FEED_PAGE_LIMIT = 20`** |
| `cursor` | 上一页返回的 `nextCursor`（base64url 字符串，≤512 字符） | 无（第一页） | 键集位置游标；**必须与首页保持相同 `sort`**（游标内绑定 `sort`），其余筛选条件改变时前端也会重置回第一页 |

成功响应 `200`：

```json
{
  "ok": true,
  "tracks": [ /* Track + liked，已剥离 audioStorageKey / hiddenReason */ ],
  "total": 45,
  "limit": 20,
  "nextCursor": "eyJ2IjoxLCJzIj...",
  "hasMore": true
}
```

- `total`：当前筛选条件下全部 `visible` 作品的独立 `COUNT(*)`，**不随 `cursor` 翻页而减少**，可大于 `tracks.length`。
- `nextCursor`：仅当 `hasMore === true` 且本页非空时非 null，取本页最后一条作品编码；最后一页为 `null`。
- `hasMore`：通过 SQL 实际取 `limit + 1` 行、截取前 `limit` 行判定，**不多发一次 count 查询**。
- `liked`：当请求带有效 `x-eazo-session`（`requireAuth` 通过）时，按 `viewerId = auth.user.id` 批量 `IN` 查询本页 `track_likes` 标注；匿名访问 `liked` 恒为 `false`。

错误响应：
- 参数非法 → `400 { ok: false, error: "invalid_sort" | "invalid_mode" | "invalid_difficulty" | "invalid_bpm" | "keyword_too_long" | "invalid_cursor" }`（枚举与游标不静默忽略，避免调用方误以为拿到筛选/续页结果）；
- 数据库异常 → `500 { ok: false, error: "feed_unavailable" }`。

### 2. 游标格式与排序键

`encodeFeedCursor(item, sort)` 生成纯 ASCII base64url（去 `=` 填充，`+`→`-`、`/`→`_`），解码前 JSON 结构：

```json
{ "v": 1, "s": "latest", "t": 1735689600000, "l": 12, "i": "00000000-0000-0000-0000-000000000000" }
```

- `v`：版本号（恒为 1）；`s`：`sort`（`latest` 或 `hot`）；`t`：毫秒时间戳整数（≥0）；`l`：非负整数点赞数；`i`：小写 UUID（正则严格校验）。
- `decodeFeedCursor(raw, expectedSort)` 拒绝：空串、长度 >512、非 `[A-Za-z0-9_-]` 字符、base64/JSON 解析失败、`v !== 1`、未知 `s`、与 `expectedSort` 不一致、`t`/`l` 非非负整数、`i` 非 UUID → 在 `parseFeedQuery` 统一映射为 `invalid_cursor`（400）。

SQL 键集条件（`src/lib/db/queries/tracks.ts` 的 `buildCursorWhere`）：

- 排序键：`latest` → `[date_trunc('milliseconds', created_at) DESC, id DESC]`；`hot` → `[likes_count DESC, date_trunc('milliseconds', created_at) DESC, id DESC]`。
- 为什么用 `date_trunc('milliseconds', ...)`：游标 `t` 来自 JS `Date`（毫秒精度），PostgreSQL `timestamp` 原生微秒精度（6 位小数）。截断到毫秒可避免「数据库微秒尾数小于游标毫秒」导致的边界重复/漏行。
- 时区无关比较：游标时间用 `${iso}::timestamptz at time zone 'UTC'` 转成 `timestamp without time zone`，与列比较不受数据库 session `TimeZone` 设置影响。
- `hot` 续页 `(likes, createdAt, id)` 元组小于游标的逻辑展开为三段 `OR`（赞更少 / 赞相等但时间更早 / 赞与时间均相等但 `id` 更小），与 `ORDER BY` 完全一致，**同赞、同毫秒并列数据也能不重不漏**（内存版 `compareFeedOrder` / `isAfterFeedCursor` 在 `src/lib/community/filter-tracks.ts` 实现同一顺序，供 mock 预览与测试复用）。

## 实现位置

- **契约与游标编解码**：`src/lib/community/feed-query.ts`
  - 常量：`FEED_DEFAULT_LIMIT = 50`、`FEED_MAX_LIMIT = 100`、`FEED_KEYWORD_MAX_LENGTH = 100`。
  - `parseFeedQuery(searchParams)`：解析并校验全部参数（含 `cursor` → `decodeFeedCursor(raw, sort)` 校验，失败返回 `{ ok: false, error: "invalid_cursor" }`）。
  - `feedQueryString(filters, limit?, cursor?)`：序列化（默认值省略，`limit` 传入时写入，`cursor` 非空时写入），客户端 API helper 与测试往返使用。
- **查询层**：`src/lib/db/queries/tracks.ts`
  - `queryTracks(opts: QueryTracksOptions): Promise<TracksPageResult>`（`TracksPageResult = { tracks, total, hasMore, nextCursor }`）。
  - `QueryTracksOptions` 新增 `cursor?: string | null`；非 mock 路径执行 `COUNT(*)` + `limit + 1` 键集查询 + 本页 `track_likes` 批量标注 `liked`。
  - 本地预览 mock 路径用 `getMockTracks(FEED_MAX_LIMIT)` + `filterAndSortTracks` + `compareFeedOrder` / `isAfterFeedCursor` 做同一套筛选、排序与游标切页（注意 mock 样本上限为 `FEED_MAX_LIMIT=100`）。
  - `listTracks(opts)` 保留为 `queryTracks(opts).tracks` 薄封装。
- **路由与客户端 API**：`src/app/api/tracks/route.ts`（GET 返回 `nextCursor`/`hasMore`）；`src/lib/api/tracks.ts` 的 `fetchTracksPage({ filters, limit, cursor })` 透传并返回 `{ tracks, total, nextCursor, hasMore }`；`fetchTracks(limit)` 兼容保留。
- **广场 UI**：`src/components/community/feed.tsx`
  - `FEED_PAGE_LIMIT = 20`；`filters`（含 `sort`/`mode`/`difficulty`/`bpm`/`q`）变化时重置 `cursor` 并重新拉首页（关键词 250ms 防抖，`appliedFilters` 防把旧筛选空态误显示，effect 清理标记 + `requestSeqRef` 丢弃过期响应）。
  - **无限滚动**：监听窗口 `scroll`（passive），当 `hasMore && !loadingMore && !loadMoreError` 且距文档底部 ≤ `2 * window.innerHeight` 时自动调用 `loadMore()`；同一函数内通过 ref 防重入。
  - **悬浮兜底按钮**：`data-el="feed-load-more"` 仅在 `hasMore || loadingMore || loadMoreError` 为真时渲染，携带 `data-load-more-state="ready" | "error"`，文案对应 `feed.loadMore` / `feed.loadingMore` / `feed.loadMoreFailed`（中英 locale 已补）；`hasMore=false` 后从 DOM 移除。
  - **失败与去重**：加载更多失败保留 `rawTracks` 已加载列表、设置 `loadMoreError`（悬浮按钮切为可点击重试态）；成功返回按 `id` 去重后追加，并更新 `nextCursor`/`hasMore`/`total`；点赞乐观更新只改当前 `rawTracks` 中该项，失败 toast 并重新拉取当前筛选结果。
- **MCP 工具**：`src/lib/mcp/tools/tracks.ts`
  - `list_tracks` 的 `inputSchema`（导出 `LIST_TRACKS_INPUT_SCHEMA` / `listTracksInputObjectSchema`）包含 `sort`、`mode`、`difficulty`、`bpm`、`q`、`limit`（1–100，默认 50）、`cursor`（zod 校验枚举、长度与关键词长度），**不含 `userId`**（由 `buildMcpServer(userId)` 闭包注入）。
  - handler 先用 `decodeFeedCursor(cursor, sort)` 预校验 `cursor`（非空且不匹配时直接返回 `isError: true` 中文错误「无效的 cursor：请传入上一页返回的 nextCursor，且保持 sort 不变」），通过后复用 `queryTracks` 执行筛选与游标查询；非法 `bpm` 等枚举由 zod schema 在协议边界直接拒绝。
  - 返回 JSON：`{ tracks: TrackSummary[], count, total, nextCursor, hasMore }`；`TrackSummary` 为 10 个公开摘要字段（`id,title,artist,bpm,difficulty,tags,templateId,likesCount,playsCount,createdAt` ISO 字符串），不含 `prompt`/`audioStorageKey` 等内部字段。

## 验证（2026-12-31 实测）

### 自动化检查与单元测试
- 单测 `src/lib/community/feed-query.test.ts` 共 **13 项全部通过**（原 11 项 + 新增 2 项：`keyset cursor codec round-trips and rejects tampered, non-uuid or sort-mismatched cursors`、`isAfterFeedCursor and compareFeedOrder paginate without duplicates or gaps including ties`）。
- 新增 `src/lib/mcp/tools/tracks.test.ts` **3 项全部通过**：`list_tracks` schema 默认值/枚举/limit 边界且不含 `userId`；handler 筛选 + 游标分页结果正确；非法游标返回 `isError: true`（不泄露堆栈）。
- 全量 Node 回归（排除 timing 测试与 `bun:test` 的 `happyshrimp.test.ts`、`locale-sync-effect.test.tsx`，本机无 Bun）：**100/100 通过**（社区分页落地时为 99/99，后续 5xx `uncertain` 不自动重试契约新增 1 项熔断联动测试后为 100 项）。
- `npx tsc --noEmit`（0 错）、`npx eslint .`（0 错）、`npx next build`（通过）均通过。

### 真实 PostgreSQL 16.16（本地便携库，关闭 mock）
- `npm run db:verify` **8/8 通过**（`0000`–`0005` 共 6 个迁移 sha256 匹配，7 张表及关键列齐全，事务回滚内键集与 BPM `int4` 冒烟通过）。
- **45 条同时间/同赞密集并列样本 + 1 条 `hidden` 作品**：`limit=7` 按 `latest` 和 `hot` 分别翻 **7 页**取完全部 45 条，`hasMore` 在末页正确变 `false`、`nextCursor` 变 `null`，无重复、无遗漏、`hidden` 始终不出现，`total` 每页均为 45。
- **跨页 `liked` 标注**：造 3 条作品（第 1、3 条被 `viewerId` 点赞），`limit=2` 查第 1 页返回 `liked=[true, false]`、`hasMore=true`、`total=3`，带 `nextCursor` 查第 2 页返回 `liked=[true]`、`hasMore=false`；匿名查询 3 条 `liked` 全为 `false`（测试后数据已全部清理，剩余行数为 0）。

### 真实服务 + 浏览器 CDP 端到端走查（2026-12-31）
环境：`next build` 后 `next start -p 3100` 连本地真实 PostgreSQL，进程环境显式覆盖 `EAZO_LOCAL_PREVIEW_MOCK=0`（不改 `.env.local`），并用临时测试 secp256k1 `EAZO_PRIVATE_KEY` 按 `@eazo/sdk` 官方 ECIES（secp256k1 ECDH → AES-256-CBC 密钥包裹 + AES-256-GCM payload）格式签发测试 session 走真实 `requireAuth` 与 SDK `bootstrapWeb`。
> **口径说明（诚实边界）**：session 的加密格式、HTTP 头 `x-eazo-session`、浏览器 `localStorage["eazo.session"]` 到 `/api/user/profile` 200 与 SDK `auth.user` 就绪、以及后续接口鉴权链路均为**真实代码路径**；但签发私钥是本机临时生成的测试私钥（非 Eazo 线上平台私钥），线上平台真实签发 session 建议在部署环境再抽查一次。

在 430×932 移动端视口的无头 Edge + CDP 下：
- **广场分页与排序**：种 25 条可见作品 → 首屏精确渲染 **20 张**卡片且 `feed-load-more` 存在 → 滚轮滚动触发自动无限滚动，直到 25 张全部加载，`hasMore=false` 后 `feed-load-more` 从 DOM 消失，无重复，`latest` 顺序精确为 `曲24..曲00`；浏览器 Network 实际发出了带 `cursor=` 参数和 `x-eazo-session` 请求头的 `/api/tracks` 请求。切「最热」（`hot`）后顺序为最新点赞数排序（25 张精确匹配排序预期）。
- **登录态点赞与举报**：首屏卡片点 UI 点赞 → 真实调用 `POST /api/tracks/[id]/like` 写入 `track_likes` 1 行、被赞作品 `likesCount` 0→1；第 2 张卡片点举报 → 打开真实 `[data-el="report-dialog"]` → 选 `report-reason-copyright` 并提交 → 真实写入 `track_reports`（`reason='copyright'`、`status='open'`）。再次证明登录态 HTTP 链路在本环境端到端可用。
- **筛选跨页游标（HTTP）**：`bpm=high&limit=5` 翻页共取 12 条无重复且全部 `bpm>=140`，每页 `total=12`；非法 `cursor` 返回 `400 invalid_cursor`；把 `latest` 的游标拿去请求 `hot`（跨 `sort`）返回 `400 invalid_cursor`；`bpm=123` 返回 `400`；匿名请求 `/api/tracks` 正常公开返回。
- **MCP 真实 HTTP（`/api/mcp`）**：携带 `x-eazo-session` 与 `Accept: application/json, text/event-stream` 请求无状态 Streamable HTTP 端点：`tools/list` 中 `list_tracks` 的 `inputSchema.properties` 恰为 `["sort","mode","difficulty","bpm","q","limit","cursor"]` 且不含 `userId`；`bpm:"high", limit:5, sort:"latest"` 返回 `tracks.length=5, count=5, total=12, hasMore=true` 和 `nextCursor`，第 2 页与第 1 页无交集；`q` 精确命中 1 条；非法 `cursor` 返回 `result.isError=true` 与上述中文提示；非法 `bpm:"999"` 被 schema 拒绝；无 session 调 `/api/mcp` 返回 `401`。

### 未验证 / 边界（仍需关注）
- **Eazo 线上平台签发 session**：本轮登录态验证使用了与 `@eazo/sdk` 密码学格式完全一致的本地临时测试私钥签发 session（真实 `requireAuth` 与 SDK 解密链路已通），尚未在生产 Eazo 线上私钥签发的 session 下复验一次。
- **部署环境数据库**：游标分页/点赞 SQL 未引入新迁移（游标基于现有 `created_at`/`likes_count`/`id` 列），但 0005 熔断迁移与整体 schema 仍需在部署库执行 `bun run db:migrate`（或 `npm run db:migrate:node`）并跑 `npm run db:verify`（脚本就绪且本地 8/8 通过；本机无部署 `DATABASE_URL` 未连部署库）。
- **深分页性能索引**：现有索引为 `created_at`、`user_id`、`status` 等；`hot` 排序键为 `(likes_count DESC, created_at DESC, id DESC)`，数据量很大时如需优化 `hot` 深分页可加组合索引（V1 数据量下当前查询已实测通过，未在本轮新增索引）。
- **模拟加载更多失败态 UI**：逻辑层已实现 `loadMoreError` 保留列表与 `data-load-more-state="error"` 重试按钮（有代码审查），本轮浏览器走查覆盖了正常加载到底，未在浏览器里人为断网触发一次「加载更多失败 → 点击重试恢复」的视觉走查。
