# 答案级评测 · LLM reader/judge v3（H33；2026-12-29）

- task：**task-223 / H33（H6 主线 1）**。目标：修 H26 的 ABS 拒答门，保 answerable/top10，新留出 100+50 做干净验证。
- 状态：**dev 3 轮 + 新留出 150 已完成**；**H6 不进**（停损未过：ABS 假答 34–36% ≫ 1/15；人工未回收；top10−full +3pp 但 ABS 不过）。**不写 71/77.4；H26 报告不改**。测试：H33 **6/6**；H33+H26+H24+H20 **59/59**；全量 guard **418/418 PASS，exit 0，live-root PASS**（`llm-v3/guard-run.log`）。
- 交付：`experiments/answer-eval/llm-v3/`（`PROTOCOL.md`、`prompts/`、`lib/`、`run-readers.mjs`、`build-heldout.mjs`、`run-heldout-judges.mjs`、`dev/`、`dev2/`、`dev3/`、`heldout/`）；报告本文件；测试 `tests/fusion-answer-llm-v3.mjs`。
- 不读 `human_calibration_filled.csv`/任何人工标签；人工状态=**用户盲评中，未回收**。不改 H20/H24/H26/预注册/lib/live/星图/版本/H5。
- 模型/认证与 H26 同：`deepseek-flash` @ `https://api.deepseek.com/anthropic/v1/messages`；`temperature=0`；reader `max_tokens=1024`、judge `600`；`thinking=disabled`；DSH account grant（`x-dsh-auth-token`；无 `DEEPSEEK_API_KEY`）；token 不落盘。

## 0. 结论

1. **ABS 门在 dev 上有效、在新留出上没有复现**：H26 expansion（dev）上，严格版 v3 把 ABS 从 full 26/50 拉到 46/50，但 answerable 52/100（崩）；放宽后 dev3 ABS 33/50、answerable 60/100。新留出 150 上：**plain 69/100、full_v3 70/100、full_top10_v3 73/100**；**ABS（50 道全 cat5）：plain 33/50、full_v3 32/50、full_top10_v3 33/50** → v3 的 ABS 收益 **没有泛化**；ABS 假答 34–36%，远高于停损 1/15（≈6.7%）。
2. **answerable 保住了**：full_v3 70 vs plain 69（5胜/4负/91平，+1pp，p=1 → 无提升）；**full_top10_v3 73**（vs plain 7/3/90，+4pp，p=.3438；vs full_v3 5/2/93，+3pp，p=.4531）→ 与 H26 的 top10 绝对 73 同量级，但这次 +3–4pp 不显著；**answerable 没崩，但 v3 没有带来准确率提升**。
3. **H6 不进**：停损三条——ABS 假答 34–36% > 1/15（不过）；人工 vs LLM κ 未算（用户盲评中，未回收；不能算通过）；top10−full +3pp ≥ +2pp（过）。ABS 和人工两条没过 → 不把 H33 当 H6 验收；下一步先修 ABS/判分口径 + 回收人工，而不是扩 200+100。
4. **ABS 池子已空**：LME ABS 30 道全部用尽（pilot 9 + expansion 21；`80ec1f4f_abs` 已在 expansion）；新留出 50 ABS 只能是 **LoCoMo cat5 剩余**（构造拒答 gold），是 **ABS-only 噪声敏感性**，不能当 LME ABS 验收；cat5 里有 false-premise/可纠正题，judge 按构造拒答 gold 判，噪声大。
5. **诊断（H26 expansion）**：
   - LME ABS 8 失败：full 在**缺必要对象/数值/前提**时仍给部分具体答案（“5 engineers/latest”“7 months…Shinjuku not mentioned”“fence first, cows not mentioned”“Alex first, Tom not mentioned”等）→ 真拒答门问题；
   - cat5 16 失败：大量是 **false-premise/归属错位**（问 Tim 实为 John；问 Joanna 配方实为 Nate；问 Nate  screenplay 实为 Joanna），full 纠正前提/给相关事实，judge 按构造拒答 gold 判错 → **标签/口径噪声**，不是纯“该拒却答”；
   - P14/P32/P17/P30/P37 等 gold 争议**未用来调 reader**，也未据此判。
