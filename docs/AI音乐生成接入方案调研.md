# 午夜霓虹接入 AI 音乐生成：技术方案调研

> 日期：2026-12-31｜范围：V1「创作者用 prompt 生成 45–60 秒真实 AI 音乐」的供应商选型、接入路线与验证计划
> 证据标签：**[官方]** 供应商/平台一手文档　**[仓库]** 本项目代码或文档　**[实测]** 已有探针或本会话实测　**[推断]** 基于前几类证据的判断　**[待核]** 仍缺一手证据

## 1. 结论先行

**推荐路线：V1 继续用 HappyShrimp 2.0 作为唯一供应商，不改多供应商；沿用「服务端创建异步任务 → 短请求轮询 → 成功后立即下载并校验 45–60 秒 → 转存 Eazo 对象存储（只存 storage_key）→ 按需签发播放 → 失败/超时降级本地合成」的架构。**

成立依据：

- HappyShrimp 2.0 是当前唯一同时满足「国内可用 + 45–60 秒可控 + 0.2 元/首 + 纯音乐/人声 + 异步任务 + 官方时长字段」的候选。[官方]
- 备选 StepFun 的输出时长「由模型决定、无法通过参数精确控制，通常 1–3 分钟」，天然不适合 45–60 秒片段；Lyria 受海外网络与计费/合规约束；MiniMax 已对新用户关闭付费 API；Suno 无公开自助 API；Mureka / 豆包单曲成本更高。[官方][第三方]
- 价格对比（45–60 秒片段）：HappyShrimp 0.20 元/首（与时长无关），StepFun 约 0.20–0.27 元/60 秒但通常输出 1–3 分钟，Mureka v9.5 纯音乐 1 元/首、提示词生曲 3 元/首，Lyria 3.5 0.08 美元/首。[官方]

**当前唯一阻断不是技术选型，而是账户可生成状态：**

- 仓库 `docs/gate2/probe-01..05-create.json` 共 5 次创建任务探针，全部返回 HTTP 400 `INSUFFICIENT_BALANCE_FOR_POSTPAY_ORDER`，最近一次是 **2026-12-31 09:23**。[实测]
- 本会话用现有 Key 做只读 `GET /api/v1/tasks/probe-connectivity-0000` 返回 HTTP 200 `task_status: UNKNOWN`，说明域名、网络和 Key 鉴权通路正常；但「提交生成」尚未跑通。[实测]
- 因此 Gate 2 的真实延迟、45–60 秒命中率、失败/计费行为**全部尚未实测**；Gate 1 的 10 首盲测样例同样依赖生成能力，也被同一个余额问题卡住。[推断]

**下一步（按顺序）：** ① 在阿里云百炼充值/核对后付费状态，直到一次创建返回 200 并拿到 `task_id`；② 用同一批 10 首 45–60 秒请求同时产出 Gate 1 盲测样本和 Gate 2 延迟/时长数据（预算约 2 元）；③ 再验证 Eazo 部署运行时（出网、迁移、对象存储、移动 WebView 谱面同步）。

**改判条件：** 若充值后创建仍失败（账号/开通/权限问题）；或 10 首实测首轮 45–60 秒命中率低于 80%（暂定阈值），或 P95 延迟超出绝对等待上限且无法通过后台收尾/通知解决；或并发上限 5 造成明显阻塞，则再评估备选（见 §3.3 与 §5.4）。

---

## 2. 决策约束与评估口径

| 约束 | 内容 | 来源 |
|---|---|---|
| 时长 | 45–60 秒，模型自然决定，服务端必须校验实际时长 | PRD v1.2；[仓库] `happyshrimp.ts` |
| 形态 | 支持纯音乐 / 带人声切换，歌词由模型自动生成 | PRD v1.2 |
| 范围 | V1 单供应商，不做多供应商路由 | PRD v1.2 |
| 运行环境 | Eazo 移动 WebView；服务端持有密钥；Next.js API Routes + Eazo 内置 PostgreSQL/对象存储 | [仓库] `docs/ai-generation-infrastructure.md`；[官方] Eazo 文档 |
| 成本 | 由项目 owner 承担，每日 3 次/用户、每次 1 首，失败不扣次 | PRD v1.2 |
| 兜底 | 失败/超时/额度不足可一键降级本地合成 | PRD v1.2 |
| 标识 | 新作品准确区分「AI 生成 / 本地合成」；V1 默认保留可听水印 | PRD v1.2 |

