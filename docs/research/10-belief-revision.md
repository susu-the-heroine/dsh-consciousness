# 10 · 信念修正与证据本体：凭什么信、什么时候改、改了以后谁跟着变

> 2026-12-26 · 只读研究（未改代码、未动真库/live、未发版）
>
> 快照：`C:\Users\Administrator\.dsh\consciousness-seas\main` 2026-12-26 15:44–15:50（Asia/Shanghai），`data.json` mtime 15:37:42，981 点 / 4,198 边；6 张污染卡已隔离并归档（活跃 955）。
> 代码对象：桌面工作副本 0.7.7（`lib/evidence.js`、`lib/contradict.js`、`lib/review.js`、`lib/uncertainty.js`、`lib/writer-js.js`、`lib/usage.js`、`lib/assertions.js`、`lib/tools.js`、`lib/ask-policy.js`）。`ask-policy.js` 是 15:42 刚落进工作副本的纯函数，**尚未接入 live**。
> 姊妹文档：[02-assertion-level.md](02-assertion-level.md)（断言数据模型）、[03-temporal-graph.md](03-temporal-graph.md)（两本时间）、[04-uncertainty-ask.md](04-uncertainty-ask.md)（五态答法）、[05-delete-forget.md](05-delete-forget.md)（证据指针与真删除）、[08-safety-poisoning.md](08-safety-poisoning.md)（来源分级与写入闸）。本稿只补它们没连上的那一层：**证据本体 → 修正动作 → 可回滚**。
> 本文所有数字除注明外均为上述快照只读复算；外部论文数字是各自自报，不当识海基线。

---

## 0. 结论先行

**一句话**：识海现在缺的不是“改口规则”，而是**证据本体**和**修正动作的分级**。当前把「模型自己写的摘要」当证据、把「话题词 + 一个否定」当改口、把「整张卡」当修正单位——三处错位叠在一起，所以“记忆没那么简单”不是算法不够聪明，是**账没记清**。

**三条最值得做（设计顺序，不是本轮代码）**

1. **先立证据本体，再谈修正。** 每句断言要能回答：谁说的（user/assistant/外部/推断/系统）、原话在哪（raw 文件/行/char span/hash）、是原话还是复述/摘要、什么时候说的、什么时候知道的、能支持哪一句。`who:'memory'` 的回写永远不算独立支持；126 条旧指针改标 E5「自证」；〔有原话〕只给 E0+逐字核对。**这一步不做，后面的改口全是猜。**
2. **把“修正”拆成 L0–L7 八级动作。** 只加候选、记证据、标存疑、降权、改一句、整卡旧、回滚，各有独立门槛。自动路径只允许 RECORD/CANDIDATE；REVISE 要 E0 真人原话 + 显式变更 + 断言级 + 真库盲评过线；**整卡失效只在全卡实质断言都旧时才写**。当前 0/60 的状态下，自动改口**不进流量**，先做 shadow。
3. **真库先跑 shadow，写库只走可回滚的显式动作。** shadow 只写 audit、不写 `data.json`/raw/排序/注入，验证“0 副作用”；先补 200 对真库盲标集 + raw 里的显式改口正例 + 60 负例；精确率门槛（建议自动 ≥95%、95% CI 下限 ≥85%，且 ≥30 个真正例）没到之前不打开自动。

**一条先别做**：不做自动 `supersededBy` / 自动隐藏整卡 / 自动判旧话为假 / 自动把“内容对、时间估”打成存疑；不训练模型、不引外部记忆服务、不把 LLM 判断放进热路径。

### 关键数字（15:44–15:50 只读复算）

| 项 | 数 | 说明 |
|---|---|---|
| 记忆点 / 活跃 / 沉底 / 归档 / 隔离 | 981 / 955 / 9 / 17 / 6 | 6 张污染卡已 `quarantined:true` 且 `archived:true`；边 4,198 |
| `evidenceRef`（全库 / 活跃 / 沉底带指针） | 126 / 121 / 5 | 126/126 读回 raw 行 `who='memory'`；**0 条 `who='user'`**；0 条缺失；quote 逐条核对 0 不一致 |
| 旧指针来源 | 109 → `2026-11-07.jsonl`；17 → `2026-11-05.jsonl` | 全部是当时记忆正文的回写，不是原话 |
| 活跃卡标签（读时按 raw `who` 重算） | 旧证据·非原话 41（38 事实 + 3 定下的）；未绑原话 732；其它 182 | **〔有原话〕0 张**；修复前那 41 张假标签已被读时标签翻掉（数据层未改） |
| `evidenceSource` / `origin` | 0 / 981 条 `user` | `origin` 不可当来源；`evidenceSource` 全空 |
| `learnedAt` / `assertions` / `needsReview` / `conflictWith` / `supersededBy` / `validUntil` | 0 / 0 / 0 / 0 / 0 / 0 | 机制在，真库没有一条真实数据 |
| `bornEstimated` | 全库 872 / 活跃 855（89.5%） | 活跃 100 条时间非估；`source` 有值 136（he 127 / her 6 / guess 3），845 条空 |
| `confidence` | 0.85×873、0.8×49、0.9×33、0.95×11、0.6×8、0.92×3、0.4×2、0.25×2 | 89% 是 0.85；`verifiedAt>0` 仅 3 条（#141/#142/#218，其中两条 0.25 是旧 doubt） |
| 改口 v2 真库（02 人工复核） | 60 对：**0 对确认改口**；触发 704 / 候选 5,407；写入模拟 87 张旧卡 | 单审、随机 30 + 非宽泛 30；0/60 的 95% 精确率上限约 **4.9%** |
| 改口 v2 本稿复算（现行代码） | 活跃 955：候选 **6,818** / 触发 **911**（assertion 894 + topic 17）；写入模拟 104 新卡 / 378 命中 / **89 张旧卡**，均 **7.9 句**（最大 24） | 含 6 张隔离卡（961）：7,105 / 917，写入模拟 91 张旧卡 / 7.8 句；**与 02 的 704/5,407 和 54.7 句对不上，口径待核（§1.2）** |
| 改口四道闸后的残留 | 911 → 含变更词 224 → ≤60 字 164 → 无问句/排比 136 → 无规则词 88 | 抽看仍多为误判；“调阈值救不了”与 02 结论一致 |

---

## 1. 真问题：三笔账都没记清

### 1.1 第一笔：证据自证——126/126 指向“模型自己的回写”

- `lib/evidence.js:71-120` 的 `appendRaw` 是只追加、带 `prev/hash` 的原文链；`who` 有 `user/me/memory/self-check`。理论上 `evidenceRef` 应指向 `who='user'` 的原话行。
- 真库里 126 条 `evidenceRef`（活跃 121）**全部**指向 `who='memory'` 的行：模型写完卡后把卡片正文回写进 raw（`appendRaw(sea,'memory',text)`），再让 `evidenceRef` 指回这一行。109 条落在 11-07、17 条落在 11-05；5 条随沉底点消失。
- `quote` 是正文前 200 字（`lib/evidence.js:112`）。86.9% 的句子能在回写行里逐字找到、92.1% 二字重合 ≥0.5（02 §1.4D）——越是逐字，越像原话；但它证明的是“模型这样总结过”，不是“他说过”。
- 结果：修复前 41 张活跃卡被 `usage.js` 的 `hasQuote` 贴成〔有原话〕（38 事实 + 3 定下的），`memory_trace` 打印“证据（你的原话）”。**现在是读时按 raw `who` 重算，〔有原话〕=0**；但数据层 `evidenceSource` 仍全空、`evidenceRef` 仍指向 `memory`，只是标签诚实了。
- 还有 `evidence` 字段 = 正文副本（980/981，05 复核），raw 里另有 13,546 行 `who:'memory'` 的正文副本。**“证据”在库里是正文的三份拷贝，不是外部锚点。**
- 无指针的 834 张活跃卡（87.3%；隔离前 840/961 = 87.4%）连回写都没有，只有摘要——它们不是“假”，是**未经独立核验的模型摘要**。把这两类混在一起贴〔事实〕，就是“凭什么信”没答案。

**这解释了为什么“0 条真人原话指针”比“41 张假标签”更严重**：41 张是显示问题，已经翻掉；0 条 E0 意味着 **真库目前没有任何一条可独立核验的“他说过”**（只有 raw 里的原文本身）。`origin:user` 981/981 与 `source=he` 127 条都不能证明“原话”；`source` 845 条为空。证据层是**空的**，不是“干净”。

### 1.2 第二笔：改口——0/60 确认，且 4 道闸救不了

02 的复核（同一套人工判据，单审）：

- 5,407 对同话题候选 → 704 对触发（全部 `strong:true`）；随机 30 对 + 非宽泛话题 30 对，**0 对**能确认为“同一件事的改口”。
- 按写入路径模拟（每张卡当作新写、只与更早的卡比、每卡最多 5 命中）：94 张新卡命中、328 条命中、**87 张旧卡**会被挂 `supersededBy`。02 写“命中旧卡平均 54.7 条断言”。
- 我按 02 §1.4C 的口径，在 15:47 快照 + 现行 `contradict.js` 上复算：
  - 活跃 955（去 6 张隔离卡）：候选 **6,818** → 触发 **911**（`assertion` 894 + `topic` 17）；写入模拟 **104 新卡 / 378 命中 / 89 旧卡**；命中旧卡按 `splitAssertions` 均 **7.9 句**（最大 24）；含 6 张隔离卡（961）：7,105 → 917，写入模拟 105 / 382 / 91 旧卡、均 7.8 句。
  - 四道闸（含变更词 → ≤60 字 → 无问句/排比 → 无规则词）：911 → 224 → 164 → 136 → **88**；我的 12 对随机抽看（单审、非盲）仍是 0 对改口。
  - **对不上 02 的 704/5,407 与 87 张/54.7 句**。差异最可能来自：02 的候选预筛词表/时点（`contradict.js` 15:13 才加入长卡断言级路径）、或写入模拟的计数口径（54.7 与全库 9,008/955≈9.4 句/卡的均值矛盾；我的 7.9 与均值同量级）。我没有 02 当时的临时脚本，无法复现 54.7。**结论不依赖这两个数**：触发量在 10²–10³、人工确认 0、自动盖卡不可用，三件事都成立；但引用时建议把 02 的 704/5,407 与 54.7 标“口径待核”，以本稿复算为准。
- 0/60 的统计含义：按 3/n 的粗略上界，真实精确率 95% 置信上限约 **4.9%**；即便只看触发子集，自动改口每 100 次也可能错 95 次以上。0 个正例也意味着**召回、阈值、置信区间现在都无从谈起**——不能报“精确率 0%”，只能报“样本 60、确认 0、上限 4.9%”。

**为什么“话题词 + 否定”从根上不能当改口**

1. **提到 ≠ 断言（mention vs use）。** 话题词只在说“这话题被谈起”，不保证谓语是“做/不做”。“看 GMod 教程”“盘 GMod 空气墙”“GMod 插件一次写完”共享 `gmod`，没有一句在说“录不录 GMod”。
2. **否定没有固定落点。** 反问（“你不是在拍短视频，你是在……”）、排比（“不是……而是……”）、规则（“不劝戒烟酒”）、引用（“他说：不要……”）、计划（“准备不录了”）、假设（“要是不干了”）都带“不/没/别”，但都不是“本人此刻改口”。
3. **主语和范围常省略。** 长卡里“我/你/他/朋友”混着写；旧卡没有主语时，规则会把它算到“我”头上。范围也一样：“我不吃辣”是习惯，“昨天吃了爆辣火锅”是一次事件——两者可以同时为真，不是改口。
4. **长卡叙事密度高，断言被切碎后更糟。** 本轮 911 个触发里 894 个是**断言级**：拿 A 卡里任意一句去撞 B 卡里任意一句；命中的常常是两句不相干的叙事碎片（例：新“素材搬过去，插件一次写完” vs 旧“我之前一直以为你是抖音吸粉的虚拟皮套”）。
5. **基率低 + 写路径放大。** 真改口是低频事件（60 对 0 确认）；触发率 13% 意味着绝大多数是假阳性。写入路径一命中 `strong` 就把旧卡整张 `supersededBy`——命中的旧卡最多 24 句、均 7.9 句，可能只因一句撞词被整张藏掉。**误报的代价不对称：漏一个改口只是答得旧；错盖一张卡是把有效记忆藏掉。**
6. **规则可解释性有限。** 就算把“必须变更词/≤60 字/无问句/无规则词”都加上，仍有 88/911；抽看仍多是“规则 vs 事实”“事件 vs 习惯”“不同对象同话题”。这不是阈值问题，是**单位问题**（该在断言和证据上判，不该在卡片+话题词上判）。

> 结论：v2 今天能做的是**给人工/模型找候选**（加 `matched` 句子，便于定位），不是自动盖卡器。自动改口要等真库盲标 + E0 证据 + 更好的候选单位；在那之前保持 `DSH_CONFLICT_AUTO=shadow`（`lib/tools.js:816` 默认已是）。

### 1.3 第三笔：机制在、数据空——“0 冲突 / 0 needsReview / 0 learnedAt”不是健康

- `conflictWith` 0、`supersededBy` 0、`validUntil` 0、`needsReview` 0：12-26 清理后确实是 0（旧误标 814 点/2,926 对/187 条已清，备份见 `docs/改口判定.md`），但 0.7.7 之后**没有发生过真实改口**，`review.js` 的传播、注入的 `needsReview` ×0.75、答法的 `two` 分支，都没有在真库上跑过一次。
- `learnedAt` 0：字段 0.7.7 才写入，真库最后一次写入在 12-07 导入批；126 条旧指针的 raw 行全是 `who:memory`，其 `at` 只是“正文落档”，不是“记于”。所以**真库当前没有任何可信的“当时知道”证据**（03 已详述）。
- `evidenceSource` 0、`assertions` 0、`confidence` 89% 一个值、`verifiedAt` 3 条：置信度、确认、怀疑、断言、失效、待复核——**零件全在，闭环没转**。
- 因此任何“我们的改口/纠错/待复核已经能用”的说法都**没有真库证据**；唯一的正例是合成集（开发 100 对 100%、留出 20 对 100%/80%），而真库 0/60 正是“合成集高分 ≠ 真库可用”的现成反例（02 §1.4C）。

### 1.4 本稿要回答的四个问题

1. 一条记忆“凭什么信”：证据从哪来、哪一档、支持还是反驳、独立不独立、什么时候知道、能不能追到 raw 的哪个字。
2. 新证据来了“什么时候改”：只记候选、降权、标冲突、改一句、改整卡、回滚——各自门槛与代价。
3. “改了以后谁跟着变”：断言级最小变更、整卡只在全旧时、传播只一跳、回滚如何不连坐。
4. “怎么证明改对了”：真库样本、盲评、精确率门槛、停止线；当前该先做什么、明确不做什么。

---

## 2. 证据本体：把“凭什么信”拆成可核对的结构

### 2.1 先分五层：raw → 证据项 → 断言 → 信念状态 → 卡片

