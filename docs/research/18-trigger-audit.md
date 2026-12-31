# 18 · 自动提取触发 / 生命周期审计（0.7.7 live）

> task-21 · 2026-12-26 · 只读审计
> 审计对象：2026-12-26 15:13–15:47 运行中的 0.7.7 live 自动提取链（`lib/autoextract.js` v1、`lib/inject.js` 的 turn-stopping / inbox、`lib/rawref.js`、`lib/autowrite.js`、audit / raw / 主会话 v4 事件日志）。
> 本轮未改代码、未改真库、未动 live、未清 raw、未发布、未调用真实 LLM；结论来自日志复算 + 静态读码 + 本地纯函数解析验证。
> 数据快照：事件期 raw 用备份 `raw-clean-2026-12-26.jsonl.1798270602983.bak`（2,285 行）；audit 读到 16:26；主会话日志 `session-15cb5f04-923b-48e9-b67b-86baa8610e77/session.v4.jsonl.zstd`；inject 日志；上线记录 / 自动写 / 13 号报告。
> **版本变动声明**：审计开始时（16:17）live 与工作副本的 `autoextract.js` 是 v1（8,227 B / 15:37:45）；16:18–16:21 工作副本与 live 被同步为 v2（11,201 B，含空输出重试、对象解析、开始即抓 evidence、置信 0.65 等），16:27:58 又接入 `writegate.js` 扩到 11,704 B（归属/敏感闸）。第 1–5 节的事实全部属于 v1 运行期；v2 只在 §6.1 作为「已落但未验」记录，触发身份 / 跨代去重 / 挂载失败路径在 16:27 版仍未改。

---

## 0. 一页结论

1. **「8 个真人消息跑了 8 次」不成立。** 15:13–15:47 确实有 8 条真人消息、也确实有 8 条 `auto-extract` 审计，但两者不是一一对应：8 次里 **3 次**是 goal_round 触发、**2 次**是同一回合对一条 Background 子智能体通知双跑、只有 **3 次**（15:42:06、15:43:15、15:46:46）真正用了真人原话。8 条真人消息中，最重要的 15:30:50 大指令（13 号报告的 i459）**从未进入提取器**：它所在回合跑了 3.5 分钟，期间进来 5 条 Background 通知，回合结束时 `lastText` 已经是最后一条通知（15:33:20 temporal）。
2. **15:34:26 的双跑不是多会话，也不是重启，是热重载把监听叠了三代。** 15:12:48 进程重启后 1 代；15:13:50 热重载 +1；15:15:56 热重载 +1；15:34:25 的 raw `me` 恰好 3 份，证明 3 套 turn-stopping 都在跑。新代（15:15:56，带过滤）的过滤表还没有 `Background subagent`，旧代（15:12:48 / 15:13:50，无过滤）本就不认过滤，于是 15:34 跑出两份。15:16:59、15:18:54 在过滤上线后仍各跑 1 次，正是旧监听没清的直接证据。
3. **更早的 14:59–15:12 才是真正的大头：挂载失败导致每 4 秒重绑一次监听。** prompt context 报 `already registered` 时，`mountFor` 在 `sp.context()` 抛错前已经把 5 个监听绑好，`mounted` 又没记上，于是 tick 每 4 秒重来：1,155 条 `inject-agent-err`，raw 备份 2,285 行里 1,083 行是 goal_round、同一条 `me` 最多被写 364 遍。这一段运行时进程里还是旧代码（autoextract 还没被加载），所以它没直接造成 auto-extract 双跑；但机制没有消失，今天仍在代码里。
4. **15:23 没触发的答案不是「落在热重载窗口」。** 15:23:47 的回合（turn 2741）在 15:30:14 以 `aborted: user` 结束，38 条 assistant 消息全是 reasoning/tool-call，**没有一条带正文文本**。turn-stopping 处理器先找最后一条 assistant 文本，`if (!reply) return`（`inject.js:2237`），所以连 `me` 都没写，更不会触发提取。且该回合最后一条 inbox 是 15:29:50 的 Background delete 通知，即使有回复，`lastText` 也不是 [458]。
5. **rawLen=0 / 220 / 37 三种都是静默，且 audit 不足以复盘。** 8 次全部记成 `n=0, ok:true`，没有 `auto-extract-write`、没有 `auto-extract-err` / `auto-extract-llm-err`。`rawLen=220` 在 v1 解析器下最可能是对象 JSON（v1 只接受数组；实测 `{"memories":[...]}` 会返回 0）或带 `[]` 的说明/坏 JSON；`rawLen=0` 可能是空输出、只有 reasoning 没有 text、或 finish error 未被检查；`rawLen=37` 可能是单对象/说明文字。**三种都没有留原文，无法区分「没料」和「失败」**。v2 的「对象解析 + 空输出重试」方向对，但无法回放验证那两次原文，且仍未记 finish/reason/原文摘录。
6. **rawref 在 v1 是写入时才取，确实可能被提取期间的新消息覆盖。** v1 `writeCandidates → memory_add` 直到 LLM 返回后才 `userRawRefOf(sid)`；本次 8 次耗时 0.60–4.36 秒（超时上限 20 秒），窗口内下一条真人消息间隔 ≥15 秒，**没有实际撞上**；但 15:34 如果模型抽出候选，证据指针会挂到 15:33:20 的 Background 通知 raw 行，而不是 [459] 或任何真人原话。v2 改成 `runAutoExtract` 开始就抓 ref 并显式传入 `memory_add`，修掉了「调用期间被覆盖」；但仍未校验 ref.quote 与 userText 是否同一句，且抓取点在回合结束、不在真人消息入箱时。
7. **当前是「回合级触发」，不是「消息级触发」。** `turn-stopping` 用的是 `lastText`（最后一条 inbox 消息），不是「这一轮属于哪条人类消息」。后果：aborted 回合丢消息（15:22、15:23、15:41:13）、长回合被自动通知顶掉（15:30）、自动回合复用旧的 lastText（v2 仍在）、重启后第一条消息因监听挂载晚于入箱而被漏掉（两次 `cql` 都没进 raw/lastText）。
8. **成本不是主要矛盾。** 34 分钟窗口：16 个回合、11 个完成且回包、8 次提取、每次 0.6–4.4 秒、不阻塞用户；真正贵的是「错写、错挂证据、双跑」。按消息级只跑一次，同样窗口约 4–5 次；每轮必跑约 11 次；每步必跑（250 条 assistant 消息 / 40 分钟）不可取；13 天历史回填约 450–464 次 LLM 调用（~0.5–1M 输入 token 量级），必须离线、有预算、人工过目，不能当 live 行为重放。
9. **本窗口 0 张新卡，0 次自动写成功。** 主会话整个窗口 `memory_*` 工具调用 0 次；audit 无 `auto-extract-write`。因此证据指针、去重闸、改口、写库在自动提取线上**没有 live 实证**，只有假 LLM 单测；评价「抽得准不准」现在连样本都没有。
10. **修复顺序**：先修监听生命周期（挂载失败回滚 + 不重试 + 跨代共享去重）止双跑；再改触发身份（按 `source.kind` + 真人消息 id/ref，一条消息一次；goal/BG/Agent 不跑；aborted 与短句有明确 skip 审计）；再补证据抓取校验与失败可观测（sid/ref/attempts/finish/reason/raw 摘录、空/解析失败重试一次、finish error 不算 ok）；最后才是离线回填与真实 LLM 验收。v2 已经把解析/空重试/证据早抓做了一部分，但**触发身份、跨代去重、挂载失败路径这三件事没修**。

---

## 1. 时间线：每次 auto-extract 对应哪条消息 / 哪个回合 / 主模型是否写

### 1.1 判定口径与数据

- **真人消息**：主会话里 `source.kind = "user"` 的入箱消息；按 13 号报告编号 i457–i464（不含两次 `cql` 重启指令；`cql` 也是 user 消息，但 3 字）。QQ 桥的消息是 `source.kind = "qq"`，同样算真人渠道（本轮窗口内无 QQ）。
- **自动消息**：DSH 在会话事件里给了明确的 source（不再依赖开头正则）：
  - `goal`（goal_round / goal_complete 等）；
  - `subagent-settled`（Background subagent 完成通知）；
  - `runtime-context` / `time-context`（system-reminder 快照）。
- **回合**：主会话 `turn/start → turn/end`；`aborted: user` 表示被用户/新消息打断。主会话 15:13–15:47 共 **16 个回合**（2735–2750）：11 个 completed、5 个 aborted。
- **auto-extract 对应回合**：取「完成时间之前最后一个结束的回合」并核对 `turn/end` 时间与下一回合结束时间；窗口内 8 次全部能唯一落到回合。audit 本身**不记 sid、不记 userText、不记 turn、不记事件 id**，映射靠主会话事件日志 + inject 日志还原。
- **主模型是否写**：扫主会话全部 `tool/call`，15:10–16:20 内 `memory_add` / `memory_promise` / `memory_confirm` / `memory_doubt` / `memory_date` 共 **0 次**；子会话同样 0 次。所以 8 次触发前 `wroteThisTurn(sid)` 全是 false。
- **时间来源**：raw/主会话时间戳均为本地（Asia/Shanghai）；audit 时间由 `t` 毫秒换算。

