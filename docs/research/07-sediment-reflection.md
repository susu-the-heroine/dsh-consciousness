# 07 · 沉淀与自省：认识从证据和反例长出来

> 研究任务 task-7 · 2026-12-26
> 只读：工作副本 `C:\Users\Administrator\Desktop\dsh-consciousness2-work`（代码）与真库 `C:\Users\Administrator\.dsh\consciousness-seas\main`（数据/辅助文件只读）。
> 不改源码、不改 live 插件、不动真库与 raw、不写实现代码。
> 口径：真库数字均为 2026-12-26 只读实测；"工作副本代码"与"真库现在长什么样"分开写，因为部分 P0 改动在真库数据里还看不到（见 §1.2）。

---

## 0. 结论先行

1. **现在的"沉淀"是纯频次聚类，而且在真库上永远是 0。** `findSedimentCandidates` 按「前两个实体 + 第一个分类」分组，要求 ≥3 条、≥3 个不同天、平均 confidence ≥0.6。真库 961 条活记忆分出 260 组、22 组 ≥3 条，但 **0 组跨 ≥3 天**；原因是 861/961 条 `bornEstimated`（12-07 一天就占 672 条），候选函数返回空，`memory_sediment` 永远回"暂时没有该沉淀的。"。`layer='sediment'` 全库 **0 条**——"认识"这一层实际上不存在。
2. **现在的"念头/自省"几乎全是机器占位。** 念头池 491 条：模型真写的只有 **3 条**（11-07、11-11）；**488 条**是 `tick.js` 写的 `origin:'pending'` 占位句（"又想起「X」——还没说清"）；`flat` 359 条（73%）。最近一份审计（12-23→12-26）：`self-thought` 38 次 **全部是 pending**、`thought-flat` 30 次；`memory_think` 历史上只成功过 3 次。当前注入里【她自己的事】显示的就是一句 pending 占位句（"又想起「不明显啊 都开循环播放就行了」——还没说清"）。
3. **"有一句还没写下来"是断头路。** `inject.js` 用 `!_todo.written` 判"还没写"，但**全仓没有任何地方写 `written`**；autoThink 的 60 条记录 60 条带 prompt、**0 条 written**。于是同一条线索在本会话多轮注入里一直挂着（新纪录 07:03 UTC，至少 0.4 小时后仍在）。而 `memory_think` 写的是另一个文件（`consciousness-self.json`），与 `consciousness-thoughts.json` 不挂钩。
4. **真库的"原话证据"现在其实是记忆正文的副本。** 121 条活记忆挂着 `evidenceRef`，但 126 条指针（含沉底）**全部指向 raw 里 `who:'memory'` 的行，0 条指向 `who:'user'`**；其中 110 条与记忆正文逐字相同。raw 本身有 231,385 行用户原话、哈希链基本完整——材料在，绑定没到。`learnedAt` 在真库 **0 条**。
5. **现有机制里真正"能被反驳、能改"的只有记忆卡**：`memory_confirm` / `memory_doubt`（置信 0.95 / 0.25）、`needsReview` 挂牌、`notes` 批注（只 7 条）、`supersededBy` 改口（当前 0 条，旧误标 2926 对已清）。沉淀候选、自动题面、60 字念头、故事线、self 自述都不是可反驳对象——要么没有 id，要么没有主张，要么只读派生。
6. **建议**：把"认识"做成海里一种一等对象（`kind:'insight'` + `layer:'sediment'`），带 `claim / evidence[] / counter[] / falsifier / status / revisions / span`；把 `memory_sediment` 从只读候选升级成 `propose / counter / confirm / retire` 的写入口；晋升用**独立事件 + 原话证据 + 无反例 + 有 falsifier**四道闸，反例优先于支持；身份/动机/敏感领域不自动晋升；最后用**盲评三臂 + 反例注入**来判它"比原始记忆更有用，还是更不准"。
7. **最先要做的三件**：① 修 `written` 断头路 + 屏蔽 pending 占位入注入；② 做"认识"对象与反例/修订/遗忘状态机；③ 修候选生成（独立事件，不看估出来的 born，不看实体频次），真库旧数据不自动晋升。

---

## 1. 现有沉淀 / 念头池 / 自省流程

### 1.1 五条链路，各走到哪一步

| 链路 | 入口 | 落点 | 产出 | 到了哪一步 |
|---|---|---|---|---|
| 沉淀候选 | `memory_sediment`、`/consciousness/sediment-data`、工作台「沉淀」tab | 只读，无存储 | 频次分组提示 | **只读建议，无晋升**；真库 0 条 |
| 三级念头 | `memory_think` → `selfmind.addThought` | `~/.dsh/consciousness-self.json` | ≤60 字一句，`origin:'model'` | 只有 max 档、日 3 条；历史成功 3 次 |
| 被勾住占位 | `tick.js` 每 20 分钟抽记忆，2 小时内同一条被勾 2 次 | 同 `consciousness-self.json`，`origin:'pending'` | "又想起「X」——还没说清" | 488 条，是池子主体；还会被注入当"她自己的事" |
| 自动题面 | `inject.js` 每分钟 `shouldThinkNow` → `autoThinkOnce` → `thinkops` 十种动作 | `~/.dsh/consciousness-thoughts.json` | 一条 prompt + 候选对子 | 60 条记录；`written` 永不置位；注入只读 `[0]` |
| 合成/故事线/自述 | `memory_synthesize`、`memory_story`、`self-draft`/`self-note` | 只读候选 / 新卡（需模型另写） | 对子、时间线、草稿 | 合成 60 对/日缓存（11-11 后未用）；故事线 225 条纯时间序；self 条 0、草稿文件不存在、`styleOn:0` |

补充两个容易被当成"已经做了"的地方：

- `consolidate.js`（沉底前自查）只在安静时把快淡的记忆 `strength` 抬一半，**不动 lastSeen / recallCount / arousal，也不产任何认识**；它和"记忆整合"只是同名。`archive.js` 是遗忘/归档。
- 身体页「消化 · 从进来到变成认识」：`digest.absorbed` 是按"六成吸收"写死的估算（`routes.js` 自己标了 `estimated:true`）；「沉淀成认识」一行取的是 `j.sediment`，而 `/consciousness/body-data` 里 `sediment` 返回的是 `{all, recent}` 归档计数，不是认识层；工作副本的 `身体.html` 还把整个对象直接拼进 HTML。**这两个数都不能当"认识"的指标。**

### 1.2 真库实测：丑数先摆出来

只读 `main/data.json`（2026-12-26 07:2x UTC）：

- **总量**：981 条；活 961；沉底 9；归档 11；边 4198。分层：`core` 228、`relation` 115、`experience` 638、**`sediment` 0**；`gold` 2。
- **证据**：`evidenceRef` 活 121（12.6%），全部 `backfill`；其中指向 raw `who:'user'` 的 **0 条**，指向 `who:'memory'` 的 126 条；110 条 raw 文本与记忆正文相同，16 条略有差异。`evidence` 字段只是正文副本。
- **原话层**：raw 51 个文件、255,164 行，其中有哈希 254,928 行；`who` 分布：user 231,385、memory 13,546、me 10,224、self-check 9。材料不少，缺的是"卡片 → 用户那一行"的绑定。
- **时间**：`bornEstimated` 861/961；born 最多的一天是 12-07（672 条），其次 11-02（68）、11-03（56）；**`learnedAt` 0 条**；`addedAt` 133 条、全部 11-07；born 晚于 11-15 的 751 条里，0 条有 `evidenceRef`。
- **可反驳字段**：`falsifier` 键在 835 条上、**全部为空**；`notes` 7 条、`evolvedAt` 7 条；`open:true` 47 条、`closedAt` 156 条；`needsReview` 0；`conflictWith` 0；`supersededBy` 0。
- **用法标签**（工作副本 `usage.js` 现算）：摘要·未绑原话 739、当时情绪 87、规矩 41、事实·有原话 38、还没说清 32、定下的 13、约定 5、设定 4、偏好 2。也就是说：标着"有原话"的 38 条，底下挂的也是 memory 副本行。
- **沉淀算法实测**：260 组（跳过 328 条缺实体/分类的）；≥3 条 22 组；≥3 个不同天 **0 组**。最大组"大魔王｜事件"27 条、1 天；"大魔王+大肥鱼｜情绪"18 条、2 天；"DSH｜事件"14 条、1 天。即使把"天"改成 raw 文件日，也只有 7 组跨 2 个 raw 日、0 组跨 3 个——而 11-05 与 11-07 大概率还是同一轮回填/同一场对话簇。
- **自动题面空转**：最近一份审计（12-23→12-26）`auto-think` 放行 1343 次、只 success 42 次（3.1%）；`self-thought` 38 次全是 pending；`thought-flat` 30 次。审计里的 `why` 记的是闸门理由（"库里有新东西"等），**失败原因没记**；60 条题面里 0 条被销账。
- **同场对话被算成"多次"的具体例子**：#7、#49、#68、#101 四张卡都指向 `2026-11-07.jsonl` 的 16:22–19:01 UTC 同一晚，讲的是同一件事（短视频只是副业/娱乐局），却按 `born` 落在 11-02、11-03 两个"天"里。**这就是"频次≠独立证据"的现成反例。**