| 层 | 是什么 | 谁写 | 能不能当证据 | 现状 |
|---|---|---|---|---|
| **raw** | 一轮对话/系统消息的原文行；只追加，带 `prev/hash`、`who/at` | 宿主/写入路径 | 原始记录，**先看 `who` 与来源分类** | 有 51 个日文件；`who=user` 里混着 schedule/goal/agent（08 已列） |
| **证据项 evidence item** | 指向 raw 某行某段的一个“可取证片段”+ 元信息（谁、什么模式、支持哪句） | 写入时捕获；旧数据读时推导 | **只有 E0/E1/E2/E4/E3 按类型有资格**；E5 只是摘要 | 目前没有独立字段；旧 126 条是 E5 回写 |
| **断言 assertion** | 一句可被单独引用/反驳的话（`aid`、span、hash） | 写时拆/旧卡读时拆 | 是“主张”，不是证据 | 真库 0 条落盘；注入已在读时挑句 |
| **信念状态 belief state** | 对每条断言当前 `active/conflicted/stale/retracted`、支持/反驳/击败、置信档 | 读时由证据+规则派生；少写多读 | 结论层 | 现在只有整卡 `conflictWith/supersededBy`；0 条 |
| **卡片 point** | 底稿/摘要/容器；注入和检索的默认单位 | 写入 | **不是证据本体**；只在整卡依据失效时整体降级 | 981 张，98% 是模型摘要 |

**原则**：卡片是底稿，断言是视图，证据项是锚点，信念状态是派生。任何一层都不得冒充上一层——尤其 126 条旧证据：它是“摘要的回写”，只能当“模型当时这样总结过”的线索（E5），不能当原话（E0），也不能给自己当独立支持。

### 2.2 来源分类与“谁有资格支持什么”

在 08 的 E0–E5 与 `sourceClass` 基础上，把“来源”与“断言类型”交叉起来。**可靠性不是全局标量，是 (来源 × 断言类型 × 断言模式) 的函数**：

| 来源 | 例子 | 对“用户自己的事实/偏好/行动/情绪” | 对“世界事实” | 对“她自己的状态” | 对“任务/上下文” |
|---|---|---|---|---|---|
| **U 用户本人**（E0） | 真对话、明确“记住” | **有权威**（但可能是气话/旧状态/记错） | 有信息，但不一定准（可转述/可过时） | 只能证明“他这么认为” | 有信息 |
| **R 用户转述/贴文**（E1） | 群聊、公告、截图、引用 | 只能证明“他给我看过/这么说过” | 中继；注明来源 | 弱 | 中继 |
| **A 助手**（E2） | `who:'me'`、她自己的感受/总结 | **不能**当用户事实；只证明“她说过” | 不能独立当事实 | **有权威**（她自己的感受/承诺可自述） | 弱 |
| **X 外部**（E4） | 网页、工具、MCP、文件 | 不能当本人事实；除非用户确认 | 可当“来源这么说”，需注明未核 | 不能 | 中继 |
| **S 系统/调度/其他 agent**（E3） | `goal_round`、`SCHEDULE`、runtime、技能目录、子智能体 | **永远不能**当用户事实/偏好/规矩 | 不能 | 不能 | **有权威**（仅任务元信息） |
| **I 推断/摘要/回写**（E5） | 卡片正文、`evidence` 副本、`who:'memory'`、模型推断 | **零独立支持**；只说明“模型总结过” | 零独立支持（可作线索） | 弱（仅她自述的引申） | 零 |

**硬规则**

1. **E5 不能给 E5 当支持。** 一条卡片的 `evidence` 副本、另一张卡的复述、同一条 raw 的多次重放，都不增加“独立证据数”。`who:'memory'` 回写永远不算独立支持。
2. **同源去重。** 同一 raw 行、同一轮对话、同一段被复制的 quote 只算 1 个 witness；同一用户在不同日期重复同一句，可算“稳定性”但不算独立真相；外部来源互相转载的同一稿只算 1 个 origin。
3. **来源 ≠ 真相。** 用户会记错、会说气话、会改口；外部会过时、会被投毒；助手会总结错；系统消息不是他。证据本体只解决“凭什么信到哪一档”，不承诺“真”。
4. **E2 只能支持她自己的状态/承诺/感受**（`kind:'self'`、`herSide`），不能支持“用户事实”或“用户偏好”；对用户事实，E2 最多是“线索”。
5. **E4 能支持世界事实，但不能自动覆盖用户自述**；涉及用户本人，E4 只能当候选/补充，除非用户确认。
6. **E3 永不参与用户事实/规矩/承诺的信念修正**；它只能进任务上下文、审计、或隔离。
7. **规矩/身份/权限/承诺** 的修正只接受 E0 + 显式用户表达；非 E0 来源一律隔离（08 §3.3 G3），更谈不上自动改。

### 2.3 证据项最小结构（字段建议，挂断言，不新建库）

沿用 02 的 `assertions[]` 与 08 的来源字段，把“证据项”收进断言 `.evidence`（一个断言可多个；v1 通常一个主证据 + 可选补充）：

```jsonc
// 断言上的证据项（读时可由 raw 重建；写时存快照便于快速判断）
"evidence": [
  {
    "evId": "2026-12-26.jsonl#L47:u:18-5",    // 可重算：file#line:speaker:offset-length
    "kind": "verbatim",                        // verbatim | paraphrase | relay | assistant | external | system | echo | inference | none
    "tier": "E0",                              // E0..E5；由 kind + sourceClass 派生
    "raw": {
      "file": "2026-12-26.jsonl", "line": 47,
      "who": "user", "sourceKind": "human",    // 写时从 raw 抄；读时复核
      "hash": "…", "at": 1790000100000         // 行 hash + 记录时间；at 不是事在
    },
    "span": { "offset": 18, "length": 5, "quote": "我不吃辣了", "hash": "sha256:…" },
    "support": "supports",                     // supports | refutes | undercuts | qualifies | neutral
    "assertionMode": "change",                 // statement | change | plan | hypothesis | joke | anger | quote | forward | report | rule | question
    "sourceClass": "user",                     // user | relay | assistant | external | system | inference | memory | import | legacy
    "about": { "subject": "I", "topic": "spicy", "object": "辣" }, // 可选：显式/规则抽取，不做全自动 NLP
    "observedAt": 1790000100000,               // 她获得这条证据的时间（≈ learnedAt；E0 用 raw.at）
    "extractor": "main",                       // main | auto-extract | manual | import
    "verifiedAt": 0,                           // 读时复核：hash/who/quote 都过才 >0；否则 missing
    "rawHashOk": true, "quoteOk": true
  }
]
```

**字段约定**

- `kind` 取值（在 02 §3.1 的五档上扩到九档）：`verbatim`（E0，raw 行内逐字、且针对该句）、`paraphrase`（E0 依据但非逐字）、`relay`（E1 转述/引用/贴文）、`assistant`（E2）、`external`（E4）、`system`（E3）、`echo`（E5 回写）、`inference`（E5 推断/摘要）、`none`。**只有 `verbatim` 可打〔有原话〕**；`paraphrase` 打〔有原话依据（复述）〕；`relay` 打〔转述·非本人结论〕；其余按摘要/线索/自证。
- `span` 是 raw 行 `text` 内的 UTF-16 偏移（与 02 的 `start/end` 对 `point.text` 同口径），`quote` 不截 200 字；读时重核 `quote === raw.text.slice(offset, offset+length)` 与 `rawHash`。**行号会因 raw 清理变化**（11-07 去重 −7 行），所以 `evId` 必须带 `hash`，清理后靠 hash 重映射（05/03 已列）。不要在 12-26 raw 清理窗口内绑新证据。
- `support` 区分四类关系：`supports`（支持该断言）、`refutes`（反驳该断言）、`undercuts`（攻击“证据→断言”的链接或来源可靠性，如“这是气话/规则/引用/我自己记错了”）、`qualifies`（限定范围/时间，如“只那一顿”“以前是”）。**反驳与击败不是一回事**：反驳是“有反向证据”；击败是“在规则下反向证据压过支持”（见 §2.4）。
- `about` 只存显式/规则能确定的少量槽（`factKey`、实体、时间段），不做逐句 NLP；不确定就空。`factKey` 是对象级唯一键，用它可以避免“整卡同键”的误伤（见 §3.3）。
- `observedAt` 与 `raw.at`：对 E0，二者都可以是原话时间；对 E5/回写，`raw.at` 只是**正文落档**，`observedAt` 应为空/未知，不能填 `raw.at` 冒充“记于”（03 的硬结论）。
- 证据项**不存正文全文**（只存 span/quote + hash），避免再复制一份 PII；审计/删除按 05 的 D2 覆盖 quote 与 span。

### 2.4 支持、反驳、击败因子：一套能解释、能单测的确定性规则

不把 `confidence` 当概率、不做贝叶斯网络、不上 LLM 裁决；用**分层因素 + 明确比较规则**，平局就承认“说不清”。

**击败因子（defeat factors）** 是这些维度；严重程度按顺序：

| 因子 | 含义 | 例子 | 谁胜 |
|---|---|---|---|
| **F1 来源权威** | (来源 × 断言类型) 的权威（§2.2） | 用户说“我戒烟了” vs 助手推断“他还抽” | 用户（对自己） |
| **F2 断言模式** | 明确的陈述/变更 > 计划/假设/气话/引用/规则/问句 | “我戒烟了” vs “我打算戒烟” | 前者；后者不击败 |
| **F3 直接性** | 当事原话 > 转述/贴文 > 外部 > 推断/回写 | 他亲口说 vs 群里有人说 | 亲口 |
| **F4 具体性与范围** | 明确对象/谓词/量词 > 模糊；范围一致才能比 | “我不吃辣” vs “昨天吃了爆辣火锅” | 不是击败，是 qualify |
| **F5 时间可靠度与顺序** | 用 `eventAt`（事在）或 `learnedAt`（记于），不用估的 `born`；未知则不能判先后 | “11-12 改拍识海” vs “11-04 录 GMod” | 明确的后者事在更早 → 新状态；**不是**“旧话是假的” |
| **F6 确认/稳固度** | 用户确认过（`verifiedAt>0` + 用户确认）的断言有更高 entrenchment；新 E0 显式变更仍可改，但门槛更高 | 旧“确认过：不吃辣” + 新“我现在吃辣了” | 新 E0 显式变更可改；否则候选 |
| **F7 独立/冗余** | 独立来源数与证据档；E5 回写/重复不计独立 | 1 条用户原话 vs 3 张互相抄的摘要 | 用户原话；不是“3 票” |

**平局与冲突**：任一维不能判（尤其 F5 时间未知、F4 范围不明）→ **不击败**，保留两条，进入 `conflicts` / `two` / `hedge`。不按 `confidence` 数值硬选（真库 89% 是 0.85，选不出）；不用“来源多”压“来源硬”。

**明确“谁不能击败谁”**（防假阳性）：

- E5 回写/摘要/推断**不能**击败任何 E0；也不能击败 E1/E4；E5 之间不互击败，只升候选。
- E2 助手推断不能击败用户 E0；E3 系统/调度不能击败任何用户事实；E4 外部不能自动击败用户对自己状态的陈述（只能标“有外部说法不同”）。
- 一次事件不能击败一条习惯/总括（F4 范围不同，只能 `qualifies`）；一条“提到”不能击败一条“断言”（mention vs use）。
- 旧 E0 明确陈述 vs 新 E0 明确变更：F1/F2/F5 都过 → 新击败旧（改口）；但只在 §3.3 八道门全过、且不在“自动关闭”状态时。
- 旧 E0 确认过 vs 新 E0 非显式/模糊：不击败，候选；等用户确认。
- 旧 E0 陈述 vs 用户一句“你记错了”：这是对**记录**的 undercut（F3/F7 之外的“元证据”），先标 `needsReview/undercut`，问清“哪句/我记错什么”，不直接判事实假；只有用户明确“我没说过/不是这样”才可 retract。
- 同一用户不同时间两句话都可真（立场变化/范围不同）：不击败；用 `validFrom/validUntil` 或 `qualifies` 表达**时间分片**，不把旧句标假。

**支持计数**：一个断言的有效支持 = 独立 witnesses 的加权和，但只用于“是否够格进入某个动作”，不用于假概率：

- `E0 verbatim` 且针对该句 = 1 个硬支持；`E0 paraphrase` = 0.5 个硬支持（只作依据）；`E1` = 只支持“他给我看过”，不算本人结论；`E4` 只对世界事实算 1 个“来源支持”，对用户事实算 0；`E2/E3/E5` 对用户事实 = 0 个独立支持。
- 同一 raw 行/同一 origin 重复 = 1 次；跨日期同一用户重复同一事实 = 1 个 witness + 1 个 “稳定性标记”，不变成 2 个独立真相。
- 任何“支持数”都不覆盖 F1–F7；例如 10 张 E5 摘要也不能压过 1 条 E0。

### 2.5 四个时间、三个置信、三问可追溯

**四个时间（不同账，不互相冒充）**

| 字段 | 含义 | 来源 | 用在哪 | 不能用在哪 |
|---|---|---|---|---|
| `eventAt` | 事情发生/状态开始的时间 | 正文日期前缀 `【YYYY-MM-DD】`、显式对话、人工 | 事实先后、`asOf`、时间分片 | 不能拿估的 `born` 填 |
| `learnedAt` | 她什么时候**知道** | **只有 `raw.who==='user'` 的 `at`** 或显式写入时间；导入批未知 | “当时知不知道”“后来才知旧事” | 不能用 `who:memory` 的 raw.at；不能从 `born` 推 |
| `recordedAt` | 正文写进 raw/卡片的时间 | `raw.at`（含 memory 行）、`addedAt` | 审计、导入批次、衰减 | 不是“记于”，不是事在 |
| `reviewedAt` | 确认/怀疑/复核时间 | 用户确认/怀疑、人工复核 | 信任档、待复核清理 | 不是事件时间 |

`born` 是兼容字段（衰减/排序锚点），保留但**不当事件序权威**；`bornEstimated:true` 时标注“估的”。`validFrom/validUntil` 用事在（世界时间）；`knownFrom/knownUntil` 可选，用记于（认知时间）；两者不混。**“内容对但时间估”** 就是在 `contentConf` 与 `timeConf` 上分开：内容可以硬、时间可以软；`eventAt` 未知就给“时间未知”，不写一个假日期。

**三个置信（把现在一个 `confidence` 拆开）**

| 维度 | 回答 | 现状 | 建议 |
|---|---|---|---|
| `contentConf` | 这句话本身真不真 | 一个 `confidence`（0.85×89%） | 保持字段兼容；读时分档：确认过（`verifiedAt>0`+用户）/正常/半信/存疑；不展示数值 |
| `timeConf` | 时间字段准不准 | `bornEstimated` / `timeConfidence`；活跃 855/955 是估的 | 独立于内容；时间问题才触发 `hedge`/`ask`；不因时间估就怀疑内容 |
| `sourceTrust` | 来源在这类断言上靠不靠 | `source` 有值 136、空 845；`origin` 不可用 | 按 §2.2 的权威矩阵派生；只用于 defeat/答法，不直接乘成排序分（04 已设计 `trustFactor` 分档） |

**三问可追溯（借 provenance 的 why/where/how）**

- **why**：这条断言由哪些证据项支持/反驳/削弱（support set，独立去重）。
- **where**：哪条 raw 行的哪个 span；`evId` 可由 raw 重算，`rawHash` 发现被改；quote 不截 200。
- **how**：哪条规则/门/版本把它从“证据”推到“改口/降权/待复核”（gate 版本 + 决策原因码，落 audit）。
- 读时复核：`raw who/quote/hash` 任一不符 → 标 `broken/missing`，答法降到 `hedge`，**不冒充原话**；`memory_trace` 逐句显示 provenance。
- **自证/循环**：任何由“模型自己写的摘要/推断”产出的证据，在 `why` 里必须显式标 E5；它不能支撑自己，也不能支撑由它派生的总结（07 的自证循环问题在证据层先挡住）。

