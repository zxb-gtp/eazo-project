# QA 独立验证报告 —— 增量优化（commit c75840c）

> 验证人：严过关（Yan）· QA 工程师（第二层质量关卡）
> 日期：2026-12-17
> 项目：`midnight_neon_community_optimization`
> 仓库：`C:/Users/15203/WorkBuddy/2026-12-17-14-13-12/eazo-project`
> 验收依据：`docs/优化设计方案.md` 第 6 节、`docs/增量优化PRD.md` 第 4 节
> 环境：Next.js 16 + React 19 + TS 5 + **npm（环境无 bun，node_modules 已就绪）** + MCP SDK 1.29 + zod 4.3.6
> 测试轮次：第 1 轮完成（测试脚本自身问题在轮内自行修复后重跑，未发现源码 Bug）

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 自动化断言总数 | **106 项全部通过**（JSON 10 + 纯函数 33 + 文案 30 + MCP 实测 16 + MCP 分支 17） |
| lint | 通过（exit 0） |
| 类型检查 | 改动文件全部通过（排除既有无关测试文件后 exit 0） |
| 源码 Bug | **0 个** |
| **路由判定** | **`NoOne`** —— 全部通过，无需返工 |
| 临时脚本/tsconfig | 已全部删除，未污染仓库；未执行任何 git commit / push；**未执行 cleanup-demo.ts** |

---

## A. 静态与构建验证

| # | 验证项 | 命令 | 结果 | 判定 |
|---|---|---|---|---|
| A1 | ESLint | `npm run lint` | exit **0**，无告警输出 | ✅ 通过 |
| A2 | 全量类型检查 | `npx tsc --noEmit` | exit **1**，共 4 个错误，**全部**位于 `src/components/i18n/locale-sync-effect.test.tsx`：<br>· L1 `TS2307` 找不到 `bun:test`<br>· L36 `TS7017` globalThis 无索引签名<br>· L39 `TS2345` HTMLDivElement → Container<br>· L63 `TS2345` happy-dom Event → DOM Event | 与本次改动无关 |
| A3 | 报错文件归因 | `git show --stat --oneline c75840c`<br>`git diff --name-only 4a46c74 c75840c \| grep locale-sync-effect`<br>`git log --oneline -1 -- <file>` | commit 恰改 15 个文件（与任务描述一致）；**报错文件不在改动清单中**；其最后提交为 `5a75373 Initial commit` | ✅ 确认无关 |
| A4 | 排除该文件复测类型检查 | `npx tsc --noEmit -p tsconfig.qa-temp.json`（临时 tsconfig 仅 exclude 该文件），用完已删 | exit **0**，零错误 → 全部改动文件类型通过 | ✅ 通过 |
| A5 | 双语 JSON 可解析 + key 一致 | `node qa-json-check.cjs`（对比 `git show 4a46c74:<path>`） | 10 项断言全 PASS：<br>· en/zh key 集合完全一致（仅 en / 仅 zh 均为空）<br>· en/zh 各新增恰好 **26** 个 key，全部 `feed.*`<br>· 新增 key 集合与设计文档 26 项**精确相等**<br>· en/zh 现有 key **零删除、零值改** | ✅ 通过 |

---

## B. 纯函数正确性（`filterAndSortTracks` / `timeOf`）

命令：`npx tsx qa-filter-test.ts`（临时脚本，用完已删） → **33/33 PASS，exit 0**

| 分组 | 断言数 | 关键断言与结果 |
|---|---|---|
| `timeOf` 兼容 | 5 | Date ✅ / ISO 字符串 ✅ / 非法字符串→0 ✅ / 非法 Date→0 ✅ / 空串→0 ✅，**均不抛异常** |
| 默认排序 | 1 | 按 `createdAt` 降序 ✅ |
| hot 排序稳定性 | 1 | `likesCount` 降序；3200 并列时按 `createdAt` 降序回退（T1 早于 T3 排前）✅ |
| 关键词 | 6 | 标题「霓虹」✅ / 作者「neon」大小写不敏感 ✅ / 标题+标签「RING」✅ / 首尾空格 trim ✅ / 空关键词不过滤 ✅ / 纯空格不过滤 ✅ |
| 模式筛选 | 3 | lane（含未知 ID 回退 lane）✅ / trackless ✅ / ring ✅ |
| 难度区间 | 3 | low 1–4 ✅ / mid 5–8 ✅ / high 9–12 ✅ |
| BPM 区间 | 3 | low <100 ✅ / mid 100–139 ✅ / high ≥140 ✅ |
| 可叠加 | 3 | mode+difficulty ✅ / 四条件叠加 ✅ / 叠加后 hot 仍生效 ✅ |
| 空结果 | 3 | 无匹配 `[]` ✅ / 空入参 `[]` ✅ / 互斥叠加 `[]` ✅ |
| 不修改入参 | 2 | 原数组顺序不变 ✅ / 长度不变 ✅ |
| 脏数据健壮性 | 3 | `tags:null/undefined` + 字符串 createdAt + 未知 templateId 不崩溃 ✅ / hot 排序不崩 ✅ / 字符串时间按降序 ✅ |

