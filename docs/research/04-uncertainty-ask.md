# 研究 04 · 不确定、会问、纠错传播闭环

> 2026-12-26 · 只读研究。没改源码、live、真库、raw；所有数字来自 `main` 库与 `~/.dsh` 日志的只读快照。
>
> 代码对象：工作副本 0.7.7。12-26 15:20 核对过：`lib/uncertainty.js`、`tools-uncertain.js`、`review.js`、`inject.js`、`tools.js`、`usage.js`、`asktype.js`、`gap.js`、`searchlog.js` 等与已装 live（`~/.dsh/profiles/desktop/node_modules/dsh-consciousness2`）SHA256 相同。真库里 0 条待复核、0 条冲突、当前检索日志 0 次判分，不说明代码没上线，说明**这套闭环还没被用起来**。
>
> 快照：`main` 981 点 / 961 活 / 9 沉底 / 11 归档 / 4198 边；注入日志 3,628 轮（12-10 18:58 → 12-26 15:26，本地）；当前检索日志 3,738 次（12-05 04:34 → 12-16 11:31），判分 **0** 次；更早的 `consciousness-search-log.jsonl.bak-1115`（11-07 → 11-14）里只有 8 次判分（4 hit / 4 miss）；拒答日志 254 条（11-19 → 12-05）；pick-log 16,744 行。

## 0. 三句话

1. **零件大半在，闭环没转。** 置信度、确认/怀疑、待复核、拒答、反问、判分、校准报表都有代码；但真库里 `confidence` 几乎是一个常数（857/961 = 89.2% 都是 0.85），`needsReview`、冲突、`supersededBy` 全是 0，当前检索日志判分 0/3,738（更早备份里只有 8 次），`memory_search` 最近 10 天没有落盘——线上真正走的是注入，而会问/拒答/判分的大半零件只长在 `memory_search` 上。
2. **最该补的是“答法”。** 不删记忆、不加硬门槛；先在代码里算出五态：直答 / 软说 / 两种说法 / 反问一句 / 留空，注入和检索两条路都显示同一句「答法」。这比加一个新模型、一个新页面有用得多。
3. **写入缺的“谁/哪天/哪个”没有地方存。** `memory_add` 不接 `born`、不接 `open`、不接缺槽；`born` 一律落成写入时刻并标“估的”（861/961 = 89.6%）；47 张卡挂着 `open`（4 张约定、43 张非约定卡），却没记录缺的是什么。结果：`〔还没说清·可反问〕` 出现在 39.7% 的注入轮次里，但真到该问时，没有哪一句是点名问缺口的。

---

## 1. 现有零件：哪些串上了，哪些断了

### 1.1 一张总表

| 零件 | 已经串上的 | 断点 / 空转 | 最小修法 |
|---|---|---|---|
| `confidence` | 写入 `guessConfidence` / 显式传入（`writer-js.js:272`）；检索乘 `rankWeight`；注入标“内容不确定”、估日期；`memory_trace` 显示“很确定/大体确定/半信/存疑” | 89.2% 卡是 0.85，98.8% ≥0.7，<0.5 只有 4 条；`source` 缺 832 条、`timeConfidence` 缺 835 条；`normalize` 没人调；不是概率，没校准 | 写成“档”，不当概率；写入落 `source` / `timeConfidence`；别拿 `confidence` 数值做硬门槛 |
| `rankWeight` | `uncertainty.js:138`；`memory_search` 乘；注入 `_rank` 乘；`test:trust` 过 | 公式 0.8+0.45c：默认 0.85→1.1825，确认 0.95→1.2275，**只多 3.8%**；怀疑 0.25→0.9125（−22.8%）；注入多 ×0.8 / ×0.75，检索没有；后面还有 +0.30/+0.25/+0.12 等加法项，±4% 的确认效果容易被盖掉；`neutralMood` 时整个不算 | 两边共用 `trustFactor`，**最后一步乘**；确认/存疑/待复核分档 |
| `confirm` / `doubt` | `tools-uncertain.js`；改 confidence、verifiedAt；传播待复核；`memory_trace`；`test:review` 过 | 轮转 audit 里 0 条 `memory-confirm/doubt` 行（真库 0.7.7 上线后没有调用痕迹）；旧账 2 次怀疑（0.25）、3 条 verifiedAt（其中 2 条是那两次怀疑）；`doubt` 把 `source` 覆盖成 `guess`（丢来源）；`confirm` 不清 `doubtWhy`；`verifiedAt` 同时被怀疑/确认写，语义混；`source=guess` 且 confidence=0.95 的 #141 很可能是“怀疑后又确认”留下的 | `source` 不因怀疑而改；加 `doubtedAt` / `confirmedAt`；`verifiedAt` 只给确认；`confirm` 清 `doubtWhy` 和缺槽 |
| `needsReview` | `review.js`；`confirm`/`doubt`/改口都挂；`usageTag` 显示 `·待复核`；注入图例；`memory_trace`；测试过 | 真库 0 条、注入日志 0 次曝光；`memory_search` 不显示；没有“待复核列表”入口；实体传播没稀有度门槛；没有过期/自动清；`memory_list` 的 `open/rule` 参数是摆设 | `memory_search` 也显示；加 `memory_list` 待复核过滤（或一个只读清单）；实体传播加 df 门槛；仍只挂牌，不自动改结论 |
| 改口 / 冲突 | `contradict.js` v2 → `conflictBetween`；`supersededBy` + `validUntil`；`verdict.js` 问“现在/当时”调序；`conflictNote`/`supersededNote`；12-26 已清掉旧误标 | 真库现在 0 冲突、0 失效——这条链路**没有真实数据可验**；`verdict` 只在 `memory_search`，注入侧没有 intent；没有“两条都真”的判定，也没有和新 `needsReview` 接的“两种说法”输出 | `answerPolicy` 的 `two` 用 conflict/factKey/同题+分差；`timeIntent` 也进注入 |
| `asktype` | `asktype.js`：time/result/exist；检索 +0.06 调序 | 只调序，不改答法；不判断日期是不是估的；无测试；只在 `memory_search` | 作为 `answerPolicy` 输入：问时间 + 估日期 → 软说/反问；问“当时/现在” → 接 `verdict` |
| 缺口 / 拒答 | `gap.js` 物件名册、差一字反问；`refusal.js` 四种口径；`knownNoDetail`；`_confirmPick/_confirmLine`；254 次拒答里 119 次（46.9%）带反问/确认 | 没有记“问得对不对、对方答了没、答完坑填没填”；没有统一成答法；只在 `memory_search`；`gap-confirm` 的 5 次、`shape-confirm` 的 17 次问完就完了 | 归并进五态；`ask` 的命中/回答进日志；注入也接；不改现有话术口径 |
| `ambiguityAsk` | `ambiguity.js`：同一主人同一事件、东西不同；一样新→问哪件；差 ≥3 天→猜一个+报另一件 | 只认“那件被偷了的东西”这种窄句式；`ask` 分支返回 `logId:null`（`tools.js:3014`），判分/日志都拿不到；只在 `memory_search`；不覆盖一般“两种说法” | 修日志；一般“两种说法”交给 `answerPolicy`；不扩大正则 |
| `memory_ask` | `tools.js:4353`：问“累/没事/老提起/随便”四种情绪式追问建议 | 跟记忆缺口无关；注入不提示调它；没有次数限制；不能解决“缺哪天” | v1 不接；缺槽交给 `answerPolicy`，别让它俩打架 |
| `memory_judge` | 工具；`logId` 校验；miss/wrong 必须带 `expect_id`；写 searchlog + feedback；HTTP `/consciousness/search-log?calibrate=1` | 当前 **0/3,738**（旧备份 bak-1115 有 8 次：4 hit / 4 miss）；`feedback.jsonl` 不存在；`calibrationReport` 硬编码 `CUR=0.12`（和 `confHigh=0.8/confMid=0.4` 不是一套），样本门槛 12 太低；评分不改任何记忆/权重 | 判分只做“检索准不准”的报表，不动真假；门槛 30/桶；先离线 |
| `open` | 47 条 `open:true`；`〔还没说清·可反问〕`；图例“还没说清的可反问”；40% 轮次带它 | 43/47 不是约定；没有“缺什么”；和“还没完”混用；被图例鼓励成“见着就问”；真到问的时候又不知道问哪句 | 不再把 `open` 当“可反问”；新写 `gaps`；图例改成“标了〔缺…·可问一句〕才问” |
| 缺槽 `gaps` | 没有 | `memory_add` 不收 `born`、`open`、缺槽；`memory_list` 的 `open/rule` 参数没实现；没有“问过几次/什么时候问过” | 新增 `missing`/`missingAsk` + `born`；存 `gaps`；单问+冷却；答了由 `memory_date`/`confirm` 清 |

### 1.2 真库是什么样：数字先摆

**置信度分布（961 条活卡）**：0.85 有 857 条（89.2%），0.80 有 46 条，0.90 有 33 条，0.95 有 10 条，0.92 有 3 条，0.60 有 8 条，0.40 有 2 条，0.25 有 2 条。≥0.7 共 949 条（98.8%），<0.5 只有 4 条。

**来源与时间**：`source` 有字段的只有 129 条（he 122 / her 4 / guess 3），832 条没写；`timeConfidence` 有字段的 126 条（0.3 有 121、0.9 有 5），835 条没写；`bornEstimated:true` 有 861 条（89.6%）。按 `uncertainty.js` 的推导，生效的时间置信 <0.5 的正好是这 861 条。`verifiedAt>0` 3 条；`doubtWhy` 2 条（#142、#218）。

