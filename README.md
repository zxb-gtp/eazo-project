# 午夜霓虹（Midnight Neon）

一个最初运行在 [Eazo](https://eazo.ai) 平台内的**移动端 AI 音乐与节奏游戏社区**。用一句话调用阿里云百炼 **HappyShrimp 2.0** 生成约 45–60 秒的真实 AI 歌曲（或降级本地确定性合成、导入本地音频），得到配套动态谱面，发布到社区广场供他人点赞、举报治理、游玩与 Remix 再创作。

前端是深色沉浸式「手机框 + 底部三 Tab」UI（广场 / 创作 / 我的），后端用 PostgreSQL（Drizzle ORM）存储作品、AI 生成任务、用户、点赞与治理审计数据，认证默认托管给 Eazo SDK。

## 核心玩法

1. **创作**：在创作工作台输入一句 prompt（或在浏览器导入本地音频），生成音乐与谱面，调节模板、BPM、难度后发布。
2. **游玩**：进入作品页用节奏游戏玩法试玩，支持三种模式（4/6/8 轨 `lane`、无轨 `trackless`、圆盘 `ring`）与三种音符样式（点按 / 长按 / 混合）。
3. **社区**：在广场发现作品，按最新 / 最热排序，按模式、难度、BPM 筛选，按标题 / 作者 / 标签搜索；点赞、游玩、一键 Remix 再创作。

### 关于「AI 生成」与本地合成兜底

V1 默认创作入口调用**阿里云百炼 HappyShrimp 2.0**（`happyshrimp-2.0`，仅北京 `cn-beijing` 区域）：支持纯音乐/人声切换（模型自动写歌词与分时歌词）、45–60s 时长目标、异步任务轮询与后台收尾（Cron `*/2` 分钟 + 路由 `after()` 节流兜底）、下载与时长校验（不达标免费重生成 1 次）、对象存储持久化与试听签名 URL，任务与作品默认开启 `enable_aigc_watermark`（AIGC 水印）与「AI 生成」标签。

平台内置了**成本控制护栏（只告警不拦截）**：单用户每日配额（默认 3）与在途并发上限（默认 2，PG 咨询锁原子预占）、`clientRequestId` 幂等、跨实例共享熔断器（存 `provider_circuit_breakers` 表，`pg_advisory_xact_lock` 串行化 + 半开探测租约，DB 异常时降级本进程熔断）、下载/上传失败重试上限与成本阈值告警（Webhook/stdout）。

**本地合成兜底**保留完整能力：不调用外部模型，按 `(bpm, chartSeed)` 用 `OfflineAudioContext` 确定性合成 synthwave，AI 超时/失败/配额不足时可一键降级（发布标「本地合成」）；本地预览设 `EAZO_LOCAL_PREVIEW_MOCK=1` 或开发环境未设 `HAPPYSHRIMP_ALLOW_DEV_CALLS=1` 时不会意外产生付费百炼调用。

## 技术栈

| 层次 | 选型 |
|---|---|
| 框架 | Next.js 16（App Router）+ React 19 + TypeScript |
| 运行时 / 包管理 | Bun（`bun.lock` 已提交） |
| 样式 | Tailwind CSS 4 + CSS 变量霓虹主题 |
| 数据库 | PostgreSQL + Drizzle ORM + drizzle-kit |
| 平台 SDK | `@eazo/sdk`（认证 / 用户 / 通知）、`@modelcontextprotocol/sdk`（MCP） |
| 国际化 | i18next，中英双语 |
| 部署 | Vercel（含 Cron 配置） |

## 快速开始

安装依赖（推荐 Bun）：

```bash
bun install
```

若安装过程卡在 `sharp` 的本地库构建，可改用：

```bash
SHARP_IGNORE_GLOBAL_LIBVIPS=1 bun install
```

配置环境变量后启动开发服务器：

```bash
cp .env.example .env   # 然后填入你的密钥与数据库连接串
bun dev
```

浏览器打开 [http://localhost:3000](http://localhost:3000) 即可看到应用。完整功能（登录、作品、通知）需要 Eazo 平台密钥和 PostgreSQL 数据库。

## 环境变量

复制 `.env.example` 为 `.env` 并填写，主要配置项：

| 变量 | 说明 |
|---|---|
| `EAZO_PRIVATE_KEY` | Eazo 开发者私钥（64 位 hex），服务端解密会话令牌用，**不可暴露给浏览器** |
| `EAZO_APP_ID` | Eazo 应用 ID |
| `DATABASE_URL` | PostgreSQL 连接串 |
| `CRON_SECRET` | 定时任务（每日推送、成本摘要、后台收尾）与内部内容治理接口共用的 Bearer 密钥 |
| `HAPPYSHRIMP_WORKSPACE_ID` / `DASHSCOPE_API_KEY` | 阿里云百炼北京区域 Workspace ID 与 API Key（需开通 `happyshrimp-2.0`，账户需有余额） |
| `HAPPYSHRIMP_ENABLED` / `HAPPYSHRIMP_ALLOW_DEV_CALLS` | 百炼总开关（默认 true）/ 本地付费调用显式放行开关（开发/预览默认拦截，`ALLOW_DEV_CALLS` 生产禁设） |
| `AUDIO_STORAGE_DRIVER` / `AUDIO_STORAGE_*` | 音频存储驱动（`auto`/`eazo`/`s3`/`none`）；默认 `auto` 优先用 S3 私有桶（若 5 项齐全），否则用 Eazo 内置对象存储 |

可在 Eazo 开发者设置中生成平台密钥对。配额、并发上限、熔断、重试、存储与成本告警全部可调环境变量及注释见 `.env.example`（运行前确保已执行数据库迁移 `bun run db:migrate` 或 `npm run db:migrate:node`）。

## 项目结构

```
src/
├── app/                       # 页面（广场 / 创作 / 我的 / 作品播放）与 API 路由
├── components/                # community / create / rhythm / layout / user-profile 等 UI
├── lib/
│   ├── db/                    # Drizzle 7 张表（users/tracks/track_likes/generation_jobs/track_reports/moderation_logs/provider_circuit_breakers）与迁移 0000–0005
│   ├── music/                 # 百炼 HappyShrimp 客户端、任务状态机/收尾服务、熔断、存储、时长与歌词、成本告警、播放解析
│   ├── game/                  # 音频引擎、动态时长谱面、模板、BPM、封面、随机数等游戏逻辑
│   ├── community/             # 广场服务端筛选、keyset 游标编解码与排序纯函数
│   ├── moderation/            # 举报枚举校验与内部治理 Bearer 鉴权
│   ├── notifications/         # 通知文案构造与用户通知端口
│   ├── mcp/                   # MCP 只读工具（list_tracks 支持筛选+游标 / get_track / list_my_tracks）
│   └── api/                   # 前端 API 客户端封装
└── i18n/locales/              # 中英语言包
```

## 文档

- [ARCHITECTURE.zh-CN.md](./ARCHITECTURE.zh-CN.md) —— 深度架构解读（**2026-12-31 已全面更新，了解真实功能与实现原理请看这份**）
- [AI 音乐生成：存储与数据库决策](./docs/ai-generation-infrastructure.md) —— 百炼存储/数据库/成本护栏与收尾验证记录
- [社区广场服务端筛选、游标分页与 MCP 筛选](./docs/community-feed-query.md) —— `/api/tracks` 与 `list_tracks` 契约及实测证据
- [优化说明](./docs/优化说明.md) —— 近期功能优化内容与验证方式
- [增量优化 PRD](./docs/增量优化PRD.md) / [优化设计方案](./docs/优化设计方案.md) / [QA 验证报告](./docs/QA验证报告.md)

> ⚠️ 请勿执行 `scripts/cleanup-demo.ts`：它会把项目重置回脚手架模板，摧毁业务代码与数据。

## 部署

项目已配置 `vercel.json`（构建命令、CSP 响应头与 Cron）。可参考 [Vercel 部署文档](https://vercel.com/docs) 导入仓库部署，并先在 Vercel 环境变量中配置上表各项。
