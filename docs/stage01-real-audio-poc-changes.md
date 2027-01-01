# 午夜霓虹「阶段 0+1 真实内核 + 原型原生界面去假数据收口」交付说明

最后更新时间：2027-01-01（收口完成并实测；同日追加「5 首网上免费歌曲 + 真实封面」测试并通过 5/5 全链路实测，UTC+8）
工程根目录：`C:\Users\15203\Desktop\eazo-project`
当前 Git HEAD：`941a53d05276ecaf5af79aff0d8b7a86e1fd1b04`（**全程未 commit、未 push、未 reset、未 stash**；本次收口**未改 DB schema、未执行任何 migration 命令、未调用任何付费模型接口、未充值**）

---

## 一、一句话结论

- **去假数据收口已正式落盘并通过全量验证与真实浏览器走查**：并行原型还原会话已于 **16:30:54** 输出最终回复彻底退出（确认空闲近 1 小时、无探针/`next build` 进程），本会话于 **17:30** 以幂等补丁方式将去假数据改动一次性原子写入工程（零新增自造 DOM 块，DOM 结构/class/id 与参考原型原生槽位一致），并完成了后续 lint/测试收尾。
- **四项硬性工程检查全部通过**：`tsc --noEmit` **0 错误**；全量 `eslint src` **0 error / 0 warning**；`src/lib` 全量单测 **211 / 211 通过（0 失败）**；`npm run build` **exit 0（21/21 静态页生成、全部路由编译通过）**。
- **真实 Chromium 浏览器实测通过（无路由 mock 假数据，仅拦截非 GET 写请求保护 DB）**：详情浮层 0 条假评论种子、评论数真实为 0、假分享数字已移除、AI 示例卡无真实音频时提示「该作品暂无可播放的真实音频」而不播放合成器；本地合成曲真实 WAV 播放、进度条推进、点击 seek、暂停均正常；未登录发评论提示登录并唤起 Eazo SDK 原生登录弹窗，草稿保留、不插入假评论。浏览器 `pageErrors = 0`，外发网络请求仅为字体、Eazo brand/analytics，**0 次百炼/付费接口请求**。
- **本地预览说明**：最新收口构建已在 **http://localhost:3102** 运行（可直接打开查看）。3100 端口仍是已退出会话遗留的旧预览进程（未擅自结束）。本地 `.env.local` 当前开着 `EAZO_LOCAL_PREVIEW_MOCK=1`（原型示例卡预览开关），且当前数据库真实已发布作品数为 **0**（详见第六节）。

---

## 二、仓库外备份与并行会话合并说明

1. **动手前全量备份**：`C:\Users\15203\Desktop\eazo-project-backups\pre-stage01-20270101-141243`
2. **并行冲突保全快照**：`C:\Users\15203\Desktop\eazo-project-backups\session-stage01-conflict-snapshot-20270101-144037`
3. **本次去假收口写前自动备份（9 个被改文件原貌）**：
   `C:\Users\15203\Desktop\eazo-project-backups\pre-cleanup-2027-01-01_09-30-37`（UTC 时间命名，对应本地 17:30:37）
4. **并行会话产物吸收情况**：并行会话完成并已退出后，其原型原生组件全部保留：
   - 创作页原型原生 `<LyricsCard>`（`#lyrics-card` / `#lyric-mode-switch`），手搓 `.lyric-mode-row` 在并行会话中已被移除（浏览器实测 DOM 中 `.lyric-mode-row` 数量为 **0**）。
   - 结果卡对齐原型 `renderResult`（`#result-title-input`、`#result-lyrics-block`、`#result-edit-lyrics-btn`、`.result-more`、`<p class="demo-note">` 原生槽位）。
   - 详情浮层 `usePlayerPager` + `PlayerPeek` 上下滑分页（`#player-pager` / `#player-peek-prev` / `#player-page-current` / `#player-peek-next`）完整保留。
   - `rhythm-game.tsx` 接真实音频 buffer 与真实 `timedLyrics`（无 `generateAiLyrics` 假歌词时间）。

---

## 三、5 项用户拍板口径逐项最终落地情况

### 口径 1：DOM、样式、文案以参考原型原生结构为准，不新增自造 UI 块；假音频、假歌词时间、假歌词文本、假评论种子换成真实实现或隐藏