**口径说明：**

- 价格以 2026-12-31 当天可查到的官方页面为准；所有成本按 45–60 秒单曲折算，人民币计价。
- 官方示例耗时、社区经验只作线索，不作为 SLA；延迟必须用真实调用记录 P50/P95。
- 「可接受」的门槛分为：硬门槛（不满足即排除）与暂定阈值（PoC 后可校准）。

---

## 3. 候选方案对比

### 3.1 主选与备选

| 候选 | 接入形态与适用条件 | 45–60 秒适配 | 成本 | 主要风险 | 结论 |
|---|---|---|---|---|---|
| **HappyShrimp 2.0（阿里云百炼）** | 异步：`POST .../music-synthesis` 创建 → `GET .../tasks/{task_id}` 查询；仅华北2（北京），必须用 `{WorkspaceId}.cn-beijing.maas.aliyuncs.com`；10 秒–10 分钟；44.1 kHz 双声道 MP3（192kbps）+ WAV；默认结尾可听水印、可关闭；结果链接 24 小时有效；状态 `PENDING/RUNNING/SUCCEEDED/FAILED/CANCELED/UNKNOWN` [官方] | **最贴合**。prompt 可指定期望时长与段落；实际时长可能偏差，需用 `usage.output_audio_duration` 与下载文件解析双校验 | 无参考音频 **0.20 元/首**，有参考音频 0.40 元/首；按首计费、与时长无关；输入不计费 [官方] | 实际时长偏离；生成约需数分钟且无 SLA；**限流 RPM 200、最大并发任务数 5**；默认水印；余额/开通状态当前未就绪；24 小时链接必须立即转存 [官方][实测] | **推荐（V1 唯一供应商）** |
| **StepFun stepaudio-3-music** | 异步：`POST /v1/audio/music/submit` → `POST /v1/audio/music/query`；`text_to_music` 支持 `instrumental=true`；查询成功时音频以 **Base64** 内联在响应中（不是 URL）；输出 48 kHz 立体声，可选 mp3 降低体积；状态 `PENDING/RUNNING/SUCCESS/FAILED`；`stepaudio-3-music-preview` 于 2026-12-31 失效，须用正式 ID [官方] | **不适配 45–60 秒**：官方明确「输出时长由模型决定，无法通过参数精确控制，通常为 1～3 分钟」 | 16 元/输出音频小时（按秒四舍五入）：45 秒约 0.20 元、60 秒约 0.27 元；若实际输出 1–3 分钟则约 0.27–0.80 元 [官方] | 时长不满足产品约束；需裁剪或额外后期；Base64 响应增加带宽/内存与函数负载；适配层（状态枚举、返回格式）需重写 | **备选，仅在接受 1–3 分钟歌曲或愿意裁剪时启用** |
| **Mureka-Music v9.5（腾讯云 TokenHub）** | 腾讯云 TokenHub 提供 Mureka 音乐生成；v9.5 新增时长控制（duration），支持歌词生曲/提示词生曲/纯音乐/配乐/混音 [官方] | 有条件适配：v9.5 支持时长参数，但 45–60 秒精度需实测 | TokenHub 参考价：v9.5 纯音乐 1 元/首、歌词生曲 1 元/首、提示词生曲 3 元/首；v9 纯音乐 0.33 元/首 [官方] | 单价是 HappyShrimp 的 1.65–15 倍；接入协议与音质未验证 | **观察/国内备胎，不进 V1** |
| **Google Lyria（Lyria 3.5 / Lyria 4）** | Gemini API 付费层，`generateContent` / Interactions API；Lyria 3.5 官方写「几分钟（可通过提示控制）」，44.1 kHz 立体声，音频以 inline base64 返回 [官方]；Lyria 4 第三方报道为 2026-12-15 GA、$0.10/首、约 45 秒–5 分钟 [第三方，待核] | 部分适配（完整歌曲，偏 1–5 分钟；45–60 秒需提示控制且无官方命中率） | Lyria 3.5 官方 0.08 美元/首（约 0.57 元）；Lyria 4 第三方 0.10 美元/首（约 0.71 元）[官方][第三方] | 海外账单、网络可达性、数据出境/合规、与 Eazo 国内运行时集成不确定 | **不进入 V1** |
| **本地合成（Tone.js + WebAudioFont 升级）** | 浏览器离线渲染 `Tone.Offline`；无需外部 API；保留 Oscillator 回退 [官方][仓库] | 时长可控（当前写死 48 秒，需改为可变时长） | 边际成本 0 元 | 听感不足以作为作品发布是已知痛点；Tone.Offline/WebAudioFont 在 Eazo WebView 的性能/兼容性未实测 | **兜底与对照基线，不替代 AI 生成** |