---

## C. 通知文案模块（`buildDailyDigestMessage` / `buildTestMessage`）

命令：`npx tsx qa-messages-test.ts`（临时脚本，用完已删） → **30/30 PASS，exit 0**

| 分组 | 断言数 | 关键断言与结果 |
|---|---|---|
| 0/1/2/3 条 | 4 | 均生成文案、无异常 ✅ |
| 3 条正文内容 | 9 | 标题「午夜霓虹 · 今日热门」✅；含 Top3 标题与作者 ✅；`3200→3.2k` ✅、`1200→1.2k` ✅、`999` 保持原样 ✅；数量导语/引导语 ✅ |
| 1/2/0 条 | 5 | 只列已有、数量导语正确 ✅；0 条走业务兜底「广场还没有作品…点亮第一首歌」✅ |
| 格式化边界 | 3 | `1000→1.0k` ✅、`1550→1.6k` ✅、`10000→10.0k` ✅ |
| 测试文案 | 4 | 标题业务化 ✅；含 `callerLabel` ✅；含品牌与广场引导 ✅；英文默认 label ✅ |
| 无模板话术 | 6 | 全文案不含 `Daily reminder` / `This is a test notification from your Eazo app` / `Hello,` / `Build your next app with Eazo` / `your Eazo app` ✅ |

---

## D. MCP 工具只读性与契约

### D1 静态审查（精确证据）

命令：`grep -nE ... src/lib/mcp/tools/tracks.ts` / `grep -c server.registerTool`

| 检查项 | 证据 | 判定 |
|---|---|---|
| 工具数量 | `server.registerTool` 出现 **3** 次：`list_tracks`(L88)、`get_track`(L115)、`list_my_tracks`(L136) | ✅ 恰好 3 个 |
| 无写工具 / 无写调用 | 写操作关键字（`createTrack\|toggleTrackLike\|incrementTrackPlays\|db.insert\|db.update\|db.delete\|.insert(\|.update(\|.delete(`）扫描结果 **0**；仅 import 3 个只读函数 `getTrackById / listMyTracks / listTracks` | ✅ 零写操作 |
| `list_my_tracks` 越权关键 | `userId` 仅出现在：L28/59（类型与输出字段）、L84–85（注释）、**L87 函数参数闭包**、**L153 `listMyTracks(userId)`**；三个 `inputSchema` 均无 `userId` | ✅ 只走闭包 |
| `get_track` 未找到 | L127 `if (!track) return errorResult(\`未找到该作品：${id}\`)`；`errorResult`（L74–79）返回 `isError:true` + text，**不抛异常** | ✅ 契约符合 |
| createdAt 输出 | `toIsoString`（L36–39）`Date.parse/getTime` → `new Date(ms).toISOString()` | ✅ ISO 字符串 |

### D2 真实 SDK 内存传输实测

命令：`npx tsx qa-mcp-test.ts`（真实 `McpServer` + `Client` + `InMemoryTransport`，用完已删） → **16/16 PASS，exit 0**

- `tools/list` 恰好返回 3 个工具，名称精确匹配 `["get_track","list_my_tracks","list_tracks"]` ✅
- 三个工具均有 description ✅；无写工具 ✅
- 三个工具 `inputSchema.properties` **均不含 userId**；`list_my_tracks` 入参仅 `limit` ✅
- 调用 `get_track(合法 UUID)`：DB 未连接触发 catch 分支，仍返回 `isError:true` 的 text 结果且**未向 transport 抛异常**，文本含所传 id ✅（日志中 ECONNREFUSED 为预期：本地无 DB，恰好验证异常兜底）

### D3 分支精确覆盖（mock 注入）

命令：`TSX_TSCONFIG_PATH=tsconfig.qa-mock.json npx tsx qa-mcp-mock-test.ts`（paths shim 注入只读查询 mock，临时文件用完已删） → **17/17 PASS，exit 0**

- `get_track` 未找到 → `isError:true` + 「未找到该作品：{id}」 ✅
- `get_track` 找到 → 完整 detail、createdAt 转 ISO（Date 源）、含 prompt/sourceType/coverSeed/chartSeed ✅
- `list_tracks(limit=2)` → limit 透传、≤2 条、裁剪 liked/prompt、createdAt 转 ISO（**string 源**）、tags:null 裁剪为 [] ✅
- `list_my_tracks` → **使用闭包 userId `qa-user-123`**、仅返回本人作品、limit 截断生效 ✅

