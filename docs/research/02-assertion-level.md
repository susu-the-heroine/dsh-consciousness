# 02 · 断言级记忆：现状、数据模型与最小落地

2026-12-26 · 只读研究（未改代码、未动真库、未发版）

**审计对象与口径**

- 只读快照：`C:\Users\Administrator\.dsh\consciousness-seas\main`，2026-12-26 15:25（Asia/Shanghai）；`data.json` mtime 15:02，3,385,778 字节。库在增长，数字以这一刻为准。
- 代码：工作副本 0.7.7（按 `docs/上线记录-0.7.7.md`，15:22 已把断言级防碎文档同步进 live）；本文核对的是现有 `lib/` 与 `docs/`，不是新设计。
- 「活跃」= 非沉底且非归档；「断言」= 现行 `splitAssertions` 拆句再用 `looksLikeCode` 过滤（与 `lib/assertions.js` 一致）；「可落盘」= 活跃、非规则/禁区/承诺/设定/自述、拆出 2–24 句、正文 ≤2400 字。
- 外部资料只作设计参照，数字均为各自论文/项目自报，不能当识海基线。

---

## 0. 先说结论

**一句话**：现在断言层只做了两件事——注入时在同一张卡里挑一句、长卡改口时读时分句挑一对；存储、证据、失效、用法、纠错传播仍全部按整卡。下一层最值钱的是把断言做成**卡片的派生视图**（原文 span + 稳定 id + 证据指针 + 状态）落盘，卡片继续是唯一权威；**不是**另起一张断言表或一个页面。

**三件最值得做**

1. **断言写时落盘，旧卡读时现拆、被叫到才物化。** 新卡写 `assertions[]`（`text` 原文片段、`start/end` 对 `point.text` 的偏移、`hash`、`aid`、`state`），旧卡零迁移；先修「引号/括号内断句」再存（实测 5,874 句里 104 句引号/括号不平衡、67 句被切在引号边上；引号感知原型不平衡降到 1、断头降到 0）。可落盘 818 张卡、5,874 句，全量存约 +0.98 MB（现 `data.json` 3.39 MB 的 28.9%），增量写 / 懒物化则几乎不涨。
2. **证据按 raw 来源分级，用法逐句贴，先把假「有原话」摘掉。** 121 条 `evidenceRef` **全部**指向 raw 里 `who='memory'` 的回写行（2026-11-05/07），不是用户原话；当前 41 张卡（38 张 `事实·有原话` + 3 张 `定下的·有原话`）因此贴错标签，`memory_trace` 还把它们打印成「证据（你的原话）」。同时 raw 里 `who='user'` 的 231,376 行中，只有 **13,333 行（5.8%）**是真人消息，其余 94.2% 是定时提醒（210,713 行）、`goal_round`（7,327 行）、系统提示（3 行）。这一层可纯读时修，不动数据，先把标签和显示改对。
3. **改口 / 纠错只做「人工按句 + 影子候选」，不做断言级自动盖卡。** 用工作副本现行 v2 判据对真库只读跑：5,407 对同话题候选里触发 **704 对**「强改口」；随机抽 30 对 + 非宽泛话题全部 30 对，人工复核 **0 对能确认为改口**（按 3/n，精确率 95% 上限约 5%）。按写入路径模拟（每张卡当作新写、与更早的卡比）：94 张新卡会命中冲突、328 条命中、**87 张旧卡会被挂 `supersededBy`**，而命中的旧卡平均有 **54.7 条断言**——整卡失效会把几十条没冲突的话一起拖下水。结论：断言级可以帮「找候选」和「人工定位哪一句」，但不能把自动 `supersededBy` 扩到断言级；真库标注样本精确率 ≥90% 之前，改口只进候选/人工确认。

**一条先别做**：不做断言级自动改口/自动整卡失效，不做全量回填迁移，不做独立断言索引/新页面。

### 关键数字速览（2026-12-26 15:25 实测）

| 项 | 数 | 说明 |
|---|---|---|
| 记忆点 / 活跃 / 沉底 / 归档 | 981 / 961 / 9 / 11 | 边 4,198 |
| 多句卡 / 总断言（读时现拆） | 904 / 9,194 | 62 张单句卡 |
| 可参与断言层（非规则/禁区/承诺/设定/自述） | 911 张 | 其中 853 张多句、8,084 句 |
| 可落盘（2–24 句、≤2400 字） | 818 张 / 5,874 句 | 全量约 +0.98 MB；35 张合格多句卡被上限拦下 |
| `assertions` / `learnedAt` 落盘 | 0 / 0 | live 里还没有；`learnedAt` 只在工作副本 |
| `evidenceRef` | 121 | 全部 raw `who='memory'`；41 张被标「有原话」 |
| 冲突 / 失效 / 待复核 | 0 / 0 / 0 | 12-26 清理后（备份 `data.json.repair-2026-12-26T06-39-07-652Z.bak`）；`factKey` 15 条（无同键对） |
| raw 行 / `who=user` | 255,153 / 231,376 | 其中真人 13,333 行（5.8%）、定时 210,713、`goal_round` 7,327、系统 3 |
| 真库同话题候选冲突（只读模拟） | 704 / 5,407 | 人工 60 对：0 确认；写入模拟 87 张旧卡会被盖 |

---

## 1. 现状：断言到哪了，哪几层还是整卡

### 1.1 已落地的两处

**A. 注入挑句（唯一消费 `assertions` 的地方）**

- `lib/assertions.js:27`：`splitAssertions` 按 `。！？；` 和换行断句，`\s+` 先压成空格，短于 2 码点丢掉。
- `lib/assertions.js:36`：`assertionsOf` 优先读 `p.assertions`（支持字符串或 `{text}`），没有就现拆 `p.text`。
- `lib/assertions.js:60`：`bestAssertionFor` 只在**同一张卡内部**挑句：跳过 `rule` 与 `taboo/promise/setting/profile/self`；正文 >2400 字、或 >24 句不拆；`looksLikeCodeOrDoc` 过滤 JSON/代码/markdown；查询与句子共享二字片段至少 1 个才选；只按字面重合，不做语义、不做入库级召回。
- `lib/inject.js:426` 的 `lineOf` 调用它，只替换卡片正文的 `brief`（`lib/inject.js:433-440`）：`标题：命中最相关的一句（原卡 #id，共 N 条断言，只递最相关这条）`；不中或只有一句则退回原来的整卡 60 字摘要。
- 其余卡片要素（日期、`usageTag`、`herSide`、`notes`、冲突/失效提示、规矩/约定栏）仍按整卡；`memory_search`、`memory_trace`、页面都没用断言（`docs/断言级.md` 也这么写）。

**B. 长卡改口（读时拆句，结果仍落整卡）**

- `lib/contradict.js:299-329`：任一边 >120 字时，两边各拆句、过滤代码、各取前 8 句逐对比；命中时带 `matched.newer/older`，写进 `why`；超过 24 句直接放过；新断言只是「看见/遇到/路过」时跳过（`lib/contradict.js:365`）。
- `lib/tools.js:790-851`：写后拿最新卡与旧卡比，最多 5 条命中；命中就把 `conflictWith` 双向挂到**两张卡**；`strong` 时把**旧卡整张**写 `supersededBy`/`supersededAt`，并沿旧卡连边/冲突挂最多 5 条 `needsReview`（`lib/tools.js:825-838`）。
- `lib/writer-js.js:505-519`：同一个 `factKey` 的旧卡整张写 `validUntil`/`supersededBy`。
- 改口/冲突标记本身没有断言级存储；`matched` 只活在 `why` 字符串里。