### 3.2 不进入 V1 的候选及原因

| 候选 | 事实 | 结论 |
|---|---|---|
| MiniMax Music 3.0 | 官方公告：自 2026-08-20 起，付费接口（音乐生成、歌词生成）不再向新用户开放；免费音乐生成接口停用；仅可改用开源权重自部署 [官方] | 排除 API 路线；自部署需 GPU 与推理运维，超出 V1 |
| Suno | 无公开自助 API，2026 年仅有邀请制伙伴计划；市面「Suno API」均为第三方非官方封装 [第三方] | 排除（条款与稳定性风险） |
| 火山引擎豆包音乐生成 | 官方方案页：1 分钟歌曲，支持 1–3 分钟，10000 首 15000 元（约 1.5 元/首）；火山方舟 `Doubao-Seed-Audio-1.5` 文生音频 1 元/分钟 [官方方案页，待核] | 成本约 7.5 倍；API 细节与 45–60 秒控制未核，不优先 |
| 自托管开源模型（如 MiniMax Music 3、ACE-Step 1.5） | 权重可用，但需要 GPU 推理、显存/并发与运维投入 [第三方] | 没有 GPU 预算与运维前提，不进 V1 |

### 3.3 成本与容量量化

按每用户每日 3 次、每次 1 首计算（HappyShrimp 0.2 元/首）：

| 场景 | 首数 | 理论上限成本 |
|---|---|---|
| 1 个用户日上限 | 3 首 | 0.60 元 |
| Gate 1 / Gate 2 共用 10 首样本 | 10 首 | 2.00 元 |
| 100 个用户都打满日上限 | 300 首/日 | 60 元/日（约 1800 元/30 日） |
| 1000 个用户都打满日上限 | 3000 首/日 | 600 元/日（约 18000 元/30 日） |

> 上表是「全部成功且全部打满」的理论上限，不是预算预测；实际花费取决于活跃用户数、失败率与是否重试。失败任务是否计费官方未明确写明，需在 10 次实测后用账单核对。[待核]

**容量约束（容易忽略）：** HappyShrimp 官方限流为 **RPM 200、最大并发任务数 5**。[官方] 目前没有队列/并发控制实现；若同时有 6 个用户提交生成，可能触发限流。V1 小规模可接受，但需在 PoC 中记录并加排队或占位保护。

---

## 4. 推荐接入方案

### 4.1 端到端流程

```text
创作者(已登录) ── POST /api/generations ──▶ Next.js 服务端
   1. 校验 prompt(≤500 字符)/makeInstrumental/幂等键 clientRequestId
   2. 配额检查(每日3次) + 建 generation_jobs(queued)
   3. 调 HappyShrimp 创建任务(X-DashScope-Async: enable) → 存 provider_task_id
   4. 客户端轮询 GET /api/generations/:id → 服务端短请求查询 HappyShrimp
   5. PENDING→queued / RUNNING→generating / UNKNOWN/查询失败→uncertain
   6. SUCCEEDED → 24h 内立即下载 MP3 → 解析格式与实际时长(45–60s)
      → 上传 Eazo 对象存储 generation/<jobId>/audio.mp3 → 只存 storage_key
   7. 按需签发播放地址 GET /api/generations/:id/audio-url（15 分钟）
   8. BPM 检测 → 45–60s 谱面 → 试听试玩 → 发布
   9. FAILED/CANCELED/WAIT_TIMEOUT/额度不足 → 提示 + 一键改用本地合成
```

