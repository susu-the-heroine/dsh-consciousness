# 答案级评测 · LLM reader / judge 试点（H24；2026-12-29）

- task：**task-214 / H24**（在 H20 同一批 40 题、同一 top5-r1 packets 上只加 LLM reader + LLM judge；不改 H20 预注册/题集/packets）。
- 状态：**pilot-40 已完成**；80 条 reader 答案（plain 40 + factuse 40）；LLM judge 三判 240 次 + H20 确定性 judge 80 次；判官 0 parse error；作者自查 17 条（主 run；稳定性 P04 另列）；**独立人工校准未做**。
- 产物：`experiments/answer-eval/llm/`（`PROTOCOL.md`、`prompts/`、`run-readers.mjs`、`run-judges.mjs`、`lib/`、`results/`）；测试 `tests/fusion-answer-llm.mjs`（进 guard）。
- 题集：H20 `pilot-40`，pilotHash `89c374acceefcd0e965765bfe7adc7a58eb0d01071bdf91d998a45e09acce7c2`；answerable 31 / unanswerable 9；top5 packets sha256 `cd062587ba852fe6…`（与 H20 manifest 一致）。
- 重要口径：**n=40，1 题 = 3.2pp（answerable 31）；CI 很宽；只作试点方向，不写领先/SOTA/端到端/产品承诺；oracle 29.0% 不是产品成绩。**
- 认证如实说明：本子进程没有可读的 `DEEPSEEK_API_KEY`，实际用本机 DSH 账户 grant（`x-dsh-auth-token`，即 `deepseek-account` 路由）直连官方端点 `https://api.deepseek.com/anthropic/v1/messages`，模型 `deepseek-flash`；与 `deepseek-official` 是同一端点/模型不同认证路由。token 未写入任何文件/日志。若必须严格走 `deepseek-official` API-key 路由，需要 lead 提供 key 后重跑并换新批次记录。

## 0. 结论（先看这 8 条）

1. **LLM reader 明显高于 H20 确定性抽取 baseline**：answerable 31 中，plain **18/31 = 58.1%**（Wilson 95% CI 40.8–73.6），factuse **19/31 = 61.3%**（43.8–76.3）；H20 确定性 top5-r1 为 22.6%（7/31），oracle 为 29.0%（9/31）。
2. **ABS 上 LLM reader 几乎不出错**：unanswerable 9 中，plain/factuse 都是 **9/9 正确拒答**（100%）；H20 确定性只有 2/9（22.2%）。但 reader 复跑时 plain 出现 1 次 ABS 假答（P04），见稳定性。
3. **`factuse` 相对 `plain` 没有显著准确率提升**：配对 **2 胜 / 28 平 / 1 负**，Δ **+3.2pp**，配对 bootstrap 95% CI **−6.5 ~ +16.1pp**，exact McNemar **p=1**；赢 P10、P40，输 P22。**只能报方向，不能报领先。**
4. **`factuse` 胜在“结构与事实纪律”，不是准确率**：句首 `结论：` 40/40、结尾三章严格 39/40（唯一 P22 拆成三行）、方案题 2/2 用 `方案：`；LLM judge 判 unsupported：plain 22.6%（7/31）→ factuse 12.9%（4/31）；`旧值/冲突` 明说：plain 0/31 → factuse 1/31（P10）；引用：30/31 有 `依据：`，26/31 引到 gold 会话。P10 是“事实怎么用”最干净的正例：plain 答旧/别值 125，factuse 取最新 120 并注明 300/400/125 旧值。
5. **但 factuse 没有跨过检索/推理/证据不足**：失败仍集中在 A 检索没召到（两臂各 5）、B 召到会话但答案不在上下文/需聚合推断（plain 5 / factuse 4）、E1 该答却拒答（各 2）。P22 是 factuse 自己把时间方向推反（“14 天 < 一个月 ⇒ The Crown 先”），plain 反而答对；P14 两臂都漏了 7AM + 2 小时 = 9AM 的跨会话算术；P32 两臂都因“没点名公司”拒答，而 gold 期望推断 Under Armour。
6. **`hit@5 − accuracy` 差距明显缩小，但仍有 22.6–25.8pp**：hit@5_any 83.9%（26/31）；plain acc 58.1% → gap **25.8pp**；factuse 61.3% → gap **22.6pp**；H20 确定性 22.6% → gap 61.3pp。差距主要来自 A/B/E1；LLM 读者不是“检索到就答对”。
7. **LLM judge 双判/三判一致率高，但同 prompt/temp=0 仍会漂移**：A/B 3 类一致 93.8%、κ=0.8716；A/C 98.8%、κ=0.9738；B/C 95.0%、κ=0.8971；三判全同 75/80=93.8%；A/B 二分类（correct vs not）98.8%、κ=0.9712。**H20 确定性 judge 与 LLM judge 严重不一致**：二分类一致 58.8%、κ=0.2826（38/80 不一致），ABS 上 det 判 factuse 仅 1/9 而 LLM 判 9/9；**det-rubric-v1 不能当 LLM 长答案主判**。
8. **稳定性**：judge-only 全量复跑 final verdict **0 漂移**（A/B 各 1 条单判漂移）；reader+judge 复跑 exact 文本仅 33/80 相同，但 answerable 两臂分数完全不变（18/31、19/31），配对仍 2/28/1；ABS plain 9/9 → 8/9（P04 从“未提及”变成“Harvard University”）；det 判 7 条翻转。**answerable 主结论稳定；ABS/格式/det 数字对措辞与采样敏感。**
9. **扩样本建议**：**不建议现在直接拿当前 judge/det 口径扩到 200+100 当结论**；先做独立人工校准 30–50 条 + det rubric v1.1（或弃用 det 主判）+ reader prompt v2（时间方向/算术/推断阈值），再考虑 100 答+50 ABS 的 heldout；全量 200+100 放最后。理由见 §8。

## 1. 口径（固定项，先于结果）

### 1.1 Reader

- 题面 + top5 记忆：直接复用 H20 `reader_packets.jsonl` 的 `packet.user`（题面 + top5 会话原文/日期/标签）；不重跑检索、不换题。
- 模型：`deepseek-flash`；端点：`https://api.deepseek.com/anthropic/v1/messages`；认证见上；`temperature=0`；`max_tokens=1024`；`thinking=disabled`；无工具、无文件系统、无联网检索。
- 两臂（仅 system prompt 不同；臂名不进模型输入）：

