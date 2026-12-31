# 03 · 时间链与关系图：让「为什么 / 后来呢」沿链走

> 研究稿 · 2026-12-26 · 只读：工作副本 `dsh-consciousness2-work`（0.7.7）与真库 `~/.dsh/consciousness-seas/main`（全库 981 点 / 活跃 961；边 4,198；`relations` 297）。
> 口径：数字为 15:19–15:26 只读快照；「活跃」= `!dead && !archived`；时间戳按本地日/UTC 已在各表注明。没有改代码、live、真库、raw，也没跑写库测试。
> 相关文档：`docs/两本时间.md`、`docs/改口判定.md`、`docs/纠错传播.md`、`docs/断言级.md`；并行研究 `01`（答案效用）、`02`（断言级）、`04`（不确定/会问）、`05`（删除/raw 清理）、`06`（规模/评测，进行中）。

---

## 0. 结论先行（五条）

1. **现在的问题不是「图太小」，是「时间不准 + 边没有语义 + 链没接进回答」。** 活跃 961 条里 **861 条（89.6%）`born` 是估的**；**672 条**挤在 12-07 夜到 12-08 凌晨的 6 小时里（本地 21:38–03:54，中位间隔 **0.29 秒**）——那是批量导入时刻，不是事在。`learnedAt` 真库 **0 条**（0.7.7 14:58 才上线，之后没有新写入）；`evidenceRef` 全库 126 / 活跃 121（12.6%），全在 id 1–126，**而且 126 条指针的 raw 行 `who` 全是 `memory`——是记忆正文落档，不是他的原话**；所以 raw `at` 只能当落档时间，**不算「记于」**。`temporal` 边 679 条，中位时差 **0.16 天**，主要反映导入批次相邻，不是事件先后。冲突/失效在 12-26 清理后是 **0 / 0**；5 张约定卡 **4 open、0 done、0 有期**。
2. **「为什么 / 后来呢 / 承诺兑现了吗 / 态度变了吗」今天基本答不了，不是因为没记，是因为：**
   - 注入层只有「字面 + 实体 + 向量」三路挑卡，**不跑图、不认意图**；`memory_search` 的图游走只在 `max` 档、还有字面覆盖闸；而 04 实测最近 10 天线上走的是注入，`memory_search` 没落盘——把链修在检索里，线上看不见。
   - 现有边是**无序、无时间、无证据、无语义**的相似度边；`temporal` 名不副实；`relations`（297 条、11-14 生成）非空时还会把 `edges` 挡在关系邻居扩展之外（`tools.js:2860`）。
   - 承诺卡 `memory_promise` **基本不连边、不挂证据、不写 learnedAt**（真库 #263/#934/#935 0 边）；改口只存在于卡片字段和 `needsReview` 一跳里，且「谁新谁旧」用 `born` 判——在 12-07 导入批上会判反。
3. **三件最值得做，按顺序：**
   - **A. 先把两本时间账做真**：自动解析正文 `【YYYY-MM-DD】`（全库 **664/981**，67.7%，**0 条与 born 一致**）+ 识别导入批（12-07）+ 按 `raw.who` 区分「原话时间」和「正文落档」：**126 条 `who:'memory'` 只能补落档时间，不能补 `learnedAt`**；真库可信 `learnedAt` 现在是 0，只有 0.7.7 之后新写入（挂到 `who:'user'` 原话行）才有。`conflictBetween`、`supersedeByFactKey`、`asOf`、`memory_story` 一律不再拿估的 `born` 当事件序。
   - **B. 写入时自动长 5 类有向边**：`causes`（因果）、`next`（同一 `eventKey` 的下一阶段）、`fulfills`/`abandons`（承诺→兑现/作罢，`breaks` 保留）、`supersedes`（旧→新）/`contradicts`（冲突未定）；带 `source/conf/why/validFrom`，只加不删，规则优先，不靠用户手动；预计首轮只长 **100–300 条**，宁少勿多。
   - **C. 查询按意图沿链走**：why / later / promise / stance 四类；先走现有三路召回拿锚点，再沿类型边走 1–2 跳，最多带 2–3 条，单独一栏注入，带路径和两本时间；默认 `high` 开 1 跳，`max` 2 跳；不改原排序、不压直接命中。
4. **最大的风险不是漏，是乱。** `大魔王` 出现 128 次、`DSH` 117、`大肥鱼` 94、`AI` 85、`识海` 81；图上度数最高的不是核心记忆，是短句卡（#345 421 度、#333 335、#604 317）；#409（`<system-reminder>`）96 度。只靠共现实体或通用 PPR 游走一定炸；必须有「稀有词 + 时间序 + 句式 + 事件键 + 证据」几道闸。
5. **外部只借问题意识，不借数字当基线**：Zep/Graphiti 用 T（事件）/T′（写入）双时间轴、四条时间戳、边失效保留历史；LongMemEval 把 temporal reasoning / knowledge update 列进五项核心能力；LoCoMo 的 temporal reasoning 落后人类 73%，事件图本来就有因果边；PREMem 在写入时建「扩展 / 转变 / 蕴含」关系。它们的评测是通用助手/文档，不是 981 条私人记忆。

---

## 1. 现状：时间、边、冲突、承诺、游走

### 1.1 真库的时间账：三类批次，两本账都不完整

| 批次 | 全库/活跃 | 事在 `born` | 记于 `learnedAt` | 原话/证据 | 关键事实 |
|---|---|---|---|---|---|
| **A. 老批 id 1–126** | 126 / 121 | 2026-10-31–11-04；126 条全 `bornEstimated`；`bornNote` 写明「批量导入原始时间丢失，按顺序每 15 分钟一条估算」；`timeConfidence=0.3` | 0 条落盘；**126 条 `evidenceRef` 指向的 raw 行 `who` 全是 `memory`**（不是 user 原话），`at`（UTC）在 11-05（17）/11-06（109），本地落档 11-05–11-07 → 只能记 `rawWrittenAt`，**不能当 `learnedAt`** | `evidenceRef` 126 条全在这里；raw 指针 100% 可读、`quote` 126/126 命中（命中的是记忆正文）；`born` 比 raw 落档早 **0–6.1 天（中位 3.6 天）** | 事在不明、**记于也不可考**（只有落档）；正文**没有** `【日期】` 前缀；2 条提到完整日期 |
| **B. 12-07 导入批** | 672 / 667 | 2026-12-07 21:38–12-08 03:54（本地），中位间隔 0.29 秒；669 条 `bornEstimated`，仅 3 条非估 | 0 条落盘；**导入时刻不是「知道」**——无法证明她 12-07 前不知道 | `evidenceRef` 0 条；`bornNote` 无；正文 **664 条**以 `【YYYY-MM-DD】` 开头；**0 条**与 `born` 同日 | 恰好是「事在」最全的一批；但 `born` 是最假的一批；`lastSeen` 610 条停在 12-07 |
| **C. 正常写入** | 183 / 173 | 2026-11-06–12-12；106 条真 `born`、77 条估；`born` 基本≈写入时刻 | 0 条落盘；0.7.7 之后的新写入才会从 rawref 带（且要求挂到 `who:'user'` 的原话行） | `evidenceRef` 0 条 | 11-14、11-16 等日期的写入；部分正文带日期（140 条） |
| **合计** | 981 / 961 | 872 估 / 109 真（全库）；活跃 861 估 / 100 真 | **0** | 126 / 121 | `validUntil` 0、`supersededBy` 0、`conflictWith` 0、`needsReview` 0 |

**时间字段现状**（`lib/writer-js.js:207-327`）：

- `born`：事在/写入混用；不传就是写入此刻并标 `bornEstimated:true`。活跃里 **861/961** 估。
- `learnedAt`：工作副本已写（`writer-js.js:244`：`input.learnedAt || evidenceRef.at || now`），`test:two-clocks` 覆盖；**真库 0 条**。而且 live 的 126 条 `evidenceRef` 的 raw `who` 全是 `memory`——`writer-js` 只认 `evidenceRef.at`、不认 `raw.who`，若照它回填会把「正文落档时间」冒充成「记于」。**两本时间在 live 上的第一个 bug 不是没字段，是字段来源被误认。**
- `evidenceRef` / 证据时间：点上**没有 `evidence.at` 字段**，只有 `evidenceRef:{file,line,quote}`（`evidenceSource` 真库 0 条）；「证据时间」只能读 raw 行的 `at`，而且必须先看 `who`。活 121（12.6%），全在 A 批；`who:memory` 126/126，`who:user` 0；`evidence` 正文副本 980/981；raw 51 个文件、当前 25.5 万行，但 05 已证 11-15/16 约 21.3 万行是重复重放、清掉重复后全库约 4 万行；**12-26、11-15/16 都没有 evidenceRef 指向**；**但 109 条指向 `2026-11-07.jsonl`——05 记录 11-07 去重会让行号整体 −7（87→80…195→188）**，若执行去重，这 109 条必须先重映射（先备份；详见 05）。
- `timeConfidence`：全库 133（0.3×126、0.9×7）；活跃 126（0.3×121、0.9×5）；`bornFrom` 9、`bornSetAt` 4、`bornNote` 126。
- `validFrom` 只是 `born` 的副本；`validUntil` 全 0；`factKey` 全库 18 / 活跃 15，**每个键只有一条**（没有版本链）。
- `lastSeen`：610 条停在 12-07；`open` 全库 48 / 活跃 47（全库均值约 45 天，42 条超 30 天）；`notes` 7；`after` 9；`herSide` 156（活跃 144）。`open` 是「搜得弱就自动开、下次字面命中才关」，不是「还没完」的可靠信号。

**「哪天真发生了」其实大多写在正文里**：全库 `【YYYY-MM-DD】` 前缀 **664**；任意 `2026 年日期` 约 810–812；`前缀 ∪ 非估 born` = **773/981（78.8%）**；再加正文日期约 **847（86.3%）**。但 **664 条前缀与 born 同日的是 0 条**；A 批 id 62 的 `born` 10-31、正文指向 11-01（raw 落档 11-06，who=memory）；#431 正文 `【2026-11-04】他说：你他妈别录了`，`born` 却是 12-07。**第一批最便宜、收益最高的修复，就是把正文日期变成事在。**

**两本账现在怎么被用**：

