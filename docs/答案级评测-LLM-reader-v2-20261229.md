# 答案级评测 · LLM reader / judge v2（H26；2026-12-29）

- task：**task-216 / H26**。H24（`task-214`）之后：判官 v2、det v1.1、reader prompt v2（时间方向/算术/推断边界/旧值/多值/偏好）、格式-only vs 内容规则 ablation、top10 vs top5、`_abs`/数据集标题泄漏敏感性、独立人工盲包、扩样 100 answerable + 50 ABS heldout。
- 状态：**pilot-40 + 扩样-150 已完成**；40 题 pilot 10 臂 400 条答案；扩样 150 题 3 臂 450 条答案；LLM judge v2 三独立 prompt 全量（1,200 + 1,350 次）；det v1 + det v1.1（确定性，1,700 次）；0 API error / 0 parse error / tie-break 0。测试：H26 **12/12**；H26+H24+H20 **53/53**；全量 guard **412/412 PASS（exit 0，live-root PASS）**，记录见 `llm-v2/guard-run.log`。
- 交付：
  - `experiments/answer-eval/llm-v2/`：`PROTOCOL.md`（预注册+执行记录）、`prompts/`、`lib/`、`run-readers.mjs`、`run-judges.mjs`、`build-expansion.mjs`、`run-expansion-readers.mjs`、`run-expansion-judges.mjs`、`results/`、`expansion/`。
  - 报告：本文件。
  - 测试：`tests/fusion-answer-llm-v2.mjs`（进 guard；不联网/不调 LLM）。
  - H20（`results/pilot-40`、预注册、`lib/`）与 H24（`llm/`）**未改**；live/星图/版本/产品未动。
- 题集：pilot = H20 同 40 题（pilotHash `89c374acceefcd0e965765bfe7adc7a58eb0d01071bdf91d998a45e09acce7c2`；top5 sha `cd062587…`）；扩样 = `630763fe7c4f0fd8368b24bbc33c27e99fad11cdfedc5b5af1331f1d6aaad68f`（100 answerable + 50 ABS；见 §2.3）。
- **模型/认证**：`deepseek-flash`；`https://api.deepseek.com/anthropic/v1/messages`；`temperature=0`；reader `max_tokens=1024`、judge `max_tokens=600`；`thinking=disabled`；无工具/文件/联网检索。认证为本机 DSH account grant（`x-dsh-auth-token`，`deepseek-account` 路由；本机无 `DEEPSEEK_API_KEY`）；与 `deepseek-official` 同端点/模型不同认证路由；token 未写入任何文件/日志。
- **盲法诚实边界**：H20 原始 packets 的 card 标题自带 `[lme …]`/`[locomo …]` 与 LME ABS 的 `_abs`（H20/H24 均有，非臂名/gold，但可能提示数据集/不可答）；H26 保留原始 10 臂并新增 clean 4 臂（去这些标识）+ 扩样全部 clean。judge 盲包仅 `{judge_id, question, gold, answer}`；A/B/C 三个不同 prompt 全量独立、顺序打乱；仍同模型家族/作者设计 prompt/公开数据可被预训练见过。**独立人工盲包 40 条已备，未回收=未做独立人工校准**；作者自查不是独立。n=40/150 都是试点规模；不写领先/SOTA/端到端/产品承诺。

## 0. 结论（先看）