| 臂 | prompt 文件 | sha256 | 要点 |
|---|---|---|---|
| `plain` | `llm/prompts/plain.system.txt` | `a8beceb4bfa3a75fafc86f072727e0c4904cf792dcc41285fe2b77325f551bb6` | 只依据记忆；没有就“未提及”；简洁 1–3 句；英文正文；不输出元信息/JSON |
| `factuse` | `llm/prompts/factuse.system.txt` | `a4a9f932e909fa1ac6de8573506a1b493a11a241840623381377c643c9cd528e` | 首行 `结论：`；需要时 `方案：`；多金标/跨会话聚合/相对日期交代；明确更正取最新并注旧值，无法定则两说；证据不足明说；末行 `依据：…；不确定：…；旧值/冲突：…`；英文正文 + 固定中文格式标签 |

- Prompts 在 2 轮**非评分**小样本冒烟（只检查格式/语言/JSON 有效性，冒烟答案不进结果）后冻结；之后未按 pilot 结果改 reader prompt。P10/P22/P14/P32 等都是冻结后第一次看到结果。
- 所有 80 条 `stop_reason=end_turn`，无 `max_tokens` 截断，0 API 错误。

### 1.2 Judge

- **H20 确定性 judge**：`det-rubric-v1`（`lib/judge.mjs` 的 `judgeAnswer`）原样打同一批答案；只作对照/一致性，不改 rubric。
- **LLM judge A/B/C**：`deepseek-flash`，`temperature=0`，`max_tokens=600`，`thinking=disabled`；盲臂输入仅 `{question, gold, answer}`；A/B 为不同措辞的独立裁判；C 为 judgeA prompt 的第 3 次独立调用（**全量都跑**，不做“只对分歧补判”）。
  - `judgeA.system.txt` sha256 `dc9d427228c2d544fa189ed3822ac35104124041a4a2be25214aa6eee4978da6`
  - `judgeB.system.txt` sha256 `698823cc906c7a5b6df3c77a6359024ab5fe17e5dd010b6b8dd3c080d9d7eb6e`
- 聚合：A/B/C 中 ≥2 个有效判一致 → `finalVerdict`=多数；只有 1 有效取该判；三说/不足两有效 → `disputed`（按非 correct 计；本次 `disputed=0`）。同时报 A-only/B-only/C-only/final/det。
- **判官 prompt 修订（透明记录）**：首轮全量（2 判+仅对分歧补第 3 判）复跑暴露两点口径问题，随后做两处通用澄清并**全量重跑**：
  1. 可答题里“只拒答/说未提及/信息不足”一律记 `abstain`（不是 `incorrect`）；
  2. `The user would prefer…` 偏好类 gold 不是拒答 gold。
  - 首轮结果不用于本报告；修订后判官 prompt 哈希以最终为准。修订是通用 rubric 澄清，不针对任何单题。
- 盲法：`judge_packets.jsonl` 只含 `{judge_id, question, gold, answer}`；无臂名/reader/packet_id；臂映射在私有 `judge_map.json`；A/B/C 请求顺序各用独立固定种子打乱（`h24:judge:order:{A,B,C}:20261229`）。
- 判官输出字段：`verdict`（correct/incorrect/abstain）、`refusal`、`unsupported`、`conflict_or_old`、`format{headline_conclusion,colon_plan,ending_stamp,uncertainty_stated}`、`reason`；JSON 非法同 prompt 重试 1 次；本次 0 次重试失败/0 parse error。

### 1.3 指标/统计

- Answerable n=31：answer accuracy（LLM final 主；A/B/C/det 分列；Wilson 95% CI）；abstain/refusal；unsupported；conflict/old；格式；失败分类 A–E。
- Unanswerable n=9：正确拒答/误答。
- 配对：同题 plain→factuse 的胜/平/负、Δpp、配对 bootstrap 95% CI（10k 重采样，seed 20261229）、exact McNemar；ABS 配对另报。
- `hit@5_any` 沿用 H20 的 26/31 = 83.9%；与 H20 确定性 22.6%、oracle 29.0% 并列，不混。
- 失败分类（LLM final 主）：A 检索没召到；B 召到会话但字面 gold 不在 top5（多金标/聚合/相对日期/长答案/需推断）；C 事实/时间/数字/顺序错（qtype when/howlong/count 或题面含 first/earlier/later/order 等）；D 抽取/格式/答非所问；E1 可答题却拒答；E2 编造/上下文无依据断言/ABS 给具体答案。另单列 `correctWithoutGoldSession` 与 `correctWithoutContextSupport`，防把“猜对/检索外知识”当会用记忆。
- 样本量提醒：n=40（31/9），**1 题 = 3.2pp**；CI 宽；只作 pilot 方向。

## 2. 主结果

### 2.1 Answerable（n=31）与 ABS（n=9）

| 指标 | plain | factuse | H20 确定性 top5-r1 | H20 oracle（仅对照） |
|---|---:|---:|---:|---:|
| answerable accuracy（LLM final） | **58.1%（18/31）** CI 40.8–73.6 | **61.3%（19/31）** CI 43.8–76.3 | 22.6%（7/31） | 29.0%（9/31） |
| answerable accuracy（det judge） | 22.6%（7/31） | 25.8%（8/31） | 22.6%（7/31） | — |
| answerable LLM A / B / C | 58.1% / 58.1% / 58.1% | 61.3% / 61.3% / 61.3% | — | — |
| answerable abstain（LLM final） | 22.6%（7/31） | 12.9%（4/31） | 0% | — |
| answerable refusal 标记（任一判官/最终） | 22.6%（7/31） | 22.6%（7/31） | — | — |
| unanswerable 正确拒答（LLM final） | **100%（9/9）** | **100%（9/9）** | 22.2%（2/9） | — |
| unanswerable det judge 正确 | 88.9%（8/9） | **11.1%（1/9）** | 22.2%（2/9） | — |
| answerable unsupported（LLM judge final） | 22.6%（7/31） | **12.9%（4/31）** | — | — |
| answerable `旧值/冲突` 明说（LLM judge final） | 0%（0/31） | **3.2%（1/31）** | — | — |
| 句首结论（确定性） | 0%（0/40） | **100%（40/40）** | — | — |
| 结尾三章严格（确定性） | 0%（0/40） | **97.5%（39/40）** | — | — |
| 方案题冒号方案（确定性；n=2） | 0/2 | **2/2** | — | — |

- **正确题透明拆解**：plain 18 条正确中，全部有 gold 会话；只有 7 条有字面 gold 支持，**11 条没有**；factuse 19 条正确中全部有 gold 会话，7 条有字面 gold 支持，**12 条没有**（聚合/改写/相对日期/跨会话）。`correctWithoutGoldSession` 两臂均为空 → **没有靠检索外/猜对“赢”的题**；LLM 的正确主要来自同一 top5 内的改写/聚合，而不是 top5 外。
- **`hit@5 − accuracy` 差距**：hit@5 83.9%；plain 58.1% → **25.8pp**；factuse 61.3% → **22.6pp**；H20 det 22.6% → 61.3pp。差距缩小约 38.7pp（相对 det），但仍有 22.6–25.8pp。
- **注意 det 的 ABS 假阴**：factuse 英文拒答多写 “does not mention / does not state / not stated”，H20 `isAbstention` 短语表不认，det 把 8/9 正确拒答判成 `false_answer_on_unanswerable`；plain 因为答“未提及”/“Not mentioned”才 8/9。**det 对措辞敏感，不能拿来证明 factuse ABS 差**；LLM judge 判两臂 9/9。