> 事件期 raw 已被 15:36 的清理任务改写过；本文的 raw 行号优先用清理前备份（2,285 行），当前 raw 只用于核对真人行仍在。当前 raw 中 i457–i464 位于第 101、102、106、115、116、118、120、122 行。

### 1.2 主会话回合表（15:13–15:47；含 15:36 重启前后）

| turn | 起 → 止 | 结束 | 该回合入箱（最后一条 / 关键） | assistant 终稿 | 主模型写 | auto-extract |
|---:|---|---|---|---|---|---|
| 2735 | 15:13:00.279 → 15:13:14.254 | completed | `user` cql（3 字；15:13:00.616，**监听挂载晚 334ms，漏收**） | 有 | 无 | 无（3 字 <12） |
| 2736 | 15:13:14.300 → 15:14:54.056 | completed | `goal`（15:13:15.678） | 有 | 无 | **#1** 15:14:58.117 `rawLen=37` |
| 2737 | 15:14:54.129 → 15:16:56.882 | completed | `goal`（15:14:55.498） | 有 | 无 | **#2** 15:16:59.472 `rawLen=2` |
| 2738 | 15:16:56.970 → 15:18:51.045 | completed | `goal`（15:16:58.406） | 有 | 无 | **#3** 15:18:54.101 `rawLen=220` |
| 2739 | 15:18:51.137 → 15:22:11.589 | aborted/user | `goal`（15:18:52.006） | **无** | 无 | 无 |
| 2740 | 15:22:20.552 → 15:23:36.345 | aborted/user | `user` i457「子智能体可以派很多应该」（11 字） | **无** | 无 | 无（aborted 无回包；且 <12） |
| 2741 | 15:23:47.855 → 15:30:14.467 | aborted/user | `user` i458 + delete/assertion/uncertainty/delete 等子代理通知；**最后 inbox = 15:29:50 `Background subagent delete`** | **无**（38 条 assistant 全无 text） | 无 | 无（aborted 无回包；即使有回包也不是 i458） |
| 2742 | 15:30:50.622 → 15:34:25.173 | completed | `user` i459（168 字，15:30:51.472）→ 5 条 `subagent-settled`（utility/reflection/safety/scale/temporal）；**最后 inbox = 15:33:20 temporal** | 有 | 无 | **#4/#5** 15:34:26.702/.704 `rawLen=2 ×2` |
| 2743 | 15:34:25.265 → 15:36:08.229 | aborted/user | `goal`（15:34:26.056，Round 253） | **无** | 无 | 无 |
| 2744 | 15:36:32.211 → 15:37:06.218 | completed | `user` cql（3 字；15:36:32.494，**监听挂载晚 676ms，漏收**） | 有 | 无 | 无（3 字；lastText 空） |
| 2745 | 15:37:06.242 → 15:40:52.021 | completed | `goal`（15:37:06.308，15:37:06 记 `inbox-skip-auto`） | 有 | 无 | 无（lastText 空） |
| 2746 | 15:41:13.983 → 15:41:15.911 | aborted/user | `user` i460「我这目标为啥不仅限了」（10 字） | **无** | 无 | 无（aborted；且 <12） |
| 2747 | 15:41:21.610 → 15:41:30.538 | completed | `user` i461「我这目标为啥不进行了」（10 字） | 有 | 无 | 无（<12） |
| 2748 | 15:41:44.206 → 15:42:06.122 | completed | `user` i462「但是目标发不出去 我点了开始」（14 字） | 有 | 无 | **#6** 15:42:06.745 `rawLen=2` |
| 2749 | 15:42:37.254 → 15:43:10.902 | completed | `user` i463「你觉得你还需要深度研究东西吗 我觉得这个没那么简单 记忆这方面」（31 字） | 有 | 无 | **#7** 15:43:15.265 `rawLen=0` |
| 2750 | 15:43:37.217 → 15:46:46.359 | completed | `user` i464「那我先不管你了 你自己干活吧」（14 字） | 有 | 无 | **#8** 15:46:46.961 `rawLen=2` |
| 2751 | 15:47:39.611 → 16:01:07.439 | completed | `subagent-settled`（ask-policy）等；期间 15:48:41 / 16:00:03 / 16:01:55 多次热重载 | 有 | 无 | 无（16:00:03 新实例 lastText 为空；旧监听已清） |

> 2751 在 15:47 窗口之外，列在这里是为了说明「第 9 个完成回合为什么没再跑」：15:48:41 / 16:00:03 热重载重置了新实例的 `lastText`，16:01:07 结束时 `lastText` 为空；如果旧监听没清，i464 会在这个回合被再次复用。**没有出现，说明 15:48 这一版的监听清理是生效的。**

### 1.3 8 次 auto-extract 逐条对应

延迟 = audit 完成时间 − 所属回合 `turn/end` 时间。

| # | audit 15:xx | 延迟 | 所属 turn | 触发时最后 inbox（v1 实际 userText） | 输入性质 | rawLen | n | 结果 |
|---:|---|---:|---:|---|---|---:|---:|---|
| 1 | 15:14:58.117 | 4.061s | 2736 (GOAL) | `goal` 15:13:15.678 | 自动消息 | 37 | 0 | 解析 0 |
| 2 | 15:16:59.472 | 2.590s | 2737 (GOAL) | `goal` 15:14:55.498 | 自动消息 | 2 | 0 | 干净 `[]` |
| 3 | 15:18:54.101 | 3.056s | 2738 (GOAL) | `goal` 15:16:58.406 | 自动消息 | 220 | 0 | 解析 0 |
| 4 | 15:34:26.702 | 1.529s | 2742 (HUMAN i459) | **`subagent-settled` temporal 15:33:20.345**（不是 i459） | 自动消息（过滤缺口） | 2 | 0 | 干净 `[]` |
| 5 | 15:34:26.704 | 1.529s | 2742（同上） | 同上 | 同上（双跑） | 2 | 0 | 干净 `[]` |
| 6 | 15:42:06.745 | 0.623s | 2748 (HUMAN i462) | `user` i462（15:41:45.056） | 真人 | 2 | 0 | 干净 `[]` |
| 7 | 15:43:15.265 | 4.363s | 2749 (HUMAN i463) | `user` i463（15:42:38.091） | 真人 | 0 | 0 | 空输出 |
| 8 | 15:46:46.961 | 0.602s | 2750 (HUMAN i464) | `user` i464（15:43:37.980） | 真人 | 2 | 0 | 干净 `[]` |

口径说明：
- 时间线证明 #1–#3 是 goal_round、#4/#5 是 Background 通知、#6–#8 是真人：见 §1.2 的 `turn/end` 和每回合入箱顺序。audit 自身不含输入指纹，**这是用会话事件 + raw 三份副本共同还原的**：15:33:20 的 Background temporal 在 raw 里也是 3 份，说明当时三代 listener 的 `inbox/inserted` 都收到了它，`lastText` 都应是它，而不是更早的 i459。
- `system-reminder` 不经过 `agent/inbox/inserted`：15:36 后 `isAutomatedMessage` 会匹配 system-reminder，若它走 inbox，应该出现大量 `inbox-skip-auto`；15:13–15:47 实际只有 15:37:06 一条（goal_round），15:47:39 的一条是 Background。因此「最后 inbox」判定成立。
- 15:42:06 / 15:43:15 / 15:46:46 三次提取前，turn 2748/2749/2750 没有混入 Background 通知，所以 `lastText` 就是对应真人消息。

### 1.4 8 条真人消息的落点（13 号报告 i457–i464）

| 编号 | 时间 | 原话（节选，长度） | 字数 | turn | 结束 | auto-extract | 落点说明 |
|---|---|---|---:|---:|---|---|---|
| i457 | 15:22:20 | 子智能体可以派很多应该 | 11 | 2740 | aborted/user | 无 | 无回包被 `if (!reply) return` 挡；且 <12 |
| i458 | 15:23:47 | 这个智能体团队协作 你也可以发挥起来 | 18 | 2741 | aborted/user | 无 | 6m27s 后 aborted；38 条 assistant 无 text；即使有回包，最后 inbox 是 15:29:50 Background delete |
| i459 | 15:30:50 | 把识海做成顶尖中的顶级…别把识胎和识海搞混 | 168 | 2742 | completed | 2 次（15:34:26 ×2） | **两次输入都是 15:33:20 Background temporal，不是 i459**；i459 没被任何提取看到 |
| i460 | 15:41:13 | 我这目标为啥不仅限了 | 10 | 2746 | aborted/user | 无 | 无回包；且 <12 |
| i461 | 15:41:21 | 我这目标为啥不进行了 | 10 | 2747 | completed | 无 | 回合正常，但 v1 门槛 ≥12 字 |
| i462 | 15:41:44 | 但是目标发不出去 我点了开始 | 14 | 2748 | completed | 1 次（15:42:06） | 唯一输入是它；返回 `[]` |
| i463 | 15:42:37 | 你觉得你还需要深度研究东西吗 我觉得这个没那么简单 记忆这方面 | 31 | 2749 | completed | 1 次（15:43:15） | 唯一输入是它；`rawLen=0` |
| i464 | 15:43:37 | 那我先不管你了 你自己干活吧 | 14 | 2750 | completed | 1 次（15:46:46） | 唯一输入是它；返回 `[]` |