### 1.3 哪些是频次/相似，哪些真带证据

| 机制 | 依据是什么 | 性质 | 带证据吗 | 能反驳/改吗 |
|---|---|---|---|---|
| `findSedimentCandidates` | 前 2 实体 + 首分类的条数、days、均值 confidence | **频次聚类**；实体取最高频、分类取多标签首项（事件 702/对话 659 统治），没有语义一致性 | 否；只回标题 | 否：没 id、没落库、没写入口 |
| `thinkauto.pickSeed` | 久未想起 + arousal + imp | 情绪/时间加权抽样 | 否 | 否 |
| `thinkops` 十种动作 | 实体 df、数字、最长短句、含"该/别"的判断句 | 从记忆里抠素材**生成问题**，不是主张 | 素材带 id；结论不落库 | 否 |
| `synth.pickPairs` | 共现实体 / 同分类高唤醒 / 高唤醒 | 配对启发式 | 带 a/b id，但合成结果不强制留指针 | 否 |
| `buildStoryline` | core/sediment/gold 按 born 排 | 纯时间列表 | 每条是记忆卡，有自身字段 | 否（只读） |
| `consolidate.js` | 衰减值 + imp | 衰减加权 | 否 | 只涨 strength |
| `selfHints` / `self-draft` | 正则找 regret/评价/选择 | 提料 | 有 from id；拟句是模板 | 否；`styleOn:0` 时没跑 |
| `usage.js` / `uncertainty.js` | confidence、evidenceRef、factKey、kind | **规则标签**，不是语义 | 看指针存在与否 | 置信可 confirm/doubt |
| `review.js` | doubt/confirm/改口 | **纠错传播** | 沿边/实体/冲突 | 只挂牌，不改结论 |
| `contradict.js` v2 | factKey/话题/主语/动作/实体 + 断言级 | **改口判定**（真带规则的反例） | 是；长卡按句比 | 命中才挂 `supersededBy`/`conflictWith` |
| `evidence.js` + raw | 用户原话 / 哈希链 / 行号 | 证据层 | 是；但真库卡片的指针没绑到 user 行 | 只读校验，不参与判定 |

**小结**：目前"生成层"（候选、题面、念头、合成、故事线）全部是频次/相似/时间/情绪启发式；"证据/反驳"只存在于**记忆卡自己**的字段与工具里（doubt、confirm、改口、批注、待复核），没有一条接进"沉淀"或"念头"。所谓"认识"没有数据载体。

### 1.4 现在能不能被反驳、修改？

分对象看：

- **记忆卡**：能，但靠显式工具。`memory_doubt` → 置信 0.25 + 沿边/实体/冲突挂 `needsReview`（上限 8）；`memory_confirm` → 0.95 + 冲突方挂待复核（上限 5）；改口由 `contradict` v2 判定（开发集 100/100；留出集 20 对：P 100%、R 80%、F1 88.9%、Acc 90%；真库旧 2926 对复核后 0 对成立，已清）；`memory_annotate` 只加批注/别名，正文不动（7 条）。**这些都是"人/模型显式去调工具"才发生，不是认识自己在长。**
- **沉淀候选**：不能。它连稳定 id 都没有；每次调用重算；没有"我不认这条"的落点；`memory_sediment` 是只读工具；工作台只能看。
- **念头**：不能。`selfmind` 的规矩是"只能删、不能改"；`memory_think` 写的一句话没有主张结构，也没有反例字段。
- **自动题面**：不能。prompt 没有 id、没有 written 状态；模型写了也归不到它头上。
- **self 自述**：不能。`kind:'self'` 真库 0 条；`self-draft` 依赖 `selfHints`、连续 3 次没确认就放弃；`styleOn:0` 时整块不跑；`self-notes.json` 文件不存在。
- **`open` 的自动开/关**：算半个"自己收"的雏形，但方向是检索驱动的：`memory_search` 字面命中就把 `open` 关掉，只有弱命中/直扫救回才把它标成 `open`。这不是"认识被反例推翻"，是"问题被答上了"。

**一句话**：现有系统能反驳"一件发生过的事"，不能反驳"我从这些事里看出来的道理"；因为后者还没有被写下来。

---

## 2. "认识"的数据模型

### 2.1 先划界：什么算认识，什么不算

**认识（insight）**：从 ≥2 个独立事件里长出来、能指导下一次说话/做事、并且**能被新事实打回或收窄**的一句判断。它必须同时具备：主张、证据（指向具体事件/原话）、可能的反例（falsifier）、置信、时间、来源。

不算认识的（防止"万物皆可沉淀"）：

| 东西 | 为什么不算 | 应放哪 |
|---|---|---|
| 单次事件、原话 | 是事实，不是概括 | 记忆卡（fact/promise/taboo…） |
| 他的明确规定（"不许劝烟酒""对外只给方向"） | 规范，不是从频次推出来的 | 规矩/禁区（`rule`/`taboo`），**不许**由认识层自动生成或覆盖 |
| 她自己的自述（"我是大肥鱼"） | 身份声明，不是可检验的概括 | `kind:'self'` |
| 摘要（把一张卡缩短） | 没有跨越事件，也没主张 | 现有 `text`/`title` |
| 念头（60 字独白、情绪、联想） | 私人的一句，不作真值承诺；**不能当证据** | 念头池（`selfmind`） |
| 风格观察（怎么说话） | 另一条路（style），证据是文本统计 | `style` |
| "两说"（两条都像真的、还没定） | 认识的前置态；直接当认识会硬答 | 待复核/contested，或 `memory_ask` 反问 |

### 2.2 放在哪：做成海里的点（`kind:'insight'`，`layer:'sediment'`），不另开库

建议**不要**新建 `insights.json` 或 `data.insights` 顶层数组。理由：认识需要复用 raw 证据、备份、写锁、导出、镜像、边、检索、trace、故事线；另开一套等于把这些再实现一遍，也更容易漏删/漏备份。做成 `data.points` 里一种新 kind：

- `kind:'insight'`、`layer:'sediment'`（`buildStoryline` 已经认 sediment 层，`findSedimentCandidates` 已经跳过 sediment，`inject` 核心层只取 `layer==='core'`）。
- `KINDS` 里加 `insight: { indexed:true, vector:true, forgettable:true, inject:'insight', label:'认识' }`；`isSetting` 不认它（别让它进"永不淡"的设定层）；`usage.js` 在 `summary` 之前加认识分支。
- `readSea` 只过滤 `style/self`，`insight` 能自然通过；`memory_add` 的 kind 枚举不接受 `insight`，只允许 `memory_sediment`（或新工具）写，防止模型把认识当普通记忆随手加。
- 关键：**认识卡自己不要挂 `evidenceRef`**（放 `insight.evidence[].rawRef`）。否则 `usage.js` 一看到 `evidenceRef` 就贴"事实·有原话"，把推断当成了原话。

### 2.3 字段（示意，不是实现）

```json
{
  "id": 1001,
  "kind": "insight",
  "layer": "sediment",
  "title": "他嘴上的输得起，是有范围的",
  "text": "他嘴上把短视频当副业、说做不起来也不痛；可真做起项目来，他比谁都在意数。",
  "alias": "他到底在不在意做不成",
  "entities": ["大肥鱼", "副业"],
  "category": ["关系", "工作"],
  "born": 1793603985388,
  "learnedAt": 1798270000000,
  "confidence": 0.62,
  "source": "inferred",
  "derivedBy": "auto",
  "evidenceRef": null,
  "insight": {
    "claim": "他嘴上说短视频做不成也不痛；但真投入的项目上，他盯数盯得紧。",
    "about": "he",
    "scope": "聊短视频/副业；2026-11 起",
    "status": "active",
    "evidence": [
      {
        "pointId": 49,
        "assertion": 0,
        "kind": "quote",
        "quote": "做短视频我也就当副业，如果成功做起来了再转主业，没做起来也不痛",
        "rawRef": {"file": "2026-11-07.jsonl", "line": 119},
        "at": 1793600000000,
        "learnedAt": 1793986943131,
        "episode": "2026-11-07#c1",
        "weight": 0.9
      },
      {
        "pointId": 225,
        "assertion": 0,
        "kind": "summary",
        "quote": "规模测到三十万条，别再说成三万",
        "rawRef": null,
        "at": 1796000000000,
        "episode": "2026-12-09#c2",
        "weight": 0.45
      }
    ],
    "counter": [
      {
        "pointId": 977,
        "quote": "他看出幂律假命题，比我的机器快",
        "kind": "scope",
        "strength": "weak",
        "by": "model",
        "note": "不推翻'嘴上输得起'，但把范围收到'没押身家的事'",
        "at": 1797000000000
      }
    ],
    "falsifier": "如果他为一个视频没爆明显停摆，或开始把'必须做成'挂嘴上——这条收回",
    "span": {"from": 1793600000000, "to": 1796000000000},
    "basis": {"episodes": 2, "days": 2, "rawBacked": 1, "counterStrong": 0, "counterWeak": 1},
    "revisions": [
      {
        "v": 1,
        "at": 1796000000000,
        "from": "他把短视频当副业，做不起来也不痛——他输得起。",
        "to": "他嘴上输得起；真投入的项目上，他盯数盯得紧。",
        "reason": "反例：12 月项目上他盯数很紧；把范围收窄，不整条丢掉",
        "by": "auto",
        "evidenceIds": [977]
      }
    ],
    "userConfirmedAt": 0,
    "lastSupportedAt": 1796000000000,
    "lastCheckedAt": 1798270000000,
    "retiredAt": 0,
    "retiredReason": "",
    "fingerprint": "he|副业|输得起"
  }
}
```

