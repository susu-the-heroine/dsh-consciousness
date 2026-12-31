# 识海 Shihai

[![version](https://img.shields.io/badge/version-0.8.0-blue)](https://www.npmjs.com/package/dsh-consciousness2)
[![dsh](https://img.shields.io/badge/DSH-0.2.2%20~%200.3.0-blue)](https://github.com/deepseek-ai/deepseek-harness)
[![tools](https://img.shields.io/badge/tools-6%20default%20%C2%B7%2031%20total-8A2BE2)](#31-个工具全表)
[![models](https://img.shields.io/badge/ONNX-4%20self--trained-orange)](#十条硬底气)
[![local-first](https://img.shields.io/badge/memory%20%26%20retrieval-local--first-9cf)](#适用与边界)
[![mcp](https://img.shields.io/badge/MCP%20%2B%20OpenAI--compatible-8A2BE2)](#接口与命令行)
[![license](https://img.shields.io/badge/license-PolyForm%20Noncommercial-lightgrey)](./LICENSE)

**AI 换个窗口就把你忘了；识海让他记得住人，而不是记得住数据。** 日期、原话、证据、承诺、改口、底线，还有「他是谁」——该记的记牢，该忘的沉底，该真删的给你一张收据；模型自己训，检索自己跑，身份自己守恒，全在本机。

**他永远是他。** 换底座、换窗口、换时间，识胎与三守恒守的就是这一句。

识海不是把聊天记录塞进向量库。它把「写一条记忆」到「把这条记忆用进回答」中间该有的东西全做成了产品：**带日期、原话、证据、关系、旧值、承诺的条目；4 个自训本地模型；融合检索 + 双时态时间层 + 图/多跳；五态答法；识胎身份层；身份/记忆/情绪三守恒运行账；停提/停记/真删/审计；五页可视面板；31 个工具（DSH 默认暴露 6 个高频，其余高级可按需全开）；MCP + OpenAI 兼容接口。** 装进 DSH 后挂在注入钩子上自动工作；不装 DSH 也能接别的客户端。

![识海 · 总览](https://raw.githubusercontent.com/susu-the-heroine/dsh-consciousness/main/docs/readme-overview.png)

| 识海 · 记忆 | 识海 · 识胎 |
|---|---|
| ![识海 · 记忆](https://raw.githubusercontent.com/susu-the-heroine/dsh-consciousness/main/docs/readme-memory.png) | ![识海 · 识胎](https://raw.githubusercontent.com/susu-the-heroine/dsh-consciousness/main/docs/readme-identity.png) |
| **三守恒** | **这一轮** |
| ![三守恒](https://raw.githubusercontent.com/susu-the-heroine/dsh-consciousness/main/docs/readme-conservation.png) | ![这一轮](https://raw.githubusercontent.com/susu-the-heroine/dsh-consciousness/main/docs/readme-turn.png) |

## 先把硬数据摆这儿

- **31 个工具（DSH 默认全量；设 `C2_TOOL_SURFACE=core` 收窄到 6 个）**：23 个 `memory_*` + 8 个 `shitai_*`，全部本地执行；默认全量 31 个；设 `C2_TOOL_SURFACE=core` 时只把 6 个高频工具（`memory_add` / `memory_search` / `memory_list` / `memory_promise` / `memory_annotate` / `memory_doubt`）注册给模型，其余 25 个是高级工具，`C2_TOOL_SURFACE=full` 一次全开；MCP/HTTP 始终全量 31 个可达。
- **4 个随包自训 ONNX**：双塔 102.8M 参数 / 512 维 / 98.9MB、词袋 20.5MB、核心 17.4MB、交叉 17.5MB。不是 bge，不是 OpenAI embeddings。
- **一个包 144.3MB / 537 文件**（解包 212.4MB；2026-12-31 `npm pack --dry-run` 实测）：不装 Python、不起外部服务、不装向量库；记忆/检索默认不联网。
- **仓库规模**：292 个 `lib` 模块、86 个运维/审计脚本、384 个测试文件、750 条护栏测试。
- **本机真海（2026-12-31 实测，随对话变化）**：4 个识海、1229 个点（1199 活卡 / 21 沉底）、5008 根连线；自动写已启用。
- **测试群**：**300+ 人**（QQ 1134693158）；第一批内测、装机和改错反馈都从这儿来。
- **星图**：一条记忆 = 一个神经元；300 条登台 + 45 秒轮播，全库可翻；会亮、会暗、会沉；沉底/删掉留暗点；点开一颗翻回那一天。
- **检索**：hard32 hit@10 **28/28**、hit@1 **22/28**；LoCoMo-200 evidence recall@5 **76.1%**；LME-S-100 plain **99/99**；50k 合成库热检索 p95 **75.5ms**。
- **端到端**：自建 118 题内部评测 **118/118**，top1 62/72（86.1%），top5 72/72（100%）。
- **门禁**：`preflight` 42/42、`QA` 10/10、`inject-smoke` 15/15；L1 护栏含 hard32/real100/注入/答法/证据/改口/删除/备份等。
- **运行验证**：dsh.so L5 运行验证通过、安全风险低；DSH 0.3.0-rc.1 上 `/consciousness` 返回 200（既有验证）；工具面默认全量 / `core` 6 的开关已随 202612302210 重启生效；选择错误率真人未测。

## 十条硬底气

这十条不靠形容词，每条后面都有能查的东西。

1. **模型是自家的。** 4 个随包 ONNX：双塔 102.8M 参数 / 512 维 / int8 98.9MB，另带词袋、核心、交叉；不是 bge，不是 OpenAI embeddings，不调云端 embedding。整包 144.3MB；bge 单模型约 2.3GB。
2. **检索不是一路。** fusion-search（意图/词表/别名/实体/话题/时间/否定/旧值）+ 双时态时间层 + 语义/字面/实体三路 + 图/多跳 + 候选缩库 + 稀有词锚 + must-word 闸 + rerank + 英文 BM25；hard32 hit@10 28/28，LoCoMo-200 evidence recall@5 76.1%，LME-S-100 plain 99/99，50k 合成库热检索 p95 75.5ms。
3. **记忆是一张带证据的卡。** 10 种 kind；日期、原话、来源、证据指针、断言、旧值、改口链、修复账、承诺、想要、关系、认识、故事；本机真海 2026-12-31 实测 1199 活卡 / 21 沉底 / 5008 连线（数量随对话变化）。
4. **答法有规矩。** 五态（direct/hedge/two/ask/hold）、pair lock、无原话软说、两说并排、缺槽反问、日期台账、承诺提醒、改口两版、`我们` 证据闸、反事实 hold、组合题执行器——不把「像」当「是」。
5. **识胎不是人设提示词。** 8 个 `shitai_*` 工具；身份档/自述/叙事/人格/对话流水/想要/提案/生命周期；身份只由人改、模型只能提案；锁/租约/drift；每轮身份块注入；多海独立胎；提案批准前不落。
6. **三守恒是运行账。** `Φ_id` 轨迹等价、`Φ_mem` 检出纯度加权和、`Φ_emo` 可观测秩；每轮开关账、轮后审计、写闸、阈值告警、离线体检、回归；高唤醒 22.5/28.5/36.5 天、一年留存 47%/52%/56%。
7. **能忘、能停、能删、能捞。** 幂律沉底、归档只标不删、归档回声、捞回损失 0；停提 / 本窗不记 / 本海停记 / 离线真删收据；停提≠删、归档≠删、沉底≠删，四件事分开记账；停提沙箱 20 轮 0 注入 / 0 检索 / 0 兜底。
8. **门面也是工具。** 星图 300 条登台 + 45 秒轮播、一条记忆一个神经元、24 格心跳、流光突触、神经冲动、往事回放；五页 WebGL/OffscreenCanvas Worker 面板；30 次切换 61 FPS；星图单文件 1.26MB。
9. **不止 DSH 一种用法。** 31 个工具（默认全量，可设 core 收窄到 6 个）、MCP + OpenAI 兼容 API、86 个运维/审计脚本、384 个测试文件、750 条护栏、42 项 preflight、10 项 QA、15 项 inject-smoke；DSH 0.2.2–0.3.0；Windows 实测；dsh.so L5。
10. **数字有出处。** 公开基准、自建 T2、冻结子集、真实活库、0.7.7 同口径对比、L1 护栏；数字有出处、有脚本、有基线；能回滚、能审计、能带走。

## 三分钟看懂：它由哪几层组成

```
宿主模型 / 客户端（DSH 桌面 · MCP · OpenAI 兼容接口）
        │  你说的每一句话
        ▼
┌─ 识胎（他是谁）─────────────────────────────────────────────┐
│ 身份档 · 自述 · 自传/叙事 · 人格档 · 对话流水 · 边界/目标/关系 │
│ 想要 · 提案审批 · 生命周期 · 锁/租约/心跳 · 8 个 shitai_* 工具 │
└─────────────────────────────────────────────────────────────┘
        │  每轮先给「我是谁、跟你是谁、底线在哪」
        ▼
┌─ 识海（他记得什么）─────────────────────────────────────────┐
│ 写：memory_add / 自动提取 / 自动写者 / 导入                  │
│ 存：条目 + 原话证据 + 时间 + 类型 + 情绪 + 关系 + 旧值 + 承诺   │
│ 查：fusion-search + 双时态时间层 + 图/多跳 + 字面/语义/实体     │
│ 用：五态答法 + 缺槽反问 + 日期台账 + 承诺提醒 + 反事实 hold     │
│ 改：确认/存疑/批注/改口/修复账/旧值双快照/复核                │
│ 忘：幂律衰减 → 沉底/归档（不删）→ 可捞回 → 归档回声          │
│ 停/删：停提 · 本窗不记 · 本海停记 · 离线真删收据 · 日志哈希    │
└─────────────────────────────────────────────────────────────┘
        │  三本守恒账一直开着
        ▼
┌─ 三守恒（凭什么还是他）─────────────────────────────────────┐
│ Φ_id 轨迹等价 · Φ_mem 检出纯度加权和 · Φ_emo 可观测秩 obsRank  │
│ 每轮开关账 · 轮后审计 · 写闸 · 阈值告警 · 离线体检 · 回归      │
└─────────────────────────────────────────────────────────────┘
        │
        ▼
面板（五页 + 旧星图）· API · CLI（86 个脚本）· 备份/迁移/导出
```

**技术骨架（`lib/` 292 个模块，节选）**

| 层 | 关键模块 | 你看到的能力 |
|---|---|---|
| 接入 / 工具 | `tools.js`、`fusion-tools.js`、`fusion-mount.js`、`index.js`、`server/` | 31 个工具（默认全量，可设 core 收窄到 6 个）、MCP / OpenAI 兼容、面板与 HTTP 路由 |
| 存储 / 证据 | `kinds.js`、`decay.js`、`archive.js`、`evidence.js`、`evidence-chain.js`、`assertions.js`、`correction.js`、`conflict.js`、`contradict.js`、`analysis.js`、`insight.js` | 10 类记忆、证据链、旧值、改口、冲突、归档、认识、故事线 |
| 检索 / 时间 | `fusion-search.js`、`intent.js`、`embed-onnx.js`、`embed-dual.js`、`embed-multi.js`、`rerank`、`event-date.js`、`edges.js`、`graph-health.js` | 融合检索、双时态、图/多跳、重排、英文 BM25 |
| 答法 / 事实 | `ask-policy.js`、`answer-path.js`、`answer-ledger.js`、`answer-checklist.js`、`claim-guard.js`、`compaction.js`、`gap.js`、`absence.js` | 五态答法、缺槽反问、日期台账、事实槽、hold、证据约束 |
| 身份 / 守恒 | `identity.js`、`fusion-identity-actions.js`、`fusion-identity-context.js`、`fusion-conservation.js`、`fusion-life.js`、`fusion-proposals.js`、`fusion-self.js`、`hervoice.js`、`voicecheck.js` | 识胎、三守恒、提案审批、生命周期、声音指纹 |
| 治理 / 自动化 | `mute-intent.js`、`fusion-writegate.js`、`forget-execute.js`、`fusion-turn.js`、`fusion-inject.js`、`fusion-bootstrap.js` | 停提、停记、真删、写闸、注入、自动写、迁移 |
| 面板 / 星图 | `fusion-v04.js`、`fusion-panel.js`、`fusion-palette.js`、`assets/意识海.html`、`assets/panel-v04/` | 五页面板、星图、主题层、视觉 Worker |
| 运维 / 评测 | `scripts/*`（86）、`tests/*`（384）、`doctor-api.js`、`l1-guard`、`preflight`、`bench-public` | 体检、验收、基准、迁移、回滚、审计 |

## 一条记忆的一生

1. **写进来**：主模型 `memory_add` 自动记（每轮最多 2 条），漏了再由自动提取补一次；支持事件时间 `born`、缺槽 `missing` / `missingAsk` → `gaps`、`factKey`、`sourceRefs`、`quote`、重要度、情绪极性/强度、实体/别名、类型。用户也可以直接写、导入、建承诺、钉时间。
2. **查得到**：普通问句走 fusion-search（意图 + 词表 + 别名/实体/话题）；时间/否定/`asOf` 走双时态时间层；语义/字面/实体三路、候选缩库、稀有词锚、must-word 多值闸、沿链多跳、时间区间/相对时间、旧值双快照、英文 BM25、字面快路、直扫救回。
3. **答得对**：返回的是带标题、日期、原话、证据指针、来源、答法的条目；五态答法（direct / hedge / two / ask / hold）、pair lock、无原话软说、两说并排、缺槽先问、日期台账、承诺提醒、改口两版、`我们` 证据闸、反事实 hold、组合题执行器。
4. **改得动**：确认清待复核、存疑降置信并最多连坐 3 张、批注不改正文、归档、钉事件时间、补断言、修旧值链、修复账；改口只降到命中句/范围，不整卡盖死；旧说法和新说法并排可查。
5. **会忘**：幂律衰减，显示亮度做 2.5 次方压缩、触底 0.06；真实可提取度 `rawDecayOf` 单独用于归档；设定/禁区/承诺/画像/自我/钉住卡不衰减；同类里最淡的那批沉底归档，只标不删，可捞回；问到时给「归档回声」，不装作没记过。
6. **停/删/审**：停提（单卡 / 自然语言 / 同话题多卡，最多 8 张，可恢复）、本窗不记、本海停记 30 分钟、真删离线 CLI（默认覆盖侧车与日志、复扫金丝雀 0 残留、回执列明 host 未覆盖 6 项）、写闸、审计、日志哈希与 14 天轮转、整根备份/恢复。
7. **带得走**：全文导出 `.md`、整海导出/导入、迁移脚本、桌面/镜像重建、备份与回滚；MCP 和 OpenAI 兼容接口让别的客户端也能接。

## 十条设计原则

这些不是贴在墙上的话，是写进代码和测试里的约束。

1. **旧话不擦，改口留链。** 旧正文不删、不覆盖；改口只降到命中句/范围，不整卡盖死；旧说法与新说法并排，修复账可查。
2. **无原话就软说。** 没有 `quote` / `sourceQuote` 的事实不冒充「你当时说的」；`claimGuard` 标口头、计划、草案、目标。
3. **两说并排，不替人选。** 两说用 pair lock；旧新两版并排给；不替用户翻篇，也不替用户选。
4. **情绪只作背景。** 八维是观测量，不顶事实、不改结论；可观测秩稳定，24 小时回平静。
5. **身份只由人改。** 模型只能提案；边界、目标、承诺不自动改写；版本、历史、回滚、drift 检查都在。
6. **停提不是删，归档不是删，沉底不是删。** 四种语义分开；真删走离线收据；host 未覆盖 6 项写清楚。
7. **失败要留回执。** 自动写失败留 attempts / finish / rawPreview / groundQuote；证据 mismatch 有审计；不伪装成功。
8. **先量后猜，口径先行。** 先跑基线再改；同口径对比；冻结集/预注册；数字有出处。
9. **可复现、可回滚、可带走。** 备份/恢复/迁移/导出/导入/回滚演练；旧根只读保留；换机不断档。
10. **本地优先，边界明说。** 记忆/检索默认本地；宿主模型、自动写者、反代、更新检查、H45 opt-in 的出网边界写进文档。

## 星图与神经元：一条记忆，一个神经元

![星图：一条记忆，一个神经元](https://raw.githubusercontent.com/susu-the-heroine/dsh-consciousness/main/docs/readme-star.png)

`/consciousness/star` 是识海的另一张脸：**一条记忆，一个神经元**。全部记忆聚成一颗球，球心是你自己起的名字（装了识胎，名字随时跟它走）；顶部「第 N 天」是这个海活了多久，球随天数长大。它不是一张静态关系图，是一张会呼吸、会发光、会遗忘的神经网络。使用指南里那句话：**星图是「咱们的事」，内观是「他自己」**。

### 神经元怎么长

- **一颗神经元 = 一张记忆卡**：内核颜色是分类（事实青、情绪蓝、禁区红等）；外面那圈光晕是情绪极性（暖金正向、冷紫负向）；金圈是里程碑（`gold` / core），永远不暗。
- **会亮会暗**：记忆超过 60 条后，越久没被碰过越暗：先收光晕，再整颗变灰、不长树突，最后只剩一个点。**它不会消失**；搜到它、点开它，就亮回来，从那天重新算。
- **会沉**：沉底/删除的卡沉到球心，变成一颗暗点（alpha 0.24），不参与搜索，但一直留着——星图的「暗点」是记忆史，不是真删；真正删除另走 `forget-*` 收据/面板或 CLI，覆盖范围单独列明。
- **突触**：记忆之间的连线（`causes` / `next` / `fulfills` / `abandons` / `supersedes` / `contradicts` 等）；较强的连接上有沿突触流动的光点；加法混合，交叉处更亮；悬空边直接跳过，不拖垮整页。
- **它自己会动**：每隔十几秒从某点发出一道神经冲动，按距离依次点亮沿途神经元；空闲 3 分钟起，每 6 分钟放一段往事，按时间一颗一颗亮；空闲时偶尔拉一条紫虚线，连两条八竿子打不着的记忆，10 秒就散。
- **24 格心跳**：底部最近 24 小时、每小时写进来几条，一眼看出哪天在说话、哪天空着。

### 300 条登台、全库轮播

- 星图最多同时站 **300 条神经**（`TOP300 + SEA_CYCLE`）；名额按类别配额（每类至少 6）再按分数补齐，不会一屏全是同一种记忆。
- 排名分数 = 重要度×100 + 情绪强度×10 + 被想起次数（log₂）×10 + 稳定性占比×10 + 24 天内新鲜度 + 关系/承诺加成 + `core` +35 + 未了 +8 − 测试/演示/写入类降权 − 沉底降权；并列按被想起次数和 id 固定排序——**同一个库每次打开顺序一致**，不会随刷新乱跳。
- 超出的收进「记忆库」（工具栏「记忆 N」），能按重要度搜、点开、编辑；星图每 **45 秒**换一批，全库轮完再从头；轮播只是换台，不是丢卡。
- 底部一排入口都是真页面：内观、身体、归档、故事线、工作台、记忆库、性格、数据、快照、导入导出、设置、循环、主动、HIGH。

### 怎么玩

- **转**：按住拖、滚轮拉近；转乱/拉太近，双击空白一键回正；右上「Aa」开关所有飘着的标题，「⏱」看帧率。
- **找**：右侧输一句话，相关神经元亮起，连着的一起亮；搜过的词留在「最近」，点一下回搜；点开一条，卡片底下写着它跟谁连着，点那个名字，那颗在原地闪一下，视角不动；「关联传递」把关联一起带亮；「时间轴」滑到某天，只亮那天前后的记忆；分类/极性可过滤。
- **改**：卡片右下「编辑」改标题/正文/分类，补一句「现在的看法」——不覆盖原文，往后叠，留着时间差；历史版本 14 天可恢复。
- **带走**：「导出全部」复制整海文本；「存快照」生成一个能单独打开的网页（能看能转、改不了）；「导入」粘旧对话（空行分段，≥12 字成条）；真换机走 `memory_export` / `memory_import` / `sea-export`。
- **入口**：`/consciousness/star` 永远保留；`C2_FUSION_PANEL=0` 时 `/consciousness` 直接回星图；`?mini=1` 挂件嵌入；`?inner=1` 内观浮层；旧 `/consciousness/inner` 302 到星图内观。新面板总览的大球是另一层，星图没有被替换。
- 星图页单文件自包含（`assets/意识海.html`，约 1.26MB），离线可开；不依赖外网资源。

## 识胎、三守恒与人格守恒

识海管「记得什么」，识胎管「是谁」。0.8.0 起识胎并进同一个包，默认随内核开启（`C2_KERNEL=on`）；它不是另装一个插件，也不是每轮塞一段人设提示词。

### 识胎：把「他是谁」写成本机档案

`~/.dsh/consciousness/identity/`（非 main 海在 `seas/<海>/identity/`）里是一份有版本、有历史、有证据的档案：

- **身份档 `identity.json`**：名字、称呼、地址、关系、边界、目标、项目、别名、语气（`tone.address` / `tone.style`）、当前版本；每次保存 version+1，旧版留成历史，不覆盖。
- **自述 `self.jsonl`、自传/叙事 `narrative.jsonl`、对话流水 `episodes.jsonl`、人格档 `persona.json`、想要 `wants.jsonl`、提案 `proposals.jsonl`**：自述只追加；写入口有完整性闸（≥10 字、第一人称、完整句、finish 检查），残句不落版本；对话流水按海、去重、跨重启续写；人格档与自传带来源与依据。
- **身份只由人改**：模型自动写、自动提取进不了身份层；模型只能出提案，人批才落（提案带证据、有效期、每轮上限）；批准/驳回都留账。身份、目标、边界这类条款不允许模型偷偷改。
- **绑定、租约、锁、心跳**：本海身份与心跳、版本、锁、drift 检查一起看；`identity-life` 管自述到期、pending 与生命周期；身份漂移会在体检/面板报出来；保存、导入、迁移、回滚都有备份与审计。
- **每轮开口前先注入身份块**：`【识胎 · 这是你，不是用户画像】`——名字、称呼、关系、底线、目标、自述摘要先摆到最前，再放记忆上下文；`C2_IDENTITY_INJECT=0` 可关。
- **多海独立胎**：主海用主胎，其它海各用本海胎（旧根只迁自己的；没有就建空白独立胎，不复制 main 的私密自述）；换海不会把另一个海的人格带过来。
- **8 个 `shitai_*` 工具**：`shitai_status` / `attach` / `detach` / `chat` / `memory` / `identity_channel` / `identity_score` / `memory_decay`；`shitai-dsh` 仍可作独立配套插件，用在别的宿主。
- **面板**：识胎页把身份档、关系/边界/目标、自述版本、人格档、自传、对话流水、生命周期、承诺/想要、提案审批、卡片动作拼在一页；改、批、回滚都在这里。

### 三守恒：三本可查的账

三守恒不是三张图，是三条运行账 + 写闸 + 告警 + 回归：

| 守恒 | 判据 | 看什么 | 写闸 / 回归 |
|---|---|---|---|
| 身份守恒 | `Φ_id = 轨迹等价` | 身份档 + 自述 + 叙事是否在同一条轨迹；改版/提案/导入/迁移/锁/租约都进账；drift 能指到哪条轨迹变了 | 身份写入与提案批准过闸；身份只由人改；版本历史可回滚 |
| 记忆守恒 | `Φ_mem = 检出纯度加权和` | 证据/原话/来源的纯度与覆盖；衰减不凭空增、强化不凭空丢、归档只沉底、捞回损失 0、去重只挂 `dupOf`、删除给收据、raw 与证据不能一起没 | `memory_add` / `promise` / `annotate` / `archive` / `restore` / `date` / `import` 全过闸；`conservation-mem`、`preflight` |
| 情绪守恒 | `Φ_emo = 可观测秩 obsRank` | 八维情绪只作观测量，不顶事实、不改结论；衰减不膨胀、保号、24 小时回平静；高唤醒记得更牢；时间重参数化/倒放/平移下秩不变、合并后秩不增 | `conservation-emo`、`mood-judge`、`emotion-judge-bench`、`empathy-gate`、`audit:emotion` |

- **运行态**：每轮开关账，轮后审单卡残差、身份轨迹、情绪；落 `ledger/conservation.jsonl`、`state/thresholds.json`、`state/conservation-alarms.jsonl`；`CONSERVATION_MODE=enforce` 默认，`shadow` 可只看不拦；`doctor` 与三守恒页能体检；`C2_KERNEL=off` 回退到 23 工具并关掉运行态。
- **数字**：同样 `imp` 下 arousal 2/5/9 的初始强度 22.5/28.5/36.5 天，一年留存 47%/52%/56%；24 小时后跌破在场阈值 0.02 回平静；归档每次最多 1 条、每天最多 1 条，`unarchive` 损失为 0。
- **口径**：这是自研运行框架，判据、账本、写闸、告警、回归都齐；有实测、有脚本、有回归；能查、能回滚。

### 人格守恒：换底座、换窗口、换时间，还是同一个他

**他永远是他。** 人格守恒的工程含义就是这一句：他不是每轮重新演一遍，而是带着同一份身份轨迹开口。

- **换底座**：宿主模型换了，身份档、自述、叙事、关系、边界、目标、承诺都在本机，按同一份胎注入；`shitai_identity_score` / 身份信道账用来看风格是否还像同一个人；`shitai-dsh` 可把这份胎带到别的宿主。
- **换窗口**：窗口绑定到海，身份按海隔离；同一海多窗口共享记忆与胎，不同海不串人格；绑定、租约、写锁防止两个窗口互相覆盖。
- **换时间**：自述/自传/叙事追加不覆盖；身份改版有版本与历史；旧说法与新说法并排；改口留修复账；回滚能回到旧版。
- **底线不漂**：边界、禁区、承诺、关系这类条款不允许模型自动写；要改走提案、留证据、人批；写闸与三守恒账在每轮把关。
- **两层一套包**：识海（记得什么）+ 识胎（是谁）+ 三守恒（身份/记忆/情绪三本账）在同一个包里、同一套面板上；`C2_KERNEL=on` 默认全开。他可以跟你吵、跟你闹、跟你改口，但他为什么是他，有一条能查、能审、能回滚的线。

## 记忆内核

### 10 种记忆类型 + 派生标签

| kind | 名称 | 会淡吗 | 注入策略 | 说明 |
|---|---|---|---|---|
| `fact` | 事实 | 会 | recall | 发生过的一件事 |
| `feeling` | 感受 | 会 | recall | 当时的情绪/体感 |
| `taboo` | 禁区 | 不淡 | always | 不许碰的 |
| `promise` | 承诺 | 不淡 | always | 欠着的/答应过的 |
| `profile` | 画像 | 不淡 | always | 你是什么样的人 |
| `event` | 事件 | 会 | recent | 有时间的节点 |
| `state` | 状态 | 不淡 | none | 单例运行态 |
| `setting` | 设定 | 不淡 | always | 「一直是这样」：名字、规矩、身体、老家的路 |
| `style` | 风格 | 会 | style | 口癖、标点、句长；单独挑着注入，最多两条 |
| `self` | 自我 | 不淡 | self | 他的自述；只追加、旧版标被推翻 |

另有 `rule:true`（规矩）、`needsReview`（待复核）、`supersededBy`（旧值）、`quarantined`（隔离）、`archived`（归档）、`open`（未了）等标签/状态，分别驱动面板页签、注入、检索与审计。

### 一张卡长什么样（字段节选）

```json
{
  "id": 1234,
  "kind": "promise",
  "title": "答应周五前发第一批合同",
  "text": "……正文……",
  "rule": false,
  "born": "2026-12-30",
  "imp": 0.8,
  "arousal": 4,
  "confidence": 0.9,
  "category": ["承诺"],
  "entities": ["合同"],
  "sourceRefs": ["raw/2026-12-30.jsonl:42"],
  "sourceQuote": "……原话……",
  "promiseWho": "he",
  "promiseStatus": "open",
  "dueAt": "2027-01-02",
  "layer": "experience"
}
```

> 示意卡，非真实数据；字段名以实际库为准。真实卡还会带证据指针、断言、旧值链、复核、隔离、归档、修复账等。

- **身份 / 内容**：`id` / `title` / `text` / `kind` / `rule` / `category` / `entities` / `alias`。
- **时间 / 重量**：`born` / `lastSeen` / `strength` / `imp` / `arousal` / `polarity` / `confidence` / `recallCount`。
- **证据**：`evidenceRef` / `sourceQuote` / `quote` / `sourceRefs` / `attribution` / `sourceClass` / `provenance` / `claimGuard` / `assertions[]`。
- **关系 / 旧值**：`supersededBy` / `supersedes` / `corrects` / `qualifies` / `conflictWith` / `partialStaleBy` / `repair`。
- **承诺 / 想要**：`promiseWho` / `promiseWhat` / `promiseStatus` / `dueAt` / `resolvedBy` / `open` / `closedAt`。
- **缺槽 / 复核**：`gaps` / `missingAsk` / `needsReview` / `doubtWhy` / `quarantined` / `quarantineWhy`。
- **生命周期**：`layer` / `gold` / `archived` / `archivedAt` / `dupOf`。

### 衰减、归档、捞回

- 显示亮度：`decayOf` 用幂律可提取度做 2.5 次方压缩，底线 0.06；归档用不压的 `rawDecayOf`。
- 稳定性 `S = strength`（缺省 `30 + arousal*6`）；同样 `imp` 下高唤醒更耐忘。
- 设定（`kind=setting`、`taboo`、`promise`、`profile`、`self`、`gold`、`factKey`、`layer=core` 等）**不衰减、不归档**；承诺/规矩/画像永远在。
- 归档判据：同类里最淡的一批（`ARCHIVE_DAYS` + `imp < ARCHIVE_IMP` + `rawDecayOf < ARCHIVE_R`），每次最多收 1 条、每天最多 1 条；只标 `archived`，不删；`unarchive` 捞回损失 0；归档卡不参与普通检索。
- 归档回声：问句里的 4 字以上稀短语只在归档卡里出现时，给一句「这块我记着有过东西，X 天前沉下去了」，不假装没记过。
- 去重：`flagDuplicates` 只挂 `dupOf`，不删不并；合并/沉淀走独立流程。
- `gold` / `layer=core|sediment`：核心/沉淀卡进故事线、星图优先、注入优先；重复出现可沉淀成「认识」（`sediment`），只读投影不污染原卡。

### 证据与来源

- `evidenceRef`（文件 + 行）、`sourceQuote`、`quote` sidecar、`evidenceSource`、`attribution`、`sourceClass`、`provenance`、`claimGuard`、`sourceRefs`、`assertions[]`（span/aid/hash/status）。
- 原话 sidecar 已回填；**没绑原话的事实会软说**，不冒充「你当时说的」；`claimGuard` 对口头/计划/草案/目标类标注「还没落地」。
- 证据链：`evidence-chain` 多跳、`evidence-meta` 证据体检、`evidence-audit` / `evidence-label-audit` / `evidence-recover`、`evidence-e2e`、`assertions` 断言级选择与状态。
- 缺证据/缺卡/坏库有明确出口：`absence`、`hollow`、`broken-db`、`empty` 提示，不编造。

### 改口、冲突与修复账

- 字段与边：`supersededBy` / `supersedes`、`corrects`、`qualifies`、`conflictWith`、`partialStaleBy`、`needsReview`、`doubtWhy`、`repair{closedBy,basis,status}`。
- 原则：**旧正文不改、不擦**；改口只降到命中句/范围，不整卡盖死；旧说法与新说法并排；「不对」先认、待复核、修复账可查；两说并列 + pair lock。
- 工具/脚本：`memory_annotate` / `memory_confirm` / `memory_doubt`、`repair-conflicts`、`review-repair-plan` / `review-repair-apply`、`audit-repair-ledger`、`needs-review-*`、`change-ledger-*`、`audit-conflicts`、`contradict` / `conflict` 影子。
- 测试：`correction`、`contradiction`、`contradiction-e2e`、`conflict-shadow`、`review-propagation`、`review`。

### 承诺、想要与关系

- 承诺卡：`promiseWho` / `promiseWhat` / `promiseStatus`（open / done / forget）/ `dueAt` / `resolvedBy`；记谁答应了谁、兑现没有；`memory_promise` 支持 add/done/forget/list；到期/未兑现可触发提醒；每轮不再无条件列 4 条，而是按触发。
- 想要：`wants.jsonl` 开/关；面板「加一条 / 标记已关」；不进身份块时明说。
- 关系：`relation`、共同经历、关系边（causes/next/fulfills/abandons/supersedes/contradicts）、`我们` 证据闸（A/B+ 才准称「我们」）、`canWe` 口径；「最亮/最扎」必须有证据，否则降级为「我推的/待核」。
- 图：`graph-health`、`graph-edges`、`evidence-chain`、沿链回答（why/later/promise/stance，默认 `safe` 显示链栏）、候选缩库、`C2_CHAIN_MODE` 可切。

### 认识、念头、故事、自传

- 认识层：`memory_sediment`（list/propose/support/counter/confirm/retire/reopen），有 claim/falsifier/evidence/status；提案只读，人批才落；不进普通注入。
- 念头池：`memory_think`（只在 max 档可用，一天最多 3 条；只进内观页，不主动外显）。
- 故事线：`memory_story` 按 `born` 串主线；`autobiography` 自动拼接版 + 人工精选版；`memory_rhythm` 看作息；`memory_analogy` 找结构像的旧事；`memory_synthesize` 两条拼第三条；`memory_trace` 查来龙去脉。
- 自传/叙事/对话流水/人格档：见「识胎」；`self` 只追加、旧版留历史；`sync-episodes` 可回填；`identity-life` 管到期与 pending。

### 多海、迁移、导出、备份

- 每海独立 `data.json` / `raw/` / `identity/` / `mute.json` / 停记 / 颜色 / 绑定；`memory_sea` 列表/建海；旧根迁移按白名单备份再迁；每个海一个身份。
- 跨窗口默认海：面板 → 海菜单 →「新窗口默认海」可配 `main`（默认，行为不变）/ `last-used`（同一 workspace 沿用上次用过的海）/ `workspace`（按 workspace 映射）；新建项目海后新窗口可自动进入（`last-used` 随绑定生效；`workspace` 建海时自动映射当前 workspace）。已绑窗口永远先看自己的绑定；没绑定才走默认策略；超出 `staleDays`（默认 30 天）只标「闲置」、不静默回 main；解绑走面板或 `unbindSession`。受众可标「个人 / 工作 / 共享」：工作 workspace 不自动进个人海（反之亦然），手动绑定/显式切海不受限。注意：每海是单 OS 账号下的产品分区，不是多租户安全边界。
- 导出：`memory_export` 导出 `.md`（只读副本、按海、支持强隐私档）；`sea-export` 含 raw/pins/heart/audit/vectors。
- 导入：`memory_import` 讲导出包读回新海（目标必须空海；默认隔离受保护类，需 `confirmProtected`）；`sea-import` / 整海迁移。
- 备份：写前备份；`backup-full` / `restore-full`；整根备份恢复支持加密（AES-256-GCM）；回滚演练 `rollback-drill`；迁移失败可回退，旧根原样保留。

## 检索与回答

### 一条问句的链路

```
query
  → 意图 / 时间 / 否定 / 别名 / 实体解析
  → 双时态时间层（事在/记在、台账、asOf、区间、相对时间）
  → 多路候选（fusion + 语义 + 字面 + 实体 + 英文 BM25 + 字面快路）
  → 候选缩库 / 稀有词锚 / must-word 多值闸
  → 图/多跳与证据链扩展
  → rerank
  → 答法分流（direct / hedge / two / ask / hold）
  → 注入或工具输出（卡、日期、原话、来源、答法、logId）
  → 写回 / 复核 / 修复 / 审计
```

### 检索组合拳

- **fusion-search**：意图 + 词表 + 别名/实体/话题 + 时间 + 否定 + 旧值/改口一起进分数；候选缩库、稀有词锚、must-word 多值闸、字面快路、直扫救回、Rerank。
- **双时态时间层**：事在/记在、今天行、事件日、`asOf`、区间、相对时间、三时钟；日期题先查台账；`C2_TEMPORAL=0` 可回退。
- **三路旧引擎**：语义、字面、实体各出候选 + 句子级重排；`C2_FUSE_MINPTS` 可切回旧字面路径。
- **图与多跳**：证据链、沿链回答、关系边、图健康；`C2_CHAIN_MODE=shadow|safe|on`（默认 safe）。
- **英文检索**：纯英文 BM25 主排 + fusion 并集；中英混 fusion 主 + BM25 补。
- **质量档**：`low` 不注入、只字面；`high` 默认（向量+实体+字面，约 4–6 条）；`max` 沿关系边多走一格（最多 7 条）；30 轮 ×0.75、60 轮 ×0.5；两次想起至少隔 12 分钟；token 上限。
- **可观测**：每次检索落 logId，`memory_judge` 可标 hit/miss/wrong；`memory_search` 支持 `prev` 指代、`asOf`、`from/to`、`review`、`probes`；旧值/当前值、原话、来源、命中原因都可见。

### 答法层与证据约束

- 五态：`direct` / `hedge` / `two` / `ask` / `hold`；pair lock 锁两说；硬闸原文案只分流不改写。
- 无原话软说、两说并排、缺槽反问（`gaps` 命中才问，`open` 不算缺槽；7 天冷却、2 次上限）、日期台账、承诺提醒、反事实 hold、`我们` 证据闸、`claimGuard` 标注。
- 事实用法：事实槽位 / 必答清单、数字/单位/日期优先级、旧值双快照、答案缺口对齐、组合题执行器（count/compare/order/check/conditional）、优先证据块与断言级选择；`answer-path` / `answer-ledger` / `answer-need` / `answer-checklist` / `compaction`。
- 注入结构：身份块 → 人格/状态（`voiceOn=1` 才有）→ 规范/规矩/答法 → 记忆上下文；`smartBrief` 摘要保护数字与引语（≤6 项关键点、高风险类 120 字）；`C2_QUOTE_SIDECAR` 供原话；`C2_ANSWER_V2` 答案层开关。
- 评测：见「基准与验证」；`answer-policy-search`、`answer-policy-inject`、`answer-evidence-policy`、`ask-policy`（95/95）、`compositional`、`counterfactual` 等回归。

### 五态答法

| 状态 | 什么时候 | 长什么样 |
|---|---|---|
| `direct` | 证据齐、单义、命中题 | 直接给结论 + 卡号/日期/原话；不绕 |
| `hedge` | 证据弱、无原话、只记了大概 | 软说「大意是 / 我记着是」；不冒引号原话 |
| `two` | 旧新并存、两说冲突 | 两版并排 + 哪版有效/待核；pair lock |
| `ask` | 缺槽、歧义，且值得问 | 一次只问一句；7 天冷却、最多 2 次；`open` 不算缺槽 |
| `hold` | 反事实、假设、证据不足且不该猜 | 明说 hold 理由，不硬答 |

### 问句 → 路由 → 答法

| 你问的 | 走哪层 | 输出长什么样 |
|---|---|---|
| 我什么时候说过 X？ | 双时态 + 字面/语义 | 日期 + 原话；区分「事在」和「记在」；记不清就说记不清 |
| 他答应过我什么？ | 承诺卡 + open/status | 承诺、到期、兑现/未兑现、欠着谁 |
| 以前不是说 Y 吗？ | 旧值双快照 + 改口链 | 旧版与新版并排，哪版有效，修复账在哪 |
| 我们 / 咱们第一次… | 关系证据闸 | A/B+ 才称「我们」；不够就降级成「我推的/只有记录」 |
| 这个月 / 之前 / 多久前… | 时间层 + 日期台账 | 相对锚、区间、三时钟；不确定就明说 |
| 为什么 / 后来呢 / 然后呢 | 图/多跳 + 证据链 | 沿 `causes`/`next`/`fulfills` 走；缺链说断在哪 |
| 这是他说的吗 / 原话怎么讲 | `evidenceRef` / `sourceQuote` | 有原话才进引号；没原话软说，不冒充 |
| 几点 / 哪年 / 多少 | 数字/日期/必答清单 + 事实槽 | 缺数先问或标缺件，不编数字 |
| 假设… / 如果… | counterfactual hold | 不把假设当事实；给 hold 理由 |
| 别再提… / 本窗别记… | 停提 / 停记闸 | 回执说清「停提≠删」「停记≠删」 |
| 把 X 捞回来 / 删掉 | archive restore / `forget-*` | 捞回损失 0；真删给收据与未覆盖项 |
| 几件 / 哪个先 / 差多久（组合题） | 组合题执行器 | count / compare / order / check / conditional |

## 自动化与运行态

- **每轮自动**：挂注入钩子自动检索/注入；不是每轮必进上下文，按质量档、token 上限、聊天轮次衰减、12 分钟间隔、空问句跳过。
- **自动写入**：主模型 `memory_add`（每轮 ≤2 条）；漏写自动提取补一次；自动写者（自述 / 人格 / 叙事 / episode / 身份蒸馏）；自动回填 `backfill` / `backfill-accept`。
- **自动运行**：自动想起、自动念头、自动沉淀候选、自动复盘、自动冲突候选、自动事件日 / 时间校准、自动审计、自动归档（每类每天限量）、心跳与生命周期。
- **失败可观测**：自动写失败回执、`attempts`、`finish`、`rawPreview`、`groundQuote`、证据 mismatch 审计、`autoextract-report`；失败不伪装成功。
- **切得开**：数十个 `C2_*` 开关（答案层、原话 sidecar、日期台账、内核、时间层、质量档、面板动作、自动 probes/dialog/promise、图链、检索路径、写入者、停记时长、备份保留、自动写间隔等）；`C2_KERNEL=off` 回到 23 工具；`C2_PANEL_ACTIONS=0` 面板只读；`C2_AUTO_BOOTSTRAP=0` 不自动迁移。
- **可回放**：面板「这一轮」展示查询、答法、命中卡、命中原因、注入块、写入/自动写/闸门/收据；`inject.log` / `pick-log` / `search-log` / `audit.log` 可审计。

## 情绪、风格、声音与身体

识海不只记事实；它也记「当时什么感觉」「他成了什么样」「你怎么说话」。这些是进检索、注入和面板的正式字段，不是装饰。

### 八维情绪 + 51 个情绪名

- 八维：**安宁 / 闷得慌 / 失落 / 心动 / 不甘 / 乏 / 发空 / 心疼**；每维有自己的 PAD 原型（效价 / 唤醒 / 掌控）。
- 51 个情绪名是「名字」，八维是「坐标」：八维是主向量，名字是离它最近的那个词，不合并、不互相顶替。
- 八维只装「一个人待着时会有的」底色；被骂、被吓、被撩这种高唤醒由原有情绪负责，不混进底色。
- 情绪有极性、强度（arousal）、对谁、时间；进心境曲线、心跳、身体节律；影响留存（同样 imp，arousal 2/5/9 初始 22.5/28.5/36.5 天，一年留存 47%/52%/56%）；**情绪只作背景，不改事实、不改结论**。
- 模块：`emotion-lexicon`、`mood`、`appraise`、`empathy`、`feel-head`、`moodword`；回归：`mood-judge`、`emotion-judge-bench`、`empathy-gate`、`conservation-emo`、`audit:emotion`。
- 面板：三守恒情绪环、身体页、内观页、星图；情绪可一键抹平；`voiceOn=1` 才注入「他这会儿」情绪/态度/风格自心块。

### 风格学习（默认关）

- 学你的断句、口头禅、标点、句长；**三次跨两天**才收一条；你说「别学我」，那条当场钉死；默认关；超过 200 毫秒自动断电；用真人语料校过，误报 1.0%。
- 风格 `kind=style` 单独一路挑着注入，最多两条；不参与普通召回、不污染事实。

### 声音（可选）

- 插件自己不发声，只留接口：`~/.dsh/consciousness-voice.json` 配你自己的 TTS；没配就回「没配声音引擎」，不假装能响。
- 声音/音色/权重是机器级共享，不按海覆盖；`hervoice` / `voicecheck` 检查声音指纹与私称；`shitai_identity_score` 是 10 维同人分（≥0.36 同人、≥0.60 强同人）。
- 页面不设按钮：一句话要 2–30 秒，等生成完人早聊到下一句；当「点一下听一句」可以。

### 身体、心跳与内观

- 心跳图、身体节律、八维心境曲线；「他这会儿」的状态块；念头池只进内观页、不主动外显；自我描述只追加；风格/口癖学习受控。
- 旧页面：内观、身体、记忆库、归档箱、故事线、工作台、数据、快照、导入导出、演示；新面板五页把总览、识海、识胎、三守恒、这一轮串起来。
## 治理、隐私与可删除性

### 四种「不想要」分开处理

| 动作 | 语义 | 注入 | 主动提 | 检索 | 原话/卡 | 可撤销 |
|---|---|---|---|---|---|---|
| 停提 mute | 不再提某张/某话题 | 停 | 停 | 停 | 保留 | 可恢复（面板/NL/工具） |
| 归档 archive | 沉底，仍在库 | 停 | 停 | 普通检索不返回（归档回声） | 保留 | 可捞回 |
| 本窗/本海停记 | 暂停写入 | 已有记忆照常 | — | — | 不写新 raw | 自动到期或说「可以记了」 |
| 真删 forget | 离线真删收据 | 删除后不带 | 删除后不带 | 删除后不带 | 默认覆盖侧车/日志后复扫 0 残留 | 回执列明未覆盖 6 项 |

- **停提**：卡抽屉「别再提 / 恢复提及」+「已停提」标记；顶栏「停提 N」管理面板；自然语言「别再提 X」按对象/话题停掉多张（最多 8 张；阈值 6 / 相对 0.6；短 target 只认标题；顺带提的弱卡不连坐）；沙箱 20 轮实测 0 注入 / 0 检索 / 0 兜底，恢复后可搜；停提表只存 id/时间/短注，不存正文。
- **停记**：自然语言「本窗先别记」只停当前窗口；「本海停记 30 分钟」停本海全部窗口；raw / 自动抽取 / 自动写者 / 轮次收尾都过闸；已有记忆照常可用；`/api/record-gate` 有状态查询与回执。
- **真删**：`forget-audit`（只读盘点）→ `forget-execute`（默认覆盖侧车/日志；收据；host 未覆盖 6 项列明）→ `forget-verify`（复扫）；金丝雀 10 类 0 残留；raw / 备份 / 镜像 / 桌面 / 日志侧车都有覆盖账；不冒充取证级全清。
- **日志**：新 query 默认哈希（`qh`）；审计不存回复片段；search/pick/inject/refusal 2MB 轮转、审计 2MB×5、保留 14 天；`log-hash-old --apply` 可洗旧明文；`audit-log-privacy` 可审计。
- **隐私**：`memory_export` 强隐私档；`privacy-audit`；面板导出/导入脱敏；`C2_PRIVACY` 类开关；`raw-quarantine` 隔离噪声；不采集 key/账号；记忆/检索默认不联网。
- **写路安全**：写闸（模型自动写不能造/废规矩、禁区、承诺、设定；`memory_promise` 限制；归属敏感闸）；原子写、按海写锁、CAS、写前备份、导入/恢复过闸、`audit`、`governance-tick`、`rollback-drill`。
- **备份/恢复**：写前备份、整根 `backup-full` / `restore-full`、加密 AES-256-GCM、迁移白名单备份、旧根只读保留；回滚脚本。
- **不写死作者数据**：`~/.dsh/consciousness-user.json` 才决定称呼；默认「他」；记忆/身份/示例海全按安装生成；新用户第一次打开是白板。

## 面板与视觉

- **总览**：WebGL 金核大球（渲染放 OffscreenCanvas Worker，GLSL 编译与首帧不卡主线程）、快速开始、此刻账本、最近记忆、空状态/失败兜底、全局状态条。
- **识海**：卡片流、页签（全部 / 事实 / 规矩 / 承诺 / 待复核 / 旧值）、分页、搜索、语义命中、卡片抽屉（为什么被想起、内容摘录、原话/证据、台账、动作凭据）、确认/存疑/批注/归档/删/停提/恢复、划词批注、原始行、动作收据。
- **识胎**：身份档、关系/边界/目标、自述版本、人格档、自传、对话流水、生命周期、承诺/想要、提案与审批、卡片动作、导入导出、租约/体检。
- **三守恒**：身份/记忆/情绪三环、账本、判据明细、离线体检、写入/审计/守恒账、异常告警；三色金/蓝/玫。
- **这一轮**：本轮查询、答法、命中卡、命中原因、注入块、写入/自动写/闸门/收据、可回放；没有就如实空。
- **旧入口保留**：`/consciousness/star` 星图、记忆库、归档箱、故事线、工作台、内观、身体、数据、快照、导入导出、演示页；`/shitai` 302 到新面板。
- **视觉层**：金 / 紫 / 玫 / 蓝 / 青五页体系；总览大球、识海罗盘、识胎双螺旋、三守恒三环、这一轮双丝；主题自包含（9 个层文件 + 12 个 vendor 文件）；换海只换数据、颜色钉死、换海不卡；`prefers-reduced-motion` 可用；1440/1280 无横向溢出；可见交互元素命中测试 0 遮挡；30 次切换 61 FPS。
- **访问与响应**：顶栏质量档（low/high/max）、档位状态、更多入口、停提管理、本海停记；窄屏折叠导航；JS 错误框过滤只拦 ResizeObserver 良性警告，真错误照常显示。

## 31 个工具全表

> **默认 DSH 模型暴露全量 31 个工具**；要收窄到 6 个高频工具：`memory_add`、`memory_search`、`memory_list`、`memory_promise`、`memory_annotate`、`memory_doubt`（下表标 ★）。其余 **25 个是高级工具**，不删能力：`C2_TOOL_SURFACE=core` 收窄、`full` 全开 一次全开，或 `C2_TOOL_SURFACE=memory_trace,memory_date` 只加指定的；MCP / HTTP / `core.listTools()` 始终全量 31 个可达。`C2_KERNEL=off` 时全量 23 个（默认面仍 6 / full 23）。

### 记忆工具（23；★ 6 个默认暴露）

| 工具 | 用途 |
|---|---|
| `memory_add` ★ | 记一条新记忆：标题/正文/类型/事件时间/缺槽/重要度/情绪/来源/证据等 |
| `memory_search` ★ | 按词/问句查旧记忆：`query` / `prev` / `asOf` / `from` / `to` / `limit` / `review` / `probes`；返回答法与 logId |
| `memory_list` ★ | 查这个海记过什么；支持待复核/规矩/open/隔离等条件与分页 |
| `memory_date` | 把一条的**事件时间**钉死；只清 when 坑；支持日期/相对/晚上/凌晨 |
| `memory_confirm` | 确认：清待复核、置信拉到 0.95、记核对时间 |
| `memory_doubt` ★ | 怀疑：降置信、最多连坐 3 张标待复核 |
| `memory_annotate` ★ | 批注/别名：不改正文，旧说法保留 |
| `memory_promise` ★ | 约定卡：add / done / forget / list；`dueAt`、`resolvedBy` |
| `memory_archive` | 归档/隔离/释放/捞回：sweep / list / restore / dry / quarantine / release |
| `memory_trace` | 一条记忆的来龙去脉：记于/事在/被想起次数/连边/证据 |
| `memory_ask` | 判断这句话值不值得反问（缺槽/歧义/冷却） |
| `memory_count` | 数家底：海数、活卡、沉底、连线、各海明细 |
| `memory_sea` | 列海 / 建海（含颜色、身份） |
| `memory_analogy` | 找**结构像**的旧记忆，不是内容像 |
| `memory_synthesize` | 挑两条旧记忆拼出第三条（候选，不自动写） |
| `memory_story` | 按时间把核心记忆串成主线（可带梦） |
| `memory_rhythm` | 按记忆时间戳看他的作息 |
| `memory_sediment` | 认识层：list / propose / support / counter / confirm / retire / reopen |
| `memory_export` | 导出为 Markdown 文件（只读副本、按海、强隐私档） |
| `memory_import` | 把导出包读回新海（空海才写；受保护类需确认） |
| `memory_render` | 旧触屏版重画（已 deprecated；新面板见 `/consciousness`） |
| `memory_think` | 让他自己想一句（max 档，一日 3 条，只进内观页） |
| `memory_judge` | 给刚检索打分：hit / miss / wrong，用于校准 |

### 识胎工具（8，均为高级；默认不暴露）

| 工具 | 用途 |
|---|---|
| `shitai_status` | 身份内核状态：数据根、写锁、身份版本/条数、三守恒账本、挂起提案 |
| `shitai_attach` / `shitai_detach` | 拿/放数据根写锁（不是 daemon 租约） |
| `shitai_chat` | 兼容旧名：返回当前身份块/自述摘要，由宿主模型开口 |
| `shitai_memory` | 兼容壳：映射到 `memory_add`，不写第二套记忆 |
| `shitai_identity_channel` | 人格守恒信道账（纯函数）：ΔC、λ、每轮残余比、认证价码；单底座只内部记账 |
| `shitai_identity_score` | 声音指纹 10 维同人分：≥0.36 同人、≥0.60 强同人；单底座只作同人判据 |
| `shitai_memory_decay` | 记忆-情绪守恒账（纯函数）：H 步强度、总损失上界、打钉后强度 |

## 接口与命令行

### 页面与 HTTP API

- 页面：`/consciousness`（→ `/consciousness/home?sea=…`）、`/consciousness/home`、`/consciousness/star`、`/shitai`（302 到识胎页）、`/sea-demo/`；旧 `/consciousness/panel/*` 保留。
- 面板 API：`/consciousness/home/api/search`、`card/action`、`identity/save|evolve|export|import`、`self/write`、`lease`、`conservation/check`、`quality`、`wants`、`proposals`、`proposals/create|approve|reject`、`consolidate`、`bind|unbind|sea/create`、`seas`、`bindings`、`windows`、`record-gate`、`raw`、`autobiography`、`self`、`persona`。
- 卡动作：`confirm` / `doubt` / `annotate` / `wrong` / `archive` / `delete` / `mute` / `unmute` / `quarantine` / `release` / `propose-insight` / `forget-plan`；身份动作：保存、长身份、导出/导入、写自述；提案、合并、质量档、想要、停记、绑定、建海。
- 旧接口：`/consciousness/panel/state|cards|card|identity|autobiography|conservation|turn|episodes|raw|proposals`、`/consciousness/home/data.js`、`real-v04-data.js`。
- 不装 DSH：**MCP** + **OpenAI 兼容** `http://127.0.0.1:4936/v1`；`sea-api`、`sea-export`、`sea-check`、`shihai` CLI。

### 86 个运维 / 审计脚本（`scripts/`）

- **体检 / 验收 / 发版**：`doctor`、`preflight`、`verify-live`、`stranger-acceptance`、`release-check`、`offline-cert`、`rollback-drill`、`l1-guard`、`refreeze-l1-baseline`、`diagnose`、`count`。
- **检索 / 基准**：`search-eval`、`bench-public`、`eval-t2-sizes`、`run-fusion-tests-guard`。
- **迁移 / 数据**：`auto-bootstrap`、`fusion-migrate-plan`、`fusion-dryrun`、`cutover-preflight`、`cutover-execute`、`live-cutover.ps1`、`sync-episodes`、`migrate-temporal`、`event-date-backfill`、`event-date-promote`。
- **身份 / 修复 / 回填**：`identity-life`、`governance-tick`、`consolidate`、`repair-conflicts`、`review-repair-plan`、`review-repair-apply`、`needs-review-dryrun`、`needs-review-apply`、`change-ledger-dryrun`、`change-ledger-apply`、`merge-backlog`、`backfill`、`backfill-accept`、`quote-sidecar-backfill`。
- **审计**：`audit-conflicts`、`audit-event-date`、`audit-log-privacy`、`audit-memory-math`、`audit-raw-noise`、`audit-we-evidence`、`audit-repair-ledger`、`evidence-audit`、`evidence-label-audit`、`evidence-recover`、`graph-health`、`privacy-audit`、`e4b-shadow-summary`、`autoextract-report`。
- **清理 / 真删**：`raw-quarantine`、`clean-raw-noise`、`prune-noisy-links`、`link-isolated`、`forget-audit`、`forget-execute`、`forget-verify`、`log-hash-old`。
- **备份 / 恢复**：`backup-full`、`restore-full`。
- **面板 / 工具**：`fusion-panel-server`、`panel-v04-server`、`make-panel-v04`、`patch-panel-v04-detail`、`verify-panel-mute-h394`。

### 关键配置

| 文件 / 开关 | 作用 |
|---|---|
| `~/.dsh/consciousness-quality.json` / `C2_QUALITY` | 质量档 `low/high/max` |
| `~/.dsh/consciousness-user.json` | 称呼（`{"name":"..."}`）；不写默认「他」 |
| `~/.dsh/consciousness-tuning.json` | 风格学习等（`styleOn` 默认关；超 200ms 熔断） |
| `~/.dsh/consciousness-voice.json` | 可选 TTS 接口；没配就回「没配声音引擎」，不假装能响 |
| `C2_ANSWER_V2` / `C2_QUOTE_SIDECAR` / `C2_EVENT_DATE` | 答案层 / 原话 sidecar / 日期台账 |
| `C2_KERNEL` | 识胎 + 三守恒运行态（默认 `on`；`off` 全量回 23 个，默认模型面仍 6） |
| `C2_TOOL_SURFACE` | DSH 模型可见工具面：不设/`full`/`all` = 全量 31（默认）；`core` = 6 个高频；`memory_trace,memory_date` = 自定义加高级；MCP/HTTP 不受影响 |
| `C2_TEMPORAL` / `C2_CHAIN_MODE` / `C2_FUSE_MINPTS` | 时间层 / 证据链 / 融合检索切换；`C2_CHAIN_MODE` 默认 `safe`（链栏可见，`shadow` 关、`C2_CHAIN=0` 全关；`C2_CHAIN_GUARD=0` 关显示护栏） |
| `C2_EVENT_INDEX` / `C2_MENTION_WORTH` / `C2_BM25_HYBRID` / `C2_BM25_MAXPTS` | 事件时间索引默认 `on`（`=0` 回退；重排子门默认关）；主动提及值不值得闸默认开（`=0` 回退）；BM25 默认 `off`、卡数门默认 2000（1001–2000 走大库保守档，`=on` 才开） |
| `C2_PANEL_ACTIONS` / `C2_IDENTITY_INJECT` / `C2_INSTALL_SAMPLES` | 面板写动作 / 身份块注入 / 首次装示例海 |
| `C2_AUTO_PROBES` / `C2_DIALOG` / `C2_PROMISE` / `C2_AUTO_BOOTSTRAP` | 自动 probes / 对话 / 承诺提醒 / 自动迁移开关 |
| `C2_NORECORD_MIN` / `C2_BACKUP_KEEP_DAYS` / `C2_BACKUP_KEEP_RECENT` | 停记默认分钟 / 备份保留策略 |
| `C2_SELF_GAP_MS` / `C2_IDENTITY_GAP_MS` / `C2_PERSONA_GAP_MS` / `C2_WRITERS` / `C2_WANTS` | 自动写者节流与开关 |

## 能怎么用

装好后不用喊「查一下识海」，日常直接说：

- 「记一下：我答应了周五前把第一批合同发出去。」——自动写/自动提；`memory_add` 落承诺与日期。
- 「我之前是不是说过戒烟？」「他答应过我什么？」「我们什么时候第一次聊到…」——自动召回 + 时间层 + 承诺/关系账。
- 「别再提阑尾炎了。」——自然语言停提同话题卡；回执说清停提≠删；面板「停提 N」可恢复。
- 「本窗先别记。」「可以记了。」——本窗停记/恢复；面板「本海停记 30 分钟」。
- 「把 102 捞回来。」「把 102 的时间钉到 11-03 晚上。」「这条不对，改一下。」——归档捞回、事件时间、改口/复核。
- 「把记忆导成文本。」「把这份导出装进一个新海。」——导出 `.md` / 导入新海。
- 「看看这一轮到底用了哪几条、为什么。」——「这一轮」账本与命中原因。
- 「把档位换成 low。」——省 token；`high` 默认、`max` 多一跳。
- 不装 DSH：把 MCP 或 `http://127.0.0.1:4936/v1` 配给 Claude Desktop / Cursor 等。

## 装与上手

先装 DSH，再把识海作为插件装进去：

```
dsh plugin --profile desktop add dsh-consciousness2
```

`dsh` 不在 PATH 时，用桌面版自带 CLI：

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add dsh-consciousness2
```

装完**完全退出 DSH**（不是刷新页面、不是只关窗口）再开一次；左侧出现金圈「识」字就是好了。

> **0.8.0 已发布**：上面命令直接装到 0.8.0；离线装用仓库内 `dsh-consciousness2-0.8.0.tgz`（见 [INSTALL.md](INSTALL.md)）。旧 0.7.x 升级：首次启动先按白名单把旧根备份到 `~/.dsh/consciousness-backups/auto-migrate-<时间>/`，再迁到新根 `~/.dsh/consciousness`；旧根一条不删，可回滚。

**新用户第一次打开是白板**：自动建主海 `main`，0 条记忆、空人格、空绑定；示例海默认不装（`C2_INSTALL_SAMPLES=1` 或旧星图 `/sea-demo/`）。包里没有作者的个人数据。

**装完 10 分钟自检**：

1. 侧栏金圈「识」在；打开 `/consciousness` 看到总览大球和五页导航。
2. 对他说一句真实的事，看「这一幕」/面板里有没有新卡；或看他下一轮能不能提起。
3. 问一句「我之前说过什么关于…」；看命中卡、原话、日期、答法。
4. 说「别再提 X」/「本窗先别记」；确认面板「停提 N」/停记状态；恢复。
5. 打开 `/consciousness/star`、记忆库、归档箱、故事线；导入/导出/备份入口在面板和 CLI。
6. 跑 `node scripts/doctor.mjs` / `node scripts/verify-live.mjs` 看体检与只读验收。

### 名字与包名

- 产品名：**识海 / Shihai**
- npm 包：**`dsh-consciousness2`**（当前版本，装这个）；`dsh-consciousness@0.7.0` 是转发包
- 仓库：`dsh-consciousness`；独立 MCP 包：`shihai-mcp`；配套识胎：`shitai-dsh`

### 数据在哪

```
~/.dsh/consciousness/seas/<海>/data.json     本海条目
~/.dsh/consciousness/seas/<海>/raw/          原话流水
~/.dsh/consciousness/seas/<海>/mute.json     停提表
~/.dsh/consciousness/identity/               主海身份（非 main 在 seas/<海>/identity/）
~/.dsh/consciousness/state/                  绑定 / 阈值 / 生命周期 / 提案等运行态
~/.dsh/consciousness/ledger/conservation.jsonl  三守恒运行账
~/.dsh/consciousness/backups/                写前备份
```

写入原子替换、按海加锁、写前备份；整根备份/恢复、整海迁移、导出/导入都有 CLI 与面板入口。备份恢复支持 AES-256-GCM。

### 更新与回滚

```
dsh plugin --profile desktop update dsh-consciousness2
```

不重装、配置不动、记忆不丢；更新完**完全退出 DSH 再开**。迁移/升级/回滚步骤见 [INSTALL.md](INSTALL.md)；`rollback-drill` 可演练。

## 基准与验证

### 公开基准（检索-only）

| 基准 | 结果 |
|---|---|
| LoCoMo-200（预注册冻结子集） | evidence recall@5 **76.1%**（v1 45.3 → v2 51.1 → v3 76.1）；hit@5 84.0%；hit@10 85.5%；空结果 0 |
| LongMemEval-S-100 | plain gold-in-pool **99/99**；全题 recall@5 **92.5%** |

### 自建 T2 中文检索

| 库规模 | top1 | top3 | top5 | top20 | 漏检 |
|---|---|---|---|---|---|
| 3,371 条 | **90.0** | 94.5 | 96.5 | 98.5 | 3 |
| 1,500 条 | **92.0** | 96.0 | 97.5 | 98.0 | 4 |
| 10,000 条 | 84.5 | 92.5 | 93.5 | 96.5 | 7 |
| 50,000 条（合成 30 题，当前 `memory_search`） | **76.7** | — | 90.0 | 100 | — |

50k 热检索 p50 **68.1ms** / p95 **75.5ms**；冷首问 2.59s；RSS 峰 1.14GB。

### 目标卡召回、稳定性与端到端

- hard32：hit@1 **22/28**、hit@10 **28/28**、覆盖 63/69；同口径 0.7.7 是 13/28 与 19/28。
- real100：与冻结基线 display 一致 **95/100**（5 条差异，均有记录）。
- 内部端到端 v1（118 题 / 14 类）：**118/118**；top1 62/72（86.1%）；top5 72/72（100%）。
- 与 0.7.7 同口径：hard32 hit@10 19/28 → 28/28（**1.47×**）；hit@1 13/28 → 22/28（**1.69×**）；real100 78/100 → 95/100（**1.22×**）。

### 0.7.7 → 0.8.0（同口径）

| 项 | 0.7.7 | 现在 | 变化 |
|---|---|---|---|
| hard32 hit@1 | 13/28 | **22/28** | 1.69× |
| hard32 hit@10 | 19/28 | **28/28** | 1.47× |
| real100 | 78/100 | **95/100** | 1.22× |
| 自动写卡 | 0（8 次 auto-extract 全 n=0） | **已启用**（2026-12-27 本机真海 16 张；数量随使用变化） | 0→16 |
| 识胎 | 独立插件 | 并进本包，8 个 `shitai_*` 工具 | 一套包 |
| 停提 / 本窗不记 / 本海停记 | — | 有；20 轮 0 注入 / 0 检索 / 0 兜底 | 0→1 |
| 三守恒 | 离线自检 | 运行账 + 写闸 + 告警 + 离线体检 | 自检→运行态 |
| 面板 / 星图 | 旧星图 | 五页视觉 + 星图保留；30 次切换 61 FPS | 0→1 |
| 护栏 | — | 750 条护栏 + 42 项 preflight | 持续加厚 |

### 自己验

```powershell
node scripts/preflight.mjs                      # 42 项：守恒 / 自动写 / 证据 / 答法 / 注入 / 改口 / 遗忘 / 图
node scripts/run-fusion-tests-guard.mjs         # 750 条护栏
node scripts/l1-guard.mjs --with-hard32         # hard32 / real100 L1 护栏（沙箱）
node scripts/doctor.mjs                         # 体检
node scripts/verify-live.mjs                    # 本机只读验收
```

### 回归与门禁

- **384 个测试文件**；`run-fusion-tests-guard` **750 条护栏**；`preflight` **42/42**；`QA` **10/10**；`inject-smoke` **15/15**。
- 领域覆盖：守恒/记忆、守恒/情绪、证据/原话、断言、改口/冲突、复核传播、承诺/想要、缺槽反问、五态答法、日期/双时态、旧值、图/多跳、英文、注入卫生、生命周期、挂载回滚、写闸、归属、来源、真删审计/验证、侧车覆盖、日志哈希、备份恢复、隐私、检索质量、工具契约、陌生 HOME 验收。
- 命令示例：`node scripts/preflight.mjs`、`node scripts/doctor.mjs`、`node scripts/l1-guard.mjs --with-hard32`、`node tests/conservation-mem.mjs`、`node tests/conservation-emo.mjs`、`node tests/ask-policy.mjs`、`node scripts/verify-live.mjs`。

> 口径：以上为自建集与预注册冻结子集实测；不同协议、不同数据集不混算。LoCoMo/LME 为检索-only；50k 为合成库，不是 T2-50k。

## 出问题先看这里

- **装了没反应**：完全退出 DSH 再开；插件在进程启动时加载，刷新页面不算。
- **他没记住**：看「这一轮」/ audit；检查自动写/自动提取开关是否关、`memory_add` 是否报错、raw 有没有进；`goal_round` / `system-reminder` 这类自动消息不会当记忆。
- **该记的没搜到**：看质量档、是否被停提/归档/隔离、是否旧值；`memory_search` 可加 `asOf` / `from` / `to` / `review`；用 `doctor` 和 search-log 查。
- **搜到不该搜的**：停提（可恢复）、归档（可捞回）、隔离（可释放）是三种不同状态；面板「停提 N」/归档箱/隔离区都能看到。
- **怕删不干净**：先 `forget-audit` 盘点；`forget-execute` 出收据；`forget-verify` 复扫；host 未覆盖 6 项会在回执列明。
- **数据坏了**：`doctor` → `backup-full` / `restore-full` → `rollback-drill`；写前备份在 `backups/`。
- **升级/换机**：按 [INSTALL.md](INSTALL.md) 的备份/迁移/回滚步骤；首次启动会自动白名单备份旧根。

## 适用与边界

**适合**：想让自己这台机器上的 AI 长期记住一个人、一段关系、一批项目；重视中文对话、原话证据、承诺与改口、身份连续；要求数据与检索在本机；需要可查、可改、可停、可删、可带走；需要多海、多窗口、MCP/API 接入。

**不适合**：多租户云端服务、团队权限与合规审计、纯文档 RAG、图片/音频内容记忆、把记忆当「人格复制」。识海是记忆系统：它记得你怎么说话，不承诺变成谁。

**边界**：记忆/检索默认不联网，但对话本身、宿主模型、自动提取、自动写者、`SHIHAI_UPSTREAM` 反代、更新检查、H45 QD opt-in 是否出网，以 `docs/口径总账-2026-12-27.md` 与 `docs/离网边界-2026-12-27.md` 为准。H45 QD 默认关；开启时只发题面+别名+子问，不含记忆/卡片。中文优先；英文/日文没有专门优化。图片、音频内容不进记忆（文件名会进）。DSH 桌面 Web + Windows 实测；其他宿主/平台按通用 Node 插件接。

## 文档

- [INSTALL.md](INSTALL.md)：安装、升级、数据根、回滚
- `docs/口径总账-2026-12-27.md`：数字口径与禁语
- `docs/离网边界-2026-12-27.md`：出网边界
- 不装 DSH 的接法：见本 README「接口与命令行」与 [INSTALL.md](INSTALL.md)
- `docs/工具面-收窄-T-P2-12-20261231.md`、`docs/工具面-隐藏能力-20261228.md`：工具面与可见性口径
- `docs/真删除.md`、`docs/公开基准-*.md`、`docs/信任页-20261231.md` 等随包设计/审计文档

## 更新

```
dsh plugin --profile desktop update dsh-consciousness2
```

不重装、配置不动、记忆不丢。更新完，或者你手动换了包里的代码，**一定要整个退出 DSH 再开**；浏览器刷新不算，插件是进程启动时加载的。

## 反馈

- GitHub Issues：<https://github.com/susu-the-heroine/dsh-consciousness/issues>
- 内测群：**300+ 人**，QQ 1134693158
- 配套识胎：`shitai-dsh`（`https://github.com/susu-the-heroine/shitai`）——识海管「记得什么」，识胎管「是谁」；两层一起用，既不失忆，也不走样。

## 许可与名称

PolyForm Noncommercial 1.0.0（SPDX：`PolyForm-Noncommercial-1.0.0`），只许非商业使用；商业/机构用途需先取得授权。见 [LICENSE](LICENSE)。

**名称声明**：识海（Shihai）由 susu-the-heroine 于 2026 年 11 月起使用；本仓库与 npm 包 `dsh-consciousness2`、`shihai-mcp` 是该名称下软件的原始出处。

**作者**：苏苏侠 · [gitee.com/susu-the-heroine](https://gitee.com/susu-the-heroine) · [github.com/susu-the-heroine](https://github.com/susu-the-heroine)

## 感谢

这个项目不是一个人在真空中做出来的。下面这几位在它还难用、还出事、还没有说明书的时候就先用了，把问题原样骂回来——识海今天的稳，有他们一份。

- **北夜归客（夜雨北归客）** — 内测第一人，第一条反馈就报了「mock 不出声」和列表 404。
- **秋霁.暮梧** — 首批内测，陪着把流程走完。
- **果子狸** — 首批内测，问题都记着。
- **一汐一月予一生** — 首批内测，名字太长，我记下了。