**对账：**

- 8 条真人 → **3 条**带自己的原话进过提取器（i462/i463/i464）；**1 条**（i459）所属回合跑了 2 次但输入是自动通知；**3 条**（i457/i458/i460）随 aborted 回合丢失；**1 条**（i461）因 10 字 <12 被长度门槛挡下。
- 8 次 auto-extract → **3 次** goal_round + **2 次** Background（同一回合双跑）+ **3 次** 真人。
- 两次 `cql`（15:13:00、15:36:32）是 user 消息，但监听在入箱之后才挂上（15:13:00.950、15:36:33.170），因此 raw 无 cql 行、lastText 也未设置；它们也不触发提取（3 字）。**重启后第一条用户消息会被漏收**，这是独立于自动提取的一个挂载时序缺口。

### 1.5 四个具体疑点

#### （a）15:23 为什么没触发

13 号报告写「可能落在热重载/监听窗口」。本次查到时间线不支持这个猜测：

- 15:23:47.855 开始 turn 2741；此前最后一次插件加载是 15:15:56 热重载，下一次是 15:36:20 重启；中间**没有**热重载/重启。
- 该回合到 15:30:14.467 以 `aborted: user` 结束，`asst=38`，但 `nonempty=0`（38 条全是 reasoning 或 tool-call，没有正文）。
- `inject.js:2224–2237` 的处理顺序：先找最后一条带正文的 assistant 消息，`if (!reply) return`；之后才写 `me`、`markUnwrittenIfNeeded`、`runAutoExtract`。所以它连 raw `me` 都没有，不可能触发。
- 即使不 abort：该回合 15:29:50 最后一条 inbox 是 `Background subagent delete`，i458 早已被顶掉。
- 结论：**不是监听没挂/重载窗口，是「aborted 无正文 → hook 提前 return」+「长回合被自动通知覆盖」双重原因。**

#### （b）15:34 为什么同回合两次

见 §2 的完整推导。这里只放结论：**3 套 listener（15:12:48 / 15:13:50 / 15:15:56）在跑；15:34 是旧无过滤代与 15:15:56 新过滤代各跑一份；不是多会话、不是重启、不是单代 turn-stopping 触发两次。** 两次输入按代码与 raw ×3 推断都是 15:33:20 的 Background temporal，不是 i459。

#### （c）rawLen=0（15:43:15，i463）

- 该次是 8 次里延迟最长（4.363s）的一次；v1 `collectText` 只累加 `type === 'text-delta'` 的 `ch.text`，最后 `raw=''`，`parseCandidates('')` 返回 `[]`，audit 记 `n=0, ok:true, rawLen=0`，没有 `auto-extract-llm-err`。
- 三种可能无法从现有日志区分：
  1. 模型只流了 reasoning / thinking 块，没有可见 text（提取调用 `maxTokens: 600`、未传 `reasoningEffort`；主会话配置是 `deepseek-flash, reasoningEffort: max, maxTokens: 256000`，如果 provider 默认带推理，600 token 可能被推理吃光）；
  2. 流以 `finish` error 结束——`collectText` 不检查 `finish` chunk，只可能得到空/半截文本，仍记 `ok:true`；
  3. 模型确实返回空字符串（概率低）。
- 这直接推翻「`n=0` 等于没料」的读法：这是一次**已知的 worth 消息（i463，13 号报告判关系类）**，被静默当成「0 条」。
- 当前 v2 加了「空输出补问一次」，但如果两次都 reasoning-only，仍会 `n=0, ok:true`（只多记 `attempts`）。**需要实测 finish/chunk 类型，不能只靠重试。**

#### （d）rawLen=220 解析 0（15:18:54，turn 2738）

- 该次是 goal_round 回合，不是真人；本身就不该跑。220 字原文没有留存。
- v1 `parseCandidates` 行为（已用纯函数复算）：
  - 直接 `JSON.parse` 成功且是数组 → 逐项收；对象（如 `{"memories":[...]}`）→ `!Array.isArray` → **直接返回 []**，不会进 `[`…`]` 兜底（兜底只在 `JSON.parse` 抛错时）；
  - 数组项 `text` 为空/少于 4 字 → 丢；
  - 截断 JSON、数组项是字符串、纯说明文字、带 `[]` 的说明 → 0 或按 `[]` 返回 0；
  - 本地复算：`{"memories":[{"title":"x","text":"这是事实内容"}]}` → 0；`[{"title":"x","text":"短"}]` → 0；`[{"title":"x","text":"这是"` → 0；`["a","b"]` → 0。
- 因此 220 最可能是对象包装（`{"memories":[...]}` / 单条对象）、带说明的 JSON 或坏 JSON；**无法排除 `[]` 加 218 字说明**。v2 现在认对象/单条对象，方向对；但「220 字符就是对象包装」没有原文证据，只是最合理的猜测。
- 同样，rawLen=37 的 #1 也可能是单对象/说明/带 `[]` 的说明；不能仅凭 `n=0, rawLen=37` 断言「自动提取链路已通且成功过滤了 goal_round」——链路通只被证明到「返回了 37 字符并写了一条 audit」，而那次是 **goal_round 触发的**，过滤当时还没上线（见 15:16:56 回复）。

---

## 2. 双跑来源：旧监听 / 新监听 / 多会话 / 热重载

### 2.1 结论

**15:34:26 的两次来自「热重载叠加了多代 agent 监听」；不是多会话、不是进程重启、不是单代事件重放。** 具体是：

- 15:12:48 重启 → 第 1 代 listener（A）；
- 15:13:50 热重载 → 第 2 代（B）；旧 prompt context 被生命周期卸掉，但 agent 监听没卸；
- 15:15:56 热重载 → 第 3 代（C）；同样留下 A+B；
- 15:34:25 回合 2742 结束：raw `me` 3 份（A/B/C 各写一遍），auto-extract 2 份；
- 15:36:20 重启清掉 A/B/C；15:38:31 起监听回收生效；15:48:41 之后 raw 仍单份。

### 2.2 监听代数与加载证据

audit 的 `inject-tick` 第一跳（`tick:1`）能区分「进程重启」与「热重载」：重启后 agent 列表还是空的（`n=0`），热重载时已有 agent（`n>0`）。

| 时间 | 事件 | tick1 `n` | 判定 | 后果 |
|---|---|---:|---|---|
| 14:59:05 | inject-mount / boot-1 | 3 | 热重载（旧 0.7.6 仍占 context） | 新实例挂载失败；每 4s 重试并重绑监听 |
| 14:59:40 | inject-mount / boot-1 | 3 | 热重载 | 第 2 个失败实例；与上一条形成 2 份/tick 重绑 |
| 15:12:48 | boot-0 / inject-mount | 0 | **进程重启**（turn 2734 15:12:27 aborted；cql 15:13:00 到达） | 清掉风暴；A 生效（1 套监听） |
| 15:13:50 | inject-mount | 1 | 热重载 | B 加入；A+B（raw `me` ×2） |
| 15:15:56 | inject-mount | 1 | 热重载（autoextract 过滤版） | C 加入；A+B+C（raw `me` ×3） |
| 15:36:20 | boot-0 / inject-mount | 0 | **进程重启**（turn 2743 15:36:08 aborted；cql 15:36:32 到达） | 清掉 A/B/C；D 生效 |
| 15:38:31 | inject-mount | 3 | 热重载 | 之后 raw `me` 单份（15:40:52 起） |
| 15:48:41 | inject-mount | 6 | 热重载 | 仍单份；15:45 lifecycle 单测 |
| 16:00:03 | inject-mount | 1 | 热重载 | 新实例 `lastText` 清空 |
| 16:01:55 / 16:10:27 / 16:11:05 | inject-mount | 4 / 3 / 2 | 热重载 | 单份 |
| 16:19:46 | inject-mount | 5 | 热重载（v2 同步后） | 超出事件窗口 |

对应 raw 副本数（备份）：

