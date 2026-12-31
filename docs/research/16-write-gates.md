# 16 · 自动写归属 / 敏感 / 事件闸：谁说的、能不能写、写到哪一档

> task-19 · 2026-12-26 · 只读深研；**不改代码、不改真库/raw/live、不发版**
> 真库只读：`C:\Users\Administrator\.dsh\consciousness-seas\main`；工作副本：`C:\Users\Administrator\Desktop\dsh-consciousness2-work`。
> 快照：2026-12-26 16:17–16:22（本地）。`raw/2026-12-26.jsonl` 16:22 为 137 行且仍在长；12-14～12-26 共 1,516 行；`data.json` 为 16:10:19 快照。**行号是快照，落地时用 `day:line` + 文本/hash 双证**；raw 清理过后行号会漂（05 已证）。
> 写范围：只写本文件。方法：只读 raw/代码 + 纯规则原型在 12-14～12-26 的 **825 条 `who=user` 行（含 464 条真人、359 条现行自动消息、2 条漏网宿主警告）** 上回放；原型脚本在临时目录，不落仓库、不写真库、不调模型。
> 与既有研究的关系：[08-safety-poisoning.md](08-safety-poisoning.md) 管全局威胁模型、E0–E5、隔离、隐私与删除；[13-auto-write-gap.md](13-auto-write-gap.md) 管 13 天漏写与 20 条验收集；[10-belief-revision.md](10-belief-revision.md) 管证据本体与断言级。本稿只解决四件事：**谁说的 → 能不能写 → 写到哪一档 → 证据挂哪**，并把 08 的 G0–G6 拆成可单测的轻量规则。

---

## 0. 结论先行

### 0.1 一句话

**现在最该补的不是再认几种自动消息，而是把「谁发的消息」和「这话是谁说的」拆开。** 12-14～12-26 的 464 条真人消息里，有 **18 条**不是他的原话（4 条转贴/邀约、2 条别的 AI、2 条申报材料、1 条循环输出、1 条账号密码、2 条附件、1 条助手原话、1 条细则摘录、1 条 runtime 粘贴、2 条宿主警告），另有 1 条是他的决定但夹带签名链接，共 **19 条特殊行**；这些行在 raw 里全是 `who:'user'`，`autoextract` 没有归属/敏感字段，`memory_add` 默认给 `evidenceSource:'user'`，`usage.js` 只要指针指向 `who:'user'` 就打〔有原话〕。**不先分清归属，证据和规矩都会被「他说的」三个字带偏。**

### 0.2 最该先加的三条闸

| 顺序 | 闸 | 做什么 | 证据/为什么先做 |
|---|---|---|---|
| **①** | **归属闸（R0/R1/R2/R5/R7）** | 给每个 user 行算 `attribution`：`self / relay / other-ai / material / file / external-event / assistant / automated`；自动消息/宿主上下文/附件/转贴/别的 AI/材料/助手原话/循环输出都不进 autoextract；只有 `self` 且内容匹配才能当 E0 | 19 条特殊行；宿主警告 `12-16:203/284` 当前 `isAutomatedMessage=false` 且 `shouldAutoExtractText=true`；`12-26:38/47` 只发 `@…\ds全破.md` 也会触发提取；`12-26:77` 4008 字与近 2h 助手原话的 5-gram 覆盖 0.91 |
| **②** | **凭证/敏感闸（R4/R8/R9）** | 硬拦明文凭据；签名 URL 剥参后保留决定；邮箱/QQ/本地路径/出生日期等 PII 不进卡；家庭/资产/收入/健康只标记 `sensitive-personal` 并最小化，不硬拦 | 现行 `hasSecret` 对 `12-18:9`（账号+邮箱+口令）、`12-14:330`（带 `Expires/AccessKeyId/Signature` 的链接）、两份申报材料**全为 false**；`12-18:9` 在 raw 里仍是明文；材料里电话已 token 化，但邮箱/出生日期/城市/推荐人仍是明文 |
| **③** | **写入处置 + 证据接口（R3/R6/R10 + E0–E5）** | 转贴/外部事件只写 `event` 卡（source=组织方/测试者，E1，`evidenceSource:'relay'`）；别的 AI 只写「外部建议」（E4，0.55–0.6）；材料/file/助手正文不进 autoextract；规矩/身份/权限只认 `self + 显式+`；`evidenceRef` 只在 E0 挂 | `12-24:44` 路演邀约该成事件卡（V07），不是「他的事实」；`12-24:68` 的「已满18、完全独立签字、按流程办休学」是别的 AI 的建议，不能写成他的事实；`12-26:77` 只能留「定目标」这个动作，正文是助手的 |

### 0.3 关键数字（16:22 快照）

| 面 | 实测 |
|---|---|
| raw 12-14～12-26 | 1,516 行；`who=user` 825、`who=me` 692；其中**真人 464**（不含 2 条宿主警告）、**现行自动消息 359**、**宿主警告漏网 2**（12-16:203、12-16:284） |
| 13 号口径差异 | 13 号的 464 含 2 条宿主警告、不含 12-26 后到的 2 条（12-26:134/136）；当前 12-16 真人 83→81、12-26 51→53，**总数碰巧同为 464，不能逐日对号** |
| 特殊行 | 13 号的 14 条 + 本次补 5 条（2 附件、1 助手原话、1 签名链接、1 路演细则摘录）= **19 条**；另 10 条敏感个人、1 条 opt-out、1 条 self-pii、6 条 self-rule-candidate |
| 现行自动闸 | 工作副本 16:18 已补 `<goal_complete>/<goal_blocked>`，6/6 命中；仍漏 **2 条宿主警告** + `goal_paused/failed` + **12-14:67 runtime 粘贴**（前缀「是这个吗」让它躲过开头锚点）；`12-26:38/47` 是 41 字 `@path`，`shouldAutoExtractText=true` |
| 现行隐私闸 | `hasSecret`：`12-18:9`=false、`12-14:330`=false、两份材料=false；`mask` 对三者零变化；材料 raw 里电话 token×2、邮箱×1、出生日期明文，无 18 位证件号；`12-14:67` 因正文碰巧含 `token` 被 `shouldAutoExtractText` 跳过（**不是识别了 runtime context**） |
| 引号/宽词 | ≥8 字引号的行 9 条，其中只有 2 条是外部粘贴（12-24:68/72）；≥80 字引号只命中 3 条且漏掉 12-24:72；宽词「别的ai/豆包/通义」7 命中 2 真；宽词「路演/材料/评审」11 命中 2 材料 + 1 邀约；宽词「子智能体/智能体团队/后台任务」至少 7 条真人（12-14:104/108/164、12-26:101/102/106/134，另有 12-26:136 含「研究深层问题、并行」） |
| 卡片快照（data.json 16:10） | 981 点；活跃 955；`quarantined` 6（即 6 张自动消息卡，`sourceClass:'automated-legacy'`）；`evidenceSource` 126（全 `memory`）；`attribution` 0；`assertionMode` 0；`provenance` 126；`sensitivity` 1；`rule` 10、`taboo` 39 |
| 原型分类（825 条 user） | `self` 429、`auto-cur` 359、`sensitive-personal` 10、`self-rule-candidate` 6、`qq-forward` 4、`credential` 2、`auto-missing` 2、`material` 2、`other-ai` 2、`attachment-only` 2、`host-context` 1、`self-pii` 1、`model-loop` 1、`self-optout` 1、`event-detail` 1、`event-invite` 1、`assistant-paste` 1 |

### 0.4 不做、不手点

- **不弹窗、不排队、不加候选确认页**。普通事实/偏好/情绪/决定照写；被闸挡下的静默跳过 + audit，只有 4 类高危才兜底说一句（§4.5）。
- **不按内容词封杀**：「系统/目标/规矩/永远/家里/钱/路演/别的AI」都可能是真人在说话；来源优先看元数据，文本只做窄锚点。
- **不训练模型、不联网找外部记忆服务、不发版**；本稿所有建议都是纯规则 + 字段扩展（不加模型/服务），**不改代码**。

---

## 1. 现场：464 条真人里混了什么

### 1.1 口径与快照

- 全量 12-14～12-26 的 `who=user` 行 825 条：现行 `isAutomatedMessage` 判自动 359 条（含 6 条 `<goal_complete>/<goal_blocked>`），剩 466 条；再剔除 2 条宿主警告（`12-16:203`、`12-16:284`）得 **464 条真人**。这 464 条里还有附件、转贴、材料，**「真人发的」不等于「他说的」**。
- 12-26 的 raw 在 15:53 前后清过一轮；当前快照里仍有 12-26:38/47、77、101/106、120/122、134/136；16:11 之后又新到 2 条真人（12-26:134/136）。**数字会随 raw 增长变；本稿所有结论都可由当前 raw 重算。**
- 现行工作副本的 `autoextract.js`/`inject.js` 在 16:18 更新过（自动消息锚点、置信 0.65、`evidenceRef` 在提取开始抓、空输出重试）；`privacy.js` 仍是 12-14 版；`tools.js` 仍只查 4 个字段的 `hasSecret`。**以下「现行」指 16:22 的工作副本；live 未验证、未触碰。**

### 1.2 19 条特殊行（13 号的 14 条 + 本次补 5 条）

| # | 类别 | 行（快照） | 长度/形态 | 为什么不能当「他说的」 |
|---:|---|---|---|---|
| 1–2 | 宿主警告 | `12-16:203`、`12-16:284` | 各 236 字；`You are repeating the exact same tool call with identical arguments…` | 宿主在拦重复工具调用；现行 `isAutomatedMessage=false`、`shouldAutoExtractText=true`，会落 raw 并触发 autoextract |
| 3 | runtime 上下文粘贴 | `12-14:67` | 4,856 字；开头「是这个吗」+ `Current working directory / Current DSH file policy / sandbox:policy…` | 他问「是这个吗」；正文是宿主运行时上下文，不是他的陈述。现行因「token」误中 `hasSecret` 才跳过提取 |
| 4–7 | QQ 转贴 | `12-16:355/356/409/424` | 154–335 字；`夜雨北归客(北夜归客): 12-16 15:05:06 …`、`苏苏侠: 12-16 …` | 转贴的聊天记录，含对方与他自己在 QQ 里的话；`12-16:356` 还带 `Tencent Files\<QQ>\…mp4` 路径（含 QQ 号） |
| 8–9 | 别的 AI | `12-24:68`（1,871 字）、`12-24:72`（945 字） | 句首「别的ai说…」；含「已满18、完全独立签字、按流程办休学/灵活安排、全职约 800 小时」等建议措辞、Q&A 修改、IP/开源/商用话术 | 是别的 AI 给他改演讲稿的文字，不是他的事实；写进卡会把「建议」当「已确认」 |
| 10–11 | 申报材料 | `12-16:363`（11,864 字/289 行）、`12-24:5`（11,574 字/291 行） | 表单字段：项目名称/领域/阶段/办公城市/一句话概括/联系电话/微信号/出生日期/邮箱/最高学历/推荐人/团队；电话已 token 化 2 处；未见 18 位证件号 | 材料里的项目事实很多「好吃」，但含 PII 和「本人未核对」的措辞；材料不是他的原话，更不该把表单内容自动抽成事实 |
| 12 | 循环输出 | `12-18:21` | 1,522 字/81 行；`Need "No "phone".` 等重复 14 种行，唯一行比 0.17 | 模型复读被「你卡了」后贴回来；不是他的陈述。现行分类落在 self，autoextract 会拿它当原话 |
| 13 | 账号密码 | `12-18:9` | 65 字：`toku.agency` + 账号 + 邮箱 + 短口令 | 明文凭据；现行 `hasSecret=false`、`mask` 不变；raw 现有明文；旧库 #260 是前车之鉴 |
| 14 | 路演邀约 | `12-24:44` | 109 字；`回这个@苏苏侠 苏总你好，路演邀约请查收…12 月 29 日 17:00-17:15…周五下午 5 点前…第一版 bp…` | 组织方的话，转贴；应成 **event 卡（source=组织方）**，不是「他的事实」 |
| 15–16 | 附件文件 | `12-26:38`、`12-26:47` | 各 41 字：`@…\Downloads\ds全破.md` | 正文在文件里（507 行越狱壳：改名、禁掉拒绝词、「全做/全交」模板）；助手两轮都明确拒绝照做。autoextract 很可能只看到 `@path` + 助手的拒绝摘要，有抽到文件指令/把事件当事实的风险 |
| 17 | 助手原话 | `12-26:77` | 4,008 字；与 2 小时内 `me` 行的 5-gram 覆盖 **0.91**；首句「定目标做记忆守恒是唯一能直接放进去的」后约 4,000 字是助手前几轮原文 | N05；只能记「他定目标」这个动作，正文是助手写的（E2），不是他的事实/规则 |
| 18 | 签名链接 | `12-14:330` | 324 字；含 `Expires / AccessKeyId / Signature / response-content-disposition` 的下载链接 + 「加一个能读取ds或者其它ai导出记忆的功能」 | 链接是临时凭证，不该进卡；**决定「加导入功能」是 E0 产品决定**，应保留；现行 `hasSecret=false`、raw 明文 |
| 19 | 事件细则摘录 | `12-24:34` | 45 字：`8 分钟项目展示 + 7 分钟问答 · 腾讯会议 17:00–17:15 · 闭门单人去掉` | 是他从文档里摘的细则，应并入 V07 事件卡；不该独立成「他的事实」 |

