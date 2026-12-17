# 午夜霓虹（Midnight Neon）

一个运行在 [Eazo](https://eazo.ai) 平台内的**移动端音乐节奏游戏社区**。用一句话生成、或导入本地音频，得到一首 48 秒的合成音乐和配套谱面，发布到社区广场供他人点赞、游玩与 Remix 再创作。

前端是「手机框 + 底部三 Tab」的沉浸式 UI（广场 / 创作 / 我的），后端用 PostgreSQL 存储作品、用户与点赞数据，认证完全托管给 Eazo SDK。

## 核心玩法

1. **创作**：在创作工作台输入一句 prompt（或在浏览器导入本地音频），生成音乐与谱面，调节模板、BPM、难度后发布。
2. **游玩**：进入作品页用节奏游戏玩法试玩，支持三种模式（4/6/8 轨 `lane`、无轨 `trackless`、圆盘 `ring`）与三种音符样式（点按 / 长按 / 混合）。
3. **社区**：在广场发现作品，按最新 / 最热排序，按模式、难度、BPM 筛选，按标题 / 作者 / 标签搜索；点赞、游玩、一键 Remix 再创作。

### 关于「AI 生成」

当前版本的生成是**本地确定性合成**，并非调用大模型：BPM 与难度由 prompt 的关键词 / 正则推断，音乐通过 `OfflineAudioContext` 现场合成，谱面与封面由种子伪随机数（`mulberry32`）推导。因此数据库只保存少量参数，任何客户端都能凭参数复现完全一致的作品——这是分享、复现与 Remix 成立的基础。进度条是生成过程的动画反馈。接入真实模型是后续规划项。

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
| `CRON_SECRET` | 每日通知摘要 Cron 接口的鉴权密钥 |

可在 Eazo 开发者设置中生成密钥对。其他 AI 计费相关变量见 `.env.example` 注释。

## 项目结构

```
src/
├── app/                       # 页面（广场 / 创作 / 我的 / 作品播放）与 API 路由
├── components/                # community / create / rhythm / layout / user-profile 等 UI
├── lib/
│   ├── db/                    # Drizzle 表结构与查询（users / tracks / track_likes）
│   ├── game/                  # 音频引擎、谱面、BPM、封面、随机数等游戏逻辑
│   ├── community/             # 广场筛选与排序纯函数
│   ├── notifications/         # 通知文案构造
│   ├── mcp/                   # MCP 只读工具（list_tracks / get_track / list_my_tracks）
│   └── api/                   # 前端 API 客户端封装
└── i18n/locales/              # 中英语言包
```

## 文档

- [ARCHITECTURE.zh-CN.md](./ARCHITECTURE.zh-CN.md) —— 深度架构解读（**了解真实功能与实现原理请看这份**）
- [优化说明](./docs/优化说明.md) —— 近期功能优化内容与验证方式
- [增量优化 PRD](./docs/增量优化PRD.md) / [优化设计方案](./docs/优化设计方案.md) / [QA 验证报告](./docs/QA验证报告.md)

> ⚠️ 请勿执行 `scripts/cleanup-demo.ts`：它会把项目重置回脚手架模板，摧毁业务代码与数据。

## 部署

项目已配置 `vercel.json`（构建命令、CSP 响应头与 Cron）。可参考 [Vercel 部署文档](https://vercel.com/docs) 导入仓库部署，并先在 Vercel 环境变量中配置上表各项。