- 15:13:14 `me` ×1 → 仅 A；
- 15:14:54 `me` ×2 → A+B；
- 15:16:56 `me` ×3、15:18:51 `me` ×3、15:34:25 `me` ×3 → A+B+C；
- 15:37:06 起当前 raw 每条 `me` 1 份 → 重启后只有 D；
- 15:38:31 热重载后（15:40:52、15:42:06、15:43:10、15:46:46…）仍 1 份 → 监听回收在 15:38:31 这版已生效（或至少足以阻止 raw 重复）。

### 2.3 15:34 双跑：各假设的排除

| 假设 | 证据 | 判定 |
|---|---|---|
| 多会话（main + 子会话同时 run） | 子会话 8 个研究 agent 的 `turn/end`：assertion 15:28:21、uncertainty 15:29:18、delete 15:29:49、utility 15:31:22、reflection 15:31:44、safety 15:32:46、scale 15:32:57、temporal 15:33:19；下一批从 15:47:39 才开始。**15:34:25–27 无任何子会话结束**；主会话只有 turn 2742 在 15:34:25.173 结束。 | 排除 |
| 插件进程重启 | 15:34 前后最后一次加载是 15:15:56；下一次是 15:36:20。15:34:25 raw `me` ×3 正说明旧三代还在。 | 排除 |
| 单个 turn-stopping 事件被同一代处理两次 | 若同代重复处理，3 套监听会产生 6 份 `me`；实际 3 份。 | 排除 |
| 15:36 重启前「旧监听已清」 | 15:34 时尚未重启（15:36:20 才重启）。 | 排除 |
| 热重载叠加 + 过滤缺口 | 见下。 | **最一致** |

**双跑的最一致解释：**

1. **旧代 A/B 无过滤**：15:14:58 首跑时，过滤还没上线（15:16:56 回复才说补了过滤）。A/B 在 15:16:59、15:18:54 仍把 goal_round 当输入跑出事件，证明旧代确实没有被清掉。
2. **新代 C 有过滤，但只挡 goal_round/system-reminder/Objective/Round/Continue**：15:16:56 回复列的是这套；`Background subagent` / `Agent ... sent a message:` 是稍后（15:33 记录、15:36:20 重启后）才进 `isAutomatedMessage` 的。15:34 时 C 还不认 Background。
3. **15:34:25 的最后 inbox 是 15:33:20 的 Background temporal**；三套 listener 的 `inbox/inserted` 都收到它（raw 里同一 BG 文本 ×3），所以 A/B/C 的 `lastText` 都是它。A/B 无过滤 → 跑；C 不认识 Background → 也跑。
4. **为什么是 2 而不是 3**：15:16:59、15:18:54 同样是三套 listener，却只有 1 次 auto-extract。这说明「多套 listener」不是每套都独立跑一次——最可能是 A/B 加载的是同一份 `autoextract.js`（文件未变，模块实例/`RUNNING`/`LAST` 共享，同时刻只跑一个），C 因为 15:15:56 改了 `autoextract.js` 而另起了模块实例（有自己的 `RUNNING`/`LAST`），于是 15:34 = A/B 共享 1 次 + C 单独 1 次。**备选**：A 或 B 其中一代实际上没带上 auto-extract 代码（如 15:13:50 只重载了部分更新），也会得到 15:14–15:18 各 1 次、15:34 共 2 次的结果。
5. **无法再进一步证实的部分**：audit 没有 listener 代数、模块实例号、sid、userText 指纹；以上 4 是代码 + 计数 + 时间线的最一致推断，不是单条日志的直接证明。

### 2.4 更早的挂载失败风暴（14:59–15:12）：同一个病根的极端形态

- 15:12:48 重启之前，`inject-agent-err: prompt context "dsh-consciousness-memory" is already registered in this scope` 从 **14:59:05 持续到 15:12:28，共 1,155 条**（约每 4 秒 6 条：2 个失败实例 × 3 个会话）。
- 机制（`inject.js:2209–2218, 2424–2465, 2470–2495`）：
  1. `mountFor` 一开始就 `_bindAgent('agent/turn-stopping', …)`、`inbox/inserted`、`compaction/end`、`summary-error`、`request-error` 共 5 个监听；
  2. 最后才调 `sp.context(...)` 注册 prompt context；旧实例占着同名 context 时这里抛 `already registered`，被 catch 后 `return null`；
  3. `tick()` 里的 `mounted.set(sid, off)` 在 `mountFor` 返回后才执行——异常时根本没记录，4 秒后的下一 tick 再次 `mountFor`，又绑 5 个监听。
- 结果（备份 raw 2,285 行）：`user` 1,163 行、`me` 1,122 行；`goal_round` 开头 1,083 行；同人同文多出 **2,142 行**重复；单条 `me`（15:11:36–15:11:43 的「断言级改动在改口判定上生效了…」）重复 **364 次**（≈ 2 个失败实例 × 1 个 turn-stopping × 14:59–15:11 的约 179 个 tick ≈ 358，数量对得上）；单条 goal_round 文本重复 366 次。
- **为什么这段没有 auto-extract 双跑**：14:59 加载进内存的两代是 0.7.7 早期代码（或旧实例），**auto-extract 还没进 live**（15:08:55 回复说「自动提取、断言级、raw 锁、生命周期修复都已在 live 文件里，当前进程还没重启，当前窗口的注入和自动提取仍是旧进程代码」；15:12:48 重启才加载）。所以 15:11:43 turn 2733 结束、364 份 `me` 时，没有一条 auto-extract。**这不能证明机制无害：如果当时加载的是带 auto-extract 的代码，364 套监听里会有多套各自起 LLM。**
- 当时（15:16–15:34）的 `lifecycle.disposers` 只会在下一次 `mountAutoInject` 成功/重载时清理；在 prompt context 被旧实例长期占住、又没有新重载的 13 分钟里，disposer 集合只会越积越多。**截至 16:29 核对的 live `inject.js`（16:18:12）仍是先绑监听、后注册 context 的顺序**，所以这个漏洞还在：「already registered」时会再次每 4 秒叠监听，只是现在通常很快就重启/重载把旧 context 清掉，不容易重现。

### 2.5 多会话的另一个事实：子会话会挂监听、会写 main raw

- 多会话**不是** 15:34 双跑的来源；但子智能体会话（`session.header.origin="subagent", delegationDepth:1, parentSession=主会话`）确实被 `tick()` 当普通 agent 挂载了同一套 turn-stopping/inbox。
- 证据：子会话 turn 结束时，它们的收尾文本被写进了 main raw 的 `me`：15:28:21「task-2 完成…」、15:29:18「task-4 已完成…」、15:29:49「task-5 完成…」、15:31:22、15:31:44、15:32:46、15:32:57、15:33:19——时间与子会话 `turn/end` 一一对应，而主会话 turn 2741 当时没有非空 assistant 文本（aborted），不可能是主会话写的。
- 为什么子会话没有触发 auto-extract：它们的 `inject-agent` 挂载都晚于自己的 turn 开始（如 15:19:24 开始、15:19:25 挂载；15:22:33 开始、15:22:34 挂载；15:37:29 开始、15:37:30 挂载），所以子会话的初始任务 prompt 没进 `lastText`；`lastText` 一直为空 → 长度门槛不过。
- **残余风险**：continuable 子会话若收到 followup（`inbox/inserted` 在挂载之后到达），`lastText` 会被设置，turn-stopping 就可能以子会话 sid 触发 auto-extract；`seaOfSession(sid)` 未绑定则默认 `main`，会在主海写一条没有真人原话指针的自动记忆。当前窗口未发生，但 `mountFor` 没有按 `origin/delegationDepth` 过滤，属于设计缺口。

### 2.6 为什么 15:36 之后看起来干净

- 15:36:20 进程重启清掉 A/B/C；15:36:32 的 cql 虽然没进 raw，但至少 D 是唯一 listener。
- 15:38:31 热重载后 raw 仍单份（15:40:52 起）；15:48:41 热重载后仍单份，说明监听 disposer 生效。
- 15:37:06 起出现 `inbox-skip-auto`（goal_round 不再进 raw/lastText），15:42/15:43/15:46 三次只跑人类消息。
- 但 **15:40:52 的 turn 2745（goal 回合）没有触发**是因为 15:36:32 的 cql 漏收 + goal 被跳过 → `lastText` 为空；**15:48–16:01 的 turn 2751（BG 回合）没有触发**是因为 15:48:41/16:00:03 热重载重置了 `lastText`。这是「运气 + 重载清空」，不是「按消息消费」的正确性保证；v2 仍然没有消费标记。

---

## 3. rawref 证据指针：何时捕获、会不会被下一消息覆盖

### 3.1 v1 的真实路径（15:13–15:47）