### 1.2 影响面漏斗（实测）

| 层 | 卡 | 句 | 备注 |
|---|---|---|---|
| 活跃 | 961 | — | 含 812 fact、101 feeling、39 taboo、5 promise、4 setting |
| 原始拆句 | 904 多句 | 9,194 | 62 张单句；4 张 >120 字无句读的长单句 |
| 非规则/禁区/承诺/设定/自述 | 911 | 8,836 | 去掉 50 张（10 条 `rule`、40 条 skip kind）；这些卡原拆 358 句 |
| 过滤代码/JSON 后 | 853 多句 | 8,084 | `looksLikeCodeOrDoc` 挡掉 696 句；其余 56 句来自单句合格卡 |
| 可落盘（2–24 句、≤2400 字） | 818 | 5,874 | 35 张多句卡被句数/长度上限拦下（2,210 句） |
| 现存 `assertions` 字段 | 0 | 0 | 全是读时现拆 |

补充：多句卡里 >8 句的 295 张（合格 285 张）；>24 句的 36 张（合格 35 张）；>2400 字的 12 张。也就是说，现行「长卡改口」实际只比每边前 8 句，且 35 张长多句卡完全不比；但一旦命中，后果落在整张卡。

### 1.3 仍按整卡的层（逐层，带代码位置）

| 层 | 现在按什么 | 位置 / 后果 |
|---|---|---|
| 召回 / 向量 / 重排 | 整卡 | 索引与检索都按 `title+text`；`memory_search` 的 `asOf` 用整卡 `validUntil`（`lib/tools.js:1835-1841`） |
| 注入候选池、卡片头 | 整卡 | `!p.validUntil` 整卡过滤（`lib/inject.js:153, 856, 1615`）；卡头日期、用法标签、旁注都是整卡 |
| 改口写入 | 整卡 | `conflictWith` / `supersededBy` / `supersededAt` 写卡（`lib/tools.js:817-841`）；旧卡整张失效 |
| 同键失效 | 整卡 | `supersedeByFactKey` 整卡 `validUntil`（`lib/writer-js.js:505-519`） |
| 证据 | 整卡 | 卡上一个 `evidenceRef`（`lib/evidence.js`）；`memory_trace` 打印整段正文并称「证据（你的原话）」（`lib/tools.js:4305-4323`）；页面 `/consciousness/evidence` 也是卡级（`lib/routes.js:2049-2086`） |
| 用法标签 | 整卡 | `usageOf` 整卡判断，`validUntil/supersededBy` 优先（`lib/usage.js:23-65`）；「有原话」只看 `evidenceRef` 是否存在（`lib/usage.js:11`），不看 raw 的 `who` |
| 纠错传播 | 整卡 | `markNeedsReview` 只认 `data.points`（`lib/review.js:22-80`）；`memory_confirm`/`memory_doubt` 只收 `id`（`lib/tools-uncertain.js`） |
| 两本时间 | 整卡 | `born` / `learnedAt` 在点上（`lib/writer-js.js:239-244`）；`memory_date` 整卡改 |
| 衰减 / 归档 / 分析 / 走查 | 整卡 | `decay.js:34,45`、`archive.js:18,46`、`consolidate.js:40`、`analysis.js:51,202`、`tick.js:58`、`routes.js:2680` 都按 `validUntil` 整卡处理 |
| 检索 / 列表 / 详情 | 整卡 | `memory_search` 命中卡、`memory_trace` 展示卡、`memory_list` 展示卡；改口命中句只在 `why` 里 |

**后果**：只要一句改口，整张卡被当成旧说法；按模拟，被命中旧卡平均 54.7 句，等于 1 句冲突连坐 54 句。反过来，一张卡里「旧的那句 + 仍然有效的那句」也无法分开注入或分开标用法。

### 1.4 实测出来的四个硬伤

**硬伤 A：拆句会切在引号、括号、列表里；偏移无处可放。**

- 可落盘 5,874 句里：引号/括号不平衡 104 句（1.8%）；以「”」「」」「）」开头或以「“」「「」「（」结尾 67 句（1.1%）；<6 字 482 句（8.2%）；像列表/编号碎片 676 句（11.5%）。
- 典型：#5 一句被切成 `…跟你说：“大魔王，…咱们打赌` 和 `” 我当时那个自信啊`；#8 切在「（（第一卷先写到这…）」和「）卧槽…」；#16 切成 `“我要的是你的人，不是项目` 与 `” 行，兄弟，我懂了`。
- `splitAssertions` 先 `replace(/\s+/g,' ')` 再切，原文换行/多空格已被抹掉，**就算存了 `start/end` 也无法对回 `p.text`**。要做 span，必须在未规范化的原文上切。
- 原型验证（引号/括号感知、保留标点与换行、偏移取原文）：818 张卡拆出 7,179 句（比现行 5,874 多 1,305；573 张卡句数变化）；不平衡 104→1、引号断头 67→0；`text === p.text.slice(start,end)` 违例 0。切句一变，注入挑句、改口 `matched` 的显示都会变，必须版本化，不能偷偷换。

**硬伤 B：「长卡改口」是「前 8 句 + 整卡后果」。**

- 只比前 8 句（`lib/contradict.js:307-308`）；295 张卡 >8 句、285 张合格，后面的句子永远进不了判定。
- 35 张合格多句卡因 >24 句被整体跳过；12 张 >2400 字、4 张无句读长单句也被跳过。
- 命中后 `matched` 只在 `why`；写进库的是整卡 `conflictWith`/`supersededBy`；没有哪一句被单独标记。用法、检索、失效都跟着整卡走。

**硬伤 C：真库上「同话题 + 否定」判改口的精确率接近 0。**

- 做法：复刻现行 `V2_TOPICS` 里 24 个非宽泛话题的 129 个话题词做候选预筛（3 个 broad 话题按现行代码跳过；另并同 `factKey` 对，当前 15 条 `factKey` 无同键对），在 961 张活跃卡上调用工作副本 `conflictBetween`，得到 **5,407 对候选 / 704 对触发**（全部 `strong:true`）。
- 话题分布：video 444、gmod 91、name 61、job 55、voice 23、smoke 11、running 10、alcohol 5、game 3、overtime 1。**前五个宽泛话题占 674/704（95.7%）**。
- 人工复核：随机 30 对 + 非宽泛话题全部 30 对，**0 对能确认为同一件事的改口**。多数是：把话题词当谓语（「看 GMod 教程」vs「盘 GMod 空气墙」）、反问/排比里的「不是…而是」（「你不是在拍短视频，你是在…」）、规则/引用被当陈述（「不劝戒烟酒」vs「抽徽商」）、「跑完/游戏/喝酒」词表误撞。
- 按写入路径模拟（每张卡当作新写、只与更早的卡比、命中上限 5）：**94 张新卡命中，328 条命中，87 张旧卡会被挂 `supersededBy`**；这些旧卡平均 54.7 句。即使先加「必须含变更词、≤60 字、无反问、无规则词」四道闸，704 里还剩 125 对，抽看仍然是误判——不是调阈值能救的。
- 对照：`docs/改口判定.md` 的开发集 100 对 100%/100%、留出集 20 对 100%/80%，那是在**构造的短对**上测规则；真实卡片是叙事长文，话题词密集、反问多、主语常省略，分布不同。这不是说 v2 的清理做错了（旧 2926 对清掉是对的），而是说：**v2 不适合当自动盖卡器，更不适合扩成断言级自动盖卡器**。
- 口径提醒：这是两两配对模拟，不是写路径的原样触发；写路径只比「最新卡 vs 旧卡」，所以实际命中面会小，但规则本身会把新卡往旧卡上撞。当前库 0 冲突是 12-26 清理后的状态；0.7.7 里断言级长卡判定已进 live，下一次 `memory_add` 写一张 GMod/短视频/名字/工作/声音 的新卡就会走这套。