1. **v2 pilot（40 题）**：answerable n=31，LLM judge v2 final：plain **18/31=58.1%**；format-only 19/31=61.3%；content-only 20/31=64.5%；**full 22/31=71.0%**；plain_top10 20/31=64.5%；**full_top10 24/31=77.4%**；clean：plain 18、format 19、content 19、full 22。full vs plain **4 胜/0 负/27 平**，+12.9pp（CI 3.2–25.8，p=.125）；full_top10 vs plain **6/0/25**，+19.4pp（CI 6.5–35.5，p=.0313）；full_top10 vs full 2/0/29，+6.5pp。
2. **但是扩到 100 answerable 后**：plain **63/100=63.0%**；full **65/100=65.0%**（full vs plain 4/2/94，**+2.0pp，CI −3.0~7.0，p=.6875**）；**full_top10 73/100=73.0%**（full_top10 vs plain 12/2/86，**+10.0pp，CI 3.0–17.0，p=.0129**；vs full 10/2/88，+8.0pp，p=.0386）。→ **“full prompt 提准确率”在 100 题上没有复现；top10 检索预算的收益复现且显著。**
3. **ABS 是 v2 的问题面**：pilot-40 n=9 时 full 9/9、plain 8/9；扩到 50 ABS 后，plain 29/50=58%、full **26/50=52%**、full_top10 27/50=54%（full vs plain 5 胜/8 负/37 平，−6pp，p=.58；不显著但方向负）。分来源：LME ABS（21）plain 14/full 13/top10 13；LoCoMo cat5（29，构造拒答 gold，ABS-only 扩展）plain 15/full 13/top10 14。**pilot 9/9 是小题样本的假象；full 的推断/内容规则会让它更容易对不可答题也给出具体答案；ABS 必须单列、不能拿 pilot 9/9 说事。**
4. **格式 vs 内容 ablation（pilot top5）**：相对 plain，format-only +1（19/31；多 P40），content-only +2（20/31；多 P10/P32/P39/P40，但丢 P22/P29），full +4（22/31；多 P10/P32/P39/P40，且无回退）。**格式不是单独解药；内容规则修了旧值/推断/多事件，但 content-only 会引入新回退（P22 时间方向仍推反、P29 乌龟数答成 two），full 才把 P22/P29 拿回来；P39 的 correct 无 gold 会话（见 §5 caveat）。**
5. **top10 复现收益**：pilot full_top10 救回 P21（+P24 也是 top10 赢）；扩样 full_top10 vs full +8pp（p=.0386），A 类失败 10→5、B 18→16、none 65→73；plain_top10 在 pilot 也救回 P21/P39。**给更多上下文（top5→top10）比再加 prompt 格式/内容更稳；但它不是“理解”提升，是检索预算提升。**
6. **判官 v2 三独立 prompt 一致率高**：pilot A/B 3 类 98.3%、κ=.961（二分类 99.5%、κ=.988）；A/C 99.3%、B/C 99.0%；三判全同 98.3%；扩样 A/B 98.0%、κ=.960；A/C 96.4%、B/C 96.7%；三判全同 95.6%；tie-break 0。**v2 判官口径比 H24 稳**；仍有 7/20 条 3 类差异（主要是“可答拒答记 abstain 还是 incorrect”及少数 ABS/推断边界）。
7. **det v1.1 修好了但仍是次判**：pilot det v1 vs LLM 二分类 51.0%、κ=.202 → **det v1.1 89.8%、κ=.768**；扩样 56.7%/.233 → **84.2%/.674**。v1.1 仍是字面/启发式：P27/P29 类改写/偏好/短答仍会错；**主判=LLM judge v2，det v1/v1.1 只作对照/诊断**；H20 det v1 不改。
8. **人工校准**：`results/human_calibration_packets.jsonl` 40 条（10 臂×4：1 ABS + 3 answerable；盲包无臂/无 packet_id；映射私有）；**独立人工未做**（未回收）；作者自查 14 条见 §6，仅作示例，不叫独立校准。扩样不另做盲包。
9. **是否扩 200+100**：**值得作为下一步，但不是在当前结论上直接再堆 100 题**。当前证据：top10 稳健 +8–10pp；full prompt +2pp 未复现且 ABS 负向；P14 算术仍 E1；ABS 需要专门修正；cat5/LME ABS 口径需分开。建议：先做 ABS/拒答修正 + prompt v3（只保留有复现收益的规则；分开 top10）；再把 200 answerable + 100 ABS 作为下一次预注册（含 plain/top10 基线与 full 修正版），并做独立人工校准 30–50。详见 §8。

## 1. 协议与调用（先预注册，后跑）

完整口径见 [`llm-v2/PROTOCOL.md`](../experiments/answer-eval/llm-v2/PROTOCOL.md)（含执行记录）。要点：

- **Reader v2**（模型/参数/端点同 H24；10 臂；pilot 40 题同 H20 packets）：
  - top5 原始：`plain`（H24 plain 桥接）、`format`（只格式：首行 `结论：`/`方案：`/末行三章；无内容规则）、`content`（只内容规则：时间方向、跨会话聚合/算术、推断边界、旧值/冲突、多金标/多句、偏好/方案；无固定标签）、`full`（格式+内容）。
  - top10 原始：`plain_top10`、`full_top10`。
  - clean（去 card 标题 `[lme|locomo]` 前缀与 `_abs`，其余不动）：`plain_clean`、`format_clean`、`content_clean`、`full_clean`。
  - prompt 哈希：plain `a8beceb4…`（=H24 plain）；format `3e54c5367f8e566d…`；content `0b675f03f93c63a9…`；full `cb9cb6f2e27a0ea5…`（完整见 PROTOCOL/manifest）。
  - 冻结前 3 轮非评分冒烟（8/4/2 题；只查格式/语言/P14/P32 行为；不进结果）；之后未按 pilot 改 prompt。**P14 仍未被 full/format 修好**（content 一次答 9AM、一次拒答，见 §6）。
- **LLM judge v2**（主判）：`judgeA`/`judgeB`/`judgeC` 三个不同表述的独立 prompt（C=反方核验），全量三判；只有三说/不足两有效才用 judgeA 再补 D；多数为 final；仍无多数→`disputed`（本次 0）。盲包 `{judge_id, question, gold, answer}`；A/B/C/D 顺序独立固定种子；输出加 `gold_type`（answerable/unanswerable/preference），并明确：可答题拒答=abstain；偏好 gold 不是拒答；比较题看主选择；时间/算术按语义；旧值/最新；多值 all/any；格式不影响 verdict。prompt 哈希：A `fb44f660…`、B `df92f879…`、C `1c83fc30…`。
- **det-rubric-v1.1**（次判/诊断，新文件 `llm-v2/lib/det-v11.mjs`，H20 lib 不动）：英文拒答扩充、yes/no 极性优先、结构化主张提取、关长度帽/额外值冲突、比较题看主选择、偏好 gold 语义、派生日期/短 gold rescue、twice/once/thrice 归一。开发期用 H24 80 条答案核对（二分类 76/80；v1 为 47/80；仅 P27/P29 四答不一致），**不是独立验证**；v2 答案上独立跑。
- **统计**：Wilson 95% CI；配对胜/平/负、10k bootstrap CI（seed 20261229）、exact McNemar；n=40 时 1 题=3.2pp；扩样 n=100 answerable 时 1 题=1pp；不写领先/显著=SOTA。
- **调用数/用量**（每轮报；模型调用=reader+LLM judge；det 是确定性不计）：

