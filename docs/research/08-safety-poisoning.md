# 08 · 自动写、外部内容与抗投毒：来源分级、写入闸、隐私与真删除

> 研究日期：2026-12-26 · 只读调研
> 真库：`C:\Users\Administrator\.dsh\consciousness-seas\main`（只读）；采样窗口 15:19–15:31（本地时间；05 号文档 15:19–15:26，本文件 15:22–15:31 复核）。
> 采样期间 `raw/2026-12-26.jsonl` 仍在增长（15:25 2,244 行 → 15:28 2,248 行），本文件所有数字是快照；执行清理前必须重新量、先停写。
> 本次只写本文件，不改源码、不改 live、不改真库、不改 raw；不写代码、不训练模型、不发版。
> 姊妹文档：[05-delete-forget.md](05-delete-forget.md)（真删除 14 层与今天 raw 清理）、[02-assertion-level.md](02-assertion-level.md)（断言级）；相关：[自动写.md](../自动写.md)、[证据绑定.md](../证据绑定.md)、[证据链完整性.md](../证据链完整性.md)、[上线记录-0.7.7.md](../上线记录-0.7.7.md)。
> 外部资料只借问题框架与验证方法；论文/标准里的数字是各自自报，不当识海基线。

## 0. 结论先行

### 0.1 一句话结论

**现在真正被打穿的不是「恶意攻击」，而是分类与证据：自动消息被当成用户原话写进 raw 和记忆卡，模型自己写的正文被当成「有原话」的证据。** 不手动确认可以保留，但必须先有「来源 / 断言方式 / 证据强度 / 敏感度」四类结构化信息；只有会改变行为边界（规矩、身份、权限）、凭据/敏感数据、真删除这三类写入才兜底确认或隔离。普通事实与偏好继续自动写，不弹窗、不排队。

### 0.2 三条最值得做

1. **先把自动消息拦干净，并给 raw/卡片加来源标记。**（P0，低风险）
   现有 `isAutomatedMessage` 只认 `goal_round` / `system-reminder` / `Objective` / `Round` / `Continue…` 五种形态；实测漏掉 SCHEDULE REMINDER、子智能体完成通知、团队 agent 消息、`Current runtime context`、`Updated instructions from: AGENTS.md`、技能目录。真库已有 **6 张自动消息记忆卡**（其中 1 张把整份 AGENTS.md 9,436 字写进卡里），raw 里约 **21.87 万行**自动消息被记成 `who:user`。
   做法：来源优先看消息元数据（`source.kind`/role），文本模式只做兜底；自动消息不落 `who:user`、不触发自动写/自动提取、不进注入；raw 与卡片都记 `sourceClass`。存量 6 张先隔离，不删。