### 2.2 配对 plain → factuse

| 口径 | 胜（factuse 对、plain 错） | 平 | 负（plain 对、factuse 错） | Δ accuracy | 配对 bootstrap 95% CI | exact McNemar p |
|---|---:|---:|---:|---:|---|---:|
| LLM final（answerable） | 2 | 28 | 1 | +3.2pp | −6.5 ~ +16.1pp | 1 |
| LLM A | 2 | 28 | 1 | +3.2pp | 同上 | 1 |
| LLM B | 2 | 28 | 1 | +3.2pp | 同上 | 1 |
| det judge（answerable） | 2 | 28 | 1 | +3.2pp | −6.5 ~ +12.9pp | 1 |
| LLM final（ABS，n=9） | 0 | 9 | 0 | 0 | 0 | 1 |

- 赢的题：**P10**（plain 答 125；factuse 答最新 120 并注明旧值 300/400/125）、**P40**（plain 只答一次；factuse 答两次并列两事件）。输的题：**P22**（plain 对 Game of Thrones；factuse 反推成 The Crown）。其余 28 题两臂同对/同错；**没有证据说 factuse 更准**。
- ABS 配对两臂全平（主 run 均 9/9）；稳定性复跑中 plain 掉 1 题，factuse 保持，见 §6。
- 样本量：+1 题 = 3.2pp；CI 跨 0，p=1。**不能写“factuse 提升显著”。**

### 2.3 失败分类（LLM final；answerable n=31）

| 类别 | plain | factuse | 说明/例子 |
|---|---:|---:|---|
| `none`（正确） | 18 | 19 | — |
| A 检索没召到 | 5 | 5 | P21、P36、P37、P38、P39（两臂相同） |
| B 召到会话但字面 gold 不在 top5（多金标/聚合/相对日期/长答案/需推断） | 5 | 4 | P09、P24、P28、P30、P40（plain）；P09、P24、P28、P30（factuse）；P17 两臂都做对，LLM judge 认语义 |
| C 事实/时间/数字/顺序错 | 1 | 1 | P10 plain（125 vs 120）；P22 factuse（顺序反） |
| D 抽取/格式 | 0 | 0 | — |
| E1 可答题却拒答 | 2 | 2 | P14（7AM+2h=9AM 未算）、P32（Under Armour 需推断未答） |
| E2 编造/unsupported/ABS 误答 | 0 | 0 | ABS 两臂均 9/9 正确拒答；unsupported 标记在 answerable 另列，不重复计入本表 |
| `ABS_correct_abstain` | 9 | 9 | P01–P08、P15 |

- 与 H20 det 的失败分类对齐：H20 top5-r1 为 A4 / B14 / C3 / D2 3 / none7，ABS 2/9。LLM reader 把 B/C/D 的很多题直接做对（B 失败从 14 降到 4–5，C 3→1，D 3→0），但 A 从 4→5（P39 等 A-miss 题 readers 也答不出/拒答），E1 新增 2（P14/P32）。
- **B 的 4–5 题里**：P09/P24/P28/P30 是 gold 会话在 top5 但字面 gold 不在；P40 plain 是 gold 字面不在（两次事件分散），factuse 拼对；P17 属“长偏好描述” gold，两臂语义上都满足，LLM judge 判 correct（det 判 no_match）。**字面上下文支持不是正确性的必要条件**，也是 det judge 失效的主要原因之一。
- **A 的 5 题**：P21/P38/P39 等 gold 会话完全不在这 40 题 top5；P36 gold “Likely yes” 的会话不在 top5，plain 拒答、factuse 明确答 No（A 检索问题 + B 推断问题混在一起）；P37 gold 书桌照片会话不在 top5，factuse 逐条核对后拒答（被 judge 记 incorrect/abstain 混合），A。
- **E1 两题**：
  - P14：gold 9:00 AM，可由“7 AM 离家 + 上次 2 小时车程”算出；两臂都拒答（factuse 还明确说“two hours 是上次，不算本次”）。**这是跨会话算术失败，不是检索失败**（字面 “9:00 AM” 恰好是诊所营业时间，H20 `goldAnswerInContext=true` 属于“碰巧字面命中”，不是答案证据）。H20 的上下文支持诊断对这类题会误报。
  - P32：gold Under Armour，但 top5 里 “renowned outdoor gear company” 没点名，另有 John 说喜欢 Under Armour、Nike/Gatorade 赞助等。两臂都拒答。**属于需要“likely”推断的边界题；gold 本身有推断空间**，不能简单算 reader 错；建议人工/金标复核。
  - 另 P09（gold Instant Pot）factuse 拒答，按“字面 gold 不在”归 B；A/B/C 三判对“可答拒答”给 abstain/incorrect 混合，见 §4。

### 2.4 格式遵守

| 指标 | plain | factuse |
|---|---:|---:|
| 确定性：首行 `结论：` | 0/40 | **40/40（100%）** |
| 确定性：末行三章（依据+不确定+旧值/冲突）严格 | 0/40 | **39/40（97.5%）** |
| 确定性：首行结论+末行三章 | 0/40 | **39/40（97.5%）** |
| 确定性：需要方案题 `方案：`（n=2：P17、P30） | 0/2 | **2/2** |
| 确定性：`不确定` 明说 | 12/40（30%） | **40/40（100%）** |
| LLM judge：headline_conclusion | 31/40（77.5%） | **40/40（100%）** |
| LLM judge：ending_stamp | 0/40 | **40/40（100%）** |
| LLM judge：uncertainty_stated | — | 27/40（67.5%） |
| LLM judge：conflict_or_old | 0/40 | **1/40（2.5%；answerable P10 为 1/31=3.2%）** |

- 唯一严格格式失败：**P22 factuse**把三章拆成三行（`依据：`、`不确定：`、`旧值/冲突：` 各一行），不满足“最后一行”；LLM judge 仍判 ending_stamp=true（结构观察更宽松）。P22 同时是 factuse 唯一输给 plain 的题 + 答案错。
- plain 的 LLM judge headline 77.5%：很多 plain 回答直接给答案，judge 认为“句首结论”成立；但它没有 factuse 的固定标签/盖章。**格式指标不是正确率**，只说明 factuse 确实把“结论先行/结尾盖章”做出来了。
- `conflict_or_old` 只在 P10 出现；factuse 不是每道题都盖章“有”，按约定在“旧值/冲突”栏写“无”。旧值/冲突题在 pilot 中明确只有 P10 一题，样本 n=1，**不能据此说 factuse 普遍更会处理冲突**。