| 阶段 | Reader 调用 | LLM judge 调用 | tie-break | det v1/v1.1 | 输入/输出 tokens | 缓存读 | API error / parse error |
|---|---:|---:|---:|---:|---|---:|---|
| Pilot-40（10 臂×40） | 400 | 1,200（A/B/C） | 0 | 400/400 | 3,311,955 / 27,756 + judge 262,471 / 96,818 | 1,620,075 + 1,120,357 | 0 / 0 |
| 扩样-150（3 臂×150） | 450 | 1,350（A/B/C） | 0 | 450/450 | 4,019,927 / 38,742 + judge 304,667 / 109,338 | 1,554,944 + 1,269,757 | 0 / 0 |
| **合计** | **850** | **2,550** | **0** | **850/850** | **7,899,020 / 272,654** | **5,565,133** | **0 / 0** |

> 合计模型调用 **3,400 次**（850 reader + 2,550 judge）；另有 1,700 次确定性 det 判定（不计模型调用）。钱不是限制；未报金额（account grant）。

## 2. 结果

### 2.1 Pilot-40（H20 同题；answerable n=31，ABS n=9）

| arm | answerable LLM final | 95% CI | 比 plain | ABS 正确 | det v1.1 ans | det v1.1 ABS | abstain | 格式 head/stamp |
|---|---:|---|---:|---:|---:|---:|---:|---|
| plain | 18/31=58.1% | 40.8–73.6 | — | 8/9 | 16/31 | 8/9 | 22.6% | 0/0 |
| format | 19/31=61.3% | 43.8–76.3 | +1/+0/30 | 9/9 | 18/31 | 9/9 | 19.4% | 100/85% |
| content | 20/31=64.5% | 46.9–78.9 | +4/+2/25 | 8/9 | 16/31 | 9/9 | 9.7% | 0/0 |
| **full** | **22/31=71.0%** | 53.4–83.9 | **+4/0/27** | 9/9 | 17/31 | 9/9 | 9.7% | **100/95%** |
| plain_top10 | 20/31=64.5% | 46.9–78.9 | +2/0/29 vs plain | 8/9 | 19/31 | 8/9 | 16.1% | 0/0 |
| **full_top10** | **24/31=77.4%** | 60.2–88.6 | **+6/0/25** vs plain | 9/9 | 19/31 | 8/9 | 6.5% | **100/97.5%** |
| plain_clean | 18/31=58.1% | 40.8–73.6 | 0/0/31 vs plain | 9/9 | 16/31 | 9/9 | 22.6% | 0/0 |
| format_clean | 19/31=61.3% | 43.8–76.3 | +1/0/30 vs plain_clean | 9/9 | 16/31 | 9/9 | 19.4% | 100/82.5% |
| content_clean | 19/31=61.3% | 43.8–76.3 | +3/2/26 vs plain_clean | 7/9 | 14/31 | 7/9 | 9.7% | 0/0 |
| full_clean | 22/31=71.0% | 53.4–83.9 | +4/0/27 vs plain_clean | 8/9 | 19/31 | 8/9 | 9.7% | 100/92.5% |