| 假数据 / 旧问题 | 最终真实实现或隐藏方式（全部在原槽位内，零新增 DOM 块） | 状态 |
| --- | --- | --- |
| **详情试听假音频（`PreviewSynth` 合成器冒充 AI）** | `src/components/community/player-overlay.tsx` 移除 `PreviewSynth`，改用不可见 `new Audio()`：AI 曲播 `track.audioUrl`（无则 `fetchTrackById` 补拉签名 URL），仍无真实 URL 时点播放 toast「该作品暂无可播放的真实音频」且**不播放**；`local_synth`（含已发布改编曲）用 `renderDeterministicSynth` + `encodeWav16Bit` 真实渲染 WAV Blob 播放，切歌/关闭 `revokeObjectURL` 并 `pause`；底栏圆球 `#nav-create-btn`（原型原生 `player-mode`/`is-playing` 交互）控制播放/暂停；`#player-progress` 点击 seek 直接设 `audio.currentTime` | ✅ 代码落地 + 浏览器实测通过 |
| **假评论种子与假即时回复（`seedComments` / `PLAYER_DEMO_USER`）** | `src/components/community/player-context.tsx` 移除 `seedComments` 回退与本地伪造插入，评论走 `fetchTrackComments`（新增 `commentTotals` 存真实总数）；失败/404（如本地示例卡不在 DB）置真实空列表 `[]` 与 `total = 0`。`src/components/community/player-comment-sheet.tsx` 改为 `onSubmit` 返回 `Promise<boolean>` 且 **返回 true 才清空草稿**，提交中 `disabled` 防重复。未登录提示登录并调 `auth.login()`，返回 false | ✅ 代码落地 + 浏览器实测通过 |
| **假评论数、假回复数、假分享数、假点赞、假关注** | 评论数取真实 `commentTotals`；`PlayerPeek` 回复预览数从写死 `2` 改为 `Math.min(2, commentCount)`；`player-detail-content.tsx` / `player-peek.tsx` 去掉 `#player-share-stat` 内假分享数字 `<span>`（保留原型按钮、class、id、图标与复制链接分享功能）；点赞未登录引导登录，登录后调 `toggleLike` 以真实 `res.liked` 同步、失败回滚 toast；关注调 `setTrackFollow` 真实 API 更新，失败不弹成功 toast | ✅ 代码落地 + 浏览器实测通过 |
| **详情歌词页/署名假数据（`playerSlides` 假歌词、`· Demo 示例`）** | `player-detail-content.tsx` 新增导出 `buildRealPlayerSlides(track)`：有真实 `track.lyrics` 时每 2 行真实歌词一页；无歌词时用真实 `track.prompt` 折行（或标题）+ `[标题, "BPM …"]`，hashtag 只用真实 `track.tags[0]`（无则不显示）；`isSelf` 改真实 `user.id === track.userId`；`zh-CN`/`en-US` 的 `writerAiVocal`/`composerAi`/`composerLocal`/`composerImport` 去掉 `· Demo 示例` | ✅ 代码落地 + 浏览器实测通过 |
| **AI 模式假歌词预填与结果假歌词兜底** | `src/components/create/studio.tsx`：AI 生成 `lyricLines` 不再预填 `generateAiLyrics(prompt)`（仅自定义模式为用户 `userLines`）；`finishAiDraft` 的 `lyricsText` 只取真实 `job.lyrics`、真实 `job.timedLyrics` 文本或 `lyricSource === "user"` 的用户输入，删除模板假歌词 fallback；去掉试玩前空歌词拦截（保留发布空歌词校验与未试听 `previewed` 拦截） | ✅ 代码落地，单测通过 |
| **冒充 AI 补全的「帮我补全」假按钮** | `src/components/create/lyrics-card.tsx` 给原型原生 `#lyrics-complete-btn` 加 `hidden` 属性（节点与引用保留，界面不可见不触发）。原型原生「填入示例」（`fillExampleLyrics`）本身明示“已填入示例歌词，可以继续修改”供用户编辑，按原型原生交互保留 | ✅ 浏览器实测 `hidden=true` 且不可见 |
| **原型之外的导入改编确认弹窗与失实说明文案** | 原型无导入确认弹窗：删除 `studio.tsx` 自造的 `importConfirmOpen` 与第二个导入确认 `<DecisionSheet>`（保留原型登录确认弹窗）。导入改编说明放到**原型原生槽位**：结果卡 `<p class="demo-note">`（`create.resultFootNoteImport` = `导入原曲仅在本次会话内可玩；发布到广场的是同 BPM 的本地合成改编曲（非原曲音频）。`）、创作页底部 `#create-demo-note`、以及发布成功 toast（`create.importPublishedToast` 原为空串 bug 已补真实文案） | ✅ 代码落地，类型/lint/build 通过 |
| **试玩页假歌词时间 / 24 秒截断与「Demo 精简谱面」文案** | `rhythm-game.tsx` 与 `demo-track.ts` 使用真实音频时长与真实 `timedLyrics` 原 `startMs/endMs`（不压缩、不截 6 句）；BPM/相位用 `analyzeTempo` 生成谱面；`game.startSubNote`/`startNote`/`resultNote` 改为「完整曲目谱面 · 按真实节拍生成」等真实说明 | ✅ 单测通过，文案已落盘 |
| **其余 Demo 失实文案与空串** | `zh-CN.json` / `en-US.json` 同步更新（中英双语，保留所有其它 key 与插值）：`quotaPost`（去 `· Demo`）、`genSubAiEmpty`（去“刷新页面可重置 Demo”）、`genSubImport`、`importPickLine1/2`、`fileDetail`（改真实本地解码/BPM 检测）、`stageImport1`/`genStepsImport1/2`、`genNoteAi/Other/VocalUser/VocalAi`（去“Demo 模拟/不调用真实模型”假话）、`resultFootNoteAi/Local/Import`、`commentFootNote`（改「评论来自社区真实用户，登录后即可参与讨论」）等；新增 `player` 7 个真实 toast key（评论/点赞/关注登录与失败提示、无真实音频提示） | ✅ 浏览器实测界面文本确认 |