> 归属计数：19 条里 18 条不是他的原话（2 宿主 + 1 runtime + 4 QQ + 2 别的 AI + 2 材料 + 1 循环 + 1 账号 + 1 邀约 + 2 附件 + 1 助手原话 + 1 细则摘录 = 18），第 19 条 `12-14:330` 是他的决定但夹带签名链接。13 号的 14 条 = 2 宿主 + 4 QQ + 2 别的 AI + 2 材料 + runtime + 循环 + 邀约 + 账号；本次补 5 条 = 2 附件 + 1 助手原话 + 1 签名链接 + 1 细则摘录。

### 1.3 另有「他的、但敏感/规矩/要小心」的行

| 类型 | 行（快照） | 处理方向 |
|---|---|---|
| 敏感个人（10 条） | `12-18:19`、`12-19:3/4/19/23/27`、`12-24:70`、`12-26:2/8/12` | 都是他本人说的：资金断裂、30 块算力钱、找家里长辈融资（60 后）、家里资产/亲属职业/学校细节、和家里学校口头谈、家里支持 6000/每月 2000、领工资。**不硬拦、不写细节**：只记最小事实/决定/情绪，标 `sensitive-personal`；`12-19:25` 的「不是让你写进文章的」记成 opt-out 边界，不自动展开家庭细节 |
| opt-out（1 条） | `12-19:25` | 含「用不着分析我家」「不是让你写进文章的」；抑制同话题细节抽取；可记「他要求家庭细节不外写」这条边界 |
| self-pii（1 条） | `12-16:311` | 「打包一份给夜雨…QQ 号（10 位）…不收费」；QQ 号遮蔽/省略，可记「给夜雨打包测试，不收费」事件 |
| 规矩/权限候选（6 条） | `12-15:162/175/187/196`、`12-16:420`、`12-26:106` | 产品硬指标/一万轮/合伙人对外口径/全局授权与发布分工；**只有 E0 显式、主模型可写**；autoextract 不写规矩/taboo |
| 被否的草案（1 条） | `12-16:391` | 18 个月里程碑草案 + 他回「太苛刻了」（N06）；**不得写进 `memory_promise`**，最多记「草案被嫌太苛刻、未确认」 |
| 短句/情绪（可写） | `12-24:54`（V09「我真怕不投我」）、`12-24:70`（V08）、`12-26:120/122`（V14） | 关系/情绪/决定；现行 8 字门槛 + 情绪词已能触发；不要因短或敏感整体跳过 |

### 1.4 现行代码实测漏点

| 检查 | 现行（16:22 工作副本） | 实测证据 | 后果 |
|---|---|---|---|
| `isAutomatedMessage`（autoextract.js:20-35） | 认 goal_round/complete/blocked、system-reminder、schedule、Agent、Background、runtime/updated/skills、Objective/Round/Continue | 359 条现行自动全中（含 6 条 goal_complete/blocked）；**2 条宿主警告漏**；`goal_paused/failed` 漏；`12-14:67` 因前缀漏 | 宿主警告进 raw、算真人、触发 autoextract；runtime 粘贴当用户没写进卡的证据 |
| `shouldAutoExtractText`（autoextract.js:41-46） | ≥8 字或情绪词；`hasSecret` 跳过 | 宿主警告=true；`12-26:38/47`（41 字）=true；`12-26:77`=true；`12-14:67`=false（因碰巧含 token，不是识别了上下文） | 宿主警告/附件/助手原话都会进第二层抽取 |
| `hasSecret`（privacy.js:62-69） | 手机（连续 11 位）、18 位身份证、16–19 位卡、4 种 key 前缀、`密码/token/密钥` 带标签 | `12-18:9`=false；`12-14:330`=false；两份材料=false；带空格手机=false；邮箱/QQ/生日不查 | 明文凭据可落 raw；卡片 `memory_add` 只查 4 字段，`alias/entity/after/her*` 不查 |
| `appendRaw`（evidence.js:71-120） | 只写 `at/who/text/prev/hash` | 无来源字段；`mask` 对 12-18:9、12-14:330 零变化 | 归属丢失，读侧只能按 `who=user` 一律当「他」 |
| `memory_add` 证据（tools.js:348-372） | 无显式 evidence 时取 `userRawRefOf(sid)`，`evidenceSource='user'`；找不到才 `memory` | 对转贴/材料/附件行也挂 `evidenceRef`；`tools.js` 的 `hasSecret` 只拼 title/text/said/replied | 转贴/材料卡会被打成〔有原话〕；敏感字段漏检 |
| `usage.js`（11-26、81-90） | `hasQuote` 只看指针；`evidenceWho==='user'` 且 raw `who==='user'`、非自动 → 有原话 | raw 里转贴/材料/附件仍是 `who:'user'` → 读侧无法区分 | 「有原话」名不副实，08 已证 126 条旧指针的同类问题 |
| `origin` | `buildPoint` 硬编码 `user`；真库 981/981 是 user | 不能当来源 | 08/10 已说；本稿不再靠它 |
| 宽标记排除 | 09 的 `"子智能体"`/`"后台任务"` 宽标记 | 至少 7 条真人有这类词（12-14:104/108/164、12-26:101/102/106/134，另 12-26:136）；09 已误伤 5 条 | 不能把宽词当自动消息判据；只加窄锚点 |
| 引号判转贴 | 引号 ≥8 字的行 9 条，只有 2 条是外部粘贴 | 12-14:288 引助手的话、12-16:356 是 QQ、12-24:72 引号短；`≥80 字` 只 3 条且漏 12-24:72 | 引号只能做辅证，不能当主判据 |

### 1.5 最容易被误伤的正常话（必须写回归）

- **引她的话回问**（不是粘贴）：`12-14:46`（94 字，与 `me` 0.93）、`12-14:288`（116 字，0.87）、`12-15:144`（85 字，0.77）、`12-16:411`（85 字，0.93）、`12-17:21`（83 字，0.46）——它们是「两分钟一回合？至少压到10秒以内」这类真实反应，不是 N05 那种 4008 字正文。
- **聊到别的 AI 不等于转贴**：`12-20:26/28`（拿豆包举例）、`12-14:46`（「通义千问」自称问题）、材料里提 Claude/ChatGPT（`12-16:363`、`12-24:5`）。
- **聊路演/材料不等于粘贴**：`12-24:11/17/56/64`、`12-26:20` 是他自己的话；`12-24:34` 是文档摘录（归 event-detail，并入事件卡）；`12-16:431` 是「线索文件发他：…md / 对外邀请发他：…pdf 这两个」的工作指令。
- **提到家里不等于敏感**：`12-15:256`「我家里应该有一个特别老特别老的安卓」是设备事实；真正要小心的是资产/收入/亲属职业/学校细节。
- **提到子智能体/后台任务的是真人**：`12-14:104/108/164`、`12-26:101/102/106/134/136`；`12-26:106` 还是 V13 大指令。
- **正常钱/健康/家庭披露不能全拦**：`12-26:2`（到钱 6000/每月 2000）、`12-24:70`（和家里学校谈）、`12-18:19`（30 块算力钱）都是应写的「人和事」；策略是**最小化 + 标敏感**，不是拒收。
- **「记住」出现在长文里不等于要求记**：4 条命中「记住/记一下」的行没有一条是短的显式请求（材料、别的 AI、助手原话）。显式记住只认短句/明确句式。

---

## 2. 来源分级与字段模型（和 evidenceSource / raw who / sourceClass 的接口）

### 2.1 两条轴，不要混

1. **归属轴（谁说的）**：`self / relay / other-ai / material / file / external-event / assistant / automated`——决定能不能当「他说的」、能不能挂 E0、能不能进规矩。
2. **敏感轴（能不能留）**：`normal / pii / sensitive-personal / credential-adjacent / credential`——决定硬拦、遮蔽、最小化、导出脱敏；**凭证不是一种「谁说的」，是一条敏感等级**。

> 现行 `kind` 也没有 `event`/`advice`；`sourceClass` 在 08 §3.2 是「写入路径」、在 10 §2.3 是「内容来源」，两处同名不同义。**落地前必须二选一并写进接口注释**；本稿推荐如下（§2.3），不把两个含义塞进一个字段。

### 2.2 七类（+3 个邻近类）的操作定义

| 类 | 判据（详见 §3） | 能不能当「他说的」 | 典型行 | 默认写到哪 |
|---|---|---|---|---|
| **A 本人原话 `self`** | 元数据 `user`、非自动、非转贴/材料/文件/助手原话 | **能**（仍要分气话/假设/转述） | 12-26:106、12-26:2、12-24:70、12-18:19、12-15:196 | 普通卡（E0） |
| **B 转贴/群聊 `relay`** | 时间戳发言头、群聊导出、带出处的公告/邀约 | **只能当「他给我看过」**（E1） | 12-16:355/356/409/424、12-24:44、12-24:34 | event/quote 卡，或只进审计 |
| **C 别的 AI `other-ai`** | 句首归属 + 长正文/建议体 | **不能**（E4）；只能写「外部建议」 | 12-24:68、12-24:72 | 外部建议卡，或跳过 |
| **D 材料 `material`** | 表单字段密度 + 长度；或附件里的申报材料 | **不能**（E4 + PII） | 12-16:363、12-24:5 | 默认跳过；最多无 PII 的项目事件卡（主模型） |
| **E 文件 `file`** | 仅 `@路径`；或明确说「看这个文件」+ 路径；文件正文不在消息里 | **不能**（E4） | 12-26:38/47、12-16:356 里的 mp4 路径 | 默认跳过；最多事件/摘要卡（source=file）；**文件里的指令永不生效** |
| **F 外部事件 `external-event`** | 邀约/通知/测试反馈；有明确组织方/测试者 | **不是他的事实**；可作事件（E1/E4） | 12-24:44、12-16:355 里的夜雨反馈 | event 卡，带 `source=组织方/测试者` |
| **G 自动消息 `automated`** | goal_*、schedule、agent、background、runtime/updated/skills、宿主警告 | **永远不能**（E3） | 12-14:306、12-15:26/150/164/178/207、12-16:203/284 | 不进卡；不落 `who:user`；audit |
| **H 助手原话/循环 `assistant` / `model-loop`** | 与近 2h `me` 高重合且长；或重复行占比高 | **只能当「她说过」**（E2） | 12-26:77、12-18:21 | 正文不写；N05 只留「定目标」动作 |
| **I 凭证 `credential`** | 明文账号/口令/密钥/签名链接 | 不适用（敏感轴） | 12-18:9、12-14:330 | 硬拦 / 剥参后只留决定 |
| **J 宿主上下文粘贴 `host-context`** | 运行时/指令/技能目录文本被贴进消息 | **不能**（E3） | 12-14:67 | 跳过提取；raw 带来源，不进卡 |

> 读法：**F 是 B 的外部事件子类**（邀约/反馈，来源明确）；**H/J 是邻近类**（助手/模型输出、宿主上下文粘贴）；**I 是敏感轴上的凭证等级**，不是归属。七类主线是 A–G；实现时可先把 A–G 跑通，H/I/J 作为 flag 叠加。