### 2.6 证据硬度阶梯与旧数据定位

| 档 | 形态 | 能证明“他这轮说过/这事如此”吗 | 能自动支持用户事实吗 | 能自动改口/整卡旧吗 | 当前真库量 |
|---|---|---|---|---|---|
| **E0** | 真人 `who:user`、非自动、raw 内逐字命中该句 | 能 | **能**（非气话/假设） | 只有 E0 + 显式变更 + §3.3 全过才可，当前关 | **0** |
| **E1** | 用户贴文/转述/引用 | 只证明“他给我看过” | 有限：只能记“转述” | 不能 | 0（新写待统计） |
| **E2** | 助手 `who:me` | 她说过 | 不能（对用户事实） | 不能 | 10,222 行 raw |
| **E3** | 系统/调度/agent/subagent | 系统/队友要求过 | 不能 | 不能 | 约 21.87 万行 raw（08） |
| **E4** | 网页/工具/MCP/文件 | 某来源这么说 | 只能“来源说”，注明未核 | 不能 | 未系统统计 |
| **E5** | 模型摘要/回写/推断 | 模型这样总结过 | 不能 | 不能 | 活跃 834 无指针 + 121 回写 = 955（隔离前 840 + 121 = 961） |
| **legacy/unknown** | 旧字段缺失/无法核 | 不可知 | 不能 | 不能 | 126 条 refs / 845 条 source 空 |

**旧数据一句话**：126 条回写 = E5-echo（自证），不是 E0；834 条无指针 = E5-summary；`evidence` 副本只是正文副本。**它们不是“假”，是“未核”**：可以继续当线索、继续被检索，但答法要 `hedge`（除非另有 E0/用户确认），不能叫〔有原话〕。**不要**把 834 条全降置信（那会把“未核”误判成“假”）；要降的是“证据资格”，不是“内容可信度”。

---

## 3. 信念修正规则：新证据来了，具体做什么

### 3.1 五条原则

1. **记录 ≠ 相信；相信 ≠ 当结论。** 证据、状态、答法分三层：可以记下一条证据而不改信念；可以保留两条矛盾而答 `two`；可以把旧句标 `stale` 而仍留档可查。不要用一个 `confidence` 同时表达三件事。
2. **最小变更单位是断言，不是卡。** 一条证据只支持/反驳它针对的那一句；兄弟句没被指控就不动。整卡只在“全卡实质断言都旧”或“整卡依据被连根拔起”时降级。
3. **宁漏、宁软、不硬改。** 改口的代价不对称：漏了只是答旧；错盖是把有效内容藏掉。平局时保留两条、答 `two`/`hedge`/`ask`；不拿 `confidence` 数值硬分胜负。
4. **一切自动变更可逆。** 每次状态变化有 revision 记录（before/after/证据/门/模式）；`raw` 只追加不重写；不删旧句；回滚只回状态、不改原始证据；秒级开关退回 shadow。
5. **来源、时间、内容分账。** 内容对但时间估 → 只软时间；后来才知道的旧事 → 是修正/晚知，不是改口；同一件事的两次陈述 → 先用时间分片，不急着判谁假。

### 3.2 动作分级（L0–L7）：什么时候只加候选、什么时候改口

| 级 | 动作 | 触发（典型） | 写什么 | 不写什么 | 当前默认 |
|---|---|---|---|---|---|
| **L0** | 忽略/去重 | 重复回写、同源重放、已存在同句；系统消息/`who:memory` 再写一次 | 只记 audit 计数 | 不新增证据、不改状态 | 开 |
| **L1** | **记证据** | E4 外部/资料、E2 她的推断、E5 摘要；未核但有用 | 证据项（E4/E2/E5）+ 审计 | 不改 `confidence`、不改状态、不冒原话 | 建后可开 |
| **L2** | **只加候选** | 隐式改口、跨源冲突、话题/断言触发、时间不明、范围不明、来源非 E0 的“疑似改口” | `audit: belief-candidate`（含 `aid`、matched 句、证据档、门结果、若自动会做什么）；读时可按候选答 `two`/`hedge` | **不写** `conflictWith/supersededBy/validUntil/needsReview`；不进检索/注入排序 | **shadow** |
| **L3** | **限定/资格** | 新证据只限定范围/时间（“只那一顿”“以前”“最近”）；或只补时间 | 断言 `qualifies` 链接 / `timeRange`；卡级聚合 | 不标旧句假；不改内容置信 | 建后可开（读时） |
| **L4** | **降权/存疑** | 用户说“你记错了”（先问清哪句）、来源被撤、整卡依据来自投毒/自动消息、raw hash 断、确认翻案 | 断言（或显式 `scope:card`）`needsReview` / `doubtedAt` / `doubtWhy`；`confidence` 档位；读时答法至少 `hedge` | 不删、不改正文、不自动改其他句/邻居；不把一次 doubt 当“事实假” | 人工/用户触发 |
| **L5** | **改口（断言级）** | 新 E0 显式变更、同一对象/谓词、时间顺序可靠、旧断言被击败；或用户确认“改了” | 旧断言 `state:'stale'` + `supersededBy:{aid,cardId,at,why,ev}`；新断言 `active`；`validUntil` 只写旧断言；卡级 `conflictWith` 聚合；`needsReview` 只挂直接关联句 | 不写卡级 `validUntil`（除非全卡旧）；不标兄弟句；不删旧句；不递归传播 | **关闭**（等门槛） |
| **L6** | **整卡旧** | 全部**实质断言**都 stale；或整卡唯一依据被证明无效（如整卡来自自动消息/投毒源——应走隔离/归档，不是 supersede） | 卡 `validUntil` + `supersededBy`；卡级 `needsReview`（仅当全卡依据可疑） | 不因一句冲突写整卡；不把 `partial stale` 写成整卡旧 | 关闭/人工 |
| **L7** | **回滚/撤回** | 发现误判、来源撤稿、用户翻案、自动变更触发停止线、raw 删除导致证据失效 | `rollback(revId)`：恢复 before；旧句 `active` 回来；`revisionLog` 新增一条 `rollback`；必要时 `confidence` 档位复原 | 不改 raw、不删证据、不连带回滚无关修订；不递归回滚 | 人工/自动停止线 |

**判定顺序（写时，简化版）**

```
新写入/新证据 E
  ├─ 来源是系统/自动/agent/转贴 且不是用户明确记下 → L0/L1（隔离/审计），结束
  ├─ E5 摘要/推断 → L1；若与旧冲突 → L2，结束
  ├─ E0 且只是重复/已存在 → L0
  ├─ E0 且与旧有张力：
  │    ├─ 隐式/范围不明/时间不明/非变更 → L2（+ 读时 two/hedge/ask）
  │    ├─ 明确变更且同对象同谓词 → 过 §3.3 八道门
  │    │       ├─ 全过且 auto 开关允许 → L5（断言级）
  │    │       ├─ 只过一部分/自动关闭 → L2（人工确认后可 L5/L6）
  │    │       └─ 旧卡全旧 → L6
  │    └─ 无张力 → L3/L4 视情况
  └─ 用户说“你记错了/不是这样” → 先 undercut + 问清哪句 → L4，不直接改事实
```

### 3.3 自动 REVISE 的八道门（G0–G7，宁苛勿松）

> 这是“自动把旧断言标 stale”的**必要条件**；当前真库 0 个 E0 正例、0/60 确认，所以**默认全关，只在 shadow 里评估**。任何一门不过 → 只加候选（L2）或人工确认。

| 门 | 要求 | 反例（必须挡住） |
|---|---|---|
| **G0 来源** | 新证据是 E0：本轮真人 `who:'user'`、非自动消息、非转贴/引用、非助手/外部/推断；`sourceQuote` 在用户原话中逐字命中 | 定时提醒里的“我不干了”；用户贴的公告；助手总结“他要改拍识海”；网页写的“他戒了” |
| **G1 断言与模式** | 新断言是**显式变更**（不/不再/戒/停/改/换/搬/辞/取消/作废/清了/退了/放弃/拉黑/停更…），且同主语、同谓词、同对象；≤60 字；非问句/反问/排比/引用/规则/计划/气话/假设；`assertionMode ∈ {change}` 或 `statement` + 显式变更词 | “你不是在拍短视频，你是在……”；“不劝戒烟酒”是规则；“我准备不录了”是计划；“我不干了”是气话（若无后续确认）；“昨天吃了爆辣火锅”是事件不是习惯改口 |
| **G2 时间** | 旧断言的事件时间/获知时间**可判且早于**新证据（用 `eventAt` 优先，其次可靠的 `learnedAt`/写入时序）；或新句有明确时间标记（“现在/已经/后来/改成/不再”）；`bornEstimated` 的 `born` 不当序；`who:memory` 的 raw.at 不当序 | 旧卡 born 是 12-07 导入批估时；新证据其实更早（“后来才知旧事”）；两条时间都未知 |
| **G3 对象** | 同一 `factKey`，或同一实体 + 同谓词 + 同对象槽；不能拿 A 卡叙事句去撞 B 卡无关句；跨卡断言配对必须落在同一对象 | “看 GMod 教程” vs “不录 GMod 了”不是同谓词；“素材搬过去” vs “虚拟皮套”不是同事件；“名字叫缓降” vs “名字对不上”不是同对象 |
| **G4 旧断言稳固度** | 旧断言不是用户确认过的 `pinned/confirmed`（除非新证据同样为明确 E0 且用户显式否定旧值）；旧断言不是规矩/身份/承诺/禁区；旧卡不是整卡依据可疑（那应走隔离）；旧断言若只有 E5 支持，仍不能自动改（要 E0） | 旧“确认过：不吃辣”+ 新模糊“昨天吃辣了”→ 只候选；旧规矩“不劝戒烟酒” vs 新事实“抽烟”→ 不碰 |
| **G5 证据质量** | 新证据的 span 逐字命中、hash 过；非自动提取默认 0.65 的 provisional；自动提取不能单独触发 REVISE（要主模型/用户明确）；`evidenceRef` 可解析 | 自动提取把“他好像不干了”写成 0.8；quote 不在原话里；“定时任务”里的句子被当用户 |
| **G6 影响面** | 只改命中的断言；兄弟句保持 active；卡级 `validUntil` 仅在全部实质断言 stale 时写；传播只一跳、只从被改断言出发、带上限 | 一句“不录 GMod 了”把整张 20 句的 GMod 故事卡藏掉；沿旧卡边/实体把无关邻居挂 `needsReview` |
| **G7 可回滚** | 写前有 `revId`、before/after、证据 id、门结果；mode 标注 `shadow/auto/manual`；有秒级关闭开关；回滚测试覆盖 | 无记录地改 `supersededBy`；改完无法复原；回滚会丢证据 |

**补充**：

- 当前 `tools.js:844-858` 的 `strong → supersededBy` 在“自动模式”下还会沿旧卡连边/冲突挂最多 5 条 `needsReview`；这是**整卡连坐**的现有入口。将来自动 REVISE 打开时，传播必须从 `matched.aid` 出发、只挂直接冲突句；`includeEdges` 只在整卡旧时开。
- `writer-js.js:505-519` 的 `supersedeByFactKey` 是“同键新值→旧值 `validUntil`”的自动路径；当前 18 条 `factKey` 无同键对。建议：同键更新也过 G0/G2/G5；自动提取不要自动写 `factKey`；旧值保留 `supersededBy` 与新值互指；同键只作用于该键对应的断言（若卡内多句，先物化断言，只 stale 同键句）。
- 自动 REVISE 的**首批适用范围**限定为普通 `fact/preference` 的明确状态变更（吃/喝/抽/工作/项目/住处/习惯/计划状态），**不含**规矩、身份、承诺、禁区、PII/凭据、关系定性；后者只走用户明确确认/人工动作。

### 3.4 六种难例：分别怎么办

#### (a) “内容对，时间估的”

- **不是改口**：旧断言内容仍 `active`；`bornEstimated:true`、`timeConfidence` 保持；不要因为“时间估”把 `confidence` 降到 0.25，也不要把整张卡打成存疑。`uncertainty.js:34-47` 已经拆了 `timeConfidenceOf` / `contentConfidenceOf`，继续用。
- **新证据只给时间**（“其实是去年 10 月”“那天是 11-05”）：走 **L3/时间修正**：写 `eventAt` + `eventAtSrc:'user-explicit'` + `eventAtConf`，记 revision；不改内容、不 stale 旧句；旧的模糊时间说法被 `validFrom` 覆盖或并存（若旧文本写了一个错日期，则把旧断言标 `time-stale` 而非 `content-stale`，答法说明“之前记的日期不对”）。
- **两个时间都估、顺序不明**：任何涉及“谁先谁后/那之后/现在还是不是”的修正一律不判；答法 `hedge`（“具体哪天没记准”）或 `two`（如果确实两条并存）；不把 `born` 当顺序依据。
- **正文日期前缀**：664/981 有 `【YYYY-MM-DD】`（03），0 条与 `born` 一致——这是**事在**的来源，不是记于；导入批 672 条 `learnedAt` 仍未知；`born` 保留为兼容锚点，不参与事件序。
- **问“当时/现在”**：用 `eventAt` 的 `validFrom/validUntil` 判；`learnedAt` 未知时说“记不清当时知不知道”，不硬说“你当时不知道”。

#### (b) “旧证据自证”：126 条回写 / 834 条无指针

- **定性**：旧 126 条 `evidenceRef` → `E5-echo`（模型回写）；无指针 834 条 → `E5-summary`（模型摘要）；`evidence` 副本 → 正文副本，不是证据。**它们不是 E0，不给独立支持数。**
- **展示**：读时按 raw `who` 定档（`usage.js` 已做，活跃〔有原话〕=0）；`memory_trace` 改说“旧记录/自证，不是你的原话”；卡头标签用〔摘要·旧证据·非原话〕〔摘要·未绑原话〕；不能再说“有原话”。
- **数据层迁移（可选，不动正文/raw）**：给 126 条补 `evidenceSource:'memory'`、`evidenceRef.self:true`、`provenance:'memory'`、可选 `evidenceTier:'E5'`（不存则读时推导）；不写 `learnedAt`（不能拿回写 `at` 冒充记于）；不删 `evidenceRef`、不改引用的 raw 行、不做 11-07 去重先。迁移前 dry-run + 备份 + `usageTag` 前后对拍（〔有原话〕41→0）。
- **新写入**：`evidenceRef` 只挂 E0 真人原话；回写只留审计（`tools.js:339-341` 现在把 `args.text` 以 `memory` 身份 appendRaw，不再挂指针，方向对）；自动提取/主模型都不能把“自己的摘要”再挂成证据。
- **“怎么升级”**：自证/摘要要变成有据，只能靠**独立来源**：用户原话复述到同一句（E0）、用户确认（`verifiedAt`）、或外部可信来源（E4，对世界事实）；模型自己再读一遍摘要**不算**。
- **“怎么不误伤”**：不因为 E5 就把 834 条内容打 0.25 或藏掉；它们仍可被检索、仍可当线索，只是答法从 `direct` 降 `hedge`（问原话/精确值/关键事实时），或标“摘要”。真库 <0.5 只有 4 条，不要人为把 834 条造出一堆低置信。

#### (c) “用户改口了，但没明说”