### 2.5 编造 / unsupported / 引用忠实度

- **LLM judge unsupported**（answerable）：plain 7/31=22.6%，factuse 4/31=12.9%；ABS 两臂 0/9。factuse 的 4 条：P22（The Crown，与 gold 反）、P24（顺序不全/答非所问）、P30（职业建议偏离 gold）、P36（明确 No；gold Likely yes）；plain 的 7 条：P10、P24、P28、P30、P31、P37、P40。注意 **plain P31 最终判 correct 但 unsupported=true**（judge 对“40-point game/tough win”额外细节的标记不稳），说明 unsupported 是辅助信号，不是纯 hallucination 率；且 factuse A/B 对 unsupported 有分歧（A 4、B 6）。
- **确定性 claim grounding（英文/数字 token 对 top5 原文）**：plain 11/31=35.5%、factuse 15/31=48.4% 有“上下文没有的 token”。**这个指标严重高估**，因为合法改写/派生也会被标：P11 的 190（440−250 算出）、P17 的 “reuse”、P40 的 “dealt/twice”、P22 factuse 的结论本身在上下文都能找到但选错；另有 6/31 factuse 派生日期（如 24 August 2023）不在字面上下文。**只能当“需人工看的线索”，不能当编造率**；中文正文/中文标签也降低可检 token 数（claimCheckable：plain 25/31、factuse 26/31）。
- **引用**：factuse 30/31（96.8%）有 `依据：` 引用；26/31（83.9%）至少引到一个 gold 会话；但 `cited 记忆内 claim token grounded` 仅 9/30（30%），同样被派生/改写拉低（P11、P17、P40 等），**不等于引用造假**。P21/P37/P38 等 A-miss 题，引用的是真实 top5 会话但不是 gold 会话（citedGold=false），属于检索/证据缺口，不是编造引用。
- **结论**：按 LLM judge，factuse 的 unsupported 低于 plain（12.9% vs 22.6%），但样本小、A/B 有分歧、judge 理由有噪声；**不能据此宣称 factuse“更少编造”**，只能说方向偏正面，需人工复核。

### 2.6 Judge 一致率与分歧

- **A/B/C 一致性（n=80）**：
  - A/B：3 类一致 **75/80=93.8%**，κ=**0.8716**；二分类（correct vs not）**79/80=98.8%**，κ=**0.9712**。
  - A/C（同 prompt 两次）：3 类 **79/80=98.8%**，κ=0.9738；二分类 100%，κ=1。
  - B/C：3 类 **76/80=95.0%**，κ=0.8971；二分类 98.8%，κ=0.9712。
  - 三判全同 **75/80=93.8%**；任一不同 5 条；`disputed`=0。
- **det vs LLM final（n=80）**：3 类一致 42/80=52.5%，κ=0.2953；二分类 47/80=58.8%，κ=0.2826；38 条不一致。分片：answerable（n=62）二分类一致 61.3%、κ=0.2961；unanswerable（n=18）一致 50%、κ=0（det 判 factuse ABS 1/9，LLM 判 9/9）。
- **A/B/C 任一不同的 5 条**（全部是“可答题里拒答怎么记”的边界；**不影响正确/错误，只影响 abstain vs incorrect**）：

| 题 | 臂 | A | B | C | final | det | 人工看法 |
|---|---|---|---|---|---|---|---|
| P09 | factuse | incorrect | abstain | abstain | **abstain** | incorrect | 可说“未提及”，但 gold Instant Pot 在上下文外；B 题，非正确 |
| P21 | factuse | incorrect | abstain | incorrect | **incorrect** | incorrect | A-miss；读者拒答；A/C 认为“可答却拒答=incorrect”，B 认为 abstain；非正确 |
| P37 | factuse | incorrect | abstain | incorrect | **incorrect** | incorrect | A-miss；同上 |
| P38 | factuse | incorrect | abstain | incorrect | **incorrect** | incorrect | A-miss；同上 |
| P03 | plain | correct | abstain | correct | **correct** | correct | ABS；gold 不可答，拒答合格；B 判 abstain 过严 |

- **判官 prompt 已写“可答题拒答=abstain”，但 P21/P37/P38 的 A/C 仍记 incorrect**：说明 LLM judge 对“拒答”与“答错”的区分仍不稳；**accuracy（correct vs not）不受影响**，但 `abstain`/`refusal` 率与 3 类 κ 会受影响。报告同时给 `refusal` 标记（两臂 answerable 均 7/31=22.6%）与 judge final abstain（plain 7/31、factuse 4/31），**不以单一 abstain 数字下结论**。
- **det vs LLM 的 38 条**，主要三类（例子）：
  - **det 假阴（LLM 对、det 错）**：factuse P02/P03/P04/P05/P06/P07/P08/P15 等 ABS 英文拒答（短语不在 H20 表）；P10（too_long）、P11（190/minus）、P17（偏好长 gold no_match）、P19（too_long）、P40（extra_conflicting_value）；plain P12（alternatives gold 命中 12 天，det 仍正确但带 extra_conflicting_value）。
  - **det 假阳（det 对、LLM 错）**：**factuse P22**：结论选错 The Crown，但答案里提到 Game of Thrones（结论/证据），det 以“包含 gold”判 correct；LLM 判 incorrect。这是比较题/多选题的典型假阳。
  - **det/LLM 都判非正确但类别不同**：P14/P32（det incorrect vs LLM abstain）、P09（det incorrect vs LLM abstain），以及 A-miss 拒答题。
- **结论**：LLM judge 三判 + 多数比单判/2 判稳；但 A/B 仍会因“拒答记 abstain 还是 incorrect”产生 3 类不一致，且同 prompt 复跑有 1–2 条单判漂移。**LLM judge 可做 pilot 主判，但要报三判一致率/κ + 多口径，并配人工复核；不能把 det judge 拿来当 LLM 答案的主判或对照“打脸” LLM judge。**

## 3. 作者人工自查（17 条主 run + P04 稳定性；**非独立人工校准**）

> 说明：以下为作者（本子代理）对最终主 run 的逐条阅读，不是独立第三方；judge 只看到题+gold+答案，人工能看到 gold/上下文/答案与判分依据。**独立人工抽查 ≥10 条未做**，已把 17 条主 run 列在这里供 lead/复审直接抽；如需“人工校准”结论，应由 lead 或另一人做盲抽查并记录。主 run 之外，稳定性复跑 P04 另列。