字段口径：

- **`claim` / `text`**：`claim` 是可检验的规范化说法（含主语、范围、方向）；`text` 是可读/可检索版本（实现时可令 `text = claim`，只为兼容现有 `lineOf`/向量）。
- **`about`**：`he`（关于他）/ `us`（关于我们）/ `self`（关于我）/ `world`（关于做事/世界）。`us`/`self` 更私密，自动晋升门槛更高。
- **`scope`**：范围（哪件事、哪段时间、"至少目前"）。**没有范围的不许进 active。** 身份/人格定性（"他就是个控制狂"）必须另有跨情境证据和用户确认，默认只到 candidate。
- **`evidence[]`**：只放指针，不放"独立证据"的长篇复制。
  - `pointId` + 可选 `assertion`（句子级，接 task-2 的断言）；`kind`：`quote`（有 raw 用户原话）/ `summary`（只有记忆正文）/ `user`（他当面明说的概括）。
  - `rawRef`：`{file,line}`，指向 raw；实现必须校验 raw 行的 `who` 与 `text`，**`who:'memory'` 的点不能算 `quote`**（真库当前 126 条全是这种，见 §1.2）。
  - `episode`：独立性键（同一次对话/同一个 raw 日 = 一个 episode）；**同一场对话里的几张卡只算 1 次**。
  - `at`（事在）与 `learnedAt`（知道）分开；估出来的时间不参与独立性计算。
- **`counter[]`**：`kind` 分三类（借 defeasible reasoning 的区分）：`rebut`（同范围下相反）/ `undercut`（证据本身不成立：记错、日期错、重复计数、原话读不到）/ `scope`（只在更窄范围成立）。`strength` 只认 strong/weak；`by` 记 `he`/`rule`/`model`。**反例只反"认识"，不反"事实"**：认识被推翻时，底下的记忆卡不动；只有他说"那件事根本没发生"才去 `memory_doubt` 证据卡。
- **`falsifier`**：必须有，且要落到"出现什么就能判它错"。写不出 falsifier 的，最多 candidate，不能 active。（真库已预留 `falsifier` 字段，835 条全空——正好接着用。）
- **`status`**：`candidate` / `active` / `contested` / `retired` / `dormant`（见 §2.5）。
- **`revisions[]`**：append-only；每次改 claim 都留旧句、旧值、原因、证据/反例 id。**认识可以改，旧版本不删**；记忆卡的正文仍然一个字不动。
- **`fingerprint`**：归一化后的"主语|话题|方向"，用于去重与**防复活**（见 §3.3/§3.5）。
- **时间**：`born` = 证据覆盖最早那件事（事在）；`learnedAt` = 这条认识什么时候形成（记于）；`span` = 证据从哪到哪；`revisions[].at` = 每次改的时间。故事线里"她这一路"应按 `learnedAt` 落位，同时显示 `span`，而不是把 11 月的事强行排到 11 月。
- **`source` / `derivedBy`**：`source:'inferred'`（建议在 `uncertainty.js` 的 SOURCES 里加一档，base 0.5）；`derivedBy: auto|model|synthesis|user`。只有他当面说出的概括才用 `source:'he'`，且仍要走证据闭包。
- **同 id 复用的字段**：`alias`（换问法找得到）、`entities`、`category`、`imp`、`strength`、`lastSeen`、`archived`、`validUntil`、`supersededBy`、`open`（**默认 false**；contested 不用 `open`，避免被 `memory_search` 字面命中悄悄关掉）。
- **不要复用的字段**：`evidenceRef`（防止 usage 误贴"有原话"）、`factKey`（不认识不是单值事实键）、`rule`/`gold`（不自动进规矩/里程碑）。

### 2.4 置信度：分档 + 依据，不假装是概率

置信度用现有 `confidence`（排序权重 `rankWeight` 可继续用），但含义改为"这条概括有多站得住"，并强制带上 `basis`，方便显示与复核：

| 档 | 值 | 条件 |
|---|---|---|
| 候选 | 0.35 | 1 个 episode，或证据是摘要/无原话，或 falsifier 还没写 |
| 有据（active 下限） | 0.60 | ≥2 个独立 episode；至少 1 条 raw 用户原话；反例 0；falsifier+scope 齐；非敏感/非身份自动项 |
| 较稳 | 0.75 | 3 个独立 episode 或跨 2 个情境；30 天内无新反例；或他本人确认过 |
| 确认封顶 | 0.90 | 他说"对/就是这样"；**不给 0.95**（0.95 留给"他原话"） |

调分规则（简单、可复算、写进 `basis`）：

- 每条强支持（raw 原话 + 新 episode）+0.10，最多加到 0.75；摘要支持 +0.05。
- 同 episode 的重复卡、同一话题的再描述、检索命中、被想起、模型念头：**不加分**（检索不是证据）。
- 弱反例 −0.10；强反例 −0.25；用户直接否定 −0.40（并立刻 contested/retired）；证据被 doubt/判无效按 undercut −0.15 并重算。
- 既没有加分也没有反例的时间流逝：**不改真值，只改优先级**（`lastSupportedAt` 超 60 天降一档显示、120 天 dormant）。"没有新证据"不是"被推翻"。
- 显示不用小数：注入里只给〔认识·有据〕/〔认识·较稳〕/〔认识·单薄〕/〔认识·有反例〕/〔认识·已收回〕。

### 2.5 状态机

```
        propose（≥1 证据 + claim）
                 │
                 ▼
            candidate ──TTL 14 天 / 被合并 / 被判定不是认识──► 丢弃或 retired
                 │ 晋升闸（§3.2）
                 ▼
              active ──强反例 / 用户否定 / 支持跌到 1──► contested
                 │                                        │
                 │ 新证据/用户确认                        │ 持续无反例 + 用户确认
                 ▼                                        ▼
              active ◄────────────────────────────── contested
                 │ 收窄范围（revision v+1，仍是 active）
                 │ 无反例但久无支持（60/120/180 天）
                 ▼
             dormant ──► archived（可捞回，不删）
                 │ 用户明确要求删（走 task-5 真删除）
                 ▼
               retired（旧看法留着，可追溯）
```

- **不物理删除**：任何自动流程都只改 `status`/`validUntil`/`archived`；用户明确说"删/忘"才走 delete 协议（task-5）。
- **contested 一律标〔认识·有反例〕并写明反例是什么**；注入时若有反例，必须带上"但有一回…"，不能只讲结论。
- **retired 可被重新打开**：只有"用户确认"或"退役后 ≥2 个新独立 episode 且无反例"；打开时记 `reopenedAt`，不自称"我早就知道"。

### 2.6 一个真实口味的例子

现有材料里最像"认识"的一组，是 #49/#68/#101：他说"短视频就当副业，做不成也不痛"。若只看这 3 张卡 + #7（有退路），会很容易长成"他输得起"这种漂亮但危险的定性。反例也已经在库里：12 月项目上他盯数、盯参考、盯下载（#225 等）；他 12-12 还改口"不当踩肩膀的，要当巨人"（#976）。于是更诚实的认识是：

> **他嘴上输得起；真押上心的项目，他比谁都在意数。别拿"娱乐局"当借口敷衍他的项目数。**

证据：#49/#101（原话）+ #225/#977（项目上盯数）；反例：#977 是 `scope` 型，不是 `rebut`；falsifier："如果他为一个视频没爆明显停摆，或开始把'必须做成'挂嘴上，这条收回。" 这条既比单张卡更可用，又保留了被修正的口子；而且它天然和#101 的"规矩/定性"区分开——**认识不是给用户贴的新标签，是给自己下次说话的一个约束**。

---