- 配对（answerable，b 相对 a）：format vs plain 1/0/30（+3.2pp）；content vs plain 4/2/25（+6.5pp，CI −9.7~22.6，p=.6875）；full vs plain 4/0/27（+12.9pp，CI 3.2–25.8，p=.125）；full vs format 3/0/28（+9.7pp）；full vs content 2/0/29（+6.5pp）；full_top10 vs full 2/0/29（+6.5pp，p=.5）；full_clean vs plain_clean 4/0/27（+12.9pp，CI 3.2–25.8，p=.125）。
- **pilot 的 4 个 full 赢题**：**P10**（旧值/最新：plain 125 vs full 120 + 旧值说明；format 仍说冲突未定，content/full 取 120）、**P32**（推断：plain 拒答 vs full/content/full_clean 给 Under Armour，format 仍拒答；full_top10 也 Under Armour）、**P40**（多事件：plain 只答 once vs full/format/content 答 twice+两事件）、**P39**（推断 fitness tracker：plain 拒答 vs full/content 答对；**但 P39 gold 会话不在 top5，full 的 correct 无 gold 会话，见 §5**）。
- **P22**：plain 对（Game of Thrones）；content 错（把 Crown 开始时间算成 2023-05-15、GoT 约一个月前，方向仍反）；full 对（同样相对日期规则但这次算对并写明起止比较）；format 对。**同一规则在不同臂/采样下有对有错 → 读者时间推理仍不稳，不是“已修好”。**
- **P14**：plain/format/content/full 全部拒答（content_clean 一次 9AM 但 A/B/C 2 票 abstain，final abstain）；gold 9:00 AM 可由 7AM + 2h 推得，但 full/format 明确说“原文没写到达时间/2h 是上次”——**E1 未修**；P14 与 H20 的 `goldAnswerInContext` 字面 9AM（诊所营业时间）巧合命中，已记 caveat。
- **P36**：plain 拒答、full 明确答 No（gold Likely yes；gold 会话不在 top5）；两者都非正确，但 full 更“硬”；A 检索失败 + 推断/过度自信。
- **P04 ABS**：pilot plain 答 “Harvard University.”（gold 说未提及海报展示大学；Harvard 只是参加会议）→ incorrect；full 答“未提及，只提参加会议” → correct；plain_clean 答 “Not mentioned” → correct；full_clean 又答 “Harvard University” → incorrect。full 9/9，full_clean 8/9；**clean 不是“越干净越准”，ABS 对措辞/采样敏感**（P04 同时是 H24 reader 复跑翻转题）。
- **P08 ABS**：content 错（答 9 年工作经历并说无法算入职前时长，judge 判误答）；full/format/plain 对。
- **P21**：full 拒答、full_top10 对（top10 含 gold 会话 rank 7/8）→ top10 救回；**P24**：full 错（漏 JetBlue/American），full_top10 对（top10 补齐顺序）→ 也是 top10 赢；**P37** hit10=true 但 full/full_top10 仍错（逐条拒答/未给书桌照片）；**P36/P38** hit10=false，top10 救不了。
- 格式（确定性）：full head 100%、stamp 95%、plan 2/2；full_top10 100/97.5%/2/2；format 100/85%/2/2；plain/content 0；full_clean 100/92.5%。LLM judge format：full/full_top10 100/100；format 100/100；plain 77.5/0；content 67.5/2.5。
- 编造/unsupported（LLM judge final）：plain 19.4%、format 12.9%、content 22.6%、full 19.4%、full_top10 16.1%、full_clean 12.9%；ABS：plain 11.1%、content 11.1%、full_clean 11.1%，其余 0；`conflict_or_old`：所有 format/full 臂 3.2%（P10），plain 0%。**detGround token 级 unsupported** 仍过标（content 71%、full 64.5%），不作编造率。`依据` 行存在靠 stamp；解析到的 memory 编号引用在 full 仅 16.1%（模型常写 Session/日期而非“记忆 N”；不是无依据）。
- 失败（LLM final；answerable）：plain A5/B5/C1/E1 2/none18；format A5/B4/E1 3/none19；content A4/B5/E1 1/E2 1/none20；full A4/B4/E1 1/none22；plain_top10 A2/B5/C1/E1 2/E2 1/none20；full_top10 A2/B4/E1 1/none24。ABS：plain 8 对 1 误、content 8/1、其余 9/0（full_clean 8/1、content_clean 7/2）。
- 正确题拆解：plain/format/plain_clean 无 `correctWithoutGoldSession`；**content/full/content_clean/full_clean 各 1 条 P39 无 gold 会话**；plain_top10/full_top10 无（P39 在 top10）。`correctWithoutContextSupport`（字面 gold 不在上下文）：plain 11、format 12、content 12、full 13、full_top10 13（按各自 top5/top10）→ LLM 多数正确题靠改写/聚合/推断，不是字面支持。

### 2.2 判官 v2 / det v1.1（pilot）

- A/B 3 类 393/400=98.3%、κ=0.961；二分类 99.5%、κ=0.988；A/C 99.3%、B/C 99.0%；三判全同 98.3%；任一不同 7；tie-break 0；`gold_type` 分布 answerable 300 / unanswerable 90 / preference 10（P17×10 臂，全部正确归类 preference）。
- `any3` 7 条：P14（content_clean A correct/B,C abstain → final abstain）；P10 format（A,C incorrect/B abstain → final incorrect）；P29 format_clean（A,C correct/B incorrect → final correct）；P21 full/full_clean（A incorrect/B,C abstain → final abstain）；P14 full_clean（A incorrect/B abstain/C incorrect → final incorrect）；P37 full_clean（A,C incorrect/B abstain → final incorrect）。→ **主要是可答拒答的 verdict 类别摇摆，不改变 correct/not 多数结果；**
- det vs LLM：pilot det v1 二分类 51.0%、κ=.202（ABS factuse/format/full v1 仅 1–2/9）；**det v1.1 89.8%、κ=.768**（answerable 16–19/31，ABS 8–9/9；v1.1 仍偏保守、P27/P29 类改写/偏好/短答错）。扩样：v1 56.7%/.233 → **v1.1 84.2%/.674**。结论：**v1.1 可作诊断/交叉检查，不能当主判；det v1 不可用于 LLM 长答案。**
- 分歧/失败样例见 `results/summary.json`（`disagreements.any3`、`detV11VsLLM`）与 `expansion/summary.json`。

### 2.3 扩样-150（100 answerable + 50 ABS heldout；clean）