- `memory_trace`（`tools.js:4187-4350`）：能显示「事在 / 记于（从原话那行补）/ 估的」；**但 live 的 126 条指针是 `who:'memory'` 的正文行，trace 仍印「证据（你的原话）」「从原话那行补」——这是错标**；需按 `raw.who` 分开：user 才叫原话/记于，memory 只叫落档。另外**不显示约定状态/兑现关系**，邻居只列前 6 条、按 w 排、不分方向/类型。
- `inject.js:426-513`：卡片时间只用 `born`；估的显示成「大概 N 周前那阵子」；**不显示记于**。
- `asOf`（`tools.js:1835-1840`）：**跳过所有 `bornEstimated`**——活跃 861/961 直接不参与「那天存不存在」过滤；`validUntil` 又全 0，所以 `asOf` 现在接近空转（只在 100 条真 born 上有作用）。
- 时间窗（`tools.js:1844-1847`）：小跨度硬过滤 `born`；对 12-07 导入的历史事，按「昨天/上周」查会漏或错。
- `memory_story`（`analysis.js:118-199`）：只排 `born`，30 天一段；A/B 批的时间几乎全不对；`bornEstimated` 只改成「大概 N 月」。
- `memory_sediment`（`analysis.js:201-240`）：按实体+分类分组、要求 ≥3 个不同 `born` 日；导入批的 born 日不可信，这个判据也受影响。

### 1.2 现有边表：4,198 根，只有三种类型，全是「像不像」

| 类型 | 数量（活跃） | 生成条件（`lib/writer-js.js:411-468` `linkEdges`） | 权重 | 字段/时间 | 现用途 |
|---|---|---|---|---|---|
| `related` | 3,473（3,345） | 写入时与**所有**旧点算二元组相似度；同 kind +0.08；取 top 4；每点最多连 4 条 | `w = min(0.36, 0.06+0.30×s)`；中位 0.21，最大 0.352 | `{a,b,w,type,origin?}`；**无方向、无 created/valid 时间、无 why/证据/来源/置信** | 图游走、trace 邻居、顺带想起、类比 |
| `same_entity` | 46（39） | 同上，且有共同实体且 s≥0.25 | 同上 | 同上 | 同上；46/46 确有共同实体 |
| `temporal` | 679（601） | 有共同实体且 `|born差| < 2 天`（覆盖 `same_entity`） | 中位 0.121；最小 0.092 | 同上 | 名义「时近」，实际是导入批相邻 |
| `relations`（旧数组） | 297 | 11-14 单独生成；全是 `same-entity`；覆盖 117 个节点；只与 66/297 对和 edges 重合 | 0.6 | `{a,b,kind,w,why,madeAt}` | **`memory_search` 的关系邻居扩展用它**（`tools.js:2860`）；297 非空 → 4,198 条 edges 在这条路上永远用不到 |

**`temporal` 的真相**（全库口径）：679 条里 143 条两端都在 12-07 导入批、144 条至少一端在；中位 `|born差|` 0.16 天、最大 2.8 天；**193 条没有共同实体**（来自 11-14 seed 或旧规则）；**7 条时差 ≥2 天**（旧 seed/边界）；21 条 `origin:'seed'`。它测的是「两条导入时间近不近」，不是「两件事谁先谁后」。活跃里 601 条同样如此。

**边表没有的东西**：方向、事件时间、有效期、来源证据、类型语义、生成时的 why、置信、是否确认。图谱的「度」也被短句和噪声占住：

- 度数 top：**#345「那你他妈不改」421、#333「下一步」335、#604「全做」317、#622 176、#674 156、#676 119、#409 96、#633 94**；真正的 hub 常量 `HUB_ID=119` 只有 11 度。
- 3 条自动化/元消息卡（#409、#560、#906）牵着 **105 条边**（#409 单独 96 条）；注入已滤掉这类正文，但图里还在。
- 活跃边 3,985 / 4,198，213 条连着沉底/归档点。

- **另一个双格式坑**：`lib/sqlite-mirror.js:128` 用 `e.from || e.src` 取端点，可 `data.edges` 是 `a/b`；实测 `memory.db` 的 4,198 行 edges 全是 `(0,0,0)`（src/dst/sim 全零）。链边字段**不能叫 `src`**（会被当端点），统一叫 `source`；顺手把镜像改成 `edgeEnds` + `w`。

**结论**：现有图是「相似度备份索引」，不是「事情的关系图」。沿它走最多走到近义句或短句hub，走不出因果、阶段、承诺。

### 1.3 冲突 / 改口链：判据已经不错，时间和方向还错着

- **现状**：`conflictWith` 0、`supersededBy` 0、`validUntil` 0、`needsReview` 0。12-26 清理前：814 条挂冲突、2,926 对、187 条 `supersededBy`；按 v2 复核 **0 对/0 条**成立，已清，备份在 main 目录（`docs/改口判定.md`）。
- **判据（v2，`contradict.js:265-376`）**：`factKey` 数值/极性变化 → `strong`；短句按「同一具体话题 + 否定/变更 + 动作落点 + 主语 + 实体」；>120 字长卡拆句各取前 8 句逐对比（`contradict.js:299-329`）；打算/计划不算落地；「看见/遇到/路过」不算。开发集 100 对 P/R/F1=100/100/100；留出 20 对 P100/R80/F1 88.9/Acc90；长卡断言版留出 8/10、0 误报。
- **落库（`tools.js:790-851`）**：写入后拿最新点与所有旧点比（只比 id 更小的），最多 5 条；`conflictWith` 双向挂 `{id,why}`；`strong` 时把**旧点**写 `supersededBy`/`supersededAt`，并沿旧点冲突/连边挂最多 5 条 `needsReview`（`review.js`，一跳，排除沉底/归档）。`supersedeByFactKey`（`writer-js.js:505-519`）同键就标旧 `validUntil=now`、`supersededBy=新`。
- **两个方向性硬伤**：
  1. `conflictBetween` **按 `born` 定新旧**（`contradict.js:270-271`）；`tools.js` 又**无条件把 `old` 标成被 `newest` 盖过**（`tools.js:825-827`），根本没看 `conflictBetween` 认谁新。若 `old.born > newest.born`（12-07 导入批里很常见），会把「新」写成「旧」。
  2. `supersedeByFactKey` 只看同键与写入顺序，不看事在；「后来才讲一件更早的旧事」会被当成新版本。当前 15 个活跃键各只有一条，暂未爆；一旦真用起来就会踩。
- **卡在整卡**：改口、`supersededBy`、`needsReview` 都按整卡；长卡只比前 8 句、>24 句直接跳过，却一命中就整张盖过（02 已详述）。本稿只做卡级关系边，断言级留给 02，不抢。
- **传播只一跳**：`memory_doubt` 最多 8、`memory_confirm` 最多 5、改口 5；`needsReview` 只挂牌不改结论；没有 A→B→C 链，也没有「旧说法 → 新说法 → 现在」的视图。
- **不显示**：`memory_search` 不显示 `needsReview`；注入图例有「待复核」；`memory_trace` 有；但 `conflictWith` 只显示 id 列表，不显示方向/superseded 链的中间节点。

### 1.4 承诺链：有卡片、没有链

| 约定 | 状态 | 事在/记于 | 边 | 问题 |
|---|---|---|---|---|
| #132 他答应录 GMod 第 1 集四段素材 | `forget`，11-12 10:59:27 关闭 | 11-07 13:00 | 7 条（related/temporal），最近 #409 0.288、#212 0.192 | 作废原因明写在 #212 正文「原来那条约定也标成作罢了」，但只是 0.192 的 `related` 弱边；trace 邻接先列 #409；**承诺状态/作废原因不显示** |
| #263 我答应 C 盘/盘位 | `open`，12-05 立 | 12-05 | **0** | `memory_promise` 建卡不调连边；`x=y=z=0`；注入只给前 3 条（按 `lastSeen`），#263 因 lastSeen 最老被挤出——**她自己答应的事不进提醒** |
| #933 他答应成后给算力 | `open`，12-07 | 12-07 | 1 条（#936 related） | 无兑现/作罢证据，无 due |
| #934 他答应本地部署 | `open`，12-07 | 12-07 | **0** | 同上 |
| #935 他答应挣钱后 30 万配机器 | `open`，12-07 | 12-07 | **0** | 同上 |

- 5 张卡：**0 done、0 有期、4 open、1 forget**；`memory_promise` 建卡不走 `write-js`，代码里**不连边、不挂 evidenceRef、不写 learnedAt**（真库 #263/#934/#935 为 0 条；#933 仅 1 条 `related` 到 #936）；`done/forget` 只改 `promiseStatus`/`open`/`closedAt`/`lastSeen`。
- `memory_trace` 不显示 `promiseWho/What/Status/Due/MadeAt`；`memory_search` 结果行也不显示；只有注入的【还没兑现的约定】列 open（`inject.js:1508-1530`，按 lastSeen 取前 3）。
- `relation.js:108-134` 用 `promiseDue` 判 broken（>14 天）；**所有 due 都是 null → broken 永远 0**；#132 是 forget，不计失信（对的），但「4 open」也永远不会变成「已兑现/超期」。
- **实测例子**：#132 关闭时刻 11-12 10:59:27.605，与 #212 的 `born` 10:59:30.576 只差 3 秒——同一轮里「写记忆 + 改约」，但两条之间只有弱边，没有 `abandons`/`resolves` 记录。#431 正文是 `【2026-11-04】`、`born` 12-07，按 born 排它会被当成「12-07 的最新状态」，而它其实是 11-04 的事——这就是「旧事被当成新态度」的最小样本。
- 状态：`promiseStatus` 只有 `open/done/forget`；**没有 `resolvedBy`/`resolvedAt`/`evidenceRef` 到兑现记忆**；没有「未兑现证据」与「失信」的区分。

### 1.5 游走能力：有轮子，但只在少数路、而且不是链

| 机制 | 在哪 | 怎么走 | 限制（实测/代码） |
|---|---|---|---|
| `expandByGraph`（PPR 式 BFS） | `vectors.js:590-621`；只在 `memory_search` | 取前 5 命中为种子，2 跳、damp 0.85、乘 `w`；分数 `w*0.10` | **`qOn('graph')` 只在 `max` 档**（`quality.js:52`）；默认 `high` 不跑；邻居必须正文含 ≥2 个查询词且含 `mustWord`；短句 hub 易灌入；**注入不调用它** |
| `completePattern`（CA3 共同邻居） | `vectors.js:643-681`；`memory_search` | 前 4 命中同时指到的邻居，≥2 个种子，分 ≤0.22 | `high/max` 开；同样要查询词覆盖；解决「两边都不像、但它是中心」；不认关系类型 |
| 关系网扩一层 | `tools.js:2857-2899`；`memory_search` | 前 3 命中，各带 ≤2 邻居，分 ×0.45 | 默认开；**用 `relations`（297 条旧 same-entity），不是 edges**；无类型/时间/稀有度过滤 |
| 顺带想起 `asideFor` | `tools.js:1223-1251`；`memory_search` 尾部 | 头名的一跳邻居，取第一条不在结果里的 | 只一条、不分类型/方向/时间；默认用 edges |
| 类比 `findAnalogy` | `analysis.js:50-116`；工具 `memory_analogy` 手动 | 邻居画像（实体+kind）+ 邻居数相似 | 需种子度 ≥2；只读；不参与注入/检索 |
| 时间线 `buildStoryline` | `analysis.js:118-199`；工具 `memory_story` 手动 | 只按 `born` 排序，30 天一段；core/sediment/gold | 无因果/阶段/承诺；估时间只写「大概 N 月」；默认不含 dream |
| 注入的 `related` | `inject.js:922-1210` | 字面（title×2.2 + body + 同义 + 实体命中）+ 向量 + 信任回写；取 ≤3（40 轮后 2） | 注释写「字面+图游走，轻量版」，**实际没有图游走**；不认 why/later；不显示 learnedAt；不显示 promise 状态 |
| 意图/时态 | `asktype.js`、`tense.js`、`verdict.js`、`whyask.js` | `asktype`：time/result/exist，命中正文有日期/「后来」词 +0.06；`tense`：过去/现在按 born 在前 5 里择向；`whyask`：只用来别把「为什么」拒答 | **全部只在 `memory_search`**；注入不认；只调序不改答法；`isWhyAsk` 不触发任何链 |
| `asOf` | `tools.js:1309-1312, 1469-1482, 1835-1840` | 按 `born ≤ T`（且非估）、`validUntil > T` 过滤 | 活跃 861/961 估 born 直接跳过；不是「当时知道什么」，是「当时存不存在」；`validUntil` 全 0 |