**硬伤 D：证据链有「自证」和「定时消息当原话」两个洞。**

- `evidenceRef` 121 条：104 条指 `2026-11-07.jsonl`、17 条指 `2026-11-05.jsonl`；读回 raw，**121/121 的 `who` 都是 `memory`**，`raw.text` 就是当时记忆正文的回写（quote 正好是其前 200 字）。无一条指向 `who='user'`。
- 结果：121 条 `memory_trace` 都打印「证据（你的原话）」，行内却写 `（memory，2026-11-07，…）`；其中 41 张卡（38 张 `事实·有原话` + 3 张 `定下的·有原话`）在注入里也被标成「有原话」。例如 #5「打赌的耻辱柱」、#2「本名的重量」。
- 旧卡 121 条里有 869 句断言：755 句（86.9%）能在 raw 行里逐字找到、800 句（92.1%）二字重合 ≥0.5——这说明「回写」确实是逐字抄的，也正因如此它更像原话，越危险；它是**当时记下的摘要**，不是用户说的。
- raw 里 `who='user'` 的 231,376 行：真人 13,333（5.8%）、`[SCHEDULE REMINDER BATCH]` 210,703、`goal_round` 7,327、`[SCHEDULE REMINDER]` 10、`system-reminder` 3。真人消息长度 p50=14、p90=251、p99=2,076、max=11,864；>200 字 1,489 行（11.2%）。`appendRaw` 的 `quote` 只取前 200 字（`lib/evidence.js:112`），长句会被截；逐句证据必须存 raw 行内 offset。
- `isAutomatedMessage`（`lib/autoextract.js:18-26`）只认 `goal_round`/`system-reminder`/`Objective`/`Round`/`Continue`，**不认定时提醒**；`inject.js:2205` 的 raw 落盘过滤也走它，所以定时提醒仍会进 raw 并被 `rememberUserRawRef` 记成「最近用户原话」，下一次 `memory_add` 可能把它挂成 `evidenceRef`。`inject.js:1807` 只在查询侧跳 `[SCHEDULE REMINDER`。
- 2026-12-26 当天 raw（15:19 前后抽查 2,238 行）：user 1,127 行里 `goal_round` 1,080、正常 46、定时 1；me 1,111 行；去重后 user 65、me 57。上线记录 15:40 已修监听叠加，但这批污染尚未清；清它会动行号和链，**在清理前不要拿 12-26 的 raw 行做断言证据或回填**。

---

## 2. 断言数据模型

### 2.1 原则

1. **卡片是底稿，断言是视图**：raw 原话 → 卡片（摘要/叙事）→ 断言（可单独引用的句子）。任何一层都不许冒充上一层；断言不能替代整卡注入（必须带原卡指针）。
2. **只存原文位置、证据指针和极少状态**；主语、谓词、时间、情绪等推断不落盘，避免过期误用。
3. **旧卡零迁移**：读时现拆（现行逻辑就是兜底）；新卡写时落盘；旧卡第一次被断言级改动（人工确认/怀疑、改口涉及、复核扩散）时才物化。
4. **旧字段全部保留**，含义升级为「卡片级聚合/兼容投影」；不 bump `schemaVersion`。
5. **证据只认真人用户原话**；摘要、她的话、记忆回写、定时/自动消息都不算。

### 2.2 存储形态（建议）

挂在点上的 `assertions[]`，卡本体不动。单句卡不落盘（隐含 `id:0` 一条）；规则/禁区/承诺/设定/自述不拆；>24 句或 >2400 字不拆。

```jsonc
{
  "id": 512,
  "text": "……原卡正文，一个字不改……",
  "born": 1790000000000,
  "learnedAt": 1790000100000,
  "evidenceRef": { "file": "2026-12-26.jsonl", "line": 47, "quote": "……前 200 字……" },
  "assertionSchema": 1,
  "assertions": [
    {
      "aid": "512:0",              // 稳定 id：卡号:序号；跨卡引用只认 aid
      "i": 0,                      // 0 起序号；与 aid 后缀一致
      "text": "我不吃辣，一点辣都受不了。",  // 原句逐字片段；必须 === point.text.slice(start,end)
      "start": 0, "end": 13,       // 对 point.text 的 UTF-16 码元偏移；按原文切，不先规范化
      "hash": "9f2c1a4b",          // sha256(text) 前 8 位；校验 aid 没漂
      "src": "split-v2",           // split-v2 | explicit | manual | migrated

      "eventAt": 1790000000000,    // 可选：这件事发生的时间；不填继承 point.born
      "learnedAt": 1790000100000,  // 可选：知道这件事的时间；不填继承 point.learnedAt

      "state": "active",           // active | stale；只有被盖过/人工作废才 stale
      "supersededBy": null,        // { "aid": "733:2", "cardId": 733, "at": 1790000200000, "why": "…" } | null
      "conflicts": [],             // [{ "aid": "733:2", "cardId": 733, "at": …, "why": "…" }]；未决冲突，两边都留
      "confidence": 0.85,          // 可选；不填继承 point.confidence
      "needsReview": null,         // 可选：{ at, fromId, fromAid, reason, via, why }（断言级复核）

      "evidence": {                // 可选；没有就不写，不代表没有来源
        "kind": "verbatim",        // verbatim | paraphrase | assistant | echo | none
        "who": "user",             // 写时从 raw 抄；读时复核；user 还须过「是否真人消息」
        "offset": 18, "length": 13, // 对 raw.text 的精确偏移；quote === raw.text.slice(offset, offset+length)
        "quote": "我不吃辣，一点辣都受不了。",  // 逐字，不截成 200 字
        "rawHash": "…",            // raw 行的 hash（发现被改）
        "at": 1790000100000        // raw.at
        // file/line 可省：与 point.evidenceRef 相同时继承；不同则显式写 file/line
      }
    }
  ]
}
```

字段约定：