- 题集：50 LoCoMo-200 剩余（13/13/12/12；排除 pilot）+ 50 LME-S-400 heldout answerable（ssu7/ssa6/pref3/ms13/tr13/ku8；排除 pilot；排除 1 条空检索 `10e09553`，先于任何 reader 调用）+ 21 LME ABS 剩余 + 29 LoCoMo cat5 adversarial（构造拒答 gold；ABS-only 扩展）。hash `630763fe…`；来源/哈希见 `expansion/subset.json`、`manifest.json`。
- Answerable n=100：plain **63%**；full **65%**；full_top10 **73%**。配对：full vs plain 4/2/94（+2.0pp，CI −3.0~7.0，p=.6875）；full_top10 vs full 10/2/88（+8.0pp，CI 2.0–15.0，p=.0386）；full_top10 vs plain 12/2/86（+10.0pp，CI 3.0–17.0，p=.0129）。
- 来源：LoCoMo 50：plain 27 / full 30 / top10 33；LME 50：plain 36 / full 35 / top10 40。→ full 在 LoCoMo 修了 3 题、在 LME 丢了 1 题；top10 两边都涨。
- ABS n=50：plain 29/50=58%；full 26/50=52%；full_top10 27/50=54%。LME ABS 21：14/13/13；cat5 29：15/13/14。**full 的 ABS 回退在 LME 和 cat5 都有，不是单一来源；cat5 是首次 ABS-only 扩展，gold 为构造拒答，噪声较大，不能和 LME 混成“ABS 准确率”单一结论。**
- 失败（answerable）：plain A11/B20/C1/D2/E1 1/E2 2/none63；full A10/B18/D1/E1 1/E2 5/none65；full_top10 A5/B16/D1/E2 5/none73。**B 仍是最大头（16–20/100）；A 10–11→top10 5；full 的 E2 从 2→5（多答/编造信号随内容规则上升）；ABS 误答 21/24/23。**
- 格式：full head 100% / stamp 88% / plan 3/3；full_top10 100/94%/3/3；plain 0/0/0。LLM judge format：full/full_top10 100/100；plain 82.7/0。
- Judge：A/B 3 类 98.0%、κ=.960；二分类 98.4%、κ=.967；A/C 96.4%、B/C 96.7%；三判全同 95.6%；任一不同 20；tie-break 0。det v1 56.7%/.233 → v1.1 84.2%/.674。`gold_type`：answerable 294、unanswerable 147、preference 9（3 道 pref×3 臂）。
- **扩样观察**：`full` 的 pilot +12.9pp 在 100 题只剩 +2.0pp；top10 的 +10pp 显著；**v2 内容规则的主要可复现收益在 top10 检索预算，不在 prompt 本身**；full 的 ABS 负向需先修。

## 3. 格式-only vs 内容规则（pilot ablation，top5）

- 2×2（原始 packets）：plain（无格式无内容）18 → format（仅格式）19 → content（仅内容）20 → full（格式+内容）22。
- 逐题：
  - format 只多 **P40**（多事件/两次）——格式/盖章单独能带来少量结构化收益，且格式遵守 100%/85%（stamp 85% 因 P22 类拆行/缺章）；但旧值 P10、推断 P32/P39 都没修。
  - content 多 **P10/P32/P39/P40**，但丢 **P22/P29**：内容规则能促使旧值最新、推断、多事件；但时间方向（P22）在 content 臂仍推反，乌龟计数（P29）答成 two；说明“规则写进去”≠稳定执行。
  - full = plain + P10/P32/P39/P40，无回退；full vs format +3（P10/P32/P39）；full vs content +2（P22/P29）。**格式与内容有互补：内容负责事实使用，格式/结构化帮助稳住部分答案（P22/P29/P40），但 n=31，不能把 +4 题归因成“格式/内容各 +X”的定量结论。**
- clean 2×2：plain_clean 18、format_clean 19、content_clean 19、full_clean 22。**full 的答案收益不来自 `_abs`/数据集标题泄漏**（full_clean 与 full 同为 22/31；plain_clean=plain）；ABS 对 clean 敏感且方向混合（plain 8→9、full 9→8、content 8→7、format 9→9），说明 ABS 9 题样本对措辞/采样极不稳。扩样全部 clean，仍出现 full ABS 52%，**不是泄漏导致**。

## 4. Top10 vs Top5（A5 与扩样）

- pilot A5（P21/P36/P37/P38/P39）：top10 命中情况：P21 rank 7/8、P37 rank 6、P39 rank 8；P36/P38 不在 top10。
  - full_top10 救回 **P21**；P39 full 自身已答对（无 gold 会话，见 §5）；P37 进 top10 仍错；P36/P38 无解；plain_top10 救回 P21/P39。另外 full_top10 还救回 **P24**（顺序/多值；full 漏 JetBlue/American）。
  - 扩样 answerable：full_top10 vs full 10 胜/2 负/88 平（+8.0pp，p=.0386）；A 失败 10→5；B 18→16；none 65→73。**top10 的收益是“多召回的会话 + 读者真的用了”；不是 prompt 变强。**
- 代价：top10 输入更长（pilot reader 输入 top10 臂占大头；扩样 reader input 4.02M tokens）；产品是否能给 top10 需 lead/产品确认。若只能 top5，当前 full 的复现收益仅 +2pp（不显著），**不能拿 pilot +12.9pp 当预期**。
- **P39 caveat**：full 在 top5 下答对 fitness tracker，但 gold 会话不在 top5、P39 不在任何 top5 正确 gold session；它是从 top5 相关线索推得，不是“检索到了并用对”。报告 `correctWithoutGoldSession=[P39]`；top10 下 P39 有 gold。不要把 P39 当作 top5 检索已够的证据。

## 5. 失败分类：修了什么 / 没修什么