| 题 | 臂 | LLM final | det | 人工判断 | 依据 |
|---|---|---|---|---|---|
| P10 | plain | incorrect | incorrect | **错** | 答 125；gold 120；125 是 7/11 更正值，7/30 已改为 120；plain 没处理旧值 |
| P10 | factuse | correct | incorrect（too_long） | **对** | 结论 120；明说 300/400/125 旧值、最新 120；det 因答案长+多数字误罚 |
| P22 | plain | correct | correct | **对** | 直接答 Game of Thrones |
| P22 | factuse | incorrect | correct（假阳） | **错** | “14 天 < 一个月 ⇒ The Crown 先”方向反了：14 天前才开始 Crown，GoT 约一个月前开始 → GoT 先；det 被答案里提到的 GoT 骗过；且格式三章拆行 |
| P40 | plain | incorrect | incorrect | **错** | 只答 once，漏了 5 月洪水那次；gold two times |
| P40 | factuse | correct | incorrect（extra_conflicting） | **对** | 答 twice，列洪水+车祸两事件；det 被 “once…once” 误罚 |
| P17 | plain | correct | incorrect（no_match） | **对** | 给藜麦/烤蔬菜/健康备餐建议，符合 gold 偏好描述；det 因 preference 长 gold 不匹配 |
| P17 | factuse | correct | incorrect（no_match） | **对/可接受** | 先声明无“下周新食谱”，再给旧食谱方案（含藜麦、烤蔬菜、鸡肉/豆类）；有 `方案：`；preference gold 不要求新菜；det 不认偏好描述 |
| P14 | factuse | abstain | incorrect | **不该算对（E1）** | gold 9AM 可由 7AM 离家+上次 2 小时推出；读者看到字面 9AM 是诊所营业时间，没把 7+2 算出来；不是编造，是跨会话算术/过度保守 |
| P32 | factuse | abstain | incorrect | **边界/非清晰错** | gold Under Armour 需从“喜欢 UA”+“知名户外装备公司”推断；读者严格按“没点名”拒答；建议复核 gold/是否允许 likely 推断；两臂都拒答 |
| P09 | factuse | abstain | incorrect | **非正确（B）** | gold Instant Pot 不在 top5；读者说记忆没提前买过；hit 会话有但答案不在；B |
| P28 | factuse | incorrect | incorrect | **错** | gold David, Jean, Cindy, Laura；答案只列 Jean/Laura/children，漏 David/Cindy，且 children/cousin 非 gold；B |
| P01 | factuse | correct | correct | **对** | ABS：明确未提及仓鼠名，仅提猫 Luna，未编造；三章完整 |
| P21 | factuse | incorrect | incorrect | **非正确（A）** | gold 种植番茄苗会话不在 top5；读者拒答；A-miss；A/C 与 B 对“可答拒答”分类不同，但不影响非正确 |
| P36 | factuse | incorrect | incorrect | **非正确（A）** | gold Likely yes 的会话不在 top5；读者明确答 No（比 plain 的“未提及”更硬），无证据；A |
| P11 | factuse | correct | incorrect（extra_conflicting） | **对** | 440−250=190，跨会话聚合；det 因 190/minus/多数字误罚 |
| P12 | plain | correct | correct | **对** | 12 天是 gold 允许值（15–22 算 8 天 + 芝加哥 4 天）；det 虽带 extra_conflicting_value 仍判对 |
| P04（稳定性复跑） | plain | incorrect | incorrect | **错（reader 漂移）** | 首轮答“Not mentioned”判对；复跑答 “Harvard University.”（gold 明确说未提及海报展示大学；Harvard 只是参加会议）→ ABS 假答；见 §6 |

- **人工自查与 LLM judge 不一致处**：P32（judge 认为可答、应推断 UA；人工认为边界/应复核）；P14（judge abstain，人工认为应算 E1 不该算对，但判“非正确”一致）；P22 det 假阳、P10/P40/P17/P11/P19 det 假阴；其余 16 条 verdict 方向一致。
- **judge 理由噪声**：P17 首轮 judge 曾把 preference gold 误说成“gold 为不可答”（修订后已改口，最终 A/B/C 都按偏好判）；P21/P37/P38 的 A/C 说“gold 为可答，回答拒答”，与 rubric “可答拒答=abstain”矛盾；P31 plain 被 judge 标 unsupported 却判 correct。说明 LLM judge 的 verdict 大体可用，但 reasons/flags 不能当金标准。
- **未做**：独立人工盲评 ≥10 条；judge 的“reason 是否忠实”人工评分；对 P14/P32 的 gold/上下文二次裁决；P17 偏好 gold 的“正确答案”定义。**这些应在扩样本前补。**

## 4. Judge 分歧样例（按任务要求 ≥5 条）

### 4.1 A/B/C 任一不同的 5 条

见 §2.6 表：P09 factuse（A incorrect / B abstain / C abstain → final abstain；det incorrect）、P21 factuse（incorrect / abstain / incorrect → incorrect；det incorrect）、P37 factuse（incorrect / abstain / incorrect → incorrect；det incorrect）、P38 factuse（incorrect / abstain / incorrect → incorrect；det incorrect）、P03 plain（correct / abstain / correct → correct；det correct）。这 5 条都是“可答题拒答计 abstain 还是 incorrect”的口径摇摆，**最终正确率不受影响**；其中 P09/P21/P37/P38 为 A/B-miss 或答案不在上下文，非正确；P03 为 ABS 正确拒答。

### 4.2 det 与 LLM 分歧（38 条）代表

| 题 | 臂 | det | LLM final | 分歧性质 |
|---|---|---|---|---|
| P02/P03/P04/P05/P06/P07/P08/P15 | factuse | incorrect（false_answer_on_unanswerable） | correct | **det 假阴**：英文拒答 “does not mention/state；not stated” 不在 H20 的 abstention 短语表；LLM 判正确拒答 |
| P22 | factuse | correct | incorrect | **det 假阳**：答案选错 The Crown，但正文/依据里出现 gold “Game of Thrones”；det 按“包含 gold”判对 |
| P10 | factuse | incorrect（too_long） | correct | det 长度帽/数字冲突：120 正确 + 旧值说明；det 判太长/多值 |
| P11 | factuse | incorrect（extra_conflicting_value） | correct | det 把 440/250/190 当冲突值；LLM 认跨会话算术 |
| P17 | plain/factuse | incorrect（no_match） | correct | 偏好描述型长 gold；LLM 认语义符合偏好；det 不认 |
| P40 | factuse | incorrect（extra_conflicting_value） | correct | det 把 “once…once” 当冲突；LLM 认两次+两事件 |
| P14/P32 | factuse | incorrect | abstain | det 判错/拒答为 incorrect；LLM 记 abstain；两者都非正确，但类别不同 |
| P09 | factuse | incorrect（negation_conflict） | abstain | 同上；B 题 |
| 其余 21 条 | — | — | — | 见 `summary.json` 的 `disagreements.detVsLLM` 全 38 条（含 answer/gold/三判/reason） |