- **id / 原卡**：卡内以 `aid="<cardId>:<i>"` 引用；跨卡用 `{aid, cardId, hash}`。解析时按 `cardId` 找卡、按 `i` 找句、核 `hash`；核不上就降级成卡级引用并记 audit，不静默乱指。
- **原句与偏移**：`start/end` 是 JS `slice` 的 UTF-16 码元；`text` 是未规范化的原文片段；匹配/展示用 `bare`（去首尾空白与标点、压空白）读时算，不落盘。emoji 按码元计，测试要覆盖代理对。
- **事件时间 / 获知时间**：断言继承卡的 `born` / `learnedAt`，只有显式提供（人工 `memory_date` 指定某句、或写入参数）才覆盖。**v1 不自动从「以前/现在/去年」抽时间**；这是已知缺口（`docs/改口判定.md` 也提到时间窗未做）。
- **状态**：`state` 只表「有效/被盖过」；未决冲突放 `conflicts`，不把两边都标 stale。`confidence`、`needsReview` 可选，不填继承卡。
- **证据**：`kind` 五档——`verbatim`（真人用户 raw 行内逐字）、`paraphrase`（挂在真人用户 raw 行上，但句子是复述）、`assistant`（`who='me'`，只能证明她说过）、`echo`（`who='memory'`，记忆回写，不是证据）、`none`。只有 `verbatim` 可打「有原话」；`paraphrase` 打「有原话依据（复述）」；其余按摘要/线索。
- **兼容**：`assertionsOf` 已支持字符串或 `{text}`，新对象向后兼容；旧卡没有 `assertions` 时继续读时现拆。`assertions` 是新增可选字段，老代码忽略它——这是回滚安全的根。

### 2.3 旧字段如何升级为「聚合投影」

| 旧字段 | 保留含义 | 断言存在时怎么定 |
|---|---|---|
| `validUntil` / `supersededBy` | 整卡失效 | 只有**全部实质断言**都 `stale`（或旧卡原本就有整卡失效）才写；只旧了一句时保持 `null`，否则老读者（`inject.js:856` 等）会把整张卡藏掉 |
| `conflictWith` | 卡片级冲突提示 | 保留，取所有断言 `conflicts` 的卡级并集（老读者/列表只看到「有冲突」提示时宁可多提醒，不误藏） |
| `factKey` | 卡级事实键 | 先保持卡级；`supersedeByFactKey` 只在整卡单事实或键对应断言明确时作用于断言（v1 可先只按整卡，当前 15 条 `factKey` 无同键对） |
| `evidenceRef` | 卡级主证据指针 | 保留；断言的 `evidence` 可继承它，也可覆盖 file/line；后续若要一卡多原话再加 `evidenceRefs[]`，v1 不做 |
| `needsReview` | 卡片级待复核 | 保留给「边/实体」触发的卡级复核；「某句被怀疑/被改口」写断言的 `needsReview`；读时聚合显示 |
| `born` / `learnedAt` | 卡级两本时间 | 保留；断言可覆盖；`memory_date` 对卡操作时，未覆盖的断言跟着卡走 |
| `assertionSchema` | 卡级版本号 | 新字段，写 `1`；**不 bump `data.schemaVersion`（仍为 3）**——`versioning.js` 对更高版本是拒读，bump 会让回滚变危险 |

### 2.4 状态与聚合规则

- 断言：`active` → 被盖过 `stale`；未决冲突加 `conflicts`（两边都留、都算 active）；人工作废 `stale`；卡沉底/归档由卡负责，断言不单独删。
- 卡片 `validUntil/supersededBy` 只在「整卡都旧」时写；否则用 `partial stale` 读时派生（如 `cardStaleState(p)` 返回 `none|partial|all`），不落盘聚合字段，避免写后不同步。
- 用法优先级（读时）：`stale` → `conflicts` → 规矩/约定/未说清/自述/设定/情绪/偏好 → `factKey` → `verbatim` → `paraphrase` → `echo/none`；卡片标签按所有句聚合（全旧/部分旧/有冲突/有原话/部分有原话）。
- 旧卡若已带整卡 `validUntil`：所有断言视作 `stale`，无需物化。

### 2.5 成本估算（只读数据推算）

- 全量存 818 张 / 5,874 句（text+span+hash+state）≈ **+0.98 MB**（现 `data.json` 3.39 MB 的 28.9%）；只存 text+hash ≈ +0.67 MB。全量含冗长证据对象（121 张 / 869 句）约 +0.34 MB；用「继承卡级 file/line，仅存 offset/quote/rawHash」可压到约 1/3。
- 每次写都整份 `data.json` 重写 + 备份；存量越大、写越慢、备份越多。因此**不要默认全量回填**；新卡写、旧卡懒物化即可。
- 50k 规模（见 `docs/research/06-scale-eval.md`）下断言会放大存储与写成本；v1 不给断言单独建向量索引。

### 2.6 迁移与回滚

- **零迁移默认**：旧卡不改；读时现拆（现行路径）；`assertionsOf` 兼容对象/字符串/缺失三种。
- **新卡写**：多句卡落 `assertions`；单句卡不写；文档/超限卡不写。
- **懒物化**：旧卡第一次被断言级改动命中时，在同一把写锁里读原文切句、写 `assertions` + `assertionSchema`；写前 `backupSea`；失败不影响原操作（降级卡级）；审计记 `assert-materialize`。
- **可选回填脚本**（`scripts/materialize-assertions.mjs`）：默认 dry-run，输出张数/句数/字节/拆句异常；`--apply` 才写，按海加锁、备份、幂等；结论为「非必要」——读时兜底已经够用。
- **回滚**：代码回退即可；新增字段被老代码忽略，`validUntil` 只在整卡旧时才写，老代码不会误藏；raw 不动、行号不动、证据指针不动。若需清字段，另写 dry-run 清理；不要动 raw。
- **不做的迁移**：不回填旧 `evidenceRef`、不重写旧 raw、不重算旧证据、不把 121 条回写改成用户原话。

---

## 3. 证据、改口、用法、纠错传播逐层怎么改

### 3.1 证据层

**目标**：一句断言能说清「依据哪句原话、在第几行第几个字、是谁说的」；说不清就明说「摘要/复述」，不冒充。

**现在**：卡级 `evidenceRef`；`quote` 只截前 200 字；无 `who` 语义；`memory_trace` 不核对 raw 就把 `evidenceRef` 叫「你的原话」；`usageOf` 只看有没有指针。

**改法**

1. 定义 **raw 来源分类**（读时即可，兼容旧 raw）：
   - `human`：`who='user'` 且不是自动消息（`[SCHEDULE REMINDER`、`<goal_round>`、`system-reminder`、`Objective:`、`Round:`、`Continue working…`）；
   - `schedule` / `automation`：定时提醒、goal_round 等；
   - `assistant`：`who='me'`；`echo`：`who='memory'`；`self-check`：旧自查行。
   - 新写 raw 时建议在行里加 `kind:'human'|'schedule'|'automation'`（raw 仍只追加）；旧行按前缀推断。
2. **证据准入**：只有 `human` 行可作「原话」。证据分级按 §2.2 的 `kind`；`echo` 永不算原话；`assistant` 只能证明「她说过」。
3. **写时**：`memory_add` 拿到的是本会话最近一条用户消息指针（`rawref.js`）；先确认它是 `human`、非 12-26 污染行；再对每条断言在 raw 行内精确查找（原文子串），找到则写 `verbatim` + `offset/length/quote/rawHash`；只在整卡层面有指针、句子是改写时写 `paraphrase`（只在卡级挂文件/行）；找不到就不写 `evidence`，不要造 quote。raw 不可用（重启/MCP/批处理）时整卡 `evidenceRef=null`，保持现在的「宁缺不乱绑」。
4. **写时闸门**：把 `isAutomatedMessage` 扩到定时提醒，并在 `inject.js:2203-2207` / `2263-2265` 的 raw 落盘与 `rememberUserRawRef` 前过滤；`[SCHEDULE REMINDER]` 不更新「最近用户原话」。
5. **`memory_trace`**：按句展示——命中的断言给「证据（你的原话）」+ 原话行号/offset/quote；`paraphrase` 写「依据原话（复述），不是逐字」；`echo` 写「当时记下的记忆正文回写（raw `who=memory`），不是你的原话」；无指针写「未绑到原话」。现在 121 条/41 张卡的显示会在这一步被纠正。
6. **只读验证**：`verifyRaw` 已有逐行 hash；读证据时核对 `rawHash`、`who`、`quote` 是否仍在行内；任一不符显示「指针失效」，不当原话。
7. **12-26 污染**：清理前不把 12-26 raw 当证据基线；清理方案见 `docs/research/05-delete-forget.md`；行号一旦变化，之前存的证据指针要靠 `rawHash` 或重映射处理——这也是先修「谁算证据」、后修「指向哪」的原因。