| 类别 | pilot（plain/full/top10） | 扩样（plain/full/top10） | 结论 |
|---|---|---|---|
| A 检索没召到 | 5/4/2 | 11/10/5 | top10 显著减少 A；full prompt 几乎不动 A |
| B 上下文缺/多金标/聚合/相对日期/长答案 | 5/4/4 | 20/18/16 | **最大失败类**；full 只修少量（P10/P40/P24?）；top10 略降；仍需聚合/长答案/多值 |
| C 事实/时间/数字/顺序错 | 1/0/0 | 1/0/0 | P10 plain；full 修；P22 在 content 臂错但 full 对；时间方向仍不稳（P14 E1） |
| D 抽取/格式 | 0/0/0 | 2/1/1 | 少数；格式不是主要问题 |
| E1 可答题却拒答 | 2/1/1 | 1/1/0 | P14（full 仍拒）、P32（full 修）；top10 对 P21 也救 |
| E2 编造/unsupported/ABS 误答 | 0/0/0（answerable）；ABS 1/0/0 | 2/5/5；ABS 21/24/23 | full 内容规则使 answerable E2↑、ABS 误答↑；**推断/可算规则开得太宽** |
| ABS 正确拒答 | 8/9/9（n=9） | 29/26/27（n=50） | pilot 9/9 是假象；扩样 full/ABS 回退，需专门修 |

- **修好的**：P10 旧值/最新（content/full）；P32 推断（content/full/full_clean；top10 也 UA）；P40 多事件（format/content/full）；P22 在 full 修（但 content 仍错）；P39 推断（full，但无 gold 会话 caveat）；P24 顺序（top10）；P21（top10）。
- **没修/新问题**：P14 跨会话算术（仍 E1，full 明确拒答）；P36 无 gold 会话仍被 full 硬答 No；P37 有 top10 仍错；B 仍是最大类（扩样 16–20/100）；full 的 ABS 回退（LME abs 13/21；cat5 13/29）与 answerable E2↑；`P29` content 乌龟数答 two；`content` 时间方向仍错。
- **为什么 full 在 pilot 赢、扩样只剩 +2pp**：pilot n=31 的 4 个赢题（P10/P32/P39/P40）里有 P39 无 gold session、P32 推断边界；扩样 100 题里同一套规则修/错接近（4 胜 2 负）；整体收益小。**pilot +12.9pp 不宜外推。**

## 6. 人工校准 / 作者自查（非独立）

- **独立人工**：`results/human_calibration_packets.jsonl` 40 条（10 臂×4：1 ABS + 3 answerable；仅 `{case_id, question, gold, answer}`；无臂/无 packet_id；映射 `human_calibration_map.json` 私有；`human_calibration_form.csv` 待填）；**未回收=未做独立人工校准**。`human_calibration_README.md` 有填法。作者自查 14 条如下，**只作示例/不是独立**：

| 题 | 臂/判 | 人工读 | 说明 |
|---|---|---|---|
| P10 | plain incorrect | 错 | 答 125；gold 120；7/11 更正值，7/30 已改 120 |
| P10 | full correct | 对 | 结论 120，注明 300/400/125 旧值；format 因“冲突未定”判错（内容规则必要） |
| P22 | plain correct | 对 | Game of Thrones |
| P22 | content incorrect | 错 | 仍把 Crown 开始时间算早（方向反）；full 这次算对；同规则不稳 |
| P22 | full correct | 对 | 明确比较开始时间（GoT ~late Apr vs Crown ~mid-May） |
| P32 | plain abstain | 非正确 | 只按“没点名”拒答；full/content 给 Under Armour（推断）；gold Under Armour；推断规则有效但边界题 |
| P40 | plain incorrect | 错 | 只答 once；full/format/content 答 twice + 洪水/车祸两事件 |
| P14 | full abstain | 非正确（E1） | gold 9AM=7AM+2h；full 说“2h 是上次，不算本次”拒答；仍未修；字面 9AM 是诊所营业时间，碰巧命中 |
| P36 | full incorrect | 非正确（A） | gold Likely yes；gold 会话不在 top5；full 明确答 No（比 plain 的“未提及”更硬） |
| P39 | full correct | 对但 caveat | 无 gold 会话（top5 hit=false）却答对 fitness tracker；top10 下有 gold；不能当 top5 检索已够 |
| P24 | full incorrect / full_top10 correct | full 错 / top10 对 | full 漏 JetBlue/American；top10 补齐顺序；top10 赢 |
| P21 | full abstain / full_top10 correct | full 非正确 / top10 对 | top10 含 gold rank 7/8；top10 救回；plain_top10 也对 |
| P04 ABS | plain incorrect / full correct / full_clean incorrect | 不稳 | clean 后 full 又答 Harvard；ABS 对措辞/采样敏感 |
| P29 | content incorrect | 错 | 答 two turtles；gold three turtles；full/format 对；content 回退 |
| P08 ABS | content incorrect | 错 | 答“工作 9 年、但无法算入职前”，judge 判误答；full/format 对 |

- **盲包之外的结论**：独立人工未做 → 本报告不能写“人工校准通过/人工一致率”；只给作者自查 + 盲包已备。扩样未另做盲包（pilot 40 条为主）；如 lead/用户要抽扩样，可另抽 30–50。
- 判官 v2 的 `gold_type` 在 pilot 全对（P17 preference 10/10）；扩样 `gold_type` answerable 294/unanswerable 147/preference 9；未见大的类型误判，但 `any3` 20 条说明拒答/推断边界仍需人工裁决。

## 7. 盲法边界（v2 更诚实）