1. `agent/inbox/inserted` 收到消息（15:36 重启前还没有自动消息跳过；15:36 后 goal/BG 被 inbox 先挡掉）：
   - `appendRaw(sea, 'user', txt)` → 返回 `{file, line, quote, at}`；
   - `rememberUserRawRef(sid, ref, sea)` 写入内存 `REFS[sid]`（`rawref.js:12–21`）；
   - `lastText.set(sid, txt)`。
2. 回合结束 → turn-stopping → `runAutoExtract({ctx, agent, sid, userText, reply, sea})`；
3. `runAutoExtract` 调 `extractMemories`（最多 20 秒超时）；
4. 只有解析出候选（`n>0`）才 `writeCandidates → memory_add`；
5. `memory_add` 在 **写入时** 才 `userRawRefOf(sid)`，若 `ref.sea === sea` 就挂 `evidenceRef`、`evidenceSource:'user'`（`tools.js:348–371`）。

因此 **v1 不是「提取开始捕获」**；从 turn-stopping 到写库的整个 LLM 耗时窗口（窗口内实测 0.60–4.36 秒；上限 20 秒）里，任何新进入 `inbox/inserted` 的消息都会刷新 `REFS[sid]`。

### 3.2 本次有没有被覆盖 / 为什么没爆

- 8 次提取的延迟：0.60–4.36 秒；同一会话下一条真人消息与上一次入箱的最小间隔在 15 秒量级（15:41:21→15:41:44 为 23 秒；15:41:44→15:42:37 为 53 秒；15:42:37→15:43:37 为 60 秒）。**窗口内没有真人消息在提取期间到达。**
- 但 15:13–15:36 期间，goal_round、Background 通知这类自动消息也会走 inbox、写 raw、刷新 `REFS`；15:34 的提取开始前，`REFS` 已经指向 15:33:20 的 Background temporal 行。若当时模型抽出候选，`memory_add` 会把这条自动通知当作「用户原话证据」挂上。
- 本次 8 次全 n=0、0 次 `auto-extract-write`，所以**没有实际写错证据**；这是「差一点」的潜伏 bug，不是已发生的污染。

### 3.3 v2 的变化与残余缺口

16:18 起的 v2 做了两件事：

- `runAutoExtract` 在调用模型前就 `ref = userRawRefOf(sid)`，并检查 `ref.sea === sea`；把 `ref` 作为 `evidenceRef` 传给 `writeCandidates`，`memory_add` 显式 `args.evidence` 优先；
- `memory_add` 的默认置信度由 0.8 降到 0.65。

这修掉了「模型调用期间被下一条消息覆盖」这一条。但仍有缺口：

1. **抓取点在 turn-stopping，不在真人消息入箱时**：如果 `lastText` 是旧的真人消息，而 `REFS` 已被后续消息/自动消息刷新，`userText` 与 `ref` 可能不是同一句。v2 不校验 `ref.quote` 与 `userText` 的前缀/相似度。
2. **没有「消息 → ref」的配对**：建议在 inbox 时就把 `{text, ref, sourceKind, msgId}` 记成 `lastHuman`，turn-stopping 取它；而不是 turn 结束再分别读 `lastText` 和 `REFS`。
3. **raw 清理/重写会让内存 ref 的行号失效**：15:36:43 的 raw 清理把 2,285 行压到 112 行并重映射了已有 `evidenceRef`；但 `rawref` 是纯内存、不落盘、不会被清理重映射。若在清理瞬间有提取在飞，ref 的 file/line 可能指向错行/空行（本次清理前正好重启，未发生）。
4. **rawref 永不主动清**：`clearUserRawRef` 在运行时代码里没有被调用（只有定义和测试在用）。主模型在后续 goal_round 回合调 `memory_add` 时，`userRawRefOf(sid)` 仍指向上一条真人消息；这与 auto-extract 无关，但会把「自动回合里写的卡」挂到旧原话上。自动提取若复用这条路径，也会继承。
5. **没有 who/source 校验**：v1 的 `tools.js` 只看 `ref.sea === sea`，不看被指行是不是 `who=user`、是不是自动消息。15:36 后 inbox 已把自动消息挡在 raw 外，正常路径不会再有自动行；但旧 raw、手工/异常路径仍可能。

### 3.4 最小修法（证据部分）

- 在 `inbox/inserted` 里，对 human 消息记录 `lastHuman = {text, ref, sourceKind, at, msgId}`；`runAutoExtract` 直接收 `human` 对象，不再在 turn 结束读全局 `rawref`。
- 写卡前校验：`ref.file/ref.line` 存在、`ref.quote` 与 `userText` 前 40 字至少一方包含另一方、`readRaw(sea, ref)` 的 `who === 'user'` 且非自动消息；不满足就不挂 `evidenceRef`（回退 `memory`）并写 `auto-extract-evidence-mismatch` 审计。
- 若用 raw 行号做幂等键，raw 清理后需同步迁移或改用消息 id；至少清理期间要停写/暂停提取。

---

## 4. 空输出 / 解析失败 / 超时 / 模型选择失败怎么处理

### 4.1 v1 行为（15:13–15:47 运行版）

| 场景 | v1 代码路径 | 审计/结果 | 本次窗口是否出现 |
|---|---|---|---|
| 模型正常回 `[]` | `collectText` 得 `"[]"`；`parseCandidates` 返回 `[]` | `auto-extract {n:0, ok:true, rawLen:2}`；无写 | 是（#2/#4/#5/#6/#8，5 次） |
| 模型回对象/坏 JSON/说明 | v1 只接受数组；对象直接 `return []`；坏 JSON 走 `[`…`]` 兜底再失败 | 同 `n=0, ok:true, rawLen:37/220`；无原文、无 parse 状态 | 是（#1 `37`、#3 `220`） |
| 模型回空文本 | `collectText` 得 `''`；`parseCandidates('')` → [] | `n=0, ok:true, rawLen:0`；无错误 | 是（#7） |
| `finish` 错误块 | `collectText` 不看 `finish`，只收 `text-delta`；空/半截文本也会当成功 | 若流不抛异常：`n=0, ok:true`；若抛：`auto-extract-llm-err` | 未单独观测到 |
| 超时（20s） | `Promise.race` reject `auto-extract timeout` → catch → `audit('auto-extract-llm-err')` → return [] | 只留 `llm-err`，无 `auto-extract`；不重试 | 否（最长 4.36s） |
| `llm.stream` 同步抛/异步 reject | catch → `auto-extract-llm-err` | 无 sid；不重试 | 否 |
| 无 `llm` 服务 | turn-stopping 里 `if (_llm)` 才调用；无服务则静默不调 | 无任何 audit | 否 |
| 缺模型选择 | `runAutoExtract` 返回 `{skipped:'no-llm'}`；无 audit | 与「没触发」不可区分 | 否 |
| selection 缺 provider/model | `extractMemories` 直接 return []；无 audit | 同上 | 否 |
| `agentDefaultModel.currentSelection()` 抛错 | 被 catch → selection 为空 → skipped:no-llm | 同上 | 否 |
| 写失败 | `writeCandidates` 逐条 try/catch，返回 `ok:false`；不抛；audit `auto-extract-write` 记 n/ok 数 | 窗口 0 次写，未观测 | 否 |

补充：
- `collectText` 的 `timeout` Promise 的 timer 没有 `clearTimeout`；流正常结束也会留一个最多 20 秒的 timer（进程常驻不致命，但纯函数/测试会吊住事件循环）。`chunks` 全量收集但未使用。
- `auto-extract` 审计字段只有 `n/ok/rawLen`；没有 sid、没有输入长度/来源、没有耗时、没有 attempts、没有 finish、没有原始输出摘录。因此「n=0」既可能是「没料」，也可能是「空输出」「JSON 格式不对」「对象包装」「事件输入是自动消息」。
- 8 次全 `n=0`；没有 `auto-extract-write`、没有 `auto-extract-err`、没有 `auto-extract-llm-err`。**不能据此说抽取质量差或好**——其中 5 次根本没喂真人话（3 goal + 2 BG），1 次是 worth 的 i463 空输出，2 次是 worth 的 i464/i462 正常回 `[]`，而 0.7.7 的 prompt 只让抽「事实/偏好」，本来就不收关系/决定（13 号报告已拆过口径）。

### 4.2 v2 已改（16:18–16:27 工作副本与 live，未验收）

- `shouldAutoExtractText`：≥8 字或含情绪/决定/关系信号；敏感串跳过；`<goal_complete>/<goal_blocked>` 归自动消息。
- 解析：接受 `{"memories":[...]}` / `items` / `candidates` / 单条对象；`kind` 的 emotion/decision 等映射；category 加「决定/里程碑/人物」。
- 空输出或解析失败**重试一次**；明确 `[]` 不重试；audit 加 `attempts`。
- 证据开始即抓、显式 `evidence`、置信 0.65。
- 这些修了「回 0 就丢」「对象 JSON 丢」的一部分；**仍未**：`finish` 检查、timeout/无模型审计、sid/ref/耗时/原文摘录、触发身份、跨代去重、挂载失败回滚。v2 的注释说「rawLen=220 解析 0 就是对象包装」——按 v1 实测，对象包装确实会 0，但 220 原文没留，不能坐实。