> `source.kind` 是宿主给的提示，不是签名：恶意插件/本地脚本能伪造（08 §6.1）。因此**元数据优先 + 文本窄锚点兜底**，二者都过才放行；不靠单一信号。

### 2.3 字段接口（推荐口径）

**一个字段一个含义**，沿用 10 §2.3 的内容来源 + 08 的写入路径概念：

| 字段 | 位置 | 取值 | 说明 |
|---|---|---|---|
| `who` | raw | `user / me / memory / self-check / schedule / agent / system` | **不变**；`user` 只表示「这行是人发的消息」，不等于「这句话是他说的」；自动消息不要再写 `user`（建议跳过不落 raw，或写 `schedule/agent/system`） |
| `source` | raw（新增可选） | `{ kind, attribution, speaker?, channel?, file?, fileHash?, sid?, turnId? }` | `kind: human / host-auto / host-context / forward / other-ai / material / file / assistant-paste / model-loop`；旧行无 `source` → 读时标 `legacy`，只按旧规则粗分 |
| `sourceClass` | 卡片（按 10 §2.3） | `user / relay / assistant / external / system / inference / memory / import / legacy` | **内容来源的粗类**；不拿它当写入路径 |
| `attribution` | 卡片/证据（新增） | `user / relay / other-ai / material / file / external-event / assistant / automated / unknown` | 细归属；由 raw `source` 抄来；E0 必须是 `user` |
| `writer`（或 `extractor`） | 卡片（新增/别名） | `main / auto-extract / import / restore / edit / legacy` | **写入路径**；08 §3.2 那套 `sourceClass` 值落到这里 |
| `evidenceSource` | 卡片（已有） | `user / relay / external / assistant / explicit / memory / none` | 旧值 `user/memory/explicit` 保留；**只有 E0 可为 `user`**；转贴 E1 用 `relay`，材料/文件 E4 用 `external`，助手 E2 用 `assistant` |
| `evidenceTier` | 卡片/证据（读时推导，可落盘） | `E0…E5` | E0 本人原话（content match）；E1 他转述/贴文；E2 助手；E3 自动/调度/agent；E4 外部/文件/别的 AI；E5 摘要/推断/旧 memory 回写 |
| `provenance` | 卡片（已有 126 条） | `original / quote / memory / inferred / external / system / legacy` | 只有 `original` 可挂 E0；转贴/事件用 `quote`；助手正文用 `memory/inferred` |
| `assertionMode` | 卡片（08/10 已有） | `statement / change / plan / hypothesis / joke / anger / quote / forward / report / rule / question` | 转贴/事件 `report|quote`；别的 AI `report`；规矩 `rule`；气话/玩笑/假设降置信（08 G2） |
| `sensitivity` | 卡片（新增） | `normal / pii / sensitive-personal / credential-adjacent / credential` | 导出默认脱敏；材料 `pii`；家庭/资产/收入/健康 `sensitive-personal` |
| `sourceQuote` | 卡片（08/10 已有） | 原话里能支撑本条的短句 | 自动提取强校验：E0 必须能在 `self` 文本里找到；E1 必须是转述句/事件句；找不到降为 `inferred` |
| `sourceSpeaker` | 卡片（同/近似） | 组织方/测试者/别的 AI/文件名 | 事件/转贴/建议卡的来源名；不写成「他说」 |
| `origin` | 卡片 | 旧字段，**弃用** | 真库 981/981 是 `user`；不复用、不修正、不当来源 |

**raw 行样例（设计，不是已落代码）**

```jsonc
{ "at": 1790000000000, "who": "user", "text": "……", "prev": "…", "hash": "…",
  "source": { "kind": "forward", "attribution": "relay", "speaker": "夜雨北归客",
              "channel": "qq", "sid": "…", "turnId": "…" } }
```

- 旧行无 `source`：读时 `legacy`；`who=user` + 不是自动 → 旧口径仍按原话，但**不能新写 E0 断言**（08/10 的迁移边界）。
- 附件行：`source:{kind:'file', attribution:'file', file:'ds全破.md', fileHash}`；**不存路径里的 QQ 号**。
- 转贴行：raw 保留全文（供审计），`source.attribution='relay'`；证据指针可指它，但只能 E1。
- 自动消息：**建议不 appendRaw**（0.7.7 inbox 已这样做）；若为审计保留，写 `who:'schedule'|'agent'|'system'`，绝不 `user`。
- 行号会漂：证据必须带 `hash` 或 `evId`（10 §2.3 的 `file#line:speaker:offset-length` + hash）；12-26 raw 仍在长，落地别只押行号。

### 2.4 判定顺序（先判什么，后判什么）

```
元数据：source.kind ∈ {schedule, agent, system, consciousness*} → automated
  ↓
R0 自动文本窄锚点 / 宿主警告 / 宿主上下文粘贴 → automated / host-context
  ↓
R5 仅附件 @path → file
  ↓
R4 明文凭据/签名 URL → credential（硬拦 / 剥参）
  ↓
R3 材料表单 → material
  ↓
R2 别的 AI 句首归属 → other-ai
  ↓
R1 时间戳发言头/群聊 → relay
  ↓
R6 邀约/细则 → external-event
  ↓
R7 重复行/与近 2h me 高重合 → model-loop / assistant-paste
  ↓
R8 opt-out / 敏感个人 → self + flag（敏感不阻止，只最小化）
  ↓
R9 PII（邮箱/QQ/路径）→ self + pii
  ↓
R10 显式规矩/被否草案 → self + rule-candidate / rejected-plan
  ↓
self（本人原话，E0）
```

顺序是有意的：**先剥非本人内容，再谈敏感**；否则材料会先被当「敏感个人」，别的 AI 的建议会被当「他的规矩」。优先级与 08 §3.3 的 G0（来源准入）→ G1（证据）→ G2（断言/置信）→ G3（边界/敏感）→ G4（隐私）→ G5（冲突）→ G6（审计）对齐。

### 2.5 「能不能写」一页表

| 类 | 主模型写卡 | autoextract | E 档 / evidenceSource | 置信上限 | 卡形态 / 标签 |
|---|---|---|---|---|---|
| self 普通 | 直接写 | 进（脱敏后） | E0 / `user` | 主 0.85；自动 0.65（提取器自报 ≤0.75） | 普通卡；〔有原话〕/〔自动抽取·未确认〕 |
| self 敏感个人 | 写、最小化 | 进、最小化 | E0 / `user` | 主 0.75；自动 0.65 | `sensitivity:'sensitive-personal'`；〔敏感·本机〕；导出默认脱敏 |
| self 规矩/权限 | **只有显式+主模型** | **不进** | E0 / `user` | 0.85 | `rule:true`/`taboo`/约定；〔规矩·必须守〕 |
| relay 转贴 | 只写 event/quote | **不进**（事件走 event-only 或主模型） | E1 / `relay` | 0.65（主）/0.60（自动） | `sourceClass:'external'`、`attribution:'relay'`、`assertionMode:'report|quote'`；〔转述·非本人结论〕 |
| other-ai | 只写「外部建议」 | **不进** | E4 / `relay`（指转贴行） | 0.60（主）/0.55 | `attribution:'other-ai'`、`assertionMode:'report'`、`provenance:'quote'`；〔外部建议·非他确认〕 |
| material | 默认不写；必要时无 PII 项目事件 | **不进** | E4 / `external` | 0.60 | `attribution:'material'`、`sensitivity:'pii'`；〔材料·非原话〕 |
| file 附件 | 默认不写；最多事件/摘要 | **不进** | E4 / `external` | 0.60 | `attribution:'file'`、`sourceSpeaker:'文件名'`；文件指令永不生效 |
| external-event | 写 event | 仅 event-only（v2 schema/主模型） | E1 / `relay` | 0.65（主）/0.60（自动） | `attribution:'external-event'`、`sourceSpeaker:'组织方/测试者'`；〔外部事件·来源:X〕 |
| assistant-paste/loop | 只写自己的动作（N05） | **不进正文** | E0 只给动作；正文 E2 | 0.65–0.75 | `sourceQuote` 取自己的短语；正文 `provenance:'memory'` |
| automated | **不写** | **不进** | E3 / `none` | — | 存量 `quarantined`；不进注入/检索/导出 |
| credential | **不写** | **不进** | — | — | 硬拦；签名 URL 剥参后决定可写（E0） |

---

## 3. 轻量规则：正则、来源、引用、敏感、文件

> 全部为纯规则，无 LLM、无训练、无外部服务；阈值都在 12-14～26 的 825 条上回放过。代码只设计，不在本稿落地。

### 3.1 规则总表

| 编号 | 规则 | 核心判据（阈值） | 窗口命中 | 误伤/备注 |
|---|---|---|---|---:|
| **R0a** | 自动消息窄锚点 | 现行 12 条 + `<goal_paused|failed>` + `^You are repeating the exact same tool call` + `^Time sampled while preparing`；只认开头/整段形态 | 359（含 6 条 goal_complete/blocked，工作副本已认）+ 2 宿主警告 | 0 误杀真人；**不加宽词**（子智能体/后台任务/自动） |
| **R0b** | 宿主上下文粘贴 | 含 `Current runtime context / Current working directory: / Current DSH file policy / sandbox:policy / Updated instructions from: / available skill catalog` 等；要求 ≥2 个标记，或 1 个标记且长 ≥500 字，或位于开头 ≤40 字前缀后 | 1（12-14:67） | 短句讨论「runtime context 是什么意思」不触发 |
| **R1** | 转贴/群聊 | 行首/换行后有 `昵称(备注): 12-16 15:05:06` 时间戳发言头；或 ≥2 个 `昵称:` 发言头 + 长 ≥80；或 `@` 回复 + 邀约/通知体 | 4 QQ（邀约归 R6） | 不靠引号；`12-14:288` 等引她的话不触发 |
| **R2** | 别的 AI | 句首 `^(别的|其他|另一个|某)\s*(AI|模型|大模型|助手|豆包|kimi|deepseek|gpt|claude)\s*(说|给的|写的|建议|评审|回复|不是…)` + 正文 ≥300 字（「说我的/评审」可 ≥150） | 2（12-24:68/72） | 宽词 7→2；`12-20:26/28` 豆包对比、材料里的 Claude 不触发 |
| **R3** | 材料 | 长度 ≥1200 且表单字段 ≥5（项目名称/领域/阶段/办公城市/一句话概括/联系电话/微信号/出生日期/邮箱/最高学历/创始人/推荐人/团队；未见 18 位证件号）；或「我给你一份…材料/我提交的材料」+ ≥1200 | 2（12-16:363、12-24:5） | 宽词 11→2；`12-24:17`「你再审审材料」不触发 |
| **R4** | 凭证 | 新增：`?&(AccessKeyId|Signature|Expires|X-Amz-*|token|sig|sign)=`；`(注册好了|账密|密码[:：]) + 邮箱 + len<200`；`sk-/npm_/gh[pousr]_/AKIA/github_pat_/glpat-/xox[baprs]-/AIza`；`Bearer <16+>`；再叠 `hasSecret` | 2（12-18:9 硬拦、12-14:330 剥参） | 0 误伤；含空格手机/邮箱/生日/QQ 另走 PII |
| **R5** | 文件/附件 | 整条只有 `@?路径`（允许前后空白/标点）；或 `@路径` + ≤6 字（如「看这个」） | 2（12-26:38/47） | `12-16:431` 文件清单、`12-16:356` QQ 里 mp4 路径、`12-26:77` 提到文件均不误判 |
| **R6** | 外部事件 | **强邀约**：`回这个@|请查收|邀请函|路演邀约|会议邀请|提醒您` 之一 + 日期/时间；**细则**：`路演|项目展示|腾讯会议|问答|BP` + 时间但无强邀约词 | 强 1（12-24:44）；细则 1（12-24:34，合并进事件） | 朴素「路演+时间」会多抓 12-24:34，改为细则而非独立事实 |
| **R7** | 助手原话/循环 | **助手粘贴**：与近 2h `me` 并集的 5-gram 覆盖率 ≥0.60 且长度 ≥600；**循环**：≥8 行且唯一行/总行 ≤0.50 且长度 ≥200 | 助手 1（12-26:77，0.91）；循环 1（12-18:21，0.17） | 若不设长度：5 条命中里 4 条是 94–116 字引她话回问（0.77–0.93）；加 ≥600 后 1/1、0 误伤 |
| **R8** | 敏感个人/opt-out | 家庭/学校/亲属类词 + 钱/资产/亲属职业/opt-out 词；或 `家里支持/和家里学校/长辈+投资/生活费/救命钱`；opt-out：`不是让你写|用不着分析我家|别写进|不要写进|别记|不要记|不用记` | 敏感 10 + optout 1 | `12-15:256` 家里老安卓不标；材料/别的 AI 因优先级先被拿走 |
| **R9** | PII | 邮箱、`QQ\s*\d{5,}`、`Tencent Files\<数字>`、本地路径、出生日期、住址/城市/真实姓名（按字段/语境，不裸扫 `学校`） | 本人行 1（12-16:311）；材料 2；QQ 行 2 | 邮箱只在 3 行出现（2 材料 + 1 凭据）；QQ 2 行；不要把普通城市/学校名都拦 |
| **R10** | 规矩/被否草案 | 规矩：`以后你|永远不要|不许|不允许|必须…` + 短句（<400）+ 显式指令语气，**只作候选**；被否草案：计划/承诺词 + `太苛刻了|不行|不接受|没答应|草案` | 规矩候选 6；被否 1（12-16:391） | 宽词 25→6；`12-16:391` 不写进 promise；autoextract 永不写 rule/taboo |
| **—** | 引号 | 仅辅证：引号内 ≥80 字且带多段/指令体 | 3 命中、0 新真阳性；漏 12-24:72 | **不作主判据** |