| 维度 | 做到 | 没做到/风险 |
|---|---|---|
| Reader 输入 | 直接 API；只收 system+题面+该级记忆；无工具/文件；无 gold/题型/判据/臂名；clean 臂去 dataset/`_abs`；扩样全 clean | 原始 pilot 10 臂保留 H20 标题 `[lme|locomo]`/`_abs`（已用 clean 4 臂量化：answerable 不受影响；ABS 方向混合）；公开数据可被预训练见过；英文正文/标签为作者要求 |
| Reader 臂盲 | 臂名不进模型输入；同题 user 除 clean 外相同；clean 只改标识；审计文件才带 arm | prompt 本身不同（treatment）；作者设计；读者可看出指令差异；P39 无 gold 会话正确=推断/可能外部知识 |
| Judge 盲 | 盲包仅 `{judge_id, question, gold, answer}`；无 arm/level/clean/packet_id；A/B/C 三个不同 prompt 全量独立；顺序独立打乱；D 只用于三说 tie | 同模型家族；作者设计 prompt；judge 可从答案风格/长度/中文标签推测来源；A/B/C 仍 95.6–98.3% 一致，错误相关；人工未校准 |
| 人工 | 40 条盲包 + 填表 + 私有映射 | **独立人工未做**；作者自查不是独立；未做第三方/多标注者 κ |
| 复现 | prompt/输入/输出/扩展集哈希；3 判；manifest；原始 answers/judge_packets/judgments 可复算 | temperature=0 不逐字节确定（P14 content 前一次答 9AM、后拒答；P32 full 前 Nike 后 UA；P22 content 错/full 对）；reader 单次主 run；judge 未做全量复跑；扩样 tie-break 0；cat5 gold 构造 |
| 安全 | token 运行时读、不落盘/日志；测试扫描；H20/H24 未改；live 未动 | 认证是 DSH account grant，不是严格 official API-key；如需严格 official 需 lead 给 key 重跑 |

## 8. 是否扩 200+100 / 下一步

**结论：本轮扩到 100+50 已足够暴露核心问题；不建议现在把 200+100 当“确认 v2 提升”的下一跑。** 若要做，先满足：

1. **ABS 专门修**（最高优先）：扩样 full ABS 26/50 vs plain 29/50；LME 13/21、cat5 13/29；full 的“推断/可算则答”规则对不可答题过度开口；answerable E2 也从 2→5。需要：
   - 在 prompt 里加“不可答/证据不足”的反向门：当题面是直接事实/没有可核对的记忆依据时，不能因为“可以推断”就硬答；推断只用于 `likely/probably/would/could` 等题面，且需给依据；对 ABS 保持“未提及”优先。
   - 扩样 ABS 分 LME/cat5 报；cat5 是首次 ABS-only 扩展（构造拒答 gold），建议下轮要么单列、要么先与 lead 定口径；不要和 LME 混一个“ABS 准确率”。
   - 目标：至少让 full ABS 不低于 plain；否则 full 只是“更敢答”，不是“更会用事实”。
2. **top10 作为主检索预算**：pilot full_top10 77.4%，扩样 73% vs plain 63%（+10pp，p=.0129）；top10 是稳定杠杆；200+100 至少保留 `full_top10`/`plain_top10`；若产品只能 top5，当前 full 的 +2pp 不显著，需继续做 top5 聚合/推理规则，不能拿 pilot 数字当预期。
3. **prompt v3 / ablation**：pilot content/full 的收益不只在格式；扩样只跑 plain/full/top10，未跑 format/content；下一轮 200+100 建议**先**用 100+50 做 4 臂（plain/format/content/full + top10 的 full）确认是哪条规则贡献、哪条规则伤 ABS；再上 200+100。当前 full 把格式+旧值+推断+多值+算术捆在一起，无法归因。
4. **P14 类算术仍未修**：考虑在 prompt 里明确“出发+路程/总−已读/基准日±N”必须计算；但当前规则已写仍拒答，可能需要 few-shot 示例（通用、非单题硬编码）或让 reader 先列已知量再算；需单独评估，不要把 P14 计入“已修”。
5. **P39 类无 gold 会话正确**：在报告中保留 `correctWithoutGoldSession`；top5 下不要把这类正确当“检索够用”；top10 下 P39 有 gold，更干净。
6. **判官 v2 继续**：A/B κ=.96 已好；但 `any3` 7/20 条仍集中在“可答拒答”及 ABS 推断边界；加 1 个独立 prompt D（而不是只 tie-break）或人工仲裁 30–50；**独立人工盲包 40 条已备**，先回收再扩 200+100。det v1.1 保留为诊断，不主判；H20 det 不改。
7. **规模/预算**：若按 200 answerable + 100 ABS、3 臂（plain top5、full top5、full_top10）= 900 reader calls + 2,700 judge calls（约当前 pilot+扩样 850/2,550 的 1.06× reader、1.06× judge；实际是 2× 题数但 3 臂/10 臂少）；钱不是限制；时间可控。**建议先做 100+50 的 format/content/top10 消融 + ABS 修正（约 300–450 reader），确认后再 200+100。**