6. **dev 三轮（仅 H26 expansion，非确认）**：严格门 answerable 52 / ABS 46；放松 57 / 43；冻结版（dev3）60 / 33。**冻结 prompt v3** 只加 4 条窄门（缺必要对象/数值/时间、问 X 只提 Y、Yes/No 无相反不答 No、未提及不附具体值），保留 H26 full 的推导/聚合/算术/旧值/多值规则。prompt sha256 **`9ca4c0e52a0144588b69eed92d7b557f59608d5920df14926dff6bd4aa5c454d`**。
7. **top10 仍是最稳杠杆**：新留出 full_top10_v3 73 vs plain 69（+4pp）、vs full_v3 70（+3pp）；A 类失败 6→3；绝对 73 与 H26 一致，但本次差异不显著。top10 不是 H6 的充分条件。

## 1. 口径（预注册见 `llm-v3/PROTOCOL.md`）

- **dev（已看，不能当确认）**：H26 `llm-v2/expansion` 150 题（100 answerable + 50 ABS；H26 已看）。dev1/dev2/dev3 只跑 `full_v3` top5，用 H26 LLM judge v2 三判（A/B/C 盲臂）判；用于调 prompt。
- **新留出（预注册，一次跑）**：排除 pilot-40 + expansion-150；clean user；hash **`bea8b73775f1d91ed828b1ec5099b6dd6ad81bb817ecdf02e9f070de477d8687`**。
  - 100 answerable：50 LoCoMo-200 剩余（排除 pilot+exp；13/13/12/12 分层，seed `h33:heldout:locomo`）+ 50 LME-S-400 heldout answerable 剩余（排除 exp+空检索；ssu7/ssa6/pref3/ms13/tr13/ku8，seed `h33:heldout:lme`）。
  - 50 ABS：50 LoCoMo cat5 剩余（排除 exp 29；seed `h33:heldout:locomo:cat5`；构造拒答 gold；LME ABS 已用尽）。
  - IDs `Y01…Y150`；hit5 91/100、hit10 95/100；packets clean（无 `[lme|locomo]`/`_abs`）。
- **臂**：`plain`（H26 plain top5）、`full_v3`（v3 top5）、`full_top10_v3`（v3 top10）。clean；同 deepseek-flash/temp0；reader 450 calls。
- **判官**：H26 LLM judge v2 三独立 prompt（A/B/C；hash 不变；盲包；三判多数 + 三说 D）；det v1/v1.1 对照；judge 1,351 calls（A/B/C 450 + tie D 1；A 1 条 parse error → A/B 449；tie 1）。
- **停损（按 task-223 字面解释）**：ABS 假答 >1/15（≈6.7%）→ 停/不进 H6；人工 vs LLM κ<0.8 → 停（未回收=未算，不称通过）；top10−full < +2pp → 停/先修判分。**H33 结果：ABS 假答 34–36%（不过）；人工未算（不过）；top10−full +3pp（过）→ H6 不进。**
- **人工**：用户盲评中，未回收；本任务**未读任何人工标签**；作者自查不算独立。

## 2. 结果

### 2.1 dev（H26 expansion-150；仅 full_v3 top5）

| dev | 改动 | answerable | ABS | 说明 |
|---|---|---:|---:|---|
| 旧 H26 full（对照，同 dev） | H26 v2 prompt | 65/100 | 26/50 | 旧结果 |
| dev1 | 严格门：直接事实不准推断/缺完整项就拒答 | 52/100 | 46/50 | ABS 修过头：E1 9、B 26；可答题被误拒 |
| dev2 | 放松推导/计数，保留缺项门 | 57/100 | 43/50 | 仍偏拒：B 24、E1 5 |
| **dev3（冻结）** | 从 full 推导规则出发 + 4 条窄门 | **60/100** | **33/50** | 冻结 prompt；ABS 33 > plain 29，但 answerable 60 < old full 65 / top10 73 |
| dev3 判官 | A/B 3 类 98.7% κ=.9748；det v1.1 vs LLM 85.3% κ=.699 | | | dev 仍不是确认 |