---

## 5. 只跑一次 vs 每轮必跑 vs 历史补跑：设计与成本

### 5.1 三种口径（先把「每轮」和「每步」分开）

- **当前 0.7.7**：回合级 + 主模型没写 + 最后一条 inbox 像人话（旧 ≥12；v2 ≥8 或信号）；不是每轮必跑，也不是消息级；aborted 不跑；无回填。
- **只跑一次（推荐口径）**：每条真人消息一个任务，按「消息 id / raw ref」幂等，只跑一次；可在回合结束时用该消息 + 本轮回复提取；空输出/解析失败允许有界重试（一次），但不要把「重试」当成第二次消息任务。goal/BG/Agent/system-reminder 永不触发。
- **每轮必跑**：每个 completed turn 都调一次（不管主模型写没写、不管谁触发的）。窗口 11 个 completed turn → 11 次（比现在 8 次多 3 次），但若不做 source/消息绑定，照样会漏 i459、在自动回合重复。若扩到 aborted 回合 → 16 次。
- **每步必跑**：主会话 40 分钟有 249 条 assistant/message（每回合平均 15 步），按步跑约 250 次/40 分钟，完全不可取；本文其余处「每轮」都指 turn 结束，不是 step。
- **历史补跑**：对 12-14～12-26 的 raw 做离线回填；不能混进 live 触发。

### 5.2 实测/估算成本

| 口径 | 15:13–15:47（34 分钟）次数 | 覆盖 | 估算 token / 延迟 | 风险 |
|---|---:|---|---|---|
| 当前 v1 | 8（其中 5 次自动输入、1 次双跑） | 真人文本 3 条；i459 漏 | 每次输入约 0.7–2.5k token（prompt 模板 ~0.5k 字 + 原话 ≤1600 + 回复 ≤1200 字；输出 ≤600 tokens）；8 次 <0.05M token 量级 | 错输入、双跑、静默失败 |
| 只跑一次（消息级，main 0 写） | 4（旧 ≥12：i459/i462/i463/i464）；v2 ≥8 为 5（加 i461） | 4–5 条真人文本；aborted 的 i457/i458/i460 仍不覆盖（除非另立策略） | 4–5 次，~0.01–0.03M token；延迟 0.6–4.4s/次，不阻塞 | 需要消息 id/ref 幂等、aborted 策略、空重试策略 |
| 每轮必跑（completed） | 11（含 2 次 cql + goal + 人类） | 若不绑消息，i459 仍可能漏；aborted 5 条仍漏 | 11 次，~1.4× 当前 | 自动回合/短指令浪费，仍不解决归属 |
| 每步必跑 | ~250（40 分钟） | 覆盖高但噪声大 | 约 30× 当前 | 不可接受 |
| 历史回填 12-14～12-26 | 464 条用户位 / 450 条本人侧 / 135 条 worth / 13 号报告 40 个记忆点 | 13 天全部；应先人工过目 | 450 次 ≈ 0.5–1M 输入 token（按 1–2k/次），顺序 30–60 分钟，可 2–4 并发；若只跑 135 worth ≈ 0.2–0.3M；40 个点最少 40 次 | 噪声/归属/证据行重映射/重复写；必须离线审阅 |

观察到的延迟与 token 细节：

- 8 次延迟：4.061、2.590、3.056、1.529、1.529、0.623、4.363、0.602 秒（平均 ≈2.29s），全部 fire-and-forget，回合结束已落盘，不阻塞用户；没有超时。
- 输入大时（i459 168 字 + 回复 1,493 字）约 2.3k 字符；`buildPrompt` 还带固定模板/格式说明；中文按 ~1 token/字保守估，单次输入约 1–2k token；输出上限 600 tokens。
- 主会话本身 40 分钟 250 条 assistant 消息、模型配置 maxTokens 256000；提取调用的 token 占比很小。**成本结论：只要不做每步/每轮无限重试，token 不是主要矛盾；主要矛盾是错触发、错证据和无法复盘。**

### 5.3 建议（设计层）

1. **默认只跑一次/消息**，触发源 = `source.kind ∈ {user, qq}` 的真人消息；记录 `{msgId, rawRef, text, at}`，按 `msgId` 或 `rawRef` 幂等。
2. **主模型写了就不跑** 保留为默认；但要把 `memory_promise` 也算「已处理」（见 §6.2），并明确「写了 1 条但还有未覆盖类别」要不要补（建议先不自动补，靠评测再定）。
3. **aborted 回合**：P0 至少留 skip 审计（`no-reply`）并保留 pending；P1 再决定「空回复也跑一次」还是「留到下一轮/离线回填」。不能继续静默丢失。
4. **空输出/解析失败**：一次有界重试；明确 `[]` 不重试；timeout/finish error 可重试一次或记失败等待离线；attempts 与原因写审计。
5. **失败可观测**：按消息记 trigger/skip/outcome 三种审计，至少能回答「这条消息为什么没跑/跑了什么输入/为什么 0」。
6. **历史补跑**：独立离线任务；输入是已筛的真人消息 + 人工过目清单（13 号报告的 40 个记忆点先做 P0 16 个）；先沙箱海，审过再写 main；不重放 goal/BG/转贴；带预算、幂等、dry-run、来源标签；不要直接在 live 进程里补跑。
7. **不把「每轮必跑」当默认**：它只提高调用数，不解决「回合→消息」归属；如果做，也必须是「每轮处理这一轮未处理的人类消息」，而不是「每轮都对 lastText 跑一次」。

---

## 6. 最小修复与测试

### 6.1 已落 v2（16:18–16:27，工作副本 + live；未在真实链路验收）

| 项 | 状态 | 对本审计问题的意义 |
|---|---|---|
| `shouldAutoExtractText`（≥8 或情绪/决定/关系信号；敏感串跳过） | 已改 | 修 i461（10 字）旧门槛漏；但会把 8–11 字的短状态句也送进提取；且不解决 lastText 错位 |
| 扩大 `isAutomatedMessage`（含 `<goal_complete>/<goal_blocked>`） | 已改 | 挡未来 goal_complete；但 Background 在事件期已通过 15:36 重启加载，15:34 仍挡不住旧代 |
| 对象 JSON / 单条对象解析 | 已改 | 可救 `{"memories":[...]}` 型；220 原文未留无法回放 |
| 空输出/解析失败补问一次；`[]` 不重试；audit `attempts` | 已改 | 方向对，但若两次都 reasoning-only 仍空；仍无 finish/reason/raw 摘录 |
| `runAutoExtract` 开始抓 `ref`，显式 `evidence` 传给 `memory_add`；置信 0.65 | 已改 | 修「调用期间 rawref 被覆盖」；仍未校验 ref.quote 与 userText；抓取点仍在 turn 结束 |
| prompt 扩到 决定/关系/情绪/里程碑 | 已改 | 修一部分口径漏；未做真实模型验收 |
| `writegate.js` 归属/敏感闸接入 `runAutoExtract`（16:27:58，11,704 B）；`auto-extract-skip` 记 `why: gate.kind/secret` | 已改 | 来源闸前移，方向对；不解决触发身份、跨代去重、挂载失败；`short`/`no-llm` 仍无 skip 审计 |
| 触发身份（消息级而非 lastText）、跨代去重、挂载失败回滚、skip 审计、`memory_promise` 状态 | **未改** | 本次三个 P0 问题中的两个仍原样存在 |

### 6.2 修复建议（按优先级；未改代码，只给最小方案）

**P0-1 监听生命周期：先注册 context，再绑监听；失败立刻回滚、不每 tick 重试**

- `mountFor` 把 5 个 `_bindAgent(...)` 移到 prompt context 注册成功之后；或者用一个临时 `attemptOffs` 收集，`sp.context` 抛错时在 catch 里全部 `off()` 并 `lifecycle.disposers.delete(...)`。
- tick 中记住失败 sid（如 `mountFailed.set(sid, 'already-registered')`），同一 agent 同一失败原因不要每 4 秒重绑/刷日志；有新的 `mountAutoInject` 或 agent 状态变化再清失败标记。
- 效果：即使旧实例占着 context，也不会再出现「每 tick 多 5 个监听」的风暴；`inject-agent-err` 从 1,155 条降到可控。
- 注意：移到 context 注册之后，`buildText` 的 `text()` 闭包不依赖 listener，顺序安全；`lifecycle.disposers` 里仍需收 context 的 `_off`。
- 测试要覆盖：`sp.context` 持续抛 `already registered` 连续 3 tick，监听数不增长；随后 context 可注册，旧 listener 被 dispose、只挂一套。

**P0-2 触发身份：按真人消息 + 捕获的 ref，一条消息一次**