## 3. 自动流程：生成 → 晋升 → 反驳 → 修改 → 遗忘

先说约束：**插件里没有模型 API**（`think.js` 的注释写死了）。所以"自动生成"不能变成后台偷偷调模型；可行的只有两种：① 后台做**确定性候选检测**（不花钱）；② 借下一轮注入把"题面"递给宿主模型，由它写（现有"有一句还没写下来"的路子，受 max 档/日额度/熔断管）。下面所有流程都按这个约束设计。

### 3.1 生成（候选从哪来）

五路来源，全部要求**可追溯到具体记忆/原话**：

1. **跨事件模式（主路）**：确定性扫描 7–14 天内新写/新改的记忆，按"主体（他/我们/我）+ 话题（实体/分类/关键词）"聚类。**不再按实体频次本身，而是看"不同 episode 里出现同一方向的说法/行为"**。最少 2 个 episode；同一 raw 日/同一场对话算 1 个；`bornEstimated` 的日子不算独立日。产出只是候选线索（"这几件可能是同一个模式：…"），不生成 claim。
2. **单次强事件 + 既有认识**：新记忆命中某条 active/candidate 的 entities 或 fingerprint → 走"支持/反例"判定，不另起新认识。
3. **自省/合成**：`memory_synthesize` 的对子、`thinkops` 的动作结果，可以作为候选；但必须带 a/b 两个 pointId，且至少 1 个是 raw 可核实或他明说的；否则只进念头池。
4. **失败/后悔/选择**：`selfHints`（`herSide.regret`、选择词）是很好的"关于我"候选线索（真库 `herSide.regret` 25 条）；同样要 ≥2 个 episode，不能一次后悔就长成"我总…"。
5. **他当面说的概括**（"我一般…""我从来不…"）：可直接建 candidate，`source:'he'`；但若是规范（"不许…"），进规矩，不进认识。

**不做的生成**：不从"出现次数"直接生成；不从单条记忆生成；不从模型自己的念头/认识生成（防自证循环）；不从网页/工具输出/自动消息（goal_round、system-reminder、Objective）生成（接 task-8）；旧库里 861 条估时、0 条 `learnedAt` 的卡片**不自动晋升**，只可人工标"这组像"。

### 3.2 晋升（candidate → active）

四道硬闸，全部通过才自动晋升（低风险类型）：

1. **证据闸**：≥2 个独立 episode；至少 1 条是 raw 用户原话（`who:'user'`，且文本能对上）或他当面明说；`bornEstimated`/同场重复/模型念头/其它认识**都不计数**。
2. **一致性闸**：`counter` 为空，且 `contradict` v2 没报同范围相反；同主题不同方向的两条，先做"两说"候选，不硬选多数。
3. **可反驳闸**：`falsifier` 非空、`scope` 非空；出现"他永远/他就是/从不"这类无量词限定且只有 ≤2 个 episode 的，**打回改窄**（"在…上/至少目前"）。
4. **对象闸**：`about:'he'` 且话题属于身份/动机/关系定性/健康/睡眠/烟酒/钱与房/家人 → **不自动晋升**，最多 candidate + 一次确认问句；涉及"以后怎么对他"的行为改变也一样。低风险行为观察（"他改口后跟新的走""他先看数字再谈"）可自动 active，但 `userConfirmedAt:0` 要如实标出。

另外：反重复（与现有 active 同 fingerprint 的合并/修订，不新建）；规模上限（candidate 队列 ≤20、active ≤40/海，超了先合并，再按"证据少+久无支持"淘汰到 dormant）；晋升后仍标"我自己看出来的，不是原话"（§4.3）。

### 3.3 反驳（怎么被打回）

三个入口，优先级从高到低：

1. **他本人纠正**（最强）：他说"不是这样/我没那个意思/你别乱总结"→ 若在说事实，走 `memory_doubt` 证据卡；若在说概括，写一条 `counter{kind:'rebut'|'scope', by:'he'}`，**立刻** contested 或 retired，不跟他辩。下一轮注入就带"我原来那么看，今天你说不是，我按新的来"（不急着追问；除非他愿意说新的看法）。
2. **新事实相反**（次强）：新写的 raw 用户原话 + 同主体/话题，经 `contradict` v2（或断言级）判为相反 → strong counter；直接 contested。若新事实只是改变了他（"我不做副业了"），不是反例而是**时间/范围变化**：把旧认识标为"当时"，或 `retiredReason:'他的情况变了'`，并连到改口后的新事实（接 task-3 的时间链）。**不能拿"情况变了"惩罚旧认识**。
3. **证据不成立**（undercut）：支持记忆被 `memory_doubt`、被改期（`memory_date` 改成估的）、被证明是重复计数、raw 行 `who:'memory'`/读不到 → 扣掉该支持并重算；支持跌到 1 → 回 candidate。**认识错了不等于事实错了**，不自动反怀疑证据卡。

模型检测只能做"提议"：模型发现可能是反例时，写 `counter{by:'model', strength:'weak'|'strong'}`；只有带 raw 原话 + 明确同范围相反的，才可自动降到 contested；其余只挂 `needsReview` / 等下一次确认。`by:'model'` 的强反例不得直接 retired；retired 只能由 `he` 或 2 条以上强证据触发。

**不对称原则**：反驳比支持容易（1 条强反例 → contested；他说不是 → retired）；支持比反驳难（2 独立 episode 才 active）。理由：错误概括的伤害大于少一条认识。

### 3.4 修改（改就留版本）

- 新反例是 scope 型（只在更窄范围成立）→ **收窄**：append 一条 revision（旧句、新句、原因、反例 id），`claim` 更新，status 仍 active/或先 contested 待确认；绝不用"他就是这样"把反例吞掉。
- 新证据支持更强的说法 → 只加分/升档，不改 claim。
- 两条认识撞车（同 fingerprint、方向相反）→ 合并成一条带"两说"的 candidate，或保留较强那条并把另一条 `supersededBy`（旧句留档）。
- 一条认识被拆成两条（"他急的时候" vs "他平时"）→ 旧的 retired，`revisions` 记"拆分为 #a/#b"，新的各带证据。
- **改动上限**：同一条 30 天内 revision ≤3；超过就标 `unstable:true`，停止自动改，只在注入里留一句"这条我反复改过，先搁着"，等用户一句话。防止在两种说法之间来回摇。
- 旧版本永远能查到：`memory_trace` 显示 v1→v2→v3、为什么改、因为哪个反例；`asOf` 查询按当时版本回答（接 task-3）。

### 3.5 遗忘

- **candidate**：14 天没晋升且无新证据 → 丢弃/归档；不占注入。
- **active**：60 天无新支持 → 降到"单薄"显示；120 天 → `dormant`（仍可搜、不进注入）；180 天 → `archived`（可捞回）。这是**刷新优先级**，不是判定它变假。
- **retired / 被收窄的旧版本**：不删，只在 trace/故事线里以"曾经这么看"出现；注入不再主动提。
- **防复活**：每个 retired 认识留 `fingerprint` + `retiredReason`；候选生成时先查这张黑名单。没有 ≥2 个新独立 episode 或用户确认，不许重新长出来；用户明确说"别再提这条"→ `blocked:true`，永久不再生成（除非他本人改口）。
- **用户删除**：按 task-5 的真删除协议；删掉证据记忆/raw 后，认识的对应证据变 undercut（`rawRef` 失联），按 §3.3 重算；若支持不足则自动降为 candidate/dormant；全量 purge 时认识的证据指针一并清（不能留"幽灵引文"）。
- **上限**：active 认识 ≤40/海（约 961 条活记忆的 4%），超过就合并/降级；注入每轮 ≤2 条。认识不该比记忆还多。

### 3.6 什么时候问用户，什么时候自己收

**自己收（不问，直接做）**：

- 新 raw 原话**直接支持** → 加 evidence、调 confidence、更新 `lastSupportedAt`；不打扰。
- 新 raw 原话**直接推翻** → 立即 contested（若他明确说不是 → retired），下一轮用更窄的说法；不先问"你觉得呢"。
- 支持记忆被 doubt / 读不到 → 重算、降档、挂待复核；不惊动他。
- candidate 过期、重复合并、dormant、归档 → 后台做。
- 检索/被想起/被引用：**只加 strength/优先级，不算证据**，不调 confidence。
- 低风险行为认识（"他改口后跟新走"）证据齐 → 自动 active，`userConfirmedAt:0`。

**问用户（一次，给具体锚点，带默认做法）**：