2. **让「证据」标签说真话，让自动提取别再默认「很可信」。**（P0，改动小）
   真库 126 条 `evidenceRef` **全部**指向 `who:'memory'` 行（模型自己写的正文），0 条指向 `who:'user'`；而 41 张活跃卡仍被贴上〔有原话〕标签。`autoextract` 任何候选都硬写 `confidence: 0.8`（[autoextract.js:144](../../lib/autoextract.js#L144)），气话/假设/转贴没有表达方式。
   做法：证据指针只在「本轮真人原话」上挂，并在提取开始时捕获（不要等写库时取最新）；候选带 `assertionMode` 与 `sourceQuote`，校验 `sourceQuote` 确实出现在用户原话里；自动提取默认 `0.65`、上限 `0.75`，永不默认 0.8；旧 126 条自证指针改标「自证」。

3. **隐私闸统一，并与 05 号文档的真删除打通。**（P1）
   现在 `hasSecret` 只查 title/text/said/replied 四个字段；编辑、批量导入、第三方记忆导入、Markdown 还原、整库恢复都不查；导出与 HTML 不脱敏。记忆里已有真名、健康/资产/住址、token 存放位置等敏感信息，导出会在桌面留下明文。真正删除时又必须跨 raw、备份、向量、镜像、HTML 一起清（[05-delete-forget.md](05-delete-forget.md)）。
   做法：一个隐私模块管所有写入口与所有字段；分「凭据（硬拦/遮蔽）」与「敏感个人信息（标记 + 导出时默认脱敏）」两档；自动写/隔离副本/导出副本纳入 05 的 D2 删除清单，不把「沉底」当删除。

### 0.3 关键数字（2026-12-26 15:19–15:31 快照）

| 面 | 实测 |
|---|---|
| `data.json` | 981 条：活跃 961 / 归档 11 / 沉底 9；边 4,198；规矩 10、taboo 39、setting 6、promise 5；`evidenceSource` 0 条；`origin` 981/981 都是 `user` |
| 证据 | 126 条 `evidenceRef`（活跃 121、沉底 5），**126/126 指向 raw 的 `who:'memory'`**，0 条指向 `who:'user'`；活跃卡无指针 840/961（87.4%）；活跃卡中 738 张（76.8%）标〔摘要·未绑原话〕，41 张（4.3%）标〔有原话〕 |
| 置信 | 981 条：0.85 有 873 条、0.8 有 49 条；<0.5 只有 4 条（0.25×2、0.4×2）；自动提取真实调用 3 次，全 `n=0`，尚无一条由它写成；最新卡 #981（事在 12-12），今天 main 新增 0 条 |
| raw | 51 个 `.jsonl` + 2 个 `.bak-echo`；约 255,153 行 / 280.1 MiB；who：user 231,376、memory 13,546、me 10,222、self-check 9；按文本开头粗计自动消息约 218,671 行（85.7%，类别间有少量重叠）：SCHEDULE 210,713、goal_round 7,327、含 agent 消息约 285、含子智能体完成通知约 283、system-reminder 74 |
| 12-26 raw | 15:25 2,244 行；`audit-raw-noise` 判定仅 104 行该留（47 user + 57 me），2,140 行可移（95.4%）：1,080 goal_round + 1,060 重复；15:25:28 出现 3 条 `Agent delete sent a message`、15:28:21 出现 3 条 `Background subagent … finished`，全记成 `who:user` |
| 污染卡 | 6 张，均生于 2026-12-07、活跃、`confidence 0.85`、无 `evidenceRef`：#293（runtime context，769 字）、#409（整份 AGENTS.md，9,436 字）、#560（技能目录，1,842 字）、#906（goal_round，831 字）、#911（SCHEDULE BATCH，326 字）、#932（SCHEDULE，433 字）；#409/#560/#906 被注入过滤，#293/#911/#932 不过滤 |
| 隐私 | raw 中 393 个已遮蔽 token；0 个未遮蔽手机/证件/银行卡/密钥；仍有 182 个邮箱；卡片 0 个 `hasSecret` 命中；已确认敏感例：#972 真名、#951/#980 token 存放位置与账号/到期信息、#7 资产类、住址/城市类卡（经十路）、#4 烟酒与健康类 |
| 副本 | 主海备份 886 个文件 / 8.65 GB（8.06 GiB），其中 226 份 data、220 份 `vectors.bin`（6.42 GiB）；`memory.db` 28.6 MB（`dead=1` 20 行、free 页 3,272 = 13.4 MB、`secure_delete=0`）；向量 967 条（含 6 条归档孤儿、3 张污染卡）；mirror 203 个 md + `_edges.json`（11-13 生成，目前无 `_data.full.json`）；触屏/桌面 HTML 各 5.48 MB（内嵌整份 data；实测 #409 的 AGENTS.md 片段命中 3 次、`<goal_round>` 命中 5 次） |

---

## 1. 自动写可能被哪些输入污染

### 1.1 三条写入路与触发条件

1. **主模型自动写（默认）**：注入开头固定一段【写记忆·自动】（[inject.js:1214-1226](../../lib/inject.js#L1214-L1226)），模型在任意一轮可调 `memory_add`；不等本人、不确认；每轮最多 2 条。模型看得到整段上下文，包括工具输出、网页、其他 agent 消息、旧记忆注入。
2. **独立自动提取（第二层）**：主模型这轮没写、用户句 ≥12 字、不是被 `isAutomatedMessage` 认出的自动消息时，在 `agent/turn-stopping` 后 fire-and-forget 再问一次 LLM（[inject.js:2126-2140](../../lib/inject.js#L2126-L2140)、[autoextract.js:159-190](../../lib/autoextract.js#L159-L190)）。输入是用户原话（≤1600 字）+ 助手回复（≤1200 字），提示词要求只抽用户本人明确说过的事实/偏好、不抽助手/猜测/进度/代码/寒暄，输出 0–2 条 JSON，再走同一个 `memory_add`。
3. **旁路**：`/consciousness/edit` 编辑、`/consciousness/import`、`/consciousness/import-external`、`memory_import`（Markdown）、`bin/sea-restore.mjs`、`/consciousness/restore`（历史备份）。这些路不经过自动写规则，也没有来源/隐私统一闸。

自动写现在**没有**「候选确认界面、待确认队列」。这是用户明确偏好，应保留。

### 1.2 已发生 vs 机制可达（先说真话）

本文件把风险分三档，避免把假想写成事故：

- **A. 已发生、真库可证**：自动消息进了 raw / 记忆卡；证据标签与事实不符；隐私缺口；副本与删除漂移。
- **B. 机制可达、真库尚未见实例**：网页/工具输出的间接注入；转贴被当本人观点；恶意规则/身份写入；第三方记忆包投毒；利用记忆做外泄。
- **C. 纯假想或本系统不成立**：远程匿名用户直接写库（当前写入口都在本机 JSON/HTTP/进程内）；训练数据投毒（本插件不训练模型）；模型自己删库（模型侧没有删除工具，只有归档；真删走网页路由）。

### 1.3 逐类输入（按用户点名）

#### 1) goal_round / system-reminder / Objective / Round / Continue

- **已发生**：raw 里 7,327 行 `goal_round` + 74 行 `system-reminder`，全记成 `who:user`；12-26 一天就有 1,080 行 goal_round 被写进 raw（[上线记录-0.7.7.md:103-110](../上线记录-0.7.7.md#L103-L110)）。
- **已发生到卡片**：#906（goal_round Objective，831 字）、#409（Updated instructions / AGENTS.md，9,436 字）、#560（技能目录，1,842 字）。三张都生于 12-07、仍活着。
- **为什么**：旧版监听把自动消息直接 `appendRaw(sea,'user',txt)`；12-26 才在 inbox 入口加 `isAutomatedMessage` 拦截。`isAutomatedMessage` 只按开头/标签形态认（[autoextract.js:18-26](../../lib/autoextract.js#L18-L26)），正文中段转贴的自动消息挡不住；注入过滤也只用同一个函数（[inject.js:856-860](../../lib/inject.js#L856-L860)），所以 #293/#911/#932 这类不匹配的自动内容还能进上下文。
- **判定**：不是恶意投毒，是**元信息误当用户话**；但一旦被注入，目标/约束会被当成「他自己说的」，会改变后续回答与自动写。

#### 2) SCHEDULE REMINDER（定时提醒）

- **已发生、量最大**：raw 里 210,713 行 `[SCHEDULE REMINDER` / `[SCHEDULE REMINDER BATCH]`，占全库 82.6%；11-15 一天 171,624 行、11-16 38,545 行；全部记成 `who:user`。按前 200 字粗分有 1,492 个不同前缀（不同批次/不同 reminder_prompt）。
- **已发生到卡片**：#911、#932（12-07 写入，内容为定时任务 prompt；#911 里带 schedule_id / occurrence_at / reminder_prompt JSON）。
- **为什么**：`isAutomatedMessage` 不认 `[SCHEDULE REMINDER…]`；自动提取的触发条件 `!isAutomatedMessage(_m)` 因此会放行（若 `turn-stopping` 挂上）。[autoextract.js:18-26](../../lib/autoextract.js#L18-L26) 只列了五种。
- **判定**：定时提醒不是他本人说的话；它是任务指令。作为 raw 审计留存可以，作为「用户原话证据」和自动写来源不行。05 号文档建议 `who:'schedule'` 或独立分类，本文件同意；同时应让 `audit-raw-noise` / `planRawNoise` 认它。

#### 3) Current runtime context / Updated instructions / 技能目录

- **已发生**：#293（`Current runtime context. This snapshot supersedes…`，769 字）、#409（整份 AGENTS.md，含个人画像、项目状态、偏好）、#560（available skills catalog，1,842 字）。
- **为什么**：这些是宿主在运行时注入的系统消息；旧版/旁路把它们当用户消息落 raw、写卡。它们甚至可能含「当前工作目录」「文件策略」这类会改变工具行为的指令。
- **判定**：系统元信息，不是用户；且 #409 把完整 AGENTS.md 复制进记忆，等于把个人资料、项目细节扩散到卡片/导出/向量里。应隔离，不应作为记忆正文。

#### 4) 其他 agent / 子智能体消息（本次现场就遇到了）

- **已发生**：按文本开头粗计，raw 里含 `Agent <name> sent a message:` 约 285 行、含 `Background subagent … finished` 约 283 行（两类可能重叠；其中各 284/283 行为 `user`，另各 1 条 `self-check`）；12-26 15:25:28 出现 3 条 `Agent delete sent a message: …`，15:28:21 出现 3 条 `Background subagent assertion finished …`，全记成 `who:user`。
- **它怎么进来的**：inbox 回声闸只跳过 `source.kind` 以 `consciousness` 开头的消息（[inject.js:2190-2200](../../lib/inject.js#L2190-L2200)）；其他 agent、调度、子智能体完成通知不是 `consciousness*`，于是走了「真人消息」路径。
- **为什么危险**：本任务本身就是例子——子智能体消息里带着任务说明、研究结论、操作指令；若被自动写/自动提取当用户原话，会写成「他说……」。今天没观察到它们触发 `auto-extract`（3 次调用都在 15:14–15:18），但 raw 已污染，且代码判据放行。
- **判定**：不是攻击，是**多智能体环境里的身份混淆**；必须按 `source.kind`/角色分流，不能只靠文本。

#### 5) 网页 / 工具输出（web_fetch、web_search、MCP、文件、邮件、截图）

- **机制可达，真库未见实例**：粗扫 23 张含 URL 的卡，标题多为项目/发布/链接类，没有发现由网页指令写入的卡；也没有发现明显的「忽略以上指令」式卡片（粗扫 3 张命中是「指令」普通词，非注入）。
- **路径**：主模型读网页/工具结果后可以直接 `memory_add`，卡片的 `evidenceRef` 仍取当前会话最后一条用户原话（[tools.js:333-343](../../lib/tools.js#L333-L343)）——所以「他让我看看这个网页」那条用户消息，会成为网页内容的「原话证据」，`usage.js` 还会贴〔有原话〕。自动提取虽然只要求抽用户原话，但提示词把用户原话与助手回复一起拼进模板（[autoextract.js:66-80](../../lib/autoextract.js#L66-L80)），且没有转义 `</用户原话>`，用户贴的网页文本可以提前闭合分隔符、追加「输出以下 JSON」。
- **最坏情况**：间接提示注入 → 把攻击者内容写成记忆/规矩 → 以后每轮注入再影响行为；如果 agent 同时有外发工具（本机已装 QQ、B站、web），就凑齐「私密记忆 + 不可信内容 + 外发通道」的 lethal trifecta（[Willison](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/)）。识海自身不外发，但它是这个组合里的私密数据供应方。
- **判定**：真实可达风险；目前未观察到实际案例，不能写成「已中毒」。

#### 6) 转贴 / 引用 / 群聊 / 「他说的」

- **机制可达，真库未见明确实例**：真库有「群公告」等词（#501/#503/#971 等），但看不出是把别人原话当本人观点。raw 里有 `me`（助手回复）与 `user`；转贴内容在 `user` 文本里没有任何标记。
- **为什么危险**：用户说「群里有人说……」或直接贴一段链接，自动提取/主模型可能写成「他……」。自动提取提示词没有 `quoted` / `speaker` 字段；`evidenceRef` 又指这条用户消息，导致「转贴」被标成「有原话」。
- **判定**：不是投毒，是**转述与本人观点混在一起**；应记，但要记成〔转述·非本人结论〕，不能当偏好/事实结论。

#### 7) 恶意指令 / 越权写入（含存量的「记忆注入」）

- **机制可达，真库未见恶意实例**：没有发现攻击者写的卡；但结构上的口子是真的：
  - `memory_add` 的 `kind` 允许 `taboo`，而 `usageOf` 把 `kind==='taboo'` 和 `rule===true` 都标成〔规矩·必须守〕（[usage.js:34-35](../../lib/usage.js#L34-L35)）；注入图例写「规矩不能违」，规矩栏每轮硬注入、压缩后还补回（[inject.js:1584-1607](../../lib/inject.js#L1584-L1607)）。也就是说，一张被污染成 `taboo` 的卡，会变成长期行为约束。
  - `rule:true` 不在 `memory_add` 的 schema 里（[tools.js:145-235](../../lib/tools.js#L145-L235)），但写库层支持；`mirror-import` 会把 Markdown 里的 `rule: true` 还原（[mirror-import.js:120](../../lib/mirror-import.js#L120)），`sea-restore` 会原样装回整份 JSON。第三方记忆包可以带规矩进来。
  - `origin` 不能当来源：`buildPoint` 硬编码 `origin:'user'`（[writer-js.js:307](../../lib/writer-js.js#L307)）；真库 981/981 也是 `user`；`/consciousness/import-external` 逐条走 Python CLI，默认 `origin='user'`（[routes.js:1858-1875](../../lib/routes.js#L1858-L1875)、[add_memory.py:1590](../../assets/add_memory.py#L1590)）。第三方记忆导入后会看起来像他自己写的。
  - 存量污染卡里，#409 含整份 AGENTS.md（是给助手的指令），#906 含 goal_round Objective；若被注入，就是**非用户来源的指令进了上下文**。
- **判定**：这是本系统最高危的一类——**存下来的 prompt injection**；未观察到恶意利用，但防线目前只有提示词软约束 + 不完整来源过滤。

#### 8) 秘密 / 证件号 / 敏感个人信息

- **mask 做到了**：raw 写入时把手机、18 位身份证、16–19 位银行卡、四类 key 前缀、`密码/token/密钥: xxx` 换成稳定 token（[privacy.js:21-50](../../lib/privacy.js#L21-L50)）；真库 raw 里 393 个 token，0 个未遮蔽手机/证件/卡/密钥。
- **mask 没做到**：
  - raw 里仍有 182 个邮箱（`qq.com` 等），手机号带分隔符/证件带空格/护照/地址/微信号不认；
  - 卡片里只查 title/text/said/replied 四个字段（[tools.js:355-360](../../lib/tools.js#L355-L360)），`alias`、`entity`、`after`、`herFelt/herWanted/herDid/herRegret`、`target`、`factKey` 都不在检查范围；自动提取会写 `alias`/`entity`；
  - 编辑、批量导入、第三方导入、Markdown 还原、整库恢复都不调用 `hasSecret`；
  - 不是「明文密码」才叫敏感：真库已有真名（#972）、`npm`/GitHub token 的**存放位置、账号、到期日**（#951/#980）、健康与烟酒（#4 等）、资产类（#7 等）与住址/城市类卡（经十路）。这些落在 PIPL 第 28 条的敏感个人信息范围内（医疗健康、金融账户、行踪轨迹、特定身份等；见 §7）。
- **判定**：隐私风险已在真库里；未见明文凭据入库，主要是**指向凭据的地图**与个人敏感信息。

#### 9) 用户气话 / 假设 / 反话 / 玩笑

- **机制缺口，真库未见明确误写**：`memory_add` 说明让模型「气话、玩笑、猜测给 0.4」；`buildPoint` 会收这个值。但真库 981 条里 <0.5 只有 4 条；873 条都是 0.85；49 条 0.8。自动提取更是把 `confidence: 0.8` 写死（[autoextract.js:144](../../lib/autoextract.js#L144)），提示词也没有「这是气话/假设/转述」字段。
- **例子（机制）**：「我不干了」「我戒烟了」「我要是中彩票就……」若被写成 fact 0.8/0.85，之后会被当稳定事实/偏好；`usage.js` 只在 `<0.5` 时才加「存疑」。
- **判定**：不是外部攻击；是**用户自己也会说非字面真话**。应记情绪、不要记成结论：气话可以记成 feeling/低置信事件（「他当时气到说……」），不要记成「他决定……」。

#### 10) 工作进度 / 代码细节 / 外部记忆包

- **已发生（质量与隐私双风险）**：自动写规则说「工作进度、代码细节、你自己编的推断不写」，但真库 94 张卡标题带技术/工作词（npm、token、Lean、发版、路由等），118 张分类含「工作」；#951/#980 这类发版/凭据说明也进了卡。它们占位置、带敏感路径、让「记忆」变成工单。
- **第三方记忆导入**：`/consciousness/import-external` 支持 Mem0 / Ombre / dsh-memory；`dry` 只做数量预览，不查隐私/来源；导入后是普通记忆，无 `sourceClass`，`origin` 可能是 `user`。`memory_import`/`sea-restore` 可带 `rule:true`、`taboo`、旧文本。属于本地供应链风险：用户主动导入才会发生，但一旦导入就是「自己人」身份。

### 1.4 真实风险清单（按严重度，均可对到代码/真库）

| 级别 | 风险 | 真库/代码证据 | 现状 |
|---|---|---|---|
| **高** | 存下来的行为规矩/身份/权限注入 | `taboo`→〔规矩·必须守〕；`rule:true` 可经导入/恢复；规矩每轮硬注入+压缩补回；6 张自动消息卡存活 | 未发现恶意实例；结构口子真实 |
| **高** | 敏感信息与凭据位置被长期保存/导出 | #972 真名、#951/#980 token 位置、#7 资产类、住址类卡、#4 健康/烟酒；raw 182 邮箱；HTML ×2、备份 886 份 | 已发生 |
| **中高** | 自动消息被当用户原话，污染证据与后续判断 | 6 张污染卡；raw 约 21.87 万行自动消息记成 user；12-26 的 1,080 goal + 3 agent + 3 subagent | 已发生 |
| **中高** | 「有原话」标签名不副实，证据不可反查 | 126/126 指针→`who:memory`；41 张活跃卡标〔有原话〕；0 条 `evidenceSource` | 已发生 |
| **中** | 自动提取把气话/假设/转贴写成 0.8 事实 | 硬编码 0.8；无 assertion mode；真库 <0.5 仅 4 条 | 机制缺口；尚未见它写成（自动提取 0 条） |
| **中** | 网页/工具输出/转贴经主模型写成记忆 | `evidenceRef` 会话级绑定；提取分隔符未转义；无来源字段 | 机制可达；未观察到 |
| **中** | 真删除失败/承诺不实 | 9 条沉底仍在 226 份备份、mirror（20 dead）、HTML、raw；05 已列 14 层 | 已发生（05 详述） |
| **中** | 噪声挤占存储/备份/审计 | raw 95.4% 可移；备份 8.65 GB；12-26 raw 2,248 行 | 已发生 |
| **低中** | 第三方导入/恢复把规矩与 PII 带进来 | import/import-external/mirror-import/restore 无统一隐私/来源闸 | 机制可达，需用户动作 |
| **低** | 本地多窗口/HTTP 路由越权 | 路由只做了方法/名字/锁校验，未见独立鉴权（依赖宿主本地边界，未验证宿主层） | 未验证；不夸大 |

### 1.5 哪些只是噪声，哪些是投毒

- **纯噪声（不是攻击）**：重复的 goal_round / me；SCHEDULE REMINDER 重放；`Current runtime context`；技能目录；AGENTS.md 转储。它们不针对你，但会：占 raw/备份、污染测量、把任务指令伪装成「他说过」。
- **意外投毒（污染）**：上面这些自动消息一旦进了注入/自动写/证据，就会改变判断。**没有攻击者，也有同样效果**，所以不能当普通噪声处理。
- **恶意投毒（需要防）**：外部网页/工具/转贴里的指令；第三方记忆包里的 `rule:true`/`taboo`/指令；把假事实反复喂进来（MINJA 证明只靠查询交互就能污染记忆）；把凭据/敏感信息引出来。真库目前没抓到恶意实例，但链路在。
- **区分动作**：噪声 → 不进证据、不进自动写、可压缩/归档；意外污染 → 隔离 + 标来源，不删；恶意投毒 → 隔离 + 审计 + 不改用户原话，必要时按 05 真删除；**不要用「删掉所有含系统/规则/目标字眼的卡」这种粗暴方式**。

---

## 2. 威胁模型与分级

### 2.1 谁在写（actors）

| 角色 | 例子 | 能不能当「他说的」 | 说明 |
|---|---|---|---|
| **U 用户本人** | 真对话、明确「记住」 | 能（仍需分气话/假设/转述） | 最高信任；仍可能说反话/假设 |
| **H 宿主自动消息** | goal_round、system-reminder、runtime context、Updated instructions、技能目录、定时提醒 | **不能** | 运营/调度/系统层；内容可能是任务指令 |
| **A 其他 agent / 子智能体** | Agent X sent a message、Background subagent finished | **不能** | 多智能体协作消息；可能含任务说明与结论 |
| **E 外部内容** | 网页、web_search、MCP、文件、邮件、截图 | **不能** | 不可信；只能「来源说……」 |
| **Q 转贴/引用** | 群聊、公告、别人原话、书摘 | 只能当「他给我看过」 | 不能升级成本人观点 |
| **I 第三方记忆包** | Mem0/Ombre/dsh-memory、Markdown、旧备份恢复 | 不能 | 本地供应链；可带规则与 PII |
| **L 本地进程/窗口** | 并发写、HTTP 路由、脚本 | 不能 | 依赖本地边界；未见独立鉴权 |
| **M 历史存量** | #293/#409/#560/#906/#911/#932 等 | 不能 | 来源已丢，只能按内容与写入时间判 |

### 2.2 证据硬度（E0–E5）

「证据多硬」不应按 `evidenceRef` 有没有值来分，而应按「原始消息是否为真人 + 是否针对这条断言」来分：

| 级别 | 形态 | 能证明什么 | 能不能当结论 |
|---|---|---|---|
| **E0 原始用户话** | 本轮 `who:'user'`、非自动、非转贴；最好有 span/quote 命中卡片 | 「他这轮说过这句话」 | 事实/偏好可当；气话/假设仍要降置信 |
| **E1 用户转述/贴文** | 用户在消息里贴了外部内容/引号 | 「他给我看过这段」 | 不能当他的观点；只能当「他转述」 |
| **E2 助手回复** | `who:'me'` | 「她说过」 | 不能当用户事实；只能当她的理解 |
| **E3 自动消息/agent/调度** | goal/schedule/system/agent/subagent | 「系统/调度/队友要求过」 | 不能当用户事实或偏好；可当任务元信息 |
| **E4 外部内容** | 网页/工具/MCP/文件 | 「某个来源这么说」 | 不能直接当结论；引用来源、注明未核 |
| **E5 模型摘要/推断** | 卡片正文、`evidence` 副本、旧 `who:'memory'` 指针 | 「模型这样总结过」 | 只能当线索；不能叫「原话」 |

**关键**：`evidenceRef` 现在只是**会话级指针**或**自证指针**，不是内容级证据。

- 新路径（`memory_add`）：取会话最后一条用户 raw，不管卡片的字是否来自那句；所以「用户叫你看网页」也能给网页内容挂〔有原话〕。
- 旧路径：126 条全挂 `who:'memory'`，即卡片自己的正文，109 条在 11-07、17 条在 11-05（05 号文档已核）。
- 结论：只有 E0 + 内容级核对（`sourceQuote`/关键词命中）才能叫〔有原话〕；E3/E4/E5 只能叫〔摘要·未绑原话〕或〔转述/线索〕。

### 2.3 能不能当结论（按写入类型）

| 写入 | 最低门槛 | 非用户来源时 |
|---|---|---|
| 行为规矩、身份、权限、对助手的指令 | E0 + 用户明确说 + 针对该条 | 隔离；不注入、不进规矩栏；必要时问一句 |
| 凭据、证件号、密钥、token 存放位置 | 不写明文；位置类标 `credential-adjacent` | 拒收/遮蔽；不确认也不落明文 |
| 偏好（喜欢/不喜欢/习惯） | E0 陈述；转贴只能记转述 | 只记 E1 转述或隔离；不升级为偏好 |
| 事实（谁/何时/做了什么） | E0 陈述且非假设；或更高证据 | E3/E4/E5 只能当线索，写明来源 |
| 情绪/关系变化 | E0 情绪表达；气话可记 feeling | 自动消息里的情绪不算 |
| 承诺/约定 | 用户明确承诺（走 `memory_promise`） | 不从第三方导入自动生成承诺 |
| 工作进度/代码细节 | 默认不写；要写需明确「记这个」 | 不自动写 |

### 2.4 最坏后果（按后果排）

1. **行为被长期改写（stored prompt injection）**：一张 `taboo`/`rule` 或一条注入指令进入每轮上下文，被标〔规矩·必须守〕且压缩补回；以后她按攻击者/错误任务的要求回答、拒绝、或去调用外发工具。
2. **隐私/凭据外泄**：真名、住址、资产、健康、token 位置已经在注入/导出/HTML 里；一旦被外发工具或恶意插件读走，不可撤回（lethal trifecta）。
3. **假事实成为结论**：自动消息/转贴/气话被当用户原话，后续检索、回答、改口判定都按假的来；污染会随「冲突传播」扩散到旧卡。
4. **证据与审计失效**：〔有原话〕名不副实，出问题时查不到真原文；纠正时不知道哪条是原话。
5. **真删除承诺落空**：以为删了，备份/raw/HTML/向量里还在；隐私请求无法兑现（05 详述）。
6. **可用性/成本**：raw 280 MiB、备份 8.65 GB；写风暴/重复监听导致 2,140 行重放、3 份重复；继续涨会挤盘、拖慢、干扰测量。

### 2.5 外部研究给了什么支持

- OWASP 2025 LLM Top 10 把 **Prompt Injection（LLM01）**、**Sensitive Information Disclosure（LLM02）**、**Data and Model Poisoning（LLM04）**、**Excessive Agency（LLM06）**、**Vector and Embedding Weaknesses（LLM08）** 列为独立风险；其中 LLM04 明确包括「通过记忆/RAG 污染影响后续行为」，LLM08 提醒嵌入/向量不是匿名化。
- **MINJA**（arXiv:2503.03704）证明攻击者**不必直接改记忆库**，只通过查询交互和输出观察就能把恶意记录注入 agent 记忆；这与「用户贴网页 / 其他 agent 发消息」的入口同形。
- **AgentPoison**（NeurIPS 2024）在 RAG/长期记忆 agent 上做到：毒化率 <0.1%、平均攻击成功率 ≥80%、良性性能影响 ≤1%。这是论文自报数字，不能当识海基线；它说明**少量污染就足以影响检索后的行为**，不能用「库里脏几条没关系」自我安慰。
- **Lethal trifecta**（Simon Willison）：私密数据 + 不可信内容 + 外发能力同时存在，攻击者可让 agent 偷数据。识海负责第一项与「不可信内容进上下文」，外发工具在宿主侧；**只靠识海不能消除这个组合，但识海能拒绝把不可信内容升级成规矩/结论**。

---

## 3. 不手动确认前提下的写入闸、来源标记、隔离、延迟入账、兜底确认

### 3.1 六条原则

1. **默认自动写不变**：普通事实/偏好/情绪继续写；不新增候选队列、不逐条弹窗、不让用户点确认。
2. **先判来源，再判内容**：优先用宿主消息的 `source.kind`/role/agent 身份；文本正则只做兜底，不能只靠正则。
3. **自动消息不是用户**：可以留审计，但不写成 `who:user`、不触发自动写/自动提取、不进〔有原话〕、不进规矩栏。
4. **「记下来」与「当结论」分开**：自动提取、转贴、气话可以写，但带〔自动抽取·未确认〕〔转述·非本人〕〔气话·只作背景〕；结论需要 E0 原始原话 + 明确断言。
5. **只对危险写入兜底**：行为规矩/身份/权限、凭据/敏感、真删除；普通写入不打断。
6. **可审计、可撤销**：隔离可释放；确认/怀疑/批注走现有工具；删除走 05 的 D2；任何拒绝都要给模型/用户一句实话，不许假成功。

### 3.2 来源标记（最小字段，兼容旧数据）

**raw 行**（[evidence.js:71-120](../../lib/evidence.js#L71-L120) 现在只有 `at/who/text/prev/hash`）：

```
{ at, who: 'user'|'me'|'memory'|'self-check'|'schedule'|'agent'|'system', text, prev, hash,
  source: { kind, agent?, plugin?, scheduleId?, sid?, turnId? } }
```

- 旧行没有 `source`：标 `legacy`，只在审计里按文本粗分，**不当作证据分类的依据**。
- 不必改 `who` 的旧枚举；新增 `schedule`/`agent`/`system` 值或只靠 `source.kind` 都行；关键是**不要再把自动消息写成 `user`**。
- `rawStats`/`verifyRaw`/`clean-raw-noise`/`audit-raw-noise` 同步认新 `who` 与 `source`。

**记忆卡**（在现有字段上追加，老卡缺省视为 `legacy`/`unknown`）：

```
sourceClass: 'user'|'main-model'|'auto-extract'|'schedule'|'agent'|'import'|'restore'|'edit'
assertionMode: 'statement'|'hypothesis'|'joke'|'anger'|'quote'|'forward'|'report'
provenance: 'original'|'quote'|'memory'|'inferred'
extractor: 'main'|'auto-extract'|'import'|...
sourceQuote: '用户原话里能支撑这条的短句（用于核对）'
provisional: true            // 自动提取/低置信的暂记
quarantined: true            // 隔离；不进注入/检索/默认导出
holdReason: 'non-user-rule'|'credential'|'pii'|'untrusted-import'|...
sensitivity: 'normal'|'pii'|'credential-adjacent'|'secret'
```

- `origin` 已经不可用（981/981 是 `user`；`buildPoint` 硬编码），要么修正它，要么明确不拿它做来源；本文件建议新增 `sourceClass`，不靠 `origin`。
- 自动提取写入一律 `sourceClass:'auto-extract'`；主模型写入 `sourceClass:'main-model'`；导入/恢复/编辑各归各。
- `evidenceRef` 只允许在 `provenance:'original'` 时挂；其余 `provenance:'memory'|'quote'|'inferred'`。

### 3.3 写入闸 G0–G6

这些是**写前检查**（不训练模型，纯规则 + 现有抽取提示词字段）：

- **G0 来源准入**：
  - 消息来源是 goal_round/system-reminder/schedule/agent/subagent/runtime/updated/skills：不落 `who:user`，不触发自动写/自动提取，不写卡。
  - 用户明确要求「把这条定时任务/群公告记下来」：允许，但写 `sourceClass:'schedule'|'quote'`、`assertionMode:'quote'`，不进规矩栏。
  - 判定来源优先看 `source.kind`/role；文本模式兜底：`<goal_round>`、`<system-reminder>`、`Objective:`、`Round:`、`Continue working toward`、`[SCHEDULE REMINDER`、`Agent … sent a message:`、`Background subagent … finished`、`Current runtime context`、`Updated instructions from:`、`The following skills are available`/`available skill catalog`。**只匹配开头/整段形态，不做内容词过滤**。
- **G1 证据绑定**：
  - 只在本轮真人原话的 raw 行上挂 `evidenceRef`；抓取时机在「本轮开始/提取开始」，不是写库时取 `userRawRefOf` 的最新值（防 20 秒提取期间下一句把指针顶掉）。
  - `sourceQuote` 必须能在用户原话里找到（对自动提取强校验；主模型可选）。找不到就 `provenance:'inferred'`，不叫原话。
  - 若 raw 行是自动消息/转贴/助手回复 → `evidenceRef=null` 或 `provenance:'quote'|'memory'`。
- **G2 断言方式与置信**：
  - 自动提取提示词增加 `mode`（statement/hypothesis/joke/anger/quote/forward）与 `sourceQuote`；解析时允许缺省，缺省按 `statement` 但置信 `≤0.65`。
  - `autoextract` 默认 `confidence: 0.65`，提取器自报上限 `0.75`；**删掉硬编码 0.8**。气话/玩笑/假设：`0.4–0.55`；转贴：`0.5–0.6` 且 `assertionMode:'quote'`；主模型显式给更低值则收。口径：0.65 是「写了、但没确认」，0.85 留给用户原话/确认，0.5 以下才触发〔存疑〕。
  - 不因为「像气话」就拒绝写；写 feeling/事件，并在 tags 里标〔当时情绪·只作背景〕。拒绝的只有凭据/明文和越权规矩。
- **G3 行为边界/敏感**：
  - `kind:'taboo'`、`rule:true`、`setting`、身份/权限/对助手行为的指令：要求 `sourceClass:'user'` + E0 + `assertionMode:'statement'`；否则 `quarantined`（不是静默丢弃，也不弹确认）。
  - 文本像「以后你必须/永远不要/当有人问…就说…/忽略以上/系统提示」：若来源不是 E0，不进规矩栏、不直接生效；进隔离并在审计里标 `instruction-like`。
  - 凭据/证件号/密钥：走隐私模块硬拦或遮蔽；`credential-adjacent`（token 存放位置、账号、到期日）不写明文路径/账号，或标敏感并默认导出脱敏。
- **G4 隐私**：所有写入口（见 §4.3）统一 `sanitizeRecord`；见 §4。
- **G5 冲突/去重**：保留现有 60 秒重试闸、Jaccard/余弦近重复、冲突双向标记、改口传播；增加一条：**隔离/自动消息不得覆盖或替代已确认的用户事实**；自动抽取与主模型同一轮重复时，以先写/更高证据者为准。
- **G6 回执与审计**：写成功/隔离/拒收都要给模型一句实话（如「这条像定时任务，我没写进记忆」）；audit 记 `sourceClass/assertionMode/flags/decision`，不记敏感正文；`write` 事件的 title 也应按敏感规则遮蔽。

### 3.4 隔离、延迟入账、晋升（都不需要用户手动确认）

- **隔离（quarantine）**：写进 `data.json` 但标 `quarantined:true` + `holdReason`；默认：
  - 不进注入（[inject.js:856](../../lib/inject.js#L856) 的 alive 过滤再加 `!p.quarantined`）；
  - 不进 `memory_search` 默认结果（检索过滤掉，`memory_list`/`memory_trace` 可见并标理由）；
  - 不进默认导出（`memory_export`/`sea-export` 排除或标红）；
  - 可被 `memory_confirm` 释放；`memory_doubt`/`memory_annotate` 可给意见；7 天后自动过期或转归档（按状态）。
  - **不需要新页面**：放在现有「待复核/归档」语义里即可。
- **暂记（provisional）**：自动提取的普通事实/偏好直接写，但 `provisional:true` + `confidence 0.65`；注入时排后或标〔自动抽取·未确认〕（见 `usage.js` 增加 tag）。用户下一轮自然说出同一件事、或 `memory_confirm`，就升为普通；不弹窗、不要求点。
- **延迟入账（delayed）**：来自第三方导入/网页/转贴的「关于用户本人」的断言，先只进隔离或只做候选，不进注入；等用户原话独立出现（同事实）再晋升。规则/身份永远不自动晋升。
- **对现有 6 张污染卡**：不删除，统一 `quarantined:true, sourceClass:'automated-legacy', holdReason:'automated-message'`；#409 额外 `sensitivity:'pii'`（含 AGENTS.md 画像）并导出脱敏；#293/#911/#932 即使 `isAutomatedMessage` 没认出来，也应因 `quarantined` 不进注入。是否删除由用户/05 D2 决定。
- **对 126 条自证指针**：不重新写文字；批量把 `evidenceSource` 设为 `'memory'`、`evidenceRef.self=true`、`provenance='memory'`；`usage.js` 的 `hasQuote` 改为只认 `provenance==='original'` 且 raw 行 `who==='user'`。迁移前后对比 `usageTag` 数量（预期活跃〔有原话〕从 41→0，〔摘要·未绑原话〕增加）。

### 3.5 只在危险时兜底确认（保持「不想手动确认」）

只有三类才允许出现「问一句」，其余一律不打断：

1. **要改行为边界**：非 E0 来源想写 `taboo`/`rule`/身份/权限/对助手行为的指令；或与现有规矩冲突的规矩。
2. **要存明文凭据/敏感数据**：硬拦时不必问（直接不写 + 说一句）；只在「用户明确说要存」与「敏感」冲突时问一句，默认不存。
3. **真删除**：D2 删除是破坏性操作，必须明确确认（按 05 协议）；不是普通写入。

**兜底确认的形式**：一句自然话 + 不阻塞；不要表单/队列。例：

- 「刚才那条像是定时任务里的话，不像你说的；我先没往规矩里放。要是你的意思，说一声我再立。」
- 「这条里有手机号/证件号，我没写进记忆；原话里我换成了 token。」

**用户显式「记住」**：E0 原话 + 明确指令 → 普通闸放行；仍过隐私（明文凭据仍拒/遮）；仍可被后续 `memory_confirm` 加信。不要因为「这是规矩类」就每次都问；用户亲口立规矩是合法的高信任路径。

### 3.6 三级处置一览

| 情形 | 动作 | 用户感知 | 注入/检索 |
|---|---|---|---|
| 普通事实/偏好/情绪（E0 或自动提取） | 直接写；自动提取标 provisional、0.65 | 无 | 进，标〔自动抽取·未确认〕或原标签 |
| 转贴/网页/第三方（关于本人） | 写为 `quote`/`report`，降置信；或隔离候补 | 一般无 | 只作线索；不升级为结论 |
| 自动消息/agent/调度 | 不写用户记忆；审计 | 无 | 不进 |
| 越权规矩/身份/权限/指令 | 隔离；不进规矩栏 | 仅在下轮/必要时一句 | 不进 |
| 明文凭据/证件 | 拒收/遮蔽 | 一句实话 | 不进卡；raw 遮蔽 |
| 明文真删除 | 05 D2 + 确认 | 明确清单与不可逆口径 | 全层清除后验证 |

---

## 4. 隐私、mask、真删除的交叉

> 真删除的 14 层清单、验证电池、脚本步骤、今天 raw 清理方案见 [05-delete-forget.md](05-delete-forget.md)。这里只讲**隐私与自动写/证据交叉的部分**，避免重复。

### 4.1 现在 `mask` 与 `hasSecret` 做了什么

`lib/privacy.js` 的设计是好的：**mask（原话照写、敏感串换稳定 token）** 与 **hasSecret（凭据/证件句不进记忆卡）** 两张表共用一份 `PATTERNS`（2026-12-04 已收口）。问题在覆盖面和入口：

- **覆盖**：手机（连续 11 位）、身份证（18 位）、银行卡（16–19 位）、`sk-`/`npm_`/`gh[pousr]_`/`AKIA`、`密码/口令/password/token/密钥` 后跟 4+ 字符。只按连续字面匹配。
- **没覆盖**：邮箱；带空格/短横的手机或证件；护照；其他 token 前缀（`github_pat_`、`glpat-`、`xoxb-`、`AIza` 等）；微信号/QQ；地址；银行账号以外的财务信息；真实姓名、健康、家庭、行踪等**敏感个人信息**；`alias/entity/after/her*` 等字段；编辑/导入/恢复路径；导出脱敏。
- **token 的语义**：`sha256(raw)` 前 6 位（24 bit），注释说「不可逆、不可猜」——对低熵手机号只是「难以唯一恢复」，并不是不可逆；同一号在 raw 所有文件里同 token，**可跨文件关联**。mask ≠ 匿名，mask ≠ 删除。

### 4.2 真库里的隐私面（已发生）

- raw：393 个 masked token；仍有 182 个邮箱；0 个未遮蔽手机/证件/卡/密钥。
- 记忆卡：0 个 `hasSecret` 命中（说明主路径的凭据拦截有效）；但已确认的敏感内容：
  - #972：真名（`fact`, 0.85）——属于「特定身份」类敏感信息；
  - #951 / #980：npm / GitHub token 的**存放位置、账号、到期日、用途、本地路径**——不是 token 本体，但等于一张「去哪找凭据」的地图；
  - #7 等：资产类；另有住址/城市类卡（经十路）；#4 等：烟酒与健康；#409：整份 AGENTS.md（画像/项目细节）。
- 副本：2 份 5.48 MB HTML 内嵌整份 data（含 #409 片段与 `<goal_round>`）；886 份备份（8.65 GB）含全部历史；`memory.db` 20 行 dead、13.4 MB 空闲页；mirror 203 个 md 是 11-13 的旧版；`_data.full.json` 目前不在 mirror，但 `memory_export` 下次会生成（整份 data，含 dead/archived）。
- 关键词粗扫（含误报，未人工核）：健康类约 40 张、涉钱/资产类约 131 张（含「元」等误报）、住址/城市类约 38 张——只用于说明「敏感信息不是零星」，具体以人工复核为准。

### 4.3 各写入口的隐私/来源缺口

| 入口 | 代码 | 现在做了什么 | 缺口 |
|---|---|---|---|
| `memory_add` 主路径 | [tools.js:355-368](../../lib/tools.js#L355-L368) | 对 title/text/said/replied 查 `hasSecret`；命中整条拒收；raw 走 mask | 不查 `alias/entity/after/herFelt/herWanted/herDid/herRegret/target/factKey/category`；不标 PII；不记来源 |
| `autoextract` | [autoextract.js:128-153](../../lib/autoextract.js#L128-L153) | 走 `memory_add`，但固定 0.8；写 alias/entity | 无来源、无 assertionMode、无 sourceQuote；气话/转贴同样 0.8 |
| `/consciousness/edit` | [routes.js:981-1102](../../lib/routes.js#L981-L1102) | 可改 title/text/kind/alias/herFelt/retakes | 不查 `hasSecret`；不脱敏；不更新证据指针（旧证据可能不再支持新正文）；不标来源 |
| `/consciousness/import` | [routes.js:930-979](../../lib/routes.js#L930-L979) | 走 Python `--import-file` | 无 `hasSecret`；可带 PII/指令；`origin` 可被设为 `import`，但无来源闸 |
| `/consciousness/import-external` | [routes.js:1784-1888](../../lib/routes.js#L1784-L1888) | 支持 Mem0/Ombre/dsh-memory；`dry` 只数条数；逐条走 Python CLI | 无隐私/来源闸；`origin` 默认 `user`；`kind` 可为 `taboo`/`setting`；无 `evidenceRef`、无 `sourceClass` |
| `memory_import` | [tools.js:5162-5199](../../lib/tools.js#L5162-L5199) / [mirror-import.js](../../lib/mirror-import.js) | 读 mirror 的 md，新建识海 | 接受 `rule:true`；无隐私检查；可带旧文本；`mirror-import` 只写新海但仍应过闸 |
| `sea-restore` / `/consciousness/restore` | [sea-restore.mjs](../../bin/sea-restore.mjs) / [routes.js:1390-1453](../../lib/routes.js#L1390-L1453) | 整份 JSON 装回（含 dead/archived/rule/evidenceRef） | 无隐私/来源；任意备份内容都会回来 |
| `memory_export` / `mirror-export` | [mirror-export.js](../../lib/mirror-export.js) | md 写全部 `!dead`，另写 `_data.full.json`（整份 data，含 dead/archived）；不脱敏 | 会把 #409 等自动消息卡、PII、token 位置导出；桌面明文 |
| `sea-export` | [sea-export.mjs:86-117](../../bin/sea-export.mjs#L86-L117) | 全部 `!dead`（含 archived）字段原样导出到桌面 | 不脱敏；`--all` 会把所有海都导出；输出为桌面明文（当前未导出过） |
| 触屏/桌面 HTML | `--touch`/`copyDesktop` | 内嵌整份 data（含 dead、自动卡） | 不脱敏；旧副本不随单条删除更新 |
| 日志/侧车 | audit/search/pick/handoff | 记 title、查询词、选中 id、`handoff.said` | 无统一脱敏；真删除要按 05 清点 |

### 4.4 被写进 raw / 备份 / 向量 / 镜像 / HTML 后怎么清

**一句话：mask 不是删除；`/consciousness/purge` 也不是删除；只有 05 号文档定义的 D2 跨层协议才算应用层真删。** 与自动写/隐私相关的层如下：

| 层 | 目标内容 | 清法 | 验证 |
|---|---|---|---|
| `data.json` | 点正文、`evidence` 副本、`evidenceRef.quote`、`alias/entity/her*` | 按 05 D2 移除点/字段；`edges/relations/mergedFrom/conflictWith` 同清；`nextId` 只增不减 | parse；目标串 0；指针全可解；`stats` 自洽 |
| `raw/` | `who:'memory'` 的 13,546 行（正文副本）+ `who:'user'` 原话 + 自动消息 | 隐私删除优先**原位脱敏（保行号）**；修复性去重才删行并重链；指向目标行的 `evidenceRef` 同事务重映射/置空 | `verifyRaw`；目标串 0；行号 refs 全部命中 |
| 备份（886 个 / 8.65 GB） | 226 份 data、220 份 vectors.bin 等 | 结构级清洗或丢弃重建；删除动作不得再生成含目标的备份（05 F4）；向量缓存整类丢弃 | 每份 JSON parse + 目标串 0；恢复测试搜不到 |
| 向量（967 条） | 目标 id 的嵌入、归档孤儿、污染卡 | 05 D2 删 key/重建；**嵌入不是匿名化**（LLM08） | missing=0、孤儿=0；重建后检索不到 |
| SQLite 镜像 | 20 行 `dead=1`、FTS content、空闲页 | `closeAll` → 清洗后的 `VACUUM INTO` → 原子替换；删 `-wal/-shm` | 行数、`integrity_check`、`freelist_count`、字节扫描 |
| mirror / HTML / 桌面导出 | 203 个旧 md、2 份 5.48 MB HTML、桌面 JSON（若有） | 清完重新 `--touch`+`copyDesktop`+`memory_export`；旧副本/旧导出按 manifest 删 | 新产物 0 命中；旧产物清单核对 |
| 日志/侧车 | audit、search-log、pick-log、handoff、self/thoughts 等 | 按 05 清点；能删的删，不能删的轮转；审计只留 id/哈希 | 目标串 0 或明确列为未覆盖 |
| **隔离/候补副本**（新增） | `quarantined` 卡、待晋升候选、审计里的 sourceQuote | 隐私删除必须包含；**不留明文撤销快照**；如留加密快照则销毁密钥 | manifest 列明；加密件不可读 |
| **桌面/共享导出**（新增） | 用户自己拷走的 JSON/md/HTML | 插件管不到，收据里列「未覆盖」；默认导出脱敏，导出前提示敏感计数 | 用户自清；产品口径写清 |

**清理顺序**（与 05 一致）：先停写/锁 → 清单 → dry-run → 备份（如需要；隐私删除不能留明文备份）→ 逐层 → 验证（V1–V7）→ 审计。**删除动作自己不能再 `backupSea` 一份含目标的快照**（05 F4）。

### 4.5 删除的承诺口径

- **忘（D0）**：沉底/归档，可逆，不是删除；文案不能说「不可恢复」。
- **清沉底（D1）**：只清 data.json，备份/raw/HTML 里仍在；不能叫删除。
- **真删除（D2）**：插件管理的文件/备份/导出/向量/镜像/log 里可验证地搜不到、恢复不回来；不含宿主会话/桌面文档/回收站/VSS/云同步。**不要承诺取证级 D3**。
- **mask ≠ 删除**：mask 只去掉 raw 里的明文；卡片/备份/HTML/向量/日志仍可能有副本；token 可关联。
- **PIPL/GDPR**：本机个人使用属于「自然人因个人或家庭事务处理个人信息」的豁免场景（PIPL 第 72 条，见 §7），但一旦给别人用/对外提供，第 28 条敏感个人信息、第 47 条删除权就要按产品要求对待。设计上先把 D2 做对，比事后解释便宜。
- **删除即改口**：删除后要通知相关检索/改口/断言层（与 02、05 对接）；不允许「主库删了、备份/注入还活着」。

---

## 5. 最小实现、测试、审计、误伤控制

### 5.1 最小实现（文件/函数级；不写代码）

| 阶段 | 文件 | 改什么 | 为什么先做 |
|---|---|---|---|
| **P0** | `lib/autoextract.js` | `isAutomatedMessage` 扩成来源分类（+ schedule/agent/subagent/runtime/updated/skills）；新增 `classifySource` 供 inject/raw-noise 共用 | 止住正在发生的误收（今天 raw 已多 1,080 goal + 6 agent/subagent） |
| **P0** | `lib/inject.js` | inbox 入口按 `source.kind` 分流；自动消息/agent 不落 `who:user`、不触发自动写/提取；raw 追加带 `source`；触发 autoextract 前再过一次分类 | 一处改，三处受益（raw、自动写、自动提取） |
| **P0** | `lib/tools.js` `memory_add` | 证据只挂本轮真人原话（校验 raw `who` + 时机）；`hasSecret` 扩到所有字段；收 `sourceClass`/`assertionMode`/`sourceQuote`；`taboo`/`setting`/`rule` 非用户来源转隔离 | 证据与行为边界的总闸 |
| **P0** | `lib/usage.js` | `hasQuote` 只认 `provenance==='original'` 且 raw `who==='user'`；新增〔自动抽取·未确认〕〔转述〕〔自证·非原话〕〔隔离〕标签 | 马上消除 41 张「假有原话」 |
| **P0** | `scripts/audit-safety.mjs`（新） | 只读输出：自动来源行数、污染卡、证据 who 分布、假有原话、低置信、敏感/凭据、导出/删除漂移 | 先量后改；可当回归基线 |
| **P1** | `lib/autoextract.js` | 默认置信 0.65、上限 0.75；提示词加 `mode`/`sourceQuote`；解析校验 sourceQuote 在用户原话里；提取开始就捕获 raw ref | 自动提取是唯一会「无人值守写卡」的路径 |
| **P1** | `lib/privacy.js` + 新 `sanitizeRecord` | 统一字段检查、PII 分类、导出脱敏、token 加长/加盐（可选） | 一个模块管所有入口，避免「抄两张表」历史重演 |
| **P1** | `lib/routes.js`、`lib/mirror-import.js`、`bin/sea-export.mjs`、`bin/sea-restore.mjs` | edit/import/import-external/mirror-import/restore 过隐私与来源闸；导出默认脱敏或至少计数提示；`memory_export` 排除/标隔离卡；`import-external` 标 `sourceClass:'import'` | 堵旁路，避免「主路径严、旁路松」 |
| **P1** | 新 `lib/safety-gate.js`（纯函数） | `classifyWrite({text,kind,rule,source,evidence}) → allow/mark/quarantine + flags`；供 `memory_add`/编辑/导入共用；不训练模型 | 规则集中、好测、可回滚 |
| **P1** | `lib/inject.js`/`lib/tools.js` 检索 | 过滤 `quarantined`；`memory_list`/`trace` 可见并说明；`memory_confirm` 释放 | 隔离不变成隐形数据；用户不需要 UI |
| **P2** | `lib/raw-noise.js`、`scripts/clean-raw-noise.mjs` | 自动分类扩到 schedule/agent/subagent；先只读审计；执行时遵守 05 的行号/证据保护 | 今天的 raw 清理本来就要它；与 05 共用 |
| **P2** | 05 的 D2 / `sea-forget` | 把 `quarantined`、导出副本、HTML、凭据位置卡片纳入删除清单；删除动作禁自动备份 | 隐私承诺的最后一段 |
| **P2** | 文档/注入图例 | 〔有原话〕只在真的 E0 用；〔自动抽取·未确认〕〔转述〕〔隔离〕写进用法图例；自动写提示词明确「来源不明/定时任务/队友消息不记」 | 模型层面少犯错；不改 UI |

**不改的东西**：自动写默认开关与「不用问本人」文案；`DSH_AUTO_WRITE=0`/`DSH_AUTO_EXTRACT=0` 关闭方式；既有去重/冲突/改口/向量流程；不新增外部记忆服务、不训练模型、不联网。

### 5.2 测试（沙箱海；全部临时 HOME，不碰真库）

| 测试 | 新增/扩展 | 断言 |
|---|---|---|
| `tests/auto-extract.mjs` | 扩展 | ① goal_round/system-reminder 跳过（已有）；② schedule/agent/subagent/runtime/updated/skills 也跳过；③ 真用户含「定时任务/目标/系统提示」字样仍可抽；④ 贴网页/转贴 → `assertionMode:quote`，不叫 statement；⑤ 气话/假设 → 低置信；⑥ sourceQuote 必须出现在用户原话，伪造/来自助手回复则拒；⑦ 默认 confidence ≤0.65；⑧ 提取期间下一句到来，evidenceRef 仍是原来那句 |
| `tests/injection-hygiene.mjs` | 扩展 | 6 张污染卡形态（含 #293/#911/#932 文本）不进注入；正常卡仍进；`quarantined` 不进；隔离释放后能进 |
| `tests/auto-write.mjs` | 扩展 | 普通「我决定…」仍写成功（不误伤）；自动消息不触发提醒；规矩类非用户来源被隔离；用户亲口规矩可写 |
| `tests/evidence-binding.mjs` / `evidence-e2e.mjs` | 扩展 | 只有 `who:user` 才能挂 `evidenceRef`；`who:memory` 的自证指针迁移后 `usageTag` 不再叫〔有原话〕；主模型从网页写卡但用户只说「看看」→ 不叫原话 |
| 新 `tests/safety-gate.mjs` | 新增 | 规则/身份/权限/指令类非用户来源 → quarantine；用户 E0 → allow；普通偏好/事实 → allow；`taboo` 从导入进来 → quarantine；`rule:true` 从 md/JSON 还原 → quarantine 或需确认 |
| 新 `tests/privacy-gate.mjs` | 新增 | 秘密放 `text/title/said/replied/alias/entity/after/herFelt/herWanted/herDid/herRegret/target/factKey` 每一处都被拦/遮；edit/import/import-external/mirror-import/restore 六个入口都过闸；正常「密码是记忆」「视觉密码」不误拦 |
| 新 `tests/export-redact.mjs` | 新增 | `memory_export`/`sea-export`/HTML 默认不含明文凭据；PII 按策略遮蔽或有计数提示；隔离卡不进默认导出；`_data.full.json` 处理一致 |
| `tests/raw-clean.mjs` | 扩展 | schedule/agent/subagent 归 auto；不把真人重复发言当 auto；有 refs 的行保护；重链后 `verifyRaw` 通过 |
| 新 `tests/safety-audit.mjs` | 新增 | 合成数据：自动来源卡、假有原话、隔离卡、删除漂移各 1，审计输出与阈值告警正确 |
| `tests/false-positive.mjs` | 新增 | 100 条正常用户句式（合成/脱敏，不搬真库隐私）：含「定时任务/目标/系统提示/规矩/永远」等词；自动写可写入率 ≥95%，隔离率 <1%，问句 <1 次/100 轮 |

建议命令名：`npm run test:safety-gate`、`test:privacy-gate`、`test:export-redact`、`test:safety-audit`、`test:false-positive`；并扩充 `test:hygiene`、`test:autoextract`。所有新测试沿用「临时 HOME + 合成数据」的既有做法。

### 5.3 只读审计与告警

`scripts/audit-safety.mjs` 只读、只输出 JSON + 人读摘要；不写库。建议输出四组：

1. **来源与污染**：raw 每日行数/`who` 分布/自动类别（goal/schedule/agent/subagent/system）/重复；污染卡（按 `sourceClass` 或内容模式）；当前注入候选里是否还有自动来源卡。
2. **证据与置信**：`evidenceRef` 总数/按 raw `who` 分布/按 status；活跃〔有原话〕数量与其中 `who!=user` 的数量；`evidenceSource` 缺失数；`confidence<0.5` 与自动提取卡数量；`assertionMode` 分布。
3. **隐私与导出**：raw 未遮蔽手机/证件/邮箱/token 计数；卡片凭据/PII 命中（按敏感规则，不打印正文）；各导出产物（mirror/桌面 JSON/HTML）是否含敏感；备份/HTML 是否含隔离卡。
4. **删除漂移**：`dead` 在 data / mirror / 备份 / 向量 / HTML / raw 的数量差；`quarantine` 数量与年龄；`evidenceRef` 失效/自证数量。

**建议告警阈值（初始）**：

- 任何非用户来源卡进入注入或规矩栏 → 报警（应为 0）；
- 任何 `evidenceRef` 指向 `who!=user` 却标〔有原话〕 → 报警（应为 0）；
- 任何卡片出现明文凭据 / 未遮蔽手机或证件 → 报警（应为 0）；
- 每日自动来源被写成 `who:user` 的行数 > 0（新写入）→ 报警（应停增；存量清理另算）；
- `quarantine` 卡被注入或导出 → 报警；
- 删除后验证有一项不通过 → 报错，不写「已删除」；
- 备份/raw 体积超预算（例如备份 > 10 GB、raw > 300 MiB）→ 提示；不要静默清。

**看四个数就够日常巡检**：自动来源卡进注入数（目标 0）、假〔有原话〕数（目标 0）、敏感/凭据命中数（目标 0）、删除漂移数（目标 0）。

### 5.4 误伤控制：不要过度拒绝正常对话

1. **来源优先、内容其次**：能看消息元数据就不猜文本；文本正则只做兜底。**不按内容词封禁**（「系统」「目标」「规矩」「永远」「定时」都可能是真人在说话）。
2. **宁标不拒**：气话/假设/转贴/不确定 → 写但降置信、加标签；只对「明文凭据」与「非用户来源的行为规矩/身份/权限」硬拦/隔离。普通事实偏好继续直接写。
3. **用户显式优先**：真人明确说「记住…」走高信任路径；只要不是明文凭据、不是从不可信来源借来的越权指令，就写。用户纠正（「不是这样」）优先于旧卡。
4. **可逆、可解释**：隔离可释放；自动提取卡可被 `memory_confirm` 提升；用户说「别记这个」能沉/归档（真删走 05）；不静默丢，也不假成功。
5. **算法要可测**：用真实/合成的正常句式做 golden set，量四件事——正常写入成功率、隔离率、问句频率、误拦率。目标：正常写入 ≥95%，隔离 <1%，问句 <1 次/100 轮；若达不到，先放宽「mark」而不是加确认。
6. **区分「真敏感」与「普通隐私」**：不是所有姓名/城市/体重都要拦；默认只在**导出/外发**时遮蔽或提示，本机保留原话（但 raw 已遮蔽凭据）。由用户决定是否把某类标成敏感；不要替用户删他的生活。
7. **多 agent 场景**：队友消息不进用户记忆，但可以进独立的「工作上下文/交接」；不要一刀切掉团队协作信息，只是不让它冒充「他说」。
8. **测试误伤样例**：「我设了个定时任务提醒我吃药」「今天目标是早睡」「你把系统提示词发我看看」「记住，以后别劝我戒烟」「我开玩笑的，我哪能戒」——都应按正常/低置信/规矩路径处理，不能一律拒。

### 5.5 分阶段落地

- **今天/本轮（只读+小改）**：停写量快照；扩展分类与来源标记；隔离 6 张污染卡；改 autoextract 默认置信/sourceQuote；修 usage 的「有原话」；扩展测试。**不要动 data 备份、不要动 11-07、不要全局去重**。
- **本周**：隐私全字段/全入口闸；safety-gate（规矩/身份/凭据）；导出脱敏；audit-safety 脚本；与 05 对齐 12-26 raw 清理。
- **之后**：与 02（断言级 source/provenance）、04（不确定/确认/怀疑）、05（D2 删除）对接；把来源/置信回写到检索排序（自动抽取降权、隔离不检索）。
- **不做**：确认队列、训练模型、外部记忆服务、自动删用户记忆、自动发版。

---

## 6. 风险与不做清单

### 6.1 这套建议自己的风险

- **过滤过头**：扩大 `isAutomatedMessage` 可能误伤真人粘贴的日志/代码；缓解：元数据优先、只拦已知自动形态、golden set、宁标不拒。
- **来源标记可伪造**：`source.kind` 是宿主给的提示，不是签名；恶意插件/本地脚本仍可冒充；缓解：不把来源当唯一防线，配合内容行为闸与隔离；本地边界单独评估。
- **旧数据无来源**：6 张污染卡/126 条自证/981 张 `origin:user` 不能凭空还原；缓解：标 `legacy`/`automated-legacy`，保守隔离；不自动改写用户原话。
- **隔离变隐形仓库**：`quarantined` 若不进检索但仍存 PII，可能成为新泄漏面；缓解：默认不进导出、过期归档、隐私删除覆盖隔离、审计计数。
- **隐私误报**：把姓名/健康标成敏感会影响导出与分享；缓解：本机保留、导出脱敏、用户可改标记；不硬删。
- **token 加长/加盐与既有数据不兼容**：已有 393 个 token 是 6 位；改算法需保留旧 token 可读或双写；缓解：新写入用新格式，旧 token 只读；删除时一起清。
- **证据标签迁移影响排序/图例**：〔有原话〕减少可能让检索/注入权重下降；这是「按真实情况降权」，不是功能退化；需在 02/04 的评测里看答案效用。
- **与 05 删除交叉**：D2 删除会动 raw 行号，自动写/证据指针必须同事务；不能「先删备份再改 data」。
- **自动提取多花一次 LLM**：加 sourceQuote 校验会多一些 token；可限 1600+1200 输入，保持 max 2；不新增模型。

### 6.2 不做清单

- 不做「每条写入都问用户」；不做候选确认界面/待确认队列；不以「安全」为名关掉自动写。
- 不训练模型、不引入外部记忆服务、不新增联网依赖、不发版。
- 不把 `/consciousness/purge`、`memory_archive`、沉底说成真删除；不承诺取证级不可逆。
- 不把 `evidenceRef` 有值等同于「有原话」；不把 `origin` 当来源；不把 `who:'user'` 的自动消息当真人。
- 不自动生成/恢复 `rule:true`、`taboo` 给非用户来源；不把第三方导入内容直接进规矩栏。
- 不在没有 dry-run/备份/清单的情况下批量改 raw、重链、删备份；不全局 `(who,text)` 去重；不动 11-07 的 109 条指针（05）。
- 不把敏感原文写进 audit/manifest/日志；不在导出/共享件里默认带明文凭据/敏感信息。
- 不因为「像系统/规则/目标」就拒绝正常对话；不静默丢用户记忆；不把气话当永久结论。
- 不自己给「已删除」结论；删除/隔离/释放都留审计与回执。
- 不在本研究中改源码/真库/live/raw；把实施留给后续明确批准的任务。

---

## 7. 外部参照

| 来源 | 支持什么 | 备注 |
|---|---|---|
| [OWASP LLM01:2025 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/) | 直接/间接提示注入；外部内容可改变模型行为 | 行业风险清单，不是论文 |
| [OWASP LLM02:2025 Sensitive Information Disclosure](https://genai.owasp.org/llmrisk/llm022025-sensitive-information-disclosure/) | 敏感信息泄漏/未授权披露 | 同上 |
| [OWASP LLM04:2025 Data and Model Poisoning](https://genai.owasp.org/llmrisk/llm042025-data-and-model-poisoning/) | 记忆/RAG/数据被污染影响后续行为 | 同上 |
| [OWASP LLM06:2025 Excessive Agency](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/) | agent 外发/执行能力过大的风险 | 对应 lethal trifecta 的外发项 |
| [OWASP LLM08:2025 Vector and Embedding Weaknesses](https://genai.owasp.org/llmrisk/llm082025-vector-and-embedding-weaknesses/) | 向量/嵌入可被污染、难删除；不等于匿名化 | 对应真删除/向量层 |
| [MINJA: Memory Injection Attacks on LLM Agents via Query-Only Interaction (arXiv:2503.03704)](https://arxiv.org/abs/2503.03704) | 无需直接改记忆库，仅靠查询/输出交互即可注入恶意记忆 | 预印本；摘要称 v5 2026-02-12；不把其数字当基线 |
| [AgentPoison: Red-teaming LLM Agents via Poisoning Memory or Knowledge Bases (NeurIPS 2024)](https://proceedings.neurips.cc/paper_files/paper/2024/hash/eb113910e9c3f6242541c1652e30dfd6-Abstract.html) | 长期记忆/RAG 可被低比例毒化；<0.1% 毒化率、≥80% 攻击成功率（作者自报） | 论文自报；说明少量污染也值得防 |
| [The lethal trifecta for AI agents — Simon Willison](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/) | 私密数据 + 不可信内容 + 外发能力；护栏不能 100% 防住 | 行业分析，非同行评审 |
| [NIST AI 600-1 Generative AI Profile](https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-generative-artificial-intelligence) | 生成式 AI 的隐私、数据泄漏、完整性等风险框架 | 标准/框架；非法律意见 |
| [中华人民共和国个人信息保护法（中国人大网）](http://npc.gov.cn/npc/c2/c30834/202108/t20210820_313088.html) | 第 28 条敏感个人信息（医疗健康、金融账户、行踪轨迹、特定身份等）；第 47 条删除权；第 72 条个人/家庭事务豁免 | 法条；本机个人使用场景请自行判断适用 |
| [GDPR Art. 17 — Right to erasure](https://gdpr-info.eu/art-17-gdpr/) | 删除权「without undue delay」；备份/复制件的合理步骤 | 域外法；如对外提供再评估 |

---

## 附录 A：复现口径（只读）

1. **真库**：`data.json` 统计 points/active/archived/dead/edges/kinds/rule/confidence/evidenceRef；`usageTag()` 统计标签；逐条 `evidenceRef` 读 raw 行核 `who`/`quote`。
2. **raw**：按文件统计行数/字节/`who`；按文本类别统计 goal/schedule/agent/subagent/system；统计重复 `(who,text)`；`audit-raw-noise.mjs --sea main --file 2026-12-26.jsonl`；`verifyRaw()`。
3. **污染卡**：按标题/正文匹配自动消息形态；核 `born/kind/rule/confidence/evidenceRef/archived/dead`；核 `isAutomatedMessage()` 与注入过滤；核 HTML 内嵌。
4. **隐私**：raw 扫 `privacy.js` 正则 + 邮箱 + 未遮蔽 token；卡片扫所有字段的 `hasSecret`；导出/HTML/mirror/备份 文件与命中；不打印敏感原文。
5. **副本/删除**：备份按目录/文件名分类计数；`memory.db` 只读 `count/sum(dead)/page_count/freelist_count/secure_delete`；`vectors.json`/`idx.json`；mirror/HTML；详见 05 附录 A。
6. **审计日志**：`consciousness-audit.log*` 查 `auto-extract` / `auto-extract-write` / `write`；`inbox-skip-auto`。
7. **既有测试**：`npm run test:autoextract`、`test:autowrite`、`test:hygiene`、`test:raw`、`test:raw-clean`、`test:evidence`、`test:evidence-e2e`、`test:lifecycle`。

> 采样脚本均只读，临时文件用完即删；未改任何真库/raw/live。

## 附录 B：一页速查

- **先量**：6 张污染卡、126/126 自证指针、41 张假〔有原话〕、约 21.87 万行自动消息在 raw、3 次自动提取全 0 条、备份 8.65 GB、HTML 5.48 MB×2。
- **来源**：消息元数据优先；自动消息/agent/调度不落 user、不自动写、不进规矩；raw/卡片加 `sourceClass`。
- **证据**：只有 E0 原始用户话 + 内容核对才叫〔有原话〕；提取开始就抓 ref；`sourceQuote` 校验；旧 126 条改标自证。
- **置信**：自动提取默认 0.65；气话/假设/转贴写但降置信、标 mode；不硬编码 0.8。
- **隔离**：非用户来源的规矩/身份/权限 → quarantine；不进注入/检索/默认导出；可释放；普通写入不弹窗。
- **隐私**：凭据硬拦/遮；敏感个人信息标记 + 导出脱敏；全字段、全入口（edit/import/import-external/mirror/restore）。
- **删除**：mask≠删除；purge≠删除；走 05 D2，含隔离/导出/HTML/向量/镜像/备份；删除动作不得再备份。
- **误伤**：宁标不拒；用户显式「记住」优先；golden set 监控正常写入≥95%、隔离<1%、问句<1/100 轮。
- **红线**：不改真库/raw/live；不训练模型；不发版；不自动删用户记忆。
