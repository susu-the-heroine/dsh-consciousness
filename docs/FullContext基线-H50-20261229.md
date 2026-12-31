# H50 · Full-context 基线诊断（task-239）

> 只诊断；不改产品/live/包；不写 SOTA/领先/端到端；不动 H43–H48。数据/脚本/结果在 `experiments/answer-eval/fullctx/`。

## 0. 结论

- **40 题 LoCoMo answerable**（H26 20 + H33 20；4 类各 10；9 conv）：**top10 27/40=67.5%**，**full-conv 28/40=70.0%**；配对 **Δ+2.5pp**（bootstrap 95% CI **−10.0~+15.0**），**4 胜/3 负/33 平**，McNemar **p=1.0**。同 reader（deepseek-flash/temp0）、同 prompt（H26 full）下，**给全对话没有显著提升**。
- **差不在检索/上下文，主要在 reader 侧**：top10 的 13 道错里只有 **2 道**是金标 session 没进 top10；full 仍错 12 道（其中 10 道 top10 已有金标 session）；9 道两臂都错（8 道金标 session 在 top10）——全上下文给了也答错。
- **与外部 84–86 的差距不是“再多给上下文”能解释的**：full 70% 仍差 14–16pp；全对话已全给，剩下只能是 reader/prompt/judge/题面（外部 reader/judge 不同，**非同尺**）。
- **口径**：73% 是 LoCoMo+LME 混合；**LoCoMo-only 现有 top10 = 68/100**；本次选 40 现有参考 24/40=60%（不同 prompt、非配对）。

## 1. 设计

- 选样：H26 expansion + H33 heldout 的 LoCoMo answerable 各 20；每源每类 5（`sha256(seed:set:cat:packet_id)`，seed `h50:locomo:40:20261229`）；gold 用 H46，**未重造**。
- **top10**：H46 `reader-v2/data/packets_top10.jsonl`（10 sessions/题）。**full-conv**：该题所在 LoCoMo **conversation 级**全部 session（`session_1..N`，原始顺序/原文，无摘要），9 conv、均 **27.05 session/题**（19–31）；与 top10 同 block 格式；**不是 session 级、不是 top10**。
- 同 reader：`deepseek-flash`、`temperature=0`、`thinking=disabled`、`max_tokens=1024`；两臂同一 system prompt（**H26 full**，sha `cb9cb6f2…`），只换记忆上下文；无工具/联网/多臂。
- 判官：**H26 judge v2 A/B/C 三独立 prompt**；盲包仅 `{judge_id,question,gold,answer}`；多数；**0 tie**；240 判次、0 parse error。
- 统计：n=40（1 题=2.5pp）；Wilson 95% CI；配对胜/平/负；10k bootstrap；exact McNemar。**40 题只是 pilot，不能报小差异。**

## 2. 结果

| 臂 | 正确 | 准确率 | Wilson 95% CI |
|---|---:|---:|---|
| top10（10 sessions/题） | 27/40 | **67.5%** | 52.0–79.9% |
| full-conv（全部 sessions/题） | 28/40 | **70.0%** | 54.6–81.9% |

- 配对：full 胜 4（X074/X098/X101/Y068）、负 3（X114/Y072/Y089）、平 33；**Δ+2.5pp（−10.0~+15.0），p=1.0**。
- 来源：H26 11→13、H33 16→15（各 n=20；H33 本轮用 H26 full，原基线用 full_v3）。类别：single 9→9、**multi-hop 4→7**、temporal 8→7、open 6→5（各 n=10；只有 multi-hop 有局部信号，不显著）。
- 金标 session 覆盖：top10 **35/40**；top10 错 13 中仅 2 缺金标；full 错 12 中 10 道 top10 已有金标。**检索覆盖不是主要矛盾**。
- 两臂都错 9 道（X083/X089/X093/X096/X108/X110/Y056/Y076/Y078）：多值/计数/时间推断/同实体错值；全上下文都在 → **reader 抽取/聚合/推断 + judge/题面**。
- 反转 3 道：X114/Y089（full 更保守，说“国家没写”）、Y072（director/screenwriter 语义判错）——不是检索失败。
- 判官：三判全同 **75/80=93.75%**；A/B 3 类一致 96.25%、κ=**0.918**（二分类 97.5%、κ=0.941）；0 tie/parse。
- Token（API usage）：miss **1,168,868** / hit **460,928** / out **29,006**；320 调用（80 reader+240 judge）；均输入/题 top10 **9,744** / full **23,852**。成本内部记录，不对外。

## 3. 归因：差在检索还是 reader

- **不是检索/上下文**：同 prompt 下 10 sessions 换成全部 27 sessions 只多对 1 题；full 70% 远低于外部 84–86，且 full 12 错中 10 错 top10 已有金标 session。
- **是 reader 侧**：错误集中在多值/计数/时间推/“推断但未明说”/同实体错值；加上下文不修这些，还触发“没明说国家→拒答”的保守反转（X114/Y089）。
- **局部有检索成分**：multi-hop 4→7（X098/X101/X074），但 n=10、被 temporal/open 的 −1 抵消；不能当“检索已解”。
- **路线/分工**：优先 **H46 reader 策略**、**H48-B 符号证据表/校验**、**H48-C 人工 κ**；**H48-A 重排**/扩 top-k/full-context 对 70% 这层帮助有限（top10 覆盖已 35/40；H34/H27 已停）。H46 改 top10 reader；H48 做三案；H50 只给基线；不重跑旧结果。

## 4. 未做 / 边界

- 未做：60–100 扩样；LME full-context；ABS/Mem0/LME full；plain/多臂；人类独立 κ；top20；full_v3 两臂；重造 gold。
- 边界：n=40、CI 宽；9 conv；外部 84–86 是他人 reader/judge；judge v2 未经人类独立校准；full-conv token 约 top10 的 2.45×；H33 本轮 prompt 与原 full_v3 不同。
- 结论只到：**在这 40 题、这 reader/prompt/judge 下，full-context 相对 top10 无显著提升；差在 reader，不在检索/上下文。** 不写 SOTA/领先/端到端。