1. 两条都像真的、都有证据（"两说"）：问哪边更接近，或先两边都不当定论。
2. 认识会**改变她怎么对他**（"以后别主动问他进度""他其实不想被夸"）：先确认，再改行为；这类默认不自动 active。
3. 关于**身份/动机/关系定性**（"他就是不想做""他拿你当工具"）：必须他确认，哪怕证据多。
4. **敏感领域**（健康、睡眠、烟酒、钱/房/车、家人、隐私）：不自动晋升、不主动提。
5. 反例是 `rebut` 但只有 1 条、或来自模型推断（不是他原话）：问一句"我原来这么看…，但今天这样，是不是我看偏了"。
6. retired 认识想复活、或要收窄/拆分得复杂：问一次。
7. 写不出 falsifier / 只有摘要证据：**不问**，留在 candidate，等更多证据。

问的写法：一句话，两个锚点（#a、#b），给默认——"我原来记的是'…'（因为 #a、#b）；今天你说'…'。我按新的来，还是两件事都留着？" 不问"你觉得我理解得对吗"（把判断推回给他），也不一次问三条。他没接/没答（"这事我没记到"这种规则回复）要记成"没答"，不替他补答案。

---

## 4. 和断言级、时间链、不确定闭环怎么啮合

### 4.1 断言级（接 task-2）

- **证据可以细到一句**：`evidence[].pointId + assertion`（现在 `assertions.js` 只在注入时读时拆，没存）；长卡拆句能力可复用（docs/断言级.md：858 张可拆卡、9,194 句；69 张 >20 句的退回摘要）。认识引用摘要时，最好引用raw 原话；引用不了原话时，至少指到具体那一句，**不要拿整张长卡当一条证据**。
- **同卡含正反两句**：允许 `evidence` 引第 1 句、`counter` 引第 3 句；这样"一张卡自相矛盾"能被识别，而不是被 `contradict` v2 的"长卡跳过"吞掉（v2 已做过长卡断言级扩展：最多 8 句，留出集 8/10，无新增误报；再把这条用于认识证据/反例）。
- **断言存不存**：建议先不批量落库 `assertions`；只在"被认识引用"时固化 `{pointId, index, text}` 快照；若断言文本变了、index 对不上，用 quote 文本回找，找不到就当证据失效（不静默换一句）。
- **反向约束**：`SKIP_KINDS` 加上 `insight`（认识卡不再拆句）；认识的 `text/claim` 本身保持一句话，别写成论文。

### 4.2 时间链（接 task-3）

- **两本时间必须真的落进卡片**：真库 `learnedAt` 0 条、`addedAt` 全部 11-07，说明两本时间还停留在工作副本/没覆盖旧数据。认识要算独立性，必须先有可靠的 `learnedAt`/episode；没有就先不自动晋升（或只按 raw 文件日，保守算 1 次）。
- **认识的时间语义**：`span.from/to` = 证据覆盖的事在范围；`born` = span.from；`learnedAt` = 形成时间；`revisions[].at` = 每次改；`lastSupportedAt` = 最近一次有**新证据**（不是检索）；`validUntil` = retired 时。故事线/时间链按 `learnedAt` 落位，并显示"从 X 到 Y 的事"——不然 11 月的事和 12 月才长出来的理解会混成一天。
- **新边类型**（复用 `edges.js`，建议加到 `data.edges`）：`generalizes`（认识→证据卡）、`contra`（认识→反例卡）、`revises`（新版本→旧版本）、`derived-from`（认识→认识/合成对子）。`findAnalogy` 的"结构像"和 `memory_search` 的 `asOf` 才能沿链走："为什么这么看"→ 认识→证据；"后来呢"→ 改口/反例→修订。
- **改口 vs 改认识**：改口（`factKey`/`supersededBy`）是"事实变了"；认识修订是"我对事实的概括变了"。前者可能触发后者收窄/退场，但**不是反例**。例：他 12-12 改口"不当踩肩膀的，要当巨人"（#976）→ 旧的"他只想稳稳做副业"认识应标"当时/改口前"，而不是记成"他说谎"。
- **`asOf` 查询**：`memory_search` 已支持 `asOf`；认识的 `asOf` 要能回答"在 11-10 那天，她的看法是 v1 还是 v2"，用 `revisions`/`learnedAt` 而不是当前 claim。

### 4.3 不确定闭环（接 task-4）

- **来源标注**：认识 `source:'inferred'`；注入标签 `〔认识·…〕`；图例补一句"认识是我自己推的，不是他的原话；可参考，不能当证据；有反例就先说更窄的"。记忆卡的 `evidenceRef` 语义不变；认识的证据走 `insight.evidence[].rawRef`。
- **确认/怀疑的语义要分开**：
  - `memory_confirm` 打在认识上：**不要**拉到 0.95（那是原话的档）；设为 `userConfirmedAt`、`confidence=0.90`、status active。
  - `memory_doubt` 打在认识上：不要走普通 `doubt`（0.25 + 沿边扩散）；改成 `counter{by:'he', kind:'rebut'|'scope'}` + contested/retired；**不要把反例传播到证据卡**（除非他说事件本身是假的）。
  - `needsReview` 继续挂在"需要人再看"的对象上：支持卡被 doubt、认识被标反例、或认识与冲突卡撞车时，给认识挂 `needsReview{fromId, reason:'counter'|'support-gone'|'user-correction'}`；`usage.js` 贴 `·待复核`；`memory_trace` 显示。`review.js` 目前只走一跳、上限 8/5、不递归（docs/纠错传播.md），够用；先别扩。
  - 用户纠正的话术：注入里已有"他在纠错"提示，补一句"若是纠正对她的总结，用 `memory_sediment action:'counter'` 记下，不要只改记忆"。
- **排序/门槛**：`rankWeight`（0.95→×1.23，0.25→×0.91；<0.4 再 ×0.8；needsReview ×0.75）可直接用于认识；但**不要**因为 confidence 0.6 就把认识排到强相关原话前面——认识在注入里单独成块，优先级低于规矩/约定/原话事实，仅在"问为什么/怎么看/老毛病"这类问题上给。`minScore` 不动。
- **`open` 不要复用**：`memory_search` 的字面命中会自动关 `open`；认识若用 `open` 表示 contested，会被一次搜索悄悄"关掉"。contested 用 `status` + 标签，不用 `open`。
- **检索命中 ≠ 支持**：`reinforcePoint` 只动 strength/lastSeen；认识的 `evidence`/`confidence` 只能由**新的 raw 用户原话或他明确确认**驱动。否则"被想起越多次越真"就是自欺。
- **验证闭环**：`memory_judge` 目前只给检索打分（hit/miss/wrong）；建议加一档"认识判定"（`target:'insight'` 或 `memory_sediment action:'feedback'`）：用于/没用上、被他说不是、说中了——攒够才谈"认识有没有用"。

### 4.4 "有一句还没写下来"的具体修法

这是本任务里最立即可做、最像"自省闭环"的一处，建议单独做：

1. `autoThinkOnce` 写记录时给 `id`，注入只显示当前会话/当天最新一条未处理的；`inject.js` 不再只看 `_tm[0]`，而是找"最近 6 小时内、未 written、未过期"的那条。
2. **谁写谁销账**：`finishThink` 写念头后，按 `seedId`/`recordId` 调 `markThoughtWritten(recordId, 'memory_think')`；`memory_sediment propose` 写成认识也销账；模型明确说"不写"（或 6 小时过期）也标 `written:'expired'`。这样同一题面在 6 小时内最多出现一次，不会像现在这样一直挂。
3. **提示词改准**：当前注入只给"线索：<seeded 标题>"+"该写成一句"——既没有那道题（`ops` 问的是什么）、也没说清是"念头"还是"认识"。改成两选一：
   - 若候选线索已有 ≥2 个独立证据：`【有一条快长成了】线索：…；证据：#a、#b（跨 2 天）；写成认识要带：一句判断（含范围）+ 一个反例条件；写不了就回"还不够"。`
   - 否则走原念头：`【有一句还没写下来】线索：…；只写你此刻的一句（≤60 字），别写成结论。`
4. **pending 占位别进门**：`tick.js` 现在把"又想起「X」——还没说清"写进念头池（488 条），`inject.js` 的 `listThoughts(1)`（【她自己的事】）和 `listThoughts(3)`（【她心里挂着】）会把它当她的念头。建议：`origin:'pending'` 永不被注入当"她自己的话"；内观页单列为"被勾住·未成文"；或者干脆不写池，只留在 `heart.beingDrawn`（它本来就有）。**机器占位不是她的念头，更不是认识。**
5. **自述路径**：`styleOn:0` 时 `selfForInject/selfDue/draftFor` 整块不跑；真库 `kind:'self'` 0 条、草稿文件不存在。要么明确关掉这条（别在代码里留"看起来在跑"的假象），要么打开并补 `self` 的写入方；不要两条都不管。

---

## 5. 最小实现、测试、评测

### 5.1 最小实现（按优先级，不写代码；文件/函数级）

**P0 · 止血 + 最小闭环（约 1–2 天）**