### 4.2 状态映射与硬规则

| 供应商状态 | 内部状态 | 说明 |
|---|---|---|
| `PENDING` | `queued` | 排队中 |
| `RUNNING` | `generating` | 生成中；120 秒仅做 UI 软提示，不判失败 |
| `SUCCEEDED` | `succeeded` | **仅在下载、时长校验、转存全部成功后写入**；否则继续保持 `generating` 等待重试，避免重复创建付费任务 |
| `FAILED` | `failed` | 记录 `error_code`；不扣次数；展示重试与本地合成 |
| `CANCELED` | `canceled` | 展示改用本地合成 |
| `UNKNOWN` / 连续查询失败 | `uncertain` | 不自动新建任务；允许继续查询或人工收敛 |

硬规则：

1. **不把 24 小时的 `audio_url` 返回前端或写库**；只存对象 key，播放时按需签发。[官方]
2. **不在单个请求里等待整首歌**；创建任务与轮询都是短请求。[官方]
3. **超时不自动重建任务**；重试只用于明确可重试的创建错误（429/5xx），且要核对账单确认没有重复扣费。
4. **prompt 产品上限 500 字符**（供应商上限 5000，不作为产品上限）；纯音乐时在 prompt 中写明纯音乐/无人声/无歌词。
5. **默认保留可听水印**（`enable_aigc_watermark=true`），作品页同时标注「AI 生成」。

### 4.3 现有实现对照（[仓库]）

| 已具备 | 位置 |
|---|---|
| HappyShrimp 客户端：域名/鉴权/异步创建/查询/错误归一化/时长解析 | `src/lib/music/happyshrimp.ts` |
| 任务状态机、时长校验、立即下载、转存、配额、幂等键 | `src/lib/music/generation-service.ts` |
| 音频时长解析（MP3/WAV 文件头） | `src/lib/music/audio-duration.ts` |
| Eazo 内置对象存储 + S3 兼容私有桶适配 | `src/lib/music/audio-storage.ts` |
| API 路由（创建 / 查询 / 配额 / 播放签发） | `src/app/api/generations/**` |
| 单元测试（provider / 服务状态机 / 时长解析 / 存储） | `src/lib/music/*.test.ts` |

| 缺口/风险（影响验证结论的） | 说明 |
|---|---|
| **真实创建未跑通** | `docs/gate2/probe-01..05-create.json` 五次均 400 `INSUFFICIENT_BALANCE_FOR_POSTPAY_ORDER`（最近 2026-12-31 09:23）[实测] |
| **没有后台推进** | `syncJob()` 只在客户端 `GET /api/generations/:id` 时推进；用户关闭页面/断网后任务停在原地，超时也要等下一次查询才判断 [仓库] |
| **时长越界没有「自动重试一次」** | PRD US-1 要求越界自动重试一次再降级；当前 `finalizeSucceeded()` 直接置 `failed(AUDIO_DURATION_OUT_OF_RANGE)` [仓库][推断] |
| **配额先查后建非原子** | 并发请求可能同时通过配额检查（由 2026-12-31 架构评审指出）[仓库] |
| **上游并发上限 5** | 未做队列/背压；多用户同时提交会撞限流 [官方] |
| **本地无数据库迁移现场** | `.env.local` 为 `EAZO_LOCAL_PREVIEW_MOCK=1` 且无 `DATABASE_URL`，迁移 `0002` 未在本地执行；部署时需先迁移 [仓库] |

> 上述缺口不改变「HappyShrimp 2.0 作为 V1 供应商」的选型，但属于 V1 上线前必须补齐或验证的项目，已列入 §5 验证计划。

---

## 5. 验证方式（Gate 2 PoC 设计）

> 目标：用最少的真实调用，回答会改变决定的未知。已有官方文档或仓库单测能回答的，不再重复花钱实测。

### 5.0 前置条件（当前阻断）

- 阿里云百炼华北2（北京）已开通 `happyshrimp-2.0`，账户可用余额/后付费状态正常。
- `.env.local` 的 `DASHSCOPE_API_KEY` 与 `HAPPYSHRIMP_WORKSPACE_ID` 属于同一业务空间、同一地域。
- 一次创建请求返回 HTTP 200 且带 `output.task_id`，否则后续全部暂停。