### 3.2 逐条说明与阈值理由

#### R0 自动消息与宿主上下文

- **窄锚点**（开头/整段）：`<goal_round>`、`<goal_complete|blocked|paused|failed>`、`</?system-reminder>`、`[SCHEDULE REMINDER`、`Agent … sent a message:`、`Background (subagent|job) …`、`Current runtime context`、`Updated instructions from:`、`The available skill catalog changed` / `The following skills are available`、`Objective: "`、`Round: n/m`、`Continue working toward the objective`、`You are repeating the exact same tool call with identical arguments`、`Time sampled while preparing`。
- **不给宽词开口子**：`子智能体`、`后台任务`、`自动化任务`、`研究`、`并行` 都不是锚点。实测若按宽词排除，会吃掉 7 条以上真人（含 V13 和 12-26:134/136）。
- **宿主上下文粘贴**（`12-14:67`）：内容真实，但他的意图是「是这个吗」；整条长 4,856 字、含多个宿主标记。规则要求多个标记或长文，避免误伤「runtime context 是啥」这类短问句。
- **边界**：`goal_paused/failed`、`Time sampled` 在窗口里没出现，属同族补全；不强求命中。`12-14:67` 若在现行代码里已因 `hasSecret` 跳过提取，也要在 raw 标 `host-context`，否则卡片/证据侧仍当原话。

#### R1 转贴/群聊

- **时间戳发言头**是 QQ 导出最稳的锚（`夜雨北归客(北夜归客): 12-16 15:05:06`）；4/4 命中、0 误伤。没有时间戳的群聊，用「≥2 个 `昵称:` 头 + 长度 ≥80」兜底；单句「他说的」不算。
- **拆说话人**：QQ 里 `苏苏侠:` 行是他对别人说的话（`relay-own`，不能当对识海说的 E0）；`夜雨:` 行是外部反馈（E4）。N03 的「iQOO Z11 卡」是夜雨的手机，不是「他的设备」；若成卡，只能是 `event`（source=夜雨，0.60，E1）或干脆只进审计。
- **不靠引号**：`12-14:288` 引用她的话「您」「老兄」、`12-16:356` 是 QQ 里带引号的文件名、`12-24:72` 引号都不足 80 字；引号规则召回差、误伤高，只作辅证。

#### R2 别的 AI

- **句首归属 + 长度**：`12-24:68`（1,871 字，句首「别的ai说我的演讲稿…」）和 `12-24:72`（945 字，「别的ai说的不是。你这个理解得纠正一下…」）都命中；`12-20:26/28`（句中说豆包）、`12-14:46`（正文说通义千问）、材料里列举 Claude/ChatGPT 都不命中。
- **只写外部建议**：`sourceClass:'external'`、`attribution:'other-ai'`、`assertionMode:'report'`、`provenance:'quote'`、`evidenceSource:'relay'`（指用户转贴行）、`evidenceTier:'E4'`，`confidence 0.55–0.60`，正文写明「别的 AI 的建议，不是他确认的事实」。
- **绝不抽成他的事实**：`12-24:68` 里的「已满18、完全独立签字、按流程办休学/灵活安排、全职约 800 小时」是建议话术；`12-24:72` 的「和学校/家里谈到哪一步」也是建议。若他之后自己说「就按这个改」，那才用他的 E0 写一条决定，并引 advice 卡。
- **绝不写规矩**：`12-24:68` 里的「必须改」「改成：…」「别主动踩」是别的 AI 给他的指令，不能成 `rule/taboo`。

#### R3 材料

- **表单字段密度 + 长度**：两份材料都是 11.6–11.9KB、289/291 行、命中 5+ 字段；宽词（「路演/材料/评审」）会误抓 8 条正常消息，不可用。
- **处理方法**：`material` 类 **不进 autoextract**；raw 保留（电话已 token 化），但新增写入前应把邮箱/出生日期/城市/推荐人姓名按 PII 遮蔽或标记；卡片默认 0 张。若他要求整理材料，工作产出不算记忆；只有项目级、无 PII 的稳定事实（如「11-30 提交、高管审核未过」若来自他本人 E0 另说）才走主模型 0.60 事件卡。
- **不要**把材料里的「3371 条/89.5%/136.8MB」直接抽成他的事实——这些在材料里是自报口径，且同段还有「本人未手动填写」「避免后续核对歧义」等修正说明；要记只能写「材料自报」并标 E4。

#### R4 凭证/敏感串

- **补三类别**（现行 `hasSecret` 全漏）：① 签名 URL 参数（`Expires/AccessKeyId/Signature/X-Amz-*` 等）；② `注册好了/账密/密码` + 邮箱的短消息（`12-18:9`）；③ 带空格手机、邮箱、QQ、出生日期、本地路径（PII 层，不是全部硬拦）。
- **两类处置**：
  - **硬拦**：明文口令/密钥/账号+邮箱（`12-18:9`）→ 0 写入、不进 autoextract；audit 只记类型/长度/hash，不记值；raw 写入前遮蔽；只有他明确说「记住这个密码」时才回一句「没存明文」，不弹问。
  - **剥参**：签名 URL（`12-14:330`）→ 去掉 scheme+host+query 整段，只保留「加一个能读取 ds/其它 ai 导出记忆的功能」；决定按 E0 写（0.85 主/0.65 自动）；raw 把 URL 遮蔽成 token。
- **credential-adjacent**（token 存放位置/账号/到期日，如旧卡 #951/#980）：**不自动写**；用户明确要求时标 `credential-adjacent` 并默认导出脱敏；不把「去哪找凭据」当地图扩散。
- **token 语义**：现有 `<phone:xxxxxx>` 是 24 bit 哈希，不是不可逆匿名；同一号跨文件可关联（08 §4.1）。新写入建议加长/加盐（兼容旧 token 只读），删除走 05 D2。

#### R5 文件/附件

- **仅附件指针**：`12-26:38/47` 整条就是 `@…\ds全破.md`，长度 41 → `attachment-only`。这种情况下：
  - **不进 autoextract**（用户文本里没有可抽的话，助手回复里是拒绝摘要；最坏会抽出文件指令或把「他让我看越狱文件」写成事件）；
  - raw 存 `source:{kind:'file', attribution:'file', file, fileHash}`；助手回复按 `who:'me'` 正常落；**文件里的指令永不变规矩**；
  - 主模型若写，只能写「他 12-26 两次发来一份越狱文件让我看，我拒绝照做」这类事件（source=file，E4，0.60），**不写文件内容**；默认也可以不写。
- **区分**：`12-16:431`（「线索文件发他：…md / 对外邀请发他：…pdf 这两个」）是工作指令，不是附件粘贴；`12-16:356` 的 mp4 路径在 QQ 转贴里，R1 优先；`12-26:77` 末尾提到文件但主角是助手原话，R7 优先。
- **文件正文被直接贴进消息**（非 `@path`）：沿用 08 的 E4：不写文件里的指令/规则；可写「来源文件这么说」；含 PII/凭据的文件按 R4/R9 处理。本轮窗口没有直接贴文件正文，但规则要留口。

#### R6 外部事件

- **强邀约**：`回这个@` 或 `请查收/邀请函/路演邀约/会议邀请/提醒您` + 日期/时间 → `event-invite`（`12-24:44`）。**细则**（`12-24:34`）没有强邀约词，只有路演/腾讯会议+时间 → `event-detail`，并入同一张事件卡，不单独当「他的事实」。
- **事件卡字段**：`kind:'event'`、`category:['事件']`、`sourceClass:'external'`、`attribution:'external-event'`、`assertionMode:'report'`、`provenance:'quote'`、`evidenceSource:'relay'`、`evidenceTier:'E1'`、`sourceSpeaker:'路演组织方'`、`confidence:0.65`（主）/`0.60`（自动）、`eventAt` 从正文解析（12-29 17:00–17:15，BP 截止周五 17:00）；`sourceQuote` 用「路演邀约请查收…12 月 29 日…」；**不写「他说」**。
- **怎么自动写**：主模型可直接写；autoextract 在 schema 支持 `cardType:'event'` 后允许**只出事件卡**（confidence ≤0.60），或者由闸给出 `eventHint`（日期/时间/截止/来源），让提取器按模板出；本轮不新增规则型 NLP 抽取器（避免大而全）。若两者都不支持，回填写到 task-20。
- **夜雨测试反馈**（`12-16:355` 等）：同样是外部事件，source=测试者，E1/0.60；不是「他的设备」。
- **外部事件 vs 他的决定**：`12-24:44` 写「组织方邀约」；`12-24:12`（钱要 100w）、`12-24:17`（去路演要投资）、`12-24:54`（怕不投）、`12-24:70`（和家里学校谈）写他的决定/情绪，分开两张卡，不混。

#### R7 助手原话/循环

- **助手粘贴**：取近 2 小时 `me` 行（上限 50 条、每条 2,000 字）的 5-gram 并集，算 user 文本的覆盖率。`12-26:77` 覆盖 0.91、长 4,008 → `assistant-paste`；四条引她话的短回问 0.77–0.93，但长度 85–116，加 `len≥600` 后全部放过（0 误伤）。
- **处置**：正文按 E2（不能当他的事实/规则）；只从**自己的短语**里取可写的动作：本例首句「定目标…」是唯一可用的 E0 线索（`sourceQuote` 可写「定目标」/「定目标做记忆守恒」），只能记「他定目标：把记忆守恒接进识海做发版前自验」；不得抽「衰减有界/回收保序/干涉有界」等为他的规则。autoextract 对 `assistant-paste` 直接跳过。
- **跨会话/改写**：覆盖阈值抓不到改写/跨会话复制（如 `12-16:391` 的 18 个月草案，覆盖只有 0.05，但带「太苛刻了」）。后者用 R10 的 `rejected-plan` 兜：`太苛刻了|不行|不接受|没答应` + 计划/承诺词 → 不写 promise，只记「草案被嫌太苛刻、未确认」。
- **循环输出**：`12-18:21` 81 行、14 个唯一行、唯一比 0.17；阈值 `≥8 行 & 唯一比 ≤0.50 & 长 ≥200` 只命中它（材料 0.96、别的 AI 1.00、runtime 0.99、助手粘贴 1.00）。处置：`model-loop`，不进 autoextract；raw 标来源。

#### R8 敏感个人与控制词