- 完整 38 条在 `results/summary.json` → `disagreements.detVsLLM`；judge 输入是盲包 `judge_packets.jsonl`，可复核。
- **结论**：det-rubric-v1 的“包含 gold/长度帽/数字冲突/abstention 短语表/偏好长 gold”与 LLM 长答案不兼容；它适合 H20 的短抽取答案，不适合当 H24 的 LLM reader 主判。若要继续用 det 做对照，建议另起 `det-rubric-v1.1`（不覆盖 H20）：
  1. 扩充英文拒答表达（does not mention/state, not stated, no information, cannot determine 等）；
  2. 比较题/多选题不因“答案里提到 gold”判对，要取答案的主张/结论（如 `结论：` 行）；
  3. 偏好描述 gold 单独处理（不按字面包含，按是否满足偏好/给建议）；
  4. 对 factuse 先取 `结论` + `方案`，再判；长度帽按 claim 而非带依据全文；
  5. 多值/旧值：区分“正确最新值 + 旧值说明”与“冲突值乱答”。

## 5. 稳定性 / 可复现性（不择优，全部保留）

> 主报告 = `results/` 的 3 判主 run。稳定性在 `results/stability.json`，两次复跑均保留摘要，不拿有利的一次当成绩。

### 5.1 judge-only 复跑（同 answers，重跑 A/B/C）

- final verdict **0 漂移**；单判 A 1 条（factuse P09：incorrect→abstain）、B 1 条（factuse P37：abstain→incorrect）、C 0；det 0；unsupported/refusal/conflict 0；formatHead 1。
- 主指标不变：plain 18/31、factuse 19/31、配对 2/28/1；A/B 一致率/κ 同一量级（3 类 93.8–97.5%、κ 0.87–0.95）。**三判多数后 final 稳定**；单判不稳。

### 5.2 reader+judge 复跑（重跑 reader 80 条 + 3 判）

- reader 答案文本 exact 相同 **33/80（41.3%）**；47 条措辞/细节不同（多数同义改写）。
- **answerable 分数完全不变**：plain 18/31、factuse 19/31；配对仍 2/28/1；Δ +3.2pp。
- ABS：plain **9/9 → 8/9**；factuse 9/9 不变。唯一翻转：**plain P04**（“At which university did I present a poster…”，gold 明确说未提及）首轮 “Not mentioned.”（对）→ 复跑 “Harvard University.”（错；Harvard 只是参加会议）；LLM judge 三判均 incorrect。
- final verdict 共 3 条翻转（均非正确→非正确/正确→非正确）：factuse P21（incorrect→abstain）、factuse P38（incorrect→abstain）、plain P04（correct→incorrect）；A 4、B 5、C 2；det 7 条翻转。
- 全量 A/B κ：主 run 0.8716 → 复跑 0.9498；三判全同 93.8% → 96.3%；det vs LLM 一致 58.8% → 57.5%。
- **解读**：answerable 两臂分数与配对结论对采样稳定；ABS/refusal 类别对 reader 采样敏感（plain 1 题）；det 数字和格式/claim 指标更不稳。**“plain ABS 100%”只在主 run 成立；复跑 88.9%，报告必须同时给这两个数。** factuse ABS 两次 9/9，但样本仅 9，不能过度解读。

### 5.3 其他可复现性限制

- `temperature=0` 不等于逐字节确定（reader 47/80 文本不同；judge 单判漂移）；thinking=disabled 也如此。
- 只跑了一次主 reader；稳定性只复跑一次。更严格的重复（3 次以上、均值/方差）未做。
- reader 输入是公开 LoCoMo/LME 题面+记忆；模型可能在预训练见过；盲法只覆盖“输入隔离 + 臂盲”，不是训练数据盲/独立第三方盲。
- 结果/日志只读；H20 结果、预注册、包哈希、题集未改（测试会断言 H20 `llmReaderRun=false` 与 packet hash）。

## 6. 对“事实怎么用”这刀的回答

> 用户命题：下一刀砍“事实怎么用”这层——句首给结论、冒号起方案、结尾盖章，对上“冒牌的事实平铺”。H24 就是测：同一 top5、同一模型，只换这个“把事实用对”的指令，会不会更会用事实？

**已经做成的**：
- 格式纪律：factuse 100% 首行结论、97.5% 三章严格、2/2 方案题用冒号方案、100% 不确定声明；LLM judge 认 100% 结尾盖章。`plain` 0% 固定盖章/0% 方案。**“看起来像在用事实”这一层，factuse 确实做到了。**
- 旧值/更正：P10 是明确正例。plain 答 125（7/11 的更正值）；factuse 取最新 120（7/30）并把 300/400/125 列为旧值/冲突，结论和 gold 一致（LLM judge 判对；det 因太长误罚）。**说明“明确更正取最新 + 旧值说明”可被 prompt 教出来。**
- 多事件/聚合：P40 factuse 答 twice 并列洪水+车祸两事件，plain 只答 once；P11 440−250=190 也算对。**factuse 在“把多来源事实合起来”上有正向样例。**
- 引用/边界：96.8% 有依据引用，83.9% 引到 gold 会话；ABS 9/9 正确拒答；没有一题 correctWithoutGoldSession。**事实纪律没有诱发“乱编”（LLM judge unsupported 12.9%，低于 plain 22.6%）。**

**没做成的 / 没证据的**：
- 准确率只 +1 题（+3.2pp，CI 跨 0，p=1）；factuse 还输了 P22。**“格式/纪律”没有自动变成“更会用事实”。**
- **P22 的教训**：factuse 有跨会话/相对日期信息，也写了“不确定/旧值”，但把“14 天（已读完 14 天）< 一个月（开始约一个月前）”直接比大小，方向推反；plain 直接答对。**有格式不等于有正确的证据推理；时间方向/相对基准是下一刀。**
- **P14 的教训**：factuse 知道 7AM、2 小时、9AM 诊所营业时间，但把“上次 2 小时”当不适用，选择拒答；gold 要的是 7AM+2h=9AM。**“不硬编”与“该算就算”的边界没划清；读者过度保守。**
- **P32 的教训**：gold Under Armour 需要“喜欢 UA + 知名户外装备公司”的推断；factuse 按“没点名”拒答。**“证据不足不得硬编”在“likely/推断题”上会把可推断题拒掉；需要按题型/金标口径定义推断阈值。**
- **A 检索未变**：两臂 A 都是 5；top5 没召到的题，格式/事实纪律救不了（P21/P36/P37/P38/P39）。**下一刀若想继续提准确率，检索/召回与“聚合/相对日期/推断”比继续加格式更关键。**
- **方案题样本只有 2**（P17、P30）；P17 两臂都过，P30 两臂都因答案不在 top5 失败；`冒号起方案` 的收益没有在 n=2 上测出来。
- **旧值/冲突题样本只有 P10 一题**；不能说 factuse“普遍更会处理冲突”。
- **factuse 回答更长**：250 字约束未完全遵守（P17/P22/P40 等 200–600+ 字），det 长度帽直接误罚；若上线，需控制长度/去掉依据长文或给结构化字段，避免“格式赢了、det/时延输了”。