- `inbox/inserted`：用 `msg.source.kind` 判人；白名单 `user` / `qq`（如有其他人类桥接需显式列出），其余（`goal`/`subagent-settled`/`runtime-context`/`time-context`/`consciousness-*`）不进 `lastHuman`、不写 raw/不更新 rawref；保留文本开头正则作为防粘贴自动消息的第二道闸。
- 记录 `lastHuman.set(sid, { text, ref, sourceKind, msgId, at })`；`lastText` 仍保留给注入检索用，auto-extract 不再用它。
- `turn-stopping`：取 `lastHuman` 里尚未处理的那条（按 msgId/ref 记已处理，共享状态）；若有且本轮有 assistant 文本、主模型没写、`shouldAutoExtractText`、非敏感/非自动，则**只跑一次**，把 `userText`、`ref`、`msgId` 传给 `runAutoExtract`；否则写 `auto-extract-skip`（reason: no-human-this-turn / already-processed / wrote / short / no-reply / automated）。
- 这样 goal/BG 回合不会跑：它们没有新的 human 消息；i459 的回合会跑且输入是 i459（lastHuman），不是 BG；15:34 双跑消失。
- aborted 回合：在 `turn-stopping` 开头先拿到最新 human；若 `!reply`，P0 记 `skip:no-reply`，把这条 human 移进 `pendingAborted`（不再参与后续 turn 的自动提取，避免被自动回合复用；等 P1 决定「空回复重跑」还是「离线回填」）。
- 对 `memory_add` 在自动回合里的旧行为：其 `rawref` 仍在，但这不在本次自动提取范围；如要收紧，可在 turn-stopping 的 goal/BG 回合不更新/清空 rawref，或让 `memory_add` 也校验消息上下文。

**P0-3 跨代共享去重（防「双开」）**

- `RUNNING` / `LAST` 从模块级搬到 `globalThis.__dshAutoExtractState__`（或一个共享 store），并改键：
  - `RUNNING` 按 `sid|msgId/ref`（或至少 `sid` + message id）；
  - `LAST` 按 `sid|ref.file:ref.line` 或 `msgId`，不按 `userText|reply`（当前不同 reply 会绕过 10 分钟 dup）。
- 同一消息即使被两代 listener 或两次重载触发，也只能有一个 LLM 调用；跨重启不需要持久（进程内 pending 消失；已完成的可凭审计或 `LAST` 落盘可选）。
- 对「同一消息空输出/解析失败」是否允许重试一次：在同一个任务内重试，不产生第二个消息任务。
- 测试必须模拟两个模块实例（`import('../lib/inject.js?v=1')` / `?v=2` 或两个 child process 共享 globalThis 模拟），或直接对共享去重键做双 listener 测试；不能只测同一模块里的 `mountAutoInject` 两次（现有 `test:lifecycle` 只覆盖后者）。

**P0-4 证据与失败可观测**

- `lastHuman.ref` 在入箱时就绑定到该消息；`runAutoExtract` 开始冻结 `{text, ref, sea, msgId}`；校验 `ref.quote` 与 text 的前缀/包含、`readRaw` 的 `who==='user'` 且非自动；不过校验 → 不挂 evidenceRef + `auto-extract-evidence-mismatch` 审计。
- `extractMemories` 返回 `{raw, finish, chunkTypes, textPresent, ms}`（或至少 finish kind + 是否见 reasoning）；audit 加：
  - `auto-extract-trigger`：`sid24, msgId, ref, srcKind, userLen, replyLen, wroteThisTurn`（只在真人候选回合记，或 `DSH_AUTO_EXTRACT_DEBUG=1`）；
  - `auto-extract-skip`：`sid24, msgId, reason`；
  - `auto-extract`：`sid24, ref, n, rawLen, attempts, ms, finish, reason('ok'|'empty'|'parse-fail'|'timeout'|'llm-err'|'no-sel')`；解析失败时可选记 `rawHead`（脱敏、≤80 字，或 debug 开关）。
- `collectText` 检查 `finish`：`kind==='error'` 视为失败（走重试/llm-err），不要当 ok；计时器 `clearTimeout`；`iter.return()` 已有。
- 无 `llm`/无 selection：不要静默；写 `auto-extract-skip {reason:'no-llm'}`；如 `agentDefaultModel` 取不到，记原因。
- 超时：区分 `auto-extract-llm-err` 与 `timeout`；可重试一次但要有上限（与空/解析失败共用一次重试或单独策略，明确写）。
- 模型：记录 `provider/model`；如果实测确认 `deepseek-flash` 在 600 token 下只出 reasoning，给提取调用单独设置 `reasoningEffort` 低档或提高 `maxTokens`（先测后改，不拍脑袋）。

**P1（可随后）**

- `memory_promise` 成功时调 `noteMemoryWrite`（或 `wroteThisTurn` 里另加 `promiseAt`），避免约定已处理还被自动提取/提醒。
- aborted 回合的 pending 队列：保存未处理 human；下一次真人消息完成时一起处理或离线补；有清晰审计，不能无限积压。
- 子会话过滤：auto-extract（以及建议的 raw 写入）只对 `session.header.origin !== 'subagent'` / `delegationDepth === 0` 的顶级会话生效；否则 continuable 子会话 followup 会写主海。
- 重启后第一条消息：把「挂载前入箱」的消息纳入首次挂载时的补处理（从 session snapshot 或 raw 对账），或至少审计标记 `missed-before-mount`。

**P2**

- 离线回填脚本（单独任务）：参考 13 号报告 40 个记忆点，先 P0 16 个；读写沙箱海；dry-run、幂等、预算、人工过目；不重放自动消息/转贴；写前备份。
- prompt/评测：在真实模型上跑 13 号报告验收集（20 条）与 72 题基准的自动写子集；通过后再谈自动改口/自动写阈值。

### 6.3 测试清单（建议新增；现有测试不够）

现有覆盖：
- `tests/auto-extract.mjs`（v2）：解析、对象、空输出重试、敏感、dup、假 LLM 入账、证据行；**不覆盖触发链、aborted、跨代监听、挂载失败、finish/timeout/no-sel**。
- `tests/lifecycle-reload.mjs`：同一模块进程里 `mountAutoInject` 两次，旧监听/context 被卸；**不覆盖热重载新模块实例、不覆盖挂载失败、不覆盖 auto-extract 双跑**。
- `tests/auto-write.mjs`：注入提醒、写了不提醒、短句；**不覆盖真实触发路径**。

建议新增一个文件或三个小组（均用临时 HOME、假 LLM、假 agent/session，不碰真库）：

1. **`tests/auto-extract-trigger.mjs`（脱敏回放 15:13–15:47 事件夹具）**
   - 夹具：按真实顺序喂入 i457–i464、两次 cql（3 字 user）、goal_round、subagent-settled、runtime-context，并触发 turn-stopping；带 `source.kind`。
   - 期望（保留旧 ≥12 门槛时）：auto-extract 只对 i459/i462/i463/i464 各 1 次；goal/BG/cql/aborted 0 次；i459 的 `userText` 长度 168 且 `ref` 指向 human raw 行（不是 BG 行）；total = 4（若 v2 ≥8，则再加 i461，total = 5）。
   - 若 aborted 策略选择「跑一次空回复」，则 i457/i458/i460 也各 1 次（record 预期变化）；选择 skip 则断言 `auto-extract-skip no-reply`。
   - 断言「同一回合/同一消息」auto-extract 出现次数 ≤1；goal/BG turn 后不出现 auto-extract。
2. **`tests/auto-extract-concurrency.mjs`**
   - 两个 listener 代（可模拟两个 mount + 共享 globalThis dedupe）同时触发同一消息 → 1 次 LLM 调用；
   - 两次重叠的 turn-stopping（同一 ref）→ 1 次；
   - 挂载失败（`sp.context` 抛 `already registered`）连续 3 tick → `agent.ctx.on` 监听总数不增长；随后成功挂载 → 旧监听被 off；断言无 raw `me` 重复。
   - 若保留模块实例隔离，必须证明共享去重键能让两代只跑一次；不能只依赖 `RUNNING` 模块级。
3. **`tests/auto-extract-failures.mjs`**
   - 空串 → 重试一次（`attempts=2`）；第二次给合法 JSON → 写入；
   - 对象 JSON / 单条对象 → 1 次成功；坏 JSON/截断 → 重试一次后 n=0，`reason=parse-fail`；
   - 明确 `[]` → 只调 1 次，`attempts=1`；
   - 永不结束的 stream → timeout 上限内返回，`reason=timeout`，无悬挂 timer；
   - `finish` error chunk → 不算 ok，走失败/重试；
   - selection 缺失/无 llm → `auto-extract-skip` 审计，0 LLM 调用。