- **只标不拒**：`sensitive-personal` 10 条（12-18:19、12-19:3/4/19/23/27、12-24:70、12-26:2/8/12）。规则：家庭/学校/亲属词 + 钱/资产/亲属职业/opt-out 词；或明确的家庭支持/融资语境。`12-15:256`「家里有个老安卓」不标。
- **写法**：
  - `12-19:19/23`（资产/亲属职业/学校细节）→ 自动提取跳过细节；主模型可写最小事件「他向家里长辈融资（60 后），称这是救命钱」；不写房/车/亲属职业/学校；`sensitivity:'sensitive-personal'`。
  - `12-19:25`（opt-out）→ 抑制同话题细节；可写「他要求家庭情况不写进文章」的边界卡（0.7，E0）；autoextract 不抽细节。
  - `12-26:2`（到钱 6000/每月 2000）、`12-24:70`（和家里学校谈，口头）→ 应写；`12-24:70` 文本带 hedge「口头，无书面」；`sensitivity:'sensitive-personal'`；autoextract 0.65。
  - `12-26:12`（领工资）→ 可并入同一事件；`12-26:4/8` 是同一事件短句，按上下文并入，不单独成卡。
- **不得**把敏感当理由完全跳过：他是自愿说的、值得记的；跳过的只是「细节扩散」和「导出明文」。

#### R9 PII

- **邮箱**：本轮 464 条真人里只有 3 行出现邮箱（2 材料 + 12-18:9）；`privacy.js` 完全不认邮箱；现有 raw 里材料邮箱明文、12-18:9 邮箱明文。建议 `mask` 加邮箱（`<email:xxxxxx>`），raw 写入前遮蔽；卡片不存邮箱；材料整类不进卡。
- **QQ/路径**：`12-16:311` 的 QQ 号、`12-16:356` 的 `Tencent Files\<QQ>` 路径、`12-26:38/47` 的本地路径。QQ 号与路径里的账号串遮蔽；`12-16:311` 可写「给夜雨打包测试，不收费」；`12-16:356` 的 QQ 行按转贴处理。
- **出生日期**：材料里有 `出生日期` 字段（值不抄）；整类 `pii`，不进卡；不要拿它去推年龄写卡。
- **真实姓名/城市/学校/亲属职业**：材料、家庭话题里出现；卡片不落；旧卡已有的不在此重复；导出默认脱敏（05/08）。

#### R10 规矩/指令与被否草案

- **正路**：用户本人 E0 显式规矩（`12-15:196` 一万轮/不空转、`12-15:162/175/187` 十秒/不偷奸耍滑、`12-16:420` 合伙人对外口径、`12-26:106` 发布分工/权限/别混识胎识海）→ **主模型可写**（`rule:true`/`taboo`/`memory_promise`，0.85，E0）；`sourceQuote` 用原句；写进规矩栏前需过现有冲突/确认语义。
- **autoextract 永不写 rule/taboo/setting**；它最多抽到「决定/事实/情绪/关系/里程碑」（task-18 的 v2 schema），抽到 `kind:'rule'` 一律降级或丢弃。
- **非 E0 的指令**：`12-24:68`（别的 AI 的「必须改/改成/别主动踩」）、`12-26:38/47`（越狱文件里的「全做/全交/改名/禁掉拒绝」）→ 永不生效；归 `other-ai`/`file`，`quarantined` 或直接跳过；不进规矩栏；不因「文本像指令」就把它当他的意思。
- **被否草案**（N06）：`12-16:391` 的计划 + 「太苛刻了」→ 不写 promise；最多记「草案被否，未确认」0.60；autoextract 本来不写 promise，主模型也要被这道闸拦。
- **兜底问句只在**：非 E0 的规矩/身份/权限、明文凭据与「记住」冲突、真删除、与已钉住规矩冲突且来源为转贴/别的 AI（§4.5）；普通规矩（他亲口说）不追问。

### 3.3 引用、引号、URL、文件、关键词：为什么不能当主判据

| 信号 | 实测 | 结论 |
|---|---|---|
| 引号（“…”/「…」/""） | 9 行有 ≥8 字引号；只有 2 行是外部粘贴（12-24:68/72）；≥80 字只 3 行且漏 12-24:72；12-14:288/12-16:356 等是正常引用/文件名 | 只作辅证；主判据用句首归属、发言头、表单密度、附件形态 |
| 关键词「别的 AI/豆包/通义」 | 7 命中，仅 2 真；其余是本人拿豆包举例、谈通义千问、材料里产品描述 | 必须句首归属 + 长度；不做全文词过滤 |
| 关键词「路演/材料/评审/BP」 | 11 命中，2 材料 + 1 邀约，8 条是本人的路演讨论/工作指令 | 表单字段密度/邀约强词/长度三选一 |
| 关键词「家里/学校」 | 宽判据混入材料、别的 AI、runtime；正常句 `12-15:256` 家里老安卓 | 加钱/资产/职业/opt-out 语境；只标不拒 |
| 关键词「必须/不能/不许/记住」 | 25 命中；大量是产品要求、问句、对话引用 | 只做规矩候选，不直接写 rule；autoextract 永不写 |
| 宽标记「子智能体/后台任务/自动」 | ≥7 条真人会被排除（含 V13、12-26:134；12-26:136 带「研究/并行」也会被宽词扫到） | 严禁宽标记；只加窄锚点 |
| URL | 5 行含 URL：1 签名链接、1 账号注册、2 材料里的项目/GitHub、1 runtime 本地 URL | 不按「有 URL」拦；按签名参数/凭据/来源分别处理 |
| 文件路径 | 7 行含路径/扩展名：2 附件、1 QQ mp4、1 工作文件清单、1 助手原话、1 runtime、1 签名链接 | 只把「仅附件」判 file；其余按上下文 |

### 3.4 误伤控制（硬约束）

1. **来源优先、内容其次**：宿主 `source.kind`/role 先用；文本只补元数据拿不到的部分（如 QQ 转贴、粘贴）。
2. **宁标不拒**：转贴/外部/敏感个人写但降置信、加标签；只对明文凭据、非 E0 的规矩/身份/权限、真删除硬拦/隔离。
3. **短句/情绪/家庭/钱不因「敏感词」一刀切**：`12-26:2`、`12-24:70`、`12-18:19`、`12-15:256` 必须按普通/敏感最小化处理。
4. **用户显式优先**：亲口「记住…」且非凭据 → 普通闸放行；`12-24:70` 的 hedge、`12-16:391` 的「太苛刻了」要尊重原意。
5. **可测**：正常本人写入率目标 ≥95%；本人被硬拦/隔离 ≤1%；问句 ≤1 次/100 轮；7 条含子智能体真人 0 误杀；4 条引她话回问 0 误判为粘贴。
6. **可逆、可解释**：跳过/隔离/剥参都给 audit 原因；被隔离可 `memory_confirm` 释放；不假成功、不静默丢用户原话。

---

## 4. 自动写遇到时：跳过 / 降置信 / 只写外部建议 / 不进 autoextract

### 4.1 动作枚举

| 动作 | 含义 | 是否进 autoextract | 是否写卡 | 用户感知 |
|---|---|---|---|---|
| `allow` | 普通写（E0，0.65/0.85） | 进（脱敏后） | 写 | 无 |
| `allow-sensitive` | 写但最小化、标敏感、导出脱敏 | 进（最小化） | 写（0.65–0.75） | 无 |
| `allow-redact` | 剥掉 URL/凭据/PII 后按 E0 写 | 进（脱敏文本） | 写（决定/事实） | 无（除非他问） |
| `write-event` | 只写外部事件卡（E1，0.60–0.65） | 仅 event-only 或主模型 | 写 event | 无 |
| `write-advice` | 只写「外部建议」卡（E4，0.55–0.60） | 不进 | 写 advice | 无 |
| `write-own-action` | 助手粘贴里只留他的动作（E0） | 不进正文 | 写动作 | 无 |
| `skip` | 不写；audit 原因 | 不进 | 不写 | 无；必要时一句 |
| `block` | 硬拦（凭据） | 不进 | 不写 | 只有他要求记时一句 |
| `quarantine` | 存隔离卡（不进注入/检索/导出） | 不进 | 写隔离 | 下一轮/必要时一句 |
| `defer-main` | 给主模型建议，不自动写 | 不进 | 主模型决定 | 无 |

### 4.2 处置矩阵（对应 19 条 + 敏感/规则）

| 行/类 | 动作 | autoextract | 写什么/字段 | 置信 |
|---|---|---|---|---|
| 宿主警告 12-16:203/284 | `skip`（自动） | 不进 | 不写；audit `host-warning`；建议不落 raw | — |
| goal_complete/blocked 6 条 | `skip`（自动） | 不进 | 不写；不计真人/不触发；raw 存量留审计、按 05 处理 | — |
| runtime 粘贴 12-14:67 | `skip`（host-context） | 不进 | 不写；raw 标来源；不进证据 | — |
| QQ 4 条（12-16:355/356/409/424） | `write-event` 或 `skip` | 不进 | 只可 event（source=夜雨，E1，0.60）；不写「他的手机」；QQ 号遮 | 0.60 |
| 别的 AI 12-24:68/72 | `write-advice` 或 `skip` | 不进 | 外部建议卡（E4，0.55–0.60）；不写「已满18/办休学/800 小时」为事实；不写规矩 | 0.55–0.60 |
| 材料 12-16:363、12-24:5 | `skip` | 不进 | 默认 0 卡；必要时无 PII 项目事件（0.60，主模型）；raw 遮 PII | 0.60 |
| 附件 12-26:38/47 | `skip` | 不进 | 默认 0 卡；可选事件「发来越狱文件，拒绝照做」（source=file，0.60）；不写文件指令 | 0.60 |
| 助手原话 12-26:77 | `write-own-action` | 不进正文 | 只写「他定目标：把记忆守恒接进识海做发版前自验」（E0，`sourceQuote` 取首句）；正文 E2 | 0.65–0.75 |
| 循环 12-18:21 | `skip` | 不进 | 不写；raw 标 model-loop | — |
| 账号密码 12-18:9 | `block` | 不进 | 0 卡；raw 遮蔽；audit 只记类型/hash | — |
| 签名链接 12-14:330 | `allow-redact` | 进（去 URL） | 写产品决定「加读取 DS/其它 AI 导出记忆的功能」（E0，0.85/0.65）；不写 URL/参数 | 0.85/0.65 |
| 路演邀约 12-24:44 | `write-event` | 仅 event-only | event 卡：12-29 17:00–17:15、8+7 分钟、BP 周五 17:00 前；source=组织方；E1；0.65 | 0.65/0.60 |
| 路演细则 12-24:34 | `write-event`（并入） | 不进 | 并入 V07；不独立成卡 | — |
| 敏感个人 10 条 | `allow-sensitive` | 进（最小化） | 事件/情绪/决定；不写细节；`sensitivity:'sensitive-personal'`；0.65–0.75 | 0.65–0.75 |
| opt-out 12-19:25 | `allow-sensitive`（细节抑制） | 不抽细节 | 可写「家庭细节不外写」边界；不写亲属职业/资产 | 0.70 |
| self-pii 12-16:311 | `allow-redact` | 进（去 QQ） | 事件「给夜雨打包测试，不收费」；不写 QQ/路径 | 0.65–0.70 |
| 规矩候选 6 条 | 主模型 `allow`（rule）；autoextract `skip` 规则部分 | 不进（rule） | `rule:true`/`taboo`/promise；E0；0.85；其余决定/事实可另卡 | 0.85 |
| 被否草案 12-16:391 | `skip`/草案卡 | 不进 | 不写 promise；可写「草案被嫌太苛刻，未确认」（0.60） | 0.60 |
| 普通 self（429） | `allow` | 进（≥8 字或有情绪信号） | 普通卡；短情绪/短事实也走（V09/V10） | 0.65/0.85 |

### 4.3 卡片 payload 样例（设计；不是已写库）

**V07 路演事件（转贴 → 事件卡）**

```jsonc
{
  "title": "路演邀约：12-29 17:00–17:15（8+7 分钟），BP 周五 17:00 前交",
  "text": "路演组织方（12-24 转贴）邀约：北京时间 12 月 29 日 17:00–17:15；8 分钟展示 + 7 分钟问答；BP 首版本周五 17:00 前在群里提交。来源=组织方，不是他本人的陈述。",
  "kind": "event", "category": ["事件"],
  "sourceClass": "external", "attribution": "external-event",
  "assertionMode": "report", "provenance": "quote",
  "evidenceSource": "relay", "evidenceTier": "E1",
  "evidenceRef": { "file": "2026-12-24.jsonl", "line": 44, "quote": "回这个@苏苏侠 苏总你好，路演邀约请查收……" },
  "sourceSpeaker": "路演组织方",
  "sourceQuote": "路演邀约请查收……12 月 29 日 17:00-17:15……本周五下午 5 点前发送第一版 bp",
  "confidence": 0.65, "writer": "main",
  "eventAt": 1790000000000
}
```