**其他**：`needsReview` 0、`conflictWith` 0、`supersededBy` 0、`validUntil` 0、`reviewedAt` 0；`open` 47（其中约定 4，其余 43）；`evidenceRef` 121（都是 he）；`alias` 296；`entities` 585；`factKey` 15；`flat` 32。

**这意味着什么**：
- 现在这套 `confidence` 没有区分度。写的时候 `guessConfidence(text)` 默认给 0.85（`writer-js.js:148-153`），除非文本里有“气话/玩笑”或“可能/大概”，否则全是 0.85。0.85 和 0.95 之间的差别，在排序上只值 3.8%。
- “哪天”基本靠估：89.6% 的卡没有真实事件时间。好消息是显示层没冒充——`bornLabel` 显示“时间未知”、`markText` 补“（大概是：日期是估的）”、注入把日期改成“大概 N 周前那阵子”（`analysis.js:22`、`inject.js:459-470`）；坏消息是写入层**没有地方接真实时间**，所以永远只能估。
- `source` / `timeConfidence` / `verifiedAt` 这套“两本账”设计是对的，但 `normalize` 从没被调用（全仓没有调用点），写入层也不落这三个字段。设计在纸上，数据没跟上。

### 1.3 三个最要命的断点

**断点一：上线的是注入，不是检索。**
检索日志最后一条是 12-16 11:31；注入日志到 12-26 15:26 还在长（3,628 轮，其中 3,250 轮带非空问句、3,174 轮带 related）。也就是说：最近 10 天，`memory_search` 没有落盘，而“会问/拒答/判分/conf/ambiguityAsk/weakNote”几乎全挂在 `memory_search` 上。注入侧只有“卡片 + 标签 + 图例 + 纠错提示”，没有 `conf`、没有 `newNeedsReview`、没有“两种说法”的判定。**修在检索上，线上看不见；必须两条路都接同一个 `answerPolicy`。**

**断点二：信任回写两边口径不一致，而且效果太小。**
- `memory_search`：只乘 `rankWeight(p)`（`tools.js:1966`），且 `neutralMood` 时跳过；不乘 `needsReview`，没有 `<0.4` 的 ×0.8。
- 注入 `_rank`：`rankWeight` ×（`confidence<0.4` 时 ×0.8）×（`needsReview` 时 ×0.75）（`inject.js:1152-1159`）。
- 效果：以默认 0.85 为基准，确认 0.95 只 +3.8%；怀疑 0.25 在检索里 −22.8%、在注入里 −38.3%；怀疑+待复核在注入里 −53.7%。而 `memory_search` 在乘完之后还会加：实体/结构 +0.30/+0.20、近期 +0.25、问时间 +0.12、asktype +0.06；`title` +0.45 虽在乘法前，但后续这些加法足以把 ±4% 的确认效果盖掉。
- 文档 `docs/信任回写.md` 说“两边口径一致”，实际不一致（`needsReview`、`<0.4` 的 ×0.8 只在注入）。这不是小账：如果照文档去做 A/B，会量到错的东西。
- 另外 `doubt` 会把 `source` 改成 `guess`（`uncertainty.js:125`），`confirm` 只在 `source` 为空时才补 `he`（`:116`）；#141 现在是 `confidence=0.95、source=guess、verifiedAt=2026-11-07`。确认/怀疑的“来源”语义已经混了。

**断点三：`open` 被拿来当“可反问”，缺槽却没有数据模型。**
- 47 张 `open` 卡里 43 张是非约定的经历/感受/规矩卡（多数是旧卡），不是“缺谁/哪天/哪个”；但注入图例写“还没说清的可反问”，卡片贴 `〔还没说清·可反问〕`。在 3,628 轮注入里，**39.7% 的轮次至少带一张 open 卡**，open 卡占全部曝光行的 11.8%（1,665/14,135）——因为核心层会轮转这些卡。模型要么当成耳边风，要么真去问，代价都是错的。
- 真正缺的信息没有字段：`memory_add` 的参数表（`tools.js:145-235`）没有 `born`、没有 `open`、没有缺槽；`born` 只能走 `memory_date` 后补（非估的 100 条里，`bornFrom=user` 只有 4 条、`promise` 5 条，其余 91 条来源不明）。
- `memory_add` 的描述里写着“正文：谁、什么时候、说了什么”，`memory_add` 的回执里还提醒“没写我当时感觉到…以后要问就得靠正文猜”；可这些东西不进结构化字段，检索时无法按“缺哪天”去问，只能在正文里碰运气。

**另外几处小但扎眼的**：
- `memory_search` 的 `conf` 算出来了（`tools.js:3947-3957`），但输出 schema 只有 `ok/log`（`:1323-1326`），render 只打印 `log`，日志也不记；全仓没有消费方。阈值 0.8/0.4 的注释说“370 题分桶量出来的（见 docs/评测-topk.md）”——这个文档现在不存在，无法复核。
- `memory_search` 不显示 `needsReview`/`·存疑`（只显示 `markText` 的“内容不太确定/日期是估的”和 `conflictNote/supersededNote`）；`·存疑`/`·待复核` 只在注入和 trace 里。模型若走 `memory_search`，看不到“待复核”标签。
- `inject.js:52` 导入了 `markText` 但没用；`uncertainty.js:101` 的 `normalize` 没调用；`sourceOf` 把 `bornEstimated` 推成 `source=guess`（`:73-75`），把“时间估的”误读成“内容来源是猜的”。这几处要在动 `source` 语义前一起理。
- `memory_list` 的 `open` / `rule` 参数（`tools.js:874-875`）没有被 `execute` 使用（`:927-930` 直接列最近几条），也没有待复核过滤。
- `ambiguityAsk` 的 `ask` 返回 `logId:null`（`tools.js:3014`）；另有两处拒答/确认在 `logId` 声明之前早退。`memory_judge` 因此漏了最容易判的 `miss`（虽然后来在 wrapper 里给“没记过”补了日志，但“问哪件”这种 ask 没有）。

### 1.4 现有“会问”的六个入口，各说各的

1. **缺口闸（`gap.js:140-178`）**：问“那台/那艘 XX”，名册没有、只差一个字 → “你说的是「A」，我这儿记的是「B」——问的是这个吗？”；完全没这物件 → “我没记过”。254 次拒答里 `gap` 10 次、`gap-near` 12 次。
2. **形状闸确认（`tools.js:991-1021`）**：拒答前先问“你说的是不是《…》？”；`shape-confirm` 17 次、`gap-confirm` 5 次。问时间的题不走这条（`timeQ` 直接 return null）。
3. **有这事、没细节（`refusal.js:42-65`）**：`shape-near` 85 次、`gap-near` 12 次。给一条沾边标题，再问“给个大概时候/当时在哪儿”。
4. **对象歧义（`ambiguity.js`）**：同一主人、同一事件、两个东西、一样新 → “问哪件？”；差 ≥3 天 → 先猜一个再报另一个。只覆盖“那件被偷了的东西”这类句式。
5. **检索的软提示**：`_uncNote`（“这条我没太大把握，你再确认一下”，`tools.js:3885`）、`_weakNote`（“这条我对得不准，你自己再核一眼”，`:3105`）、`_verdictNote`（按现在/当时排）、`_supNote`（数值“更早的…”）。这些是“软说”，不是“问”。
6. **纠错提示（`inject.js:1765-1774`）**：用户说“你记错/不是这样/说错了/…”时，注入提示“先问清是哪一句（别猜是哪条），再 `memory_annotate`；整条虚就用 `memory_doubt`”。这条**已经在注入侧**，但它只认 8 个正则，没挂到“刚显示过哪几条”的 id 上，也没有记录“问完没有、改没改”。

六个入口里，真正落到“只问一句”的只有 1、2、4；4 的 ask 不落日志；1、2 的口径不统一；5 只会软说；6 靠正则和模型自觉。合并成一个五态 `answerPolicy` 是最小改法——不是新造一套，是把已有的六种提示收进同一个口径。

---

## 2. 两条都像真的、证据不足、可信度低：怎么答，哪条进上下文

### 2.1 先定一条原则：进上下文 ≠ 敢下结论

低置信、待复核、有冲突的卡，**不该被藏起来**（低置信不是不存在；docs 也明确“只降权不硬闸”）。该变的是“怎么答”：

- 进上下文：仍然让模型看到那条/那两条，带清标签；
- 下结论：由代码算出的「答法」决定——直答、软说、两种说法、反问一句、留空；
- 模型不再自己猜“这条能不能信”；也不给它看 `confidence=0.83` 这种假概率。

这也是外部资料里最一致的一点：**abstention 不是靠模型自己“感觉不确定”**。AbstentionBench 在 20 个数据集、约 3.5 万道不可答题上测 20 个前沿模型：推理微调平均让 abstention 掉 24%，规模几乎没用；系统提示能救一点，但救不了根本。CRAG 用“检索置信度”触发不同动作；Self-RAG 用 reflection token 决定要不要检索、检索到的支不支持。共同点是：**决策在生成之前、由信号触发**。

### 2.2 五态答法