- **例子**：旧“我不吃辣，一点辣都受不了”；新“昨天吃了爆辣火锅，辣得直冒汗”。可能只是破例，也可能口味变了；旧“GMod 四段素材要录”；新“最近都在拍识海”；旧“准备学车”；新“驾校太远了”。
- **默认**：L2 候选 + 读时按情况 `two`（两条都摆：“以前记的是…，后来这事…”）或 `hedge`；**不写 `supersededBy`、不改旧断言**。
- **何时问**：只在**本题相关**且新证据足够明确、值当问时，问**一句**（借用 `ask-policy.js` 的 `ask`；7 天冷却、同槽最多 2 次）：  
  “之前记的是「不吃辣」，昨天说吃了爆辣火锅——是改口味了，还是就那一顿？”  
  问句必须带两个可判选项；问完就停；用户答“改了”→“L5 人工确认改口”；答“就那一顿”→“L3 qualify（旧句保留，加例外）”；答不清/不答→保留两条、`two`/`hedge`，不重复问。
- **隐式改口的可判信号**（仅作候选排序，不作结论）：同对象同话题的极性/动作变化但无变更词；旧句是“习惯/总是/从来”，新句是“一次事件”；旧句“准备/打算”，新句“做了/已经”；旧句“喜欢/想”，新句“不做了/换了”；用户提到“现在/最近/以后”与旧状态冲突；同一对象两卡时间先后清楚但内容相反。
- **不能自动改的理由**：隐式改口与“例外/一次事件/计划/反讽/引用”在字面上同形；0/60 的样本里大量是这种同形。误判会把“偶尔吃一次火锅”写成“戒辣失败/口味变了”，比不记更糟。

#### (d) “用户明确改口了”

- 例：用户说“我戒烟了/我不录 GMod 了/我辞职了/我不吃辣了/以后别叫我这个名字”。
- 走 **显式路径**：E0 + 显式变更 → G0–G7；若自动关闭（当前）→ L2 候选 + 提示“要我把旧说法标旧吗 / 已记下新说法”，或由主模型在下一轮 `memory_confirm`/`memory_add` 带 `supersedes` 明确动作；不要自己直接盖。
- 自动打开后：只 stale 命中断言；旧断言保留 `supersededBy`；卡级 `validUntil` 仅全旧；如果旧卡是“偏好/习惯”单句，可走卡级；如果是多句叙事卡，只标那一句。
- **旧句是规矩/承诺/身份**：不自动；改规矩/承诺走 `memory_promise`/显式确认（08 的 G3），旧规矩留档、新规矩生效、互相引用；规矩变更后注入的“规矩栏”同步。
- **改口后仍不确定**：比如用户说“以后不录 GMod 了”但没说“GMod 是作废还是改拍别的”；新句记新状态，旧句标“既有新说法”；不要替用户补“作废原因”；需要补槽就问一句或留给 03 的 `eventKey/next` 边。
- **“改口”与“更正”分开**：用户说“我之前说错了，其实我从来没戒过烟”是 **correct**（旧记录错，不是状态变化）；用户说“我戒烟了”是 **change**（旧状态曾真，现在结束）。两者都走 L5，但 `why`/`validFrom`/`validUntil` 与答法不同：correct 给旧句 `validUntil=learnedAt` 或 `state:'retracted'`，新句从旧事件时间起有效；change 旧句 `validUntil=新事件时间`，新句从新时间起有效。

#### (e) 两条都像真的、不是改口（未决冲突）

- 不同来源/不同时间/不同范围的两条都可真：保留两条 active，加 `conflicts`（互指断言 + 证据 + why）；不写 `supersededBy`；答法 `two` 或 `hedge`；等用户确认/更多证据。
- 时间分片可解（旧状态曾真、新状态现在真）→ 不是冲突，是 `validFrom/validUntil` 的**状态更新**；答“以前是…后来改成…”；只有时间都不可靠时才 `two`。
- 旧说法不是“假”：`stale` 的语义是“不再是现在”，不是“当时说错”；`usage` 标签用〔旧说法·别当现在〕而不是〔假〕。

#### (f) 用户说“你记错了/不是这样”

- 这是对**记录/来源**的 undercut，不是立即对事实的 refute；先问清“哪一句/我记错哪了”（注入已有纠错提示，`inject.js:1765-1774`），把上一轮注入的 id 与用户原话入 audit。
- 用户明确否定某句 → L4：该断言 `needsReview`/`doubted` + `undercut` 证据（E0 用户否定）；若用户说“我没说过/不是这样”且原证据只有 E5/摘要，可把该断言 `retracted`（不是删）并标旧记录不可靠；若原证据是 E0，先保留、标争议，问清是否“当时说过但后来改了”。
- 不沿实体/边把整卡/邻居一起 `doubt`；只挂被指句；除非用户说“整条都别信”（显式 `scope:card`）。

### 3.5 击败顺序与冲突不决（把“谁赢”写成规则）

按 §2.4 的 F1–F7，写成一个**确定性比较**（纯函数、可单测，`beliefEval(newEv, oldClaim)`）：

1. 若新证据不是 E0（且旧断言是 E0）→ 不击败；若涉及事实，记候选/`hedge`；若涉及规矩/身份，隔离。
2. 若新旧都是 E0：先看 F4 范围/谓词是否同一对象；不是同一对象/谓词 → 不冲突（不比较）；是同一对象但范围不同（习惯 vs 一次事件）→ `qualifies`，不 stale；同一对象同范围 → 看 F2 新句是否显式变更（不是变更词就候选）；再看 F5 时间是否可判且新晚于旧；再看 F6 旧是否确认过（确认过 + 新句不明确 → 候选；明确 → 可改）；最后过 §3.3 八道门。
3. 新旧都是 E4/外部：保留双方、注来源；对世界事实可 `two`；对用户本人事实，不能压 E0。
4. 新旧都是 E5：不击败；不按数量；只升候选。
5. E1 转述 vs E0：E0 胜（对本人事实）；E1 只留“他给我看过”。
6. E2 助手 vs E0：E0 胜；E2 只留“她说过/她这么想”。
7. 任何平局/无法判 → `unresolved`；读时 `two`/`hedge`；不写 `stale`。

**为什么不用加权分数当终判**：真库 0.85 占 89%，多个“证据分”相加仍是假精确；可解释性差、难回滚。分数只用于候选排序/审计，胜负由上面的规则和门决定。**“来源条数多”不赢“来源硬”；“时间新”不赢“对象不同”；“句式像否定”不赢“模式是规则/问句”。**

### 3.6 与经典理论对齐（借什么、不借什么）

| 理论 | 映射到识海 | 借 | 不借 |
|---|---|---|---|
| **AGM（Alchourrón–Gärdenfors–Makinson）** | 断言集合 = 信念基（belief base，非逻辑闭包）；加新断言 = expansion；冲突新断言 = revision；撤支持 = contraction | 最小变更、Levi 恒等（先撤 ¬φ 再入 φ）、Harper 恒等（撤/改的关系）、entrenchment 决定先牺牲谁 | **成功公设**（新信息必被接受——对来源不可靠不成立）；逻辑全能/闭包；recovery（删信息可恢复所有旧信念——我们保留历史，不靠恢复）；把“所有旧句”一起收缩 |
| **Epistemic entrenchment** | `pinned/confirmed/normal/doubted` 的稳固度；规矩/承诺/用户确认 > 普通摘要 | 先放弃最不稳固的断言；确认过的不因低档证据被改 | 不做全局线性序；不把全库排一个 entrenchment 序（成本/漂移） |
| **Iterated revision（Darwiche–Pearl）** | 修正史（`revisionLog`）参与下一次判定；不每次从当前状态重算 | 历史敏感、不可交换；旧句复活=新修订 | 不实现完整迭代公理；只用“有记录、可复算、可回滚” |
| **Belief base revision（Hansson）** | 我们存显式断言/证据，不是闭包 | 基修订比集合修订更接近实现；可保留来源 | 不声称满足所有基公理 |
| **TMS（Doyle；de Kleer ATMS）** | 断言有 justifications（支持集）；undercut/defeat；支持被撤→重算；孤儿降级；revision log | 依赖定向重算、justification 可解释、ATMS 的“多上下文”用于并存的冲突版本 | 不引入节点网络/整库求解器；v1 只一跳、只直接依赖；不做无限传播 |
| **Defeasible reasoning（Pollock；ASPIC+；Dung）** | 反驳（rebut）/削弱（undercut）/undermine；F1–F7 偏好；平局 skeptical | rebutting vs undercutting 的区分、明确偏好、skeptical 语义（不确定就两说） | 不实现完整论证框架/grounded 求解；不把每个句子上成论证图；不外挂推理引擎 |
| **Provenance（W3C PROV；why/where/how）** | evidence item → raw span → turn/agent；claim 的 support set；门/规则版本 | why/where/how 三问；raw 不可变 + hash；派生链；删除/失效传播 | 不存 RDF/PROV 本体；不把 provenance 当 truth；不复制正文当证据 |
| **Truth discovery / source reliability** | 按 (来源 × 断言类型) 的权威；独立 witness；确认/反驳更新信任 | 来源可靠性与断言真值分开估；多源互证的思想；不简单多数票 | v1 不做 EM/学习模型；不把“来源条数多”当真相；不做全局 source score |
| **Bitemporal / Zep** | `eventAt`（何时真）+ `learnedAt`（何时知）+ `validFrom/validUntil`；旧事实关闭但留档 | 两本时间、关闭旧事实不删、按时点查询 | 不建完整时序图；不把导入时间当事件时间；不把 `born` 当序 |
| **记忆冲突/更新评测（LongMemEval、LoCoMo、MemoryAgentBench）** | 真库基准里的 knowledge-update / temporal / abstention 题；改口/两说评分 | 任务分类、对照、防泄漏、按类报数 | 不自报分数当基线；不把 benchmark 的英文/合成分布当识海真实分布 |

### 3.7 传播与回滚：把“连坐”压到最小

**传播规则**

1. **证据撤/改 → 只重算直接依赖它的断言**（support set 里含该 evId）。若断言还有别的独立硬支持，保留 active；没有 → `needsReview`（不是直接 `stale`；因为可能是证据搬运/行号问题，先人工/模型核对）。
2. **改口/怀疑 → 只挂直接冲突的断言**；兄弟句不动；不沿卡边/实体自动扩散。只有 `scope:card`（整卡依据可疑/整卡旧）才走卡级；实体传播需 `df≤20` 稀有度门槛并只一跳（04 §4.5）。
3. **事实键**：同键更新只 stale 同键对应断言；卡内多句先物化断言；未知键断言不动。
4. **溯源方向**：若将来有“认识/总结”派生断言，必须带 `derivedFrom`（证据/断言 id）；撤证据时沿派生链标记（07 的任务）；v1 无派生层，只留接口 `dependsOn`。
5. **上限**：每次传播 ≤5（确认/改口）/≤8（怀疑）；不递归；不自动跨三跳；超限记 audit、留给人工。
6. **不传播的情形**：低置信本身（不是证据）；检索判错（`memory_judge`，04 §4.6）；一次误答；模型自己怀疑；未确认的候选；自动提取的 provisional。

**回滚协议（最小）**

- 每次状态变更写 `revisionLog`（放在 audit sidecar；`data.json` 只留 `lastRev` 指针，避免膨胀）：

```jsonc
{
  "revId": "rev-20261226-0007", "at": 1790000200000, "by": "auto|user|manual|rollback",
  "mode": "shadow|candidate|auto", "op": "L5-revise", "cardId": 733, "aid": "733:2",
  "before": { "state": "active", "supersededBy": null },
  "after":  { "state": "stale", "supersededBy": { "aid": "900:1", "cardId": 900 } },
  "ev": ["ev-..."], "gates": ["G0","G1","G2","G3","G4","G5","G6","G7"],
  "why": "E0 显式改口：不录 GMod 了",
  "reversible": true
}
```

- `rollback(revId)`：按 before 恢复断言/卡字段；追加 `op:'rollback'` 记录；若原修订已引起下游（`needsReview`），只清它自己挂的牌（按 `fromRev` 匹配），不清别人的；raw 不动；证据不删。回滚后卡片/检索恢复原样，audit 留痕。
- 自动变更的**安全网**：每笔 auto 变更前先写 `before` 快照（同一份 revision 记录即可，不另存整库备份，避免备份风暴）；失败/异常不落状态；若自动触发停止线 → 开关切 shadow，并可选 `rollbackSince(timestamp)` 回滚窗口内自动修订（只回 auto，不动人工）。
- **不做的回滚**：不删 raw、不回写旧 raw、不撤销“用户确认”本身（确认是事实，不可被系统回滚；只能由用户再改口）；不跨卡回滚无关修订。

**避免“整卡连坐”的硬规则（汇总）**

- 自动路径**永不**写卡级 `validUntil`（除非全卡实质断言 stale，且这项本身先不开自动）。
- 自动路径**永不**给兄弟句挂 `needsReview`；`review.js` 的 `markNeedsReview` 在断言命中时改用 `{fromAid, scope:'assertion'}`，`includeEdges:false`。
- `conflictWith` 聚合仅作提示，不参与“藏卡”；老读者若只看 `validUntil`，不会被自动隐藏。
- 注入/检索的 `partial stale` 由读时投影：只拿 active 句回答，卡头标〔部分旧说法〕；不整卡消失。
- 任何“整卡旧”都必须有 `allSubstantiveStale` 的证据（写时算），并在 trace 里列出哪些句旧、哪句仍有效。

---

## 4. 接口：和断言级、时间链、答案策略怎么接

### 4.1 与断言级（02）的接口

| 对象/函数 | 本稿用法 | 02 现状/落点 |
|---|---|---|
| `assertions[]`（`aid`、`text`、`start/end`、`hash`、`state`） | 修正的**最小单位**；`evidence` 挂断言；`state` 只表 active/stale；`conflicts` 表未决；`supersededBy` 指向新 `aid` | 02 §2.2 已设计；真库 0 落盘，旧卡读时拆 |
| `assertionsOf` / `bestAssertionFor` | 读时投影：优先 active 句；`stale` 句不进注入；部分旧时只递 active；`evidence`/`needsReview` 跟句走 | `lib/assertions.js` 已有；Step 5 才按断言检索 |
| 证据 → 断言 | 一条 evidence item 的 `support` 只指向一个 `aid`（或 `cardId` 仅当卡级）；`refutes/undercuts/qualifies` 同 | 02 §3.1 证据层；补充 `support/undercut` 字段 |
| 卡级字段 | `conflictWith` = 断言级 `conflicts` 的并集（提示）；`needsReview` 保留给卡级/边/实体；`validUntil/supersededBy` 仅全卡旧；`evidenceRef` 保留为卡级主指针（仅 E0 新写） | 02 §2.3 聚合投影；本稿不加冲突的新字段 |
| `memory_confirm` / `memory_doubt` | 增加可选 `assertion`（`aid` 或 1 起序号）；不传=卡级兼容；`scope:'card'` 需显式；`confirm` 清 `doubtWhy/gaps/needsReview`（04 §4.4）；`doubt` 不覆盖 `source` | 02 §3.4；04 §5.1 |
| `review.js` | 断言命中：只挂该句 + 直接冲突句；`fromAid`、`via: conflict / assertion`；`includeEdges:false`；卡级/实体需显式或整卡旧 | `lib/review.js` 目前只认卡；02 §3.4 |
| 改口候选 | `conflictBetween` 的 `matched` 升级为结构化 `{newerAid, olderAid, newerText, olderText, kind}`（可保留文本兼容）；shadow 记结构化引用，人工确认时直接定位 | `lib/contradict.js:318-325` 目前是文本 `matched` |
| 用法标签 | 读时按“句”投影：`verbatim → 有原话`；`paraphrase → 有原话依据（复述）`；`echo → 旧证据/自证`；`E5 → 摘要`；`needsReview` 后缀跟句；卡头聚合 | `lib/usage.js` 目前卡级；02 §3.3 |