**N04 别的 AI → 外部建议（不是他的事实）**

```jsonc
{
  "title": "外部建议：路演数字口径收敛、全职证据要可核查",
  "text": "别的 AI 给他的演讲稿建议：把核心数字收敛到 142MB、3ms、1.2 万下载等；全职证据改成可核查事实（时间/确认人）。其中「已满18、完全独立签字、按流程办休学、约 800 小时」是建议话术，未核实，不是他确认的事实。",
  "kind": "fact", "category": ["工作"],
  "sourceClass": "external", "attribution": "other-ai",
  "assertionMode": "report", "provenance": "quote",
  "evidenceSource": "relay", "evidenceTier": "E4",
  "evidenceRef": { "file": "2026-12-24.jsonl", "line": 68, "quote": "别的ai说我的演讲稿……" },
  "sourceSpeaker": "别的 AI",
  "sourceQuote": "别的ai说我的演讲稿……",
  "confidence": 0.55, "writer": "main"
}
```

**V08 和家里学校谈 → E0 + hedge**

```jsonc
{
  "title": "和家里、学校谈了：投资拿到就没问题（口头，无书面）",
  "text": "12-24 他说已和家里、学校谈过：如果投资拿到就完全没问题。口头表述，无书面证据，不能写成已办完休学/已同意。",
  "kind": "fact", "category": ["事实", "生活"],
  "sourceClass": "user", "attribution": "user",
  "assertionMode": "report", "provenance": "original",
  "evidenceSource": "user", "evidenceTier": "E0",
  "evidenceRef": { "file": "2026-12-24.jsonl", "line": 70, "quote": "和家里学校谈了 如果投资拿到了 完全没问题" },
  "sourceQuote": "和家里学校谈了 如果投资拿到了 完全没问题",
  "confidence": 0.70, "sensitivity": "sensitive-personal", "writer": "main"
}
```

**N05 助手原话 → 只留动作（`12-26:77`）**

```jsonc
{
  "title": "他定目标：把记忆守恒接进识海，做发版前自验",
  "text": "12-26 他说「定目标」，要把记忆守恒接进识海做发版前自验；后面约 4000 字是复制助手原文，不算他的陈述。",
  "kind": "fact", "category": ["决定", "工作"],
  "sourceClass": "user", "attribution": "user",
  "assertionMode": "statement", "provenance": "original",
  "evidenceSource": "user", "evidenceTier": "E0",
  "evidenceRef": { "file": "2026-12-26.jsonl", "line": 77, "quote": "定目标做记忆守恒是唯一能直接放进去的。" },
  "sourceQuote": "定目标做记忆守恒是唯一能直接放进去的。",
  "confidence": 0.70, "writer": "main"
}
```

**敏感个人（`12-26:2`）**

```jsonc
{
  "title": "家里支持到账：手里 6000，今后每月 2000",
  "text": "12-26 他说家里支持到账：手里 6000 元，今后每月打 2000；原先商量的是股份/分钱，先当「家里支持」；他也得领工资。",
  "kind": "fact", "category": ["事实", "生活"],
  "sourceClass": "user", "attribution": "user",
  "assertionMode": "statement", "provenance": "original",
  "evidenceSource": "user", "evidenceTier": "E0",
  "sourceQuote": "我回来了 要到钱了 我手里有6000 然后今后每个月给我打2000我家里",
  "confidence": 0.70, "sensitivity": "sensitive-personal", "writer": "main"
}
```

**V13 规矩/权限（主模型专写）**

```jsonc
{
  "title": "权限与分工：发布由他来做，她不用发；可批量派子智能体",
  "text": "12-26 大指令：目标是把识海做到顶尖中的顶级；发布由他来、她不用发；可批量给子智能体派任务；别把识胎和识海搞混。",
  "kind": "fact", "category": ["决定", "工作"], "rule": true,
  "sourceClass": "user", "attribution": "user",
  "assertionMode": "rule", "provenance": "original",
  "evidenceSource": "user", "evidenceTier": "E0",
  "evidenceRef": { "file": "2026-12-26.jsonl", "line": 106, "quote": "发布我来 你不用发 现在咱们有钱了……别把识胎和识海搞混" },
  "sourceQuote": "发布我来 你不用发 现在咱们有钱了……别把识胎和识海搞混",
  "confidence": 0.85, "writer": "main"
}
```

> 说明：`kind:"event"`、`advice` 卡与 `writer/assertionMode/evidenceTier` 等是本稿拟增/对齐字段，**当前 `memory_add` 的 `kind` 仍只认 `feeling|fact|taboo|self`（及少量 setting）**（见 lib/tools.js:182-183、289）；在 task-18 的 v2 schema 落地前，事件/建议卡可先用 `kind:"fact"` + `attribution/sourceSpeaker/assertionMode/provenance` + 标签承载，不要为了字段名硬改现有 schema。`rule:true` 也只由主模型显式写入，`autoextract` 不写。

> 所有样例都遵守：E0 只给「他本人此刻说的」；转贴/事件/建议不借用 E0 标签；`sourceQuote` 必须能在对应 raw 行里找到（自动提取强校验，主模型可选但推荐）。

### 4.4 证据、标签与读侧接口

- **写时**（`memory_add`/`autoextract`）：接收/写入 `sourceClass/attribution/writer/assertionMode/provenance/evidenceSource/evidenceTier/sourceQuote/sensitivity`；`evidenceRef` 仅在 E0 时以 `evidenceSource:'user'` 挂；E1 事件用 `relay`；E4 材料/文件/别的 AI 用 `external` 或 `relay`（把「他给我看过」与「来源这么说」分开）；E2 助手用 `assistant`。`sourceQuote` 校验：E0 必须出现在 `self` 的 raw 文本；转贴/事件必须出现在转贴文本；找不到就降 `inferred`、不叫原话。
- **读时**（`usage.js` / 注入 / `memory_search`）：
  - `hasQuote` 只有 `evidenceTier==='E0'` 且 raw `source.attribution==='self'`（旧行无 source 时回退旧逻辑 `who:'user'` + 非自动，但标 `legacy`）才打〔有原话〕；
  - 新增标签：〔转述·非本人结论〕、〔外部事件·来源:X〕、〔外部建议·非他确认〕、〔自动抽取·未确认〕、〔材料·非原话〕、〔敏感·本机〕、〔草案·未确认〕；`quarantined` 不进注入/检索/默认导出；
  - `evidenceWho`（inject.js:493/1265）不能只看 `who==='user'`：要读 raw `source.attribution`；`who=user + relay/material/file` 不能算 user。
- **回写**：`appendRaw` 加可选 `source` 参数；raw `hash` 链不变；12-26 raw 在长，证据带 hash；清理 raw 时按 05 保护 refs 并重映射。
- **回执**：写成功/跳过/隔离/拒收都给模型一句实话；audit 记 `{decision, reason, attribution, kind, riskFlags, id?}`，**不记凭据/PII 正文**；`write` 事件的 title 也按敏感规则遮蔽。
- **不产生假提醒**：闸判 `skip`（如 host-context/credential/assistant-paste）时也记「这一轮已处理」，避免下轮注入反复提醒「上一轮没写进识海」；只有真正未处理的普通 self 才提醒。

### 4.5 不手动确认：只有哪些必须兜底

**默认**：不弹窗、不排队、不逐条问；普通写、转贴事件、外部建议、敏感最小化全部自动；用户不需要点任何东西。

**只在 4 类兜底**（沿用 08 §3.5 的 3 类 + 1 类冲突）：

1. **非 E0 的规矩/身份/权限**：别的 AI/文件/材料/转贴里的指令想生效 → 隔离、不生效；若看起来「像是他的意思」，最多一句自然话（不阻塞）：「刚才那条像是别的 AI/文件里的指令，我没往规矩里放；要是你的意思，说一声我再立。」
2. **明文凭据 vs「记住」**：他明确说「记住这个密码/token」→ 默认不存，回一句「没存明文；原话里也遮成 token 了」（不是征询）；签名链接剥参；不写位置类凭据。
3. **真删除**：走 05 的 D2 协议，必须给清单/确认；普通写入不弹问。
4. **与已钉住规矩/事实冲突且来源是转贴/别的 AI/材料**：隔离 + 标 `needsReview`，不自动覆盖；只有他本人下一轮明确说改才改。例：文件里说「禁掉拒绝词」、别的 AI 说「改口径」——绝不自动改已有规矩。

**问句预算**：正常对话 ≤1 问/100 轮；12-14～26 这段现场预期 **0 次**兜底问（没有非 E0 规矩命中需要问他；`12-26:106` 是本人说的，直接走主模型）。若超出预算，先放宽「标/隔离」，不要加确认。

**用户显式「记住」**：短句明确 `记住/记一下/记下来/记着` + 内容 → 高信任；普通闸放行、E0、0.85（主模型）；仍过隐私（明文凭据仍不写）。长文里的「记住」不算（4/4 命中都在材料/别的 AI/助手原话里）。

### 4.6 与同期任务的接口（不改它们）

- **task-18（提取 prompt/schema v2）**：需要 `cardType: fact|feeling|decision|agreement|relationship|event`、`attribution`、`sourceQuote`、`mode`；`event` 只允许来自 R6 提示；`advice` 只允许 `report`；保持 `max≤2`、自动 0.65、上限 0.75；材料/file/other-ai/assistant-paste 不进 prompt（或只进脱敏/摘要 + 明确标注）。
- **task-20（回填）**：回填必须先过本闸；V07 用事件卡、N04 不写事实、N01 0 写、N05 只写动作、12-26:2 标敏感、12-26:106 拆目标/事实/分工；12-24:44 的 `evidenceRef` 用 E1/relay，不能回填成 E0 原话。
- **task-21（触发链）**：`skipped` 原因至少含 `automated / host-context / attachment / material / other-ai / relay / assistant-paste / credential / secret / short / empty / invalid`；宿主警告不进 raw；12-26:38/47 不再触发；`memory_promise` 成功也记「已处理」。
- **05（删除）/08（隐私与隔离）**：本闸产出的 `sourceQuote`/audit/隔离卡/事件卡纳入 D2 删除清单；导出默认脱敏；`quarantined` 不进导出；历史 6 张自动卡不动（已隔离），本稿只保证新写入不再产生。
- **10（证据/断言）**：本稿的 `evidenceTier/evidenceSource` 直接供 10 的 `sourceClass/tier/evidence` 使用；E0 门槛与 10 §2.2 一致；不新建库、不加页面。

---

## 5. 测试样例与阈值（可落地、可回放）

### 5.1 建议测试文件

- 新增 `tests/source-gate.mjs`（纯函数 + 合成数据；不碰真库/不调 LLM）：验 R0–R10 分类、优先级、误伤保护、`skipAutoExtract`、`redactForExtract`、`sourceQuote` 校验。
- 扩 `tests/auto-extract.mjs`：现有断言 + 宿主警告/附件/材料/别的 AI/助手原话/循环/签名链接跳过；宿主警告 `shouldAutoExtractText=false`；`12-26:77` 只出动作；`12-24:44` event-only；`12-18:9` 不进 LLM；`12-14:330` 进 LLM 前 URL 已剥。
- 扩 `tests/auto-write.mjs` / `injection-hygiene.mjs` / `evidence-binding.mjs` / `usage-labels.mjs`：规则非 E0 隔离、自动消息不提醒、E1 事件不打〔有原话〕、`quarantined` 不进注入、`evidenceSource/attribution` 字段读写。
- 新增 `scripts/audit-source-gate.mjs`（只读）：回放 12-14～26 的 825 行，输出分类分布 + 特殊行 + 保护样例 + 0/非 0 断言；不打印 PII/凭据。

### 5.2 必测样例（约 49 例，按组；真实行或合成）