### 5.1 E0：单首冒烟（约 0.2 元）

- 输入：1 条 50 秒纯音乐 prompt（含 120 BPM、段落时间点）。
- 观测：创建状态码 → `task_id` → 轮询到 `SUCCEEDED` → 下载 MP3 → 解析时长/格式 → 上传 Eazo 存储 → 获取播放 URL → 在浏览器与 Eazo 移动 WebView 各播放一次。
- 通过标准：创建 200；最终 `SUCCEEDED`；文件可解码且实际时长在 45–60 秒；上传成功；两端可播放。
- 失败处理：若仍是 400 `INSUFFICIENT_BALANCE_FOR_POSTPAY_ORDER`，停止并核对账号余额/开通状态，不得继续重试烧请求。

### 5.2 E1：10 首批量（约 2 元；同时服务 Gate 1 与 Gate 2）

- 输入：10 条中文 prompt（≤500 字符，5 条纯音乐 + 5 条带人声，覆盖不同风格与时间结构；即 PRD 的 Gate 1 样例）。
- 记录字段：`prompt_id`、提交时间、供应商 `submit_time`/`end_time`、本地观测耗时、最终状态、`usage.output_audio_duration`、下载文件解析时长、文件格式、MP3 字节数、错误码、`request_id`、`task_id`、估算成本。
- 判定：

| 指标 | 观测方式 | 暂定门槛 | 未达门槛时怎么办 |
|---|---|---|---|
| 创建成功率 | 提交后是否拿到 `task_id` | ≥ 9/10（失败需可解释） | 先修配置/余额；仍失败则供应商不可用 |
| 首轮 45–60 秒命中率 | `output_audio_duration` 与文件解析双口径 | ≥ 8/10（80%，暂定，可校准） | 调整 prompt 结构（明确总时长与段落秒数）再测；仍低则重新评估（StepFun 无时长参数，不是解法；Mureka v9.5 有时长控制） |
| 延迟 | `submit_time → end_time` 与本地时钟的偏差 | 记录 P50/P95；绝对上限取 `P95 + 余量`，初值 600 秒可调 | P95 在 300–600 秒：保留 120 秒软提示、放宽绝对上限；>600 秒且常超时：评估后台收尾/通知或换供应商 |
| 音频有效 | 解码、播放、时长范围 | 10/10 可解码、可播放 | 检查格式/码率；必要时改用 WAV 再验证 |
| 计费 | 百炼账单/费用中心 | 10 首成功约 2 元；失败是否计费留痕 | 与文档/客服核对；若失败也计费需重新评估重试策略 |
| 状态映射 | 对照实际响应 `task_status` | 所有出现状态正确映射；`UNKNOWN` 不自动新建任务 | 修状态机单测并复测 |

### 5.3 E2：错误、并发与恢复（按需执行）

- **并发验证（约 1.2 元）**：同时提交 6 个创建任务，观察第 6 个是否返回 429/限流，记录响应与重试行为；确认应用层是否需要队列/并发占位。
- **取消/失败/未知**：至少验证一个非法参数错误（400）与一次不存在的 task 查询（已知返回 HTTP 200 `UNKNOWN` [实测]）；确认 `uncertain` 路径不会新建任务。
- **断线恢复**：提交后不轮询等待 60 秒再查询，确认任务仍可收敛；同时暴露「没有后台 sweeper」的影响（用户关闭页面时任务不会自动推进到存储）。
- **幂等**：同一 `clientRequestId` 重复 POST，确认只产生一个任务（仓库单测已覆盖，可补一次真实验证）。

### 5.4 E3：Eazo 部署运行时验证（技术 Gate 2 的部署部分）