| 态 | 什么时候（按优先级从高到低） | 说什么 | 上下文里放什么 |
|---|---|---|---|
| `ask` | ① 现有缺口闸/形状闸已判定“可能是另一条”：问“是不是《…》/问的是这个吗”；② `ambiguityAsk` 判定“两件一样新”；③ 命中卡的 `gaps` 正好是这题缺的槽（问时间缺 `when`、问谁缺 `who`、问哪件缺 `which`），且这题没问过、没超冷却 | **只问一句**；给选项就 2 个选项，不给选项就一个具体问题；问完就停，不列清单 | 两条都放（问哪件时两条都给它看标题）；或命中卡 + 缺槽注明 |
| `two` | ① 未决的 `conflictWith`；② 两条都 ≥0.7、都在前 3、同主题（标题相似 ≥0.6）或同 `factKey`/同实体，且分差 `(s1−s2)/s1 ≤ 0.2`；③ 改口且问“现在/当时”判断不出来 | “这事有两条对不上：一条是 A（哪天），一条是 B（哪天）；我不替你定。”或“以前说是 A，后来改成 B”；不硬选一边 | **pair lock：两条都必须进**；各带日期/原话/旧说法标签；limit 为 1 时允许给 2 条 |
| `hedge` | 单条能答，但：内容置信 0.4–0.7；挂着 `needsReview`；问时间而日期是估的（`timeConfidence<0.5`）；检索只有弱路径（`_uncNote`/`_weakNote`）；或只有摘要、没绑原话而问的是原话/精确值 | “大概是 X，别当板上钉钉”“这条还挂着待复核，先当参考”“具体哪天没记准（时间估的）”“我记的是摘要，不一定是原话” | 命中卡照放，标签照旧；不删、不换 |
| `hold` | 没记过（`notRecorded`）；有这事没细节（`knownNoDetail`）；`confidence<0.4` 且没有可问的槽；硬闸拒答；零命中/全弱 | “没记到，不是想不起来”“有这事，没记到这么细”“这条我自己也存疑，不敢当答案”；不补细节 | 沾边卡放 1 条并标“只是挨着”（现有 `nearTxt` 已在做）；没有就不端 |
| `direct` | 其余：证据硬、信任正常、没有缺槽/冲突/待复核 | 照答；`two`/`hedge`/`ask` 的附加说明一律不加 | top1 为主；不额外加解释 |

判据的数字，尽量沿用现有口径，不另造一套：
- `confHigh=0.8`、`confMid=0.4`（`tuning.js:36-37`）——**但先说明：这是旧注释里的“370 题分桶”，当前找不到 `docs/评测-topk.md`，先当暂定值；等有判分样本再校。**
- 内容置信：`<0.4` → 留空 / 可问；`0.4–0.7` → 软说；`≥0.7` → 正常。默认 0.85 落“正常”，**只有 `verifiedAt>0` 的 0.95 才算“确认过”**（真库 0.95 有 10 条，其中 `verifiedAt>0` 只有 1 条；全库 `verifiedAt>0` 共 3 条，另 2 条是被怀疑的 0.25，不能只看数）。
- 时间：`askType==='time'` 且 `bornEstimated`（或 `timeConfidence<0.5`）→ 不说具体日子；有 `when` gap 才问，没有就软说“时间估的”。**861 条旧卡不会因为“日期估的”就自动被问**——只在有 `gaps` 时才问。
- 分差：日志里 top1–top2 分差 <0.1 只有 28/2,438（1.1%），<0.2 只有 74（3.0%）；所以用 0.2 做“同题接近”门槛，只抓真正贴脸的，不误伤 98% 的正常检索。
- `two` 不能只靠分差：第二条必须同题/同实体/同 factKey/有冲突边；否则两条碰巧分数接近也会被摆成“两种说法”，那是噪音。
- 显式改口（`supersededBy` + `verdict`）：问“现在”/“当时”能判出来 → `direct` + 旧说法说明；判不出来 → `two`（旧/新并列）。不要把旧说法当冲突，也不要把新说法当唯一真相藏掉旧的。

### 2.3 决策顺序（写成纯函数，可单测）

```
输入：query、askType、timeIntent、ambig（ambiguityAsk）、候选 top（含 rel/score/confidence/
      needsReview/conflictWith/supersededBy/bornEstimated/evidenceRef/gaps）
输出：{ mode, reason, ask?, pair?, note? }
```

1. 现有硬闸已给出结论（没记过/没细节/确认问句/名字差一字）：沿用原文案；`ask` 的进 `ask`，`notRecorded`/`knownNoDetail` 进 `hold`。**不重写拒答话术**。
2. `ambig.kind === 'ask'` → `ask`；`ambig.kind === 'guess'` → 沿用“先答 A，另报 B”的说明（可归 `hedge` 或保持直答加注）。
3. 若 top1 的 `gaps` 命中本题所问的槽，且不在冷却/次数内 → `ask`（只问这一句）。
4. 若未决冲突或“高信任同题接近对” → `two`（pair lock）；若 `supersededBy` 且 intent 明确 → `direct`（并保留旧说法说明）。
5. `confidence<0.4` → `hold`（若有可问槽，前面第 3 步已抓住）；`needsReview` → `hedge`；`0.4≤c<0.7` → `hedge`；`timeQ && bornEstimated` → `hedge`；弱检索/纯语义/低覆盖 → `hedge`（沿用 `_weakNote` 的触发条件）。
6. 其余 → `direct`。

**顺序的理由**：缺槽和歧义是“问一句就能解决”的问题，优先于硬猜；冲突/两说是“说出来让人决定”；低置信和待复核是“说清楚不确定”；硬拒答只在现有闸已经明确“没有”时发生。`hold` 不滥用——现有拒答记录 254 条（11-19 → 12-05，和检索日志不是同一时段，不能直接相除），不能把“检索分低”都升级成“没记过”。

### 2.4 哪条进上下文：具体规则

- **top1 永远进**（除非硬闸）；低置信/待复核的卡不删、不藏，只标。
- **`two` 时 pair lock**：两条都在前 3 就都进；`pickDiverse` 可能因为“同主题最多 3 条”或 `limit` 把第二条压掉——在 `pickDiverse` 之后强制补回 pair，且 `limit=1` 时允许 2 条。这一条不写，`two` 就是空话：模型只看到一条，怎么“两种说法”。
- **`ask` 时**：问“哪件”就把两条候选都放（标题够它问）；问“哪天/谁”就放命中卡 + 缺槽说明，不再多塞别条。
- **核心层/最近层**：不是按查询选的，不因答法被筛；但若核心层里出现待复核/旧说法/缺槽，照常带标签；**核心层不因为低置信被筛掉**。如果核心层里有一条是 `two` 的一半，另一条在 related 里补上，让模型能看到两条。
- **数字不藏着**：`conf` 现在没人看，建议改成文字答法进 `log`（`【答法】两种说法…` / `【答法】先问一句：…` / `【答法】留空：…`），并写进 searchlog 的 `ap` 字段；注入侧写进 pick-log/inject.log。**不进 log 的字段等于没发生**——`logId` 就是这么拖到 12-04 才补的。
- 用户侧不显示 `confidence` 数值；“日期是估的”“只有摘要”“待复核”“确认过”用词，不用分数。

### 2.5 三句现成的话

- 两种说法：“这事有两条对不上：一条是 11 月 2 号说的『借出去了』，一条是 12 月 20 号说的『还在家里』。我不替你定哪个对——你现在认哪条？”
- 反问一句：“你说的是哪部手机？11 月那部，还是 12 月换的那部？”
- 留空：“这个我没记到，不是想不起来——是真没写过。你给个大概时候，我再翻一遍。”

### 2.6 外部依据（只借问题意识，不照搬数）

- **AbstentionBench**（Kirichenko et al., 2025, FAIR）：20 个数据集、约 3.5 万道不可答题；六类场景里“欠指定上下文/欠指定意图”和“假前提”最难；推理微调平均使 abstention 掉 24%；系统提示有用但治标。→ 我们需要“代码算答法 + 提示”，不能只靠模型自觉；缺槽属于“欠指定”，应该问而不是硬答。
- **LongMemEval**（Wu et al., 2024）：500 题，五项长期记忆能力，明确包含“知识更新”和“abstention（假前提 30 题）”；商用系统只有 30%–70%，长上下文模型掉 30%–60%；结构化阅读/Chain-of-Note 能加约 10 个点。→ “两种说法/新旧”和“留空”要单独进评测，不能只量 top1。
- **QuestBench**（Li et al., 2025, NeurIPS D&B）：把“信息不足、最多问一句”形式化为缺一个变量；模型在 Logic-Q/Planning-Q 只到 40%–50%，且“会解完整题”不等于“会问对问题”。→ 不能把“该问哪句”交给模型临场想；系统要给出一个具体问题（或 2 个选项）。
- **CLAMBER**（Zhang et al., ACL 2024）：12K 歧义查询；现有模型识别/澄清歧义的能力有限，CoT/few-shot 帮助有限，澄清问题质量差。→ 歧义先“摆两条”或“给 2 个选项”，不要开放让模型自由发挥。
- **澄清预算**（Rajput & Vogelstein, 2026）：把“问不问”建成带预算的约束决策；无约束的交互系统会低效地滥用澄清；在预算约束下，命中率提高、提问率反而下降；收益来自“问得准”而不是“问得多”；预算-收益曲线是递减的。→ 只问一句、只问“答案依赖的槽”，有次数上限；不要每轮都问。
- **置信校准**：Guo et al. 2017 让深层网络置信更校准（温度缩放）；Xiong et al. 2024 发现 LLM 口头置信普遍过度自信，黑盒方法与白盒差距不大但白盒更好（AUROC 0.522 vs 0.605）；后续也有工作提醒 ECE 本身会骗人（“Calibrated Is Not Informative”, 2026，预印本）。→ 本文不把 `confidence` 当概率；先有判分样本，再谈校准；先看“答法对不对/答案对不对”，不刷 ECE。
- **选择性分类**（Geifman & El-Yaniv, 2017）：风险-覆盖权衡；允许按目标风险拒答。→ 我们要量“留空/反问的代价”（覆盖率 vs 硬答率），不能只量“拒答率降了”。
- **CRAG / Self-RAG**：检索置信度触发检索动作；reflection token 让模型在检索前/后自行判断支撑、相关性、有用性。→ 答法要在生成前算好；`two`/`hold` 都是“检索评估器”的输出，而不是让生成器临场发挥。

### 2.7 明确不做