**保护纯函数未改**：`src/lib/tracks/player-model.ts`（`seedComments` 等）与 `src/lib/tracks/lyrics.ts`（`generateAiLyrics`）代码未改，去假全部在组件层不调用/不渲染实现（`generateAiLyrics` 仅保留在原型原生「填入示例」按钮的主动示例填充中）。

### 口径 2：保留“生成前自己写歌词”可选项，透传 `input.lyrics`，限 500 字 / 8 行，纯音乐互斥，不做生成后改词重唱

- 入口统一为原型原生 `#lyrics-card` → `#lyric-mode-switch`（`AI 写词` / `自己写` 两个原生 tab），无重复开关。
- 仅当 `voice === 'vocal'` 且 `lyricMode === 'user'` 时把 `customLyrics` 传给 `createGeneration` → 后端 `generation-service.ts` 传 `happyshrimp.ts` 的 `customLyrics` → 原样放入官方 `input.lyrics`（不改写、不拼进 prompt）。纯音乐互斥（`custom_lyrics_instrumental` 网络请求前拦截）。输入上限 `500` 字 / `8` 行（`user-lyrics.ts`），官方 `input.lyrics` 上限 5000 字符对齐。
- **不做生成后改词重唱音频**：结果卡 `#result-edit-lyrics-btn` 修改后只更新发布歌词文本，toast `create.lyricsUpdatedToast` 明确为「**歌词文本已更新（原曲音频不变），发布时使用这一版**」。（原型原生 `#lyrics-ai-hint` 文案「会根据你的描述生成主歌 + 副歌，生成后还能改。」为原型原文，按原型保留。）

### 口径 3：本地玩原曲（仅会话内），发布为同 BPM/模板本地合成改编曲（不上传、不持久化原音频）

- `src/lib/game/audio-session.ts`：`IMPORT_SESSION_AUDIO_KEY` 模块内存 `Map` 传递 `AudioBuffer`，不上传、不落库、不写 `sessionStorage`（只存 `importMeta` 元数据，内存 buffer 丢失时提示重选）。
- 解码用单例 `AudioContext`（不 close），失败如实报错（无“假装 120 BPM”兜底），成功用 `analyzeTempo` 实测 BPM 与 `phaseSec`。
- 发布落库（`src/app/api/tracks/route.ts`）：`imported` 落 `audioSource: "local_synth"`、`hasVocals: false`、`format: "wav"`、30–60s 合法时长，tags 去 `"外部导入"`、加 `"本地改编"` 并经 `withTruthfulSourceTag` 标 `"本地合成"`；发布前必须试听确认（服务端 `previewConfirmed === true` 否则 400 `preview_required`）。
- 前端说明改为原型原生槽位展示（见口径 1 表最后一项，不再用自造弹窗）。

### 口径 4：先备份，做阶段 0 + 阶段 1 零成本闭环与本地测试，不 commit / 不推送 / 不调付费模型 / 不动 schema

- Git HEAD 保持 `941a53d05276ecaf5af79aff0d8b7a86e1fd1b04` 未变；未执行任何 `git commit/push/reset/stash`。
- 本会话全程未执行任何 `ALTER`、migration 生成或 migrate 命令（工作区中可见的 `src/lib/db/schema/*`、`src/lib/db/migrations/0006_*` 等未提交改动均为本轮收口前早已存在于工作区的历史/并行改动，本次未触碰）。
- 全程未调用 HappyShrimp 创建任务接口（单测 fetch 全 mock，浏览器走查拦截一切非 GET 写请求）。