- dev1 的 52/100 不是结果：严格门把“计数/算术/多会话合并”也拒了；dev3 已恢复推导，但仍有 3 个 B/E1 过度拒绝（相对 old full 65 → 60）；**dev3 的 ABS 33/50 只是相对 plain 29 的小幅改善**，不足以说明 H6。

### 2.2 新留出 150（H33；clean；100 answerable + 50 ABS）

| arm | answerable LLM final | 95% CI | 配对 vs plain | ABS 正确 | 假答 | 格式 head/strict stamp | none / A / B / C / D / E1 / E2 |
|---|---:|---|---:|---:|---:|---|---|
| plain | **69/100=69%** | 59.4–77.2 | — | 33/50=66% | 17/50=34% | 0/0 | 69 / 6 / 17 / 1 / 2 / 5 / 0 |
| full_v3 | **70/100=70%** | 60.4–78.1 | 5/4/91（+1pp，CI −5~7，p=1） | 32/50=64% | 18/50=36% | 100/83.3% | 70 / 6 / 16 / 0 / 2 / 3 / 3 |
| full_top10_v3 | **73/100=73%** | 63.6–80.7 | 7/3/90（+4pp，CI −2~10，p=.3438） | 33/50=66% | 17/50=34% | 100/88% | 73 / 3 / 16 / 3 / 2 / 3 / 0 |

- 配对：full_top10_v3 vs full_v3 **5/2/93（+3pp，CI −2~8，p=.4531）**；ABS 配对 full_v3 vs plain 2/3/45（−2pp，p=1）；top10 vs full 4/3/43（+2pp，p=1）；top10 vs plain 4/4/42（0，p=1）。
- **ABS 分来源**：新留出 50 ABS **全部 LoCoMo cat5**（无 LME ABS）；plain 33、full_v3 32、top10 33 → v3 的拒答门在新 cat5 上**没有净改善**；假答 17–18/50（34–36%）。
- **answerable**：full_v3 70 vs plain 69（+1pp，不显著）；top10_v3 73 vs plain 69（+4pp，不显著）；top10−full +3pp（≥2pp 停损线，过）；A 6→3；B 16 仍最大；C 0→3（top10 引入新 fact/time 错）；E1 3；E2 3。
- **格式**：full_v3 head 100%/stamp 83.3%；top10 100/88%；plain 0；LLM judge headline/stamp v3 100/100（确定性 strict 失败主要是 `依据` 与 `不确定/旧值` 拆行）。
- **判官**：A/B 3 类 97.1%、κ=.9378（n=449，A 1 条 parse error）；A/C 96.9%、B/C 98.4%；三判全同 96.2%；任一不同 17；tie 1。det v1 vs LLM 64.0%、κ=.359；det v1.1 80.9%、κ=.611（仍只作次判）。
- **和 H26 的关系**：H26 expansion top10=73（不同题、不同 prompt）；H33 heldout top10=73；**绝对数同为 73，相对 plain 只 +4pp（p=.34），不是“验证了 +10pp”**；不能把 H26 的 p=.0129 搬过来。

### 2.3 停损 / H6

| 停损 | 结果 | 判定 |
|---|---|---|
| ABS 误答 >1/15（≈6.7%） | 假答 17–18/50=34–36% | **不过**（远高于 1/15） |
| 人工 vs LLM κ <0.8 | 人工盲评中，未回收；不读标签 | **未算/未满足**（不称通过） |
| top10−full < +2pp | +3pp（73 vs 70，p=.4531） | **过** |
| answerable 不崩 | 70–73 vs plain 69；未崩 | 过（但无显著提升） |

→ **H33 不满足 H6 主线 1 验收：ABS 门未修好、人工未回收。** 本轮结论只到“v3 保住了 answerable（70–73），但 ABS 没泛化；H6 不进”。

## 3. 诊断结论（为什么 ABS 没修好）