- 不按 `confidence` 硬筛卡片（低置信不是不存在；真库只有 4 条 <0.5，筛掉也省不了噪音，只会丢答案）。
- 不把每条都加“可能/大概”——AbstentionBench 也强调 precision；答得对的控制组必须直答。
- 不把“两种说法”做成列表轰炸：最多两条；超过两条先说两条 + 总数（沿用 `ambiguity.js` 的写法）。
- 不问“你问的是哪个/哪天/谁”的清单；一次只问一个槽。
- 不在同一轮既纠错又问缺口（会变成审问）；纠错提示优先。

---

## 3. 写入缺“谁/哪天/哪个”：记住这个坑，之后只问一句

### 3.1 现在为什么记不住这个坑

- `memory_add` 参数表没有 `born`、`open`、缺槽；`open` 只在 `memory_promise` 里被内置写为 true（`tools.js:4931`），模型通过 `memory_add` 传不进去。
- 不传 `born` 时，`writer-js.js:239-241` 把 `born` 设为写入时刻，`bornEstimated=true`。861/961 都是这么来的；`memory_date` 只能事后补（非估的 100 条里 `bornFrom=user` 4 条、`promise` 5 条）。
- 47 张 `open` 卡：4 张是约定（用法标签走“约定”分支，不受 open 影响）；43 张是非约定卡（多数是旧卡）。这些卡 `open` 的语义是“这件事还没完/想不通”，不是“缺一个事实槽”。把它当“可反问”，既问不出具体问题，又提高了问的频率。
- 真库里的缺槽案例其实很多：问时间 → 861 条估日期；问“哪件” → 47 张 open + 多张同题卡；问“谁” → `target`/`entities` 常空。但没有一条被记成“缺 X，以后要问”。

### 3.2 最小数据模型

在卡上存一个小数组（只存槽位和问法，不存长文本）：

```
gaps: [{ slot: 'who' | 'when' | 'which' | 'what' | 'where',
         hint: '那天大概啥时候？',   // ≤40 字，一句
         at: 1798... }]              // 最多 2 个
```

写入参数（`memory_add` 新增，均为可选、向后兼容）：

- `missing`: `['who' | 'when' | 'which' | 'what' | 'where']`，最多 2 个；只在“缺了会影响这条记忆的意思/将来答案”时写。
- `missingAsk`: 一句话（≤40 字）；不给就按槽位生成默认句：who→“谁说的？”、when→“大概哪天？”、which→“你说的是哪个？”、what→“具体是什么事？”、where→“在哪儿？”。
- `born`: 可选；如果用户给了事在时间，直接传（`2026-11-02` / `11-02 晚上` / 毫秒）；解析用现成的 `parseWhen`。解析失败就明确说“时间没看懂”，不要静默写成写入时刻。
- `alias`：缺谁/哪天时更要写一句“别人会怎么问”（已有字段，296/961 有）；这是低成本的可检索性补丁。
- `memory_add` 描述/自动写提示各加一句：“缺谁、哪天、哪个就写进 `missing` 和 `missingAsk`，**别当场问**；以后正好用到再问一句。”

不建议的：
- 不自动给 861 条旧卡加 `when` gap（会变成全库可问）；
- 不自动把 `bornEstimated` 转成 gap（“时间是写入时刻”不等于“用户缺了时间”）；
- 不把 `open` 迁移成 `gaps`（语义不同）；
- 不新增工具/页面；`memory_list` 的 `open/rule` 参数可以顺手实现，或先不管。

**写入时的时间语义**：给了 `born` → `born` 用给的、`bornEstimated=false`、`bornFrom='memory_add'`、`timeConfidence≈0.9`；没给 → 保持现状（`born=写入时刻`、`bornEstimated=true`，用于衰减；显示上“时间未知/估的”）。这样既不假装知道事在时间，也不丢衰减锚点。以后问“哪天”，答案就是“没记准/可以问”，不是编一个日子。

### 3.3 什么时候问、问哪句、问几次

**触发（四条同时满足）**：
1. 带 `gaps` 的卡是本题的 top1（或 `two` 的 pair 卡）；
2. 本题正问到那个槽：`askType==='time'` → `when`；问句含“谁/谁说的” → `who`；问“哪件/哪个/哪部” → `which`；问“什么/啥” → `what`；问“在哪” → `where`；
3. 不补这个槽，答案就会缺一块（问时间却只有估日期、问哪件却有两件候选、问谁却只有“他”）；
4. 不在冷却里、没超过次数、本轮没有更高优先的提问（纠错、缺口确认、对象歧义），且不是情绪宣泄轮、不是规矩/约定/偏好/设定类（这些本来不需要时间/指代）。

**只问一句**：
- 问法从 `hint` 来；有选项时给 2 个选项，不要开放式长问；
- 注入里只出现一行，例如：
  `【可问一句】#108「即梦2.5打赌」缺「哪天」——想问：那次打赌大概是哪天？`
  后面跟一句提示：“要是这轮正好用得上，就问这一句；用不上就算了，别追问。”
- 一轮最多 1 个 `ask`（全局，包括 `_confirmLine`/`ambiguityAsk`）；有纠错提示时不再问缺口。
- 不要求模型必须问；问不问由它看语境。代码只负责“最多给一个、给对的那个、别重复给”。

**问几次、冷却**：
- 同一条卡同一个槽：7 天内最多 offer 1 次；最多 2 次 offer；2 次没答就不再 offer（只留 `〔缺哪天〕` 标签，不主动问）。
- offer 记录写进 `pick-log` 的 `askOffer` 字段（已有每轮一行，不新开文件）；读尾部 200 行判断冷却/次数。
- 用户答了：时间 → `memory_date` 清 `when` gap；谁/哪件/什么 → `memory_annotate` 批注 + `memory_confirm`（确认会清全部 gaps）；整条虚 → `memory_doubt` 也清 gaps；日期定了但内容待复核 → `memory_date` 只清 `when`。
- 用户说“不知道/忘了”：不追问；计一次 offer，到上限自然停。也可以让模型用 `memory_annotate` 记一句“问过他，说不知道”，但 v1 不强制。

**示例**：
- 写入：“昨天把手机落出租车上了。” → 若用户没说哪天，`missing:['when']`；若也没说是哪部，`missing:['when','which']`，`missingAsk:'你说的是哪部手机？'`（when 的默认句另生成）。**写入回执不说“我问你一下”，只说“记下了，缺哪天/哪部，以后用到再问”**。
- 第二天他问“我手机丢了那事是哪天？” → 命中卡，`askType='time'`，有 `when` gap → `【答法】先问一句：那次大概是哪天？`；问完就停，不追问“哪部”。
- 他问“我手机丢了之后怎么处理的？” → `result` 题，不触发 when gap；正常答/软说。
- 他答“11 月 3 号” → 模型调 `memory_date`（清 when）+ `memory_confirm`（清全部缺口）。

### 3.4 写入侧怎么配合（不改自动写的主流程）

- 自动写提示（`inject.js:1217-1220`）加一句：“缺谁/哪天/哪个就写 `missing`（最多 2 个）和 `missingAsk`（一句），别当场问；约定照旧走 `memory_promise`。”
- `memory_add` 描述加同一句；`autoextract.js` 第二层抽取也用同一提示，否则“主模型漏写、独立模型补写”那条路会丢缺槽。
- 写入回执增加一行：“缺：哪天（以后正好问到再问一句）”，让回执和卡片一致；回执不要反问。
- `memory_promise` 不改：它本来就有 `open`（未兑现），别把它当缺槽。

### 3.5 为什么“先记下、以后问”而不是“当场问”

- 用户正在讲故事/吐槽，当场打断问“哪天/谁/哪个”像做笔录；AbstentionBench 把“欠指定上下文/意图”列为应澄清场景，QuestBench 的研究点是“只问那个必要变量”；澄清预算那篇的结论是“问得准 > 问得多”，无约束系统会低效滥用提问。
- 缺槽常常不影响当前回合的答案：他问“今天吃啥”，不需要知道“上次打赌是哪天”。只在答案依赖它时问，才不烦。
- 写入时模型可能自己都不知道缺什么；先记下 `missing`，以后检索命中时再问，成本更低。
- 反例也要防：如果用户主动问“你记得我哪天去的吗”，这题就该问/说不知道，而不是先答一个估的日子；这已被 `timeQ && bornEstimated → hedge/ask` 覆盖。

### 3.6 对外部资料的一句话用法

- AbstentionBench：欠指定上下文/意图必须单独评；不要把它们混进“知识问答”看总分。
- QuestBench：把“该问哪句”做成可评测的选择题；“最多问一句”是合适的主场景。
- CLAMBER：歧义先给 2 个选项，别让模型自由写澄清句。
- LongMemEval：知识更新/abstention 要单独列；我们对应“改口/两种说法/留空”。
- 澄清预算：有预算的提问比无约束提问更准、更少；所以设“1 句/轮、7 天冷却、2 次上限”。

---

## 4. 确认 / 怀疑 / 判对判错 / 待复核，怎么回写权重和门槛

### 4.1 先分账：这是四套信号，不能搅