**测试**：`tests/evidence-binding.mjs` 扩展为证据矩阵（human / schedule / goal_round / assistant / echo / missing / hash 不符 / quote 截断）；端到端：临时 HOME 写 user → `memory_add` 多句 → `memory_trace` 逐句证据；反向：定时提醒后 `memory_add` 不得挂 `evidenceRef`；旧 121 条在只读副本上验证显示翻转（不写真库）。

### 3.2 改口 / 冲突层

**现在**：v2 判据；长卡读时拆前 8 句；命中即整卡 `conflictWith` + 旧卡整张 `supersededBy`（strong）；5 条上限；`factKey` 整卡失效；review 沿旧卡传播。

**先把两件事分开**

- **候选（recall）**：可以多找，可以漏，不能自动改状态；用于提示、人工确认、影子审计。
- **自动失效（precision）**：一旦写 `supersededBy` 就把旧内容藏掉，必须极准。本次实测显示现有规则不具备这个精度，**断言级更不能直接上**。

**改法（按顺序）**

1. **先给现有自动失效上闸**（建议，不随本次研究直接改 live）：`conflictAuto` 开关默认 **candidate/shadow**；要写 `supersededBy`，至少同时满足：新断言是 `verbatim`（或人工确认）的真人用户原话、断言 ≤60 字、同主语同谓语、显式状态变更（戒/停/换/取消/作废/不再…）、非反问/非引用/非规则句、旧断言与新断言指向同一具体对象。当前库里 0 条 `verbatim` 用户证据（121 条全是 echo），按此闸自动失效天然为 0——先让新写积累，再谈开启。
2. **候选用断言级、落 `conflicts` 不落 `stale`**：`conflictBetween` 返回 `matched` 的 `{aid, i, text}` 以及 `scope:'assertion'|'card'`；新卡与旧卡都物化了断言时，只在这两个 aid 上加 `conflicts` 互指；卡片 `conflictWith` 取并集（提示），不写 `supersededBy`。旧卡未物化时，先读时定位到句，再懒物化后写引用。
3. **人工确认的改口**：`memory_confirm` / `memory_doubt` 将来带 `assertion` 时，人工点名哪一句；`stale` 只落在那一句；只有「旧卡所有实质断言都 stale」才写卡级 `validUntil/supersededBy`。
4. **别用跨卡全量配对找改口**：改口是低频事件（真实对话里通常是用户自己说「不录了/戒了/改了」）。更可靠的路是：
   - 写入口支持可选的**显式变更提示**（例如 `memory_add` 可选 `supersedes: ["旧卡号"]` 或 `changes: "旧aid"`），由主模型/自动提取器在用户明说「改了、不干了、换」时填；写入仍需证据与校验（不能光信模型）；
   - 对 `factKey` 保持同键更新（现有机制，15 条卡，未见同键对）；
   - 断言级词法候选只作 fallback，且需过真库标注样本的精确率闸（见 §4）。
   - 这与 PREMem「写时做关系抽取」、HydraClaim「写时 overwrite linking」同向：把「谁盖谁」在写时显式化，而不是事后靠字面重撞。
5. **时间语义**：有明确时间标记的「以前…现在…」应归为**状态更新**（旧句 `eventAt` 区间结束、新句开始），不是未决冲突；v1 不自动抽时间，先用 `eventAt` 人工/显式接口留口；无时间、同对象相反才进 `conflicts`。
6. **传播**：改口只沿被改断言的冲突/引用传播；旧卡整张都旧时才沿旧卡连边扩散（现有 5 条上限）。命中旧卡未涉及的兄弟断言不动。
7. **真库标注评估**（必须做，见 §4 Step 0）：从同话题候选里分层抽 200 对，双人/盲标「改口 / 不是改口 / 说不清」，保留本次 60 对误报作回归负例；把开发集/留出集和真库样本分开报数。合成集高分 ≠ 真库可用——本次 704→0 就是例子。

**测试**：负例回归夹具直接用本次抽到的类型（引号反问、规则句、同话题不同谓语、不同主语、计划未落地、引用）；断言级：只 stale 命中句、兄弟句仍 active/可注入；整卡 stale 才写 `validUntil`；`factKey` 回归；影子模式不写 `supersededBy`；真实库只读审计脚本可复算 704/5407、0/60。

### 3.3 用法层

**现在**：`usageOf(p)` 整卡；优先级 stale > conflict > rule > promise > open > self > setting > emotion > preference > factKey > hasQuote > summary；`hasQuote` 只看指针存在；`·存疑`/`·待复核` 后缀。注入在卡头贴标签（`inject.js:481-483`），末尾图例。

**改法**

1. 新增 `usageOfAssertion(a, p)`：优先级与现有一致，但按断言状态/证据/置信度算；`usageOfCard(p)` 只做聚合，供非断言展示（列表/搜索/搜索详情）。
2. 证据标签改成三档：
   - `verbatim`（真人原话逐字）→ `〔事实·有原话〕`（`factKey` 时 `〔定下的·有原话〕`）；
   - `paraphrase`（有真人原话依据、但不是原话）→ `〔事实·有原话依据（复述）〕`（新标签，最多一个；`factKey` 同理）；
   - `echo` / `none` → `〔摘要·未绑原话〕`（`echo` 可在 trace 额外说明是记忆回写，不必再加标签）。
   - 图例同步：有原话的可当证据；复述只作线索；记忆回写不算原话。
3. **注入**：断言命中时把标签从卡头移到句前——`[日期] 标题：〔事实·有原话〕我不吃辣…（原卡 #1，第 2/3 句）`；卡头保留日期、`部分旧说法`/`有冲突`/`待复核` 等聚合警示。非断言回退仍用卡级标签与现格式。原卡指针补上「第 i 句」比只给「共 N 条」更好定位。
4. **`memory_trace`**：逐句列 `aid / 状态 / 用法 / 证据`，包括未命中的句子；把「哪些句旧、哪些句仍有效」一眼看清。
5. **`memory_search` / 列表**：`asOf` 与命中判断后续按断言（Step 5）；v1 先保持卡级召回，但把「部分旧/冲突」标出来，不把整卡说成旧说法。
6. **证据默认值**：`usageOf` 不再把 `evidenceRef` 存在等同于有原话；必须先过 raw 的 `human` 检查。41 张卡会在读时自然翻成摘要/复述标签。

**测试**：`tests/usage-labels.mjs` + 新 `tests/assertion-usage.mjs`：混合卡（一旧一有效）、echo/verbatim/paraphrase、低置信/待复核只在对应句；`usage-inject` 验证句前标签与卡头聚合；旧 121 条只读重算：有原话 41→0（在未新增真人证据前）。

### 3.4 纠错传播层