| 检查项 | 通过标准 |
|---|---|
| 环境变量与密钥 | Eazo 部署环境可读到 `DASHSCOPE_API_KEY`、`HAPPYSHRIMP_WORKSPACE_ID`、`EAZO_APP_ID` 等；密钥不出现在客户端包 |
| 数据库 | 执行 `0002` 迁移后，`generation_jobs` 表与 `tracks` 新列存在；`DATABASE_URL` 由平台注入 |
| 外部网络 | 从 Eazo 运行时访问 `{WorkspaceId}.cn-beijing.maas.aliyuncs.com` 成功（创建或查询任一成功） |
| 对象存储 | 生成成功后上传到 Eazo 内置对象存储；换设备通过 `audio-url` 播放成功；不把 URL 写库 |
| 移动 WebView | 试听播放、进入节奏游戏、45–60 秒谱面同步无明显漂移；切后台/静音键行为符合预期 |
| 后台收尾 | 若用户离开页面，任务是否仍能完成？当前代码不能（无 sweeper），需决定是否在 V1 前补一个定时收尾 |

### 5.5 E4：Gate 1 盲测（产品验证，与 E1 共用样例）

- 对象：3–5 位目标创作者；材料：E1 的 10 首 AI 样例 vs 本地合成版，配现有谱面。
- 记录：更愿意发布哪一版、原因、是否愿意再做一首、可听水印是否影响判断。
- Go 条件：AI 版「更愿意发布」比例 ≥ 60%（PRD v1.2 初始参数）；未达到则按 PRD 转路径或重调样例，不进入 V1 研发。

### 5.6 结果如何影响决定

| 观测结果 | 决定 |
|---|---|
| E0/E1 达标 + E3 通过 + Gate 1 ≥60% | 按 V1 P0 范围推进；补齐后台收尾、配额原子化、时长越界重试 |
| E1 时长命中率 <80%（暂定）但延迟/成本可接受 | 先改 prompt 模板再测 10 首；仍不达标则评估 Mureka v9.5（有 duration 参数）或缩小为「不超过 60 秒」的产品口径，不直接切 StepFun |
| E1 延迟 P95 超出 600 秒或超时频繁 | 保留供应商，改 UX（软提示/通知）或提高绝对上限；若仍不可用再换供应商 |
| E3 出网/函数时长/存储不通过 | 优先调整部署形态（后台 worker/cron、外置存储适配）；无法解决则不上线 AI 生成 |
| Gate 1 <60% | 暂停技术投入，按 PRD 路径 1（可控创作台）或调整样例再测 |

---

## 6. 待验证假设清单

| 编号 | 假设 | 当前证据 | 验证方法 | 若被推翻的影响 |
|---|---|---|---|---|
| H1 | 解决余额/开通后，HappyShrimp 创建任务可返回 200 | 5 次探针 400 余额不足；只读 GET 200 正常 [实测] | E0 单次创建 | 无法进入任何后续验证，需先解决账号/支付/开通 |
| H2 | 45–60 秒命中率 ≥80% | 官方称实际时长可能偏差，无数据 [官方][待核] | E1 10 首统计 | 产品时长承诺或供应商选择需改（Mureka v9.5 有时长控制） |
| H3 | P95 延迟可落在可接受等待上限内 | 官方仅称「约数分钟」、示例约 5 分钟 [官方] | E1 记录 submit→end 与本地耗时 | 需调绝对超时/后台收尾或换供应商 |
| H4 | 失败/取消/未知状态映射正确，失败不重复扣费 | 仓库单测覆盖状态机；真实状态与账单未验 [仓库][待核] | E1/E2 + 账单核对 | 需修正状态机/重试策略，避免重复扣费 |
| H5 | Eazo 运行时可访问 HappyShrimp 域名、执行迁移并使用对象存储 | 无 Eazo 部署环境实测 [待核] | E3 | 需改部署架构（worker/代理/外置存储） |
| H6 | 真实 AI 音频可生成 45–60 秒可玩谱面，移动 WebView 无严重漂移 | 谱面生成器为 48 秒写死，已改但未真音频验证 [仓库][待核] | E1 样例 + 真机试玩 | 需调整 BPM/谱面算法或时长区间 |
| H7 | 目标创作者更愿意发布 AI 版（≥60%） | owner 观察，无创作者数据 [待核] | E4 盲测 | 暂停 AI 研发，转路径 1 |
| H8 | 并发上限 5 在 V1 用户量下不造成阻塞 | 官方限流 [官方]；应用无队列 [仓库] | E2 并发测试 + 上线观察 | 加队列/并发占位或换供应商 |
| H9 | 商用条款、输出所有权、默认可听水印可接受 | 官方未明确输出所有权/商用条款 [待核] | 读服务协议 + Gate 1 反馈 | 需法务/产品决策，或关闭水印并强化显式标识 |