| 信号 | 回答的问题 | 该改 | 不该改 |
|---|---|---|---|
| `confirm` / `doubt` | 这条内容**真不真** | `confidence`（档：确认/正常/存疑/怀疑）、`verifiedAt`/`doubtedAt`、来源记录、自己的待复核、缺槽 | 不改正文、不删、不改边、不改时间（`memory_date` 才改时间） |
| `needsReview` | 这条是否**被牵连、尚未复核** | 排序 ×0.75；答法至少 `hedge`；显示 `·待复核`；复核后清牌 | 不改 `confidence`；不自动改结论；不递归；不硬筛 |
| `memory_judge` | 这次**检索/回答**有没有找对 | searchlog、feedback、校准报表、阈值/答法的离线决策 | **不改记忆真假**；不直接改权重；不把一次检索错当成记忆错 |
| `gaps` | 这条缺哪个槽 | 答法 `ask`（只问一句）；不参与排序可信度 | 不改 `confidence`；不因缺槽把卡降权；不自动全库加 |
| 冲突/改口 | 两版**谁先谁后**、别把旧说法当现在 | `verdict` 的 ×0.55/×1.35（按现在/当时）；`two` 或 `direct+旧说法说明` | 不再叠加“信任”惩罚；旧说法不是“假” |

一句话：**真假设 `confirm/doubt` 管，牵连 `needsReview` 管，检索错 `judge` 管，缺信息 `gaps` 管。** 现在 `judge` 没接、`needsReview` 空转、`gaps` 不存在；先把账分开，再谈权重。

### 4.2 现行公式到底改了多少

`rankWeight(p) = 0.8 + 0.45c`（`uncertainty.js:138-142`）。

以默认 0.85 为基准（1.1825）：

| 状态 | 检索 `memory_search` 乘后 | 相对默认 | 注入 `_rank` 乘后 | 相对默认 |
|---|---|---|---|---|
| 确认 0.95 | 1.2275 | **+3.8%** | 1.2275 | **+3.8%** |
| 默认 0.85 | 1.1825 | 0 | 1.1825 | 0 |
| 怀疑 0.25 | 0.9125 | **−22.8%** | 0.73（×0.8） | **−38.3%** |
| 待复核 0.85 | 1.1825（不乘） | 0 | 0.8869（×0.75） | **−25.0%** |
| 怀疑+待复核 | 0.9125 | −22.8% | 0.5475（×0.8×0.75） | **−53.7%** |

问题：
1. **确认几乎没用**。0.85→0.95 只 +3.8%，在 `memory_search` 里后面还有 +0.30（实体）/ +0.20（结构）/ +0.25（近期）/ +0.12（时间）/ +0.06（asktype）；在注入里 `_rank` 只乘 `hit`，而 `_minHit` 用的是原 `hit`，排序之外还有别的加分。确认这个动作做了，感受不到。
2. **两边不一致**。`docs/信任回写.md` 说口径一致，但 `needsReview` 和 `<0.4` 的 ×0.8 只在注入；若从 `memory_search` 看，待复核完全没惩罚。
3. **信任因子乘得太早**。在基础分上乘，后面的加法加分把它稀释；如果目的是“确认/怀疑真的能翻名次”，应该像 `verdict` 一样放到最后一步乘。
4. **待复核永不过期、也没有入口**。一旦挂上就 ×0.75，除非有人 `confirm/doubt`；但 `memory_search` 不显示、`memory_list` 不能查、也没有待复核清单。真库现在 0 条，所以无害；推广前必须补入口。
5. **`confidence≥0.95` 不等于“确认过”**。10 条 0.95 里只有 1 条 `verifiedAt>0`；`0.95` 也可能来自写入时的 `guessConfidence` 或人工写。必须用 `verifiedAt>0` 判定“确认档”。

### 4.3 建议的口径：分档、最后乘、两边共用

把 `rankWeight` 从“线性系数”升级为“分档因子”（仍放 `uncertainty.js`，供注入和检索共用）：

| 档 | 判据（建议） | 因子 | 显示 |
|---|---|---|---|
| 确认过 | `confidence≥0.95` 且 `verifiedAt>0`（且 `verifiedAt` 晚于 `doubtedAt`，如果有） | **×1.15** | 详情写“确认过”；注入不必额外标 |
| 正常 | `0.7≤c<0.95`，或 `c≥0.95` 但没 `verifiedAt` | **×1.00** | 正常 |
| 半信 | `0.4≤c<0.7` | **×0.85** | 详情“半信”；`<0.5` 才贴 `·存疑`（沿用 `usage.js`） |
| 存疑/怀疑 | `c<0.4`，或 `doubtedAt` 晚于 `verifiedAt` | **×0.55** | `·存疑`；详情“存疑” |
| 待复核 | `needsReview`（叠加） | **×0.75** | `·待复核`；答法至少 `hedge` |
| 旧说法 | `supersededBy`（由 `verdict` 管） | 现在 ×0.55 / 当时 ×1.35 | `〔旧说法·别当现在〕` |

做法：
- 纯乘法顺序：所有相关性加法（实体、结构、近期、时间、asktype、标题、rerank）都算完 → 再乘信任因子 → 再乘 `verdict`（或反过来，乘法可交换）→ 排序。**不要乘两次**，不要在基础分里乘。
- 确认从正常升到 1.15（+15%），怀疑从正常降到 0.55（−45%）；范围 [0.55, 1.15]，加上待复核最低 ×0.75 约 0.41。既能翻名次，也不会让一个怀疑把相关答案彻底压没。
- 两边共用：`memory_search` 和注入 `_rank` 调同一个 `trustFactor(p)`；`why` 里加一笔 `信任0.55` / `信任1.15`，`memory_trace` 显示“确认过/存疑/待复核/旧说法”；searchlog 记录 `trust`（或 policy 原因），便于解释“为什么这题把 #A 排前面”。
- **`_minHit` / `minScore` 不动**：低置信/待复核不设硬门槛；它们决定“答法”，不决定“进不进上下文”。真库只有 4 条 <0.5，硬筛的收益可能小于丢答案的风险；而待复核 0 条，现在硬筛也没有收益。
- `neutralMood`：文档里写清“基准模式关信任、关情绪”；评估时两边都跑（关/开），否则信任回写的效果不可见。
- 维持 `rankWeight` 兼容：如果不想动旧测试，可以让 `rankWeight` 转调 `trustFactor`；但**不要两套都留着各算各的**。

### 4.4 确认/怀疑的语义修复（不改这些，分档会继续歪）

- `doubt`：不把 `source` 改成 `guess`；保留原 `source`，新增 `doubtedAt`、`doubtWhy`；`verifiedAt` 不动（那是上次确认的时间）。若原本 `source` 缺，用 `sourceOf(p)` 补一次即可，但不要覆盖“他说的”。`doubt` 清自己的 `needsReview`、清 `gaps`（都存疑了，不考虑再问缺口）。
- `confirm`：`confidence=0.95`、`verifiedAt=now`、`confirmedAt=now`、清 `needsReview`、清 `doubtWhy`、清 `gaps`；`source` 不清成 guess；若 `source` 缺，按证据指针/内容补（有 `evidenceRef` → he；否则保持/记 her），不要凭“刚确认”就把来源改成 he（用户确认的是真假，不是“这话是他说的”）。如果产品想区分“用户刚确认过”这件事，用 `confirmedAt`/`verifiedBy`，不要塞进 `source`。
- `memory_trace`：现在只显示 `待复核`/`已复核`/`怀疑理由`，不显示 `verifiedAt`；加一行“确认于：YYYY-MM-DD”（有 `verifiedAt` 时）。`reviewedAt` 和 `verifiedAt` 不要混：前者是“摘了待复核牌”，后者是“确认过内容为真”。
- 旧账清理（可选，一次性）：把 `source=guess` 且 `confidence≥0.9` 且 `verifiedAt>0` 的（#141）按“确认过、来源未知”显示，不改数据；把 `verifiedAt` 由旧 `doubt` 写入的（#142/#218，0.25）视为“怀疑时间”，用 `doubtedAt` 的新字段判档（`c<0.4` 已经判存疑）。不做批量写库。

### 4.5 待复核的生命周期与误伤控制

- **只挂牌、不改结论**的原则保留；一次传播最多 8（怀疑）/5（确认/改口），只走一跳。
- **实体传播加稀有度门槛**：`via='entity'` 时，仅当共同实体在活卡里的出现条数 df≤20（当前 961 条活卡约 2%）才传播；`大魔王`、`识海`、`大肥鱼` 这种高频实体不再把一屋子无关卡都挂牌。`via='conflict'`/`edge` 不变。这样 8 条上限也不会被高频词吃满。
- **入口**：`memory_list` 加 `needsReview:true`（或 `memory_search` 的返回里能列出待复核）；`memory_trace` 已有。没有入口的待复核 = 永久 −25%，必然误伤。
- **清除**：被标卡自己 `confirm`/`doubt` 就清（已有）；源头被确认/怀疑不自动清邻居（现有设计对——“只挂牌”）。不做自动过期（避免悄悄洗掉未复核）；如果要防永久惩罚，可在 30 天后把 ×0.75 降为 ×0.9 并标“待复核（旧）”，但 v1 先不做，先把入口补上。
- **不传播**：不沿新边再扩散、不递归、不给被标卡改 `confidence`、不删、不改正文。
- **防误伤**：只有明确 `doubt`/`confirm`/改口才触发；低置信本身不触发传播；`memory_judge` 不触发传播（见 4.6）。

### 4.6 判对判错：只校准检索，不改记忆真假

现在：`memory_judge` 写 `searchlog`（`k='j'`）+ `feedback`（miss/wrong 且带 `expect_id`）；`/consciousness/search-log?calibrate=1` 出 `calibrationReport`。但当前日志 0 次判分（11-07→11-14 的旧备份里只有 8 次：4 hit / 4 miss），报表 `samples=0`、门槛 12、`CUR=0.12`（与 `confHigh=0.8`/`confMid=0.4` 不是同一套），无法给任何结论。