4. **`tests/auto-extract-evidence.mjs`**
   - 慢 LLM 期间注入下一条消息 → 写卡 `evidenceRef` 仍指向旧消息行（v2 语义）；
   - 新消息先于 turn-stopping 到达 → 不使用旧 human；用户文本与 ref 不一致 → 不挂 evidenceRef + mismatch 审计；
   - rawref 缺失/sea 不符 → 不挂 evidenceRef，`evidenceSource='memory'`；
   - raw 清理模拟（改行号/删行）→ 旧 ref 不落错行（或跳过挂证据）。
5. **`tests/auto-extract-live-mirror.mjs`**（可选但推荐）
   - 用脱敏的事件序列（15:13–15:47）驱动注入 + turn-stopping + 假 LLM 回 `[]`，断言：0 次自动回合调用、0 次双跑、i459 有 human 输入、按消息一次；把「8 真→8 次」的旧口径固化成反例。
6. **回填脚本测试（若做）**
   - 只读 fixture raw：dry-run 0 写、统计正确；重复运行幂等；goal/BG/转贴不入选；敏感行跳过；沙箱海写入可回滚。

### 6.4 验收基线（建议）

- 15:13–15:47 夹具：goal/BG/cql 触发 **0**；同一消息重复提取 **0**；i459 提取输入为原话、证据行为 human raw 行；aborted 的 i457/i458/i460 有明确审计（skip 或策略处理）。
- 一旦主模型已写（`wroteThisTurn` 或 `memory_promise` 已处理）：不再自动提取；有 skip 原因可查。
- 失败路径：`rawLen=0`、对象 JSON、坏 JSON、超时、无 selection 在 audit 中**能互相区分**；不再出现「`ok:true` 但实际失败」的无信息行。
- 生命周期：挂载失败不再每 tick 加监听；热重载（新模块实例）不产生重复 raw/auto-extract。
- 真实模型验收：在带个人事实的 20 条验收集上跑出候选并人工过目；未通过前不把 v2 的「真实链路已通」当结论。

---

## 7. 不做

- **本审计不做**：不改代码、不改真库、不动 live、不清/重写 raw、不回填、不发版、不调用真实 LLM、不训练/换模型、不改主模型配置。
- **不把自动提取做成每轮必跑或每步必跑**：只增加调用数和噪声，不解决归属；每轮最多「处理这一轮尚未处理的人类消息」。
- **不重放历史 raw 当回填**：12-26 清理前 2,285 行里 1,083 行是 goal_round；12-14～12-26 有 359 条自动消息、14 条转贴/材料/非本人；盲重放会把噪声和错误归属写进库。回填只按人工过目清单，离线、沙箱、可审计。
- **不把自动通知/转贴写成记忆或证据**：goal/BG/Agent/system-reminder/转贴/别的 AI/申报材料/凭证/签名链接都不进自动写；`source.kind` 与文本闸只是两层，不替代内容归属闸（08/16 号报告）。
- **不自动写 `memory_promise` 的状态**：约定仍由主模型调 `memory_promise`；自动提取不碰约定（避免双写/错写）；只在 `memory_promise` 成功后把「这轮已处理」记上。
- **不做确认 UI/待确认队列**：本项目明确默认自动；不做让本人逐条点确认的交互。
- **不把用户原文全量写进 audit**：最多记长度、ref、脱敏摘录/开关；完整原话留在 raw，避免审计日志变成第二份隐私库。
- **不用自动改口/自动覆盖旧卡来掩盖丢写**：v2 只做抽取；改口仍默认 shadow（13 号报告与 00 总览已定），不在触发/生命周期任务里开自动改口。
- **不在真库/真实对话上试触发修复**：所有触发、失败、并发、回填测试用假 agent/假 LLM/临时 HOME/沙箱海；live 验证另行安排。
- **不把「换更强模型/更大 maxTokens」当第一解**：先补触发身份、失败可观测与证据校验；模型配置只在确认 rawLen=0 是 reasoning 耗尽后单独调提取调用。

---

## 附录 A · 复算口径与关键数字

| 指标 | 数值 | 来源/口径 |
|---|---:|---|
| 事件窗口 | 15:13:00–15:47:00（+ 16:01 观察） | 主会话 turn/start、turn/end |
| 主会话回合（2735–2750） | 16（11 completed / 5 aborted） | turn/end |
| 主会话 memory_* 工具调用 | 0 | tool/call 扫描（15:10–16:20） |
| 真人消息（i457–i464） | 8（另有 2 次 cql） | source.kind=user；13 号报告编号 |
| auto-extract 审计条数 | 8 | audit（15:14:58–15:46:46） |
| 其中 goal_round / Background / 真人 | 3 / 2 / 3 | §1.3 |
| auto-extract-write / err / llm-err | 0 / 0 / 0 | audit |
| rawLen 分布 | 2 ×5、37 ×1、220 ×1、0 ×1 | audit |
| 提取延迟（8 次） | 0.602–4.363s（均 ≈2.29s） | 回合 end → audit t |
| raw 备份总行 | 2,285（user 1,163 / me 1,122） | 备份逐行 |
| goal_round user 行 | 1,083 | 备份；13 号报告按其快照为 1,077 |
| 备份重复多出行 | 2,142 | 同 who+text 去重 |
| 单条 me 最大重复 | 364（15:11:36–15:11:43） | 备份 |
| inject-agent-err | 1,155（14:59:05–15:12:28） | audit |
| 当前 raw（16:21） | 137 行；i457–i464 位于 101/102/106/115/116/118/120/122 | 当前 raw |
| 当前 raw 重复 | 1 行（13:20 的 @Downloads ds全破 用户消息），与本次无关 | 当前 raw |

## 附录 B · 关键证据文件与位置

- audit：`C:\Users\Administrator\.dsh\consciousness-audit.log`（auto-extract 8 行在 8446/8490/8507/9293/9294/9463/9503/9663 附近；boot/tick/err 在其前后）
- 备份 raw：`C:\Users\Administrator\.dsh\consciousness-seas\main\raw-clean-2026-12-26.jsonl.1798270602983.bak`
- 当前 raw：`C:\Users\Administrator\.dsh\consciousness-seas\main\raw\2026-12-26.jsonl`
- 主会话：`C:\Users\Administrator\.dsh\sessions\--C-Users-Administrator-Desktop-~5927~80A5~9C7C~6863~6848--\session-15cb5f04-923b-48e9-b67b-86baa8610e77\session.v4.jsonl.zstd`（zstd 压缩；只读解压；用 zstandard 读取）
- inject 日志：`C:\Users\Administrator\.dsh\consciousness-inject.log`
- 子会话目录：同 session 根下 5ae88e41（utility）、13582551（assertion）、c97465e8（temporal）、450071f7（uncertainty）、fadbc2d0（delete）、af2ecdac（scale）、57945b54（reflection）、689534e3（safety）等
- 历史 v1 代码：16:17 读到的 live/工作副本 `autoextract.js`（8,227 B / 15:37:45）；`inject.js`（16:17 的 138,664 B / 15:59:51）；当前 v2 为 `autoextract.js` 11,704 B / 16:27:58、`inject.js` 138,670 B / 16:18:12（v2 中间快照 11,201 B 在 16:18–16:21）
- 文档：`docs/上线记录-0.7.7.md`（14:58–17:00 条目）、`docs/自动写.md`（16:19 增 v2 节，16:29 再更新）、`docs/research/13-auto-write-gap.md`、`docs/research/15-autoextract-prompt.md`、`docs/research/16-write-gates.md`、`docs/research/17-backfill-plan.md`、`docs/research/00-overview.md`

## 附录 C · 无法证实 / 待实测

1. 15:14:58 的 37 字、15:18:54 的 220 字、15:43:15 的 0 字，**原文都没有留存**；具体内容只能按 v1 解析器行为与耗时推测，不能作为已证实事实。
2. 15:34 两份 auto-extract 各自对应哪个模块实例（A/B 共享 1 次 + C 1 次，或某代没带 auto-extract），audit 无实例号/sid/输入指纹，只能给最一致推断。
3. rawLen=0 是否由 reasoning-only 耗尽 600 token 导致，需真实模型调用实测；本轮未调真实 LLM。
4. 真实模型在带个人事实的消息上能否抽出候选、v2 prompt/schema 是否有效，尚未验证（13 号报告验收集可做）。
5. 15:36 重启后 `isAutomatedMessage` 是否已包含 Background：15:37:45 文件有，但 15:36:20 重启时加载的是 15:37:45 之前的版本；事件窗口内无 BG 触发点可反证。15:34 一定没有 Background 过滤（旧进程，15:33 代码尚未加载）。
6. 13 号报告「15:23 可能落在热重载/监听窗口」已由本次事件日志证伪（15:15:56 后无加载，turn 2741 aborted 无正文）；「15:34 很可能是旧监听未清」方向正确，本次补上三套监听、filter 缺口与 2ms 双事件证据。