**一句话**：本文说的「三路」= 字面（含实体/结构）+ 向量 + 图/关系；默认 `high` 档的注入只跑前两路（+实体），**没有图**；`memory_search` 的图只在 `max`、且走的是相似度边；`relations` 又把 edges 挡在邻居扩展外；`asktype/tense/verdict/whyask` 只调序/防拒答。**「为什么/后来」在自动路径上没有任何链式机制。**

### 1.6 三个真实样本：现有系统会怎么答、断在哪

| 用户会问 | 现有路径 | 断点 | 有链之后应该给什么 |
|---|---|---|---|
| **「GMod 那四段素材后来呢？」**（承诺/计划变了） | 召回 #132（承诺，11-07）与 #212（11-12「改拍识海，GMod 作废」）；#132 的边里 #212 只排第 2（0.192），#409 污染卡 0.288 排第一；#431 正文 11-04、born 12-07 | 承诺状态/作废原因/时间线不显示；#431 被 born 放到 12-07，时间线会读反；旧库无 learnedAt，别硬标记于 | `#132（事在 11-07）—abandons→ #212（事在 11-12）：GMod 那条路作废`；可能带 #431（事在 11-04，标「导入落档 12-07」）；答「11-07 还说要录，11-12 改成拍识海；作废了」；记于旧数据标不明，新写入才有 |
| **「为什么你后来不跟我打赌了？」**（为什么） | 召回 #5（11-02）、#36、#108；三张卡同提「即梦/打赌」，但**彼此没有边**；#5 邻居全是 0.07–0.12 的无关 related；#108 是 `open:true` | 原因在卡内自述（#5「你反手甩视频」；#108 思维链）；跨卡阶段关系没有；`whyask` 只防拒答，不沿链；三张都只有 `who:memory` 落档，没有可信记于 | 把 #5/#36/#108 归成 `eventKey:bet:即梦2.5` 的 `next` 链，按「同事件不同阶段」递；honest 标注「事在不明；raw 落档 11-05–11-07（who=memory）；原因见 #5 正文，不是推断出来的」 |
| **「他答应我的本地部署呢？」**（承诺兑现） | 注入【还没兑现的约定】列 #934「18 天前」；`memory_search` 只返回正文；trace 不显示状态；#934 0 条边 | 没有 `fulfills/abandons` 边；没有 due；没有「已查过兑现证据」的记录；分不清「没兑现」和「没证据」 | `#934（open，11-07）→ 未找到兑现记录`；若后续出现「本地部署好了」的卡，`fulfills→` 并给证据；**不把没找到写成失信** |

---

## 2. 应该加什么边，怎么自动长出来

### 2.1 先立五条规矩

1. **时间是字段，不是边。** 顺序（谁先谁后）从 `eventAt/learnedAt` 现算；不要为「所有先后」建边——981 条已有 4,198 根相似边，再建 O(n²) 时间边只会把图灌成浆糊。只在**语义关系**上落边。
2. **边必须有方向、类型、来源、时间依据、证据/why。** 没有这些的边只能当「相似」，不能进链。
3. **只加不删、只标不改。** 不重写正文、不删旧说法、不自动把承诺改成「失信」；旧边保持兼容。
4. **宁可漏，不可乱。** 每条边都要能回答「凭什么连这两条」；没有证据就只标候选，或不连。
5. **自动，但不靠用户。** 写入时规则抽取为主；模型抽取只复用现有自动写/自动补写预算；离线回填只对高置信子集；用户不需要点任何东西。

### 2.2 边模型（建议，落在现有 `data.edges`，不加新库/新文件）

```js
{
  a: 132, b: 212,
  type: 'abandons',            // causes | next | fulfills | abandons | breaks | supersedes | contradicts
  dir: 'a->b',                 // 语义方向；contradicts 为 undirected
  w: 0.78,                     // 0..1，给游走/排序用；不是主判据
  source: 'rule',              // rule | llm | user | backfill（别叫 src：sqlite-mirror 把 e.src 当端点）
  conf: 0.78,                  // 0..1；<0.6 的边注入只当「可能」，不进确定结论
  why: '共同 GMod/四段；#212 正文写明「原来那条约定也标成作罢了」',
  eventKey: 'gmod:第1集四段',  // 同一事件轨道；可空
  orderBasis: 'event',         // event | learned | id | unknown
  kind: null,                  // supersedes 用：change（世界/说法变了）| correct（后来才知道的旧事）
  validFrom: 1794481167605,    // 旧状态失效/新状态开始（事在优先；无则记在）
  validUntil: null,
  evidence: { file: '2026-11-12.jsonl', line: 12 }, // 指向 raw 原话（仅 who=user 时；暂无/memory 行则 null）
  createdAt: 1798269990000
}
```

- 继续用 `a/b`（`edgeEnds` 两种都认，`edges.js:7-14`）；`type` 里新增的值与旧三种并存；旧 `related/same_entity/temporal` 仍可用于相似度游走，**不进链**（`temporal` 建议冻结/改名）。
- **字段名别用 `src`**：`sqlite-mirror.js:128` 会把 `e.src` 当端点；用 `source`。顺手把镜像改成 `edgeEnds` + `w`，否则镜像 edges 永远是 4,198 行全零。
- `contradicts` 一条边、`dir:'undirected'`；`supersedes` 方向是**旧→新**（`a` 旧、`b` 新），和现有字段 `old.supersededBy = new` 对齐；查询「新」的来时路走入边。
- 卡片侧继续保留 `supersededBy`/`validUntil`/`conflictWith` 作为兼容投影；边和字段由同一处写入，避免两套真相。
- 不新增实体节点/事件节点/社区节点；`eventKey` 只是字符串标签。原因：现有 981 条 + 纯 JSON 存储 + 50k 目标（06）扛不住再维护一张节点表；先做「点—点」边，等事件/实体检索真有需求再升。

### 2.3 要加的边与自动生成规则

| 类型 | 方向 | 什么时候自动连 | 必须过的闸（防乱） | 负例（不许连） | 用途 |
|---|---|---|---|---|---|
| **`causes`** 因果 | 因→果 | 新点/旧点正文有因果句式（`因为/由于/多亏/要不是/导致/所以/因此/结果/从那以后/从此`）；因果两侧有共享稀有词/事件键；时间秩序成立 | ①稀有词（df≤5%，或不是 top 5 实体）②事件时间：因 ≤ 果；否则 `orderBasis='learned'` 且 `conf < 0.6` 标「事后解释」③句式命中的因/果在文本里能被截出来（存 why）④候选 ≤20、每条新点 ≤2 条 `causes` | 仅同实体「大魔王/DSH/识海」；仅同一天；「因为」在无关从句；时间倒置且无解释语气；自动化/短命令卡 | 「为什么」入边；答「可能原因」而非「因为」 |
| **`next`** 同一事件下一阶段 | 前→后 | 新点与旧点 `eventKey` 相同；按事件时间取最近的前一阶段；有阶段/变化信号（`又/后来/最后/结果/第二天/接着/继续/改成/作废/取消/从那以后/原来`） | ①`eventKey` 至少两个独立信号（稀有实体 + 稀有词/主题，或 factKey/显式事件名）②时间顺序：`eventAt` 先用；无则 `learnedAt`；都无则 `orderBasis='id'`、conf 低 ③每轨只连相邻（不连成团）④新点 ≤2 条；同轨单点最多 2 个前驱/后继 ⑤不跨 30 天无信号硬连 | 只共享「GMod」「识海」「抖音」；同一主题但明显不同事件；短命令卡；#409 这类元消息 | 「后来呢」「同一事件不同阶段」；`memory_story` |
| **`fulfills`** 承诺→兑现 | 承诺→兑现证据 | 已有 open 承诺；新点（或 `memory_promise done` 时选中的点）与承诺在**动作+对象**上重合，且有完成态词（`做到了/完成/录了/买了/搬了/配好/上了/成了/发出/搞定/已`） | ①承诺 `promiseWhat` 的关键动作+对象命中；②有明确完成态；③`eventAt ≥ promiseMadeAt`；④候选只取 open 约定（当前最多 4 条）⑤conf<0.7 只标「候选兑现」不改状态 | 只是提到同一项目；计划态「准备/打算」；对方转述；`forget` 的承诺 | 「兑现了吗」；`promiseStatus='done'` 的 `resolvedBy` |
| **`abandons`** 承诺→作罢 | 承诺→作罢原因/相关事件 | 承诺被 `memory_promise forget` 时；或新/旧正文出现 `作罢/取消/不录了/别录了/改拍/不做了/算了/不折腾了` 且与承诺内容重合 | ①动作/对象重合（如 `GMod/四段/录`）；②有作罢/取消词；③时间在承诺之后（或同轮）；④conf<0.7 不自动改状态，只记候选 | 提到同一项目但不含取消；「不录了」说的是别的事 | #132→#212 这类；答「作废了，原因在 #…」 |
| **`breaks`** 失信 | 承诺→未做/失约 | 预留；**默认不自动建**。只有明确「没做到/忘了/黄了/失约/推了」+（有 due 且过期，或用户亲口说失约），且承诺非 forget | ①必须有明确失约表述；②不能由「没找到兑现记录」推断；③建边不动 `relation` 信任分，除非人工确认 | 无证据；只是时间久了；只是对方没提 | 只在证据充分时答「没兑现」；否则答「没找到兑现记录」 |
| **`supersedes`** 旧→新 | 旧说法→新说法 | `conflictBetween` 判 `strong` 且**顺序可靠**（事在 > 记在 > id）；`factKey` 同键数值/极性变化且新事在不早于旧；人工 `memory_date`/`memory_confirm` 明确改口 | ①两边 `born/eventAt/learnedAt` 至少一个可判；②`orderBasis` 写入边；③v2 判据（宁可漏）；④事实状态变化按事在；「后来才知旧事」按记在，`kind:'correct'` 不叫改口；⑤同一次写入最多 5 条 | 只有实体相同；计划对落地；时间估的 born 当序；两说都未定 | 「态度变了吗」「现在呢」；`validUntil`；`replaces` 链 |
| **`contradicts`** 未定冲突 | 双向 | `conflictBetween` 判冲突但顺序不可靠/不强；`memory_doubt` 附近有相反说法 | ①v2 命中；②不设 `supersededBy`/`validUntil`；③两边都留、都 active；④注入标「两说」交 04 的 answerPolicy | 同上；强行判谁新 | 「这里有两说」；反问一句 |