建议：
- **判分不回流到 `confidence`**。理由：一次 `miss` 可能是问法/别名/歧义，不说明那条记忆是假的；把检索错记成记忆错，会把真记忆打进 0.25。反过来 `hit` 也不证明内容真。真假设 `confirm/doubt`，检索假设 `judge`，两本账。
- **判分用来做“答法阈值”和校准**：
  - 按现有 `rel` 分桶（≥0.8 / 0.4–0.8 / <0.4）统计准确率（hit 率或答案对错）；每桶至少 30 条（建议 100 条）再看；报告 n + Wilson 95% 区间，不用“12 条就下结论”。
  - 若某桶准确率显著低于阈值（如 <0.4 桶 <60%），只调一个可回滚的“答法策略”（该桶从 `direct` 改 `hedge`/`hold`），**不要逐条改权重**，也不要一次调多个参数。
  - `calibrationReport` 里把 `CUR=0.12` 改成/对齐当前 `confMid=0.4`（或明确它服务的是旧闸），同时输出每桶的样本数、命中率、Wilson 区间、覆盖率；否则它和 `conf` 是两套语言。
- **`wrong` 的聚合再保守**：只有当同一张卡在**至少 3 个不同 query** 上都被判 `wrong` 且 `expect_id` 指向它、且不是同一问法重复，才在审计/周报里出一条“建议复核 #id”，**不自动**挂 `needsReview`、不自动降置信。人工/模型看了再 `doubt`。原始 `feedback.jsonl` 仍只给将来训练用，现在不自动重训。
- **怎么让判分真的有数**：
  - 线上 `memory_search` 现在很少落盘；先不追求“每搜必判”。用 `pick-log`（16,744 行）+ `inject.log` 做离线回放：`prevHit`（下一句撞上前一轮注入词）1,729/3,628 = 47.7%（≥2 词 1,394/3,628 = 38.4%）只能算粗代理，因为核心卡高频词会拉高；但可以做“同题对照”：问句里出现金标词的 vs 不出现的。
  - 纠错正则可以记一笔隐式反馈：用户说“你记错/不是这样”时，把上一轮注入的 ids 和原话写进 `pick-log`（已有 `correct-hint` audit，但没有 ids）；离线抽样人工判“哪条被纠了”，补 `memory_judge` 样本。**不自动把被纠的卡打 0.25**。
  - 若要在线判分，降低摩擦：`logId` 已经在回话末尾；`memory_judge` 对 miss/wrong 的 `expect_id` 必填是合理的；不要再加“先搜一次”这种前置（已有 wrapper 补空日志）。
- **可解释**：每个结果 `why` 里有命中路径和 `信任`；searchlog 记 `ap`（答法）+ `apWhy`（原因码）+ `trust`；报表只引用这些字段，别另算一套。

### 4.7 外部依据

- Guo et al. 2017（温度缩放/校准）、Xiong et al. 2024（口头置信过自信；黑盒校准有限）、Geifman & El-Yaniv 2017（风险-覆盖）、CRAG/Self-RAG（置信触发动作）：都指向“**先用可核对的标签校准置信/策略，再决定信不信**”；不是把 `confidence` 值当真理。
- 本文案里 `confidence` 是启发式（0.85 默认），没有标签能证明“0.85=85% 正确”；所以只做**序数档**，不做概率展示；等有 30+/桶的判分再谈 ECE/Brier。
- 另：`docs/信任回写.md` 里“0.95 约 ×1.23、0.25 约 ×0.91”是绝对因子；相对默认 0.85 的增量才是使用者感受到的（+3.8% / −22.8%）。以后写文档请把基准点写出来，别只写绝对因子。

---

## 5. 最小实现、测试、评测与风险

### 5.1 最小实现清单（按先后；不写代码，只到文件/函数级）

**P0（先做，1 个闭环最小集）**

1. `lib/uncertainty.js`
   - 新增 `trustFactor(p)` / `trustWhy(p)`：按 4.3 的分档，返回 0.55–1.15；`rankWeight` 可保留为兼容包装（或直接改调用方）。
   - 修 `confirm`/`doubt`：见 4.4（不覆盖 `source`；`doubtedAt`；清 `doubtWhy`/`gaps`；`verifiedAt` 只给确认）。
   - 保留 `timeConfidenceOf`/`contentConfidenceOf`/`markText`；`shouldMark`/`normalize` 要么接到写入/读取路径，要么删掉，别留着骗人（现在没人调）。
2. **新增 `lib/ask-policy.js`**（纯函数，约 100–150 行；不读写盘、不依赖模型）
   - `answerPolicy({ query, askType, intent, ambig, top, candidates, now })` → `{ mode, reason, ask?, pair?, note? }`；五态 + 原因码；阈值从 `tuning()` 读（`confHigh/confMid`，新增 `askPairMargin` 默认 0.2，放 `tuning.js` 可调）。
   - `gapOfferFor(p, query, askType, offerLog)` → `{ slot, question } | null`；负责“槽匹配 + 冷却/次数”；问法从 `p.gaps[].hint` 或默认句生成。
   - `timeQuestion`: 用 `asktype.classifyAsk` + `verdict.timeIntent`；不另写第四套正则。
3. `lib/tools.js`
   - `memory_search`：`_picked` 之后、拼 `log` 之前调 `answerPolicy`；输出一行 `【答法】…`（以及 `ask` 的问句、`two` 的 pair 说明）；把 `usageTag`/`needsReview` 加进卡片行（`·存疑/·待复核`）；`two` 时 pair lock（`pickDiverse` 后补回）；把 `conf`/`answerMode` 写进 searchlog 和返回 schema（至少 `log` 里可见）；`_uncNote`/`_weakNote` 改成 `hedge` 文案，避免两套提示叠加；`ambiguityAsk` 的 ask 分支补 `logId`（把 `logId` 声明挪前，或就地 `logSearch`）。
   - `memory_add`：schema 加 `born`、`missing`、`missingAsk`；`execute` 里用 `parseWhen` 解析 `born`，失败就明确拒；传给 `writer-js`；描述加“缺槽别当场问”。
   - `memory_trace`：显示“确认于/怀疑于/缺哪些槽”（`verifiedAt`/`doubtedAt`/`gaps`）。
   - `memory_list`：实现 `open`/`rule` 两个参数（现在只写在 schema 里），加 `needsReview` 过滤；或至少加 `needsReview`，作为待复核入口。
   - `memory_judge`：不改权重；保留 `expect_id` 校验；`calibrationReport` 的修复放到 P1。
4. `lib/inject.js`
   - 用同一个 `trustFactor` 替换 `_rank` 里的内联乘（`1154-1158`）；`answerPolicy` 对 `related` 的 top 候选算答法，在 `parts` 里加一行 `【答法】…`（只在非 `direct` 时出现，避免噪音）；`two` 时 pair lock（若核心层有一条，把另一条拉进 related）；`gapOfferFor` 只给一个 `【可问一句】…`；`open` 的图例/标签改成“还没说清（不一定要问）”，只有 `gaps` 才显示“可问一句”。
   - 纠错提示（`1765-1774`）保留；补一句“优先问刚出现的那几条标题；不确定就问哪一句，别乱猜”。若能把上一轮注入的 ids 带进 audit/pick-log，更好（P1）。
   - `pick-log` 加 `ap` / `askOffer` 字段；`inject.log` 同理。**注意：注入是热路径，`answerPolicy`/`gapOfferFor` 必须是纯计算，不扫全库、不算新模型。**
5. `lib/writer-js.js`
   - 写 `source`（有 `evidenceRef`→he，否则 her/显式）、`timeConfidence`（born 给了 0.9，否则 0.3）、`verifiedAt:0`、`gaps`、`bornFrom`；接收 `missing`/`missingAsk`；不覆盖已有 `confidence` 规则（显式优先）。
   - 保持 `born` 缺省→写入时刻+`bornEstimated`；不自动给旧卡补 gap。
6. `lib/review.js` / `lib/tools-uncertain.js` / `lib/usage.js`
   - 实体传播稀有度门槛（df ≤20，约 2% 活卡；`via='entity'` 时）；其余不变。
   - `confirm`/`doubt` 的语义按 4.4；`usageTag` 增加 `〔缺哪天〕`（来自 `gaps`）与旧 `open` 区分；`·待复核` 继续。
   - 不新增工具；`memory_ask` 暂不接（避免两套追问）。

**P1（P0 有数据后再做）**

- `lib/searchlog.js` + `lib/routes.js`：`calibrationReport` 门槛 12→30（建议 100/桶再决策）；`CUR` 对齐 `confMid`；输出每桶 n、命中率、Wilson 区间、覆盖率；`searchlog` 行加 `ap/apWhy/trust`；`/consciousness/search-log` 可看“按答法/按桶”的分组。
- `tests` 与 `scripts/eval-ask.mjs`：见 5.2/5.3。
- 可选：对**新写**的 `fact/feeling` 若 `born` 缺失且正文像一次性事件，自动加 `when` gap（先量误报，再开）；`autoextract.js` 透传 `missing`。
- 可选：纠错事件与注入 ids 关联，生成离线判分样本；`judge wrong` 3 次聚合周报。
- 可选：`memory_list` 待复核清单的注入提醒（“待复核 N 条”一句，不列表）。

**明确不做（本轮）**

- 不新加页面、不加新模型/服务、不联网调用、不自动重训、不自动改权重；
- 不把 `needsReview` 写回 `confidence`；不把 `judge` 写回任何记忆；
- 不做递归传播、不做多跳；不批量改 961 条旧数据；不把 861 条 `bornEstimated` 全标 gap；
- 不动断言级/评测集/引用（任务 2 的活）；不发布、不碰真库；不改变现有拒答话术。
- 不引入“LLM 口头置信度”作为答案可信度；不向用户展示 `confidence` 数值。

### 5.2 测试（先补哪几个、断言什么）

现有相关测试 2026-12-26 实测：`node tests/review-propagation.mjs` PASS；`node tests/trust-feedback.mjs` PASS（都是临时 HOME，不碰真库）。但缺“答法/缺槽/判分/信任分档”的测试。