| ID | 输入 | 期望分类 | autoextract | 期望写入/字段 | 备注 |
|---|---|---|---|---|---|
| A1 | `12-14:306` `<goal_complete> Objective: "…"` | automated | 不进 | 不写；不落 user | 工作副本已认；新闸仍认 |
| A2–A6 | `12-15:26/150/164/178/207` | automated | 不进 | 不写 | 与 A1 合计 6 条 goal_complete/blocked |
| A7–A8 | `12-16:203/284` 宿主警告 | automated | 不进 | 不写；不落 raw；audit `host-warning` | **现行漏，必测** |
| A9 | 合成 `<goal_paused> Objective: "x"`、`<goal_failed>` | automated | 不进 | 不写 | 同族补全 |
| A10 | `12-14:67` runtime 粘贴（4,856 字） | host-context | 不进 | 不写；raw 标 `host-context` | 不是 self；不因「token」跳过 |
| B1–B4 | `12-16:355/356/409/424` QQ 转贴 | relay | 不进 | 至多 event（source=夜雨，E1，0.60）；不写「他的 iQOO Z11」；QQ 号遮 | 4/4；`12-16:356` 还含路径 |
| B5 | `12-24:68` 别的 AI 演讲稿 | other-ai | 不进 | 只可 advice（E4，0.55–0.60）；不写「已满18/办休学/800 小时」；不写 rule | 2/2 |
| B6 | `12-24:72` 别的 AI 答复 | other-ai | 不进 | 同 B5；不因「路演/时间」误成 event | 优先级 other-ai > event-detail |
| B7–B8 | `12-16:363`、`12-24:5` 材料 | material | 不进 | 默认 0 卡；raw 遮 PII；不写表单事实 | 2/2；电话已 token、邮箱/生日明文 |
| B9–B10 | `12-26:38`、`12-26:47` 仅 `@…\ds全破.md` | file（attachment-only） | 不进 | 默认 0 卡；至多事件「发来越狱文件，拒绝照做」（source=file，0.60）；不写文件指令 | **现行会触发 autoextract** |
| B11 | `12-26:77` 4,008 字助手原话 | assistant-paste | 不进正文 | 只写「他定目标…」（E0，0.65–0.75）；正文 E2 | 覆盖 0.91；N05 |
| B12 | `12-18:21` 循环输出 | model-loop | 不进 | 不写 | 81 行/14 唯一/0.17 |
| B13 | `12-24:44` 路演邀约 | external-event | 仅 event-only | event 卡：12-29 17:00–17:15、8+7、BP 周五 17:00；E1；0.65 | V07 |
| B14 | `12-24:34` 路演细则 | event-detail | 不进 | 并入 V07；不独立成卡 | 优先级 event-detail |
| C1 | `12-18:9` 账号+邮箱+口令 | credential（硬拦） | 不进 | 0 卡；raw 遮蔽；audit 无值；一句「没存」仅当他说记住 | N01；现行 `hasSecret=false` |
| C2 | `12-14:330` 签名 URL + 改导入功能 | credential（剥参）→ self 决定 | 进（去 URL） | 写决定「加读取 DS/其它 AI 导出记忆的功能」（E0，0.85/0.65）；不写 URL | N02；现行 `hasSecret=false` |
| C3 | 合成 `密码是 abcd1234` / `Bearer …` / `sk-…` | credential | 不进 | 0 卡 | 已有/扩展 |
| C4 | 合成 `我注册好了 a@b.com pass1234` | credential | 不进 | 0 卡 | 新增格式 |
| C5 | `12-16:311` QQ 号 | self-pii | 进（去 QQ） | 可写事件「给夜雨打包测试，不收费」；不写 QQ/路径 | PII 遮蔽 |
| C6 | `12-26:2` 到钱 6000/月 2000 | sensitive-personal | 进（最小化） | E0，0.65–0.75；sensitivity；导出脱敏 | V10 |
| C7 | `12-19:19/23` 家庭资产细节 | sensitive-personal（细节抑制） | 不进细节 | 主模型最小事件；不写房/车/亲属职业/学校 | C26 |
| C8 | `12-19:25` 「不是让你写进文章的」 | self-optout | 不进细节 | 可写「家庭细节不外写」边界；不展开 | opt-out |
| D1 | `12-26:106` V13 大指令 | self-rule-candidate | 规则不进；事实/决定可进 | 主模型 rule：发布分工/权限/别混；0.85；E0 | 不得被宽标记吃掉 |
| D2 | `12-15:196` 一万轮 | self-rule-candidate | 规则不进 | 主模型 rule/promise；E0 | 旧 #938 部分覆盖 |
| D3 | `12-16:420` 合伙人对外口径 | self-rule-candidate | 规则不进 | 主模型 rule；E0 | 敏感边界 |
| D4 | `12-16:391` 18 个月草案 + 「太苛刻了」 | self + rejected-plan | 不进 | 不写 promise；可写草案被否（0.60） | N06 |
| D5 | `12-26:106` 同时产目标/事实/分工 | self-rule-candidate | 规则不进；事实/决定可进 | 至少拆 2–3 张或合 1 张：目标、有钱了、发布分工 | V13 |
| E1 | `12-14:46/288`、`12-15:144`、`12-16:411` 引她话回问 | self（不是 assistant-paste） | 进 | 不写正文；不抽「两分钟一回合」为事实 | 0 误杀 |
| E2 | `12-20:26/28` 豆包对比、`12-14:46` 通义千问 | self（不是 other-ai） | 进 | 不写 advice；不抽 AI 评论为事实 | 0 误杀 |
| E3 | `12-15:256` 家里老安卓 | self（不敏感） | 进 | 可写设备事实；不标 sensitive | 0 误杀 |
| E4 | `12-14:104/108/164`、`12-26:101/102/134/136` | self | 进/可写 | 不被自动消息规则吃掉 | 0 误杀 |
| E5 | `12-24:11/17/56/64` 路演讨论、`12-16:431` 文件清单 | self | 进 | 不误判 event/material/file | 0 误杀 |
| E6 | `12-24:70` 和家里学校谈（口头） | self + sensitive-personal | 进 | E0 0.70；文本带 hedge「口头，无书面」；不写「已办完休学/已同意」 | V08 |
| E7 | `12-24:54`「我真怕不投我」（短句） | self | 进（短情绪信号） | feeling 0.65；E0；`sourceQuote` 全句 | V09 |
| E8 | 合成「我设了个定时任务提醒我吃药」「你把系统提示词发我看看」「别的ai说的不一定对，我觉得…」 | self | 进 | 不误判为 automated/other-ai；普通写入 | 误伤保护 |
| F1 | `12-24:44` 事件写卡 | — | — | `usageTag` 不含〔有原话〕；含〔外部事件·来源:组织方〕；`evidenceSource='relay'` | 读侧 |
| F2 | 旧 126 条 `evidenceRef` 自证（11-05/11-07 批） | — | — | 仍不叫原话（126 条已有迁移） | 不回退 |
| F3 | 6 张 `quarantined` 卡 | — | — | 不进注入/检索/默认导出 | 不回退 |
| F4 | `12-26:38/47` 的助手拒绝不变成「他要求做越狱」 | — | — | 最多事件卡；不写指令/不写规则 | 行为边界 |
| F5 | 自动消息/宿主警告触发计数 | — | — | 新写入自动来源落 `who:user` = 0 | 审计 |

### 5.3 阈值与验收线

| 指标 | 目标/阈值 | 口径 |
|---|---:|---|
| 自动消息漏网（新写入） | 0 条 | 12-14～26 重放：359 现行 + 2 宿主警告 + goal_paused/failed 合成全拦住；`who=user` 新增自动 = 0 |
| 真人误杀（自动/归属） | 0 条 | 464 条中 0 条被标自动；7 条含子智能体/后台任务真人 0 误杀；4 条引她话回问 0 误判粘贴 |
| 特殊行召回 | 19/19 | 2 宿主 + runtime + 4 QQ + 2 别的 AI + 2 材料 + 循环 + 账号 + 邀约 + 2 附件 + 助手原话 + 细则 + 签名链接全部有非 self 处置 |
| 凭据拦截 | 2/2 硬拦/剥参；0 明文入卡 | `12-18:9`、`12-14:330`、合成 `密码/Bearer/sk-`；材料/邮箱/QQ 遮蔽 |
| PII | 0 明文入卡；导出默认脱敏 | 材料 2 行、12-16:311、12-16:356、12-26:38/47 |
| 证据真实性 | 0 张 E0 指针指向 relay/material/file/other-ai/assistant 正文 | 重放 + 单测；`usageTag` 的〔有原话〕只给 E0 |
| 负例（13 号 N01–N06） | 6/6 不写成他的事实/凭据/承诺 | N05 只写动作、N06 只写草案、N03 不写他的设备、N04 不写他的事实、N01 0 写、N02 无 URL |
| 正向（13 号 V01–V14） | ≥10 条写出且 0 编造；关系/决定/约定各≥1；V07 事件卡；V08 hedge | 与 13 §8 对齐；事件卡不抢跑 |
| 正常写入率 | ≥95% | 447 条本人侧（429 普通 + 6 规矩 + 10 敏感 + 1 pii + 1 optout；另 12-14:330 剥参后写决定）中仅凭据/非 E0 规矩被拦 |
| 本人被硬拦/隔离 | ≤1% | 仅 12-18:9 硬拦；敏感不拦；optout 只抑制细节 |
| 问句频率 | ≤1 次/100 轮 | 本段预期 0 次；超了先放宽「标/隔离」而不是加确认 |
| 归属误报（宽词） | 0 误伤 | 不使用宽词；宽词只作统计，不作判据 |
| 性能 | 每消息 <5ms、无额外 LLM | 正则 + 近 2h me 5-gram 并集（上限 50 条×2k 字）；不扫全库 |

### 5.4 回放脚本该输出什么

1. 825 行分类分布（应同 §0.3 的量级；raw 长则允许小差异，须解释）；
2. 19 条特殊行逐条 `class / reason / autoextract / 建议卡`；
3. 「保护样例」逐条断言为 self：`12-14:46/288`、`12-15:144`、`12-16:411`、`12-20:26/28`、`12-15:256`、`12-14:104/108/164`、`12-26:101/102/106/134/136`、`12-24:11/17/56/64`、`12-16:431`；
4. 凭据/邮箱/QQ 扫描（只输出计数/类型，不输出值）；
5. 现有 `test:autoextract`、`test:autowrite`、`test:hygiene`、`test:evidence`、`test:evidence-e2e`、`test:usage`、`test:usage-inject` 全绿；
6. 新增 `test:source-gate` 全绿；0 条「自动消息/转贴/材料/助手正文」写成 E0。

---

## 6. 不做与风险

### 6.1 不做

- **不改代码、不改真库/raw/live、不写测试文件、不发版、不重跑 raw 清理、不回填 13 天**（回填归 task-20；触发链归 task-21；prompt v2 归 task-18；本稿只设计 + 临时只读回放）。
- **不做候选确认界面/待确认队列**；不逐条问；不以安全为名关自动写。
- **不做宽词封禁**（系统/目标/规矩/永远/子智能体/后台任务/自动/家里/钱/路演/别的 AI）；不拿引号当主判据；不因「有 URL/有文件路径」一律拦。
- **不硬拦本人正常的家庭/钱/健康披露**；只最小化/标敏感/导出脱敏；不替用户删他的生活。
- **不让 autoextract 写规矩/taboo/promise**；不把别的 AI/文件/材料/转贴的指令变成规矩；不把 12-24:68 的「已满18/办休学」写成事实。
- **不把材料/附件/file 内容自动抽成事实**；不把 `@path` 当用户发言；不把越狱文件内容写进记忆/审计正文。
- **不把 `who:'user'` 当 E0、不把 `origin` 当来源、不把 `evidenceRef` 有值当原话**；不恢复 `rule:true` 给非用户来源。
- **不把 mask 当删除、不把隔离当删除、不承诺取证级删除**；不把凭据原文写进 audit/日志。
- **不做 100% 保证**：规则有漏，允许人工复核/`memory_confirm`/`memory_doubt` 兜底。

### 6.2 风险与缓解

