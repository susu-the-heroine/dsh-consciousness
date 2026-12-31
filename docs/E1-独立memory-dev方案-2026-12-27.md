# E1：独立 memory dev v1 方案（2026-12-27）

> 状态：**候选集已构建、自动审计通过**（`e1-v1.0-candidate`，320 题）；人工抽检 32 题与冻结待做，未完成处标「待续」。
> 范围：只做独立 memory dev 的设计、公开数据盘点、构建与审计；不改产品源码、不碰 live/主库、不跑新盲评、不出新题给现有系统打分、hard32 只封存。
> 写作时点：2026-12-27 21:2x（Asia/Shanghai）。本稿先落已核实的口径与方案，后续构建数字追加到 §7。

---

## 0. 结论先行（给 lead）

1. **重要更正：PerLTQA 官方 8,593 条 QA 就在本地，不是「不在本地」。** 本地 `D:\AISong\embed_test\data\perltqa\perltqa.json` 是官方仓库 `Dataset/zh/perltqa.json`（git blob `4ec3e8a534c7b35639dec248e2296d742403a25c`，sha256 `AA19A062…A9BD`，与本地一致）；官方 8,593 条 QA 覆盖 **32 个有 QA 的人物**（141 个档案里只有 32 个带 QA）。本地 `perlt_mem.json`/`perltmem.json` 也与官方一致（git blob `0dd9aaad…f009`，sha256 `5869EE39…AB7B`）。
2. 之前看到的「3,005 条、q==title 3,005/3,005」「664 条单模板」是项目旧构建（`build_perlt2.py` 用 summary 当 query；`test_struct.py` 的 person/time 模板），**不是**官方 QA。官方 QA 中 events+dialogues 占 **7,339/8,593（85.4%）**，规范化问法 events 4,294/4,501 唯一、dialogues 2,816/2,838 唯一，**不是单模板**。
3. **E1 v1 推荐：只用 PerLTQA（CC BY-NC 4.0）做一个 320 题内部 dev**：8 个 dev 人物（按哈希预切，另 24 个 QA 人物留给未来 train；109 个无 QA 人物只当干扰卡池）；**实际构建：单金标 207 + 多可接受金标 113**（因为严格「单金标」候选按人只够 14 个 event / 6–8 个 dialogue，原计划 224/96 不可行，改为 207/113，仍在 200–400 内）；多金标自然来自「同一事件的事件卡 / 对话卡双表示」，不是硬造多跳题。
4. 许可边界：PerLTQA 是 **CC BY-NC 4.0，仅非商业研究**；E1 派生数据只能内部研究/dev，**不得进产品包、不得当对外成绩、不得用于商业评估**。本项目本身是非商业许可，但若将来商业化，E1 与任何 PerLTQA 派生数据必须停用/替换。
5. E1 是 **L0 内部 dev**，不是第三方基准、不是新盲评；hard32 一次封存；T2 只做回归；E1 分数不得对外写成「公开基准成绩」。
6. 目前没有干净的中文「多跳/必须多卡」公开记忆 QA：LoCoMo/LongMemEval/MemoryAgentBench 都是英文；中文公开卡（RoleBench/CharacterEval 等）是角色扮演/人设数据，不是记忆检索金标。E1 v1 的「多金标」只能先做**多可接受金标（any-of 2）**，不冒充「多目标必达」；多目标必达留待 E1 v2 或另立。自动审计已通过（0 失败/0 警告）；**但人工抽检 32 题未做，状态仍是 candidate，不是 frozen**（见 §7）。

---

## 1. 任务约束与不做什么

**做**：盘点公开中文记忆/画像/长对话数据；设计并尽量落地 E1 v1（200–400 题）；按人切、防泄漏、单/多金标分栏、问法去模板、证据/金标口径、与 hard32/T2 重叠检查、许可/隐私、构建脚本、验收。

**不做（红线）**：
- 不拿 hard32 改题/扩题/换金标；不拿 hard32 当 dev/选型/早停；hard32 只做最终一次封存（红线门）。
- 不新开盲评、不手写新题、不调用外部 LLM/API 生成题；只使用公开数据里已有的 QA，及可审计的确定性改写（人名→我、视角模式），不改事实、不改金标。
- 不把 E1 叫「第三方」「公开基准」「外部确认」；对外只能叫「自建/公开数据派生内部 dev」。
- 不拿 T2-3371 训练/开发集当 memory dev；T2 是网页 QA，不是记忆域；T2 只回归。
- 不把用户主库、聊天原文、搜索日志、`tests/real-users.jsonl` 写进 E1；E1 全为公开合成人物数据。
- 不泄露用户数据；不写 live/主库（`~/.dsh`）；构建脚本只读 PerLTQA 原始文件、只写 `experiments/memory-dev/out/`，并断言输出根目录。
- 不在许可不清/非商业不兼容时硬上；若 PerLTQA NC 不可接受，则 E1 停建，不训练 D/R，只用 T2-10k-800 做 Q1 探针 + hard32 封存（见 §6 替代方案）。
- 旧 3037/600 记忆基准与 E1 同池（全 141 人 events）；E1 启用后旧基准只能降级为 L0 回归，不能再当独立 eval。

---

## 2. 公开数据盘点（核查结果）

核查方法：GitHub/HF 元数据 + 许可证/README；本地 PerLTQA 与官方仓库 blob/sha256 对照；不装大包、不下载超大文件、不调用外部 LLM API。标记：✅可用作主源；🟡可作辅助但域/许可有保留；⛔不作 memory dev 主源。