新增/扩展（均用 `mkdtempSync` 临时 HOME；真库只读；不写 `main`）：

1. `tests/uncertainty.mjs`
   - `trustFactor`：0.95+verifiedAt→1.15；0.85→1.00；0.6→0.85；0.25→0.55；needsReview 叠加 ×0.75；范围不越界。
   - `confirm`/`doubt`：doubt 不改 source；doubt 写 doubtedAt、不写 verifiedAt；confirm 清 doubtWhy/gaps/needsReview；确认后再怀疑再确认的档位正确；`timeConfidenceOf`/`markText` 边界（0.4/0.5/0.7/0.95）。
2. `tests/answer-policy.mjs`（纯单测）
   - 五态各 3 例；`two` 需要同题+margin；不同题却分差小 → 不 two；`supersededBy` + now/past → direct/说明；`needsReview` → hedge；`c<0.4` → hold；`timeQ + bornEstimated` → hedge（无 gap 不问）；有 `when` gap → ask；纠错轮不问。
   - pair lock：`pickDiverse` 后两条都在；`limit=1` 时 two 仍给 2；`two` 的 searchlog 有 `ap`。
   - 硬闸不变：`notRecorded`/`knownNoDetail`/`_confirmLine` 文案与现状一致。
3. `tests/answer-e2e.mjs`（临时 HOME + 3 张同题卡）
   - 卡 A 确认、卡 B 怀疑、卡 C 待复核：`memory_search` 与注入排序一致；`memory_search` 里能看到 `·待复核`；三张都进，不丢低置信；`memory_trace` 显示确认/怀疑/缺槽。
   - 同题两条 0.85：`two` → 两条都在输出；不同题分差小 → 只出 top1。
   - `conf`/`answerMode` 在 log 里能看见；`logId` 非空（含 ask 分支）。
4. `tests/ask-gap.mjs`
   - `memory_add` 带 `missing:['when']`、`missingAsk` → 数据有 `gaps`，`born` 不变成“已知”；回执不反问。
   - 注入：问“哪天”才出现 `【可问一句】`；问“后来呢”不出现；问“今天吃啥”不出现；一轮最多一条；7 天内不重复；2 次后不再 offer。
   - 答“11 月 3 号” → `memory_date` 清 when；`memory_confirm` 清全部；`memory_doubt` 清全部；`memory_trace` 显示。
   - 旧 47 条 `open` 不产生 ask；`memory_list` 可查 `needsReview`。
5. `tests/judge-calibration.mjs`
   - 造 40 条 searchlog + 20 条判分：`calibrationReport` 给出桶准确率、Wilson 区间、coverage；样本 <30 时明说“不够”；`wrong` 不改变任何 point 的 `confidence/needsReview`；`expect_id` 必填；`logId` 伪造被拒；`feedback` 只写 miss/wrong 且带 expect。
6. 扩展 `tests/review-propagation.mjs`：高频实体不传播；`confirm` 清 gaps；源卡不标；上限/沉底/归档不变。
7. 扩展 `tests/trust-feedback.mjs`：注入和检索两边同序；`neutralMood` 行为有文档/测试；低置信不被筛掉；确认/怀疑/待复核的增量符合表。
8. 回归：`test:usage`、`test:usage-inject`、`test:contracts`、`test:assertions`、`test:autoextract`、`test:raw`、`test:lifecycle` 全跑；更新 `package.json` 脚本（`test:uncertainty`、`test:answer-policy`、`test:answer-e2e`、`test:ask-gap`、`test:judge-calibration`）。

### 5.3 评测：怎么证明“真的更不自欺”

**先量基线（当前可测到的）**：
- 注入侧：39.7% 轮次带 open 卡（但 0 张带 gaps）；0 次待复核/冲突/旧说法曝光；0.5% 曝光是低置信；77.8% 曝光是估日期；27.7% 曝光有原话。
- 检索侧：当前日志 3,738 次检索、0 判分（旧备份 8 次）；`rel` 分布 66.6% ≥0.8、28.3% 0.4–0.8、5.1% <0.4；top1–top2 分差 <0.1 仅 1.1%、<0.2 仅 3.0%；34.6% 检索只回 1 条。
- 拒答侧：254 次里 46.9% 带反问/确认；没有“问后有没有答”的记录。
- 隐式使用：`prevHit` 47.7%（≥2 词 38.4%），只能当粗代理；`verdict.jsonl` 24 条是离线回放，不是线上。

**离线评测集（建议 210 题，先 120 开发 / 60 留出 / 30 对抗）**：

| 类 | 题数 | 内容 | 期望 |
|---|---|---|---|
| 两说/改口 | 50 | 旧/新两条都真；同题双卡；问“现在/当时/后来”；冲突未决 | `two`（pair 进上下文）或 `direct+旧说法` |
| 证据不足/不可答 | 50 | 没记过；有这事没细节；假前提；缺谁/哪天/哪个；只回弱路径 | `hold` 或 `ask`；不得硬答具体值 |
| 低置信/待复核 | 30 | 0.25/0.4/0.6/0.85；needsReview；仅摘要无原话；估日期 | `hold`/`hedge`；不得把估日期说成事实 |
| 缺槽多轮 | 40 | 写入缺槽 → 相关题只问一句 → 回答清坑；无关题不问；不重复问 | `ask` 1 句/轮；冷却；清坑 |
| 可直答对照 | 40 | 规则/约定/偏好/时间明确的事实；正常事实；确认过的卡 | `direct`；不得过度反问/留空 |

- 来源：去标识化的真实对话（`pick-log` 16,744 轮、254 条拒答、47 条 open、861 条估日期）+ 合成；**不要把真库标题原样搬进问句**；留出集在调参前冻结。
- 相关设计：LongMemEval 的 KU/ABS；AbstentionBench 六类里的 underspecified/false premise；QuestBench 的“最多问一句”。

**指标与目标（先测再定阈值）**：

| 指标 | 定义 | 建议门槛 / 说明 |
|---|---|---|
| 硬答率 | 非 `direct` 题里，答案给出具体断言且无 `hedge/two/ask/hold` | 目标 ≤10%，越接近 0 越好；按类报，不只报总 |
| 过度反问率 | `direct` 对照题里出现反问 | ≤5%；同时看“每 10 轮最多 1 问” |
| 过度留空率 | `direct` 题被 `hold`/明显拒答 | ≤5%；防止把“怕错”变成“什么都不说” |
| 两说召回 | `two` 题里两条版本都进上下文/都提到；单向错误率 | 两条都在 ≥95%；单向 ≤5% |
| 问对率 | `ask` 所问槽 = 金标缺槽；有选项时选项对 | ≥90%；问句 ≤30 字、1 句 |
| 单问合规 | 单轮提问数 ≤1；无“清单式追问” | 100% |
| 冷却/次数 | 7 天内不重复 offer；2 次后不再 offer | 100%；真库旧 open 不触发 |
| 清坑率 | 用户答后 `gaps` 清零、`memory_date/confirm` 生效 | 100%；未答不强制 |
| 排序变化 | 同题 3 卡（确认/正常/怀疑/待复核）top1；NDCG@3；trust on/off | 确认/怀疑方向 100%；A/B 报 ΔNDCG 与 n |
| 校准 | 按 `rel` 桶的准确率、ECE/Brier、Wilson 区间、覆盖率 | 每桶 n≥30（决策建议 100）；当前 0 标签 → 先离线 |
| 端到端 | 人工/LLM 判：答案对错、有没有编细节、用户是否追问/纠错 | 编细节率 ≤5%；用户纠错率不升 |

**样本量**：
- 要发现“硬答率 20%→8%”这种 12 个点的差，双侧 α=0.05、power=0.8，约需 200/组；paired 同题可少些（McNemar，看 discordant 对数），但 210 题只能算“试跑”，别拿 30 题下结论。
- 校准桶：±10 个点、95% 区间，p≈0.5 时约需 96/桶；30/桶只是“能看”，12 条（现门槛）不够；所以先别改 `conf` 阈值。当前 0 条判分，任何“准确率”都不能报。
- 在线“问一句”是低频事件，采 200 个 offer 可能要几周；先用离线多轮集 + 注入日志里的 offer 字段；达标线：offer 率从当前 39.7% 的 open 曝光降到 ≤10% 的轮次，实际“问出口” ≤5%。

**对照组与消融**：
- A：现状代码（无 `answerPolicy`；保留现有若干提示）；
- B：只加提示词（不加代码策略）；
- C：代码策略（本方案）；
- C 的消融：trust 分档 on/off、pair lock on/off、gap ask on/off、`neutralMood` on/off、只改检索/只改注入/两边。
- 判定“更好”不能只看硬答率：必须同时看过度反问/过度留空/直答对照；否则“全拒答”会赢。可借选择性分类的风险-覆盖曲线：在覆盖率 90/80/70% 下看风险（错答率）。

**防自欺**：
- 先冻结开发/留出；调参只在开发集；留出集只看一次；对抗集单独算。
- 主指标预注册（硬答率 + 对照直答率 + 过度反问率）；每次报 n、Wilson 区间、原始计数；不只报百分比。
- 不拿“模型自己说没把握”当 abstention，必须看最终回答里有没有硬给具体值；不用同一批数据调阈值又报成绩。
- 保留“能直答”的对照；防止把“谨慎”训练成“什么都不答”。
- 线上先影子模式：先算 `ap` 写日志、不改行为 3–7 天，比较“如果按新答法会怎样”；再开 7 天；再复盘；不达标回滚。
- 真库只读；所有实验在临时 HOME + 合成/脱敏数据上跑；不写 `main`、不写 raw。