### 口径 5：暂不充值，备好默认 dry-run、带预算硬熔断的付费 PoC 脚本

`scripts/research/happyshrimp-paid-poc.mjs`（纯 Node 22 ESM，零第三方依赖）已就绪且此前实测 dry-run 与 4 项硬熔断拒绝路径通过：

1. **默认 dry-run**：不带 `--execute` 零 HTTP 请求、不建目录，打印 prompt / `input.lyrics` 预览与预估费用。
2. **双重授权 + 预算硬顶**：真跑必须同时传 `--execute --confirm-budget-cny <金额>` 且预算不低于套件预估；`--max-budget-cny` 默认 20，代码硬夹紧 `<= 50` 元，按「已提交数 × 0.2 + 0.2 <= 预算」实时熔断。
3. **限流与 5xx 防重复扣费**：并发默认 2（硬夹紧 1..4，官方上限 5）；查询间隔默认 3 秒；创建任务遇 5xx/网络超时**绝不自动重试创建**，标 `submit_uncertain`、记录抢救到的 `task_id` 并立即停止后续提交；支持同目录断点续跑跳过已成功下载 MP3 的项。
4. **超时与取消**：单任务默认 180s 标 `timedOut`，仅对 `PENDING` 任务 best-effort 调官方取消接口。
5. **结果目录强制仓库外**：默认写 `C:\Users\15203\Desktop\eazo-project-backups\paid-poc-results\<时间戳>\`，若 `--out-dir` 指向仓库内直接退出码 2 拒绝；密钥只打印尾 4 位脱敏，绝不写入结果文件。
6. **套件与指标**：
   - `smoke`：3 首（预估 **¥0.60**），充值/风险保证金就绪后先验证 Key、Workspace、计费与下载链路。
   - `quick`：15 首（预估 **¥3.00**），含 `natural` vs `duration-hint` 配对对照与 `4/5/6/7/8` 行自定义歌词用例；采集 `usage.output_audio_duration` 与 MP3 帧头解析双口径时长、歌词逐行一致率与 Levenshtein 相似度、`estimated` 行统计、结尾 3 秒 AIGC 语音水印与末句歌词重叠预警；实际扣费须到百炼费用中心核对。

---

## 四、收口最终实测验证结果（真实执行输出）

本机无 `bun`，使用 `node` v22.23.2 + `node_modules/tsx`（配 `scripts/research/register-bun-test.mjs` shim）+ `npm` 执行。

| 验证项 | 命令 / 方式 | 实测结果 |
| --- | --- | --- |
| TypeScript 类型检查 | `node node_modules/typescript/bin/tsc --noEmit --incremental false` | **exit 0，0 错误** |
| 全量 ESLint | `node node_modules/eslint/bin/eslint.js src` | **exit 0，0 errors / 0 warnings**（含 `player-overlay.tsx` 对 `usePlayerPager` 返回值解构为局部函数消除 2 处 `react-hooks/refs` 误报；清理未使用 import 1 处；DOM id/class 与手势行为不变） |
| `src/lib` 全量单测 | `node --import tsx --import ./scripts/research/register-bun-test.mjs --test --test-reporter=tap` 遍历 `src/lib/**/*.test.ts` | **tests 211 / pass 211 / fail 0**（去 Demo 文案后，仅将 `player-model.test.ts` 中 2 处硬编码期望字符串同步为去 Demo 后的新文案，`player-model.ts` 代码逻辑未动） |
| 生产构建 | `npm run build` | **BUILD_EXIT=0**，`✓ Generating static pages (21/21)`，所有页面与 API 路由正常产出 |
| 浏览器真实走查（详情与评论） | 本机 Chromium（`chromium-1228`，390×844，zh-CN）访问 `http://127.0.0.1:3102/`，Playwright 拦截所有非 GET `/api/**`（防写库） | ① 详情 0 条种子评论（`副歌一进来就单曲循环了` 等均为 false），`#player-comment-count = 0`，`#player-replies-btn` = `查看 0 条回复 ›`，`#player-share-stat` 文本为空（仅图标），无 `· Demo 示例`。② AI 示例卡（`audioUrl=null`）点底栏 `#nav-create-btn` → toast「该作品暂无可播放的真实音频」，`navClass` 保持 `bottom-nav player-mode`（无 `is-playing`），进度 `0`。③ `local_synth`「像素心跳」点 `#nav-create-btn` → `navClass = bottom-nav player-mode is-playing`、`playLabel = 暂停`、2.5s 进度从 `0%` 走到 `3.61%`；点进度条 65% 处 seek → 进度到 `66.18%`（含 0.8s 续播推进）；再点暂停 → `navClass` 去掉 `is-playing`、`playLabel = 播放`、进度停在 `66.23%`。④ 打开 `#comment-layer`：`#comment-total = 0`、`.comment-item` 数量 `0`、`.comment-list-note` = `评论来自社区真实用户，登录后即可参与讨论`；输入草稿点发送 → toast「登录后再发表评论」并唤起 Eazo SDK 原生登录弹窗，`itemCount` 仍为 `0`、草稿 `测试草稿不应在失败时丢失` **完整保留**（`draftKept: true`）。全程 `pageErrors = []`、业务写请求发出 `0` 次、百炼/付费外发请求 `0` 次 |
| 浏览器真实走查（创作页） | 访问 `http://127.0.0.1:3102/create` 并切「带人声 → 自己写」 | `#lyrics-card` 存在（切带人声后显示）、`#lyric-mode-switch` 存在、`.lyric-mode-row` 数量为 **0**；`#lyrics-complete-btn` 存在但 `hidden = true` 且不可见（界面仅保留原型「填入示例」）；`#quota-row` 文本 `今日剩余 3 / 3 次 失败 / 取消 / 超时不扣次`（无 `· Demo`）；`#create-demo-note` 为真实调用与退次说明；`#lyrics-input` 输入两行自定义词后值正确、`#lyrics-count` 显示 `2 行 · 16 / 500`。截图人工目视核对：无自造 UI 块，卡片、歌词卡、底栏圆球均为原型原生外观（顶部白色横幅为 AGENTS.md 强制保留的 Eazo brand-banner 脚本在普通 Web 预览下的原生横幅，WebView 内自动不挂载） |