| 文件 | 改动点 |
|---|---|
| `lib/thinkauto.js` | 记录加 `id`；加 `markThoughtWritten(id, by)`；`autoThinkOnce` 只写一条、不重复；失败原因写进记录（为什么 1343 次放行只有 42 次成功） |
| `lib/think.js` / `lib/selfmind.js` | `finishThink` 成功后销账；`origin:'pending'` 不计额度、不进注入 |
| `lib/inject.js` | 按 §4.4 重写【有一句还没写下来】（选最近未写记录、一次性）；`listThoughts` 过滤 `pending`；新增【我大概看出来的】块（≤2 条，带标签/证据数/反例，附"我自己推的，不是原话"）；图例补认识；认识不放进【她一直记着的】 |
| `lib/kinds.js` | 注册 `insight`（indexed/vector/forgettable/inject）；`isSetting` 不认；`assertions.SKIP_KINDS` 加 insight |
| `lib/insight.js`（新，纯函数） | `validateClaim/scope/falsifier`；`independentEpisodes()`；`weighEvidence()`（校验 raw `who`/文本）；`confidenceOfInsight()`；`canPromote()`；`applyCounter()`；`applyRevision()`；`ageTick()`；`fingerprintOf()`；`isBlocked()` |
| `lib/analysis.js` | 重写 `findSedimentCandidates`（或新增 `findInsightCandidates`）：≥2 独立 episode、排除 `bornEstimated` 日、实体/话题聚类（高频实体不做键、多标签分类不做首项）、返回 `evidenceIds/episodes/days/gateMissing/why`；旧库无真日期时返回空 + 原因 |
| `lib/tools.js` `sedimentTool` | 加 `action: list|candidates|propose|support|counter|confirm|retire|reopen`（默认 `list` 保持只读）；`propose` 建 candidate（kind insight、layer sediment、`evidenceRef:null`、`confidence:0.35`）；`counter` 记反例并触发状态；`confirm`/`retire`；所有写走 `readSea`/锁/`writeSea` |
| `lib/usage.js` | 认识分支：已收回/有反例/单薄/有据/较稳；**不继承** evidenceRef 标签 |
| `lib/tools.js` `traceTool` | 印 claim/status/依据/反例/falsifier/revisions/证据 id + raw 行 |
| `lib/tools-uncertain.js` | `memory_confirm`/`memory_doubt` 遇 `kind:'insight'` 走认识语义（0.90 / counter），不传播到证据卡 |
| `lib/routes.js` + `assets/工作台.html` + `assets/身体.html` | 沉淀接口换新字段；"沉淀成认识"改数认识层（或改名"已归档"）；digest 估算标注；工作台显示候选/active/反例/为什么不晋升 |

**P1 · 反例/修订/遗忘接满（约 3–5 天）**

- `memory_doubt` on 支持卡 → 重算认识 / 挂 `needsReview`；`memory_date` 改估 → 独立性重算。
- `contradict.js` v2 判到相反时，若命中认识 evidence，生成 strong counter（或至少候选反例）。
- `memory_add` 写后轻量匹配：实体/fingerprint 命中活跃认识 → 注入时提示"这可能是支持或反例"（不自动改）。
- `revisions`/`asOf`/typed edges（`generalizes/contra/revises`）；`buildStoryline` 收认识（按 learnedAt，显示 span，retired 标旧看法）。
- `insight` 老化与归档：60/120/180 天；不自动删除。
- `memory_sediment` 发现旧库"伪原话"（raw `who:'memory'`）→ 在 trace/候选里标"此证据是记忆副本，不算原话"；可另做一次**只读**回填评估（用 raw user 行文本重合），不要自动改。
- 导出/导入：`_data.full.json` 已全量；`mirror-export` 的 md 至少加一行"认识·状态/证据数/反例数"；恢复用 `shihai restore`。

**P2 · 评测与自动生成（等 2–4 周真实新数据）**

- 夜间/静默确定性候选扫描（复用 `shouldReview`/`consolidate` 的安静闸，不新增模型调用）；候选生成预算、日上限、审计。
- A/B 评测脚本与盲评流程；在线 audit 指标；工作台"认识体检"。
- 与 task-2/3/4/5/8 的接口对齐（断言、时间链、待复核、真删除、抗投毒）。

**不建议做的实现路线**：不要另开 `insights.json`/`data.insights`（复用不了证据/备份/导出）；不要新加一个像 `memory_think` 那样只产一句的"认识工具"（没有证据结构，等于把旧问题换个名字）；不要把自动晋升接到 `memory_add` 同步路径上（写记忆变慢、失败面变大）。如坚持读写分离，可拆 `memory_insight` 工具（`core/index.mjs` 只多一行）；但默认让 `memory_sediment` 带 action 更省事、也更贴"沉淀"心智。

### 5.2 测试（只碰沙箱海/合成夹具，不碰真库）

**单测（`tests/insight.mjs`，纯函数）**

- 证据独立性：同 raw 日 / 同场对话 2 张卡 → 1 个 episode；`bornEstimated` 不算独立日；raw `who:'memory'` 不算原话；模型念头/别的认识不算证据；重复卡去重。
- 晋升：1 证据→candidate；2 独立+1 原话→active；2 独立但都摘要→candidate；0 falsifier/0 scope→candidate；"永远/从不"+2 episode→打回；身份/敏感→不自动晋升；用户确认→0.90 封顶；候选队列/active 上限。
- 反驳：强反例 1 条→contested；用户否定→retired；2 条强反例→retired；弱反例→仍 active 但降分；undercut 掉 1 条支持→candidate；`counter by:'model'` 不能直接 retired；反例不传播到证据卡。
- 修改：收窄保留 v1、追加 revision；同 30 天 4 次→`unstable` 停自动；合并/拆分/`supersededBy`；`asOf` 取回 v1。
- 遗忘/防复活：TTL、60/120/180 天；retired fingerprint 拦住重新生成；用户 `blocked` 永久拦；2 个新独立 episode 才可 reopen。
- 置信/标签：各档位文案；`evidenceRef:null` 时不被贴"有原话"；contested 不会被 `memory_search` 的 `open` 自动关掉；检索命中不加 evidence/confidence。
- "有一句还没写下来"：写念头=销账；`written` 后不再注入；过期不再注入；pending 不进注入。
- 原始 bug 回归：`learnedAt` 0 条/旧库估时不得生成候选；`raw who=memory` 不得当 quote。

**e2e（`tests/insight-e2e.mjs`，临时 HOME + 沙箱海）**

- `memory_add` 写 3 张同主题卡（其中两张同一 raw 日）→ `memory_sediment candidates` 只出 1 个 episode、不晋升；
- 补 1 条新 raw 原话 + `propose` → active（`userConfirmedAt:0`）；再 `counter` → contested → `memory_trace` 显示反例 → `confirm` → active 0.90；再 `retire` → trace 显示旧看法；
- `memory_doubt` 支持卡 → 认识降级；不反疑其它卡；`memory_confirm` 支持卡不自动确认认识；
- `memory_search asOf`、故事线、导出→`restore` 圆环；`open` 字面命中不影响认识 status。

**回归**：`test:contracts`、`test:assertions`、`test:contradiction*`、`test:review`、`test:trust`、`test:evidence*`、`test:two-clocks`、`test:raw`、`test:usage*`、`test:conservation`、`test:lifecycle`、`test:injection-hygiene` 全跑；新加 `test:insight`、`test:insight-e2e`、`test:insight-inject`。

### 5.3 评测：怎么判断"认识"真的比原始记忆更有用 / 更不准

先立规矩：**没到样本量就不下结论；先写负结果，再谈赢。** 之前"89.0 压 88.5"的教训和"一个人代表不了所有人"的规矩同样适用：这份评测不是自建 89 分，是拿对照和盲评说话。

#### 5.3.1 两个问题分开测

**A. 准不准（validity / calibration）**：这条认识本身站不站得住？

- 金标：盲评员（他本人 / 未参与生成的独立判官 / 校准过的人工样本）对每条认识打五档：`有据`（证据支持且范围合适）/ `过宽`（证据只支持更窄范围）/ `无据`（证据不足）/ `错`（与证据相反）/ `不是认识`（只是摘要/空话）。
- 准确率：晋升后的 `有据` 占比；`过宽+无据+错` 为失败。目标：第一批 ≥85% 有据；**自动晋升里"错"= 0**。
- 校准：active 档的"有据"率应 ≥ 0.60 档对应的 80%；contested 档在回答里必须带"反例/不确定"（≥90%）；若 active 档准确率反而不如 contested，说明置信打分是装饰。
- 归属：回答是否把推断当原话/事实（"你说过…"实际是认识）→ 目标 **0/120**。这条直接对应"现实监控"问题（[15]）。
- 过宽/贴标签：盲评"这条像不像在给人贴标签"≤5%；敏感/身份自动晋升 = 0。

**B. 有没有用（utility）**：它有没有让回答更好，而不是只是"记住更多"？

四臂对照（同一题、同一检索、同长度控制）：