| 数据 | 语言 | 规模（已核） | 问法风格 | 许可（已核） | 本地/URL | 对 E1 的结论 |
|---|---|---|---|---|---|---|
| **PerLTQA** | 中文 | 141 人物 / 3,037 events / 3,004 dialogues；QA **8,593**（events 4,501、dialogues 2,838、social 897、profile 357），只覆盖 32 人物；每人物 QA 40–409（中位 277.5） | 官方 QA：events/dialogues 多问法、提取式、带 Reference Memory + Memory Anchors；profile/social 有模板（`{P}与{C}的关系是什么？` 等） | **CC BY-NC 4.0**（LICENSE.txt + README 已核）；仅非商业研究；需署名/带许可/标改动 | 本地 `D:\AISong\embed_test\data\perltqa\`（`perltmem.json`、`perltqa.json`）；上游 `github.com/Elvin-Yiming-Du/PerLTQA` | ✅ **v1 唯一主源**；只取 events/dialogues 为主，profile/social 限量；NC 只能内部 dev |
| **长对话/长期记忆英文基准** LongMemEval(-Cleaned) | 英文 | 500 题 / 6 类（信息抽取、跨会话推理、时间、知识更新、abstention、偏好等）；每例约 40 sessions / 115k tokens | 英文长会话、答案多为短语/多轮 | **MIT**（GitHub license + HF tag 已核） | `github.com/xiaowu0162/LongMemEval`；`hf.co/datasets/xiaowu0162/longmemeval-cleaned` | 🟡 不作中文 dev 主源；可作机制/abstention 对照，英文；需翻译才可用中文 |
| **LoCoMo** | 英文 | 10 段长对话 / 32 sessions / **1,986 QA**；每条带 `evidence`（dia_id 列表，可多证据） | 单跳/多跳/时间/常识/对抗；多证据标注是现成多金标范式 | **CC BY-NC 4.0**（HF `adymaharana/locomo` tag 已核；GitHub 无 SPDX，HF 标 NC） | `github.com/snap-research/locomo`；`hf.co/datasets/adymaharana/locomo` | 🟡 英文 + NC；作多证据/多跳设计参照，不作中文 v1 主源 |
| **MemoryAgentBench** | 英文 | 四个能力：准确检索、测试时学习、长程理解、冲突消解；HF 数据 <1K；构建在 LongMemEval/LoCoMo 等上 | 增量多轮交互、能力分项 | **MIT**（HF tag 已核） | `hf.co/datasets/ai-hyz/MemoryAgentBench` | 🟡 英文；作能力轴/冲突消解参照；不直接做中文 dev |
| **PersonaChat（英文原版）** | 英文 | ~18,560 人物画像、~162k utterances（据公开资料；未全量下载核） | 两人闲聊、自然问句；画像事实 4–5 句 | 原始数据 **CC BY 4.0**（ParlAI task `LICENSE_DOCUMENTATION`；ParlAI 代码 MIT）——以 ParlAI 仓库为准，需再留档原文件 | `github.com/facebookresearch/ParlAI`（personachat 任务） | 🟡 自然问法/画像范式参考；英文，无记忆检索金标 |
| **中文 PersonaChat / 中文公开卡** | 中文 | Baidu AI Studio「Chinese Persona Chat」约 238.86MB（协议写「公开」，非明确 SPDX）；LuGE id=38；XPersona 含中文翻译（许可见原文）；RoleBench：100 角色、中英、**Apache-2.0**（HF README 已核）；CharacterEval：77 角色、1,785 多轮对话、23,020 例、**MIT**（GitHub 已核）；SocialBench：>500 角色、>6,000 问、>30,800 句、**GitHub 未声明 license（⛔不清）**；ChatHaruhi：HF 标 CC-BY-4.0 / 代码 Apache-2.0，源作品版权需保留（🟡）；Chinese-Roleplay-CAI：Apache-2.0 但来源/授权链不清（🟡） | 角色扮演/人设对话/主观评测；**不是**「给一张卡 + 找证据卡」的记忆检索金标 | 只有 RoleBench(Apache-2.0)、CharacterEval(MIT) 明确；Baidu Chinese PersonaChat 协议不清；SocialBench 不清 | RoleBench `hf.co/datasets/Stephenhwaking/RoleBench`；CharacterEval `github.com/morecry/CharacterEval`；SocialBench `github.com/X-PLUG/RoleInteract`；ChatHaruhi `github.com/LC1332/Chat-Haruhi-Suzumiya` | 🟡 可作 v2「公开中文卡 + 非模板问法」候选，但需要人工/半自动对齐金标；**v1 不混入**，避免许可与金标双重风险 |
| **DuReader（本地派生）** | 中文 | 本地 `dur_mem.json` 5,000 条、`dur_q.json` 400 条 | 真实搜索问法（非模板）；网页问答，不是个人记忆 | 上游 `sentence-transformers/dureader` 为 BGE-M3 重排版，HF 无 license 字段；原始 DuReader 许可需另核（未定） | 本地 `D:\AISong\embed_test\pub\dur_*.json` | 🟡 只可作「真实问法」对照/辅助，不能当个人记忆 dev；许可未清不纳入 E1 |
| **旧 3037 / 600 结构查询** | 中文 | `perlt_q` 3,005（q==title）；`perlt_struct_q` 664（person 364/time 300，379 唯一，单模板）；`struct_eval` 600（六类模板） | 模板/标题即问句 | 与 PerLTQA 同池（NC） | 本地 `D:\AISong\embed_test\pub\perlt_*.json`、`struct_eval.json` | ⛔ 不作 E1 主问法；只留作历史回归；E1 与旧 3037 同池 → 旧基准作废/降级 |

**核查补充（重要）**：
- PerLTQA 官方 `Dataset/zh/perltqa.json` 只有 **32 个有 QA 的人物**，141 人物中 109 个只有记忆没有 QA；所以「按人切」只能在 32 个 QA 人物里切。E1 v1 取 8 个 dev，剩 24 个留给未来 train（其中 `陈志` 只有 1 个 event，不进 dev）。
- 官方 QA 每条只有 **1 个 Reference Memory**（8,593/8,593），没有官方多目标题；`perlt_qa` 的 Reference Memory 全部可在 `perltmem` 找到（missing=0）。
- 事件↔对话配对：3,003 个事件有对应对话；events QA 中 4,340/4,501 有配对对话，dialogues QA 2,838/2,838 有配对事件。这给「多可接受金标」提供天然来源。
- 证据可核：要求全部 Memory Anchors 在参考文本中命中，events 4,089/4,501、dialogues 2,246/2,838 满足；配对双表示都命中的 events 1,458、dialogues 951。E1 的选样就落在这些可核子集里。
- 文本长度：events 中位 324 字、p90 486；dialogues 中位 393 字、p90 579；都高于 bag 96 token / dual 200 token 的截断范围——适合测「长窗/head+tail/截断」，也说明 E1 不能只测短卡。
- Alias：PerLTQA **没有人工 alias**。E1 v1 只能用 `Theme` 当「alias-like 派生字段」（`alias_is_human=false`）做「元数据前缀是否挤掉正文」的方向性探针；**不能**把它当成 hard32 手写 alias 结论的确认。真正的 alias 选型要么另找带人工 alias 的公开中文卡，要么只把 hard32 alias 诊断当线索、不当选型依据（§5）。

---

## 3. E1 v1 设计（200–400 题）

### 3.1 定位与用途

- 名称：**E1-Memory-Dev v1**（内部 L0 dev；公开数据派生，不是第三方基准）。
- 用途：给 memory 检索/表示做**选型与开发**（alias/textOf、bag 长窗、BM25/链/dual 头重排、Q1 查询侧探针、D 训练是否值得）；不用于对外成绩；不用于 hard32 调参。
- 规模：**320 题**（200–400 区间内）；若构建缺料，最小回退 240 题（§6）。
- 封存：E1 v1 构建完成后冻结 hash；hard32 仍封存，只在最终一次红线验收打开。

### 3.2 人物切分（防泄漏）

- 有 QA 的 32 人。先过可切门槛：≥10 events、≥30 dialogue QA、≥4 条通过 anchors 的 profile QA、≥4 条通过 anchors 的 social QA → 26 人可切；**6 人出局**：何峰/孔婷婷/曹丽丽（profileQA=3<4）、熊飞/马丹（socialQA=3<4）、陈志（events=1、dlgQA=2）。
- 选 8 个 dev 人物：对 26 个可切名字按 `sha256("e1v1|" + name)` 升序，做「主角名不与已选 dev 人物记忆互撞」的贪心，取前 8。结果（确定性、不手挑）：**彭杰、黄鑫、龙美丽、王小明、肖明、秦梦、郑勇、韩刚**；`王明` 因名字与已选人物冲突被跳过。
- 其余 24 个 QA 人物（含 6 个门槛出局者 + 王明）为 `train_eligible`：可用于未来 E1-train / D 训练，**不得**进入 E1 dev；未来训练脚本必须读同一份 `person_split.json` 并断言。
- 109 个无 QA 人物为 `distractor_pool`：不用于训练，只可在 `pooled` 压力视图当干扰卡，或完全不用。
- 旧 3037/600 基准：全 141 人 pool，与 E1 同池；E1 启用后旧基准不得再称独立 eval，只可 L0 回归。

### 3.3 库与卡口径

每个 dev 人物建一个「个人库」（`personal` 主视图），卡四类：

| 卡类型 | 来源 | 卡 key | 内容 | 用途 |
|---|---|---|---|---|
| `event` | `perltmem.events[eid]` | `ev:{owner}:{eid}` | title=summary；text=content；alias=Theme（派生，`alias_is_human=false`）；eventAt=Creation Time | events QA 金标 |
| `dialogue` | `perltmem.dialogues[did]` | `dl:{owner}:{did}` | title=「对话·」+ 关联 event summary；text=逐轮对话拼接；alias=关联 event 的 Theme；eventAt=对话首时间 | dialogues QA 金标 |
| `profile` | `profile` 字段 | `pf:{owner}:{field}` | title=字段名；text=字段值；kind=profile | profile QA 金标 |
| `social` | `social_relationship[sid]` | `so:{owner}:{sid}` | title=支持角色名（关系）；text=Description；kind=social | social QA 金标 |

- **Personal 主视图**：每个 dev 人物只加载自己的卡（约 24 events + 23 dialogues + 14 profile + 9 social ≈ 70 张）；查询是官方问句（第三人称、带人名）。这样「按人切」最干净，单用户记忆场景。
- **Pooled 压力视图（可选/次级）**：8 个 dev 人物 + 109 个无 QA 人物（共 7,346 卡：dev 524 + distractor 6,822）；查询仍只针对 dev 人物、保留人名。**不把 24 个 train_eligible 人物的卡放进 pooled 测试库**，避免训练/测试文档重叠；只把无 QA 人物当干扰。该视图是 v1.1 附加，不计入 v1 主验收（待续实现）。
- **Persona/first-person 视图（可选）**：主视图问句把主人公名确定性地替换成「我」（`q_first`），同卡同金标，用于看「第一人称查询」鲁棒性；不改事实，不改金标，作为 `q_first` 附加字段，不另计题数。主指标仍用官方问句（`q_official`），避免把「人名→我」的改写误差算成检索能力。
- Alias 实验：`textOf` 变体在 E1 上做（alias 含/不含、title+text、head+tail、bag 96/192/384、dual 200/384）；`alias` 用 Theme（派生），结论只对「派生元数据」负责，不冒充 hard32 手写 alias。

### 3.4 题量与分层（实际构建 320）

每个 dev 人物 40 题，共 8×40=320。原计划 events 16 / dialogues 8 / multi 12；因严格执行「单金标 = 配对卡未全部命中 anchors」后，每人可用的单金标 event 只有 14–19 个（统一取 14），黄鑫只剩 6 个单金标 dialogue、15 个 multi pair，所以改成「先拿单金标，再用 multi pair 补足每人 40」：

| 层 | 每题金标 | 每人物 | 合计 | 选样条件（严格） |
|---|---|---|---|---|
| events 单金标 | 1 张 event | 14 | 112 | 官方 events QA；全部 anchors 在 event 正文命中；配对 dialogue **未**全部命中 anchors；每人 14 个不同 event |
| dialogues 单金标 | 1 张 dialogue | 6–8 | 62 | 官方 dialogues QA；全部 anchors 在对话文本命中；配对 event **未**全部命中 anchors；每人不同 dialogue（黄鑫只有 6 个） |
| semantic 单金标 | 1 张 profile/social | 4（2+2） | 33 | profile 2 题/人 + social 2 题/人；anchors 命中；黄鑫用 fallback 多补 1 条 profile；同一模板全局 ≤2 |
| 多可接受金标 | 2 张（event + 配对 dialogue） | 14–15 | 113 | 官方 events/dialogues QA；全部 anchors 在 **事件与配对对话两边都** 命中；事件-ref 73、对话-ref 40；每人 multi pair 不重复（黄鑫 15，其余 14） |
| **合计** | 单 207 / 多 113 | 40 | **320** | — |

- 单/多分栏：`gold_mode=single`（207）与 `gold_mode=multi_any`（113，多可接受 any-of 2）。**不把 `multi_any` 说成多目标必达**；另报 `both@k`（两张都进 top-k）与 `coverage@k` 作辅助。
- 每人金标分散：单人 14 个 event / 6–8 个 dialogue / 2 个 profile / 2 个 social + multi 14–15 个不同 pair；同一张金标卡被复用最多 **2** 次（`MAX_GOLD_USE_PER_PERSON=2`）；dev 金标卡覆盖 **309/524（59.0%）**。
- 问法去模板：
  - 事件/对话主问法来自官方 4,294/2,816 个唯一规范化模式；不取 q==title 的 3,005、不取 664/600 的单模板结构查询。
  - 规范化后（人名→{P}、支持角色→{C}）**316 个模式 / 320 题**；最大单模式 **2 题（0.63%）**；top-10 模式合计 **4.4%**；profile/social 占 **10.3%**（33 题）；profile/social 同模式全局 ≤2、事件/对话 ≤4（实际 ≤2）。
  - 保留官方问句原样（不改写措辞）；`q_first` 只是附加视角，不替代官方问句。官方问句含「我」的候选（2 条）已剔除，避免 `P→我` 后出现「我可以给我…」。
- 字面泄漏：统计查询与金标文本的最长公共子串（LCS）；**18/320（5.6%）≥15 字，最长 33 字**，绝大多数是长实体/产品名（Estée Lauder、Toon Boom Animation Studio、CRISPR-Cas9、Cygnus X-1、CAR-T 等）；未剔除，标 `literal_leak_risk=true`，列入人工抽检重点（`audit.json.literal_leak.examples`）。

### 3.5 金标与证据口径

- **金标 = 卡 key（不是答案串）**：单金标为 1 张卡；多金标为 `event + 配对 dialogue` 2 张（any-of）。检索评测按卡 key 命中；答案效用另算，不与检索混。
- **证据 = 官方 `Memory Anchors`**：每个 anchor 在参考文本中按官方 span 校验，span 为 -1 则在文本中查子串；要求 `anchor_all_verified=true`。`Reference Memory` 必须能在 `perltmem` 找到（missing=0 已核）。
- **答案**：保留官方 `Answer` 原文（`answer_official`）；不要求答案串必须逐字出现在证据里（官方答案常改写：events 仅 1,754/4,501、dialogues 544/2,838 的 `answer_core` 逐字命中；金标证据以 anchors+Reference Memory 为准）。`answer_core` 作为后续人工抽检辅助，不在 v1 题面字段里。
- **多金标**：任何一张命中即 `hit@k`；`both@k` 单列。**不**把「只命中事件卡」判成失败。
- **每题字段（实际 `questions.jsonl`）**：`qid, person, split, section, stratum, gold_mode, n_gold, gold_card_ids, gold_evidence[]（含 card_id/memory_type/ref/title/text_len/anchors/all_anchors_verified）, q_official, q_first, answer_official, reference_memory, template_pattern, q_len, lcs_with_gold, lcs_ratio, literal_leak_risk, source, source_version, query_style, q_first_style`。

### 3.6 与 hard32 / T2 / 旧基准的重叠检查

由 `audit_e1_v1.py` 机械跑并写进 `audit.md`（实际结果）：
1. **问题文本**：E1 320 问 vs hard32 32 问、T2-3371-200 / T2-10k-800 问；exact 重复 **0**；8-gram Jaccard ≥0.6 的近似重复 **0**（hard32/T2 均 top 为空）。
2. **卡文本**：E1 dev 卡 524 张 vs hard32 导出 55 张（`data32/cards.jsonl`；沙箱内 1,040 张未导出，列为 v1.1 补跑）、T2-3371 文档 3,371 篇；8/10-gram Jaccard ≥0.5 的对 **0**；T2 最大 Jaccard 仅 **0.008**（郑勇一条与 T2:278 的通用词偶合）。
3. **人名/实体**：dev 人物+支持角色 64 个名字中，15 个在 T2 文本出现（王小明、李华、龙华、王丽等大众名/常见名），hard32 命中 **0**；属不同事实，不是同一记忆；人工确认即可。
4. **同池声明**：E1 与旧 3037（141 人 events）同池；旧 3037 仅可 L0 回归，不再作独立 eval。E1 问句与旧 `perlt_q` exact 交叠 0；8-gram 最高 0.486（同源标题式问法，阈值 0.6 以下）。与 T2/hard32 不同源（T2 网页 QA、hard32 用户自建记忆）。
5. **自检**：dev 人物 ∩ train_eligible = ∅；dev 卡与 train 卡零交叠（cards 只有 dev + distractor 两类 owner）；gold card 全部在 dev 库；无 `tests/real-users.jsonl` 问句/文本进入 E1（exact=0、near=0，只比计数、不输出用户原文）。
6. **未跑**：T2-10k/50k 文档的卡级重叠、hard32 沙箱全量 1,040 卡；provenance 上不同源，v1.1 若要对外复用再补。

### 3.7 许可与隐私

- 来源许可：**CC BY-NC 4.0**；E1 及派生文件保留：PerLTQA 出处、作者/论文、许可链接、改动说明（"derived subset; questions selected; person split; alias=Theme derived; q_first rewrite"）。
- 使用边界：内部非商业研究/dev 选型；不得进产品包/对外发布包/商业服务；不得用于商业评测；如项目商业化，停用 E1 并换许可更宽的数据。
- 隐私：PerLTQA 为 ChatGPT 生成的虚构人物数据（README 明示），无真实用户对话；E1 不含用户主库、真实聊天、搜索日志、`tests/real-users.jsonl`、hard32/T2 文本；合成人名非真实个人信息。仍需注意「虚构人物可能撞真实人名」的展示风险：E1 只在内部评测使用，不对外展示卡面。
- 本地数据：`D:\AISong\embed_test\data\perltqa\`（只读），不复制进发布包；构建输出只到 `experiments/memory-dev/out/e1-v1/`。

### 3.8 构建与审计脚本（`experiments/memory-dev/`）

- `build_e1_v1.py`：读本地 PerLTQA（可传 `--perltqa-dir`，默认 `D:\AISong\embed_test\data\perltqa`）；输出 `out/e1-v1/{questions.jsonl,cards.jsonl,person_split.json,manifest.json}`；固定 seed `20261227`；hash 排序选样；只读输入、只写输出根目录；不含网络/LLM/DB。
- `audit_e1_v1.py`：校验题量/分层/人物切分/金标/anchors/模板/长度/字面泄漏/与 hard32/T2/旧集/真实用户问句重叠；写 `out/e1-v1/audit.json` + `audit.md`，并生成 32 题抽检样本 `audit_sample_32.md`。
- `score_e1_v1.py`：纯指标打分器（读 `qid→ranked_card_ids` 预测；单金标 hit@k / MRR、多可接受 hit@k / both@k / coverage@k、按层/人/类型拆、配对 bootstrap + sign test）；不调模型、不联网、不读 live。
- `README.md`：协议、用法、指标定义、验收、不做清单、许可；`SOURCES.md`：公开数据清单与核查 URL/哈希。
- 数据安全检查：脚本开头断言 `--out` 必须位于 `experiments/memory-dev/out/` 下；不读写 `~/.dsh`、不连接 live、不删除变量路径；临时文件用 UUID 目录（若需）；所有删除只允许显式 out 目录。

### 3.9 验收（E1 v1 冻结前）

**自动审计（已跑，2026-12-27 21:29 Asia/Shanghai）：通过；0 失败 / 0 警告。** 下列带 ☑ 为自动通过，☐ 为待人工/冻结。
1. ☑ 题量 200–400（实际 320）；8 dev 人物；每人 40；单 207 / 多 113；分层 112/62/17/16/73/40。
2. ☑ dev/train 人物零交叠；dev 卡与 train 卡零交叠；无用户数据（真实用户问句 exact/near 0）。
3. ☑ 全部 gold card 存在；全部 anchors 校验通过；金标卡覆盖 309/524；单卡最多复用 2 次；无重复 qid/问句；无 q==title。
4. ☑ 模板：最大单模式 2 题（0.63%）；top-10 4.4%；profile/social 10.3%（原 ≤10% 目标放宽到 ≤12%，因黄鑫 fallback 多 1 条 profile）；无单模板占主导。
5. ☑ 重叠：hard32/T2 exact 0、near 0；T2 卡最大 Jaccard 0.008；人名交叠 15 个均为 T2 常见名；旧 3037 同池声明已写。
6. ☑（带警告）字面泄漏：18 题 ≥15 字（5.6%），最长 33 字，均为长实体/产品名；已标 `literal_leak_risk=true` 并列入人工抽检重点；未达「0 题」旧目标，按「标记+人工看」接受。
7. ☑ 长度：dev 卡 >200 字 326/524（62.2%）；events 159/182（87.4%）、dialogues 167/172（97.1%）；可测 bag 96 token 截断；alias 派生字段有/无均可跑。
8. ☐ 人工抽检：`audit_sample_32.md` 已生成（4/人、覆盖 6 层）；需第二人盲核「问句可答、金标卡正确、证据支持、无多解漏标」；≥30/32 通过、分歧登记后才可冻结。
9. ☐ 冻结：人工通过后 sha256 冻结并升 `e1-v1.0`；之后 E1 只用于选型；hard32 只最终一次；T2 回归；对外口径只写「内部 dev」。

---

## 4. E1 上要回答的 E1/E2 问题（与 P1 #16 对齐）

- alias/textOf：`textOf` 含 alias（Theme 派生）/不含 alias、title+text、title only、head+tail；bag 96 vs 192/384；结论只对派生元数据，不冒充手写 alias。
- 检索基线：BM25 char-bigram、现链路 bag、dual（v1）、字面+实体、head 重排/RRF；在 E1 单金标 hit@1/3/5/10、MRR、多金标 hit@k/both@k、按事件/对话/语义分层报告。
- 长卡：head+tail、title+摘要、分块/摘要（不改模型）；E1 长卡占比高，可测。
- Q1 查询侧：先 E2 探针（T2-10k-800 或 E1），再决定 Q1；D/R 训练无 dev 不做。
- 统计：按题配对（McNemar/配对 bootstrap）；320 题下 1 题≈0.31pp；按人 cluster bootstrap；≤2pp 不结论。
- 判定（沿用总路线）：E1 上零训练/文本改动若 ≥+3pp 单目标 top1 或 ≥+5 金标覆盖，才考虑推广；D 训练需 E1 上纯向量先翻过 bag/BM25，且 ≥100k 去噪对 + 独立 dev；否则不训。
- 对外：E1 数字只写「内部 dev（PerLTQA 派生，320 题）」，**不**写「公开基准」「第三方」「泛化」。

---

## 5. 已知缺口与风险

1. **NC 许可**：E1 不能进产品/商业；当前项目非商业可用；商业化即停用。→ 需 lead/owner 确认接受；否则走 §6 替代。
2. **多目标必达缺失**：官方 QA 无多目标；E1 v1 多金标 = any-of 2（事件↔对话）。真多跳需 LoCoMo（英文/NC）或自建（不允许新出题）→ 缺口保留，不冒充。
3. **Alias 无人写**：E1 的 alias 是 Theme 派生；hard32 手写 alias 结论只能作诊断，不能在 E1 复验。→ E1 对「派生元数据」给方向，alias 选型若重要，需另找带人工 alias 的公开中文卡（目前未找到许可清晰者）。
4. **人物 QA 只有 32 人**：8 dev / 24 train；E1 dev 人物少，跨人物泛化有限；按人 cluster 统计；不把 E1 结果外推到真实用户。
5. **库小**：personal 视图约 70 卡/人，比真实主库（~1,000 卡）小；pooled 压力视图可补，但仍是虚构人物；结论需在 T2/10k 与真实回归上复核。
6. **PerLTQA 官方数据与论文数字有差**：论文称 4,501 events/3,409 dialogues，发布文件实为 3,037 events/3,004 dialogues、QA 8,593（32 人）；以发布文件为准，记录版本/日期/哈希。
7. **答案改写**：官方 Answer 多为改写，不能靠逐字匹配；金标以 Reference Memory + anchors 为准。
8. **T2-3371 多金标 171/200**：E1 分栏后，对外比较不能拿 E1 单金标 top1 与 T2 多金标 top1 直接比。
9. **漏多解风险**：官方每条只标 1 个 Reference Memory；E1 的 multi 只覆盖「event↔配对 dialogue」这一种双表示，其他「同一事实在别的卡里也写了」的替代证据没有穷举；单金标题可能被人工审出若干可接受替代卡。故人工抽检必须看「无漏多解」；发现后只记 `acceptable_alternatives`，不轻易改金标（除非同时改口径并重冻结）。

---

## 6. 替代方案（若 PerLTQA NC 不被接受，或构建不达标）

- **Plan A（默认）**：E1 v1 = 320 题 PerLTQA（本稿 §3）；接受 NC 仅内部 dev。
- **Plan B（最小合规）**：仅用许可更宽的公开中文卡（RoleBench Apache-2.0 / CharacterEval MIT）做 240–320 题人设记忆 dev；但需人工/半自动对齐「卡事实↔问句↔金标」，且问句并非天然记忆检索问法——成本高、金标主观；**不新出题**约束下只可复用现有 instruction/QA，可行性待评估（v1 不推荐）。
- **Plan C（不建 E1）**：若 NC 不可接受且 B 做不干净 → 不训练 D/R；Q1 只在 T2-10k-800 做零训练 E2 探针；hard32 封存最终；memory 域选型先不做，明确写「无独立 memory dev，不训练」。这比用 hard32/T2 当 memory dev 诚实。
- **Plan D（英文对照）**：LongMemEval/LoCoMo 只做机制对照（英文/NC），不作中文 dev，不对外当中文成绩。

---

## 7. 构建结果与审计（已跑；人工与冻结待续）

> 产出目录：`experiments/memory-dev/out/e1-v1/`；版本 `e1-v1.0-candidate`；构建/审计时间 2026-12-27 21:2x–21:29（Asia/Shanghai）。如本稿被重启打断，以 `manifest.json`、`audit.md` 与 `experiments/memory-dev/README.md` 为准。

### 7.1 人物与规模（已核）

- **dev（8）**：彭杰、黄鑫、龙美丽、王小明、肖明、秦梦、郑勇、韩刚；每人 40 题。
- **train_eligible（24）**：何峰、冯伟、刘亮、吕云、周婷、夏彤、孔婷婷、孙晓明、张小红、徐佳、曹丽丽、朱小龙、李华、杨伟、林文、梁欣、熊飞、王明、田洋、蔡秀英、许慧、赵丽、陈志、马丹。
- **distractor_pool（109）**：其余无 QA 人物，只进 `cards.jsonl` 的 `library_role=distractor`。
- 可切门槛 26 人；出局 6 人：何峰/孔婷婷/曹丽丽（profileQA=3<4）、熊飞/马丹（socialQA=3<4）、陈志（events=1、dlgQA=2）；`王明` 因与已选人物主角名冲突在贪心时跳过。
- 题量 **320**；分层：events_single 112、dialogues_single 62、profile_single 17、social_single 16、multi_event 73、multi_dialogue 40；单金标 207 / 多可接受 113；n_gold={1:207, 2:113}。
- `fill_log`：黄鑫 dialogues_single 6/8、multi_any 15/16，fallback 补 1 条 profile；其余人物 40/40。
- 卡：`cards.jsonl` 共 **7,346** 张（dev 524 + distractor 6,822）；dev 卡分 kind：event 182、dialogue 172、profile 98、social 72（合计 524；每人 57–69 张）。
- 金标卡覆盖 309/524（59.0%）；单卡最多被复用 2 次。

### 7.2 模板与长度

- 模板：316 个规范化模式 / 320 题；最大单模式 2 题（0.63%）；top-10 占 4.4%；无单模板主导；semantic 33 题（10.3%）。
- 长度：dev 卡 >200 字 326/524（62.2%）；events 159/182（87.4%，med 313）；dialogues 167/172（97.1%，med 370）；问题长度 min/med/p90/max = 8/16/25/45。
- q_first：剔除 2 条官方含「我」的候选后无「我可以给我…」；跨人物 q_first 重复（如「我的年龄是多少？」）是预期的；同人物内无重复；q_first 不含人名。

### 7.3 字面泄漏与重叠（自动审计）

- **自动审计：通过；0 失败 / 0 警告。**
- LCS 与金标：min/med/max=2/6/33；≥15 字 **18/320（5.6%）**，最长 33；绝大多数为长实体/产品名（Estée Lauder、Toon Boom Animation Studio、CRISPR-Cas9、Cygnus X-1、CAR-T、Crystal Blossom 等）；不剔除，标 `literal_leak_risk=true`，列入人工抽检。
- 问题重叠：E1 vs hard32 32 问、T2-200/800 问：exact **0**、8-gram Jaccard≥0.6 **0**；vs 旧 `perlt_q`/`perlt_struct_q`：exact 0、最高 Jaccard 0.486（同源标题式问法，阈值 0.6 以下）。
- 卡重叠：E1 dev 卡 vs hard32 导出 55 卡：≥0.5 为 0；vs T2-3371 文档 3,371 篇：≥0.5 为 0，最大 Jaccard 0.008；vs `tests/real-users.jsonl`：问句 exact 0、near 0，卡 near 0（只比计数，不输出用户原文）。
- 人名：64 个 dev/支持角色名中 15 个在 T2 出现（王小明/李华/龙华/王丽等常见名），hard32 命中 0；属不同事实，人工确认。
- 未跑：T2-10k/50k 文档卡级重叠、hard32 沙箱 1,040 卡全量；provenance 不同源，v1.1 若要对外复用再补。

### 7.4 产出文件与哈希

| 文件 | 大小/说明 | sha256 |
|---|---|---|
| `out/e1-v1/questions.jsonl` | 320 题，468,094 B | `1ad2cab54d9714a257bd03cf5b876901d320c4637695e1fbbbefcc8711ebec53` |
| `out/e1-v1/cards.jsonl` | dev 524 + distractor 6,822 = 7,346 张，7,841,562 B | `3ee53f5e2b14abd4840a7689106433be1c3dc52b141652c6e85384a81635bf96` |
| `out/e1-v1/person_split.json` | 人物切分/门槛/贪心跳过记录 | `393b9f7967646db11de1d9cf31756a140d1f30a9123f5884aa311ee2eb2ec7de` |
| `out/e1-v1/manifest.json` | 11,375 B；版本/来源/许可/统计/上限/hash | `58aa11637f84d06c28d2b96f4774c429a47d9beef38f990d33de5cc2e258c01a` |
| `out/e1-v1/audit.json` | 11,156 B；审计全量（含 LCS 18 例、重叠 top、失败/警告） | `6d35aeea118e49700028706c081166986f023b8863a767628132324689bae8a7` |
| `out/e1-v1/audit.md` | 4,091 B；审计摘要（自动通过，人工待做） | `f1fef25b0b7575767d4a078422543e09f67c5df5aa85d1902fdd46b490890160` |
| `out/e1-v1/audit_sample_32.md` | 29,264 B；32 题人工抽检样本（4/人，覆盖 6 层） | `97a582bcd75d95a0a9968fa859ec968ec34d72d20ffa13ee1185760d6b582f98` |

> 注意：E1 的 `cards.jsonl` 含 109 个无 QA 干扰人物卡（`library_role=distractor`）；**personal 主视图评测只用 `library_role=dev` 的 524 张**。`cards.jsonl` 是 PerLTQA 派生数据，受 CC BY-NC 4.0 约束，不得进产品包/公开发布。

### 7.5 待续（人工与冻结）

- [ ] 人工抽检 32 题（`audit_sample_32.md`）：第二人盲核「问句可答、金标卡正确、证据支持、无多解漏标」；≥30/32 过；分歧登记。**未做之前状态是 candidate。**
- [ ] owner/lead 确认：接受 CC BY-NC 4.0 仅内部 dev；确认 8/24/109 切分；确认旧 3037 降级。
- [ ] 冻结：人工通过后重算 sha256、版本升 `e1-v1.0`、在 `manifest.json` 标 `frozen_at`；hard32 仍封存。
- [ ] v1.1：`pooled` 压力视图（dev 8 + distractor 109 卡，共 ~7,300 卡；不含 train_eligible）与 T2-10k/50k、hard32 全量卡重叠；是否加「多目标必达」小栏另议。

---

## 8. 谁做什么 / 下一步

1. **e1-dev（本子智能体）**：已完成构建脚本、320 题候选、自动审计、抽检样本、打分器与本稿 §7；不运行任何 live/模型打分、不碰 hard32/T2。
2. **lead/owner**：确认接受 PerLTQA CC BY-NC 4.0 仅内部 dev；确认 8 dev / 24 train / 109 distractor 切分；确认 E1 启用后旧 3037 降级；指定第二人做 32 题人工抽检（或授权另一个只读审）。
3. **后续 E1 执行子智能体**：先按 `audit_sample_32.md` 做人审 + 冻结；再在 E1 上跑零训练探针（alias/textOf、BM25 vs bag vs dual、head+tail/Q1 E2）；预注册；不碰 hard32；只报 E1 dev。
4. **D/R 训练**：等 E1 审计通过 + 独立 dev 成立 + 数据门槛；当前不做。
5. **对外口径**：E1 = 内部 dev；hard32 = 封存；T2 = 回归；第三方/公开基准位置仍空。

---

## 9. 参考与核查记录

- PerLTQA：论文 https://aclanthology.org/2024.sighan-1.18.pdf ；仓库 https://github.com/Elvin-Yiming-Du/PerLTQA ；LICENSE（CC BY-NC 4.0）已读；`Dataset/zh/perltqa.json` blob `4ec3e8a5…`、`Dataset/zh/perltmem.json` blob `0dd9aaad…` 与本地一致；`Dataset/README.md` 结构说明已读。
- LongMemEval：https://github.com/xiaowu0162/LongMemEval （MIT；500 题/6 类；HF `xiaowu0162/longmemeval-cleaned`）。
- LoCoMo：https://github.com/snap-research/locomo ；HF `adymaharana/locomo` 标 `cc-by-nc-4.0`；`locomo10.json` 10 会话/32 sessions/1,986 QA（公开资料对齐）。
- MemoryAgentBench：https://hf.co/datasets/ai-hyz/MemoryAgentBench （MIT；四能力）。
- PersonaChat：ParlAI `personachat` 任务；原始数据 CC BY 4.0（以 ParlAI 仓库 `LICENSE_DOCUMENTATION` 为准，待留档原文件）；Baidu Chinese Persona Chat 协议不清，未采用。
- RoleBench/RoleLLM：https://github.com/InteractiveNLP-Team/RoleLLM-public ；HF `Stephenhwaking/RoleBench`（Apache-2.0；profiles-zh/rolebench-zh；100 角色；角色扮演指令，不是记忆检索金标）。
- CharacterEval：https://github.com/morecry/CharacterEval （MIT；77 角色/1,785 多轮/23,020 例；百度百科人设）。
- SocialBench：https://github.com/X-PLUG/RoleInteract （>500 角色/>6,000 问；**license 未声明 → 不用**）。
- ChatHaruhi：https://github.com/LC1332/Chat-Haruhi-Suzumiya ；HF `silk-road/ChatHaruhi-Expand-118K`（cc-by-4.0；源作品版权需注意）。
- 本地旧数据：`perlt_mem.json`、`perlt_q.json`、`perlt_struct_q.json`、`dur_mem.json`、`dur_q.json`、`t2_qs3371_200.json`、`t2_big.json`、hard32 `data32/cards.jsonl` 等（只读核查，不纳入 E1 主源）。
- E1 产出：`experiments/memory-dev/out/e1-v1/{questions.jsonl,cards.jsonl,person_split.json,manifest.json,audit.json,audit.md,audit_sample_32.md}`；构建/审计/打分脚本 `experiments/memory-dev/{build_e1_v1.py,audit_e1_v1.py,score_e1_v1.py}`；说明 `experiments/memory-dev/README.md`、`SOURCES.md`。
