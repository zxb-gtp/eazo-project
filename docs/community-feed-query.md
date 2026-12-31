# 社区广场服务端筛选与排序

> 日期：2026-12-31｜对应架构评审遗留项「社区只取最新 50 条后在客户端筛选」

## 背景

此前 `GET /api/tracks` 只按 `created_at DESC LIMIT 50` 取最新 50 条，`feed.tsx` 再用 `filterAndSortTracks` 在浏览器里筛选/排序。结果：

- 超过 50 首作品后，筛选/搜索/热榜只覆盖最新 50 条，旧作品永远搜不到；
- 命中数只能统计当前 50 条，不是全站匹配总数；
- 隐藏作品虽然已在下架时从 SQL 过滤，但筛选语义仍与展示层耦合。

## 接口契约

`GET /api/tracks`（公开，可选登录态用于标记 `liked`）

| 参数 | 取值 | 默认 | 说明 |
|---|---|---|---|
| `sort` | `latest` \| `hot` | `latest` | `latest` 按发布时间倒序；`hot` 按 `likes_count` 倒序、并列按发布时间倒序 |
| `mode` | `all` \| `lane` \| `trackless` \| `ring` | `all` | 按谱面模板模式筛选；通过 `templateIdsForMode` 解析当前模板 + 旧别名（`lane6-mix` / `trackless` / `ring`），未知模板按 `templateById` 的兜底归入 `lane` |
| `difficulty` | `all` \| `low`(1–4) \| `mid`(5–8) \| `high`(9–12) | `all` | 闭区间 |
| `bpm` | `all` \| `low`(<100) \| `mid`(100–139) \| `high`(≥140) | `all` | 闭区间 |
| `q` | 关键词（去首尾空格，≤100 字） | 空 | 对标题 / 作者 / 标签做大小写不敏感子串匹配（SQL 侧转义 `%` `_` `\`，按字面量匹配） |
| `limit` | 1–100 | 50 | 超出范围夹紧，非数字回退 50 |

响应：`200 { ok: true, tracks: [...], total: number, limit: number }`

- `total` 为当前筛选条件下全部可见作品数量（独立 `COUNT(*)` 查询），可大于 `tracks.length`；
- 其它公开字段与之前一致，仍经 `stripTrackSecrets` 去掉 `audioStorageKey` / `hiddenReason`；
- 非法枚举 → `400 { ok: false, error: "invalid_sort" | "invalid_mode" | "invalid_difficulty" | "invalid_bpm" }`；
- `q` 超长 → `400 { ok: false, error: "keyword_too_long" }`；
- 数据库异常 → `500 { ok: false, error: "feed_unavailable" }`。

## 实现

- 契约与纯函数：`src/lib/community/feed-query.ts`
  - `parseFeedQuery(URLSearchParams)`（路由解析）、`feedQueryString(filters, limit?)`（客户端序列化，默认值省略）、`clampFeedLimit`、`escapeLikePattern`。
  - 枚举校验失败直接 400，不会静默忽略参数导致客户端误以为正在看筛选结果。
- 模板模式：`src/lib/game/templates.ts` 新增 `templateIdsForMode(mode)` 与 `FALLBACK_TEMPLATE_MODE`（= `lane`），SQL 与客户端 `templateById` 语义一致。
- 查询层：`src/lib/db/queries/tracks.ts`
  - 新增 `queryTracks(opts): { tracks, total }`：`status = 'visible'` + 模板模式集合 + 难度/BPM 区间 + `title ILIKE` / `artist ILIKE` / `array_to_string(tags, ' ') ILIKE`；`hot` 排序 `likes_count DESC, created_at DESC`，`latest` 排序 `created_at DESC, id DESC`；先 `count()` 再取当前页；登录态仍批量标注 `liked`。
  - `listTracks(opts)` 保留为 `queryTracks` 的薄封装（MCP `list_tracks` 等调用方不变）。
  - 本地预览 mock 模式用 `filterAndSortTracks(getMockTracks(100), filters)` 执行同一套筛选/排序/总数，保证无数据库时行为一致。
- 路由：`src/app/api/tracks/route.ts` 的 `GET` 改为 `parseFeedQuery` + `queryTracks`，返回 `tracks / total / limit`。
- 客户端 API：`src/lib/api/tracks.ts` 新增 `fetchTracksPage({ filters, limit }) -> { tracks, total }`；`fetchTracks(limit)` 保留（创作页 Remix 预载等只用列表的调用方）。
- 广场 UI：`src/components/community/feed.tsx`
  - 挂载时请求第一页；`filters` 变化触发重新请求，关键词输入 250ms 防抖（其它筛选/排序/重试立即触发），用 effect 清理标记丢弃过期响应；
  - `appliedFilters` 记录当前结果对应的条件，避免切换筛选的响应返回前把全局空态误显示成「广场还很安静」；
  - 「筛选中 · N 首作品」使用服务端 `total`；无结果且筛选生效时显示筛选空态与重置按钮；
  - 列表容器 `aria-busy={refreshing}`；筛选条件变化时滚回顶部；
  - 点赞乐观更新只改当前页 `rawTracks`，失败时 toast 并触发重新拉取当前筛选结果。
  - `hasActiveFeedFilters` 抽到 `src/lib/community/filter-tracks.ts` 供 UI 与测试复用。

## 验证

- 单测 `src/lib/community/feed-query.test.ts`（11 项）：默认值、合法参数与关键词裁剪、非法枚举/超长关键词拒绝、limit 夹紧、序列化↔解析往返、通配符转义、模板模式集合（含旧别名与兜底）、`filterAndSortTracks` 关键词/模式/难度/BPM/排序语义，以及 BPM 区间上限必须落在 PostgreSQL `int4` 范围内的守护断言。
- 回归：`npx tsx --test src/lib/community/feed-query.test.ts src/lib/moderation/moderation.test.ts src/lib/music/*.test.ts`（排除 bun:test 的 `happyshrimp.test.ts`，并包含新增的 `provider-circuit-breaker.test.ts`）共 **88/88 通过**（2026-12-31 P1 成本护栏完成后）。
- `npx tsc --noEmit`、`npx eslint .`、`npx next build` 通过。
- 本地 `next start -p 3100`（`EAZO_LOCAL_PREVIEW_MOCK=1`）接口实测：默认 6 首 `total=6`；`sort=hot` 首条为「超频心跳 220」；`mode=ring/trackless/lane` 分别 1/1/4 首；`difficulty=high` 1 首；`bpm=high` 2 首；`q=霓虹`、`q=night`、`q=NIGHT`、`q=NEON.RAIN` 各 1 首；`q=%25`（字面量 `%`）0 首；`limit=1000` 返回 `limit=100`；`sort=random` / `mode=sideways` / `bpm=fast` / 101 字关键词均 400；无命中返回 `total=0`。
- 无头 Edge + CDP 实测广场交互：首屏 6 张卡片 → 选「圆盘」变 1 张「失重圆舞曲」+「筛选中 · 1 首作品」→ 重置回 6 张 → 搜索「霓虹」防抖后 1 张「霓虹夜行」+ 计数 → 搜索「zzzzzz」显示筛选空态与「0 首作品」→ 重新加载点「最热」首张变「超频心跳 220」；全程无页面异常。
- **真实 PostgreSQL 16.16 验证**（本地便携库 `%LOCALAPPDATA%\neon-pg`，`127.0.0.1:55432/neon`，关闭 mock）：5 个迁移全部执行成功后，用真实 `queryTracks` SQL 覆盖默认/`limit`/`total`、`latest`/`hot` 排序、`mode`（含旧别名与未知模板兜底）、`difficulty`/`bpm` 区间、`ILIKE` 标题/作者/标签与 `%`/`_` 转义、`viewerId` 的 `liked` 标注、隐藏过滤，全部断言通过（整体真实库脚本共 54 项）。
  - 真实库额外暴露并修复一个问题：`BPM_RANGES.high` 上界原为 `Number.MAX_SAFE_INTEGER`，作为 SQL 参数绑定到 `tracks.bpm`（`integer`）时 PostgreSQL 报 `22003` 越界；已改用 `2_147_483_647` 并补守护单测。
- 真实库 `next start -p 3100`（`EAZO_LOCAL_PREVIEW_MOCK=0`）HTTP 边界实测 22 项通过：`/api/tracks` 默认/最热+BPM/关键词/模式/难度/`limit` 夹紧/非法参数 400/响应剥离 `audioStorageKey` 与 `hiddenReason`，以及内部举报/下架/恢复接口与公开列表联动。

### 未验证 / 边界

- 真实 Eazo 登录态下 `viewerId` 标注 `liked` 的端到端未走查：目前 `liked` 只在查询函数层直接传 `viewerId` 验证，HTTP 层仅验证了匿名访问。
- 本地库是便携版 PostgreSQL 16.16；部署环境由 Eazo 注入的 PostgreSQL 仍需在发布流程里执行迁移并复验一次。
- 当前仍是单页（默认 50、上限 100）按需查询，没有游标分页/无限滚动：若命中超过 100 首，后续结果仍不会出现；但筛选/搜索/排序已覆盖全站可见作品，不再局限于最新 50 条。
- MCP `list_tracks` 仍只接受 `limit`，未暴露筛选参数（不在本次范围）。