---

## 7. 资料依据

### 官方文档

1. 阿里云百炼 HappyShrimp 使用指南（2026-12-26 更新）：https://help.aliyun.com/zh/model-studio/happyshrimp-guide
2. 阿里云百炼 HappyShrimp API 参考（2026-12-26 更新）：https://help.aliyun.com/zh/model-studio/happyshrimp-music-generation-api-reference
3. HappyShrimp 2.0 模型信息与价格（2026-12-25 更新）：https://help.aliyun.com/en/model-studio/happyshrimp-2-0
4. 百炼限流（HappyShrimp：RPM 200、最大并发 5）：https://help.aliyun.com/zh/model-studio/rate-limit
5. StepFun StepAudio 3 Music 模型页：https://platform.stepfun.com/docs/zh/guides/models/stepaudio-3-music
6. StepFun 音乐生成 API 参考：https://platform.stepfun.com/docs/zh/api-reference/audio/music
7. StepFun 定价详情：https://platform.stepfun.com/docs/zh/guides/pricing/details
8. MiniMax 音乐生成文档（新用户关闭说明）：https://platform.minimaxi.com/docs/guides/music-generation
9. MiniMax 按量计费：https://platform.minimaxi.com/docs/guides/pricing-paygo
10. 腾讯云 TokenHub Mureka 音乐生成：https://cloud.tencent.cn/document/product/1823/138805
11. 腾讯云 TokenHub 模型价格（2026-12-31 更新）：https://cloud.tencent.com/document/product/1823/130055
12. 火山引擎影视短剧 AI 生成方案（豆包音乐生成价格参考）：https://docs.volcengine.com/docs/87254/2075755?lang=zh
13. 火山方舟模型价格（Doubao-Seed-Audio-1.5）：https://docs.volcengine.com/docs/ark/model-pricing?lang=zh
14. Google Gemini API 定价（Lyria 3.5 $0.08/首）：https://ai.google.dev/gemini-api/docs/pricing?hl=zh-cn
15. Google Lyria 3.5 生成音乐文档：https://ai.google.dev/gemini-api/docs/generate-content/music-generation?hl=zh-cn
16. Eazo Help Center：https://eazo.ai/docs
17. Eazo SDK 仓库：https://github.com/EazoAI/eazo-sdk

### 仓库材料与本会话实测

18. PRD v1.2：`C:\Users\15203\Doubao\chats\2026-12-29\new-chat-1\午夜霓虹_AI音乐生成_MVP评审与PRD_v1.2.md`
19. 外部技术资料核验（2026-12-29）：`C:\Users\15203\Doubao\chats\2026-12-29\new-chat-1\午夜霓虹_AI音乐生成_外部技术资料核验.md`
20. Gate 2 探针：`docs/gate2/probe-01-create.json` ~ `probe-05-create.json`（5 次均 HTTP 400 `INSUFFICIENT_BALANCE_FOR_POSTPAY_ORDER`，最近 2026-12-31 09:23:23 +08:00）
21. 本会话只读查询实测：2026-12-31 对 `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api/v1/tasks/probe-connectivity-0000` 发 GET，返回 HTTP 200，`task_status: UNKNOWN`
22. 代码：`src/lib/music/happyshrimp.ts`、`generation-service.ts`、`audio-duration.ts`、`audio-storage.ts`、`src/app/api/generations/**`、`docs/ai-generation-infrastructure.md`

### 第三方 / 待核

23. Lyria 4 定价与规格报道（2026-12-16，第三方）：https://www.inreels.ai/blog/lyria-4-pricing
24. Suno API 状态汇总（2026-11，第三方）：https://topai.one/image-video/suno-api/
25. AI 音乐模型概览（2026-10，第三方）：https://soundgen.ai/ai-music-models

> 说明：供应商价格、限流与条款会变化，以上以 2026-12-31 可查页面为准；正式接入当天需再次核对。