1. **LME 8 是真门问题**：缺一个对象/数值/前提，full 仍给部分答案；窄门在 dev 上把 LME 从失败 8 降到 1（dev3 20/21），但**新留出没有 LME ABS 可验**（池子已空）。所以 dev 的 ABS 改善不能外推。
2. **cat5 16 是标签/前提噪声**：false-premise/归属错位，模型纠正前提或给相关事实，却按构造拒答 gold 判错；dev1 严格门能把 cat5 拉到 26/29（因为直接拒答），dev3 放松后 cat5 又回落；新留出 50 cat5 上 v3 32/50 与 plain 33/50 无差异 → **cat5 不能作为 H6 ABS 验收集**。
3. **answerable 的代价**：严格门误拒计数/算术/多会话合并（E1/B）；窄门保住了 60（dev）/70（heldout），但相对 old full 65（dev）没有提升；top10 73 与 H26 同量级。
4. **判官**：A/B 一致性 97.1%、κ=.938 仍高；但 A 有 1 条 parse error（tie-break 1），det v1.1 80.9%；`any3` 17 条；ABS 判分在 cat5 false-premise 上仍有 gold 噪声。

## 4. 调用数 / 文件

- 开发：dev1/2/3 各 150 reader + 450 judge → **450 reader + 1,350 judge**（0 error/0 parse）。
- 新留出：**450 reader + 1,351 judge**（A/B/C 450 + tie D 1；A 1 parse error；0 API error）→ 1,801。
- **合计 3,601 模型调用**（900 reader + 2,701 judge）；det v1/v1.1 确定性 1,800 次（dev 900 + heldout 900；不计模型调用）。H26 旧调用不计入。钱不是限制；未报金额。
- 测试：`node --test tests/fusion-answer-llm-v3.mjs` → 6/6；H33+H26+H24+H20 → 59/59；`node scripts/run-fusion-tests-guard.mjs` → **tests 418 / pass 418 / fail 0，exit 0，live-root PASS**（`llm-v3/guard-run.log`）。测试不联网/不调 LLM/不读人工标签/不写 live。
- 新留出 reader tokens：input 3,478,400 / output 32,469；cache read 1,361,536。
- 文件：`llm-v3/PROTOCOL.md`、`prompts/full_v3.system.txt`、`prompts/judge{A,B,C}.system.txt`（H26 同 hash 拷贝）、`run-readers.mjs`、`build-heldout.mjs`、`run-heldout-judges.mjs`、`dev{1,2,3}/`、`heldout/{subset.json,gold.json,reader_packets_top5.jsonl,reader_packets_top10.jsonl,answers.jsonl,judge_packets.jsonl,judge_map.json,judgments.jsonl,per-question.json,summary.json,manifest.json,run.log}`。
- 哈希：v3 prompt `9ca4c0e5…`；heldout hash `bea8b737…`；subset `d166ffa1…`；gold `72cdd677…`；top5 `e1a23ebb…`；top10 `e7b24a3e…`。

## 5. 未做 / 下一刀

- **未做**：独立人工回收（用户盲评中，未读标签）；LME ABS 新留出（池空）；v2 同留出对照（时间窗；H26 已有别集）；reader 复跑；H6 验收。
- **下一刀（H6 前）**：
  1. **ABS 口径先修**：不要再用 cat5 构造拒答当 H6 ABS；要么补新 LME ABS（人工造/新池），要么把 cat5 的 false-premise 题人工仲裁后分层（可纠正前提 vs 真未提及）；当前 ABS 结论只作“cat5 噪声敏感性”。
  2. **prompt v3 的 ABS 门只对 LME 型“缺必要项”有效**；需要新 LME ABS 确认，不能拿 dev 20/21 当泛化。
  3. **answerable top10 仍是稳健项**（73%），但 +3–4pp 不显著；若要 H6，需要更多 answerable 或更大样本；200+100 可以在 ABS 口径修好后跑（top10 + plain/full_v3），但当前不是“H6 已过”。
  4. 人工 κ 必须回收后再谈 H6；不读标签。
- **H6 建议**：**不进**；H33 作为“ABS 门 dev 有效、留出未复现；answerable/top10 保住”的负结果归档；ABS 口径/新池修好后再另起一轮，不把 H33 写进 H6。

> 不写领先/SOTA/端到端；n=150、ABS 全 cat5、人工未回收；H26 旧报告不改。