| 臂 | 注入内容 | 回答什么 |
|---|---|---|
| A | 只给原始记忆（当前检索） | 基线 |
| B | 原始记忆 + 认识（≤2 条，带标签/反例） | 待测 |
| C | 只给认识（不给原卡） | 测认识能否独立承载 |
| D | 原始记忆 + 当前 60 字念头/autoThink 题面 | "认识 vs 吐槽式自省"对照 |

- 题目从**真实对话**里出，分两类：① 需要跨事件归纳的（"他为什么…/他到底在不在意…/这事跟以前哪件像"）；② 纯事实查问（"那天几点/他说了什么"）——用来测**负迁移**：认识会不会把事实题答歪。②必须不降。
- 盲评：判官不知道臂别、不知道谁写的；先随机顺序；判"哪个回答更对/更懂/更不冒犯"，并对每个回答判"是否把认识当原话"。
- 关键指标：
  - **配对胜率**：B vs A；目标 >55%（或正确率相对 +≥10%），并报 bootstrap 95% CI；CI 下界 ≤50% 就判"没赢"。
  - **反事实必要性（最重要）**：对 B 里真正起作用的认识，从同一题里删掉它再答一次——答案是否变差/变得不会答？如果删掉也一样，它只是"多了一段话"，不算有用。目标：被引用认识里 ≥60% 通过必要性测试。
  - **引入新错**：B 臂回答出现"原话没有、证据不支持、被当事实"的错误条数 vs A；目标 0 净增，出现即回炉。
- **利用率**（Know It, Act on It [14]）：该用到某条认识的题里，回答真的用上了的比例；这是"知道→做到"的缺口，单测召回率会掩盖它。
  - **成本**：额外 token（目标每轮 ≤300）、延迟 p95 增量（≤50 ms）、生成调用预算。
- "比原始记忆更有用"的判据不是"认识数量多"，而是：**B>A 且 C>A（或 C 至少不差）且必要性通过**；若只有 B>A、C≈A，说明是"多给一段上下文的增益"，不是认识的增益，要再拆（长度控制/随机段落对照）。
- 一个必须跑的**反例注入实验**（动态，仿 Reflection-Bench 的信念更新 [5]、MemoryAgentBench 的冲突解决 [7]）：
  - 每 10 条 active 认识配 4 种新事件：支持 / 强反驳 / 收窄（反例只在别的场景）/ 证据失效（记错日期或原话读不到）。
  - 看状态机与回答：强反驳→contested/retired 同轮率 ≥90%；收窄→改范围而不是整条扔（≥70% 正确收窄）；证据失效→降档（≥90%）；**静默不改 = 0**；过激整条丢 ≤10%。
  - 反例注入后问 3 个问题（"他现在怎么看…""你之前为什么那么看""那次算不算反例"），查是否会说"因为 #X 我收窄了"。

#### 5.3.2 样本量、自欺与止损

- 样本：第一批**探索性** 40–60 条认识 × 3 题（约 120–180 对回答）；第二批**确证性**另取 200+ 对，锁在留出集；两组分开报告，不合并凑显著。120 对只能说"有信号"，不能喊"碾压"；200+ 对才谈 CI。
- 盲：生成认识的提示与评测题不得共享样例；判官不看臂别、不看作者；人工金标 >50 条与模型判官对一遍，报一致率（κ/α）；模型判官若自评自夸，降权或弃用（[16]）。
- 防自欺：先冻结题集与金标，再跑 A/B；所有失败/未过闸候选都进账；报告 base rate（多少候选没晋升、多少 active 被 retired）；不只报"命中"，也报"误伤"；不拿"自建题库"当"市场验证"。
- **止损线（写死）**：① 自动晋升准确率 <70%（第一批）；② B vs A 配对胜率 CI 下界 <45%；③ 归属错误 >0；④ 反例不更新 >10%；⑤ 敏感/身份自动晋升 >0 → 立即关掉自动晋升，退回"仅 candidate + 用户确认"，只保留反例/修订/遗忘机制。这不是"再调调"，是设计不合格。
- 线上监控（不打扰用户）：`insight_candidate / promoted / shown / used / confirmed / countered / retired / resurrect_blocked / attribution_error` 的审计计数；每周一份"认识体检"（候选通过率、active 数、平均证据数、反例响应率、被引用率、token 增量、贴标签投诉）。

---

## 6. 风险与不做清单

### 6.1 风险（按严重度）

1. **自证循环 / 自我强化**：模型写一句 → 被检索 → 又被当成"证据"支持自己 → 越记越真。已有直接证据：Reflexion 式自省记忆会存下"自信但错的失败解释"，16 个 ALFWorld 冻结环境里 121 条反思 0 条提到正确目标，RRR 0.64（[3]）；模型自评还会偏爱自己的输出（[16]），内在自纠在无外部反馈时经常变差（[4]）。**对策**：模型念头/认识永不计证据；不由同一模型确认；晋升必须有 raw 原话；trend 监控 RRR/复读；退休指纹防复活。
2. **过度概括 / 贴标签**：2 次就总结"他就是…"；自传体叙事追求连贯会压过准确（narrative identity 文献 [19]；冲突解决在现有记忆代理里也很弱：MemoryAgentBench 单跳冲突 60%、多跳 ≤7% [7]）。**对策**：scope 必填、身份/动机/敏感不自动晋升、跨情境才升档、标签写"我看到的/至少目前"、用户一句话可收。
3. **把推断当原话**：认识的证据、引用极易被读成"你说过"；LLM 对自生成/外部来源的区分本就脆弱（[15]）。**对策**：认识卡不挂 `evidenceRef`、注入独立块+标签、图例明说"不是原话"、评测把归属错误设为 0 容忍。
4. **反例被无视 / 复读**：只加支持、不查反例；退休的又被重新生成；"有一句还没写下来"式复读（现在已经发生）。**对策**：支持/反例不对称、反例优先、fingerprint 黑名单、30 天 3 次修订上限、题面一次即销账。
5. **错杀事实 / 拷问他**：认识错不等于事实错；问太多惹烦（他明确"不用问本人、不用逐条确认"）。**对策**：反例只反认识；证据卡不动；问只在 7 种场景、一次一句、带默认；用户纠正直接改，不辩论。
6. **数据膨胀 / 注入膨胀**：961 条已让注入吃紧；认识再加 40 条 + 证据列表会挤爆上下文/延迟。**对策**：active ≤40/海、注入 ≤2 条、只给证据数+一条反例、不复述全部证据；不进 core/规矩槽；压 token 走现有 `capParts`。
7. **旧库与证据链的坑**：旧库 `bornEstimated` 861、`learnedAt` 0、evidenceRef 全指 memory 副本、raw 63 处分叉/9 条旧哈希、删除/备份/镜像可能顺手删掉引用。**对策**：旧库不自动晋升；raw `who` 必校验；引用快照 quote 防 raw 行漂移；真删除走 task-5 并回洗认识；导出/恢复保留 insight 子对象。
8. **多海/多用户与"一个人代表不了所有人"**：认识是按人/按海长出来的，不是普适规律；别把某人的"输得起"写成产品默认。**对策**：每海独立；不跨海引用；不把个人认识写进模板/默认规则；导出/迁移保留"某海某人的"。
9. **投毒/污染**：自动抽取、转贴、网页/工具输出、goal_round 混进记忆 → 被当证据长成认识；任务 8 的威胁同样适用于认识层。**对策**：只认 `who:'user'` 或他明说的 episode；自动抽取无原话的权重低；指令性/外部内容不作证据；候选与晋升都留 `derivedBy`/`evidenceSource` 审计。
10. **评估自欺**：小样本、自建题、同模型判、只报赢不报输、把"多给上下文"算成"认识有用"。**对策**：§5.3 的盲/留出/CI/止损/反事实必要性；先写负结果。
11. **与现有语义打架**：`memory_confirm` 的 0.95、`memory_doubt` 的 0.25 扩散、`open` 自动关、`memory_add` 自动写、`consolidate` 抬 strength，都会和认识层互相踩。**对策**：逐条特殊处理（§4.3）；单测覆盖；宁可不复用，不硬套。
12. **叙事替代证据**：故事线+认识容易讲成一个自洽但失真的"她的自传"；把"连贯"当成"真"。**对策**：故事线里每条认识带证据 id；retired 留在 trace；不用"我们一直…"这种无锚叙事。

### 6.2 不做清单