### 按原型原生保留的元素（不要误删）

以下元素/属性/文案经核对确为原型 `midnight-neon-demo.html` 原文，按「以参考原型原生结构为准」铁律保留：

- 创作页顶部 `<span class="demo-tag">DEMO</span>`（原型 L1028 原生角标）。
- 详情 `#player-coin` 的 `aria-label="金币（Demo 示意）"` / `title="金币（Demo 示意）"`（原型 L1336 原生属性，屏幕不可见）。
- 创作页 `#lyrics-ai-hint`「会根据你的描述生成主歌 + 副歌，生成后还能改。」（原型 L1137 原文；改词后 toast 已明确「原曲音频不变」）。

---

## 五、本地预览与端口现状（重要）

1. **最新收口构建预览入口**：**http://localhost:3102**（已执行最新 `npm run build`，`next start -p 3102` 正在后台运行）。
   - 注意 **http://localhost:3100** 仍是已退出的并行会话之前启动的旧 `next start` 进程（PID 680，本会话未擅自结束它）。由于 `.next` 已被最新构建覆盖，旧进程可能加载旧 chunk 清单，**看最新效果请使用 3102**（或自行结束后重启 3100）。
2. **广场列表现状（`EAZO_LOCAL_PREVIEW_MOCK` 开关）**：
   - 当前 `.env.local` 中 `EAZO_LOCAL_PREVIEW_MOCK=1`。该开关开启时，服务端 `/api/tracks` 返回 `src/lib/preview-mock.ts` 里的原型 `SAMPLE_TRACKS` 示例卡片（`id` 为 `00000000-...-000N` 形式，不在数据库作品中；`audioUrl` 为 `null`）。生产环境不开此开关。
   - 实测当前 `DATABASE_URL` 指向的 PostgreSQL 中**真实已发布可见作品数为 0**（用进程级临时覆盖 `EAZO_LOCAL_PREVIEW_MOCK=0` 起 3103 端口只读请求 `GET /api/tracks?limit=20` 返回 `HTTP 200 COUNT=0`，证明 DB 连接正常、库内无已发布作品；该 3103 临时实例验证后已关闭，未改 `.env.local` 文件）。
   - 因此在本地预览示例模式下：AI 示例卡无真实 `audioUrl` 会诚实提示无真实音频；评论接口对这些示例 UUID 返回 404，前端显示真实 `0` 条与空列表；`local_synth` 示例卡用真实确定性合成播放。若希望广场直接读取数据库真实作品，将 `.env.local` 中 `EAZO_LOCAL_PREVIEW_MOCK` 改为 `0` 后重启服务即可（当前空库时会显示原型原生空态，需先真实生成/发布作品）。