**现在**：`review.js` 以卡为单位；`memory_confirm`/`memory_doubt` 只收 `id`；改口沿旧卡连边/冲突/实体挂 `needsReview`，最多 5/8 条，一跳；`needsReview` 影响注入权重（`trust-feedback`）；trace 显示来源与理由。

**改法**

1. **工具收断言**：`memory_confirm` / `memory_doubt` 增加可选 `assertion`（1 起序号或 `aid`）。不传 = 现在的卡级行为，完全兼容。
2. **断言级动作**：确认/怀疑某句时，只改该句 `confidence`/`needsReview`；清自己的牌子；默认**不牵连同卡兄弟句**（兄弟句没被指控，不能一起挂待复核）。若 `why`/reason 明确是「来源/证据造假」（整卡依据都不可信），才允许 `scope:'card'` 显式扩散，且需显式参数。
3. **传播来源拆开**：
   - 该句 `conflicts` 里的其他断言 → 各挂断言级 `needsReview`（不整卡）；
   - 卡级边 / 共同实体（当前边和实体都只到卡）→ 仍是卡级 `needsReview`（`via:'edge'|'entity'`，带上 `fromAid` 便于回看）；
   - 改口传播：只从被改断言出发；旧卡整张 stale 时才按旧卡走边/实体（保留现上限 5）；旧卡只是部分 stale 时不扩散到无关邻居。
4. **上限与跳数**：保持现有上限（怀疑 8、确认 5、改口 5）与一跳，不做递归；`needReview` 是提醒，不是判决，不自动改邻居结论。
5. **权重**：v1 检索排序仍按卡（`rankWeight`）；断言级 `confidence`/`needsReview` 先在注入/用法/详情生效；等 Step 5 检索按断言时再进排序。避免同一套权重两处口径。
6. **派生/已忘信息**：现在没有「认识/摘要」派生图边，断言直接源自卡正文，纠错传播只需覆盖「同句冲突 + 卡级邻居」；一旦将来有 profile/总结类派生记忆，需要按 Proxiima 的教训（retract 后代、防「忘了还漏出来」）补派生链；v1 不做。

**测试**：`tests/review-propagation.mjs` 扩展 + 新 `tests/assertion-review.mjs`：断言怀疑只标该句与引用句、兄弟不动；边/实体仍标卡；整卡 stale 才沿边；上限；trace 显示「因 #1 第 2 句被怀疑」；`memory_confirm` 清牌；端到端临时 HOME。

### 3.5 写时生成 vs 读时现拆

| 项 | 时机 | 理由 |
|---|---|---|
| raw 行、hash、行号、`who`、`at` | 写时（已做） | 只追加、不可变；行号会因清理变化，必须靠 hash / 重映射 |
| 用户原话指针 → 卡 `evidenceRef` | 写时（已做，需按 §3.1 修过滤） | 会话表进程内有效；重启后拿不到，宁缺 |
| 断言拆句、`aid`、`start/end`、`hash`、`src` | 新卡写时；旧卡读时兜底；被断言级改动时懒物化 | 写时冻结单位，防拆句器升级导致 id 漂移；旧卡不迁移 |
| 断言级证据（verbatim/offset/quote/rawHash/kind） | 新卡写时；旧卡读时按证据链核；展示时复核 | 需对照 raw 原文；存快照便于快速判断，读时仍验 hash/who |
| `learnedAt` | 写时（已有）；旧卡 trace 从 raw.at 补 | 两本时间 |
| 断言 `eventAt` | 写入方显式给；v1 不自动抽 | 避免猜时间；先留口 |
| `state` / `supersededBy` / `conflicts` | 断言级变更发生时写；旧卡先懒物化 | 需要稳定引用与人工/规则裁决 |
| 卡片聚合状态、用法标签、部分旧/有冲突/待复核 | 读时算 | 不落冗余聚合，避免不同步 |
| 证据准入（human/echo/schedule）、指针有效性、引用 hash | 读时复核 | raw 可能被清理/迁移，存的值不能全信 |
| 注入挑哪句、句前标签、trace 排版 | 读时 | 依赖 query 与最新状态 |
| 主语/谓词/时间/情绪推断 | 不存、v1 不做 | 易过期、误用；先修证据与状态 |

---

## 4. 最小落地顺序、每步测试、回滚/迁移

原则：每步都能单独停、单独回滚；先修「说错」再说「记得多」；自动改口最后且带闸。开关建议走新的 tuning 键（`assertionStore` / `assertionEvidence` / `assertionConflict`，0 关 / 1 影子 / 2 开），默认关；改文件即生效，不必重启。

**Step 0 · 只读审计与真库基准（不改行为）**

- 改动：新增 `scripts/audit-assertions.mjs`（只读，默认 dry-run）复算：漏斗、拆句异常、证据来源、同话题候选改口、写入模拟；从候选分层抽 200 对做真库标注集（改口/不是/说不清；盲标、先定标再跑规则），保留本次 60 对误报为负例；合成 dev/holdout 继续单独报。
- 测试：脚本在 main 只读跑通，不改文件；对拍本文数字（961/904/9,194；818/5,874；121/41；704/5,407；0/60）。
- 验收：有可复现的 `audit` 输出和 200 对标注文件；明确哪些数字是估计/抽样。
- 回滚：无行为变化；删脚本即可。

**Step 1 · 证据真伪与绑定（不动数据）**

- 改动：`evidence.js` 加 raw 来源分类 + `rawKindOf`；`usage.js` 的 `hasQuote` 改为「human user 证据」；`memory_trace` 按 `who/kind` 输出；`autoextract.isAutomatedMessage` 扩到定时提醒；`inject.js` 的 raw 写入/`rememberUserRawRef` 过滤自动消息；`evidenceRef` 绑定前校验 `human` 且不在 12-26 污染行（临时保护）。
- 测试：`test:evidence`、`test:evidence-e2e` 扩展；新 `test:assertion-evidence` 的来源矩阵；定时提醒不绑原话；旧 121 条只读验证「有原话」41→0（预期，未新增真人证据）。
- 验收：注入/详情不再把 memory 回写叫「你的原话」；新写带真人原话的卡 `evidenceRef` 指向 `who='user'`；定时/自动消息 0 绑定。
- 回滚：纯代码回退；零数据改动。

**Step 2 · 断言模型 v2 写时落盘（新卡；旧卡零迁移）**

- 改动：`assertions.js` 新增 `splitWithSpans`（引号/括号感知、保留原文、span 不变量、`src:'split-v2'`）、`assertionsView`、`aid`/`hash`；`writer-js.buildPoint` 对多句新卡写 `assertions` + `assertionSchema:1`；`assertionsOf` 兼容对象/字符串；`inject.lineOf` 优先存好的断言，旧卡读时现拆；单句卡、规则/禁区/承诺/设定/自述、>24 句/>2400 字、文档不写。
- 测试：`test:assertions` 保留原用例并新增：span 不变量（含 emoji/换行/引号）、`src` 与 hash、旧卡兜底、单句不落盘、文档不落盘、旧格式字符串兼容；`tests/contradiction-assertions.mjs` 回归（拆句变更不得影响现有 `matched` 断言——可先让 contradict 继续用旧 `splitAssertions`，等 Step 4 再切）；新 `tests/assertion-model.mjs`；端到端临时 HOME：`memory_add` 多句 → 落盘结构/字节 → 注入。
- 验收：符合条件的新多句卡 100% 有合法 `assertions`；span 违例 0；旧卡 0 修改；写入字节增量可控（单卡几百字节到 1–2 KB）；`test:assertions` + e2e 全绿。
- 回滚：`tuning` 开关 `assertionStore=0` 停写；已写字段被老代码忽略；无需删数据；必要时清理脚本 dry-run。