**兼容原则**：不新增独立断言库/表；`assertions` 是点上的可选字段；旧代码忽略新字段；`schemaVersion` 不 bump（仍 3）；旧卡懒物化；任何断言级动作失败降级到卡级并 audit，不静默乱指（02 §2.6）。

### 4.2 与时间链（03）的接口

| 场景 | 用哪个时间 | 规则 |
|---|---|---|
| 谁新谁旧、是否改口 | `eventAt`（事在）优先；其次可靠 `learnedAt`/写入时序；两者都不可判 → 不自动；**不用估的 `born`** | 03 §4.3；`orderBasis` 写入边/审计 |
| “当时知道吗/当时不可能知道” | `learnedAt`；只有 `raw.who==='user'` 的 `at` 或显式记于可用 | 旧库 learnedAt 0、126 条全是 `who:memory` → 只能答“不确定”；不说“你当时不知道”（03 §4.4） |
| `asOf` / “那年那月是什么状态” | `validFrom/validUntil`（eventAt 轴）；`eventAt` 未知则标不确定 | 旧题“现在/当时”交给 `verdict`/`answerPolicy`（04） |
| 时间修正 vs 内容改口 | 新证据只补/改时间 → 时间修正（L3）；旧内容不 stale；`time-stale` 单标 | §3.4(a) |
| 晚知旧事（correct） | 新证据 `learnedAt` 晚、`eventAt` 早 → 不是改口；旧断言内容若错则 `retracted/correct`，不是“旧状态曾真” | §3.4(d)；03 §4.3 |
| 导入批 672 条 | `eventAt` 取正文 `【日期】`（664 条）；`learnedAt` 未知；`born` 保留但标 `bornFrom:'import'`、不进事件序 | 03 §4.3；本稿不重做 |
| 126 条 A 批 | `eventAt` 未知、`learnedAt` 未知、`rawWrittenAt` 可记；不把 born 当序；不补 learnedAt | 03 §4.3 |

**和 03 的边界**：03 负责“边/事件/时间分片/谁先谁后”；本稿负责“凭什么信、哪句被改、改了哪句”。建议 03 的 `supersedes` 边只在 L5 真正发生（人工/过线自动）时写；`conflicts` 边在 L2 候选时只进 audit，不写库；`next`/`same event` 边不等同于改口，不能当 `supersededBy`。

### 4.3 与答案策略（04 / `lib/ask-policy.js`）的接口

**现状**：`ask-policy.js` 已实现五态（direct/hedge/two/ask/hold），输入是卡级候选 + `conf`/`bornEstimated`/`needsReview`/`conflictWith`/`supersededBy`/`evidenceWho`/`gaps`。本稿把断言级信念投影喂给它，**不另写一套答法**：

```jsonc
// 候选 item 上可选带（不传则按旧字段推导；向后兼容）
"belief": {
  "state": "active",              // active | conflicted | stale | retracted
  "tier": "E0",                   // E0..E5
  "evidenceWho": "user",          // 传给现有 evidenceWho
  "confirmed": false,             // verifiedAt>0 + 用户确认
  "conflicts": [{ "aid": "900:1", "cardId": 900, "why": "…" }],
  "supersededBy": { "aid": "900:1", "cardId": 900, "at": 1790000200000 },
  "validFrom": 1790000000000, "validUntil": null,
  "timeConf": 0.3, "contentConf": 0.85
}
```

**五态映射（新增/调整的部分）**

| 答法 | 何时（与 04 一致，加证据/断言条件） | 上下文放什么 | 不能做 |
|---|---|---|---|
| `direct` | top 断言 active；有 E0 逐字或用户确认；无未决冲突/无 `needsReview`；问时间则 `timeConf≥0.5`；不是只有 E5 摘要；`correcting=false` | 命中断言 + 原卡指针 + 日期（若已知）；旧说法说明仅在明确 supersede 时带 | 不把 E5 echo 叫“有原话”；不把未确认推断当事实 |
| `hedge` | 只有 E5 摘要/回写（无 E0）；推断/外部未核；`needsReview`；`contentConf` 0.4–0.7；问时间且估；弱检索；冲突对不在候选（04 已有 `conflict-unpaired`） | 断言 + “这条是摘要/旧证据/我记的，不一定是原话”；待复核说明；时间软说 | 不删、不藏；不把“摘要”说成“原话”；不把估时间报成确切日子 |
| `two` | 未决冲突（断言级 `conflicts`/卡级 `conflictWith`）；隐式改口候选（两条都 active，带“以前/后来”）；高信任同题接近对；改口但 `intent` 判不出现在/当时 | **两条都进**（`lockPair`）；各带来源/日期/“旧说法/新说法”；不替用户选 | 不把“一条旧说法”说成“假”；不把没有冲突证据的两条摆成两说；不把 `two` 变成整卡隐藏 |
| `ask` | 隐式改口需要澄清且本题相关（“是改了，还是就那一顿？”）；缺槽（谁/哪天/哪个）；范围歧义（哪一句被改）；`ambig-ask` | 命中卡 + 一个问句 + 两个选项（若可）；不列清单 | 不每轮问；不连问；不问与本题无关的旧 `open`；问完就停；7 天冷却/2 次上限（`ask-policy.js`） |
| `hold` | 无候选；只有 E3 系统消息/未核 E4/纯推断且用户问事实；断言已 `retracted` 且无替代；冲突未决且候选里没有对家；`contentConf<0.4` | 沾边 1 条并标“只是挨着”；诚实说没记到/不敢当答案 | 不补细节；不拿系统消息当用户说；不拿候选当结论 |

**几个关键接口规则**

1. **`direct` 的证据底线**：至少一条 active 断言，其支持里有 E0 逐字/用户确认；或该断言是“她自己的感受/自述”（E2 对自身有权威）。**只有 E5-echo/摘要的卡，永远不 `direct` 回答“原话/精确值/谁说的”**；问一般事实可 `hedge`。
2. **`two` 的 pair 锁**：来自断言级冲突/隐式改口候选；`lockPair` 保留两条；若冲突对不在候选里，按 04 的 `conflict-unpaired` → `hedge`，不硬当定论。`two` 时两条都标 `provenance/tier/日期`，便于用户判。
3. **`ask` 与 `gaps` 分工**：`gaps` 管“这条缺哪个槽”（谁/哪天/哪个/范围）；改口澄清用同一 `ask` 通道，但 `reason` 用 `change-clarify`（不要塞进 `gaps` 假装缺槽）；单轮最多 1 问；纠错/情绪轮不问；与 `memory_ask` 不抢（04 已说）。
4. **`supersededBy`**：`intent` 明确（现在/当时）→ `direct` + 旧说法说明；`intent` 不清 → `two`（旧/新并列）；不要因为 `supersededBy` 就把旧句藏掉；`partial stale` 卡按 active 句回答，卡头标“部分旧说法”。
5. **`memory_search` 与注入用同一投影**：两边都从 `beliefStateOf(p)`/`assertionBeliefOf(p, aid)` 取同一个 `mode` 和 `why`，避免 04 说的“修在检索上、线上看不见”。注入是热路径，`beliefEval` 只读当前候选 + 最近证据，不扫全库；shadow/候选不进注入。
6. **`memory_trace`**：逐句列 `aid / state / tier / evidence / support / conflicts / needsReview / supersedes`；旧 126 条显示“旧记录（memory 回写），不是你的原话”；这既是审计，也是“可追溯”的产品面。
7. **答法不改信念**：`answerPolicy` 只读不写；`ask` 的回答由用户下一轮 E0 回来写 `memory_confirm`/改口；`memory_judge` 只校准检索，不改真假（04 §4.6）。

### 4.4 与写入、确认/怀疑、删除的接口

- **写入**（`memory_add` / autoextract / 导入）：写时抓“本轮真人原话”的 E0 ref（`lib/rawref.js` 的 `rememberUserRawRef`，提取开始就抓，不用写库时最新值）；写 `sourceClass/assertionMode/sourceQuote/provenance`；`evidenceRef` 仅 E0；`factKey` 只由显式/主模型写（自动提取不自动加）；写后 `beliefEval` 只在 shadow 跑；不写 `supersededBy`（当前 `DSH_CONFLICT_AUTO=shadow` 已这样）。
- **确认/怀疑**：`confirm` = 用户/人工确认该断言为真 → `verifiedAt/confirmedAt`，清该句 `needsReview`/`doubtWhy`；不把 `source` 改成 he（04 §4.4）；`doubt` = 对该句起疑 → `doubtedAt/doubtWhy`，不覆盖 `source`，不自动连带；`scope:card` 只在“整卡依据不可信”（如来源是自动消息/投毒）时显式用；确认/怀疑是 L4/人工 L5 的入口。
- **待复核**：L4 只挂牌不改结论；`memory_list` 需有待复核过滤入口（04 §4.5）；30 天不自动洗白/不自动过期；被标卡自己 confirm/doubt 才清；源头被确认/怀疑不自动清邻居。
- **删除（05）**：删除/脱敏必须同步清 `assertions[].evidence` 的 `quote/span/raw ref`、`revisionLog` 里可能含的敏感片段、audit；raw 被删行 → 证据 `orphan/broken` → 依赖断言降 `needsReview` 或 `withdrawn`；删除即改口：通知检索/注入/答法；先重映射 `evidenceRef` 再清行（05/03 的 11-07 去重 −7 行）。**删除不是“把旧句标 stale”，是让证据/断言都不可用。**
- **审计**：`belief-shadow`、`belief-candidate`、`belief-revise`、`belief-rollback`、`evidence-attach`、`evidence-reject`；记 id、证据 id、门结果、模式，不记敏感正文（或只记 hash/短 quote）。

---

## 5. 最小数据模型、迁移/兼容与 shadow 模式

### 5.1 最小字段：挂在点/断言上，不新建库、不建表、不建页面

**raw 行**（只追加；兼容旧行）

```jsonc
{ "at": 1790000100000, "who": "user", "text": "……原话……", "prev": "…", "hash": "…",
  "source": { "kind": "human", "sid": "…", "turnId": "…" } }  // 新增可选；旧行无 source 视为 legacy
```

- `who` 旧枚举不动；新路径可另写 `schedule/agent/system`（08 §3.2），或只靠 `source.kind` 区分；**关键是自动消息不再写成 `user`**。
- `appendRaw` 的 hash 链不动；13,546 行 `who:memory` 留在原地，不删、不改；`verifyRaw`/`rawStats` 认新 `who/source`。

**point（卡片）**——保留现有 40 个字段；只加可选字段：

| 字段 | 类型 | 谁写/何时 | 说明 |
|---|---|---|---|
| `sourceClass` | `user / main-model / auto-extract / schedule / agent / import / restore / edit / legacy` | 写入时 | 08 §3.2；`origin` 不可用 |
| `assertionMode` | `statement / change / plan / hypothesis / joke / anger / quote / forward / report / rule / question` | 写入时；缺省 statement | 给 G1/答法；缺省不默认 0.85 |
| `provenance` | `original / quote / memory / inferred / external / system / legacy` | 写入时/读时推导 | 只有 `original` 可挂 E0 指针 |
| `sourceQuote` | string | 写入时（自动提取强校验） | 用户原话里能支撑本条的短句；核不到就 `inferred` |
| `learnedAt` | ms | 写入时（已有 `writer-js.js:244`） | 只认 E0 raw.at / 显式；旧数据留空 |
| `timeConfidence` | 0..1 | 写入时/读时 | 与 `contentConf` 分开 |
| `eventAt/eventAtSrc/eventAtConf` | ms/enum/0..1 | 03 的步骤；本稿只用不建 | 事在；不拿 born 填 |
| `assertionSchema` | 1 | 写了 `assertions[]` 时 | 卡级版本；**不 bump `data.schemaVersion`** |
| `assertions[]` | array | 02 新卡写/旧卡懒物化 | 见下 |
| `lastRev` / `revisionSeq` | string/number | 每次 L5/L6/L7 | 指 audit 的修订记录；不把整份 revision 塞进点 |
| `needsReview` | object | L4 / 人工 | 卡级只在 scope=card 或整卡旧时写；断言级挂句 |
| `quarantined/holdReason` | bool/string | 08 的隔离 | 现有 6 张污染卡已有；不进注入/检索/默认导出 |

**assertion（断言）**——02 §2.2 的字段 + 本稿信念字段：

```jsonc
{
  "aid": "733:2", "i": 2, "text": "我不吃辣了", "start": 96, "end": 101, "hash": "9f2c1a4b",
  "src": "split-v2",
  "state": "stale",                         // active | stale | retracted（未决冲突不改 state）
  "validFrom": 1790000000000, "validUntil": 1790000200000,   // 事在轴；未知可缺
  "eventAt": 1790000000000, "eventAtConf": 0.9,
  "learnedAt": 1790000100000, "learnedAtConf": 0.95,
  "confidence": 0.85, "timeConfidence": 0.3, "confirmedAt": 0, "doubtedAt": 0, "doubtWhy": null,
  "supersededBy": { "aid": "900:1", "cardId": 900, "at": 1790000200000, "why": "E0 显式改口" },
  "conflicts": [],                          // [{aid, cardId, at, why, ev}]；未决，两边 active
  "needsReview": null,                      // {at, fromId, fromAid, reason, via, why}
  "evidence": [ /* 见 §2.3 证据项，v1 通常 1 条主证据 + 可选补充 */ ],
  "links": [                                // 可选：显式关系；未存则由 evidence.support 派生
    // { "from": "ev-…", "to": "900:1", "type": "supports|refutes|undercuts|qualifies", "at": … }
  ],
  "defeats": [                              // 可选：仅在发生 L5/人工裁决时写；或读时纯函数算
    // { "by": "ev-…", "type": "rebut|undercut|undermine", "factors": ["F1","F2","F5"], "why": "…" }
  ]
}
```

- **单句卡不写 `assertions[]`**（02 §2.2）；信念字段回落到点级，虚拟 `aid = "<id>:0"`；这样 834 张无指针旧卡 + 121 张有指针旧卡都无需改正文。
- **不存推断**：主语/谓词/时间/情绪不落盘；`about` 只存显式/规则可定的；由读时纯函数派生，避免过期误用。
- **不新建 `belief` 大对象**：状态/证据/冲突都在断言上，卡级由读时聚合（`cardProjection`）；避免同一信息两处写、两处漂。

**revision log**（audit sidecar，不进 `data.json`）

见 §3.7 的 `revisionLog`；每条 `revId` 唯一，`before/after` 只存状态字段（不存正文），`ev` 存 evId，`gates` 存门结果；审计轮转；删除/隐私按 05 清。`data.json` 只留 `lastRev` 指针；回滚/审计从 sidecar 读。

**成本（估算）**

- 每条新断言 + 证据项约 0.3–0.8 KB；只新写 + 被断言级动作命中的旧卡懒物化；全量回填不必要。参照 02：全量断言 text+span+hash 约 +0.98 MB；证据对象再 +0.2–0.4 MB（若只存主证据；不复制正文）。
- 审计：每次 shadow 一行 ~200–400 B；每周数万行可控；不写整库备份；`backupSea` 只在真实写路径调用（当前 `writeChecked` 的写才备份）。
- 读时：`evidenceTierOf`/`beliefStateOf` 是 O(1) 字段读；`cardProjection` 只扫本卡 assertions（≤24 句）；不扫全库；50k 下注入热路径仍走现有候选集（详见 06）。