---

## 六、未验证边界（如实标注 `[待核]`）

1. **真实 HappyShrimp 付费生成链路未跑** `[待核]`：按拍板暂不充值、未调付费接口。`input.lyrics` 实际不改写率、`timed_lyrics` 的 `estimated` 占比、45–60s 自然时长与注入时长真实命中率、排队/生成耗时、5xx 与失败/取消任务的实际扣费口径、结尾 3 秒 AIGC 语音水印与末句歌词重叠情况，均需后续充值/保证金就绪后运行 PoC 脚本实测（建议先跑 ¥0.60 的 `smoke`）。
2. **真实登录态 + 数据库真实作品下的写操作端到端未走** `[待核]`：代码已实现（评论 `createTrackComment` 落库并同步 `total`、点赞 `toggleLike` 同步 `liked`/`likesCount`、关注 `setTrackFollow`），本次因 DB 已发布作品为 0、浏览器无真实 Eazo 登录态且为保护数据全程拦截了业务写请求，未在浏览器里实测「登录后发表评论成功并落库」「真实 AI 曲签名 `audioUrl` 拉流播放（含跨域/过期刷新）」「导入真实音频并发布后改编曲出现在广场」的完整闭环。
3. **真实 Eazo Mobile WebView 与外部导航行为未实测** `[待核]`：WebView 内 SDK 登录跳转回跳、Web Audio 首次手势解锁、`ctx.onstatechange` 来电/切后台中断自动暂停与恢复、上下滑分页手势与点击试听冲突、导入大文件解码内存峰值，需在 Eazo 真机环境走查。
4. **多实例 Postgres 并发 CAS 未做真实多连接压测** `[待核]`：`generation-jobs.ts` 时长重投为单条原子 `UPDATE ... WHERE ... RETURNING` SQL + 在途计数查询；单测基于 `MemoryStore` 原子语义模拟通过，多实例 Serverless 真实并发隔离仍需连库压测。
5. **BPM 相位在复杂真人混音歌曲上的准确率未做标注集回归** `[待核]`：当前精确命中验证基于合成鼓/四四拍基线信号；导入弱拍起拍、变速、半速/倍速歧义流行歌的准确率未系统回归，前端导入实测后已 toast 提示 BPM 为估算值。

---

## 七、追加：5 首网上免费歌曲（CC BY）+ 真实封面测试（2027-01-01 晚）

### 1. 选源与版权口径（实测可追溯）

- **选源过程**：本机国内直连无代理环境下，`archive.org`、`upload.wikimedia.org`、`cdn.pixabay.com` 连接超时/被拒，部分免费音乐站 SSL 失败或 403；最终从 **Free Music Archive（freemusicarchive.org）** 通过 Chromium 渲染单曲页逐一核实并提取官方 MP3 下载地址与**该单曲页自身的封面图地址**。
- **版权门槛**：5 首全部为纯 **CC BY**（4 首 CC BY 4.0、1 首 CC BY 3.0，**排除任何含 NC 非商业条款的曲目**），FMA 元数据均标明 `aiGenerated: "No"`。因此前端全部如实标 `audioSource: "imported"`（显示原型原生徽标 **`↗ 外部导入`**），**绝不贴「AI 生成」**。
- **诚实字段**：时长取 Chromium `decodeAudioData` 真实解码毫秒数；点赞/试玩初始为 **0**（不虚增热度、不抢占默认「最热」榜前排）；无官方歌词文本故 `lyrics`/`timedLyrics` 均为 `null`（不造假歌词，试玩歌词位显示原声提示）；无新增任何自造 UI 容器。
- **来源署名文件**：
  - `public/demo-music/CREDITS.txt`（完整曲名/作者/来源页/原始 MP3 与封面 URL/许可证链接，满足 CC BY 署名要求）
  - `public/demo-music/manifest.json`（原始 URL、字节数、许可证等结构化元数据）
  - MP3 音频内容未做任何修改；封面缩放为 400×400 本地同源打包，避免外链防盗链/跨域失效。