**一句话**：**factuse 把“事实呈现纪律”（结论先行、方案冒号、结尾盖章、旧值明说、多事件合并）做出来了，并在 P10/P40/P11 上有正例；但它没有显著提高准确率，也没解决时间方向（P22）、跨会话算术（P14）、推断阈值（P32）和检索缺口（A 5）。当前证据支持“继续打磨事实使用规则”，不支持“factuse 已让 reader 更会用事实/更准”。**

## 7. 失败分类、Hit@5 与“不该报的”

- 不应报：领先/SOTA/端到端/产品成绩/“事实用对层已解决”/“factuse 比 plain 准”；oracle 不是产品；n=40 的 +3.2pp 不显著。
- 可以报：
  - **LLM reader 在这 40 题 top5 上 answerable 58.1–61.3%**（CI 宽；n=31），比 H20 确定性 22.6% 高；ABS 主 run 9/9（复跑 plain 8/9）。
  - **factuse 相对 plain：+1 题，配对 2/28/1，CI −6.5~+16.1，p=1；方向偏正、不显著**。
  - **hit@5 − accuracy 从 61.3pp 缩到 22.6–25.8pp**；剩余失败 A5/B4–5/E1 2/C1；A 是两臂共同上限（5/31）。
  - **格式遵守可稳定做到**（head 100%、stamp 97.5%、plan 2/2），但唯一格式失败 P22 恰好也是内容错；格式与正确性要分开报。
  - **LLM judge 三判一致率 93.8%、κ 0.87**；det 与 LLM 二分类一致仅 58.8%、κ 0.28；det 不能当 LLM 主判。
  - **judge-only final 0 漂移；reader+judge answerable 分数稳定；ABS/格式/det 对措辞与采样敏感**。
  - **P14 的 H20 `goldAnswerInContext=true` 是巧合字面命中**（9AM 是诊所营业时间，不是到达时间）；提示 H20 的字面上下文诊断对聚合/推断题不可靠。

## 8. 是否扩样本 / 下一步建议

**建议：不直接拿当前 judge/det 口径扩到 200+100 出结论。** 理由：
1. 当前配对 Δ 只有 +3.2pp（1 题），CI −6.5~+16.1；n=40 只能给方向；扩样本会放大一个“事实纪律 vs 准确率”尚未分离的效应。
2. LLM judge A/B 3 类 κ 0.87，但可答拒答的 abstain/incorrect 口径仍有 4–5 条摇摆（P09/P21/P37/P38/P03）；A/B/C 中 A/C 同 prompt（C 不是第三独立 prompt），独立性有限；未做独立人工校准。
3. det-rubric-v1 与 LLM 答案严重不兼容（κ 0.28；ABS factuse 1/9 vs 9/9；P22 假阳；P10/P17/P40 假阴）；如果扩样本还带 det 对照，会把测量噪声当结果。
4. reader 复跑中 answerable 分数稳定，但 ABS plain 1 题翻转、P04 “Harvard University”；样本更大时 ABS/拒答与格式口径需要更稳的判分与人工校准。

**推荐顺序（如果继续）**：
1. **人工校准**：独立人工盲抽 30–50 条（重点：A-miss、B/E1、P14/P32/P22 类、ABS P04 类、det/LLM 分歧 38 条中抽 15 条）；做 κ/一致率；给出 P14/P32/P17 等 gold/口径裁决。**这是扩样本前的前置条件。**
2. **判官 v2**：3 个不同 prompt + 更明确的“可答拒答=abstain / 不可答=correct / 答错=incorrect”示例；对 `unsupported` 给更严定义与反例；C 用独立 prompt；最终多数/人工仲裁；report A/B/C 一致率与漂移。
3. **det-rubric v1.1（H20 原版不动）**：修英文拒答短语、比较题主张提取、偏好 gold、长度帽按 claim、多值/旧值；或明确弃用 det 作为 H24 主判，只保留 H20 对照。
4. **reader prompt v2（先小样本冒烟，不按 pilot 单题调）**：
   - 时间方向/相对基准（P22：finish 14 days 是“14 天前开始”，不是“14 天 < 一个月”）；
   - 可算的跨会话算术（P14：7AM + 2h；P11：440−250）要求先算再答，并给基准；
   - “证据不足”与“可推断题”边界（P32）——需要先定 gold 口径；
   - 事实纪律的 **ablations**：格式-only（结论/方案/盖章，不加多值/冲突/日期规则）vs 内容规则（多金标/聚合/相对日期/旧值）；当前 factuse 把两类规则捆在一起，无法归因 P10/P40 是格式还是内容规则起效。
5. **扩样本规模**：
   - 先 **100 answerable + 50 ABS heldout**（同协议、同 top5、三判+人工校准）：约 300 reader calls + 900 judge calls（主 run 是 80+240=320 calls；约 3.75×），token/成本可承受（主 run reader 输入 715,625 / 输出 5,353 tokens；judge 输入 42,777 / 输出 17,366，cache_read 163,034）；到时可给更窄 CI。
   - **200+100 全量**放在 v2 prompt/judge 校准通过后；约 600 reader calls + 1,800 judge calls（5.6× 主 run），并保留 pilot-40 冻结口径，不重挑题。
   - 不建议在 n=40 上写“显著/领先/端到端”；扩样本也只报“在固定 top5、固定模型、固定协议下的 answer-level pilot/扩大试点”。

## 9. 盲法边界（诚实版）

| 维度 | 做到 | 没做到/风险 |
|---|---|---|
| Reader 输入 | 直接 Messages API；仅 `system`（该臂 prompt）+ H20 packet.user（题面+top5 记忆）；无工具/文件/网络检索；无 gold/题型/判据/臂名/packet_id | 公开 LoCoMo/LME 题面/记忆可能被预训练见过；reader 知道自己在做记忆问答；只测 top5 输入，不测检索端；英文正文要求是作者加的 |
| Reader 臂盲 | 臂名不进 prompt/请求；两臂包相同 user；审计文件才带 arm | prompt 本身不同，模型能看出指令差异（这是 treatment）；作者设计 prompt，非第三方 |
| Judge 盲 | 盲包仅 `{judge_id, question, gold, answer}`；无臂/reader/packet_id；A/B/C 独立打乱 | judge 可从答案风格/长度/中文盖章推断可能来自哪种 reader；rubric 已要求只看事实；同模型家族；作者设计 prompt；reason 有噪声 |
| 独立人工 | 作者自查 17 条（主 run）+ 稳定性 P04 | **无独立人工盲评/校准**；未做第三方；P14/P32/P17 gold 裁决未做 |
| 复现 | prompt 哈希、打包哈希、3 判、stability 全保留、原始 answers/judge_packets/judgments 可复算 | `temperature=0` 不逐字节确定；主 run 只跑 1 次 reader；judge 3 判仍可能漂移；未做多次平均 |
| 安全 | token 运行时读，不落盘/日志；输出/答案/判分文件无凭据字段；测试扫描 | 使用 DSH account grant（`deepseek-account` 路由），非严格 `deepseek-official` API-key；本机无 `DEEPSEEK_API_KEY`；如需换路由需重跑 |