---

## E. 端到端边界核查（静态）

| 检查项 | 命令 / 证据 | 判定 |
|---|---|---|
| `feed.tsx` 唯一数据源 | `grep -nE 'setRawTracks\|setFilters\|setError\|setTracks'`：无 `setTracks`/`setVisibleTracks`；set 仅作用于 `rawTracks` / `filters` / `error`；`visibleTracks = useMemo(() => filterAndSortTracks(rawTracks ?? [], filters), [rawTracks, filters])`（L36–39）；`handleLike` 乐观更新与服务端同步均写 `rawTracks`（L100/L111） | ✅ 派生视图只读，点赞不错位 |
| cron 查库失败兜底 | `route.ts` L22–28：独立 `try { listTopLikedTracks(3) } catch { return 500 {ok:false,error:"digest_failed"} }`，**publish 在其后**，失败路径不可达；401 鉴权分支 L16–19 原样保留 | ✅ 不发半成品推送 |
| 测试推送 | `test/route.ts` L11–13：`callerLabel` 逻辑保留，文案改 `buildTestMessage(callerLabel)`；错误分支保留 | ✅ |
| `cleanup-demo.ts` | `git diff 4a46c74 c75840c -- scripts/cleanup-demo.ts`：**仅 +19 行中文警告横幅**（L1–19），`main()` 及全部逻辑零改动；文件未被删除 | ✅ 护栏到位，**全程未执行该脚本** |

---

## F. 测试脚本自身问题的自修复记录（路由 `QA`，非源码 Bug）

按「测试脚本有 bug → QA 自行修正」规则，以下均为测试基础设施问题，已在轮内修复后重跑通过，**不判定为源码缺陷**：

| # | 现象 | 归因 | 处理 |
|---|---|---|---|
| 1 | mock 脚本直接赋值导出函数报 `only a getter`；改 `Object.defineProperty` 报 `Cannot redefine` | tsx 转译的 ESM 导出 getter 不可重定义（工具链限制） | 改用临时 tsconfig 的 `paths` shim 指向 mock 模块，成功注入 |
| 2 | `get_track` "找到"分支返回 `isError:true` | 我构造的测试 id `a1` 不满足工具契约 `z.string().uuid()` | 改用合法 UUID，17/17 全通过 |

---

## 路由判定

> **`NoOne`** —— 全部验证通过，未发现源码 Bug，无需返工。

- 源码 Bug：**0**（无需派回工程师）
- 测试脚本 Bug：2 处，**已自行修复并重跑通过**（见 F 节）
- 106 条自动化断言 + 全部静态核查通过

---

## 遗留问题与说明（非阻塞，非本期 Bug）

| # | 说明 | 性质 |
|---|---|---|
| 1 | 全量 `tsc --noEmit` 仍有 4 个错误，全部在未改动的 `src/components/i18n/locale-sync-effect.test.tsx`（`bun:test` 类型缺失、happy-dom 与 DOM 类型不兼容）。排除该文件后改动文件类型全通过。建议后续迭代单独清理该既有测试文件类型，与本期无关。 | 既有技术债，非本期引入 |
| 2 | 本地无常驻 PostgreSQL，MCP 成功 / 未找到分支通过 paths-shim mock 精确覆盖；`tools/list` 与异常兜底已用真实 SDK 内存传输实测。未做真实 DB 端到端。 | 环境限制，已用等价手段覆盖 |
| 3 | 「最热」模式下点赞触发实时重排（卡片跳动）在设计方案第 8 节已明确列为下一迭代体验优化，属既定取舍，非 Bug。 | 已知设计取舍 |
| 4 | `cleanup-demo.ts` 仅在 `package.json` 未定义 script 的背景下保留文件 + 警告横幅；本验证全程未执行该脚本。 | 红线遵守确认 |

---

## 临时文件清理确认

本次创建的临时文件均已删除，未污染仓库：
`tsconfig.qa-temp.json`、`tsconfig.qa-mock.json`、`qa-json-check.cjs`、`qa-filter-test.ts`、`qa-messages-test.ts`、`qa-mcp-test.ts`、`qa-mcp-mock-test.ts`、`qa-db-mock.ts`、`tsconfig.qa-temp.tsbuildinfo`。

仓库 `git status` 仅有验证前既有的 4 个未跟踪文档（mermaid 图 ×2、优化设计方案.md、增量优化PRD.md），本次验证未新增任何未跟踪文件。**未执行任何 git commit / push。**