**自动生成点**：

1. **写入主链路**：`memory_add` → `write-js.js doWrite`（造点、`linkEdges`、`supersedeByFactKey`）→ `tools.js:790-851` 冲突块。建议**规则链边在 `doWrite` 里原子生成**（`linkChains(point, data)`，覆盖 memory_add / MCP / 脚本写入，不重复）；`tools.js` 冲突块只负责 `supersedes/contradicts` 边（沿用已有二次写，不额外整库写）；`memory_promise` 侧只负责承诺边。
2. **承诺卡**：`memory_promise add` 建卡后调一次 `linkPromise`（连到此前提到同一件事的记忆）；`done`/`forget` 时找最近匹配的兑现/作罢记忆，建 `fulfills`/`abandons`，写 `resolvedBy/resolvedAt`（或只存边，状态仍以工具为准）；`done` 必须显式调用，**不靠猜**。
3. **自动写/自动补写**：现有 `autoextract.js` 已经在主模型漏写时多调一次模型；可在同一 JSON 里可选要求 `eventKey`/`causesFrom`，但**不是 MVP 必需**；规则能覆盖大部分，模型只在「跨会话暗示关系」时加分。不新增每轮 LLM 调用。
4. **离线回填**：`scripts/backfill-events.mjs`（只读 dry-run → 备份 → apply）与 `scripts/backfill-chains.mjs`（只对高置信子集：#132↔#212、factKey 版本、显式阶段词、即梦类事件；先沙箱副本，dry-run 报告人工抽检后再写）。**不在研究阶段执行**。

**候选与预算**（伪代码思路）：

```text
linkChains(newP, data):
  if isChainNoise(newP): return []
  cands = union(entityIndex[rareEnt], topicIndex[topic], eventKeyIndex[eventKey], promiseOpen, dayBucket(±N天))
  cands = cands.filter(活跃 && !isChainNoise && id!=newP.id).slice(0, 30)
  for c in cands:
     order = compareTime(newP, c)   // eventAt → learnedAt → id；返回 orderBasis/conf
     cues  = matchCues(newP, c)
     type  = classify(cues, eventKey, promise, conflict)  // 互斥/可并存
     if gates(type, newP, c, order): emit edge
  dedupe(pair,type); cap(newP.total <= 5)
```

- 写入时耗时：候选 30 条、纯字符串/正则/Map，预计 1–3ms；无模型。
- 每点新增边 ≤5（现实里多数写入 0–2 条）；不建时间边，不在同轨里连成完全图。

### 2.4 `eventKey`：同一事件怎么自动认，不靠用户

优先级从高到低：

1. **`factKey`**（`douyin.series_topic`、`project.su-laws.*` 等）：现成、干净；有键就继承。
2. **显式事件名**：`GMod`+`四段/第1集`、`即梦2.5`+`打赌`、`识海`+`0.7.7` 这类「专名+动作/编号」。专名从 `entities.txt`（用户自己的名单，不进公开包）与正文里的稀有英文/编号（`0.7.7`、`即梦2.5`、`DMR`）抽；动作/主题从 `V2_TOPICS`（`contradict.js:110-130`：gmod/video/name/voice/smoke/alcohol/spicy/cat/dog/study/job/travel…）复用，不另造一份词表。
3. **LLM 可选**：自动补写时让模型给 `eventKey`（一句短标签）；必须和已有键做归一（同义合并），且只在模型调用已经发生时加字段，不额外开调用。
4. **规则兜底**：`topic + 稀有实体/编号`，例如 `bet:即梦2.5`、`gmod:第1集四段`；没有稀有词的只按 `topic` 不建轨（否则 37 条 GMod 全连一起）。

**轨道≠主题**：`GMod` 是主题，`GMod 第 1 集四段素材` 是事件；`即梦` 是实体，`即梦2.5 打赌` 是事件；`抖音` 是主题，`抖音改拍识海` 是事件。判定「同事件」至少要有两个独立信号（专名/编号/事件词）+ 时间或阶段词；否则只当主题相近，进相似边即可。

**噪声闸**（链边专用）：

- 不连自动化卡：`<system-reminder>`、`<goal_round>`、`Objective:`、`Updated in`、`Agent <uuid>`、`Tool` 结果、`Round`/`Continue` 开头（注入已滤，图里还有 #409/#560/#906）。
- 不连「短命令卡」作锚点/原因：标题+正文 <8–10 字且无实体、无动作（#345/#333/#604）。它们可以是相似图的高hub，不能当事件/因果节点。
- 高频实体不做唯一信号：`大魔王/DSH/大肥鱼/AI/识海/苏苏侠`；只用它们连，直接丢。
- 同一对只留 `(pair,type)` 一条；同一新点最多 1 条 `causes`、2 条 `next`、1 条承诺边、1 条 `supersedes`；每节点链边总度建议 ≤12。

### 2.5 外部做法对照（借什么、不借什么）