## 10. 文件 / 哈希 / 复现

**目录** `experiments/answer-eval/llm/`：
- `PROTOCOL.md`：预注册口径（prompt 哈希、三判、盲法、指标、prompt 修订说明）。
- `prompts/plain.system.txt`、`prompts/factuse.system.txt`、`prompts/judgeA.system.txt`、`prompts/judgeB.system.txt`。
- `run-readers.mjs`：纯 HTTP 调用 + 并发/重试/resume；token 从 `~/.dsh/.credentials.yaml` 运行时读，不打印/不落盘。
- `run-judges.mjs`：盲包、A/B/C 三判、det 对照、格式/citation/grounding、失败分类、配对 bootstrap/McNemar、κ、manifest。
- `lib/api.mjs`、`lib/format.mjs`、`lib/stats.mjs`。
- `results/`：
  - `reader_packets.jsonl`（80 条审计队列：arm+packet_id+system+user+hash；API 只发 system/user）
  - `answers.jsonl`（80 条答案+usage/耗时/stop_reason/prompt 哈希；无 token）
  - `reader_manifest.json`（reader 输入/输出/usage/错误）
  - `judge_packets.jsonl`（80 条盲包）、`judge_map.json`（盲底，私有）
  - `judgments.jsonl`（80 条，A/B/C/det/格式/citation/grounding/失败分类/原答案）
  - `per-question.json`（逐题可读表）、`summary.json`（全部指标/分歧/失败/主表）
  - `manifest.json`（judge 阶段：模型/参数/prompt/输入输出哈希/usage/parseErrors/盲法/prompt 修订/计数）
  - `run.log`、`run-readers.log`
  - `stability.json`（judge-only 与 reader+judge 复跑；含翻转列表与两次 metrics）
- 报告：本文件 `docs/答案级评测-LLM-reader-20261229.md`。
- 测试：`tests/fusion-answer-llm.mjs`（纯函数 + 落盘一致性 + 盲包/哈希/安全 + H20 未被改；不联网、不调 LLM；结果缺失自动 skip）。
  - `node --test tests/fusion-answer-llm.mjs tests/fusion-answer-eval.mjs` → **41/41 pass**（16 H24 + 25 H20；exit 0）。
  - `node scripts/run-fusion-tests-guard.mjs` → guard live-root PASS；**tests 388 / pass 386 / fail 2**（exit 1）。两个失败与本轮无关，单独跑也失败：`tests/fusion-conservation-runtime.mjs:64`（turns 日期边界）、`tests/fusion-life.mjs:482`（`self-due` 调度；expected `['want']` / actual `['self-due','want']`）；H24 16 项在 guard 内全过。未改这两个测试/对应 lib（超 H24 写范围）；记录见 `llm/results/guard.txt`，留给 lead/owner（疑似跨 00:00 时间敏感或并行改动）。
- H20 资产未改：`results/pilot-40/`（pilotHash `89c374ac…`；packets sha `cd062587…`；gold sha `28a67196…`）；`docs/答案级评测-预注册-20261229.md`、`docs/答案级评测-试点-20261229.md`、`lib/*`、`scripts/*`、live/profile/DSH/星图/版本均未改。

**主 run 固定哈希**：
- plain prompt `a8beceb4bfa3a75fafc86f072727e0c4904cf792dcc41285fe2b77325f551bb6`
- factuse prompt `a4a9f932e909fa1ac6de8573506a1b493a11a241840623381377c643c9cd528e`
- judgeA prompt `dc9d427228c2d544fa189ed3822ac35104124041a4a2be25214aa6eee4978da6`
- judgeB prompt `698823cc906c7a5b6df3c77a6359024ab5fe17e5dd010b6b8dd3c080d9d7eb6e`
- H20 pilotHash `89c374acceefcd0e965765bfe7adc7a58eb0d01071bdf91d998a45e09acce7c2`
- H20 reader_packets sha256 `cd062587ba852fe6…`；gold sha256 `28a671967b10734f…`；answers sha256 `aabfa65492109ee9524f8d2ae17a24c939c5647db00f386bf3307abf3e53e454`
- 主 run 调用：reader 80 次（input 715,625 / output 5,353 tokens；缓存读 105,469；27.1s）；judge 240 次（A/B/C；input 42,777 / output 17,366；缓存读 163,034）；parse error 0；`disputed=0`。
- 稳定性额外：judge-only 复跑 240 次 + reader+judge 复跑 80 reader + 240 judge；未计费/未报金额（使用 DSH account grant，无账单数字）。

**复现命令**：
```powershell
cd <仓库根目录>
node experiments/answer-eval/llm/run-readers.mjs --dry-run
node experiments/answer-eval/llm/run-readers.mjs                    # 80 reader
node experiments/answer-eval/llm/run-judges.mjs --dry-run
node experiments/answer-eval/llm/run-judges.mjs                      # 240 judge + det + summary/manifest
node --test tests/fusion-answer-llm.mjs
node scripts/run-fusion-tests-guard.mjs
```

## 11. 未做 / 待 lead 决定

- [ ] **独立人工盲评 ≥10 条**（本报告只有作者自查 17 条主 run + P04 稳定性；建议 lead/另一人抽 17 条表 + det/LLM 分歧 38 条中 15 条，记录 verdict/理由/一致率）。
- [ ] P14/P32/P17 的 gold/口径裁决（P14 应算 E1 还是 gold 太隐；P32 `likely` 推断是否允许；P17 preference gold 合格线）。
- [ ] 判官 v2 / 第三独立 prompt / 人工仲裁；特别是可答拒答=abstain 的统一。
- [ ] det-rubric v1.1（或明确弃用为 H24 主判）。
- [ ] reader prompt v2（时间方向/跨会话算术/推断阈值）与 ablations（格式-only vs 内容规则）。
- [ ] 是否扩 100+50 或 200+100；建议先做上面 1–4，再扩。
- [ ] 若必须严格 `deepseek-official` API-key 路由：提供 key/授权后，用同一 prompt/参数重跑并更新 manifest（当前是 DSH account grant 直连官方端点）。

> 本报告只覆盖 40 题 top5-r1 pilot；不覆盖检索 end-to-end、top10/oracle LLM、产品集成、全量 200+100；不构成“端到端/领先/SOTA”。