**Step 3 · 断言级证据与用法（注入/trace 逐句）**

- 改动：写时对每条断言在 raw 行内做 verbatim 匹配（offset/quote）或标 paraphrase；`usageOfAssertion`/`usageOfCard` 聚合；注入句前标签 + 卡头聚合；`memory_trace` 逐句证据；`memory_search` 先不切断言，只把部分旧/冲突提示带出；`quote` 不再依赖 200 字截断（逐句存自己的 quote）。
- 测试：新 `tests/assertion-usage.mjs`、`tests/assertion-evidence.mjs`；`test:usage`/`test:usage-inject` 更新预期；e2e：一句逐字、一句复述、一句无据 → trace 三种显示；旧 121 条只读显示翻转；41 张「有原话」消失除非新增真人证据。
- 验收：注入中每句标签与证据一致；`有原话` 仅 `verbatim`；`echo`/`schedule`/`assistant` 永不显示为原话；用户能区分「原话/复述/摘要」。
- 回滚：`assertionEvidence=0` 退回卡级标签；数据字段可留可清。

**Step 4 · 人工按句确认/怀疑 + 纠错传播 + 改口影子模式（不自动盖卡）**

- 改动：`memory_confirm`/`memory_doubt` 加可选 `assertion`；断言级 `confidence`/`needsReview`；`review.js` 支持断言来源与「不牵连同卡兄弟」；改口写后检查改为 **shadow**：只记候选到 audit（含 `matched` 的 aid/句、理由、证据等级），不写 `conflictWith`/`supersededBy`；`conflictAuto` 闸门（默认 candidate）；给现有 `supersededBy` 自动路径加证据/显式变更/短句等硬闸（建议尽快，不随本步拖）。
- 测试：新 `tests/assertion-review.mjs`、`tests/assertion-conflict-shadow.mjs`（影子 0 写入、候选可复算、人工确认只 stale 指定句、兄弟可注入）；`test:review`/`test:trust`/`test:contradiction*` 回归；e2e：`memory_doubt id=1 assertion=2` → trace 只标该句与冲突句，兄弟不变。
- 验收：自动改口 0 写入（shadow）；真库 200 对标注上 shadow 候选的精确率、召回可算；人工按句确认后只有目标句 stale；旧卡整卡旧时才写卡级失效。
- 回滚：`assertionConflict=0`；已写断言级 review 字段老代码忽略；卡级字段不变。

**Step 5 · 检索/注入按断言、必要时懒物化旧卡**

- 改动：`bestAssertionFor` 过滤 `stale` 句、优先 active；`memory_search` 命中句级筛选（至少：命中的句是 stale 且无 active 命中时不以该句作答；`asOf` 用断言时间/状态）；`memory_trace`/详情显示所有句；旧卡首次被断言级操作命中时懒物化；可选 `scripts/materialize-assertions.mjs --apply` 评估全量成本。
- 测试：断言级 `asOf`（旧句有效期内可查、之后不可）、只 stale 句不被注入而兄弟句仍可、检索不会把旧句当新事实、延迟/字节回归；`test:contradiction-e2e`、`test:assertions`、`test:usage-inject`。
- 验收：部分旧卡在注入/检索里「旧句消失、新句可用」；整卡旧仍整卡隐藏；没有「藏了整卡」的回归。
- 回滚：开关退回卡级过滤；断言字段保留；不迁移。

**Step 6（以后，不在这轮）· 自动改口启用**

- 前置门槛（建议写死）：真库标注集上，按话题/类别分别报告；自动 `supersededBy` 仅在以下同时满足时打开：① 新断言有 `verbatim` 真人证据或人工确认；② 断言 ≤60 字、显式变更、同主语同对象、非反问/引用/规则；③ 真库留出样本精确率 ≥90%（95% CI 下限 ≥80%）且 ≥30 个正例；④ 60 个已知负例 + 随机 100 负例上 0 次自动失效；⑤ 回滚开关可秒关。未达门槛继续影子/人工。**当前 0/60 的状态下，不设「先开 10% 流量」这种自我安慰方案。**

---

## 5. 风险与「不做清单」

### 5.1 风险

1. **误标被放大成误藏（最高风险）**：当前 704/5,407、0/60 确认、写入模拟 87 张旧卡会被盖；一旦断言语义上「一冲突就 stale」并接到检索过滤，会把大量有效内容藏掉。缓解：自动改口默认关/影子；证据与显式变更双闸；真库标注门槛；回滚秒关。
2. **整卡改口连坐**：被命中旧卡平均 54.7 句；即使未来判定准了，整卡 `supersededBy` 仍会误伤兄弟句。缓解：只 stale 命中句；卡级失效仅全旧。
3. **拆句丢语境/断章**：引号/括号断句 104 句、列表碎片 676 句、<6 字 482 句；断言单独注入可能丢主语、条件、反讽。缓解：引号感知切句；规则/承诺/设定不拆；注入必带原卡指针；保留整卡兜底；短文/单句不拆。
4. **证据自证与脏证据**：121 条全是 memory 回写；41 张卡已贴错「有原话」；定时提醒 210,703 行、`goal_round` 7,327 行在 raw 里冒充 user；12-26 还有 1,080 行 goal_round + 1,111 行 me。缓解：raw 来源分类、只认 human、定时/自动不更新 rawref、12-26 清理前不做证据；证据读时复核 hash/who/quote。
5. **旧读者语义不一致**：旧代码只认 `validUntil`，若部分 stale 时也写 `validUntil`，整卡被藏；若不写，旧代码看不到部分旧。缓解：仅全旧写卡级失效；`conflictWith` 保守聚合；新旧代码都跑测试；回滚不 bump schema。
6. **证据/断言字段变大**：全量断言约 +0.98 MB（+29%），每次写整份 JSON 重写+备份；50k 时会放大。缓解：只写新卡、懒物化、紧凑证据、评估后再回填；时间/性能回归。
7. **引用漂移**：拆句器升级、卡文本被合并/去重/导入导出（`mergeInto`、`mirror-import`、`memory_import`）都会让 `aid`/`start/end` 失效。缓解：`hash` 校验；解析失败降级卡级并 audit；合并/导入路径先明确「重拆或保留」策略；跨卡只用 aid+hash。
8. **raw 清理改行号**：12-26 清理会动行号和链；清理前写下的任何断言证据指针都可能错位。缓解：先清再绑（或只用 hash 定位）；清理后重映射；不在清理窗口写 12-26 证据；与 `05-delete-forget.md` 对齐。
9. **评测自欺**：合成集 100%/80% vs 真库 0/60；外部论文也报更换 judge 可使准确率变化 2.0–8.4 个百分点（Proxiima）。缓解：真库盲标、预注册、合成/真实分开报、保留误报负例、报告 CI，不拿 dev 当上线依据。
10. **过度工程**：把断言升级成独立 claim 图/新库/页面/自动语义抽取，会拖慢主线、放过真正的瓶颈（检索与答案效用，见 01/06）。缓解：本文 §5.2 不做清单；v1 只做「原文 span + 证据 + 状态 + 投影」。