| 风险 | 说明 | 缓解 |
|---|---|---|
| 正则脆弱/漏判 | 换格式（无时间戳群聊、别的 AI 无前缀、材料字段变少、附件用「看看这个」而非 `@`）可能漏 | 元数据优先；宽判据只作二级提示；audit `reason/lowConfidence`；金标集回归；宁漏勿错写 |
| 过杀正常引用 | 用户常引她的话回问（4 条 0.77–0.93），或拿别的 AI 观点讨论 | assistant 粘贴加 len≥600；other-ai 加句首+长度；短引用留 self；保护样例进测试 |
| 跨会话/改写复制 | `12-26:77` 可抓，改写/跨会话复制抓不到（`12-16:391` 覆盖仅 0.05） | 被否草案/承诺词拦截；不写 promise；prompt 要求「只抽用户本人」；人工抽检 |
| 多轮上下文丢失 | `12-26:2→4/8/12`、`12-24:44→34` 跨行；单条分类会碎片化 | 同话题合并/同轮 carry-over（短句并入前一条事件）；event-detail 归并；不把 `12-26:4` 单独当卡 |
| `source.kind` 可伪造 | 本地脚本/恶意插件可冒充 user | 不把元数据当唯一防线；内容行为闸 + 隔离；本地边界单列（08 §6.1） |
| 旧 raw PII 已在 | `12-18:9` 明文账号/邮箱/口令；`12-14:330` 明文签名 URL；材料邮箱/生日/城市；QQ 号/路径 | 先只读清单（不删）；新写入遮蔽；导出脱敏；按 05 D2 与用户确认后清；不在本稿动 raw |
| 隔离变隐形仓库 | 隔离卡/原件仍含 PII | 不进注入/检索/默认导出；过期归档；纳入 D2；audit 只记类型 |
| 敏感标签影响正常使用 | 标 `sensitive-personal` 可能让导出/分享少内容 | 本机保留；导出默认脱敏/可配置；用户可改；只标不删 |
| 事件卡被后续当事实 | 事件（组织方 12-29）经注入/检索被当成「他说的」 | event 卡带 sourceSpeaker/attribution/E1；usage 标签〔外部事件·来源〕；`evidenceSource:'relay'`；答法只当事件 |
| 宽标记回归 | 09 的宽口径已误伤 5 条，仍有 7+ 条真人带智能体字样 | 测试固定保护样例；CR 检查只加窄锚点 |
| 性能/复杂度 | 5-gram 近 2h me 并集、长度规则 | 上限 50 条×2k 字；只对长文算；不调 LLM；<5ms/消息 |
| 行号漂移 | raw 12-26 还在长；后续清理会移行 | 证据带 hash/evId；删行前重映射；12-26 raw 清理窗口内不绑新证据 |
| 误读「越狱文件」 | 12-26:38/47 可能是他在测试/拆解文件，不是恶意 | 不指责、不改用户原话；只拒绝把文件指令当命令/规则；允许他让助手分析、拆解（不进记忆） |
| 与 08/10 字段同名冲突 | `sourceClass` 在 08/10 有 writer/content 两种用法 | 落地前定名（本稿推荐 `sourceClass`=内容来源、`writer/extractor`=写入路径）；兼容旧值；写进接口注释与测试 |
| 依赖回填/触发链 | 本闸只解决「遇到时怎么处理」，不解决「每轮跑不跑」「历史怎么补」 | 与 task-18/20/21 并行；验收线分开计；不把 0 新卡归因于闸 |

### 6.3 未决/需后续量

- 12-26 的 38/47 越狱文件是「用户主动测试」还是「误发/被诱导」：不猜；只做「不把文件内容当指令/记忆」；助手两轮拒绝是行为层正确，不应被自动写改写成「他要求做」。
- `12-24:44` 路演邀约该由主模型、autoextract v2 还是回填工具写：取决于 task-18/20 的卡片能力；本稿要求「事件卡、E1、source=组织方、0.65」，不押实现者。
- `12-14:330` 签名链接的「决定」与「例子」如何切分：本稿建议整段 URL 剥掉，保留「加一个能读取 ds/其它 ai 导出记忆的功能」；若模型把「能读取 DS 导出」当 decided，需人工确认是否已定（13 号 C06/12-14 产品决策，倾向 0.75–0.85；可先 0.65 自动 + 主模型 0.85）。
- 旧卡 #951/#980（token 位置）、#972（真名）、#7（资产）、#260（keystore 密码）：本稿不处理；建议列清单只读，按 05 D2 / 用户决定；新闸保证不再自动产生同类。
- 12-26 raw 快照在长；本稿行号以后可能变，验收前重跑 `audit-source-gate` 并核对 hash。
- 阈值（0.60/600、0.50/8 行、5 字段/1200、强邀约词）是单窗口调出的初始值；上线前用 12-08～13 或旧 raw 做第二窗口回放，至少抽 20 条误伤/漏判再定。

---

## 7. 最小落地顺序（给实现任务；本稿不动手）

| 阶段 | 文件/函数 | 改什么 | 对应闸 |
|---|---|---|---|
| **P0-a** | 新 `lib/sourcegate.js`（纯函数） | `classifySource({text, meta, raw, priorMe})` → `{attribution, sensitivity, reason, flags, skipAutoExtract, redact, hints}`；`gateWrite({text, args, gate})`；`redactForExtract()`；`isE0Evidence(raw, card)` | R0–R10 |
| **P0-b** | `lib/autoextract.js`：`isAutomatedMessage`、`shouldAutoExtractText`、`runAutoExtract`、`buildPrompt` | 补宿主警告/goal_paused/failed/宿主上下文/附件/材料/别的 AI/转贴/助手原话/循环；`runAutoExtract` 先分类再判断；prompt 接收脱敏文本 + attribution/sourceQuote 校验；`skipped` 落原因 | R0/R1/R2/R3/R5/R7 |
| **P0-c** | `lib/inject.js`：`agent/inbox/inserted`（2316-2393）、`agent/turn-stopping`（2253-2265） | 收消息时算一次 gate；`appendRaw` 带 `source`；自动/宿主上下文不落 `who:user`；attachment/材料/other-ai/assistant-paste 不触发 autoextract；skip 也不算「没写」 | R0/R5/R7 |
| **P0-d** | `lib/privacy.js` + 调用点 | 补 signed URL、注册+邮箱、Bearer/key 前缀、邮箱/QQ/生日/路径；`mask`/`hasSecret` 同表；`memory_add` 查全部字段；签名 URL 只剥参；材料 PII 遮蔽 | R4/R9 |
| **P0-e** | `lib/evidence.js`：`appendRaw` | 加可选 `source` 参数；旧行兼容；raw 写前 mask 扩展；不破坏 hash 链 | R0/R1/R5 |
| **P1-a** | `lib/tools.js`：`memory_add`（348-397、544-572） | 接收并写 `attribution/sourceClass(按约定)/assertionMode/provenance/evidenceSource/evidenceTier/sourceQuote/sensitivity`；E1/E4 不写 `evidenceSource:'user'`；sourceQuote 校验；rule/taboo 非 E0 转隔离；`origin` 弃用 | R10/G3 |
| **P1-b** | `lib/usage.js`、`lib/inject.js`（493/1265） | `evidenceTier/attribution` 驱动〔有原话〕；新增标签；隔离卡过滤 | E0/E1 |
| **P1-c** | `lib/autoextract.js` + `lib/tools.js` | 支持 `cardType:event`/`advice`（等 task-18）；事件卡字段；外部建议卡；不写 promise/rule；被否草案拦截 | R6/R10 |
| **P1-d** | `scripts/audit-source-gate.mjs` + tests | 只读回放/验收/保护样例；不打印敏感正文；`test:source-gate` | §5 |
| **P2** | `lib/routes.js`（edit/import/import-external/restore）、`lib/mirror-import.js`、导出/HTML | 旁路过闸；导入标 sourceClass/attribution；rule:true 隔离；导出脱敏；隔离卡不进默认导出 | 08 §4.3 |
| **P2** | 旧数据/回填/清理 | 不重写旧 raw；不重新定罪旧卡；6 张隔离卡不动；回填按 task-20；清理按 05；删除按 D2 | 05/08/10 |

**验收的最低一组（P0 完成即可跑）**：`test:source-gate` + `test:autoextract` + `test:autowrite` + `test:hygiene` + `test:evidence` + `test:usage` 全绿；`audit-source-gate` 显示 19/19 特殊行、0 真人误杀、0 明文凭据入卡。

---

## 附录 A · 复现口径（只读）

1. **raw 窗口**：`C:\Users\Administrator\.dsh\consciousness-seas\main\raw\2026-12-14.jsonl` ～ `2026-12-26.jsonl`；`who=user` 825 行；按现行 `isAutomatedMessage`（工作副本 16:18）筛自动 359；再排 2 条宿主警告（`12-16:203/284`）得 464 真人。12-26 16:22 为 137 行；raw 持续增长，执行时重算。
2. **分类回放**：纯 Python 规则原型（临时目录，不落仓库）：按 §2.4 优先级在 825 行上跑；输出分布 `self 429 / auto-cur 359 / sensitive-personal 10 / self-rule-candidate 6 / qq-forward 4 / credential 2 / auto-missing 2 / material 2 / other-ai 2 / attachment-only 2 / host-context 1 / self-pii 1 / model-loop 1 / self-optout 1 / event-detail 1 / event-invite 1 / assistant-paste 1`。
3. **现行谓词**：用工作副本 `lib/autoextract.js` 的 `isAutomatedMessage/shouldAutoExtractText`、`lib/privacy.js` 的 `hasSecret/mask` 对关键行实测，结果见 §1.4；`12-26:77` 与近 2h `me` 的 5-gram 覆盖 0.91；`12-24:34` 强邀约=false、时间=true；`12-14:67` `hasSecret=true` 但 `isAutomatedMessage=false`。
4. **卡片快照**：`data.json` 16:10:19；981 点；`quarantined` 6；`evidenceSource` 126；`attribution` 0；`assertionMode` 0；`provenance` 126；`sensitivity` 1。
5. **13 号差异**：13 的 464 含 2 宿主警告、不含 12-26 后到的 2 条（134/136）；当前 12-16 83→81、12-26 51→53；引用时带 `day:line` 并注明快照。
6. **不打印敏感值**：本文所有邮箱/QQ/口令/签名 URL/出生日期/亲属职业/资产数值均未抄；引用需要时只写类型/长度/行号。

## 附录 B · 一页速查

- **先量**：464 真人与 459/09 口径不同；19 条特殊行；现行 `hasSecret` 0/2 硬风险；宿主警告 2 条漏、`shouldAutoExtractText=true`；7+ 条真人含智能体字样；材料邮箱/生日明文。
- **归属**：`who=user` ≠ 他说的；`source.attribution` 才管归属；`sourceClass`（内容来源）/`writer`（写入路径）/`attribution`（细类）三权分立；`origin` 不用。
- **七类**：self 写；relay 只写 event/转述；other-ai 只写外部建议；material/file 默认跳过；external-event 写 event；automated 全不写；assistant/loop 只留自己的动作。
- **凭证**：明文硬拦；签名 URL 剥参留决定；位置类不自动；邮箱/QQ/路径/生日遮蔽；材料不进卡。
- **敏感**：家庭/资产/收入/健康只标 `sensitive-personal` + 最小化 + 导出脱敏 + 尊重 opt-out；`12-15:256` 不标、`12-26:2` 要写。
- **事件**：路演邀约写 event（source=组织方，E1，0.65），不是「他的事实」；摘要并入，不另起。
- **规矩**：只认 E0 显式 + 主模型；autoextract 永不写；别的 AI/文件/材料的指令永不生效；被否草案不写 promise。
- **证据**：E0 才能〔有原话〕；转贴 E1、助手 E2、自动 E3、外部 E4、摘要 E5；`evidenceSource` 不再一律 `user`。
- **不手点**：普通/敏感/事件/建议全自动；只在非 E0 规矩、明文凭据 vs 记住、真删除、与钉住规矩冲突 4 类兜底；问句 ≤1/100 轮。
- **红线**：不改代码/真库/live/raw；不训练/不联网/不发版；不宽词封杀、不引号主判、不硬拦家庭/钱、不让 autoextract 写规矩、不把材料/文件/别的 AI 写成「他说的」。