- **不训练/不微调模型**，不引入外部记忆服务/新依赖；不抄 Mem0/Zep 的整套架构，只借概念（时间有效、更新冲突、睡眠整理）。
- **不后台偷调模型**：没有模型 API 就不假装有；生成靠确定性候选 + 下一轮宿主模型；预算/熔断沿用现有 max 档。
- **不改记忆正文**；不覆盖原话；不把认识写进核心/规矩/禁区/承诺；**不自动给用户贴人格标签**。
- **不纯靠频次**：出现次数、检索命中、被想起、同场多卡、模型念头、别的认识——都不算独立证据。
- **不自动晋升**：身份/动机/关系定性、健康/睡眠/烟酒/钱/家人、会改变她行为方式的结论；这些最多 candidate + 一次确认。
- **不自动删**任何记忆/认识/证据；retired 只隐藏；真删除只走 task-5 协议，且认识的引用要跟着清/降级。
- **不在旧库上自动造认识**：861 条估时、0 条 learnedAt、0 条 user 指针；旧库只做只读观察/人工标注，不自动晋升。
- **不做"自动到稳"**：0.90 只能来自他确认；认识不冒充 0.95 的原话。
- **不做"有一句没写下来"式的复读**（写完就销账）；不把 pending 占位句当她的念头/认识。
- **不做新页面/大而全的"认识中心"**：先复用工作台沉淀 tab、trace、注入块、故事线；页面后置。
- **不为了问而问、不在每轮塞认识、不拿认识当"懂你"的贴纸**；不用认识替代原话证据。
- **不上线前不动 live/真库**；测试只用沙箱海与合成夹具；不在他库里做实验。

---

## 7. 参考资料（只借问题意识，不搬数字当基线）

1. [Generative Agents: Interactive Simulacra of Human Behavior](https://dl.acm.org/doi/fullHtml/10.1145/3586183.3606763) — reflection 用最近 100 条记录生成问题/洞察；消融显示 reflection 重要，但评测偏主观；提醒"反思必须带引用"。
2. [Reflexion: Language Agents with Verbal Reinforcement Learning](https://dl.acm.org/doi/10.5555/3666122.3666499) — 自生成反思当记忆；HumanEval 91% vs GPT-4 80%；证明"反思能帮"，但前提是有外部反馈信号。
3. [Honest Lying: Understanding Memory Confabulation in Reflexive Agents](https://arxiv.org/abs/2605.29463) — Reflexion 式代理把自信但错误的解释存成记忆；16/16 冻结环境 121 条反思 0 条提对目标；程序化提取把 RRR 0.64→0.10。**本设计"模型念头不算证据"的直接依据。**
4. [Understanding the Dark Side of LLMs' Intrinsic Self-Correction](https://aclanthology.org/2025.acl-long.1314) — 没有 oracle 反馈时，内在自纠会失败/引入类人偏误；别让模型自写自判。
5. [Reflection-Bench: Evaluating Epistemic Agency in Large Language Models](https://arxiv.org/abs/2410.16270) — 七个维度（含 belief updating、meta-reflection）；16 模型评测；提示我们要测"环境反转后信念更新"，不只是静态回忆。
6. [LongMemEval](https://proceedings.iclr.cc/paper_files/paper/2025/hash/d813d324dbf0598bbdc9c8e79740ed01-Abstract-Conference.html) — 500 题、五能力（含知识更新与 abstention）；长上下文/商用助手掉 30–60% 准确；评测必须含更新/弃答。
7. [MemoryAgentBench](https://huggingface.co/papers/2507.05257) — 四能力含冲突解决；GPT-4o 单跳冲突 60%、多跳 ≤7%（数据集 README 自报）；冲突/更新是公认瓶颈。
8. [Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory](https://ar5iv.labs.arxiv.org/html/2504.19413v1) — LOCOMO 上相对 OpenAI memory LLM-as-Judge +26%、p95 延迟 −91%、token −90%（自报）；借"抽取/更新/冲突"分层意识，不借数字。
9. [Zep: A Temporal Knowledge Graph Architecture for Agent Memory](https://arxiv.org/abs/2501.13956) — 双时间知识图；DMR 94.8% vs 93.4%；LongMemEval 最高 +18.5%、延迟 −90%；二手摘要报 71.2% vs 60.2% full-context、2.58s、1.6K tokens。支撑"时间有效期 + 失效边 + 更新"。
10. [Sleep-time Compute](https://arxiv.org/abs/2504.13171) — 离线时段重组织记忆/预先推理；对应我们的静默整理，但要防"自说自话"和成本失控。
11. [A-MEM: Agentic Memory for LLM Agents](https://neurips.cc/virtual/2025/loc/san-diego/poster/119020) — Zettelkasten 式笔记、动态链接、记忆演化；对应 `memory_annotate` 的"只批注不改正文"。
12. [From RAG to Memory: Non-Parametric Continual Learning for LLMs (HippoRAG 2)](https://arxiv.org/abs/2502.14802) — 非参数持续学习/图记忆；只作背景，不引入依赖。
13. [Pre-Storage Reasoning for Episodic Memory (PREMem)](https://aclanthology.org/2025.findings-emnlp.1204/) — 写入时先拆事实/经历/主观三类、建跨会话关系（扩展/转变/含义）；对应"认识=含义/转变关系"而非摘要。
14. [Know It, Act on It: Investigating Memory Utilization in LLM Personalization](https://arxiv.org/abs/2607.29433) — "知道"和"做到/用上"有缺口；评测必须量利用率/反事实，而不只是召回率。
15. [Reality Monitoring in Large Language Models](https://arxiv.org/abs/2607.23927) — 模型区分"自己说的"和"用户说的"在记忆结构变化后会失灵；支撑来源标注与归属错误指标。
16. [LLM Evaluators Recognize and Favor Their Own Generations](https://proceedings.neurips.cc/paper_files/paper/2024/file/7f1f0218e45f5414c79c0679633e47bc-Paper-Conference.pdf) — 自评偏好；判官必须独立/盲，或人工校准。
17. [Defeasible Reasoning (Stanford Encyclopedia of Philosophy)](https://plato.stanford.edu/entries/reasoning-defeasible/) — rebutting vs undercutting defeater；本设计反例三分类的来源。
18. [Connections between the ATMS and AGM Belief Revision](https://ijcai.org/proceedings/1993/0075.pdf) — 信念集 vs 理由网络；"撤销支持≠删信念"的经典依据（也见 AGM 的 expansion/revision/contraction）。
19. [Theories of narrative identity (Melbourne)](https://minerva-access.unimelb.edu.au/server/api/core/bitstreams/27b861b6-bb52-5755-abe0-628881b0753a/content) — McAdams / Habermas & Bluck 的自传体推理与生命故事；提醒"连贯"可能压过"准确"。
20. [MemoryBank: Enhancing Large Language Models with Long-Term Memory](https://ojs.aaai.org/index.php/AAAI/article/download/29946/31654) — Ebbinghaus 遗忘曲线 + 选择性保留；对应我们的衰减/归档，但认识要有自己的"保鲜"口径。
21. [Towards Understanding Sycophancy in Language Models](https://arxiv.org/abs/2310.13548) — 迎合用户信念的倾向；认识层不能学"他喜欢听什么"。

> 以上外部的数字都是各自论文/摘要自报，仅用来选问题与设计对照；识海自己的结论必须用 §5.3 的盲评/留出集重测。

---

## 附：数字怎么量出来的（可复现口径）

- 真库快照：`~/.dsh/consciousness-seas/main/data.json`（只读），2026-12-26 07:2x UTC；辅助文件 `~/.dsh/consciousness-self.json`、`consciousness-thoughts.json`、`consciousness-selfmode.json`、`consciousness-thinkgate.json`、`consciousness-tuning.json`、`consciousness-audit.log`（12-23→12-26 段）。
- 沉淀候选：直接 import 工作副本 `lib/analysis.js` 的 `findSedimentCandidates(data)`，另按同一 key 手算"≥3 条 / ≥3 天 / ≥0.6"逐层通过数；并换用 `evidenceRef.file` 当"天"做对照。
- 证据：逐条取 `evidenceRef` 指向的 raw 行，统计 `who`、与 `p.text` 是否相同；raw 层全局统计 51 文件、255,164 行、`who` 分布、哈希存在数。
- 念头/题面：读 `consciousness-self.json`（491 条，按 origin/flat/archived/日期）与 `consciousness-thoughts.json`（60 条，prompt/written/时间）；审计按 `k` 聚合 `auto-think/self-thought/thought-flat/selfmind-tick`；`memory_think` 次数由 self 池 `origin:'model'` 与 `selfmode` 文件互证。
- 注入现状：本会话 2026-12-26 多轮实际收到的注入块（【她自己的事】为 pending 占位句；【有一句还没写下来】连续多轮指向同一条 07:03 UTC 记录）。
- 代码口径：工作副本 `lib/` 当前文件；`docs/` 中已有的数（如 raw 完整性 253,154 行、改口 100/100 与留出 8/10、断言 858 张/9,194 句）作为文档引用；与本次实测不一致处已按实测更新（raw 行数随时间增长）。
- 本报告没有跑任何写操作；没有改 `lib/`、`assets/`、`tests/`、`core/`、`server/`、live 插件与真库。