### 5.2 不做清单（避免过度工程）

- 不新建断言数据库、独立向量索引、独立页面或第二套查询接口；断言只随卡存、随卡读。
- 不修改/重写旧卡正文；不批量回填 `assertions`、旧 `evidenceRef`、`learnedAt`；旧卡懒物化即可。
- 不自动给每句抽主语/谓词/时间/情绪；不引入依赖或训练模型；不把 LLM 逐句标注放进写入主链路（自动写已有自己的 LLM 预算）。
- 不自动盖整卡；不自动解决冲突；不自动删；不递归传播（保持一跳、带上限）；不把「说不清」硬译成结论。
- 不把 memory 回写、`me`、定时提醒、`goal_round` 当用户原话；不把 200 字 quote 当全文。
- 不扩话题词表去「提召回」；不因为合成集高分就打开自动改口；不在缺口上做花活。
- 不改 raw 行号、不重链、不回写旧 raw；12-26 清理前不拿当天 raw 做证据。
- 不 bump `schemaVersion`（仍 3）；不破坏旧读者；不回滚到会拒读的路径。
- 不给断言单独做「完整知识图谱 / 因果边 / 多跳推理」——那是 03 时间链与 07 沉淀的任务；断言层先把「句—证据—状态—用法」做对。

---

## 6. 外部资料（借什么、不借什么）

| 来源 | 相关结论 | 对识海的用法 |
|---|---|---|
| [PREMem: Pre-Storage Reasoning for Episodic Memory](https://aclanthology.org/2025.findings-emnlp.1204/)（EMNLP 2025 Findings） | 把推理从回答时挪到写时；把对话拆成 factual / experiential / subjective 细片段，并建跨会话关系（extension / transformation / implication） | 支持「写时切句 + 显式改口/关系提示」；不照搬其分类与训练式抽取，识海用规则 + 可选模型提示 |
| [Mitigating Provenance-Role Collapse in Long-Term Agents via Typed Memory Representation](https://arxiv.org/abs/2605.25869)（MemIR） | 把 raw evidence、检索线索、truth-bearing claims 分开；事实授权只给有证据的 claim atom；否则「出处角色坍塌」 | 直接对应 121 条 `who=memory` 被当原话：证据、复述、她的话、记忆回写必须分级；断言只是 claim，不自动等于事实 |
| [Rethinking How to Remember: Beyond Atomic Facts in Lifelong LLM Agent Memory](https://arxiv.org/abs/2605.19952)（TriMem） | 保留 raw 片段（带来源 id）、原子事实、综合画像三种粒度；只做原子事实会丢细节、难做深推理 | 反面提醒：不要用断言替代卡；raw 与整卡是底稿，断言只是可引用视图 |
| [Substrate Before Synthesis: Facts, Abstractions, Perspectives, and Goals as a Provenance-Typed Memory](https://arxiv.org/abs/2612.28614)（Proxiima） | 保留原文、让结论连到证据；撤回时 165 个后代全撤；评测里仍出现已忘信息泄露（28/69 vs 23/69）；更换 judge 可使准确率变化 2.0–8.4 个百分点 | 支持「raw 不可变 + 证据指针」；提醒纠错传播要覆盖派生内容（v1 尚无派生图，先留口）；评测要固定 judge、防自欺 |
| [FActScore: Fine-grained Atomic Evaluation of Factual Precision in Long Form Text Generation](https://aclanthology.org/2023.emnlp-main.741/)（EMNLP 2023） | 把长文拆成 atomic facts，按「有可靠来源支持」的比例算精度 | 借「逐句有据率」这个指标来衡量断言证据覆盖；不借其自动事实核验（识海场景不需要） |
| [HydraClaim](https://pypi.org/project/hydraclaim/) | claim + provenance + validity window；`SUPERSEDES` / `CONTRADICTS` 是一等结构；bitemporal 读；答案带引用；合成冲突集上 Router+Graph Probe 0.980 vs 朴素 RAG 0.280（原型、合成数据） | 数据模型直接参考：aid/证据/时间窗/状态/冲突分家；但不把其合成集结果当识海基线 |
| [Zep: A Temporal Knowledge Graph Architecture for Agent Memory](https://arxiv.org/abs/2501.13956) / [Zep Research](https://www.getzep.com/research/) | 每个事实保留两条时间线（何时为真、何时得知）；新信息矛盾时关闭旧事实但留档 | 对应「两本时间 + 断言级 validity」；「关闭旧句」可参考，但识海坚持「证据不足只标不盖」 |
| [Beyond Retrieval: Deterministic Memory Governance with Pairwise Constraints and Certified Repair](https://aclanthology.org/2026.aacl-long.246/)（AACL 2026） | 原始检索在 47–51% 的治理场景带回不安全组合；治理后不安全合并降到 0%，答案效用保留在约 2–4 个百分点内；must-link / cannot-link 约束可审计 | 说明「检索到」≠「可以安全用」；断言/冲突治理值得做，但必须是可审计、可回滚的确定性约束，不是弱规则自动覆盖 |
| [Knowledge Conflicts for LLMs: A Survey](https://aclanthology.org/2024.emnlp-main.486/)（EMNLP 2024） | 冲突分 context-memory、inter-context、intra-memory 三类 | 给冲突分层：原话 vs 记忆（context-memory）与记忆之间（intra-memory）要分开处理；证据链问题先于冲突判定 |

---

## 7. 复现口径与边界

- **漏斗/断言数**：活跃 `!dead && !archived`；`splitAssertions` 同 `lib/assertions.js`；`looksLikeCodeOrDoc` 同文件；可落盘 = 非规则/禁区/承诺/设定/自述、断言 2–24 句、正文 ≤2400 字、`looksLikeCode` 后 ≥2 句。
- **证据**：121 条 `evidenceRef` 逐条读 `raw/<file>.jsonl` 非空行；121/121 `who='memory'`；869 句断言与 raw 逐字/二元重合统计；41 张「有原话」用 `lib/usage.js` 现有函数在活跃卡上重算。
- **改口**：按 `lib/contradict.js` 的 `V2_TOPICS` 词表复刻预筛（24 个非宽泛话题 / 129 词；broad 话题跳过），对 961 张活跃卡两两跑工作副本 `conflictBetween`；事实键对 0；704 命中；人工抽 30 随机 + 30 非宽泛；写入模拟为每张卡当作最新、只与更早的卡比、每卡最多 5 命中。
- **拆句异常**：在可落盘 818 张卡的 5,874 句上统计引号/括号不平衡、首尾引号、<6 字、列表/编号碎片；引号感知原型为临时脚本（未入仓、不进 live）。
- **边界**：快照 15:25，库和 raw 仍在增长；live 与工作副本按 15:22 热重载记录基本一致，但未逐行 diff；冲突模拟不是写路径原样触发（见 1.4C 说明）；60 对人工复核是单审，正式评估需双人盲标与置信区间。
- 本次研究**没有**改源码、live、真库、raw；实验只在临时目录；唯一产出为本文件。

---

**给下一步的三句话**：先把「有原话」这 41 张假标签和 raw 里 94.2% 的非真人 user 行（其中定时提醒 210,703 行）修掉；再把断言 span 和证据指针按新卡落盘、旧卡懒物化；自动改口先停手，等真库标注样本把精确率从 0 拉到 90% 以上再谈。