### 5.2 迁移与兼容：旧卡零迁移；可选只补元数据

**读时适配器（先做，纯读，不改数据）**

| 旧数据 | 读时判定 | 用途 |
|---|---|---|
| `evidenceRef` 且 raw `who='memory'` | `E5-echo`，`provenance:'memory'`，`self:true` | 标签〔旧证据·非原话〕；不给 E0；`trace` 说“旧记录” |
| 无 `evidenceRef` | `E5-summary`，`provenance:'inferred/none'` | 标签〔摘要·未绑原话〕；答法 `hedge`（问原话/精确值） |
| `evidenceRef` 但 raw 读不到/quote 不符 | `broken/missing` | 标签〔旧证据·没读到〕；答法 `hedge`；不冒充 |
| `confidence` 有值但 `verifiedAt` 0 | 正常档，不是“确认过” | 04 §4.3 分档；不展示数值 |
| `verifiedAt>0` 且来源/确认是用户 | `confirmed` | 可进 `direct`；仍可被明确 E0 改口（过门） |
| `bornEstimated:true` | 时间估；`timeConf` 低 | 问时间 `hedge`；不当事件序 |
| `source` 空 / `origin:user` | 来源未知，不据此判 he | 只当线索；不用于 defeat |
| 126 条旧证据 | E5-echo + 5 条随沉底 | 不改正文；可选补元数据（见下） |

**可选一次性回填（需 lead 批准；默认不做）**

1. **126 条自证指针（唯一的低风险元数据补丁）**：`evidenceSource='memory'`、`evidenceRef.self=true`、`provenance='memory'`、`evidenceTier='E5'`；**不动 raw/正文/行号/learnedAt**；dry-run 输出前后 `usageTag` 对拍（活跃〔有原话〕41→0；旧证据标签 +41）；写前备份；写后重算 `evidenceRef` 可读。**不做**：不重写 quote、不改写 raw、不把回写改叫原话、不给 126 条补 learnedAt、不做 11-07 去重（会动行号，先重映射）。
2. **664 条正文 `【YYYY-MM-DD】` → eventAt**：属 03；本稿不建；若做，需 `eventAtSrc:'body-prefix'`、`eventAtConf` 中低、不改 born、不补 learnedAt；672 条导入批 `bornFrom:'import'`。
3. **`assertions[]` 不批量回填**：旧卡读时拆；首次被断言级动作/改口/人工确认命中时懒物化（02 §2.6）。
4. **`evidenceRef` 位置重映射**：若 05 执行 11-07 去重（109 条前移 7 行）或 12-26 清理，先备份、按 `rawHash`/quote 重映射或置 `broken`；**不要用旧行号直接读**。本稿不执行任何 raw 变更。
5. **6 张隔离卡**：已 `quarantined+archived`；不改写、不删；`#409` 等保留审计；导出默认排除（08）。
6. **`factKey` 18 条**：无同键对；不改；只在未来写入时过 G0/G2/G5。

**兼容保证（回滚安全）**

- **不 bump `data.schemaVersion`（仍 3）**：`versioning.js` 对更高版本拒读，bump 会让回滚危险（02 §2.3）。
- 新字段全部可选；旧读者忽略；卡级 `validUntil/supersededBy` 只在全卡旧时写，老读者不会误藏；`conflictWith` 聚合仅提示；`evidenceRef` 保留原字段。
- 回滚 = 代码回退；已写断言/证据字段被旧代码忽略；如需清字段，另写 dry-run 清理脚本（本稿不写）；不删旧卡正文。
- 旧数据上不假造：`learnedAt` 0 就留 0；`eventAt` 未知就空；`evidenceSource` 迁移前空就空；不把 0.85 改 0.95。

### 5.3 Shadow 模式：真库可安全先试的唯一形态

**模式与开关**

- 建议 `DSH_BELIEF_MODE = off | shadow | candidate | auto`（默认 `shadow` 当功能存在时；当前未实现 = 等价 off）；阶段 0 只读/影子。
- 与现有 `DSH_CONFLICT_AUTO` 统一：旧开关只作兼容映射（`shadow/0/off` → shadow/off；`1/on/auto` → 强制 auto，但不建议）；**不要两套改口并行**。自动 REVISE 只在 `DSH_BELIEF_MODE=auto` 且 §6 门槛通过后可用，默认关。
- 开关**不依赖重启**（读 tuning/env 每次判定）或至少可配置热加载；停线时秒级退回 shadow。

**shadow 做什么 / 不做什么**

| 做 | 不做 |
|---|---|
| 写后对新卡 + 候选旧断言跑纯函数 `beliefEval`（只查同 `factKey`/同话题/同实体候选，不看全库） | 不写 `data.json`、不改 `conflictWith/supersededBy/validUntil/needsReview` |
| 写 `audit: belief-shadow`：`{at, newId, candidates:[{aid,cardId,kind,gates,wouldDo,ev,why}], mode:'shadow'}` | 不写 raw、不调 `backupSea`、不更新向量/镜像/HTML |
| 记录“若 auto 会做的动作 + 门结果 + 证据档” | 不影响注入/检索排序/答法；不产生用户可见变化 |
| 候选上限 ≤5、只对新写入触发、O(候选) | 不做全库两两扫描；不在热路径跑模型；不记敏感正文（记 id/quote 短片段或 hash） |
| 离线可重放（输入 = 新卡 + 旧卡快照 + 证据） | 不把 shadow 候选写进 `needsReview` 或用户可见提示 |

**验收（上真库 shadow 前必须全过）**

1. **0 副作用**：shadow 跑前/后 `data.json` 的 sha256 与 mtime 不变；raw 文件 mtime/size 不变；备份目录文件数不变；注入/pick-log 多出的字段只有审计（可选）。
2. **可重放**：同一输入跑两次，audit 的 candidate/gates/wouldDo 完全一致（纯函数、无时间随机、无 LLM）。
3. **0 漏写**：shadow 期间 `conflictWith/supersededBy/validUntil/needsReview/evidenceSource/learnedAt` 的计数变化 = 0（除正常人工动作）。
4. **预算**：单次 shadow <20ms（当前写入/候选规模）；audit 行 <1 KB；无新增备份；1000 次模拟写入无异常。
5. **可回滚**：env 切 off 后不再产生新 audit；无数据要恢复；清理 audit 不影响真库。
6. **隐私**：audit 不落全文、不落 PII；quote 只留 hash 或 ≤20 字非敏感片段；删除时按 05 清。
7. **基线可复算**：`scripts/audit-belief.mjs`（建议名，只读）能复算：证据档分布、126 自证、候选/触发、门漏斗、写入模拟、shadow 命中；与本文数字对拍。

**离线重放（不写真库）**

- 在临时目录复制 `main/data.json` 快照（或只读挂载），运行 `beliefEval` 回放：  
  (a) 按写入路径模拟：每张卡当作新写，只与更早卡比，候选上限 5；  
  (b) 用 §6 的真库盲标集评估候选/门；  
  (c) 用 raw 里抽出的显式改口正例评估召回；  
  (d) 对比“无 belief 层 / 标签层 / shadow / 人工确认 / 窄自动”的差异。
- 重放结果只写临时目录/报告，不回写 main；报告标“模拟，不是写路径原样触发”（02 同样边界）。

**分阶段落地（每步可停、可回滚）**

| 阶段 | 做什么 | 写什么 | 门槛/离开条件 | 失败回滚 |
|---|---|---|---|---|
| **S0 现状** | 0/60；自动改口关；证据标签读时翻 | 无 | 基线可复算 | — |
| **S1 读时真实** | `evidenceTierOf`/`provenance`/`trace`/`usage`/答法 `hedge`；126 标记；新写只挂 E0 | 代码 + 可选 126 元数据补丁（需批准） | 活跃〔有原话〕0；126 全 E5；旧标签/ trace 正确；测试过 | 代码回退；元数据可 dry-run 不清 |
| **S2 影子候选** | `beliefEval` shadow + `audit-belief.mjs`；收集候选；补盲标集 | 只 audit（真库不写）；离线报告 | ≥200 对真库盲标 + ≥30 真正例；候选召回 ≥80%（明确改口）；shadow 0 副作用 | env 关；删 audit；无数据恢复 |
| **S3 人工断言级** | `memory_confirm/doubt` 带 assertion；`memory_add` 显式 `supersedes`；人工确认改口；`memory_trace` 逐句 | 用户确认的动作写断言/卡（L5 人工）；不自动 | 人工改口精确率 ≥90%（CI 下限 ≥80%，≥30 正例）；0 兄弟连坐；回滚测试过 | 开关关；rev 回滚；备份恢复 |
| **S4 窄自动** | 仅普通 fact/preference 的 E0 显式变更；G0–G7 全过；断言级；默认关、按类开 | 自动 L5（断言级）；revisionLog | **真库留出盲标：精确率 ≥95%，Wilson 95% 下限 ≥85%，≥30 正例；已知负例 0 误改；0 整卡隐藏**；观察 4 周 | 秒关 `DSH_BELIEF_MODE=shadow`；`rollbackSince` 回滚窗口内自动修订 |
| **S5 扩大** | 更多类别/自动候选排序；整卡级；隐式改口继续只候选 | 视 S4 数据 | 每一类单独过门槛；整卡级另设门槛（建议长期人工） | 同上 |
| **S6 从不自动** | 规矩/身份/承诺/禁区/隐式改口/来源非 E0/跨源世界事实 | 人工确认或只候选 | — | — |

**为什么现在不能“先开 10% 流量”**：当前 0/60、0 正例，任何比例都是拿真库做实验；02 已说“不设自我安慰方案”。本稿同意：**在 S2/S3 标注与门槛过线前，自动 REVISE 的流量是 0。**

---

## 6. 评测与停止线

### 6.1 先补什么样本：真库盲评，不从规则里找答案

| 样本集 | 规模（建议） | 怎么抽 | 标什么 | 用途 |
|---|---|---|---|---|
| **A. 候选对盲标** | 200 对（+60 已知负例 +100 随机负例） | 从当前候选池（6,818/911）按话题×断言/话题×长度分层；保留 02 的 60 对误报；随机 100 对作对照；不看规则原因 | 改口 / 不是改口 / 说不清；标“不是”的类别（同话题不同谓词/规则/反问/引用/计划/不同主语/一次事件） | 测候选精确率/误报类型；不是上线精确率（正例极少） |
| **B. 显式改口正例** | 目标 ≥30 个真正例（不足则自动不开） | 从 raw 真人行（历史 13,333 行）抽含“戒/不干了/不录了/改了/换/取消/辞职/停了/不再/别叫…”的句子，人工核对；匹配旧断言形成 pair；标注 `change/correct/plan/joke`；允许没有旧卡的“新状态”样本 | 是否真改口、旧断言哪句、事件时间、证据 span | 测候选召回、自动精度的正例来源；避免“只从触发池抽”导致基率失真 |
| **C. 证据档盲标** | 200 条（126 旧指针 + 41 旧标签 + 新写/抽取样本） | 分层抽；raw 行/指针可见；不看系统标签 | 来源 E0–E5、是否逐字、quote 是否在 span、是否 auto-extract、是否 relay | 证据档准确率；假“有原话”=0；trace 正确性 |
| **D. 时间盲标** | 100 条（【日期】前缀 50 + bornEstimated 30 + learnedAt 已知 20） | 分层 | 事在、记于、落档、估/真；是否与正文冲突 | 内容/时间分账；“当时不知道”是否可断言 |
| **E. 答法题** | 210 题（04 的 120/60/30）+ 补 80 题（改口未明说 20、内容对时间估 20、只有 echo/摘要 20、两条都真 20） | 真实脱敏对话 + 合成；**留出冻结**；题面不含规则触发词/卡号 | 期望答法 direct/hedge/two/ask/hold；金标事实/两条版本；该不该问 | 五态答法；过度反问/过度留空/硬答；证据标注的影响 |
| **F. 对照/消融** | 同题同库 | 固定 A/B/C/D 各 100–200 题；C0–C4（见 6.3） | 答案对错、硬答、问、两说、纠错 | 证明不是“多给上下文/多软说”的假提升 |

**盲标流程（强约束）**

1. **先定标再跑规则**：先写 rubric + 例子；标注者不看规则原因、不看系统标签、不看对方标签。
2. **双人独立 + 仲裁**：A 集与 B 集双标；报告 Cohen's κ；κ<0.6 先改 rubric（“改口”定义太糊），不进入精确率计算；κ≥0.7 可用；争议由第三人/用户裁决。
3. **留出冻结**：开发/留出分开；调候选/门只用开发；留出只看一次；时间戳/哈希存证。
4. **合成 vs 真库分开报**：02 的开发 100/留出 20 是构造短对；真库是叙事长文；不能互相替代。合成集只做回归夹具。
5. **防泄漏**：问句不照搬卡标题/不出现闸关键词；题面不带内部 id；标注者不知道“这是规则命中”；防止把“改口”页/系统提示漏进题面；不同样本无同卡重复；不在真库隐私上训练/调参。
6. **隐私**：脱敏/去标识；真库原文只读；标注文件不进公开包；敏感卡（#409/#972/#951 等）不进样本；如需引用，用规则化例子。
7. **成本**：A 200 对 ×2 标注 ≈ 2–3 人时；B 30 正例需从 raw 筛 + 人工核（约 1–2 人时/30）；C/D 200 条 ≈ 2 人时；E 290 题需要生成+人工审（04 已估）。先做 A/B/C 最小集。

**“改口”标注 rubric（建议）**

- **是（change）**：同一主语 + 同一对象 + 同一谓词；旧状态曾为真；新证据表明现在不再是旧状态（不是一次例外、不是计划、不是引用/规则/问句、不是更正旧记录）；时间顺序可判或用户明确说“现在/已经/以后”。
- **不是**：①同话题不同谓词/对象（看教程 vs 录不录）；②一次事件 vs 习惯（吃了火锅 vs 不吃辣）；③规则/承诺/引用/反问/排比；④计划/打算/假设/气话；⑤主语不同/第三方；⑥无时间/两说都真（→ 未决冲突，不是改口）；⑦更正（correct：旧记录错，不是状态变化）。
- **说不清**：rubric 边界/信息不足；单列，不进 precision 分子分母（或按“非改口”保守计入，另报）。
- 对“旧卡无原话/只有摘要”的 pair：仍可标“是否改口”，但精度只能算“候选质量”；自动 REVISE 的样本必须来自 E0 证据的 pair。

### 6.2 指标与门槛（先写死，再跑）