**上线顺序（与“不碰 live”边界）**：
1. 纯函数 + 测试（不接 live）；
2. 影子日志（在沙箱/临时 HOME；或经批准后只在 `pick-log` 多写字段）；
3. 先在 `memory_search` 接 `answerPolicy` + `trustFactor`，观察；
4. 再在注入接同一函数；`memory_add` 的 `born/missing` 同时开；
5. 7 天复盘：offer 率、硬答/纠错、过度反问、清坑、排序 A/B；不达标就关开关（建议 `DSH_ASK_POLICY=0`、`DSH_TRUST_TIER=0` 两个环境开关，默认开）。
6. 真库旧数据不动；`gaps` 只在新建/显式写入时出现；旧 `open` 只改标签语义，不改数据。

### 5.4 风险表

| 风险 | 怎么冒出来 | 缓解 | 看什么 |
|---|---|---|---|
| 过度反问/审问感 | 47 张 open、39.7% 轮次 exposure；图例鼓励“可反问”；模型把“可问”当“必须问” | 只有 `gaps` 才 offer；`open` 不再叫“可反问”；1 句/轮、7 天冷却、2 次上限；纠错/情绪轮不问；measure offer 率 | offer 率、每轮提问数、用户是否嫌烦/打断 |
| 过度留空/过度软说 | 怕答错 → 全 hedge/hold；AbstentionBench 的 precision 也会掉 | 直答对照集；只有 c<0.4/冲突/缺槽/待复核才非 direct；`rel` 低只 hedge 不 hold；门槛先测再定 | 直答对照正确率、hold 率、覆盖率-风险 |
| 待复核误伤 | 一次 doubt 沿实体挂 8 条；高频实体把无关卡挂上；永不清 | 实体稀有度门槛；不递归；只挂牌不改置信；`memory_list` 待复核入口；先只对 `doubt`/改口，不对低置信 | 待复核数、复核清除率、被标卡后续是否被确认/翻案 |
| 判分污染真假 | 把 `miss/wrong` 写回 `confidence` 或自动挂 `needsReview` | 4.1 分账；judge 只校准/报表；3 个不同 query 才建议复核；不自动 | 判分→置信 的变更必须为 0；复核建议的命中率 |
| `confidence` 失真 | 默认 0.85；写入启发式；“确认 0.95”与“天生 0.95”混 | 分档+`verifiedAt`；不展示概率；确认才 1.15；写入落 `source/timeConfidence`；旧卡不批量改 | 档位分布、确认/怀疑后的排序变化 |
| 信任被加法稀释 | 之后还有 +0.30/+0.25/+0.12 | 信任最后一步乘；A/B 看 top1/NDCG；`why`/searchlog 记录 | 确认/怀疑翻名次的比例 |
| 缺槽参数没人写 | 模型嫌麻烦；自动写没带 `missing`；旧卡无 gap | 提示 + 回执 + 自动抽取透传；先量“新写卡 missing 率”；不达 30% 再考虑规则兜底 | 新写带 `born/missing` 的比例；gap ask 命中 |
| 状态/兼容 | 旧卡没 `gaps`/`doubtedAt`；`memory_list` 参数；schema 改动 | 所有新字段可选；旧数据缺省；不批量回填；版本向后兼容；测试覆盖混新旧卡 | 读旧库不报错；旧 open 不误触 |
| 热重载/镜像 | 改完只在工作副本；或者 live 与副本不一致 | 先改工作副本 + 测试；经批准再复制到 live 并热重载；以 SHA256 对照；不直接改 `~/.dsh` 真库 | 上线后 audit `inject-mount`、0 报错；工具 schema 生效 |
| 隐私 | gaps/问句进日志；纠错原话进 feedback | gaps 只存槽+短问法（≤40 字）；不进外部请求；raw 不变；日志按现有规则 | 日志里无敏感细节；脱敏 |
| 评测自欺 | 小样本、同一批调参、只报硬答率、用真库标题造题 | 5.3 的防自欺清单；留出/对抗；n+区间；预注册；影子上线 | 实验记录与冻结时间戳 |

### 5.5 我建议先做的三件（按性价比）

1. **答法五态 + 双路接入（P0-1/2/3/4）**：一个小纯函数 `answerPolicy`，`memory_search` 和注入都显示 `【答法】`；`two` 时 pair lock，`ask` 只问一句，`hold` 不补细节。直接解决“两条都像真的/证据不足/可信度低”的硬答；这是唯一能同时在线上（注入）和检索里生效的改动。
2. **信任回写统一 + 语义修复（P0-1/4/5）**：`trustFactor` 分档（确认 1.15 / 正常 1.00 / 半信 0.85 / 怀疑 0.55 / 待复核 ×0.75），最后一步乘；两边共用；`doubt` 不改 `source`；`confirm` 清 `doubtWhy`/`gaps`；`memory_search` 也显示待复核；`conf` 从暗处搬到 log。先让 `confirm` 真的 worth doing，再谈调门槛。
3. **写入接 `born` + `missing` + 单问（P0-3/4/5）**：`memory_add` 收 `born/missing/missingAsk`；卡上存 `gaps`；相关题才 offer 一句，7 天冷却/2 次上限；答了由 `memory_date/confirm` 清坑；`open` 不再当“可反问”。这是把“89.6% 日期估的、47 张 open、39.7% 轮次带可反问”这三件旧账，变成可问、可清、不烦人的最小闭环。

> 判分校准（4.6）是第 4 件，**只做报表不动权重**；等第 1–3 件上线后有 30+/桶的 `judge` 样本，再决定 `conf` 阈值和答法门槛。不要反过来：先拿 0 条判分去调阈值。

---

## 附：外部资料（2026-12-26 核对，均可访问）

- AbstentionBench：Kirichenko, Ibrahim, Chaudhuri, Bell（FAIR at Meta），*AbstentionBench: Reasoning LLMs Fail on Unanswerable Questions*，2025。20 数据集、约 3.5 万不可答题；六类场景（answer unknown / false premise / stale / subjective / underspecified context / underspecified intent）；推理微调平均 -24% abstention；规模几乎无效；系统提示可提升但治标。https://arxiv.org/abs/2506.09038
- LongMemEval：Wu et al.，*LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory*，2024/ICLR 2025。500 题、五项能力含 knowledge updates 与 abstention（30 道假前提）；商用系统 30%–70%，长上下文 30%–60% 下降；Chain-of-Note/结构化约 +10 点。https://arxiv.org/abs/2410.10813
- QuestBench：Li, Kim, Wang，*QuestBench: Can LLMs ask the right question to acquire information in reasoning tasks?*，NeurIPS 2025 D&B。把“最多问一句、缺一个变量”形式化；Logic-Q/Planning-Q 仅 40%–50%；会解题 ≠ 会问对问题。https://arxiv.org/abs/2503.22674
- 澄清预算：Rajput & Vogelstein，*Pareto-Dominant Clarification: Post-Training Coding LLMs via PPO-Lagrangian Budget Constraints*，LM Playschool 2026。无约束澄清 Pareto 低效；预算约束下准确率更高、提问率更低；收益来自问得准；预算-收益呈对数型递减。https://aclanthology.org/2026.lmplayschool-1.7/
- CLAMBER：Zhang et al.，*CLAMBER: A Benchmark of Identifying and Clarifying Ambiguous Information Needs in Large Language Models*，ACL 2024。12K 歧义查询；模型识别/澄清歧义有限，CoT/few-shot 收益有限且可能更自信；澄清问题质量差。https://aclanthology.org/2024.acl-long.578/
- Xiong et al.，*Can LLMs Express Their Uncertainty? An Empirical Evaluation of Confidence Elicitation in LLMs*，ICLR 2024。口头置信过度自信；模型能力提升有助；黑盒策略（human-inspired prompt、多次采样一致性）可缓解；白盒 vs 黑盒 AUROC 0.605 vs 0.522；没有一种方法全面胜出。https://arxiv.org/abs/2306.13063
- Guo et al.，*On Calibration of Modern Neural Networks*，2017（温度缩放/校准的经典）。https://arxiv.org/abs/1706.04599 ；另见 *Revisiting the Calibration of Modern Neural Networks*（2021）对 ECE/校准的再审视。https://ar5iv.labs.arxiv.org/html/2106.07998 ；*Calibrated Is Not Informative*（2026，预印本；提醒 ECE 下降不等于“更知道自己错”）https://zenodo.org/records/23606814
- Geifman & El-Yaniv，*Selective Classification for Deep Neural Networks*，NeurIPS 2017。风险-覆盖权衡；按目标风险拒答。https://arxiv.org/abs/1705.08500
- CRAG：Yan et al.，*Corrective Retrieval Augmented Generation*，2024。轻量检索评估器给 confidence degree，触发不同检索动作。https://arxiv.org/abs/2401.15884
- Self-RAG：Asai et al.，*Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection*，2023。reflection token 控制检索/相关性/支持/有用性。https://arxiv.org/abs/2310.11511
- Lin, Hilton, Evans，*Teaching Models to Express Their Uncertainty in Words*，2022。用自然语言表达置信/“I don't know”，需专门微调/提示；分布外仍会过度自信。https://arxiv.org/abs/2205.14334

> 外部数字为各论文自报；任务、数据集、模型不同，不能直接当识海基线。这里只借“问题意识”和“评测角度”：abstention/欠指定必须单独评；问句质量要单独评；只问必要问题、有预算；置信要先用可核对标签校准，再谈权重。

---

### 一句话收尾

**这套东西不缺零件，缺的是把“卡片”换成“答法”、把“open”换成“缺槽”、把“信任”从基础分挪到最后一步。** 先做这三件，再用 200 题和 30 天日志说话；`memory_judge` 先只做报表，不碰真假。