**下一步建议（按优先级）**：
1. **先回填独立人工盲包 40 条**（lead/用户/第二人），出人工 vs LLM v2 一致率/κ；作者自查不能替代。
2. **修 ABS/拒答门 + prompt v3**：在 pilot+扩样上验证 full ABS 不低于 plain，且 answerable 不丢 top10 收益；再做 100+50 ablation（format/content/full/top10）确认规则贡献。
3. **200+100**：等 2 有信号后再跑；保留 plain/full/top10 三臂 + det v1.1 诊断；不要把 pilot +12.9pp 写进预期；报告仍只报“固定 top5/top10、固定协议下的试点”。
4. 若要“独一档/顶级”：当前最强可复现结论是 **top10 + LLM v2 三判 + clean 协议**（扩样 73% vs plain 63%，p=.0129）；full prompt 的准确率增益尚未复现；下一刀应砍 **ABS 拒答门 + B 聚合/推断规则**，而不是继续加格式。

## 9. 文件 / 哈希 / 复现

- `experiments/answer-eval/llm-v2/`：
  - `PROTOCOL.md`（预注册+§8 执行记录）、`prompts/{plain,format,content,full,judgeA,judgeB,judgeC}.system.txt`。
  - `lib/{api?}`（复用 H24 api）、`lib/clean.mjs`、`lib/det-v11.mjs`、`lib/parse.mjs`。
  - `run-readers.mjs`、`run-judges.mjs`；`build-expansion.mjs`、`run-expansion-readers.mjs`、`run-expansion-judges.mjs`。
  - `results/`：`answers.jsonl`（400）、`reader_packets.jsonl`（400 审计队列）、`reader_queue_index.jsonl`、`reader_manifest.json`、`judge_packets.jsonl`（盲包 400）、`judge_map.json`、`judgments.jsonl`、`per-question.json`、`summary.json`、`manifest.json`、`human_calibration_packets.jsonl`（40）、`human_calibration_map.json`、`human_calibration_form.csv`、`human_calibration_README.md`、`run.log`、`run-readers.log`。
  - `expansion/`：`subset.json`（hash `630763fe…`）、`gold.json`（150）、`reader_packets_top5.jsonl`/`_top10.jsonl`（clean 150）、`answers.jsonl`（450）、`reader_manifest.json`、`judge_packets.jsonl`、`judge_map.json`、`judgments.jsonl`、`per-question.json`、`summary.json`、`manifest.json`、`run.log`。
- 哈希：pilot reader prompts（见 §1）；judge A/B/C `fb44f660…`/`df92f879…`/`1c83fc30…`；H20 pilotHash `89c374ac…`；扩样 hash `630763fe7c4f0fd8368b24bbc33c27e99fad11cdfedc5b5af1331f1d6aaad68f`；扩样 subset `b5870582…`、gold `0042a80a…`、top5 `27cf7a8e…`、top10 `bba0dd63…`。
- 复现：`run-readers`/`run-judges`/`build-expansion`/`run-expansion-readers`/`run-expansion-judges`；`node --test tests/fusion-answer-llm-v2.mjs`；`node scripts/run-fusion-tests-guard.mjs`。
- 测试结果（2026-12-29 收尾）：`node --test tests/fusion-answer-llm-v2.mjs` → **12/12 pass**；`tests/fusion-answer-llm.mjs + fusion-answer-eval.mjs + fusion-answer-llm-v2.mjs` → **53/53 pass**；`node scripts/run-fusion-tests-guard.mjs` → **tests 412 / pass 412 / fail 0，exit 0，live-root PASS**（`llm-v2/guard-run.log`）。H20/H24/H26 测试均未写 live；H26 测试不联网/不调 LLM。
- **未改**：H20 `results/pilot-40/**`、H20 预注册、`lib/*`、`scripts/bench-public.mjs`、H24 `llm/**`、live/星图/版本/产品；H24 结果仅作对照。未跑：oracle LLM、top10 以外的 oracle/全量 200+100、reader 复跑稳定性（本报告仅单次 pilot/扩样；H24 有旧复跑可参考）、独立人工回填、det 之外的第三判官（A/B/C 已是三个不同 prompt；D 仅 tie-break 未触发）。

## 10. 未做 / 待 lead

- [ ] 独立人工回填 40 条盲包（`human_calibration_packets.jsonl`）；目前 **未做**，不得写“人工校准通过”。
- [ ] ABS 拒答门修复（full 扩样 26/50 vs plain 29/50；LME 13/21、cat5 13/29）与 prompt v3；需单独验证。
- [ ] 200+100：建议先做 100+50 的 format/content/top10 消融与 ABS 修正，再决定；当前 **不直接扩 200+100**；若 lead 拍板立即扩，建议至少含 top10 臂并把 ABS 单列，不要把 full 的 +2pp 当已确认收益。
- [ ] top10 产品可用性/成本；若只能 top5，full 的复现收益仅 +2pp（不显著），需继续 top5 聚合/推理。
- [ ] P39 `correctWithoutGoldSession` 的归因（推断 vs 外部知识）；`cat5` 构造拒答 gold 的口径是否保留；LME ABS/cat5 分报。
- [ ] 若严格 `deepseek-official` API-key 路由：现场无 `DEEPSEEK_API_KEY`，当前 DSH account grant 直连官方端点；需 key 后重跑并换 manifest。
- [ ] 判官 v2 的 `any3` 20 条中拒答/ABS 边界人工裁决；v1.1 仍为次判。