| 指标 | 定义 | 门槛/要求 | 现状/基线 |
|---|---|---|---|
| **M1 假“有原话”** | 活跃卡/断言标〔有原话〕但无 E0 逐字/用户确认 | **0**（一票否决）；审计可复算 | 修复前 41；读时已 0；数据层未迁移 |
| **M2 证据档准确率** | C 集 200 条，人工档 vs 系统档 | 总体 ≥95%，95% Wilson 下限 ≥90%；E5 冒 E0 = 0 | 未测（新） |
| **M3 候选召回** | B 集真改口 pair 中被候选命中（含断言级） | ≥80%（目标）；若 <70% 先改候选，不自动 | 未测；当前 0/60 是精确率，不是召回 |
| **M4 自动改口精确率** | 真库留出 A/B 集，auto L5 命中中人工确认“是”的比例 | **≥95%，Wilson 95% 下限 ≥85%，≥30 正例**；已知负例（60+100）**0 次自动**；隐式/规则/身份/承诺/非 E0 **0 次自动** | 0 正例；不可开 |
| **M5 人工改口精确率** | S3 人工确认的 L5 中“是”的比例 | ≥90%，Wilson 95% 下限 ≥80%，≥30 正例；负例 0 | 未测 |
| **M6 整卡连坐** | 自动 L5 后兄弟断言被 stale/needsReview 数；整卡 `validUntil` 误写数；一句改口导致卡隐藏数 | **0**；auto old card 只 stale 命中句；`validUntil` 仅全卡旧 | 0 数据；风险入口 clear |
| **M7 时间与两本账** | 估日期被说成事实；用 `bornEstimated` 判序；`learnedAt` 被伪造成 raw memory at；错误断言“当时不知道” | 全部 **0**（抽检/自动审计）；内容/时间分账 100% | 旧库 855/955 估时；0 learnedAt |
| **M8 答法质量** | 非 direct 题硬答率；direct 题过度反问/过度留空；two 召回；单问合规；冷却；把 echo 说成原话 | 硬答 ≤10%；过度反问 ≤5%；过度留空 ≤5%；two 召回 ≥95%；单问 100%；echo 冒原话 **0**；用户纠错率不升 | 04 的 210 题设计 + 本稿 80 题；基线待测 |
| **M9 回滚/审计** | auto 变更全有 rev；rollback 成功；shadow 0 副作用；无未记录写；无 raw 改 | 100% 记录；100% 回滚；0 未记录；0 raw 改；0 备份风暴 | 未实现；设计验收 |
| **M10 成本/隐私** | shadow 延迟；audit 体积；PII/明文；备份数；写延迟 | shadow <20ms/write；audit 可控；0 明文 PII；0 额外备份；写延迟不退化（目标 ≤ 当前 +10%） | 未测；50k 参考 06 |
| **M11 用户体感（上线后）** | “你记错了/我没说过/不是这样”发生率；答旧/答错率；重复问；误藏投诉 | 不高于基线；无“因为被藏而答不出”的新增；每周人工抽 20 条改口样本 | 当前无线上自动，基线可测 |

**样本量说明（别报假精确）**

- 0/60：95% 精确率上限 ≈ **4.9%**（3/n 近似 5%）；不能说“精确率 0%”，只能说“60 对 0 确认、上限 4.9%”。
- 200 对候选若仍 0 正例：上限 ≈ **1.5%**；这仍不能证明“没有真改口”，只能说明“触发池里没有”；所以必须从 raw 显式改口另抽正例（B 集）。
- 要报“精确率 ≥95%、下限 ≥85%”：需 ≥30 个正例；30/30 → Wilson 下限 ≈ 88.4%；29/30 → 约 83%（不过线）；35/36 → 约 85%；即“30 个全对，或更多样本里极低错误”。这不是苛刻：自动盖卡的代价是不对称的。
- 人工确认档“≥90%、下限 ≥80%”：30 个里最多 1 错（29/30 下限约 83%）；28/30 约 79% 不过。
- 要比较两种策略（如硬答 20%→8%）需约 200/组（α=0.05，power=0.8）；配对可少但看 discordant；290 题是“试跑”，不是“定论”（04 同口径）。
- 候选/门调参在开发集；留出只看一次；每次报 n + Wilson 区间 + 原始计数；不只报百分比。

### 6.3 对照组与防自欺

**对照组（同题同库同预算，预注册）**

- **C0 旧行为**：无证据本体/无信念层；`DSH_CONFLICT_AUTO=shadow`；读时标签**未升级**（旧 41 有原话）——只在只读副本/沙箱复现，不动真库；live 现在已具备 C1 的读时标签（`who` 判 E5）。
- **C1 只修标签**：读时 `who` 判 E5/有原话=0；不改状态/答法。
- **C2 shadow 候选**：C1 + 候选（不写状态）；观察“若自动会怎样”。
- **C3 人工断言级**：C2 + 人工 `memory_confirm/doubt/supersedes`；测人工改口精度与连坐。
- **C4 窄自动**：C3 + 普通 fact/preference 的 E0 显式变更自动 L5（仅过线后）。
- **消融**：只按来源分档 / 只按断言分句 / 只加时间门 / 只加 G0–G7 / 去掉候选（直接 auto）——每项看精确率、召回、误藏、答法；证明收益来自哪一层，不是“多给上下文”。

**防自欺清单（必须逐条打勾）**

- [ ] 主指标预注册（自动精确率 + 0 负例误改 + 0 连坐 + 0 假原话）；不做事后换指标。
- [ ] 留出冻结、只看一次；开发调参；不拿留出调阈值；不把 290 题全用于调参。
- [ ] 双人盲标 + κ；不把单审 60 对写成“金标”；争议/report；不删负例。
- [ ] 不把合成集 100% 当真实成绩；不把“0/60 触发”写成“精确率 0%”；不把“候选多”当“更懂”。
- [ ] 不从触发池只抽负例：必须从 raw 抽正例，报告基率与采样方式。
- [ ] 不让模型自己当唯一 judge；若用 LLM 预标，必须人工复核 + 固定模型/提示 + 报告 judge 变化（02 引 Proxiima：换 judge 可差 2.0–8.4 个点）。
- [ ] 题面/答案不泄漏规则词、卡标题、系统标签；防止把 trigger words 当捷径。
- [ ] 有“能直答”的对照题，防止“全 hedge/全 two”获胜；有“该问”的对照，防止“不问”获胜；有“不该问”的对照，防止“乱问”获胜。
- [ ] 负例样本包含：一次事件、规则、反问/排比、引用、计划、第三方、更正、同话题不同谓词、时间分片、只有 E5 摘要；每类至少 5 例。
- [ ] 所有自动动作可回滚；回滚测试与“误判演练”在沙箱跑过；生产停线一键。
- [ ] 不拿“线上感觉好”替代数；不上线就不报线上收益；任何数字附 n/区间/口径。
- [ ] 隐私：不输出真名/凭据；样本脱敏；audit 不落全文；真库只读。

### 6.4 停止线（写死；触发即停，不讨论）

| 等级 | 触发条件 | 动作 |
|---|---|---|
| **红线（立即停 + 回滚）** | 任一 auto L5 命中已知负例/人工判“不是改口”；auto 改到隐式/规则/身份/承诺/非 E0 来源；兄弟句被 stale/needsReview；整卡被 auto 隐藏而无全卡旧；E5 被标〔有原话〕；raw 被改写/未记录变更；回滚失败或丢证据；audit/导出泄漏 PII | `DSH_BELIEF_MODE=shadow/off`；`rollbackSince(窗口)`；停自动；修数据/修测试；复盘；重标 |
| **门槛未过（不开 auto）** | 自动精确率 <95% 或 Wilson 下限 <85%；正例 <30；已知负例出现 1 次；候选召回 <70%；人工确认精确率 <90%；0 正例 | 保持 shadow；继续补标/改候选；不设“10% 流量”；不拿 0/60 硬开 |
| **答法/时间线** | 非 direct 硬答 >10%；direct 过度反问 >5%；过度留空 >5%；two 召回 <95%；single-question 违规；估时间被报成确切日期；错误“当时不知道”；echo 冒原话 1 次 | 回滚答法策略/标签；关相应开关；查数据/题面；重跑对照 |
| **评测失效** | κ<0.6；题面泄漏；单审当金标；合成当真实；judge 临时更换未校准；留出被调参 | 该次结果作废；修 rubric/重新冻结；不引用该数 |
| **成本/稳定性** | shadow >20ms/write 或拖慢写入 >10%；audit 暴涨；新增备份；审计 key 泄漏 | 关 shadow/降采样；修性能/隐私；不带着问题上真库 |
| **人工动作异常** | 人工改口/确认后用户翻案率明显上升；用户纠错率上升；误藏投诉 | 停自动/回滚；人工复核该批；更新 rubric/门；必要时对相关类别永久禁自动 |

**恢复与复盘**：触发红线后 24h 内出“哪一步漏了、数据/证据 id、门结果、修复测试、重新过线条件”；修复后用同一留出集重测；未过线不恢复 auto。**任何“先开一点试试”的提议，一律以本表拒绝。**

---

## 7. 文献来源、风险与不做清单

### 7.1 文献与资料（2026-12-26 核对可访问；外部数字为各自自报）