| # | 曲目（本地 ID 后缀） | 作者 | 许可证与来源页 | 真实时长 | 玩法模板（估算 BPM） | 本地封面 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Motivational Synth Pop（`…0101`） | Orchestraman | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) · [来源页](https://freemusicarchive.org/music/orchestraman/synthpop-background/motivational-synth-pop/) | 71.340s（01:11） | `lane4-dot`（BPM 81） | `01-…-cover.webp` 霓虹键盘落日 |
| 2 | When the Leaves Leaf（`…0102`） | RoccoW | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) · [来源页](https://freemusicarchive.org/music/RoccoW/weeklybeats-2026/when-the-leaves-leaf/) | 245.394s（04:05） | `lane6-mixed`（BPM 90） | `02-…-cover.webp` 磁带插画 |
| 3 | Look At The Sky（`…0103`） | Joseph Sacco | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) · [来源页](https://freemusicarchive.org/music/joseph-sacco/synthwave-yt-shorts/look-at-the-sky/) | 60.000s（01:00） | `trackless-dot`（BPM 100） | `03-…-cover.webp` 跑车落日 |
| 4 | Crossing the Divide（`…0104`） | Kevin MacLeod | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) · [来源页](https://freemusicarchive.org/music/Kevin_MacLeod/Best_of_2014_1461/Crossing_the_Divide/) | 193.071s（03:13） | `ring-dot`（BPM 90） | `04-…-cover.jpg`《Best of 2014!》专辑封面 |
| 5 | Top Gun（`…0105`） | 1000 Handz | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) · [来源页](https://freemusicarchive.org/music/1000-handz/cc-by-free-to-use-synthwave-instrumentals/top-gun/)（作者要求署名 `1000Handz.com`） | 152.007s（02:32） | `lane6-mixed`（BPM 88） | `05-…-cover.webp` 1000HANDZ 标识 |

（本地 MP3 均位于 `public/demo-music/01…05-*.mp3`；预览完整 UUID 为 `00000000-0000-4000-8000-000000000101` 至 `…0105`。）

### 2. 代码改动（原型原生 DOM 不动，仅换数据来源与背景图）

- **数据来源与 API 透传**：`src/lib/preview-mock.ts` 新增 5 条固定 UUID 种子（追加在数组尾部，原 `…0001`–`…0009` 卡片 ID 与数量完全不变，`buildRow` 的 ID 尾段改为 `padStart(12,"0")` 防越界）；`src/app/api/tracks/route.ts`、`src/app/api/tracks/[id]/route.ts`、`src/app/play/[id]/page.tsx` 在构造 `audioUrl` 时优先取行上的真实 `audioUrl`（生产 DB 行无该属性，`??`/`||` 回退到原 `resolveTrackPlayback`，生产行为不变），并透传 `coverUrl`。
- **前端模型与 API 类型**：`src/lib/api/tracks.ts`（`TrackWithPlayback`）、`src/lib/tracks/demo-track.ts`（`DemoTrack` 与 `trackToDemoTrack` 条件透传 `coverUrl`）增加可选字段。
- **封面渲染（零新增 DOM 节点）**：`src/components/community/track-cover.tsx` 在有 `coverUrl` 时把图片设为原生 `.cover` 容器的 `background-image`（`background-size: cover`），仅对占位大字母 `.cover-mark`、光斑 `.cover-orb`、扫描线 `.cover-scan` 加内联 `display:none` 避免遮挡封面；所有原生子标签（含底部 `.cover-wave`）数量与类名与原卡片 100% 一致（浏览器实测比对通过）。详情大背景 `.player-card-bg`、上下滑预览 `.player-card-bg`、相关推荐 `.player-rec-cover` 同样只加背景图；调用点 `track-card.tsx`、`my-tracks.tsx`、`rhythm-overlays.tsx` 传入 `coverUrl`。
- **详情页内试听与试玩真实音频**：
  - `player-overlay.tsx`：不可见 `new Audio()` 的加载条件从仅 `ai` 扩展为「`ai` 或有 `track.audioUrl`」，优先把 `audio.src` 设为该曲真实 MP3，仍无 URL 的 `local_synth` 才走确定性 WAV 合成。
  - `rhythm-game.tsx`：新增 `effectiveDemoSynth = demoSynth && !track.audioUrl`（有真实音频 URL 时绝不退回 demo 合成器）；`ensureSongLoaded` 对带 `audioUrl` 的 `imported` 走 `fetch → decode → analyzeTempo` 并用 `TrackBufferPlayer` 播放真实 buffer；`toGameDemoTrack` 透传 `audioUrl`/`coverUrl`；歌词 ticker 对带真实 `audioUrl` 的 `imported` 曲目复用原型原生文案 `game.lyricOriginalImport`（避免把真实 MP3 误标为「实时合成音轨（Demo）」），`local_synth` 保持原文案。

### 3. 本次新增测试的实测结果（全部真实执行）

- **工程检查**：`tsc --noEmit` **0 错误**；`eslint src` **0 error / 0 warning**；`src/lib` 单测 **211 / 211 通过**；`npm run build` **成功**；只重启了 **3102**（旧 PID 11016/22716 已停，最新 PID 24552），3100（PID 680）未动。Git HEAD 仍为 `941a53d05276ecaf5af79aff0d8b7a86e1fd1b04`（未 commit / push / reset / stash，未改 DB schema、未跑 migration、未调付费接口）。
- **浏览器实测（Chromium 1228，390×844，拦截所有非 GET `/api/**` 保护数据库，全程 `pageErrors = []`）**：
  1. **广场「最新」tab（5/5 通过）**：前 5 名恰好是这 5 首（默认「最热」按点赞排，新歌 0 赞排在后面，点顶部「最新」即见）；5 张封面背景 URL 一一对应且经 `Image.decode()` 验证全部成功解码（非裂图）；徽标 5/5 为 `↗ 外部导入`、0 个 AI 徽标；`.cover` 子节点标签与 class 序列与原《霓虹雨夜》卡片完全一致。
  2. **详情页内试听真实 MP3（5/5 通过）**：通过原型原生事件 `mn:player-toggle-preview`（界面上的原生触发控件即详情打开时底部中央黄色播放圆球 `#nav-create-btn`）触发播放：5 首播放时均真实请求了各自的 `/demo-music/0X-*.mp3`（HTTP 200 / 206 流式加载成功），原生进度条 `#player-progress-fill` 持续推进；点击原生进度条 50% 位置后 5 首分别跳至 `50.59% / 50.11% / 50.68% / 50.15% / 50.23%`。详情页当前曲目的来源 chip 全部为 `外部导入`（测试脚本 `hasAiChip` 仅在第 5 首因 `querySelectorAll` 顺带读到了上下滑预渲染的相邻轨道《霓虹雨夜》的合法 AI chip 而报 true，非本曲标签）。
  3. **试玩真实原声打歌（5/5 通过）**：5 首逐一直开 `/play/<id>` 点击原生「开始演出」：5 首均加载并解码了对应真实 MP3，进入 running 后 HUD 时钟由真实音频推进且总时长精确匹配真实时长——`0:01 / 1:11 → 0:02 / 1:11`、`0:00 / 4:05 → 0:01 / 4:05`、`0:01 / 1:00 → 0:02 / 1:00`、`0:00 / 3:13 → 0:01 / 3:13`、`0:00 / 2:32 → 0:01 / 2:32`；开始页与 HUD 徽标均为 `↗ 外部导入`，歌词位显示「正在播放你导入的原声」（不含「实时合成音轨」字样）。走查中自动触发的 2 次 `POST /api/tracks/…/play` 播放计数请求被测试保护拦截，DB 零写入。

### 4. 本次测试的边界与注意事项（如实说明）

1. **BPM 为本地估算整数，非官方标注值**：这 5 首属于 Synth-pop / Chill / Ambient / Chiptune，起音脉冲不如鼓机干净，工程实时 `analyzeTempo` 对 5 首全部触发低置信保护（返回 `estimated: true`）。因此卡片与试玩谱面使用的 `bpm`（81 / 90 / 100 / 90 / 88）是我们用起音间隔直方图 + 网格相位得分估算的整数（其中 90 与 100 为双方法一致值），试玩谱面在 `estimated` 时按该 BPM 生成，节奏对齐精度不及强鼓点曲 `[待核]`。
2. **仅在本地预览 mock 模式下出现，不写入数据库**：这 5 首挂在 `src/lib/preview-mock.ts`，仅在 `.env.local` 的 `EAZO_LOCAL_PREVIEW_MOCK=1` 时由 `/api/tracks` 返回；未写 DB、未加 schema、未做对象存储上传。若要上线为全站可见的真实曲库，需后续正式建表入库 + 对象存储/CDN 分发（届时 CC BY 署名文案可直接从 `CREDITS.txt` 读取展示）`[后续规划，非现状]`。
3. **评论 404 显示 0 条是既定去假设计**：这 5 首不在本地 DB 中，详情请求 `/api/tracks/<id>/comments` 返回 404 时前端按收口逻辑显示真实 `0` 条评论，不造评论种子。
4. **如何复验**：浏览器刷新 `http://localhost:3102/` → 点广场顶部「**最新**」→ 前 5 张即真实封面新歌；点任意新歌封面打开详情 → 点**底部中央黄色播放圆球**试听真实 MP3（再点暂停，可点进度条跳播）→ 点卡片「试玩」或详情黄色「免费试玩」按钮进入真实原声打歌。