| 来源 | 做法/数字 | 借 | 不借 |
|---|---|---|---|
| **Zep / Graphiti**（[arXiv 2501.13956](https://arxiv.org/abs/2501.13956)，[Graphiti](https://github.com/getzep/graphiti)，[docs](https://help.getzep.com/graphiti/core-concepts/adding-episodes)） | 双时间轴 T（事件）/T′（写入）；边存 4 个时间戳：`t_valid/t_invalid` + `t'created/t'expired`；新边与旧边矛盾时把旧边 `t_invalid` 设为新边 `t_valid`，旧边保留；episode 是可追溯原文；检索 = cosine + BM25 + BFS（n-hop）再 rerank；LongMemEval-S：gpt-4o 71.2% vs 全上下文 60.2%，延迟 2.58s vs 28.9s，上下文 1.6K vs 115K token；temporal-reasoning（mini）36.5%→54.1%（+48.2% 相对） | 两本时间 + 边有效期 + 原文溯源 +「旧边留着但不作数」；「newer 按 T′ 优先」要改成：**事实状态按 T，知识更新按 T′**；`knowledge-update` 是独立能力 | 不引 Neo4j/Cypher/每写入一次 LLM 建图；DMR 只有 60 条消息、LongMemEval 是 115K token 的通用助手对话——数字不是识海基线 |
| **LongMemEval**（[arXiv 2410.10813](https://arxiv.org/abs/2410.10813)，ICLR 2025） | 500 题；五项：信息抽取、多会话推理、temporal reasoning、knowledge updates、abstention；持续交互下商业助手/长上下文约掉 30%；提出 session 分解、fact-augmented key、time-aware query expansion | 评测轴：时间题、知识更新题、拒答题分开记；`asOf` 要分「当时知道」与「当时已发生」；时间查询扩展 | 不把它当私人记忆的分数；样本量与领域不同 |
| **LoCoMo**（[arXiv 2402.17753](https://arxiv.org/abs/2402.17753)，ACL 2024） | 50 段长对话；平均 304.9 轮 / 19.3 段会话 / 9,209 token，最多 35 段；事件图带日期 + 因果边 `(e_i,e_j)`（最多 25 个事件，跨 6–12 个月）；5 类题；长上下文/RAG 提升 22–66%，仍落后人类 56%，**temporal reasoning 落后人类 73%**；把对话转成断言（observations）做 RAG 表现好 | 事件轨道 + 因果边 + 时间题作为独立评测；诊断数字（temporal 最弱） | 合成+人工编辑、多人设；1,986 题的类别统计有公开的编号/标签映射争议，不能直接照抄；不能证明识海的私人场景 |
| **PREMem**（[arXiv 2509.10852](https://arxiv.org/abs/2509.10852)，[ACL Findings EMNLP 2025](https://aclanthology.org/2025.findings-emnlp.1204/)） | 把推理从回答时挪到写入/存储时；抽 factual / experiential / subjective 细片段；跨会话建显式关系：extension（扩展）/ transformation（转变）/ implication（蕴含）；小模型接近大基线，token 预算紧也有效 | 三类关系正好对应：`next`（扩展）、`supersedes`（转变）、`causes`（蕴含）；**写时建链**；断言级可作为边的载体（与 02 接） | 不照搬其训练式抽取与分类；不每写一条跑一遍大模型；它偏通用对话，识海的小规模允许规则先行 |
| **HippoRAG**（[arXiv 2405.14831](https://arxiv.org/abs/2405.14831)，NeurIPS 2024） | 用 PPR（Personalized PageRank）+ KG 做多跳；多跳 QA 相对 SOTA 提升最高 20%；比 IRCoT 便宜 10–30 倍、快 6–13 倍 | 图扩展值得做；多跳题的收益来源是「沿关系走」 | 它的图是构造出来的实体-关系图；识海现有图是相似度边 + 短句 hub，直接 PPR 走不出因果；先把类型边做出来，PPR 只当兜底 |
| **A-MEM**（[arXiv 2502.12110](https://arxiv.org/abs/2502.12110)，NeurIPS 2025） | 写入时动态建索引/连接；新记忆可回写旧记忆的上下文属性（memory evolution） | 写时连接、旧记忆可被新事更新「解释」 | 它的连接仍以语义相似为主；我们需要显式类型/时间/证据；「回写旧记忆」在识海只允许批注/边/状态，不许改正文 |

### 2.6 数据成本与规模

- **字段**：每个点新增 `eventAt`（8B）、`eventAtSrc`/`eventAtConf`/`eventAtPrecision`、`learnedAtSrc`，约 80–120B；981 条约 0.1MB；50k 约 5–6MB。
- **边**：预计首轮回填 **100–300 条**（不是 300–500；live 的跨卡因果本来就少，且先做高置信子集）；每条紧凑存约 150–200B → **15–60KB**；相对现 `data.json` 3.39MB 约 +0.5–2%。50k 若每点平均 0.5–1 条链边 → 25k–50k 条（约 5–10MB）；届时按 06 的方案拆侧车/索引，不塞在热 JSON 里全量扫。
- **写入**：无新模型调用；字符串/索引成本 1–3ms；和现有冲突二次写合并，不额外整库写。
- **查询**：每跳按邻接表取，1–2 跳、≤6 个节点、≤3 条边；<5ms；注入多 100–250 token。
- **回填**：981 点一次扫完秒级；`evidenceRef` 126 条读 raw；无模型；在沙箱副本 dry-run 后人工抽检；真库写入前备份（沿用现有 backup 机制）。
- **50k 注意**：不建全量两两时间边；不默认 PPR；链边候选走 `entity/topic/eventKey` 索引 + 每节点度上限；链边放 `edges` 时先看体积/清理是否顶得住，顶不住再评估独立侧车（本稿不做）。

---

## 3. 「为什么 / 后来呢 / 承诺兑现了吗 / 态度变了吗」怎么沿链走

### 3.1 先定一条：链不是替代召回，是第二证据层

- **先跑现有三路召回**（字面+实体结构、向量；必要时 `completePattern`）拿到候选与锚点；链只从锚点出发，**默认不改原排序**，单独一栏注入或附在 `memory_search` 结果后，带路径与时间。
- 原因：直接命中的字面/向量相关性仍然是最硬的信号；链候选是「字面不像但有关」；混排会把噪声顶上来。现有 `expandByGraph` 的 `w*0.10`、`completePattern` 的 0.22 上限就是怕这个。
- 链候选只在**没有直接命中或直接命中太弱**时作为兜底参与排序（分数封顶 0.22）；否则只在单独一栏。

### 3.2 意图分类与锚点

新增 `lib/chains.js`（或 `lib/chainquery.js`）里的纯函数；与 `asktype.js`/`whyask.js` 合并词表，避免第五份正则（全仓已经在收这类重复，如 `edges.js`、`whyask.js`）。

| 意图 | 触发（示例） | 锚点怎么选 | 走哪些边/方向 | 跳数 | 答法/限制 |
|---|---|---|---|---|---|
| **why** 为什么 | 为什么/为啥/怎么会/咋会/什么原因/怎么回事/多亏/要不是/导致/是因为 | 现有召回 top 3 里，优先「结果态」卡（不再/不劝/作废/改拍/收敛/立规矩/没做到/后来）；无则取 top1 | 先走入边 `causes`（因→果的反向）；无因果边再走同 `eventKey` 的 `next` 前驱、`herSide`/`after` 文本；不再递归超过 2 跳 | 1–2 | 只给证据/可能原因；`orderBasis!='event'` 或 `conf<0.6` 标「事后解释/可能原因」；没边就说「只记到结果，没记到原因」，不脑补 |
| **later** 后来 | 后来/最后/结果/之后/接着/现在呢/怎么样了/咋样了/后面/下一步/然后呢 | 查询里的事件/承诺；若查询是「后来呢」且 ≤6 字，用上一轮查询的锚点（`__C2_PREV_Q__`/上一轮注入）+ 上轮 top；否则取最早相关卡 | 先走 `next` 正向（同事件）；再走 `fulfills/abandons`；无类型边时按 `eventKey`/稀有实体+主题、`eventAt > 锚点` 取最近 3 条（派生，不落边）；`supersededBy` 链向前走 | 1–2 | 按事在排；时间未知的放最后并标「时间不明」；不把导入批当新 |
| **promise** 承诺 | 答应/承诺/约定/说好/保证/兑现/做到了吗/还欠/还没兑现/忘没忘/办了吗 | 匹配查询主题的 `kind=promise` 卡；查询无主题（「他答应我的事呢」）→ 现有 open 列表（按相关度而不是只 by lastSeen） | 走 `fulfills`/`abandons`/`breaks` 正向；没有边时查 `promiseStatus`、`closedAt`、`promiseDue`、`resolvedBy`；再扫承诺后同主题的记忆做「候选证据」 | 1 | **三种说法分开**：「已兑现（X 日，证据 #…）」/「已作罢（X 日，原因 #…）」/「没找到兑现或作废记录（还挂着，X 天）」；`open` 不等于失信；`forget` 不算失信 |
| **stance** 态度/计划变了吗 | 还喜欢/还爱/还觉得/现在还/态度/变了吗/以前不是/还打算/还想/还在…吗/现在还…吗；或「现在拍什么/还录 GMod 吗」 | 同主题/同 `factKey` 里**事在最新**的一条；没有则用现有召回 top1 | 走 `supersedes` 入边（旧→新）回溯版本链；无则按同主题/实体取不同 `eventAt` 的卡做「候选版本」；冲突未定走 `contradicts`（交 04 的 `two`） | 1–2 | 只给时间线+原话/摘要；**不判断「他变了」**——只说「X 日说 A，Y 日说 B」；只有一条就说「只记到这一种，没记到变化」；时间不明的不排序 |

**意图可组合**：「为什么后来不录了」→ 主 `why`（起点=结果卡/计划变更卡），副 `later`（带出作废链）；「后来这个约定兑现了吗」→ 主 `promise`，副 `later`。实现上返回 `intents:[...]`，先按优先级 `promise > why > stance > later` 选主路线，其余作为附加链；**不要**把所有意图都跑一遍，预算会炸。

**锚点保护**：

- 排除沉底/归档/自动化卡/短命令卡；`大魔王/DSH/识海` 不单独当锚点。
- 同分优先有实体/标题具体、有 `factKey`/`eventKey` 的卡；避免 #345/#333 这类短句抢锚。
- 指代（「那件事」「后来呢」）：复用现有 `splitQuery`/`context.js` 与上一轮查询；解析不出就不猜，直接说「你指哪件？」/用最近一条 top1 并标「按刚才那句理解」。

### 3.3 融合与打分

- **召回阶段**：不改现有字面/向量/实体融合；锚点就是现有结果。候选邻居只从锚点沿类型边走，**不重新全库相似度**。
- **链打分**（仅用于选哪条链/排序链内节点；不进主排序）：
  `chainScore = anchorScore^0.5 × 0.85^hop × edge.w × intentPrior × timeFit`
  - `edge.w` 用 0.6–1.0 的语义权重（不是相似度 0.1 档）；`intentPrior`：why 对 `causes` 1.0、later 对 `next/fulfills` 1.0、promise 对承诺边 1.0、stance 对 `supersedes` 1.0；`timeFit`：时间未知 0.6、顺序依据 id 0.5。
  - 硬限制：每条链 ≤3 节点、总链 ≤2、新卡 ≤3；与直接命中/核心层去重；超过预算就只留最高分。
- **与三路召回的接口**：
  - 注入：`related` 之后新增 `【沿链找到的】`（最多 2 条链）；不加进 `related` 排序；默认 `high` 开 1 跳、`max` 2 跳、`low` 关。理由：04 实测线上主要走注入、`memory_search` 10 天没落盘；只在检索里做等于没做。
  - `memory_search`：在直接结果后附 `沿链` 块；把 `chain` 元数据（path/edge/order/why）写进 `searchlog`，供 `memory_judge`/评测；`asOf` 参数新增模式（见 4.2）。
  - `memory_trace`：邻居按类型分组、标方向与两本时间；承诺卡显示状态/兑现/作废边；`接替了` 支持多跳链（A→B→C 显示路径）；`沿链` 可给 1–2 跳调试。
  - `asktype.js`：由 `classifyChainIntent` 提供 why/later/promise/stance；保留原 +0.06 调序；`whyask.js` 的正则合到这，不再各自维护。
  - `relations` 修复：`memory_search` 关系邻居扩展把 `relations` 与 `edges` 合并（或优先 `edges`），否则新链边永远走不到；旧 `relations` 297 条可一次性并入 `edges` 再停写。
  - 默认关闭开关：`C2_CHAIN=0`（A/B 用）、`C2_CHAIN_HOPS=1`、`C2_CHAIN_MAX=2`；日志记 `chain` 是否启用及路径，便于归因。
- **注入示例**（不是替模型写答案，只递证据）：

```text
【沿链找到的】
· 前→后：他答应录 GMod 第 1 集的四段素材 #132（事在 11-07｜记于不明，承诺日 11-07）
   —abandons→ 抖音改拍识海，已经四期了，GMod 那条路作废 #212（事在 11-12｜记于不明，旧数据）
   理由：共同 GMod/四段；#212 正文写明「原来那条约定也标成作罢了」。
· 同事件：打赌的耻辱柱 #5（事在不明｜记于不明；raw 落档 11-06）→ 关于那次「即梦2.5打赌」的思维链 #108（同）
（沿链=按关系走出来的，不是字面最像；「可能原因」不是定论；没标日子的，别替它编日子；两说未定的，先问一句。）
```

- **降级**：链失败/超时/无锚点 → 静默退回原注入；绝不影响直接命中；链边 `conf<0.6` 只作提示，不作结论。Token 预算：默认 1 跳 + ≤2 卡；超预算先砍链，不砍 core/related。

### 3.4 沿链回答的四条口径

- **为什么**：给「原因候选 + 证据位置 + 时间依据」；因果不硬（`conf<0.6` 或无 `causes`）就说「记到的是结果；原因是卡里自述/推断，不是链上证的」；不能把相关当因果。
- **后来**：按**事在**排；时间未知不硬排；导入批的 `born` 不算；承诺的「后来」优先走 `abandons/fulfills`；没有后续就说「没记到后面的」。
- **承诺**：三态说清：已兑现/已作罢/未找到记录（还挂着）；**不推断失信、不催、不主动提**（沿用关系与语气规则）；无 due 的长期约定（如「成了之后」）永远只能「还挂着」，不能自动判超期。
- **态度**：只列「何时说了什么」，不替用户下「他变了/没变」；只有一条证据时说「只记到一种」；两条冲突未定时交 04 反问。

---

## 4. 两本时间怎么参与回答、冲突与「当时不可能知道」

### 4.1 三本账：事在、记于、导入/写入

| 账 | 字段 | 含义 | 来源（优先级） | 不知道时 |
|---|---|---|---|---|
| **事在** | `eventAt` | 事情什么时候发生 | 用户明说/`memory_date` → 正文 `【YYYY-MM-DD】`/明确日期 → 相对日期+原话时间 → 写入时刻（仅限私聊即时写入，标低置信） → **导入批：未知** | 写 `null` / `eventAtSrc:'unknown'`，不要拿导入时刻顶 |
| **记于** | `learnedAt` | 她什么时候知道 | **仅 `raw.who==='user'` 的 `at`**（evidenceRef/rawref） → 写入时刻（实时对话，且没有更早原话） → **导入批：未知**（导入不是知道；`who:'memory'` 的 `at` 是正文落档，不是记于） | 留空，不猜 |
| 写入/导入 | `born` 兼容字段 | 衰减/排序锚点 | `eventAt ?? learnedAt ?? 写入时刻`；`bornEstimated` 如实标 | 保留；显示层按 4.2 说 |

- **旧 126 条**：`eventAt` 未知（正文无日期）；**`learnedAt` 也未知**——126 条 `evidenceRef` 的 raw `who` 全是 `memory`，`at`（11-05/06 UTC，本地落档 11-05–11-07）只是「正文写进 raw」的时间；只能存 `rawWrittenAt`。**不要**把 `born`（10-31–11-04 估）当真事在，**也不要**把 raw 落档当记于；`memory_trace` 现在标「从原话那行补」是错标。
- **`learnedAt` 的证据强度**：只有 `raw.who==='user'` 的 `at` 才是原话时间；live 里这样的指针是 **0 条**（126 条全 `memory`），所以**真库当前没有任何可信的「当时知道」证据**；0.7.7 之后的新写入若挂上 `who:'user'` 行，才有真记于；12-26 raw 污染（05）清完前，12-26 的 user 行不用于判定。
- **12-07 导入 672 条**：`eventAt` 从正文 `【日期】` 取（664 条）；`learnedAt` **未知**（不能写 12-07）；`born` 保留导入时刻但标 `bornFrom:'import'`、不进事件序。
- **正常 183 条**：106 条真 `born` 可作 `eventAt`（保留原来源：手工/明确）；77 条估的按写入时刻低置信；这 183 条 `evidenceRef` 都是 0、`learnedAt` 都是空——旧数据没有可信记于。
- **未来新写入**：`eventAt` 优先正文明确日期；没有则写入时刻（即时聊天，conf 0.5–0.6）；`learnedAt` 取原话 `at`；两者都记，不互相覆盖。

### 4.2 显示与回答：别再只用 `born`

- 卡片头：两本都有且差 >1 天 → `[事在 11-05｜记于 12-26]`；只知其一 → `[事在 11-05]` / `[记于 12-26]`；都不知 → `[时间未知]`；估的 → `[大概 11 月/那阵子]`（沿用 `analysis.bornLabel` 的诚实口径）。
- `memory_trace`：已有「事在/记于」，但先按 `raw.who` 修错标：`user` 才显示「证据（你的原话）/记于」，`memory` 显示「正文落档（不是原话）/rawWrittenAt」；再补 `eventAtSrc/learnedAtSrc`（谁说的/从哪来）。
- 问「什么时候」：优先 `eventAt`；若只有 `learnedAt`，答「事在没记准；你跟我说是 X（记于）」；若只有估 born，答「时间估的，不敢说准」。
- 问「你什么时候知道的」：用 `learnedAt`；不知道就说不知道。
- 问「现在/后来」：按 `eventAt` 最新（无则 `learnedAt`，再无可按 id 但标不确定）；`validUntil`/`supersedes` 链向后；不要拿旧版当现状。
- `asOf` 拆成两个模式（可先加参数不破旧行为）：
  - **`known`（知道）**：`learnedAt ≤ T`；`learnedAt` 未知 → 排除并报「时间不明 N 条」；世界状态按 `eventAt` 在 T 时有效的版本。
  - **`happened`（已发生）**：`eventAt ≤ T`；可含「后来才知道」的卡，但标 `(记于 > T)`；避免把 12-07 导入当 12-07 才发生。
- `verdict.js` 的「当时/现在」调序只在 `memory_search`；`tense` 也只在检索。**注入要接同一个时间意图**，否则线上还是把旧说法当现在（04 已指出意图只长在检索上）。

### 4.3 冲突/改口：事实按事在，知道按记于

- **判定谁新**：`conflictBetween` 返回 `newer/older + orderBasis`：
  1. 两边 `eventAt` 都可判且相差 >1 天 → 按事在；`orderBasis:'event'`；
  2. 否则两边 `learnedAt` 可判 → 按记在；`orderBasis:'learned'`；
  3. 否则按 id/写入顺序，但 `orderBasis:'id'`、`conf` 降到 0.5，**不设 `supersededBy`**，只 `contradicts`。
- **`tools.js` 必须按返回值决定谁被盖**，不能像现在这样无条件 `old.supersededBy = newest.id`（`tools.js:825-827`）；若 `old` 其实更新，要反过来标；同时写 `supersedes` 边（旧→新）与 `validFrom`（新事在；无则记在）。
- **三种关系分开**：
  - **状态变化（改口/世界变了）**：新事在 > 旧事在 → `supersedes`，旧 `validUntil = 新事在`（若时间未知用记在并标低置信）；例子：11-07「录 GMod」→ 11-12「改拍识海」。
  - **补旧事/纠正（她当时不知道）**：新 `eventAt` < 旧 `eventAt`、但新 `learnedAt` > 旧 `learnedAt` → 不是「他改口」，是旧信息错了/她后来才知道；建 `supersedes` 但 `kind:'correct'`，旧版的知识有效期结束于新 `learnedAt`，事实有效期按新事在重算；注入标「当时不知道，后来才知道」。
  - **两说未定**：顺序不可靠/不强 → `contradicts`，不设失效；交 04 的 `two`/`ask`。
- **`factKey` 更新**：数值/极性变化时同样先比 `eventAt`；若新事在更早（他今天讲一件更早的事），**不标旧失效**，转 `kind:'correct'` 的 `supersedes` 或 `contradicts`。当前 15 个活跃键各一条、无冲突可验；逻辑先写对，别等有数据才踩。
- **`memory_doubt`/`confirm` 传播**：仍只挂牌、不递归；后续可沿类型边优先于相似边；稀有实体加门槛（`大魔王/识海` 不传播）。
- **清理后的 0 冲突**：不是「没冲突」，是「旧误标清掉、新判据上线后没再有真实触发」。评测必须先造冲突对（沙箱），否则这条链永远测不到；现有 v2 开发/留出集可复用，再补「导入批 vs 正常批」的旧新方向用例。

### 4.4 「当时不可能知道」：一条硬规则 + 四个例子

**规则**：问「当时/那天/那会儿」，以 `T = 问的那个时间点`：
- 若 `learnedAt > T` → 这条**不能**用来证明她当时知道；最多说「后来才知道（记于 X）」。
- 若 `eventAt > T` → 事还没发生，不能说当时发生；若 `eventAt ≤ T < learnedAt` → 事发生了，但她当时不知道。
- 若 `learnedAt` 未知 → **不能**断言「当时不知道」，只能说「不确定当时知不知道」；导入批（12-07）尤其不能把导入时刻当知道时刻。
- **只有 `raw.who==='user'` 的 `at`** 才是「记于」的最硬证据；`who:'memory'` 的 `raw.at` 只是正文落档，不能判定「当时知不知道」；live 126 条全是 `memory` → 现有数据**没有可信记于**，只能答「不确定」。raw 12-26 污染（05）清完前，12-26 的 user 行也不用于判定。

四个例子：

1. **A 批 #5/#108（现有数据必须承认答不了）**：`eventAt` 不明；raw 落档 11-06/11-07 但 `who=memory`，不是原话；没有可信 `learnedAt`。问「11-03 你知道即梦打赌那事吗？」——只能答「事在不明、记于不明；raw 只有 11-06/11-07 的正文落档，不能证明我 11-03 知道，也不能证明我不知道」。**硬说「当时不知道」就是编。**
2. **导入批 #431**：正文 11-04、引入 12-07；问「11-05 你知不知道他让你别录了？」——`eventAt 11-04`、`learnedAt 未知`（导入不算知道）→ 只能答「事是 11-04 的；我 12-07 才把它导进来，当时知不知道不确定」。按 `born=12-07` 说「12-07 发生」是错的；说「你 11-04 就知道」也没有证据。
3. **补旧事**：旧卡「他去年没去成」记于 11-02；新卡「他后来承认去年其实去了」事在 11-01、记于 12-01。问「你当时以为他去没去」→ 用记于：11-02 时她以为没去；新卡是 12-01 才知道的纠正；**不能**把新卡当成 11-02 的「改口」或当成当时就知道。问「现在呢」→ 用新卡。
4. **新写入（0.7.7 后能答的那种）**：12-26 他说「其实我去年没去成」→ raw 是 `who:'user'`、`at=12-26`；记忆 `eventAt=去年那件事`、`learnedAt=12-26`。问「去年那天你知道这事吗？」→ 有证据答「不知道；你 12-26 才告诉我」。**这条路径要等新写入攒起来；旧数据不能补出这个能力。**

**冲突里也用这条**：若新卡 `eventAt` 早于旧卡，且 `learnedAt` 晚于旧卡，不是「他改口」，是「后来才知道的旧事」；不要触发「旧被新盖」的改口叙事。

### 4.5 时间不明时怎么说（统一口径）

- 只有估 `born`：「时间估的，不敢说死」；问具体哪天，可以反问一句或说「没记准」。
- 只有 `learnedAt`：「事在没记准；你是 X 跟我说的」。
- 只有 `eventAt`：「事在 X；什么时候知道没记」。
- 都没有：「时间不明」；不排序、不假装谁新谁旧；两条相反时 `contradicts` + 问一句（交 04）。
- 相对时间（昨天/上周）只在有 `who:'user'` 的原话 `at` 时可算；换算成绝对日后写 `eventAt`；不要凭「今天」写死。

---

## 5. 最小实现、数据成本、测试与评测；风险与不做

### 5.1 最小路径（按顺序，先只读/沙箱，最后才真库）

**M0 · 只读审计（0.5 天，不改任何东西）**
- `scripts/audit-time.mjs`（只读）：复算批分类、`bornEstimated`、前缀日期、raw 指针的 `who` 分布与 `at` 差、`asOf` 有效点数；输出报告。产出就是本文 1.1 表。
- 验收：981 点、活跃 961、导入 672、前缀 664、evidenceRef 126（`who:memory` 126 / `who:user` 0）、learnedAt 0，与本文一致。

**M1 · 时间做真（1–2 天）**
- 新 `lib/eventtime.js`：`parseEventDate(text, refAt)`、`detectImportBatch(points)`、`learnedAtOf(p, raw)`（**仅 `raw.who==='user'` 才算记于；`memory` 返回 null 并给 `rawWrittenAt`**）、`compareTime(a,b)`、`asOfMode` 判定；纯函数、无依赖。
- 改 `writer-js.js buildPoint`：接受/写 `eventAt*`、`learnedAtSrc`；`learnedAt` 只取 `input.learnedAt` 或「来源为 user 的 evidenceRef.at」——**`buildPoint` 不读 raw，由调用方按 `_evidenceSource==='user'` 才把 at 传成 `learnedAt`**；`evidenceSource==='memory'` 时不拿 at 当记于；`born` 兼容；`timeConfidence` 如实；不传日期时沿用 `born=now, bornEstimated:true`，但标 `eventAtSrc:'write'`、`eventAtConf:0.5`（实时写入）；导入批标记 `bornFrom:'import'`。
- 改 `tools.js`：`conflictBetween` 调用与落库方向；`supersedeByFactKey` 先比 `eventAt`；`memory_search asOf` 两模式；`memory_date` 同时更新 `eventAt*`（只改事在，不动记于）；`memory_story` 用 `eventAt||learnedAt` + 两本标签；`memory_trace` 按 `raw.who` 修文案（memory 行不叫原话/记于）并补来源；`memory_add` 只在 `_evidenceSource==='user'` 时传 `learnedAt`。
- 同步改 `docs/两本时间.md` 与 `docs/证据绑定.md`：旧 126 条在 live 是 `who:memory` 指针，「有原话指针就从 raw 补记于」「证据（你的原话）」在它们身上不成立；文档要写明这个例外。
- 改 `contradict.js`：`_prep` 接收 `eventAt/learnedAt`；返回 `newer/older/orderBasis`；`strong` 仅当顺序可靠或 factKey 明确；`tools.js:825-827` 按返回值写。
- 离线 `scripts/backfill-events.mjs`（dry-run → 备份 → apply，需 lead 点头）：只写 `eventAt/eventAtSrc/eventAtConf/rawWrittenAt/bornFrom` 等；**不给 126 条 memory 行补 `learnedAt`**（它们只写 `rawWrittenAt`；`learnedAt` 留空）；664 条前缀补事在；672 条标导入；其余留不确定。不删字段、不动正文/边。**读 raw 要在 11-07 去重之前，或按 05 的 old→new 映射读，别拿错位行号取 at。**
- 测试：`tests/event-time.mjs`、扩展 `tests/two-clocks.mjs`、`tests/contradiction-e2e.mjs`；沙箱临时 HOME；真库只读。

**M2 · 自动长链边（2–3 天）**
- 新 `lib/chains.js`：`isChainNoise`、`rareSignal`、`deriveEventKey`、`linkChains(point, data)`、`linkPromise(promise, data, outcome)`、`addSemanticEdge`、`applyConflictEdges`。
- 改 `write-js.js`：`doWrite` 内、`linkEdges`/`supersedeByFactKey` 后调 `linkChains`（规则边原子落盘，覆盖 memory_add/MCP/脚本；**只在这里调一次**）。
- 改 `tools.js`：冲突块调 `applyConflictEdges`（`supersedes/contradicts`，沿用已有二次写）；`memory_promise` add/done/forget 调 `linkPromise` 并写 `resolvedBy/resolvedAt`；`memory_trace` 分类型显示。
- 改 `sqlite-mirror.js`：用 `edgeEnds` 取端点、`w` 取权重；`source` 不参与端点判断（顺手修 4,198 行全零）。
- `contradict.js` 导出 `V2_TOPICS`（或抽 `lib/topics.js` 供两边复用，不复制词表）。
- 离线 `scripts/backfill-chains.mjs`：先只在沙箱副本跑；只回填高置信：承诺→作废/兑现、`factKey` 版本、显式 `eventKey` 事件（如 #5/#36/#108、#132/#212/#431 等），dry-run 人工抽检 50 条后再真库 apply（备份）。
- 测试：`tests/chains.mjs`（每条规则正/负例，含短句hub/元消息/高频实体/时间倒置/导入批）；`tests/chains-e2e.mjs`（临时 HOME：写承诺→写兑现/作废→读边与 trace）。
- 预期边数：首轮 100–300；宁可只回填 20 条高置信，也不要一次铺 500 条可疑边。

**M3 · 沿链查询 + 三路融合（2–3 天）**
- 新 `lib/chainquery.js`（或并入 `chains.js`）：`classifyChainIntent`、`pickAnchors`、`walkChain`、`chainSection`。
- 改 `inject.js`：`related` 后加 `【沿链找到的】`；默认 `high` 1 跳、`max` 2 跳；链预算 ≤2 条/≤3 卡；图例加「沿链」「可能原因」「两说」；`lineOf` 支持两本时间；约定显示带状态/作废/兑现（至少 open 列表不按 lastSeen 挤掉「我答应」）。
- 改 `tools.js`：`memory_search` 尾部沿链块 + `searchlog` 记链元数据；`memory_trace` 链视图；`relations`/`edges` 合并修复（`tools.js:2860`）；`asktype` 接新意图；`whyask` 正则合并；`verdict`/`tense` 与注入共享意图。
- 测试/评测：见 5.3/5.4；A/B 开关 `C2_CHAIN=0/1`。

**M4 · 评测与回滚（与 M3 并行）**
- 建 80 题链评测集 + 100 对边生成集（5.4）；盲评；只报可复现数字；不通过就不上线或只留 1 跳。
- **落点拍板：链边就放现有 `data.edges`**（`type` 为 7 种链类型 + `source` 标 rule/llm/backfill），不另开 `data.chains`；理由：一条清理路径（purge/mirror/backup 已处理 edges）、一个图、回滚只需按 `type/source` 过滤。代价要同时做三件事：①`linkEdges._pair` 只收旧三型边，别让链边占相似度去重；②`expandByGraph`/`asideFor`/`review` 是否吃链边先用开关/默认只吃旧三型，避免改变现有检索；③`sqlite-mirror` 用 `edgeEnds`。M2 开工前在沙箱验证这三条，任何一条不顺就退回 `data.chains` 侧车方案。
- 回滚：新字段可忽略；链边可按 `type`/`source` 过滤掉；旧代码读新 type 时 `linkEdges`/trace/expand 都只把它当普通边——所以第①条必须先在沙箱锁死。

### 5.2 数据成本（汇总）

| 项 | 981 现库 | 50k 外推 | 备注 |
|---|---|---|---|
| 点新增字段 | ~0.1MB | ~5–6MB | eventAt/learnedAt 来源与置信；可空 |
| 链边 | 100–300 条，15–60KB | 25k–50k 条，5–10MB | 平均 0.5–1 条/点；每点≤5；需索引/侧车 |
| 写入耗时 | +1–3ms | 候选索引后 +2–5ms | 无模型 |
| 查询耗时 | <5ms | 索引后 <10ms | 只对链意图跑 |
| 注入 token | +100–250/轮 | 同左 | 超预算先砍链 |
| 回填 | 秒级；0 模型 | — | 126 raw 行；dry-run 抽检 |
| 风险 | 边误连；旧 `linkEdges` 去重冲突；cleanup 漏删链边 | 同左 | 见 5.5 |

### 5.3 测试（先写哪几个、断言什么）

- **`tests/event-time.mjs`**（新）：前缀 `【2026-11-05】`→事在 11-05；正文 `2026-11-12 晚上`→11-12；相对「昨天」+ raw at；导入批不产 `eventAt`；`learnedAt` **只**从 `who:'user'` raw 补；`who:'memory'` 不给 learnedAt、只给 rawWrittenAt；`compareTime` 的 event/learned/id 三档；`asOf known/happened`；未来时间不写；多日期只取前缀/明确事件日。
- **`tests/two-clocks.mjs`**（扩）：旧单测的 `evidenceRef.at` 语义改为「显式 `learnedAt` 或 `evidenceSource:'user'` 才取 at」；加 `memory_date` 只改事在、记于不动；`memory_trace` 显示两本且不把 memory 行标成「你的原话」；导入批 `learnedAt` 为空不冒充；`who=memory` 不产生记于。
- **`tests/contradiction-*.mjs`**（扩）：旧/新按 `eventAt`、按 `learnedAt`、按 id、三者相反；「补旧事」不标成改口；`tools.js` 落库方向正确（新盖旧/旧盖新）；`supersedeByFactKey` 不把更早事在盖掉；导入批 vs 正常批。
- **`tests/chains.mjs`**（新）：每条边正例 5 + 硬负例 5；短句 hub、元消息、高频实体、同主题不同事件、时间倒置、计划态、自动化卡都不连；`eventKey` 不把 37 条 GMod 连成一团；`next` 只连相邻；`fulfills` 不把「准备做」当兑现；`abandons` 不被「提了一下项目」触发。
- **`tests/chains-e2e.mjs`**（新，临时 HOME）：写 #132 类承诺 → 写 #212 类作废 → 数据里出现 `abandons`；写 #934 类 open → 不出现 `fulfills`；写兑现卡 → 出现 `fulfills` 且状态只在显式 done 后变；`memory_trace` 显示链；`memory_search`/注入链块；`C2_CHAIN=0` 时零链、旧输出不变（回归）。
- **`tests/usage-inject.mjs` / `tool-contract.mjs`**：扩展 schema（`asOfMode`、链输出）不破旧；默认 `high` 下注入出现链块仅当意图命中；`low` 不出现；图例更新。
- **`tests/raw-integrity.mjs`**：不动 raw；`backfill-events` 不改行号；旧 126 条不写 learnedAt；12-26 污染行不参与新写入的 `at` 判定。
- 全部测试走临时 HOME + 沙箱海；`C2_NO_REFUSAL_LOG=1`；不碰 `main`。

### 5.4 评测：怎么证明「沿链真的更像人记得住」，而不是自己觉得好

**A. 边生成质量（先量边，别先量答案）**

- 建 **100 对改口/关系对**（开发 70 / 留出 30）：50 正（因果/同事件阶段/承诺兑现/旧→新各若干）+ 50 硬负（同实体无关、同天无关、同主题不同事件、短句hub、元消息、计划态、导入批时间倒置）。
- 指标：Precision / Recall / F1（按类型报）；人工双审或单审 + 20% 复核；目标（开发集调，留出集报告）：`next`/`fulfills`/`abandons`/`supersedes` P≥0.90、`causes` P≥0.85；Recall 宁低不虚报（先 0.5–0.6 能接受，下一轮再提）。样本量：n=100、P=0.9 时 95% CI 约 ±5.9%；n=50 约 ±8.3%——别拿 20 对报「100%」。
- 加「边存在但答案没用」的检查：只报边不够，必须进 B。

**B. 沿链回答（端到端）**

- **80 题**：why / later / promise / stance 各 20；每题有：锚点、必需证据 id、期望关系、时间依据（事在/记在/不明）、可接受的答法（含「不知道/没记到」）。
- 来源：50 题从真库只读构造（用前缀日期、承诺、#132/#212、#5/#36/#108 等；题目与答案脱敏），30 题沙箱合成（受控链，含对抗：时间倒置、假承诺、无证据、导入批）；留出 20 题调参不看。
- 对照：①现行（无链）；②只补时间（M1）；③时间+边+链（M3）；④无记忆/纯 top1（下限）；**同一题、同模型、同长度预算**；盲判（判者不知道哪组、顺序随机）；问「答案是否正确、是否用上了记忆、有没有把不知道说成知道、有没有把后知当当时」。
- 指标：
  - 检索侧：锚点 Recall@5、链证据 Recall@5（必需证据进注入/检索）、MRR；
  - 回答侧：正确率、记忆利用率、**「当时/后知」错判率**、**假因果/假失信率**、弃答/反问恰当率（交 04 口径）；
  - 盲评：A/B 胜/平/负（n=80，McNemar；只报方向与 CI，不吹点估计）；
  - 延迟/Token：链块 token、查询耗时、写入耗时；
  - 失败样本：逐条留档（哪条边错、哪条链没走到、哪条时间误判）。
- 防自欺：开发/留出分开；题面不写「请沿链」；不拿 `bornEstimated` 当真值；不把「边建出来」算成功；用 `C2_CHAIN=0` 做对照；真库只在只读/沙箱副本上；RL/训练一概不碰；80 题只够看方向，正式结论要 n≥200 或重复 2 批。

**C. 外部基准（只做 sanity，不做卖点）**

- LoCoMo temporal（321 题）与 multi-hop（282 题）可作为「通用多跳/时间」对照；LongMemEval 的 temporal-reasoning / knowledge-update / abstention 子集可参考其题面设计。**不要**把识海与 Zep/LoCoMo 的数直接排榜：数据、模型、判分、语言都不同；引用数字只作为「问题真实存在」的证据（见 2.5）。
- 若要做，先只做**只读复现**：用现成数据跑我们的关系规则/时间规则，报边精度与问题类型命中，不调参上真库。

### 5.5 风险与不做

**风险（按严重度）**

1. **因果乱连**：`因为/所以` 在文本里多是解释句，不是事件因果；误连会让人设/关系解释失真。闸：稀有词+事件序+句式+证据；`conf<0.6` 只作「可能原因」；每条边留 `why`；人工抽检；不改正文。
2. **时间乱判**：正文日期不等于事在（提到/引用/计划日期）；一个卡有 6 条多日期；相对时间依赖 `who:'user'` 的原话 `at`；导入批 `born` 假；11-07 raw 去重会挪行号。闸：只信前缀/明确事件日/用户钉；多日期不猜；导入批 `eventAt` 仅前缀；时间不明不排序；`orderBasis` 落盘；raw 行号不跨清理复用。
3. **旧新方向判反**：现有 `tools.js:825-827` 与 `contradict.js:270` 已有隐患；若先做边后修顺序，会把旧事盖新事。**M1 必须先于 M2**；上线前用「导入批 vs 正常批」用例锁死。
4. **短句 hub / 元消息 / 高频实体**：图度数 top 是 #345/#333/#604/#409；`大魔王/DSH/大肥鱼/AI/识海` 高频。若按共现/PPR 走，必被它们带偏。闸：链边排除噪声卡/短命令卡；高频实体不作唯一信号；锚点保护；每点链度 ≤12。
5. **边表兼容**：①`linkEdges` 去重冲突——新链边若放进 `edges`，其 `(a,b)` 会占 `_pair`，以后同对不再长 `related`；`_pair` 必须只收旧三型边。②`src` 字段会撞 `sqlite-mirror.js:128`（实测 4,198 行镜像 edges 全是 `(0,0,0)`）；用 `source`，镜像改 `edgeEnds`。③`relations` 挡 edges 的老问题必须一起修，否则链边在检索邻居路仍不可见。④`expandByGraph`/`asideFor`/`review` 默认是否吃链边要显式决定，别悄悄改旧行为。
6. **承诺误判**：没有兑现证据≠失信；长期承诺（「成了之后」）无法自动验；`done` 必须显式；`forget` 不算失信；注入不要变成催债（现有语气规则）。`relation.js` 的 broken 只在 due 过期时算，别为链改坏。
7. **「当时不可能知道」误伤**：现有 126 条 `evidenceRef` 全是 `who:memory`，`memory_trace` 还印「原话/从原话那行补」——先修标签与来源，别拿落档时间演「当时知道/不知道」；`learnedAt` 未知时不能断言不知道；导入批不是知道；raw 12-26 污染清完前不用；错误断言「你当时不知道」比「不确定」更伤。
8. **隐私/语气**：链会把烟酒、身体、家庭、钱等线索连起来；不要把链解释主动抛出，不替用户分析动机；沿用「对外只给方向」「不劝烟酒」等规矩；敏感链只在被问时给事实。
9. **成本/膨胀**：链边+字段约 <3%（981）；50k 会放大；写入/查询预算与降级；不要每轮跑链，只在意图片段；不要每写一条调一次模型。
10. **评测自欺**：样本小、用真库题面调参、只报硬答率、把「边存在」当成功；用留出、盲评、`C2_CHAIN=0`、失败案例留档；80 题只作方向。

**不做清单**

- 不建 Neo4j / 新图数据库 / 实体节点 / 社区节点 / 事件节点；纯自研、JSON + 内存索引。
- 不做全量 PPR / 全对时间边 / 每点连所有同实体卡；不默认开图游走。
- 不改写旧卡正文、不删旧说法、不自动把承诺改「失信/已兑现」、不自动给 `relation` 扣信任。
- 不靠用户手动打标签/点候选；`memory_date` 仍只是可选校正。
- 不对导入批 `bornEstimated` 做「事件时间」；不把导入时刻当 `learnedAt`。
- 不把「没找到兑现记录」说成「他失信」；不把「同主题」说成「同一事件」；不把「相关」说成「因果」。
- 不承诺「态度变了」的自动结论；只给时间线，交人/交 04 的会问。
- 不加新页面/新 UI；不改 live/真库（本阶段）；不碰训练、不发版；不放宽现有改口「宁可漏」原则。
- 不把 PREMem/Zep/LoCoMo 的数字当识海基线；不为了对齐它们改数据/判据。

### 5.6 与其他子任务接口

- **01 答案效用**：链块是「答案效用」的一种处理；A/B 共用题面/盲评；避免重复造题；链的增量要能归因到「用上了哪条关系」。
- **02 断言级**：本稿只做卡级边；断言级可把 `causes/next` 指到 `aid`，把「卡内因果」拆句；`eventAt/learnedAt` 字段由 M1 提供；不抢 `assertions[]` 存储与拆句。
- **04 不确定/会问**：`contradicts` 未定 → `two`/`ask`；`causes` 低置信 → `hedge`；`learnedAt` 未知 → 不说「当时不知道」；`needsReview` 继续只挂牌；把 04 的 answerPolicy 接在链输出之后，不各写一套。
- **05 删除/raw**：11-15/16、12-26 的清理不碰 A 批；但 **11-07 去重会挪 109 条 evidenceRef 的行号**（05 实测 −7），必须先做映射或先跑 M1 再清；A 批 126 条 raw 在本地 11-05/11-07、`who:memory`、`at` 不变；删点/清沉底时 `edges` 里两端任一被删的边（含链边）、`relations`、`evidenceRef` 同步清；`data.json` 备份含新字段。
- **06 规模/评测**：50k 时索引/侧车、每点上限、候选索引；评测题面/指标可共用；不把 981 的规律硬套 50k。

---

## 6. 参考与复现

**外部资料（2026-12-26 核对可访问）**

- Zep: A Temporal Knowledge Graph Architecture for Agent Memory — [arXiv:2501.13956](https://arxiv.org/abs/2501.13956) / [HTML](https://arxiv.org/html/2501.13956v1)；Graphiti — [GitHub](https://github.com/getzep/graphiti)、[文档](https://help.getzep.com/graphiti/core-concepts/adding-episodes)。本文引用的 DMR 94.8% vs 93.4%、LongMemEval-S 71.2% vs 60.2%（gpt-4o）、延迟 2.58s vs 28.9s、上下文 1.6K vs 115K、temporal-reasoning 36.5→54.1% 均出自该论文 Table 1–3（作者自报；模型/数据见原文）。
- LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory — [arXiv:2410.10813](https://arxiv.org/abs/2410.10813)（ICLR 2025）。500 题；五项能力；商业助手/长上下文约 30% 下降。
- LoCoMo: Evaluating Very Long-Term Conversational Memory of LLM Agents — [arXiv:2402.17753](https://arxiv.org/abs/2402.17753)（ACL 2024）。平均 304.9 轮 / 19.3 段 / 9,209 token；temporal reasoning 落后人类 73%；事件图带日期与因果边。
- PREMem: Pre-Storage Reasoning for Episodic Memory — [arXiv:2509.10852](https://arxiv.org/abs/2509.10852) / [ACL Anthology](https://aclanthology.org/2025.findings-emnlp.1204/)（Findings EMNLP 2025）。factual/experiential/subjective；extension/transformation/implication。
- HippoRAG: Neurobiologically Inspired Long-Term Memory for LLMs — [arXiv:2405.14831](https://arxiv.org/abs/2405.14831)（NeurIPS 2024）。PPR；多跳 +20%；相对 IRCoT 便宜 10–30×、快 6–13×。
- A-MEM: Agentic Memory for LLM Agents — [arXiv:2502.12110](https://arxiv.org/abs/2502.12110)（NeurIPS 2025）。写时连接与 memory evolution。
- LoCoMo 类别编号/标签存在公开争议，本文只引「temporal / multi-hop / 总数」量级，不用它做细类排名；复现引用时先对齐数据版本。

**内部依据**

- 边/写入：`lib/writer-js.js:207-327, 411-468, 505-519`；`lib/write-js.js:38-93`；`lib/edges.js`。
- 冲突/改口：`lib/contradict.js:265-376`；`lib/tools.js:790-851`；`docs/改口判定.md`。
- 传播：`lib/review.js:22-80`；`docs/纠错传播.md`。
- 两本时间：`lib/writer-js.js:239-244`；`lib/tools.js:4187-4350`；`tests/two-clocks.mjs`；`docs/两本时间.md`。
- 游走：`lib/vectors.js:590-621, 643-681`；`lib/tools.js:2395-2459, 2792-2810, 2857-2899`；`lib/quality.js:48-54`。
- 注入：`lib/inject.js:426-513, 922-1210, 1508-1530, 1674-1687, 1760-1763, 2041-2043`。
- 承诺：`lib/tools.js:4796-4992`；`lib/relation.js:108-134`。
- 分析：`lib/analysis.js:22-38, 50-116, 118-240`。
- 证据：`lib/evidence.js`；`lib/rawref.js`；`docs/证据绑定.md`；`docs/证据链完整性.md`。
- 并行文档：`01-answer-utility.md`、`02-assertion-level.md`、`04-uncertainty-ask.md`、`05-delete-forget.md`。

**本文数字复现（只读）**：对 `~/.dsh/consciousness-seas/main/data.json` 做 Node 只读统计——批分类按 id≤126 / 12-07 21:38–12-08 03:54（本地）/ 其余；活跃按 `!dead&&!archived`；前缀按 `^【20\d{2}-\d{1,2}-\d{1,2}】`；`temporal` 边按 `born` 差；raw 按 `evidenceRef` 读行取 `at` 并统计 `who`。脚本仅在临时目录，不写库。

**边界**：这是研究稿，不是实现；所有数字是 12-26 15:19–15:26 快照；真库和 raw 仍在动（05 记录 raw 12-26 仍在长）；M1–M3 的「预期」需实现后用 5.4 的评测验证，不能拿本稿的估算当结果。
