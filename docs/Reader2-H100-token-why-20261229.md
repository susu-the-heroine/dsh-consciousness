# H100 · 第二跳 v3：token 级 probe 匹配 + why 本地改写（H50 40 三次）

> 依据：H99 证纯双塔语义不行（均值 28.33）；H97 的增益来自 probes 注入答案词。H100 把 probe 匹配从"整短语连续子串"改成"**拆 token×IDF**"（`matchMode:'token'`），并给 why/put off/prefer 类题本地补一组通用竞争活动词（`expandProbes`：video games / watching TV / hobbies / relax / free time / favorite activity），日期台账保留；H97 probes 原样复用（零新改写调用）。三次 40 reader+120 judge v2 A/B/C = 480 calls；只用 flash。

## 结果（n=40；3 次）
| 跑次 | 正确 | 准确率 | 修回 | 新增错 |
|---|---:|---:|---|---|
| H100-run1 | 32/40 | 80.0% | X089、X096、X098、X101 | Y056 |
| H100-run2 | 31/40 | 77.5% | X096、X098、X101、X108 | X084、Y087 |
| H100-run3 | 32/40 | 80.0% | X089、X098、X101、X108 | X084 |
| **H100 均值** | **31.67/40（79.2%）** | — | **X098 3/3、X101 3/3、X096 2/3、X108 2/3、X089 2/3** | 噪声：X084 1/3、Y056 2/3、Y087 2/3 |
| H97（probes 短语版） | 32.0/40 | 80.0% | X089 3/3、X098 3/3、X101 2/3、X110 2/3、X108 1/3 | X084 2/3、Y072 2/3、X087 2/3 |
| 基线（4 次均值） | 28.75/40 | 71.9% | — | — |

- 相对基线 **+2.92**；与 H97（32.0）在噪声内打平（−0.33）。
- **覆盖面更广**：X096（2/3，H97 0/3）、X108（2/3，H97 1/3）、X101（3/3，H97 2/3）稳定修回；X098 3/3、X089 2/3。
  - X096 选到 s13「That one is **Max, my childhood dog**」+ s2「my family's dog」→ 推出 Yes（probe 短语「childhood pet」原来匹配不到「childhood pup」，token 化后「childhood」命中）。
  - X108 选到 s2/s12「playing **video games**… relax」→ 答出"更喜欢打游戏"（why 扩展词起作用）。
  - X101 选到 s1「new **collars** and tags for my dogs」+ s3 treats + s28 bed/toys（Andrew 的 bed/toys 是 owner 噪声，但仍 3/3 修回）。
- 判官：3 次 κ .93–1.0、0 disputed；抖动来自 reader。
- **H50 剩余错题已不是检索/选句问题**：全 3 次仍错的 6 题 =
  - X083（gold 争议：Spanish 是 John 的，Tim 只会法语——H74 已标）；
  - X093（gold「cook dog treats」；conv-44 里没有原文，靠推断/审计）；
  - Y078（gold 含「blueberry muffins」，conv-44 无原文，最多 3/4 项）；
  - Y076（计数 two times：s19/s24/s18 都选到了，reader 数不对）；
  - Y068（asthma 医学推断，无直说）；
  - X110（coin-flip）。
  → H50 上限约 33–34；再抠 40 题收益低，应转独立集/更大集。
- lib 更新：`rankSecondHop/planAnswerEvidence` 增 `matchMode`（默认 `'phrase'`=H97 原行为，`'token'`=H100）与 `autoProbes`（why 扩展，默认 false）；`verify-lib` 默认仍 **40/40 复现 H97**；测试 10/10（含新 token 行为）。

## 结论 / 下一步
1. H100（token+why）与 H97 在 H50 打平但修回面更宽；**H100 作为候选实现**（H97 保持可复现）。
2. 下一步：**H98 独立 40 题复验 H100**（probes-h98 + 2 次；对照 H98 基线 32.5 / H97 34.5）；通过后接入可选影子路径（env 默认关；host 给 probes + lib 选句/台账），发布仍归苏苏侠。
3. X083/X093/Y078 gold 争议交人工/审计，不再用模型硬修；X076 计数、Y068 推断归答法/口径。

## 交付 / 边界
- 文件：`experiments/answer-eval/reader-v2/h100/{PROTOCOL.md(待补),build-h100.mjs,run-h100.mjs,data/*,results/run1..3/*}`；`lib/answer-ledger.js` 增 token/autoProbes（默认不变）；本报告；`docs/Reader2-H99-本地语义-20261229.md` 有 H99 负结果与证据审计。
- 480 calls（flash）；未改产品默认/live/installed/包/gold/H55/H97/H98；无人工 κ；不写 SOTA/端到端/独一档；不报钱。