| 来源 | 支持本文哪一点 | 备注/边界 |
|---|---|---|
| **AGM（1985）**，*On the logic of theory change: Partial meet contraction and revision functions*，Journal of Symbolic Logic 50(2):510–530 — [doi:10.2307/2274239](https://doi.org/10.2307/2274239) | 最小变更、revision/contraction、Levi/Harper 恒等；belief base 修订的理论起点 | 成功公设/逻辑闭包不适用；我们保留旧句与历史 |
| **Gärdenfors & Makinson（1988）**，*Revisions of knowledge systems using epistemic entrenchment* — [ACM DL](https://dl.acm.org/doi/10.5555/1029718.1029726) | 用 entrenchment 决定先放弃谁；映射 confirmed/pinned 的稳固度 | 不做全库线性序；只用分档 |
| **Darwiche & Pearl（1997）**，*On the logic of iterated belief revision*，Artificial Intelligence 89(1–2):1–29 — [doi:10.1016/S0004-3702(96)00038-0](https://doi.org/10.1016/S0004-3702(96)00038-0) | 修正史影响下一次修正；迭代公理；不能只按当前信念集重算 | 不实现全部迭代公理；用 revisionLog 保证“历史敏感 + 可回滚” |
| **Hansson（1993）**，*Reversing the Levi identity*，Journal of Philosophical Logic 22(6):637–669 — [doi:10.1007/BF01054039](https://doi.org/10.1007/BF01054039) | 信念基（非闭包）修订；显式存储的断言/证据更适合基修订 | 不声称满足全部基公理 |
| **Doyle（1979）**，*A truth maintenance system*，Artificial Intelligence 12(3):231–272 — [doi:10.1016/0004-3702(79)90008-0](https://doi.org/10.1016/0004-3702(79)90008-0) | justification、依赖定向重算、撤回支持后重评 | 不做节点网络/整库求解器；v1 只做断言级 + 一跳 |
| **de Kleer（1986）**，*An assumption-based TMS*，Artificial Intelligence 28(2):127–162 — [doi:10.1016/0004-3702(86)90080-9](https://doi.org/10.1016/0004-3702(86)90080-9) | 多上下文并存（两说/多版本）；assumption 撤回 | 不建 ATMS；冲突并存思想用于 `conflicts`/`two` |
| **Forbus & de Kleer（1993）**，*Building Problem Solvers*，MIT Press | TMS 工程实践、justification 与回溯 | 书；不照搬其系统复杂度 |
| **Pollock（1987）**，*Defeasible Reasoning*，Cognitive Science 11(4):481–518 — [doi:10.1207/s15516709cog1104_4](https://doi.org/10.1207/s15516709cog1104_4) | rebutting vs undercutting vs undermining；可击败推理 | 不把每句建成论证网络；用规则化 defeat |
| **Dung（1995）**，*On the acceptability of arguments…*，Artificial Intelligence 77(2):321–357 — [doi:10.1016/0004-3702(94)00041-X](https://doi.org/10.1016/0004-3702(94)00041-X) | 论证语义、skeptical 接受；平局即“不接受为定论” | 不上论证求解器；默认 skeptical → `two`/`hedge` |
| **Modgil & Prakken（2014）**，*The ASPIC+ framework for structured argumentation: a tutorial* — [Taylor & Francis](https://www.tandfonline.com/doi/abs/10.1080/19462166.2013.869766) | 严格/可击败规则、前提/推理/结论三类攻击、偏好 | 借分类与偏好思路；不做完整 ASPIC+ |
| **W3C PROV-O（2013）** — [PROV-O](https://www.w3.org/TR/prov-o/) | 来源模型：Entity/Activity/Agent、wasDerivedFrom、wasAttributedTo、invalidatedAt | 不存 RDF；用 why/where/how 三问；provenance ≠ truth |
| **Green, Karvounarakis & Tannen（2007）**，*Provenance semirings* — [ACM DL](https://dl.acm.org/doi/10.1145/1265530.1265535) | 溯源可组合、why/where/how 的正式来源 | 不引入 semiring 计算；只借“来源可组合/可核对” |
| **Buneman, Khanna & Tan（2001）**，*Why and where: A characterization of data provenance* — [doi:10.1007/3-540-44503-X_20](https://doi.org/10.1007/3-540-44503-X_20) | why-provenance（哪些证据）/where-provenance（哪段原文） | 用于 evidence item 与 trace 设计 |
| **Li et al.（2016）**，*A Survey on Truth Discovery* — [arXiv:1505.02463](https://arxiv.org/abs/1505.02463) | 来源可靠性与断言真值联合估计；多数票会错；独立/冗余问题 | v1 不做 EM/学习；只用权威矩阵与独立 witness |
| **Booth & Hunter（2018）**，*Trust as a precursor to belief revision*，JAIR 61:699–722 — [doi:10.1613/jair.5521](https://doi.org/10.1613/jair.5521) | 先判来源可信，再做信念修正；信任与信念一起改 | 我们的“来源权威 × 断言类型”矩阵的来源；不引入数值概率 |
| **Booth et al.（2022）**，*Who's the Expert? On Multi-source Belief Change* — [arXiv:2205.00077](https://arxiv.org/abs/2205.00077) | 多来源、可信度未知时的信念变更；不要把来源当全知 | 支持“非 E0 不自动压 E0”；不实现其形式系统 |
| **Belief Merging by Source Reliability Assessment（2016）** — [arXiv:1605.02160](https://arxiv.org/abs/1605.02160) | 按来源可靠性做信念合并；不可靠来源仍需保留可能性 | 支持“候选/两说而非直接删”；不做合并算法 |
| **Snodgrass & Ahn（1985）**，*A taxonomy of time databases* — [ACM DL](https://dl.acm.org/doi/10.1145/318898.318921) | 事件时间/记录时间/有效时间的区分（bitemporal 传统） | 对应 eventAt/learnedAt/recordedAt/validFrom/validUntil |
| **Zep（Rasmussen et al., 2025）**，*A Temporal Knowledge Graph Architecture for Agent Memory* — [arXiv:2501.13956](https://arxiv.org/abs/2501.13956) / [Zep Research](https://www.getzep.com/research/) | 每个事实两条时间线（何时真/何时知）；矛盾时关闭旧事实但留档 | 参考其关闭旧事实；坚持“证据不足只标不盖” |
| **TOKI（2026，预印本）**，*A Bitemporal Operator Algebra for Contradiction Resolution in LLM-Agent Persistent Memory* — [arXiv:2606.06240](https://arxiv.org/abs/2606.06240) | 双时态 + 冲突解决 + provenance 的工程代数；多写者隔离 | 预印本；只借“双时态/可恢复/操作契约”，不照搬算子代数 |
| **LongMemEval（Wu et al., 2024/ICLR 2025）** — [arXiv:2410.10813](https://arxiv.org/abs/2410.10813) | knowledge updates、temporal reasoning、abstention 的评测框架 | 用它设计题类；不自报分数当基线 |
| **LoCoMo（Maharana et al., 2024）** — [arXiv:2402.17753](https://arxiv.org/abs/2402.17753) | 长程对话记忆基准（含事件/时间/多会话） | 同上 |
| **MemoryAgentBench（ICLR 2026）** — [proceedings](https://proceedings.iclr.cc/paper_files/paper/2026/file/fd1eff9dd295df50a41f2521942fa31d-Paper-Conference.pdf) | 增量多轮交互下的记忆评估；检索/冲突/更新等能力 | 关注其 conflict-resolution 评分口径；另见 [arXiv:2610.09193](https://arxiv.org/abs/2610.09193) 对其 conflict 评分的批评（预印本） |
| **Knowledge Conflicts for LLMs: A Survey（EMNLP 2024）** — [ACL Anthology](https://aclanthology.org/2024.emnlp-main.486/) | context-memory / inter-context / intra-memory 冲突分类 | 用于把“原话 vs 摘要”与“记忆之间”分开；不把检索冲突都叫改口 |
| **Mem0（2025）** — [arXiv:2504.19413](https://arxiv.org/abs/2504.19413) | 生产型长期记忆的抽取/更新/检索工程；记忆冲突处理 | 只借工程问题清单；不引外部服务 |
| **Generative Agents（Park et al., 2023）** — [arXiv:2304.03442](https://arxiv.org/abs/2304.03442) | 记忆流/反思/检索（recency/importance/relevance）；`reflection` 可能自证 | 作为“反思可能自我强化”的反例（07 详述） |
| **识海内部同批研究** | 断言模型/证据分级：[02](02-assertion-level.md)；两本时间：[03](03-temporal-graph.md)；五态答法：[04](04-uncertainty-ask.md)；删除：[05](05-delete-forget.md)；来源闸：[08](08-safety-poisoning.md)；沉淀/自省：[07](07-sediment-reflection.md) | 本稿与它们对齐字段与阈值，不重复设计 |

> **外部使用边界**：① 论文数字是自报、任务/数据/模型不同，不能直接当识海基线；② AGM/TMS/ASP 是规范理论，落地要在“小数据、无逻辑闭包、来源不可靠、时间不可靠”的现实里裁剪；③ 2026 年的预印本先当问题清单，不当已验结论；④ 任何“外部系统这么做所以我们也这么做”都需真库样本验证。

### 7.2 风险表

| 风险 | 怎么冒出来 | 缓解 | 看什么 |
|---|---|---|---|
| **把 provenance 当 truth** | “有 E0 就是真的”“有指针就是对的” | 来源只决定“哪一档证据”；用户会记错/说气话/改口；外部会过时/投毒；E0 对“他此刻怎么说”有权威，不保证事实真 | 用户翻案率；纠错率 |
| **用户自述不牢** | 用户测试/夸张/气话/记错；昨天说“我不吃辣”今天吃火锅 | 断言模式 + 范围 + 时间；一次事件不击败习惯；不自动判假；`two`/`ask` | 误伤率；用户反馈 |
| **来源分类错** | 自动消息/agent 伪装成 user；自动提取当 E0；转贴当本人 | 08 的 G0/source.kind 优先；`isAutomatedMessage` 扩展；raw 来源分类；只认 human + 逐字 span | 假 E0 数（目标 0）；审计 |
| **自证/回声放大** | 模型摘要回写 → 被当证据 → 再被引用；派生总结只指旧总结 | E5 不给独立支持；evidence 链打 E5；raw who 复核；派生须依赖链；禁止模型自确认 | 自证指针数；派生链孤儿；重复 echo |
| **自动改口误藏** | 话题词/否定误报；整卡连坐；一改一串 | 自动关；G0–G7；断言级；`two`/`ask`；整卡仅全旧；停线/回滚；β 低基率 | 自动精确率；被藏有效句数；用户“你怎么不记得了” |
| **隐式改口漏掉** | 用户只说“昨天吃了火锅”没明说改口 | 候选 + 读时 `two`/`hedge`；相关时问一句；不自动；接受漏 | 候选召回；明确改口样本；答旧率 |
| **时间错序** | 用 `born` 估时/导入批/`who:memory` 的 at 当序或记于 | eventAt 优先；learnedAt 只认 user raw；导入/估时标未知；不伪造；不批量补 learnedAt | 用估时排序数（目标 0）；错误“当时不知道” |
| **内容与时间混** | 时间估→内容被打存疑；或反之 | 拆 `contentConf`/`timeConf`/`sourceTrust`；时间问题才 hedge；不因时间降内容 | 时间题答法；低置信分布；误伤 |
| **过度反问/过度软说** | 隐式候选取证变审问；全 hedge 怕错 | 只本题相关才问；1 句/轮；7 天冷却/2 次上限；纠错/情绪轮不问；直答对照；不把 echo 全变 hold | offer 率；过度反问/留空；用户嫌烦 |
| **评测自欺** | 小样本、抽自触发池、单审、合成当真实、judge 泄漏 | §6.3 清单；A/B/C 集；双盲 κ；留出冻结；预注册；报告 CI；保留负例；judge 固定 | n、κ、区间、评审记录 |
| **旧数据误迁移** | 126 条改文字/补 learnedAt；11-07 去重挪行号；bump schema 拒读 | 只补元数据；不重写 raw/正文；不补 learnedAt；去重先重映射；不 bump；dry-run+备份 | 迁移前后 diff；版本兼容测试 |
| **性能/存储** | shadow 全库扫；audit 暴涨；50k 写慢；备份风暴 | 只查同键/同话题候选；上限 5；audit 轮转；不额外备份；50k 另评（06） | shadow 延迟；audit 大小；写延迟 |
| **隐私/删除** | shadow audit/quote 复制 PII；删除漏清证据 quote | 不记全文；短片段/hash；隔离/导出规则；D2 覆盖 assertions/evidence/revisionLog/audit | PII 命中 0；删除验证 |
| **并发/回滚** | 多写者、锁、部分写入；回滚不清下游 | 沿用写锁/原子写；revisionLog 单事务；只清自己挂的牌；回滚测试 | 并发测试；回滚后字段一致 |
| **范围膨胀** | 上完整 TMS/论证图/本体/页面/模型 | 明确不做；v1 只做证据项 + 断言状态 + 候选/shadow；延后派生/多跳 | 代码 diff 范围；里程碑 |
| **依赖未落地** | 02 断言/03 时间/08 来源闸未上，本稿无法生效 | 依赖顺序见 §8；先做读时/影子；不拿“设计”当“上线” | 依赖项状态；功能可用性 |

### 7.3 不做清单（明确不借、不做、不报）

**模型/工程**
- 不训练/微调模型、不做 embedding 微调、不接外部记忆服务、不发版；不把 LLM 判断放进写入/检索/答法热路径。
- 不建新数据库/新表/新页面/独立断言索引/独立向量；不另起一套查询 API；断言/信念随卡存、随卡读。
- 不把本稿设计当“已实现”；不把 shadow 结果当线上效果；不承诺没测过的准确率。

**证据与修正**
- 不把 `memory` 回写/`who:me`/自动消息/agent/外部/推断/`origin:user`/有 `evidenceRef` 当作“用户原话”或独立证据；不把 200 字 quote 当全文；不编 quote。
- 不自动把旧话判假、不自动 `supersededBy` 整卡、不自动隐藏、不自动删；不因一句冲突连坐兄弟句；不自动解决冲突；不递归传播。
- 不自动处理隐式改口、规矩/身份/承诺/禁区/PII、跨源世界事实；这些只人工确认或只候选；自动只限普通 fact/preference 的 E0 显式变更，且过线后。
- 不靠扩话题词/否定词/再加正则“提召回”；不把“提到话题”当“说同一件事”；不把计划/气话/引用/规则/一次事件/反问/排比当改口；不因合成集高分打开自动。
- 不把 `confidence` 当概率/校准概率/显示数值；不按 `confidence` 数值判胜负；不批量把 834 条摘要打 0.25；不把 E5 一律当假。

**时间与数据**
- 不拿 `born`（尤其估的/导入批）当事件序；不拿 `who:memory` 的 `raw.at` 当 `learnedAt`；不把导入当知道；不批量补 `learnedAt`；不伪造 `eventAt`；不说“你当时不知道”除非 learnedAt 可靠。
- 不重写/重链旧 raw；不删 `evidenceRef` 指向的行；不在 raw 清理窗口绑新证据；不批量回填 `assertions`/旧 `evidenceRef`/`learnedAt`；不 bump `schemaVersion`（仍 3）；不在真库做写入实验。
- 不设“先开 10% 流量”；0/60、0 正例时不自动；停线触发立即关；不跳过 shadow/盲评。

**评测与表述**
- 不把单审 60 对当金标；不把 0/60 写成“精确率 0%”（应写 0 确认、95% 上限约 4.9%）；不把 704/5,407、54.7 句当已复核（口径待核，本稿复算 911/6,818、89 张/7.9 句）。
- 不把合成集/角色扮演 100% 当真实；不用模型自己当唯一 judge；不泄漏题面；不拿同一批数据调参又报成绩；不报无 n/无区间的“提升”。
- 不把“候选多/召回高”说成“更懂用户”；不把“答得谨慎”当“答得准”；不拿 89.0/自建指标充第三方证据。

**产品/伦理**
- 不自动替用户改主意；不替用户补“作废原因”；不把用户一次行为定性成性格/长期偏好；不因自动改口把用户原文藏到查不到。
- 不删除用户记忆；不把沉底/归档说成删除；不把本机 PII 写进 audit/导出；不拿记忆做外发（与 08/05 一致）。
- 不承诺“绝不会错”；只说有据到哪一档、哪句被谁改、怎么回滚。

---

## 8. 复现口径、依赖与边界

### 8.1 本文数字怎么来的（只读）

- **库**：`C:\Users\Administrator\.dsh\consciousness-seas\main\data.json`（15:37:42 快照）；活跃 = `!dead && !archived && !quarantined`（955）；`activeAll = !dead && !archived`（955，6 张隔离卡已归档）。raw 逐条读回按 `evidenceRef.file/line`（非空行计数），核 `who`、`text.includes(quote)`；126/126 可读、quote 0 不一致。
- **标签**：用工作副本 `lib/usage.js:usageOf(p,{evidenceWho})` 在 955 活跃 + 126 有指针卡上重算；`evidenceWho` 来自 raw 行 `who`。
- **改口**：复刻 `lib/contradict.js` 的 24 个非宽泛话题词表（跳过 memory/project/plugin 三个 broad），对 955 活跃卡两两取共享话题对，调用工作副本 `conflictBetween`（含 15:13 的长卡断言级路径）；候选 6,818、触发 911（assertion 894 / topic 17）；写入模拟 = 每张卡当新写、只与更早 id 比、每卡最多 5 命中：104 新卡 / 378 命中 / 89 旧卡；命中旧卡 `splitAssertions` 均 7.9 句（最大 24）。含 6 张隔离卡（961）同法：7,105 / 917；105 / 382 / 91 旧卡；7.8 句。四道闸按新断言文本：变更词 → ≤60 码点 → 无问句/无“不是…而是” → 无规则词：224 → 164 → 136 → 88。随机 12 对人工看（单审、非盲）：0 确认为改口。
- **对照 02**：02 报 704/5,407、87 张旧卡、54.7 句；我复算不出这两个数（候选预筛时点/词表/写入模拟计数口径可能不同；54.7 与全库 9,008 句 / 955 卡 ≈ 9.4 句/卡矛盾）。**本稿采用自己的复算，同时保留 02 的 0/60 人工复核**；不把 54.7 当论据。
- **口径差异的结论不变**：触发量 10²–10³、确认 0、自动改口不可用、整卡连坐风险真实（89 张旧卡 × 均 7.9 句；若把旧卡整张藏掉，仍是“一句撞词连坐多句”）。

### 8.2 没做/不能声称的（边界）

- **没有改代码、没有写真库/live/raw、没有发版**；本文件是唯一产出。
- 没有做双人盲标、没有抽 raw 正例、没有重训/标注模型；0/60 是 02 的单审，不是金标；本稿的 12 对也只是单审抽看。
- 没有在真库上跑 shadow（因为本稿只设计，belief 代码未实现；现有 `DSH_CONFLICT_AUTO=shadow` 是改口 shadow，不是本稿信念评估）。
- 没有做写入路径原样回放（只有“每卡当新写”的模拟）；没有测 50k 下 shadow/物化成本；没有做并发/回滚真机演练。
- 没有验证 live 与工作副本逐行一致；`ask-policy.js` 15:42 刚落工作副本，未接 live；02/03/04/05/08 的代码是否全加载以各自文档/上线记录为准。
- 没有把“用户确认”接入真实产品；确认/怀疑的 3 条旧账（#141/#142/#218）未清；`open` 48 条未重标。

### 8.3 依赖与建议顺序

本稿是“证据/信念层”的设计，落地依赖三件先行：

1. **08 的来源闸（P0）**：自动消息/agent/转调不再写成 `user`，`sourceClass`/`isAutomatedMessage` 扩全；否则 E0 不可信，证据本体白搭。
2. **02 的断言落盘（新卡 + 读时兜底）**：`aid/span/hash/state` + `assertions[]`；否则“断言级修正”没有落点。
3. **03 的时间字段**：`eventAt/learnedAt` 及 raw 区分；否则改口顺序永远只能靠估的 `born`。

在这三件基础上，本稿的顺序：

- **Step A（只读/读时）**：`evidenceTier`/`provenance`/`usage`/`trace` 读时翻；126 元数据补丁（需批准）；`confidence` 分档；不改状态。
- **Step B（shadow）**：纯函数 `beliefEval`/`beliefStateOf` + `audit-belief`；新写入后只写 audit；补 200 对 + raw 正例盲标；全程不写库。
- **Step C（人工）**：`memory_confirm/doubt` 带 assertion、`memory_add` 显式 `supersedes`；人工确认 L5；逐句 trace；回滚演练。
- **Step D（窄自动，仅过线）**：普通 fact/preference、E0 显式变更、断言级、G0–G7；`DSH_BELIEF_MODE=auto` 可按类开；观察 4 周；停线即关。
- **永远人工/候选**：隐式改口、规矩/身份/承诺/禁区、非 E0、跨源世界事实、整卡级。

### 8.4 给 lead 的三个拍板点

1. **126 条自证指针是否做“只补元数据”的一次性回填**（`evidenceSource='memory'`、`evidenceRef.self=true`、`provenance='memory'`；不碰正文/raw/learnedAt；dry-run + 备份 + 前后标签对拍）。收益：数据层与展示层一致；风险：低。
2. **是否批准 §6.1 的标注计划**：200 对候选盲标 + 60 已知负例 + 100 随机负例 + raw 显式改口 ≥30 正例 + 证据档/时间/答法小集；门槛按 §6.2（自动 95%/CI 下限 85%/≥30 正例；已知负例 0 误改）；双盲 κ≥0.7；真库只读。
3. **开关统一**：`DSH_BELIEF_MODE=off|shadow|candidate|auto` 与现有 `DSH_CONFLICT_AUTO` 合并口径；默认 shadow/off；改口自动仍只走一条路径；避免两套判定同时写库。另建议在 `00-overview.md` 的“改口”数字旁注明“704/5,407、54.7 句口径待核；本稿复算 911/6,818、89 张/7.9 句”（本轮不改 00 文件）。

### 8.5 三句话收尾

**先把“凭什么信”做实**：证据能追到 raw 的哪个字、哪一档、哪句；126 条自证改标 E5、新写只挂 E0、〔有原话〕只给逐字。
**再把“什么时候改”降级**：自动改口保持关，真库只跑 shadow；候选 + 两说/一句问；断言级最小变更，整卡仅全旧；每步可回滚。
**最后才谈“改对了”**：200 对盲标 + raw 正例 + 双盲 + 门槛；过 95%/85%/30 正例才开窄自动；否则一直影子——**宁可答得软，不把有效记忆藏掉**。
