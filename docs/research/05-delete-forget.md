# 05 · 真删除与遗忘语义：把「沉底」「归档」「清沉底」「真删除」拆开

> 研究日期：2026-12-26 · 只读调研，不改代码 / 真库 / live / raw。
> 真库：`C:\Users\Administrator\.dsh\consciousness-seas\main`，采样窗口 15:19–15:26（本地时间）。
> 注意：采样期间 `raw/2026-12-26.jsonl` 仍在增长（15:18 2,229 行 → 15:25 2,244 行 → 15:29 2,252 行），执行任何清理前必须重新量、先停写。

## 0. 结论先行

### 0.1 一句话结论

**现在这套系统只有「藏」，没有「删」。**「沉底」是把点压到球心；「归档」是把点收进箱子；「彻底清」只从 `data.json` 里移走沉底点。**9 条已沉底的记忆，正文仍完整留在 226 份 data 备份、SQLite 镜像（含 13.4 MB 空闲页）、2 份 5.48 MB 的触屏/桌面 HTML、以及 raw 里**；点一次「历史版本 → 恢复」就能全部复活。UI 上写的「确定清掉？不可恢复」与事实不符。

要做「真删除」，不是再加一个接口，而是补一套**跨层协议**：清单（scope）→ 停写/锁 → dry-run → 逐层删 → 逐层验证 → 审计。并且要把「忘」和「删」在产品语义上彻底分开：**忘可以可逆，删必须可验证。**

### 0.2 三条最值得做

1. **先改语义与文案，再谈实现（半天，零数据风险）**
   把「沉底 / 归档 / 清沉底 / 真删除」定义成四档（D0–D3，见 §2.1）。现有 `/consciousness/delete` 是 D0、`memory_archive` 是 D0'、`/consciousness/purge` 是 D1；UI 的「不可恢复」要么改成「只清主库，备份里还在，可恢复」，要么把该按钮接到 D2 协议。同时修 purge 的悬挂引用（`mergedFrom` / `relations` / `stats`）和「删最大 id 后复用 id」的洞。
2. **做一个只读 dry-run 的离线 CLI：`sea-forget`（清单 → 备份/撤销 → 锁 → dry-run → 逐层 → 验证 → 审计）**
   真正删除走**离线维护窗口**（先停 DSH；理由见 §3.1）。它必须覆盖 14 层（§2.2），其中三处最容易错：① 删除动作自己不能再生成含目标的备份（现有 `writeSea` 必先 `backupSea`）；② 备份里的向量缓存占 6.42 GiB，不能逐条清洗，直接丢弃重建更安全；③ 删掉最大 id 会让新记忆复用旧 id（当前 `id = max + 1`），必须引入单调 `nextId` 或留无正文墓碑。
3. **raw 先清 12-26，11-15/11-16 单独立项**
   12-26 到 15:25 已 2,244 行（15:29 已 2,252，**风暴还在长**），其中 1–104 行是干净前缀（真实对话 + 12 条 goal_round），105 行起是热重载造成的重放风暴（2,140 行）。用「相邻相同记录压成 1 条」→ 125 行；再把 21 条 `<goal_round>` 移出 → **104 行**；再把混进来的 1 条 `Agent delete sent a message`（子智能体消息被当 user）和 1 条 SCHEDULE REMINDER 也移出 → **102 行**（57 me + 45 条真人 user）。全部 evidenceRef 指向 12-26 的条数为 **0**，所以不需要重映射任何证据指针。历史 11-15 + 11-16 是同类重放（213,369 行 / 166.7 MiB，仅 1,145 条唯一、重复行 212,224；唯一行里 951 条是 SCHEDULE REMINDER），清掉后全库 raw 从 255,156 行降到约 40,800 行（−84%）、体积从 280.1 MiB 降到约 110 MiB。

### 0.3 关键数字（2026-12-26 15:19–15:26 实测）

| 层 | 实测 |
|---|---|
| `data.json` | 3,385,778 字节；981 条（活 961 / 沉底 9 / 归档 11）；边 4,198；`relations` 297；非空 `evidenceRef` 126；沉底带指针 5；id 连续 1–981（无 `nextId`） |
| `raw/` | 51 个 `.jsonl` + 2 个 `.bak-echo`；255,156 行；280.1 MiB（293,696,873 字节）；who：user 231,379 / memory 13,546 / me 10,222 / self-check 9；重复 `(who,text)` 行 216,062；goal_round 被当 user 7,327 行；**`Agent … sent a message` 被当 user 3 行（都在 12-26）** |
| 证据链 | `verifyRaw('main')`：`ok:false, linear:false, problems:0, forks:63（全在 12-07）, legacyHashed:9, legacy:236`；126 条指针全部 `quote` 命中，全部指向 `who:'memory'` 行（11-07 109 条、11-05 17 条） |
| `memory.db` | 28,598,272 字节；981 行（`dead=1` 20 行 = 9 沉底 + 11 归档）；边 4,198；`page_count` 6,982；**`freelist_count` 3,272（13.4 MB，46.9%）**；`secure_delete=0`、`auto_vacuum=0`、`journal_mode=wal`；9 条沉底正文前 40 字在 db 文件里命中 166 次 |
| 向量 | `vectors.json` 967 条（活 961 + 6 条归档孤儿 265/269/274/278/291/302）；`vectors.bin` 30,986,240 字节；`vectors.idx.json` 967 个 id；`vectors.queue.json` 空；无 `sent.json` / vec2 / vec3 |
| 备份 | `~/.dsh/consciousness-backups/main`：886 个文件、8,649,245,929 字节（约 8.65 GB）；data 226 份（840 MiB）、`vectors.json` 220 份（975 MiB）、`vectors.bin` 220 份（6.42 GiB，约 78%）、idx 220 份；日期 11-27～12-26；**226/226 份 data 备份都含沉底正文** |
| 海目录杂项 | 24 个 `data.*` 文件 77.8 MiB（18 个 `decay_*.bak`、3 个 `bak-*`、1 个 `bad-*`、1 个 `repair-*`、1 个 `backup_*`）；vectors 旧档 18 个 47.6 MiB；残留 `.lock-8552-…` 1 个 |
| 导出 | `consciousness-mirror/main`：203 个旧 md（11-13 生成）+ `_edges.json`（无 `_data.full.json`）；`意识海_触屏版.html` 与桌面 `意识海.html` 各 5,480,597 字节，**内嵌整份 data.json，含 8 个沉底标题**（今 14:34 生成）；无桌面 `识海-main-*.json` |
| 其他海/垃圾 | `consciousness-seas-trash-043433` 72 文件 1.3 MiB（deep1–12、visit2）；`consciousness-stray` 10.5 MiB（旧触屏 1.98 MiB）；backups 全目录（含其他海）1,765 文件 9,103 MiB |
| 12-26 raw | 2,244 行（3,684,247 字节，sha256 前缀 `a31083a37ca6f5e1`，mtime 15:25:28）；user 1,133 / me 1,111；goal_round 1,080、SCHEDULE 1、`Agent delete sent a message` 3（队友消息被当 user）；相邻重放块压缩后 125 行；105 行起为风暴（2,140 行）；**0 条 evidenceRef 指向它**；今日 main 新增记忆 0、auto-extract 3 次全 `n=0` |

---

## 1. 现有「沉底 / 归档 / 彻底清」各动了哪些层

### 1.1 先对齐语义与入口

| 动作 | 入口与代码 | 实际做了什么 | 是否可逆 | 有无审计 |
|---|---|---|---|---|
| **沉底** | `POST /consciousness/delete`；`routes.js:1249-1294` | 找 id，`backupSea`，置 `dead=true`、`deadAt`、`x/y/z *= 0.05`；**不删正文、不删边、不删指针** | 可逆（清标记 / 恢复备份） | 无 `audit()` |
| **归档** | `memory_archive`（`tools.js:4565-4654`）；`GET/POST /consciousness/archive-data`（`routes.js:2311-2386`）；`lib/archive.js:41-113` | 置 `archived=true`、`archivedAt`、`archiveReason`；检索/注入/星图过滤掉；**仍在 data.json、镜像、备份、导出里**；每次 sweep 最多 1 条/天 | 可逆（`unarchive`） | 有 `archive` / `unarchive` |
| **清沉底（「彻底清」）** | `POST /consciousness/purge`；`routes.js:1296-1349` | 过滤掉 `dead` 点；按 id 清 `data.edges`；`backupSea` 后 `writeSeaStrict(..., {allowShrink:true})`；镜像靠 2 秒防抖全量重建 | **可逆**：`/consciousness/restore` 或 `sea-restore.mjs` 从任一备份恢复即复活 | 无 `audit()` |
| **删整片海** | `POST /consciousness/seas/delete`；`routes.js:867-927` | `backupSea` → `rmSync` 整个海目录（含 raw、memory.db、vectors、data）；删不动则 `rename` 成 `.trash-<sea>-<ts>` 再删；仍失败回 409 | 备份 / 导出 / 桌面 HTML / 旧 trash 仍在 | 无 `audit()` |
| 改 / 纠错 / 失效 | `/consciousness/edit`、`validUntil`、`memory_confirm/doubt/annotate` | 改字段或标待复核；**不是删除**，旧说法仍在 | 可逆 | 有 |
| 念头池 | `consciousness-self.json`（`lib/selfmind.js:165-171`）；内观 `consciousness-thoughts.json` | 超上限/泛句标 `archived`；独立于 data.json，**purge 不覆盖** | 可逆（读改文件） | 部分有 |
| 清日志/清备份 | `pruneStaleBackupsOnce`（`store-js.js:243-266`）；`backupSea` 收口（`store.js:589-633`、`store-js.js:303-323`） | 按名字日期保留「最新 + 30 天内每天头一份 + 最后 200 份」；`C2_BACKUP_PRUNE=0` 可关；撞名 `-2/-3` 也算 | 不可逆（但只删过期备份） | 有 `backup-pruned` |

**关键事实：没有 `memory_delete` 之类的工具。** 模型侧只有 `memory_archive`；删除只能走网页路由（或手改文件）。所以「让大肥鱼自己决定删一条」目前不是能力问题，是产品入口问题。

### 1.2 逐层矩阵：删一条、清沉底之后，东西还在哪

| 层 | 路径 / 形态 | 沉底后 | 清沉底后 | 归档后 |
|---|---|---|---|---|
| 主库 | `main/data.json` | 仍在，带 `dead` | 点已移除；`edges` 清 100 条；`relations`(297)、`mergedFrom`、`stats` **不清** | 仍在，带 `archived` |
| data 备份 | `~/.dsh/consciousness-backups/main/*.json`（226 份） | 仍在全部 226 份 | 仍在全部 226 份（**可恢复**） | 仍在 |
| 向量备份 | `*.vectors.json`（220）、`*.vectors.bin`（220）、`*.vectors.idx.json`（220） | 在 | 在（得重建/丢弃） | 在 |
| raw | `main/raw/*.jsonl`（51 个，255,156 行） | 原话仍在（含 11-07 的 5 个 `memory` 行） | 原话仍在；沉底点的 5 条 `evidenceRef` 指向的 raw 行变成孤儿 | 仍在 |
| raw 旧备份 | `2026-11-08.jsonl.bak-echo-*`、`2026-11-09.jsonl.bak-echo-*`（2 份，246 KB） | 在 | 在 | 在 |
| SQLite 镜像 | `main/memory.db`（+`-wal`/`-shm`） | 行在，`dead=1`（`sqlite-mirror.js:96` 把 dead/archived 合并成 1） | 下次镜像重建后行没了；**空闲页仍可捞到旧正文**（当前 3272/6982 页空闲，`secure_delete=0`） | 行在，`dead=1` |
| 向量 | `vectors.json` / `vectors.bin` / `vectors.idx.json` | 沉底点无向量；归档点有 6 条陈旧向量 | 无（本来就 0 条） | 6 条孤儿仍在 |
| 导出镜像 | `~/.dsh/consciousness-mirror/main/*.md` + `_edges.json` | 不随删除联动；**只要导出时是活的，删后 md 还在** | 同上 | md 保留并带 `archived: true` |
| 触屏 / 桌面 HTML | `main/…/意识海_触屏版.html`；`桌面/意识海.html` | **整份 data.json 内嵌，含 dead**（实测 8 个沉底标题） | 同上；只有 `memory_render`（`--touch` + `copyDesktop`）才会重写 | 内嵌整份 data.json |
| 桌面 JSON | `bin/sea-export.mjs` 输出 `识海-<sea>-<日期>.json` | 默认过滤 dead（`rowsFromJson` 只留 `!dead`） | 会少掉 | **默认包含 archived** |
| 海内杂备 | `data.json.decay_*.bak`（18）、`data.json.bak-*`（3）、`data.json.bad-*`（1）、`data.json.repair-*`（1）、`data.backup_*`（1）等 24 个 / 77.8 MiB | 全部含 | 全部含 | 全部含 |
| 垃圾目录 | `consciousness-seas-trash-043433`（12 个旧海）、`consciousness-stray`（旧触屏 1.98 MiB）、`.trash-*` | 旧副本仍在 | 仍在 | 仍在 |
| 日志与侧车 | audit（+`.1`–`.4`）、search-log（+`.1`/`.bak-1115`）、inject.log、pick-log、self.json、thoughts.json、synth.json、replay、handoff.json、heart、ab-`*`-replay、`z05_inj_*.txt`、sim/* | 标题/查询词/入选 id 可能留存 | 同左 | 同左 |
| 证据指针 | `data.json` 里的 `evidenceRef`（126 非空）与 `evidence` 副本（980 条） | 在 | 沉底的 5 条随点消失；另 121 条保留；raw 行仍在 | 在 |
| 宿主层（不在插件内） | `~/.dsh/sessions`（688 文件 1.08 GiB）、`~/.dsh/记忆`（37 文件 5.6 MiB）、桌面文档、回收站、VSS、云同步 | 在 | 在 | 在 |

### 1.3 关键发现（F1–F13）

- **F1：9 条沉底正文至少还在 6 个面里。** 按 id 逐份解析比对：**226/226 份 data 备份都含全部 9 条原文（9/9）**；`memory.db` 里 20 行 `dead=1` 含全文，前 40 字命中 166 次（含旧页）；2 份 HTML 各含 8 个沉底标题；raw 的 11-07 文件里有 5 条 `who:'memory'` 的正文行（即 15/56/65/68/95 的正文）；`consciousness-mirror` 与 `data.json` 里另有历史副本。
- **F2：「不可恢复」是假话。** `意识海.html:5191` 双击确认写着「确定清掉？不可恢复」；但 `/consciousness/restore`（`routes.js:1390-1453`）与 `bin/sea-restore.mjs` 都能从备份恢复，9 条沉底会全部回来。README 自己也写「一条没删」「沉了的能捞回来」。
- **F3：purge 留下一堆悬挂引用。** 沉底点里 5 条是合并记录：15→73、56→33、65→54、68→49、95→35；对应活点 5 条的 `mergedFrom` 仍是 `[15]` `[56]` `[95]` `[68]` `[65]`。purge 只按 id 过滤 `edges`（含 100 条指向沉底点的边），**不动 `relations`、`mergedFrom`、`stats`**；`stats` 还会停在旧值（当前 `points:981, edges:4198`，kinds 合计 970 已与 981 不一致）。
- **F4：删除动作自己会再生成含目标的备份。** purge 先 `backupSea`（`routes.js:1338`），紧接着 `writeSea` 内部又 `backupSea`（`store.js:430-434`）。所以「清沉底」必然制造至少 1 份含目标的备份；任何 D2 实现都必须禁掉这次自动备份，或者在删除后把它一起清掉。
- **F5：备份被向量缓存撑爆。** 主海 8.65 GB 里 `vectors.bin` 220 份占 6.42 GiB（约 78%）；`C2_BACKUP_VEC_MAX` 默认 64 MiB（`store.js:579`），而当前 `vectors.bin` 30.9 MB < 64 MB，所以每份都拷。`vectors.bin` 是可重建缓存，真删除时应**整类丢弃**而不是逐份改二进制。
- **F6：raw 是最大的层，且没有生命周期。** 280.1 MiB，约为 data.json 的 83 倍；只在追加时加当天文件锁，没有 pruning、没有去重、没有清理入口。里面有 13,546 行 `who:'memory'`（记忆正文的审计副本）和 231,379 行 `user`；`goal_round` 被当 user 累计 7,327 行。
- **F7：raw 重复不是今天才有。**
  - 11-15：174,286 行 / 646 唯一（576 条唯一 SCHEDULE REMINDER、68 条真人、2 条 goal_round，全 who=user）；重复 173,640 行。
  - 11-16：39,083 行 / 499 唯一（375 SCHEDULE、121 真人、3 memory）；重复 38,584 行。
  - 12-26：截至 15:25 2,244 行 / 125 个相邻块；风暴区 L105–2244 共 2,140 行；另有 2 条 15:2x 的新真人消息（各被旧监听追加 3 次）和 1 条 `Agent delete sent a message`（3 次）。
  - 全库 255,156 行里 216,062 行是重复（84.7%）；但 **11-07 的 133 条重复大多是真实的短句重复**（「接着上次说」×76、「重启了」×13），11-08 的「接着上次说」×63 —— **绝不能全局按 (who,text) 去重**。
- **F8：126 条证据指针的现状。** 109 条 → `2026-11-07.jsonl` 第 87–195 行；17 条 → `2026-11-05.jsonl` 第 1–17 行；全部指向 `who:'memory'`（不是 `user`，说明是历史回填，不是新绑定）；全部 `quote` 命中；5 条随沉底点（15/56/65/68/95）指向 11-07 的 101/125/134/137/164 行。**没有任何指针指向 12-26、11-15、11-16。** 若对 11-07 去重，109 条全部前移 7 行（87→80 … 195→188）。
- **F9：正文在库里有三份副本。** `text`、`evidence`（=text，980/981）、`evidenceRef.quote`（最多 200 字，126 条）；raw 里还有 `who:'memory'` 的正文副本（13,546 行）。所以「删 raw」不等于「删正文」，「删正文」也不等于「删证据」。
- **F10：向量与归档/沉底口径不一致。** 9 条沉底点没有向量（应已被重建掉）；6 条归档点（265/269/274/278/291/302）仍留在 `vectors.json`/`bin`/`idx` 里，成为孤儿；`vectorStats` 只统计 `!dead && !archived`。
- **F11：id 会复用。** `writer-js.js:228-234` 与 `tools.js:4893-4894` 都是 `max(id)+1`；当前 id 连续 1–981，无 `nextId`。若删掉最大的 id（如 981），下一条新记忆会拿到 981：旧备份/旧向量/审计/历史指针里的 981 会和新条撞号。**真删除必须先解决单调 id。**
- **F12：审计盲区。** 删一条 / 清沉底 / 删整片海都没有 `audit()`；archive 有。反过来，已有 audit 日志在 `write` 事件里记 `title`，search-log 记查询词与 top 标题，pick-log 记 id/query，`handoff.json` 记 `said`（最近一句用户原话）。真删除清点侧车时不能只看 raw。
- **F13：两套写实现 + 两套文档口径。** 默认走 `store.js`（`routes.js:40`、`tools.js` 均 import 自 `store.js`），`C2_STORE_NEW=1` 才走 `store-js.js`；两套的备份命名/收口已在 12-05 对齐，但任何删除代码必须两条都兼容。README 写「最多留最近一百份，同一分钟只留一份」（实际：最新 + 30 天内每天头份 + 最后 200 份）。这些口径在落地 D2 时要一起改。

---

## 2. 「真删除」应覆盖哪些层、如何验证不可逆、备份/raw 链怎么办

### 2.1 四档语义：D0–D3

| 档 | 名称 | 动什么 | 可逆 | 承诺口径 |
|---|---|---|---|---|
| **D0** | 沉底 / 归档 | 标记 + 检索/注入过滤 | 可逆 | 「不再想起，不是删除；随时能捞回」 |
| **D1** | 清沉底 | 仅 data.json（现状 purge） | 备份里可恢复 | **不能叫「删除」**；应叫「从主库清掉，备份仍可恢复」 |
| **D2** | **应用层真删除**（推荐默认的「真删除」） | 插件管理的全部层 + 备份/导出/侧车；raw 重写重链 | 按设计不可逆（仅在删除窗口内允许撤销） | 「在识海插件管理的文件与备份里检索不到、反查不到、恢复不回来；宿主会话/全盘取证不在承诺内」 |
| **D3** | 取证级 / 合规销毁 | D2 + 全盘加密后销毁密钥 / OS 介质销毁 | 不可逆 | 只对加密卷/受控介质承诺；见 §2.6 |

对用户的按钮建议只暴露三个：**忘（D0）**、**清沉底（D1，明确说备份里还在）**、**真删除（D2，走清单与确认）**。D3 只作企业/合规选项，不在普通 UI 里。

### 2.2 D2 覆盖清单（14 层，按删除时的动作）

1. **主库 `data.json`**：删目标点；清 `edges`（两端任一被删即删）；清 `relations`；清活点的 `mergedFrom`/`mergedInto` 中指向目标的 id；清 `conflictWith`/`dupOf` 等 id 引用（当前为空，但要写通用清理）；清或改 `evidenceRef`；删目标行；`stats` 重算；`meta.count` 更新；**`nextId` 只增不减**；可选留无正文墓碑 `{id, deletedAt, kind:'tombstone', textHash?}`。
2. **raw**：目标行删除（重写重链）或脱敏（保行号）或按行加密销毁（见 §2.5）；同行号的 `evidenceRef` 在同一个事务计划里重映射或置空；`rawref` 内存表清空（离线/重启最稳）。
3. **SQLite 镜像**：关闭连接（`closeAll`）→ 用清洗后的 points 通过 `VACUUM INTO` 建新库并原子替换；删旧 `memory.db`、`memory.db-wal`、`memory.db-shm`；`PRAGMA integrity_check=ok`；`$ grep` 目标串应为 0。
4. **向量**：从 `vectors.json`、`vectors.idx.json`、`vectors.bin` 删目标 id（或整库重建）；清 `vectors.queue.json`；有 `sent.json`/`vectors2/3` 时一并处理；`vectorStats` 验证 missing=0、孤儿=0。
5. **data 备份**（226 份）：逐份 JSON 解析 → 删目标点/边/引用/证据副本 → 重写；或按策略整批封存（见 §2.4）。**不能只按字符串替换**——要按结构删，避免破坏 JSON。
6. **向量备份**（220×3）：`vectors.bin` 直接整类丢弃（可重建，6.42 GiB）；`vectors.json`/`idx` 逐份删 key（或整类丢弃让 `backfillVectors` 重建）。**这是把 8.65 GB 备份从删除里解放出来的关键。**
7. **海内杂备**：18 个 `decay_*.bak` + 3 个 `bak-*` + `bad-*` + `repair-*` + `backup_*`（24 个 / 77.8 MiB）逐份清；`.trash-*` 目录；`consciousness-seas-trash-043433`、`consciousness-stray` 中的旧副本。
8. **导出镜像**：`consciousness-mirror/<sea>/*.md` 与 `_edges.json`；整目录重导或删除目标 md；若存在 `_data.full.json` 一并清。
9. **触屏 / 桌面 HTML**：`意识海_触屏版.html` 与桌面 `意识海.html` 内嵌整份 data.json——**必须用清洗后的 data 重新 `--touch` + `copyDesktop`，或直接删掉**；旧 `consciousness-stray/触屏版-2026-11-16.html` 单独处理。
10. **桌面 JSON**：`bin/sea-export.mjs` 产物若存在，逐个清；以后默认不导出 dead（已如此），D2 后应重导。
11. **侧车与日志**：`consciousness-audit.log*`、`search-log*`、`inject.log*`、`pick-log*`、`refusal-log*`、`replay*`、`self.json`、`thoughts.json`、`synth.json`、`handoff.json`、`heart.json`、`moodline.json`、`preoccupations.json`、`replycheck.json`、`ab-*-replay.jsonl`、`z05_inj_*.txt`、`sim/*`。按「正文/标题/查询词/id」分四类处理：能删的删，日志轮转压缩，保留 id 级审计。
12. **manifest 与账本**：清单本身不能成为泄漏源——只存 id、行号、文件、计数、哈希/HMAC、理由、操作者；**不存正文、不存 quote**。短文本的裸哈希可被字典攻击，敏感内容用 HMAC（密钥不落备份）。
13. **快照/撤销副本**：若留 pre-delete 快照，它必然含目标——要么用一次性密钥加密并销毁密钥，要么用冷却期代替（见 §3.2 步骤 2）。删除完成时验收必须确认快照已消失或不可读。
14. **宿主层（声明与清单）**：`~/.dsh/sessions`、`~/.dsh/记忆`、桌面文档、回收站、VSS、云同步。插件不自动删，但在收据里逐项列出「未覆盖」，避免把 D2 冒充 D3。

### 2.3 「不可逆」的口径与验证电池（V1–V7）

**先说清口径：** 在未加密的本地存储上，插件无法承诺「取证级不可逆」——文件系统日志、SSD 磨损均衡/FTL/预留块、卷影副本、云同步、回收站都可能留副本。**D2 的准确承诺是「应用层可验证的不可逆」**：在 manifest 列出的文件集合内，结构、检索、字节、恢复四条路径都取不回目标。D3 才谈取证级。

| 验证 | 做法 | 通过标准 |
|---|---|---|
| **V1 结构** | 重新 parse `data.json`；`verifyRaw('main')`；`PRAGMA integrity_check`；统计 points/edges/relations/refs/nextId；校验所有 `evidenceRef` 可读且 `quote` 命中 | `problems=0`；forks/legacy 与基线一致（63 / 9 / 236）；无悬挂 `edges`/`relations`/`mergedFrom`；refs 全部可解析 |
| **V2 语义** | `memory_search`/`memory_trace`/`memory_list`/`memory_count`/归档箱/故事线/`/consciousness/evidence` 查目标唯一词与 id；用沙箱跑一次注入 dry-run | 搜索 miss（或「已删除」）；`/evidence?id=` 404/已删除；归档/故事线/注入不出现；`memory_count` 少 N |
| **V3 字节** | 对 manifest 内所有文件（含 JSON、SQLite 二进制、HTML、备份、日志、raw、`.tmp`、`-wal`/`-shm`）扫描目标串：标题、正文 ≥24 字切片、quote、`said/replied/after` 切 3 段、实体 | **命中 0**（白名单只允许 manifest 里的 id/HMAC/计数） |
| **V4 镜像** | 新 `memory.db` 的 `points` 无目标 id；`PRAGMA freelist_count` 显著下降或为 0；磁盘上 `grep -a` 目标串 0；`-wal`/`-shm` 已删 | 行数=清洗后 points 数；空闲页 0；字节 0 命中；`integrity_check=ok` |
| **V5 备份** | 枚举 `consciousness-backups`（data/vectors/idx/bin）、海内 `decay/bak/repair`、raw `.bak-echo`、trash/stray、导出镜像；每份扫描目标串与 id | D2 通过 = 全部 0 命中；且把**最新一份备份**恢复到沙箱海后搜不到（恢复测试） |
| **V6 导出** | 重跑 `--touch`/`memory_render`、`memory_export`、`sea-export`；扫描新产物 | 新 HTML/md/JSON 里 0 命中；旧的或已删、或已重写 |
| **V7 恢复测试** | 取最新备份 → `sea-restore` 到临时沙箱 → 搜目标 → 删沙箱；再拿一份随机旧备份重复 | 全部恢复不回来；若有一份能恢复 → D2 失败，回炉 |

**验收输出必须是一张表**：每个层、检查项、期望、实测、通过/失败；失败就不许写「已删除」。这就是 NIST 800-88r2 说的 verification（检查这次操作是否成功）与 validation（确认残余风险可接受）分开；再往上是文档与签字。区别见 [NIST SP 800-88r2](https://tsapps.nist.gov/publication/get_pdf.cfm?pub_id=960712) 与 [FAQ Q7](https://csrc.nist.gov/files/pubs/sp/800/88/r2/final/docs/sp800-88r2-faq.pdf)。

### 2.4 备份怎么处理：三条路线

**路线 A：到期销毁（把备份「置于不可用」）**
- 做法：保留备份 30 天，删除后目标仍在备份里但不再被读取；到期由 `backupSea` 收口删掉。
- 依据：ICO 对 erasure 与备份的口径——不能立刻覆盖时，应把备份数据「beyond use」（不再用于任何目的），随既定周期被替换后消失。
- 适用：D0/D1，或用户接受「最长 30 天后彻底消失」。
- 不适用：D2 的立即删除承诺。

**路线 B：同步清洗（近期推荐）**
- 删除时扫描并清洗全部备份副本：data/杂备逐份重写 JSON（按 id 删点/边/引用/证据副本），`vectors.json`/`idx` 删 key，`vectors.bin` 整类丢弃，raw `.bak-echo` 同步重写或删除，trash/stray 同步清。
- 规模与耗时：226 份 data（~840 MiB）+ 18 个 decay（~76 MiB）+ 24 个杂备；逐份 `JSON.parse` 再重写，Windows 上预计数十秒到一两分钟；`vectors.bin` 220 份 6.42 GiB 直接 `unlink`，秒级；总空间立刻回收 ~7 GB。
- 备份保留策略改为：删除后不再保留含目标的旧备份；保留期仍按原规则。**代价**：删掉目标前的那一版无法回滚。用「冷却期」代替回滚（见 §3）。
- 关键约束：**删除写本身不能触发 `backupSea`**。需要给 `writeSea` / `writeSeaStrict` 加 `noBackup`（两套 store 都加），或删除后用同一 manifest 把新生成的备份也洗掉（不推荐，容易漏）。

**路线 C：按条加密 / 密钥销毁（终局推荐）**
- 做法：写入时把正文（text、evidence、said/replied/after、herSide、raw.text、quote）用密钥加密；密钥存放**备份之外**（DPAPI/凭据管理器 + 口令派生）；备份、raw、镜像里只留密文与 id/时间/类型等元数据。删除 = 销毁该条/该海密钥（crypto-shredding）。
- 好处：备份再多也不必逐份洗；raw 哈希链可对密文保持连续、不用改行号/哈希；删除是 O(1)。
- 代价：密钥丢失=记忆永久丢失（必须做密钥备份策略）；密文上无法做字面/语义检索，需要读时解密或双写；迁移老数据要一次性重写；元数据（who/at/id/长度）仍会留下。
- 限制：见 [Crypto-Erasure in Hash-Linked Audit Logs](https://zenodo.org/records/21687733)（未同行评审的 working paper）：保证受密钥销毁、残留元数据、哈希算法寿命三者约束。

**建议路线**：现在就能做的是 **B + 冷却期**；C 作为 1–2 周后的架构升级（新增写入用密文，老数据迁移分批）。A 只用于 D0/D1 的诚实口径。

### 2.5 raw 链怎么处理：三条路线

当前 raw 是「一行一条 `{at, who, text, prev, hash}`，`hash = sha256(prev|at|who|text)[:32]`，只追加」。删除/去重必然与「只追加」冲突。可选：

| 路线 | 做法 | 行号 | 哈希链 | 证据指针 | 适用 |
|---|---|---|---|---|---|
| **1. 重写重链** | 删/改行后，从第一行起重算 `prev`/`hash`，原子替换整个文件 | 会变（需 mapping） | 重算后可过 `verifyRaw`；旧 hash 全变 | 按 mapping 原子重映射，或先确认 0 条 | 今天 12-26、11-15/16；去重/修复 |
| **2. 原位脱敏（保行号）** | 只把目标行 `text` 换成 `[已删除]` 或 HMAC 令牌，行数不变；该行及其后重算 hash | **不变** | 重算可过；目标行不可恢复 | 指向目标行的指针变成「已删除」；其余不动 | 单条隐私删除（D2 单条） |
| **3. 按行/按条加密（crypto-erasure）** | 新写入的 `text` 即密文，密钥在 raw 之外；删除 = 销毁密钥 | 不变 | 不变（对密文） | 指向该行的指针解析为「已删除」 | 终局；需先做密钥管理 |

**旧文件/旧 hash 的留痕：** 路线 1 会改变文件内容与 hash；为了可审计，记录 `raw/rewrites.jsonl`（或统一账本）：
`{id, sea, file, at, op:'dedupe'|'delete'|'redact', oldLines, newLines, oldSha256, newSha256, removedRanges:[[start,end]], mapping:{…或省略}, reason, manifestId}`。
- 不写正文；`removedRanges` 足以重现映射；`oldSha256` 证明动过哪一版。
- **不要保留每条短文本的裸 hash** 用于「证明删除」：短句（「嗯」「好」）可被字典穷举；要留就 HMAC。
- **fork / 旧 hash 不要混进同一次清理**：当前 `verifyRaw` 基线是 `forks:63（全在 12-07）, legacyHashed:9, legacy:236, problems:0`。12-26 清理后应仍为这三个数（12-26 自身 0 fork、0 legacy）；12-07 的 63 处分叉是并发留痕，另立 manifest 才修。`docs/证据链完整性.md` 已明确「不改旧 raw、不改行号、不回写」的旧决定——D2 要显式推翻/修订这条，并在文档里写清适用条件。

**raw 也要有备份策略：** 当前没有自动 raw 备份，但有 2 份 `.bak-echo`。D2 时把所有 `raw/*.bak*` 纳入清单。修复型去重（12-26）可以留「隔离副本」（quarantine）到验收；隐私删除不能留明文 quarantine——要么不留，要么加密并销毁密钥。

### 2.6 「不可逆」的边界（必须写进产品文案）

- **SSD/文件系统**：格式化/OS 删除/TRIM 不等于擦干净；有实证研究显示 OS 级删除后文件完整可恢复，FTL、磨损均衡、预留空间会绕过覆写假设（[Digital Forensic Validation of Sanitized Solid-State Drives](https://rd.springer.com/chapter/10.1007/978-3-032-38815-5_27)）。因此「全盘覆写」在 SSD 上不可证明。
- **SQLite**：官方文档明确「删除内容通常不会被擦除，只是标为可复用；VACUUM 可以清掉全部痕迹；`PRAGMA secure_delete=ON` 是另一条路」；WAL 模式还要 checkpoint/清 `-wal`（[VACUUM](https://www.sqlite.org/lang_vacuum.html)、[secure_delete](https://www.sqlite.org/pragma.html#pragma_secure_delete)）。当前库 `secure_delete=0`、`autovacuum=0`，实测 46.9% 空闲页。
- **Windows 卷影副本/文件历史/云同步/回收站**：插件管不到；D2 收据里逐项列出。
- **宿主会话**：`~/.dsh/sessions` 1.08 GiB、`~/.dsh/记忆` 5.6 MiB、桌面文档、Gmail/聊天导出等；不自动清。
- **D3 的正确做法**：整卷加密（BitLocker 等）+ 删除/轮换数据密钥，或 NIST Clear/Purge/Destroy 的介质级流程 + 验证 + 文档。只有它能对「取证级」说话。

---

## 3. 安全协议：清单 → 备份 → 锁 → dry-run → 逐层删 → 验证 → 审计

### 3.1 两种执行模式

- **在线（D0/D1 且只动 data.json）**：沿用现有锁与路由。仍建议补审计、修 `mergedFrom`/`stats`/id 复用。
- **离线维护窗口（D2、raw 重写、备份清洗）**：先退出/暂停 DSH（或至少停载识海插件），用 CLI 执行，验收后重启。理由（都是实测/代码事实）：
  1. `appendRaw` 拿不到锁 3 秒后会**无锁兜底**（`evidence.js:86-99`），在线重写 raw 可能被并发追加覆盖；
  2. `mirrorSoon` 2 秒防抖（`mirror-sync.js:50-73`）可能在删库/重建时开 sqlite；
  3. `writeSea` 必先备份（`store.js:430`），会在删除中途再生成含目标的备份；
  4. `rawref` 内存指针（`rawref.js`）在重写后仍指向旧行号，下一条 `memory_add` 会挂错证据；
  5. 热重载/多窗口会让监听器叠加（12-26 事故根因），在线状态无法保证只有一个写者。
- 若必须在线：需新增 `forget.lock`、让 `appendRaw` 见到它就等待/拒绝（不再 3 秒兜底）、`cancelMirrorSoon` + `closeMirrorAll`、`DSH_AUTO_EXTRACT=0`、`C2_BACKUP_PRUNE=0`，且确认没有其他 DSH 窗口。风险仍高于离线。

### 3.2 步骤 0–9（可直接照做）

**0. 冻结与准入**
- 明确档位（D0/D1/D2/D3）、对象（point ids / raw 文件与行 / 整海）、理由、是否保留冷却期。
- 停写：`cql`（重启加载修复后的代码）或直接关 DSH；确认 `raw/2026-12-26.jsonl` 的 mtime、行数、sha256 在 60 秒内不变；无 `.lock` 残留；确认没有其他 DSH 窗口（`data.json.lock` 不存在/不属于本操作）。
- 记录基线：`verifyRaw`、data 统计、备份清单哈希、`C2_STORE_NEW` 状态、当前 `nextId=max+1`。
- 前置检查：待删 id 是否等于最大 id（若是，先准备 `nextId` 方案）；是否有其他点引用它（`mergedInto`/`mergedFrom`/`relations`/`edges`/`evidenceRef`）；目标是否出现在 raw 其他行/侧车/导出。

**1. 清单（manifest）**
- 从 data、raw、备份、海目录、镜像、桌面、`.dsh` 根侧车做闭包扫描；列出每层要改/删的文件 + 计数 + 字节 + `sha256`（文件级）；记录目标 id、行号、文本切片哈希（HMAC 优先）——**不写正文**。
- 生成 `~/.dsh/consciousness-forget/<manifestId>/manifest.json`；`manifestId = 时间戳 + 随机后缀`；清单只读，后续步骤只追加状态。
- dry-run 与 apply 必须共用同一 planner（禁止两份逻辑漂移）。

**2. 备份 / 撤销**
- **禁止自动备份**：删除写用 `noBackup` 路径；先设 `C2_BACKUP_PRUNE=0` 冻结备份轮转（避免清单与盘上不一致）。
- 撤销只在冷却期内有效：三种做法任选：
  a) **离线 pre-delete 快照**放到 `~/.dsh/consciousness-forget/<id>/snapshot/`，权限收紧，验收通过即删；若验收失败用于回滚；
  b) **一次性密钥加密快照**，密钥单独存，验收通过后销毁密钥（更干净）；
  c) **无快照，纯冷却期**：dry-run 后隔 10 分钟再确认执行（最简单，但中途不能回滚——只适合 D2 小范围）。
- 无论哪种，收据必须写「快照是否已删/密钥是否已毁」；验收扫描时也扫快照路径。
- 注意：pre-delete 快照本身含目标，**它不是备份保留，是临时撤销件**；过期必须自动清。不要把它放进 `consciousness-backups/`。

**3. 锁**
- 新 `forget.lock`（内容 `{manifestId, pid, at, tok}`，防重入）；`data.json.lock`（`lockSea`/`acquireWriteLock`）；raw 文件锁 `raw/<file>.lock`（与 `appendRaw` 同一路径；离线模式下无并发，锁只作保险）。
- 操作前 `cancelMirrorSoon(sea)`、`closeMirrorAll()`、`closeCandidates(sea)`、`closeAll()`（sqlite-mirror 的 `_dbs`）。
- 全程单进程；锁 TTL 60 秒，崩溃后按 pid 判死主；不要手工删别人的锁。

**4. dry-run（必须零写入）**
- 输出逐层 diff：`{layer, path, action, count, bytes, notes}`；目标影响（points/edges/relations/merged/refs/nextId）；raw 行数 old→new、mapping 摘要、受影响的 evidenceRef（列出 id 与旧→新行号）；备份要洗多少份；导出要重生成哪些；侧车命中哪些；预计释放空间。
- **零写入自证**：dry-run 前后对清单内全部文件做 mtime+size+sha256 比对，必须完全一致（`archive` 干跑曾偷偷写 `archiveDaily`，这是教训）。
- 人工复核 + 二次确认（输入 `FORGET <manifestId>` 之类），D2 建议冷却 10 分钟。

**5. 逐层执行（带 journal）**
- 建 `journal.json`：`state` 从 `planned → staged → raw_applied → data_applied → mirror_rebuilt → vectors_scrubbed → exports_rebuilt → backups_scrubbed → sidecars_scrubbed → verified → done`；每步写前 `intent`、写后 `done` + 文件哈希。
- **顺序（离线）**：
  1. 所有新内容先写 `*.staging`（raw 新文件、data 新 JSON、新 memory.db、导出新目录）。
  2. 校验 staging（parse、`verifyRaw` 对 staging 文件、计数、哈希链、目标串 0 命中）。
  3. 原子替换 raw（`renameRetry`）；再替换 `data.json`（含重映射后的 refs / 墓碑 / `nextId` / 重算 `stats`）。
  4. 重建镜像：`VACUUM INTO` 新库 → close → 替换 → 删旧 `-wal`/`-shm`。
  5. 清/重建向量（先删孤儿 id；`vectors.bin` 可整类丢弃后 backfill）。
  6. 重建导出：`--touch` + `copyDesktop`；`memory_export`（或删旧 mirror）；`sea-export` 重生成；清 `consciousness-stray`。
  7. 洗备份：data 备份 + 海内杂备 + raw `.bak-echo` + trash/stray（逐份 plan 重写/删除；`vectors.bin` 整类删；`vectors.json`/idx 删 key 或整类删）。
  8. 洗侧车/日志：按「正文/标题/查询词/id」分类；日志重写或轮转；保留删除账本。
  9. 删撤销快照/销毁密钥；跑验证电池。
- **崩溃恢复**：启动时若见未完成 journal → 按 state 续跑或从快照回滚；不要半途重跑整个流程；staging 与旧文件在 `done` 前都保留。
- **写入口**：D2 的 data 写入用独立原子写（tmp+fsync+rename）或给 `writeSea` 加 `noBackup`；不要走“先 backup 再写”的默认路径。

**6. 验证**
- 执行 V1–V7；另加：
  - 目标 id 的搜索/注入/档案/证据接口探针；
  - 全部备份恢复抽检（最新 + 随机 2 份）到沙箱海；
  - `verifyRaw` 全库基线对比（forks/legacy 不变，problems=0，12-26 自身 0 fork）；
  - `nextId` 检查（新写一条到沙箱海，id > 历史最大）；
  - 文件残留扫描（含 `.tmp`、`-wal`、`-shm`、`.staging`、quarantine/快照路径）。
- 任何一项失败 → 状态停在 `failed`，不写「已删除」；按 journal 回滚或补删后再验。

**7. 审计与收据**
- `~/.dsh/consciousness-forget-log.jsonl`（append-only）：`{manifestId, at, operator, sea, scope:{ids, rawFiles, ranges}, policy, old/new counts, old/new sha256, filesChanged, backupsScrubbed:{data, vec, bin, decay, trash}, verification:{V1..V7}, residual:{sessions, vss, cloud, recycle}, toolVersion, snapshot:{deleted:true|keyDestroyed:true}}`。不含正文；敏感哈希用 HMAC。
- 人读收据（可选写回 `~/.dsh/consciousness-audit.log` 一条 `forget-done`，只带 id/计数）。
- 更新文档：`docs/删除协议.md`、README 的「一条没删」口径（改为区分 D0/D1/D2）、UI 文案。
- **清理审计日志里的旧标题**？`audit.log` 的 `write` 事件带 title；D2 目标若在 audit 出现，应在侧车步骤按字符串/HMAC 清掉对应行（或整段轮转归档），同时保留删除账本。

**8. 重启与回归**
- 重启 DSH（固定版本），`verifyRaw`、`memory_search` 唯一词探针、`memory_trace`、evidence 路由、归档箱、星图、导出、`memory_count`。
- 观察 10 分钟：raw 行数不增长（确认无重放）、无新重复、无 `inject-agent-err` 暴涨、`data.json.lock` 无残留、`memory.db-wal` 不残留。
- 把本次基线写进 `docs/证据链完整性.md` 或新文档（forks/legacy/行数）。

**9. 失败与回滚**
- 冷却期内：从快照恢复 + 恢复旧 `data.json`/raw/镜像；记录 `forget-rollback`。
- 已过冷却期：D2 不可回滚（设计如此）；只能重新写入（新 id）。所以**先沙箱演练，再真库**；真库先挑低价值对象或 dry-run 全量。

### 3.3 哪些操作会破坏旧证据指针

| 操作 | 对证据指针的影响 | 现状证据（实测） | 处理 |
|---|---|---|---|
| 在 raw 中删/插/移动行（含去重） | 后续所有 `evidenceRef.line` 错位；`readRaw` 取到别的行 | 11-07 去重→109 条全部 −7（87→80…195→188）；12-26 0 条；11-15/16 0 条 | 生成 old→new mapping；data 与 backups 内 refs 同步重映射，或先确认 0 条再动 |
| 原位脱敏（行数不变） | 其余行指针安全；指向目标行的变成「已删除」 | — | 目标行 `text` 换令牌，重算该行及后缀 hash；指针保留但解析为已删 |
| 重算 raw hash | 旧文件哈希全部失效；旧备份/旧副本无法用新链复核 | 任意 raw 重写 | 记录 old/new sha256 与 removedRanges；不混入 12-07 fork 修复 |
| purge 移走点 | 该点的 `evidenceRef` 随点消失；raw 行成为孤儿 | 5 条沉底点带指针（15/56/65/68/95）→ 清后 126→121 | 若同时做 raw 脱敏，先处理这 5 行；`mergedFrom`/`relations`/`stats` 同步清 |
| 删正文/证据副本 | `evidence`（980 条）与 `evidenceRef.quote`（126 条、≤200 字）仍是正文副本 | 删 raw 不会删 data 内副本 | D2 必须同时清 `text`/`evidence`/`quote`/`said`/`replied`/`after`/`herSide`；只清 raw 不够 |
| 在线重写后旧 `rawref` 仍在内存 | 下一条 `memory_add` 把新记忆挂到旧行号 | `rawref.js` 会话级 Map | 离线/重启；或清 `rawref`；或 forget 时 bump epoch |
| 用旧备份恢复 | 旧备份若未同步清洗，目标复活；且其中 refs 是旧行号 | 226/226 含沉底；11-07 去重后 226 份 backup 内 refs 仍指旧行 | 洗备份（路线 B）或加密（路线 C）；恢复后校验 refs；D2 后旧备份不可再按旧口径恢复 |
| 删最大 id 后新增 | 新条复用旧 id，旧指针/审计/向量撞号 | id 1–981 连续，无 nextId | 持久 `nextId`（或留无正文墓碑）；writer 与 promise 两处 id 生成都改 |

### 3.4 红线与常见坑

1. **不做全局去重**：只对已证实为「重放风暴」的文件做，「相邻重复块」优先；真实重复（两遍「@ds全破.md」、「接着上次说」×76）必须保留。
2. **不用字符串替换洗 JSON/SQLite**：按结构删；SQLite 用 `VACUUM INTO` 重建，不靠 `DELETE`+`secure_delete` 口头保证。
3. **不在线重写 raw**：`appendRaw` 3 秒无锁兜底是实打实的竞争口。
4. **不让删除自己生成备份**：`writeSea` 的默认备份必须先关；否则永远差一份。
5. **不做「删了但备份里还在」的假 D2**；也不做「删了但 HTML/镜像里还在」的半套。
6. **不留明文撤销快照**；不把收据写成第二个正文库（保持 hash/计数/id）。
7. **不覆盖 12-07 fork 修复**；不把 `verifyRaw` 的 `ok:false` 当成新损坏（63 fork + 9 旧 hash 是已登记基线）。
8. **不要删出无 id 的脏条目**：`writeSea` 有 id 闸与缩水闸；D2 的缩水是预期，要显式 `allowShrink` 且校验条数。
9. **不要忘了 `-wal`/`-shm`/`.tmp`/`.staging`/quarantine**：验收字节扫描必须覆盖隐藏文件与临时文件。
10. **不要在真库做实验**（AGENTS 规矩）：先临时 HOME 沙箱海；真库只做已演练的 dry-run/apply。

### 3.5 最小 manifest / journal 形状

```json
{
  "manifestId": "20261226-1530-a1b2",
  "at": 1798269000000,
  "operator": "cli",
  "sea": "main",
  "policy": "D2-scrub",
  "scope": {
    "pointIds": [15],
    "raw": { "deletedRanges": [[105, 2244]] },
    "reason": "user-erasure"
  },
  "targets": { "textHmac": "…", "titleHmac": "…", "idHmac": "…" },
  "layers": {
    "data": { "file": "data.json", "oldSha256": "…", "removePoints": 1, "removeEdges": 12, "refsRemap": {} },
    "raw": { "file": "2026-12-26.jsonl", "oldLines": 2244, "newLines": 104, "oldSha256": "…", "removedRanges": [[105,2244]] },
    "backups": { "data": 226, "vecJson": 220, "vecBin": 220, "decay": 18, "trash": 1 },
    "exports": { "mirror": true, "touch": true, "desktopHtml": true }
  },
  "snapshot": { "path": "consciousness-forget/<id>/snapshot", "mode": "retained-until-verified", "autoDeleteAt": "…" },
  "verification": { "V1": "pass", "V2": "pass", "V3": "pass", "V4": "pass", "V5": "pass", "V6": "pass", "V7": "pass" }
}
```

（真实 manifest 的 `targets` 不写正文，只写 id/HMAC；`deletedRanges` 可公开，因为不含文本。）

---

## 4. 对已有记忆、证据、链的影响与兼容

### 4.1 如果今天点「彻底清」（清 9 条沉底）

| 项 | 现状 | 清后 | 风险/说明 |
|---|---|---|---|
| points | 981（活 961 / 沉 9 / 归 11） | 972 | 缩水闸要 `allowShrink`；`meta.count` 由 `writeSea` 更新 |
| edges | 4,198 | 4,098（−100 条触沉底的边） | 另有 113 条触归档点的边保留；`edgeEnds` 同时认 `a/b` 与 `from/to` |
| relations | 297 | 297（0 条触沉底） | 当前没挂；但通用实现必须清；否则将来会悬挂 |
| `mergedFrom` | 5 条活点引用 15/56/65/68/95 | 仍指向已删 id（**悬挂**） | 现在代码不清；真删要：删数组元素或留 id-only 墓碑 |
| 证据指针 | 126 | 121（5 条随沉底点消失） | raw 11-07 的 101/125/134/137/164 变成孤儿 `memory` 行（正文仍在 raw） |
| raw | 255,156 行 | 不变（若只 purge） | 沉底正文在 raw 的 11-07 仍可读（11-07 命中 5 行、12-07 命中 7 处） |
| `stats` | points 981 / edges 4198 / kinds 合计 970 | **不变（过期）** | 需重算；`stats` 与 981 已不自洽 |
| id | 连续 1–981 | 若删的是 15…185，next 仍 982 | 若删最大 id → 下一写复用该 id；必须 `nextId` |
| 备份 | 226 份含沉底 | **仍含**（purge 先备份，writeSea 又备份） | 恢复任一份 → 9 条复活；UI「不可恢复」不成立 |
| 镜像 | 981 行，20 行 dead=1 | 2 秒后重建为 972 行；空闲页留旧文 | 需 `VACUUM INTO` 并删 `-wal`/`-shm` |
| 向量 | 967（6 归档孤儿） | 不变 | 沉底本来 0 条；归档 6 条仍在 |
| HTML/导出/杂备 | 含沉底 | 不变（除非重生成/洗） | 8 个沉底标题 | 

**结论：现在的「彻底清」最多是 D1，不是 D2。** 如果用户问的是隐私（「吸烟与喝酒，他说删就删」这类），必须走 D2；如果只是「从主库清掉、别参与检索」，D1 可以，但文案要改成「备份仍可恢复」。

### 4.2 如果今天清 12-26 raw（方案 B）

- `data.json`：**0 改动**（0 条 evidenceRef 指向 12-26；今日 born=0、无 `write` 审计；auto-extract 3 次 n=0；main 只 lastSeen 变了 16 条）。
- `raw/2026-12-26.jsonl`：2,244 → 104 行（方案 B）；被删 2,140 行全是重放块与 21 条 goal_round；保留 57 me + 45 真人 + 1 schedule + 1 agent；`@ds全破.md` 两次都保留；15:2x 两条真人新消息保留。方案 D 再移出 schedule/agent → 102 行 = 57 me + 45 真人。
- 行号：方案 B 删掉了前缀里的 12 条 goal_round，L78 之后行号前移；当前 0 指针，无影响；执行前再查一次。若想「1–104 行号原样」，只能选方案 A（保留 21 条 goal_round）。
- 哈希链：全文件重算；12-26 原本 0 fork、0 legacy、2,244 行全有 hash；重算后仍 0 fork、0 legacy；`verifyRaw` 全库 `forks` 仍 63（12-07）、`legacyHashed` 仍 9、`problems` 仍 0。
- 镜像/向量/备份/HTML/侧车：**不受影响**（12-26 没有新记忆、没有新指针、没有新导出）；但 raw 自身要留隔离副本与账本。
- 其他影响：`rawStats` 行数/字节下降（仅 12-26 文件 3.5 MiB → 约 0.2 MiB）；后续测量（voice/style）不会再被 1,080 行 goal_round 污染。

### 4.3 如果清 11-07 / 11-15 / 11-16（建议分开评估）

| 文件 | 行数 → 方案 | 证据指针 | 建议 |
|---|---|---|---|
| 11-07 | 489 → 356（去重 133，多为真实短句重复）；含 2 条 goal_round（L308/314） | **109 条全部 −7** | **不动**。若必须动：必须同步重映射 226 份备份里的 refs；成本高、风险大；而且 133 条重复多为真实重复，去重会改变对话语义 |
| 11-05 | 17 行全 `memory`，0 重复 | 17 条（1–17） | 不动 |
| 11-15 | 174,286 → 646（保守保留每类首次；576 schedule + 68 真人 + 2 goal_round） | 0 | **可清，单独 manifest**；先冻结，保留 quarantine 7 天；raw 体积 136.17 MiB → <1 MiB |
| 11-16 | 39,083 → 499（375 schedule + 121 真人 + 3 memory） | 0 | 同上（30.53 MiB → <1 MiB） |

- 若同时清 11-15/11-16 与 12-26（B）：全库 255,156 → 40,792 行（−84.0%）；raw 280.1 MiB → 约 110 MiB。
- 11-15 的 576 条唯一 schedule 文本是不同提醒批次（含不同 `reminders_json`）；保守保留可保住定时提醒的审计；更激进可全部移出（只留 68 条真人）。**建议保守**：先保真，再谈瘦身。
- 11-15/16 有没有被别的层引用：实测 `data.json` 0 条、search/inject/audit 日志里无这两个文件名；主要风险是 `rawStats` 与旧备份中没有它们（raw 无自动备份，只有 11-08/09 的 `.bak-echo`），因此重写风险低于 11-07。
- 注意：11-15/16 的 `SCHEDULE REMINDER BATCH` 是自动消息，被当 `who:'user'` 落盘；新代码的 `isAutomatedMessage`（`autoextract.js:18-26`）**只拦 goal_round / system-reminder / Objective / Round / Continue**，不拦 `[SCHEDULE REMINDER BATCH]`。要不要把它补进自动消息分类（或 `who:'schedule'`）需要产品决定；清了 11-15/16 后至少存量不再涨。

### 4.4 兼容矩阵

| 场景 | 现状 | D2 之后应如何 |
|---|---|---|
| `restore` 任一旧备份 | 目标复活 | 洗过的备份恢复后不复活；若保留 sealed 备份，`/consciousness/restore` 应识别并拒绝/警告；恢复后校验 refs |
| 旧备份里的 `evidenceRef` 行号 | 与当前 raw 同行号（若只 purge）；11-07 去重后失配 | 若动 raw → 必须同时重映射备份内 refs，或标记这些备份为「旧行号、不可直接恢复」；12-26 不动 data 备份，无此问题 |
| `memory_export` / `_data.full.json` | 含 archived；`_data.full.json` 含全部（连 dead） | 导出是备份用途可保留全量，但要标注；D2 后必须重导/清旧导出 |
| 触屏 / 桌面 HTML | 内嵌整份（连 dead） | 生成时过滤 dead/archived，或设为「含全部」显式选项；D2 后必须重生成 |
| `sea-export` 桌面 JSON | 过滤 dead、含 archived | D2 后重生成；以后可加 `--mode live|xall` 说明 |
| `memory_import` / `sea-restore` | 只装 `.md`（活/归档、无沉底）或全量 `_data.full.json` | 文档写清各自口径；D2 后旧导出与旧备份均视为「删除前版本」 |
| `C2_STORE_NEW` 两套写 | 默认 `store.js`，开关走 `store-js.js` | forget 写入必须对两套一致；或强制在离线 CLI 里直接原子写 |
| `verifyRaw` 基线 | `forks:63, legacyHashed:9, legacy:236, problems:0` | 任何清理都保持这三个数；12-07 fork 另案 |
| id 单调 | `max+1` | 持久 `nextId`（`data.json` 或 `meta.json`），写入侧与 promise 生成都改用；`sea-restore` 保留 |
| 文档/文案 | README「一条没删」；UI「不可恢复」 | 统一：D0/D1 可逆；D2 才说删除；D3 另说取证级 |
| 审计 | delete/purge 无记录；audit 带 title | 删除必须留账本；审计本身也要按 D2 目标清标题 |

### 4.5 新写入必须补的兼容

1. **ID 单调**：`writer-js.js:228-234`、`tools.js:4893-4894`、`style-store.js:63-77` 三处都走 `max+1`；至少 data points 两处改为读 `data.nextId`（`max(现存, 历史)`），每次写加一；`readSea` 已保留未知顶层字段。
2. **raw 写入幂等与分类**：`inject.js` 的 `_bindAgent` + `lastMeRaw` / `lastUserRaw` 已在工作副本（12-26 修），但还需要：跨热重载不叠加（已有 disposers）、`appendRaw` 前按 `(who,text)` 短窗口去重、自动消息分类扩到 `[SCHEDULE REMINDER BATCH]` 与 `Agent … sent a message:`（或 `who:'schedule'|'agent'`）、`goal_round` 永不作为 `user` 证据（`memory_add` 挂 ref 前再查 `isAutomatedMessage`）。
3. **raw 重写 epoch**：D2/去重后递增 `rawEpoch`/写 `raw/rewrites.jsonl`；`rawref` 带 epoch，不匹配就丢弃；避免旧指针挂新行。
4. **删除入口**：先只上 CLI（dry-run/apply）；等测试与沙箱演练过再考虑 UI 的 `D2` 按钮。不要在没有清单/验证前让模型调用「删除」。
5. **archive 与 delete 解耦**：归档是可逆的「想不起来」；用户说「删」时不要用 archive 冒充。

---

## 5. 附：2026-12-26 raw 污染清理方案（重点）

### 5.1 现场（15:25:28 快照；采样期间仍在增长，执行前必须停写重测）

- 文件：`main/raw/2026-12-26.jsonl`；2,244 行、3,684,247 字节、sha256 前缀 `a31083a37ca6f5e1`、mtime 15:25:28。
- 增长轨迹：15:18 2,229（raw 里自己报的数）→ 15:21 2,235 → 15:23 2,241 → 15:25 2,244 → **15:29:18 2,252**。**风暴还在长**——本文所有 2,244 行数字是 15:25:28 快照，执行前必须停写并重测。
- 组成：user 1,133 行（`<goal_round>` 1,080 + `[SCHEDULE REMINDER BATCH]` 1 + 真人 49 + `Agent delete sent a message: …` 3）；me 1,111 行。真人 49 行里含 `@ds全破.md` 两次、15:2x 的两条新消息各 3 次；`Agent … sent a message` 是**子智能体/队友消息被当 user**（不是本人），也各 3 次。
- 重放结构：相邻相同 `(who,text)` 压块后 **125 块** = 57 me + 21 goal_round + 45 真人 user 块（`@ds全破.md` 两次真实重复保留）+ 1 SCHEDULE + 1 `Agent … sent a message` 块；**L1–104 是干净对话（48 me + 12 goal_round + 1 SCHEDULE + 43 真人 user 行）**；**L105 起 21 块（2,140 行）是风暴**：
  `105(me×69) → 174(goal×69) → 243(me×150) → 393(goal×150) → 543(me×185) → 728(goal×185) → 914(me×286) → 1200(goal×286) → 1488(me×364) → 1852(goal×366) → 2218…2244(收尾 11 块)`。
- 真实对话：L104 之前最后一次真人消息 L100（14:50:19「还是自动化最好…」）；15:2x 又出现两条真人新消息（`子智能体可以派很多应该`、`这个智能体团队协作 你也可以发挥起来`，各被旧监听追加 3 次）；另有 1 条 `Agent delete sent a message: …`（我发给 lead 的中途预警，被当 user 追加 3 次）——**队友/子智能体消息也会混进 user 行**，`isAutomatedMessage` 目前不认这种格式。
- 数据面：main 无新增记忆（born today 0、learnedAt 0）；`audit` 今日 3,499 行，`write` 只出现在 `dbg` 海 2 条；`auto-extract` 3 次全 `n=0`；`inbox-skip-auto` 无（live 还是旧版）；`inject-agent-err` 1,155 次；`archive-auto` 1 次；16 个点 `lastSeen` 更新；data.json mtime 15:02。
- 证据：0 条 `evidenceRef` 指向 12-26；0 条指向 11-15/16；`rawref` 只在内存，重启即清。

### 5.2 根因（代码级）

1. **监听器叠加**：热重载后 `agent/inbox/inserted` / `agent/turn-stopping` 被绑多份；work copy 已加 `_bindAgent`（`inject.js:2086-2092`，登记 `lifecycle.disposers`）和 `lastMeRaw`（`inject.js:2119-2122`，15 秒内同文不重记）、`lastUserRaw`（`inject.js:2260-2266`，10 秒去重）；**live 仍是旧版**，需 `cql` 才加载。
2. **自动消息被当 user**：旧版把 `<goal_round>` 直接 `appendRaw(sea,'user',txt)`；work copy 已有 `isAutomatedMessage`（`autoextract.js:18-26`，拦 `^\s*<goal_round>`、`system-reminder`、`Objective:`、`Round:`、`Continue working…`），在 `inject.js:2203-2208` 拦下不落 raw；但 **live 未加载**。`[SCHEDULE REMINDER BATCH]` 与 `Agent … sent a message:` 都不在拦截表里（11-15/16 的 213k 行是前者；12-26 的 3 行是后者）。
3. **风暴放大**：15:01:38 起一轮重载后，N 个旧监听同时触发；每轮把同一 me 回复追加 N 次、同一 goal_round 追加 N 次；N 递增（69→150→185→286→364/366），于是 2,140 行里只有 21 个实际事件。
4. **为什么 12-26 是 2,244 而不是几千**：15:18 左右执行过一次 `cql`（L2218 之后），监听器清掉一轮；但旧版仍在，收尾又出现 ×1/x2/x3 小重放（L2218–2244）——**重启后才恢复单写**，但**已写进文件的不会自愈**。15:2x 的两条真人新消息与 1 条 agent 消息各 3 次，也是这个收尾重放。

### 5.3 清理规则：为什么不能按 `(who,text)` 全局去重

- 12-26 真实对话里 **`@C:\Users\Administrator\Downloads\ds全破.md` 在 13:20 和 13:44 各发了一次**（L39 与 L48，两次 me 回复不同）。按 `(who,text)` keep-first 会删掉第二次——把真实对话剪断。
- 15:2x 的两条真人新消息（`子智能体可以派很多应该`、`这个智能体团队协作 你也可以发挥起来`）是本人说的，重复 3 次是重放，去重后各留 1 条；`Agent delete sent a message:` 不是本人说的，建议单独移出（不计入「他说的」）。
- 11-07 的重复（「接着上次说」×76、「重启了」×13）也大多是真实重复。
- 正确规则：**只处理「连续相同记录」= 同一事件被重复追加的痕迹**；不要跨时间、跨轮次做文本去重。12-26 用「相邻块压缩」即可无损恢复：L1–104 原样；L105 起每块留 1 条。

### 5.4 方案 A / B / C / D 与预期结果（2,244 行快照）

| 方案 | 规则 | 结果行数 | 说明 |
|---|---|---|---|
| **A 保守（只压重放块）** | 相邻相同 `(who,text)` 压成 1 条 | **125** 行 = 57 me + 68 user（21 goal_round + 45 真人 + 1 SCHEDULE + 1 agent） | **L1–104 行号与内容逐字节不变**；21 条 goal_round 保留（12 在干净段 + 9 在风暴） |
| **B 推荐（压块 + 移出 goal_round）** | A 后再删/迁出全部 `<goal_round>`（21 条） | **104** 行 = 57 me + 47 user（45 真人 + 1 SCHEDULE + 1 agent） | 由于删掉前缀中的 12 条 goal_round，L78 之后行号前移；**当前 0 指针所以安全**；raw 里不再把自动 prompt 当 user 原话 |
| **C** | B + 移出 1 条 SCHEDULE REMINDER | **103** 行 = 57 me + 46 user（45 真人 + 1 agent） | 建议先问用户：定时提醒算不算「他说的」；默认不删（可选） |
| **D 最干净** | B + 移出 SCHEDULE 与 agent 消息（自动 prompt / 定时 / 队友都移出 `raw/`，可迁到 auto 侧车） | **102** 行 = 57 me + 45 真人 user 块 | 「他说的」只剩本人：45 块里含 `@ds全破.md` 两次；建议长期采用，执行前获用户点头 |

- 映射：由工具生成 `oldLine → newLine`（A：105→105、174→106、243→107、393→108、543→109、728→110、914→111、1200→112、1488→113、1852→114、2218→115、2219→116、2220→117、2222→118、2224→119、2227→120、2230→121、2233→122、2236→123、2239→124、2242→125；B：105→93、…、2239→103、2244→104；D 同 B 去掉 SCHEDULE/agent 后再前移 1–2 行）。写入账本；当前无 refs 要改。
- 选 A/B/D：A 只修重放、零行号变化；B 把 goal_round 清干净；D 把「他说的」清干净（推荐终态）。无论哪个都**不能**用全局 keep-first（会丢两次 `@ds全破.md` 中的一次）。
- 选 A / B / D：如果只求「把重放清掉、零风险」，选 **A**；如果还想修正「goal_round 被当 user」污染（测量/自动写/风格统计），选 **B**；如果要把「他说的」清干净（agent/定时也移出），选 **D**（推荐终态，先获用户点头）。不管哪个，**不能**用全局 keep-first（会丢两次 `@ds全破.md` 中的一次）。

### 5.5 证据指针与哈希链

- 执行前硬检查：`data.json` 里 `evidenceRef.file === '2026-12-26.jsonl'` 的条数必须为 0（当前 0）；若 >0，全部必须在保留行（A: L1–104；B: 对应映射）内；否则中止改走重映射。
- 哈希链：12-26 原本 0 fork、0 legacy、全行有 hash；重写后从第一行重算 `prev`/`hash`；`verifyRaw('main')` 预期 `problems:0`、全库 `forks:63`（12-07 不变）、`legacyHashed:9`（不变）、`legacy:236`（不变）；12-26 自身 `forks:0`。
- 账本：`{file, op:'raw-clean', rule:'adjacent-runs+drop-goal-round', oldLines:2244, newLines:104, oldSha256, newSha256, removedRanges, mapping, at, manifestId}`；不存正文，不存每行裸 hash。
- 隔离副本：把原文件复制到 `~/.dsh/consciousness-forget/quarantine/<id>/2026-12-26.jsonl`（**放在 raw 目录之外**，避免被 `rawStats`/`verifyRaw` 扫到）；验收通过后再删/保留 7 天由用户定。注意：若最终目的是「删掉这些重复内容」，隔离副本里就仍有它们——12-26 是**修复**不是隐私删除，可以留；若是隐私删除，必须加密/不留。

### 5.6 今天就能执行的步骤（离线，按最短路径）

0. **停写**：`cql` 或关 DSH；确认 mtime 稳定 60 秒、无 `raw/*.lock`、无 `data.json.lock`。先不要动 data/backups。
1. **记录基线**：行数、sha256、`verifyRaw` 输出、`data.json` 指针扫描结果、`grep` 确认 12-26 统计。
2. **复制隔离**：`copy raw/2026-12-26.jsonl → consciousness-forget/quarantine/<id>/`；记 sha256。
3. **dry-run**（新 CLI `bin/sea-raw-clean.mjs --sea main --file 2026-12-26.jsonl --mode runs --drop goal-round`；方案 D 加 `--drop schedule,agent`）：输出 125/104/102 行、保留行、删除区间、映射、预期 `verifyRaw`；核对 L1–104（A）或保留段（B/D）逐字节一致；核对真消息 `@ds全破.md` 两次、15:2x 两条新消息都在；核对 agent/schedule 按选择移出。
4. **apply**：写 `*.staging` → 校验 0 相邻重复、0 goal_round（B/D）、按方案 0 agent/schedule、链校验通过、行数一致 → 原子替换 → 写 mapping/ledger。
5. **验证**：`verifyRaw('main')` 期望值；12-26 行数；`grep` 确认无 goal_round（B/D）；`data.json` 未变；`npm run test:raw` 全绿（沙箱，不碰真库）。
6. **重启 + 观察**：重启 DSH（已加载新版），观察 10 分钟：raw 行数不再增长、无新重复、`inject-agent-err` 不暴涨；确认 `cql` 后新对话只落 1 份。
7. **验收后**：删除隔离副本或保留 7 天；把结果写进 `docs/证据链完整性.md` 基线与本文件附录。
8. **11-15/11-16**：另开 manifest，按同工具 `--mode runs`，不混进 12-26；先冻结+隔离；保留真人行与每条 schedule 首次；验收后清隔离。

### 5.7 风险清单（12-26 专项）

1. **边清边写**：风暴还在追加；不冻结就重写 = 丢新行/链断。**先停写，再动文件。**
2. **锁兜底**：在线重写时 `appendRaw` 3 秒后无锁追加（`evidence.js:86-99`）；离线或加 forget 锁。
3. **`rawref` 陈旧**：在线时旧会话指针仍指旧行号，新记忆会挂错；离线/重启；或 epoch。
4. **错误去重**：`(who,text)` 全局 keep-first 会丢 `@ds全破.md` 第二次、以及 11-07 的「接着上次说」；严格用「相邻块」规则。
5. **映射缺失**：若未来已有 refs，删行后必须 remap；当前 0，但执行前再查；`readRaw` 按非空行取，注意空行也会影响。
6. **链重算不可逆**：旧 hash 全部消失；用旧 sha256 + removedRanges 记账；不要保留每行裸 hash（短句可穷举）。
7. **误碰 fork/legacy**：12-07 的 63 fork、9 条 legacyHashed 保持原样；12-26 自己 0 fork。
8. **隔离副本泄漏**：quarantine 放 raw 外；修复场景可留 7 天，隐私删除不可留明文。
9. **并行操作**：不要同时跑 purge/restore/export/memory_render；它们会读旧文件或重写 HTML/备份。
10. **验收遗漏**：`verifyRaw` 只验 `.jsonl`，不验 `.bak-echo`；raw 目录里的 2 个旧 `.bak-echo` 不参与 12-26，但扫描时要排除以免误报；`.lock` 文件也不要当数据。
11. **指标误读**：清完 `rawStats` 行数/字节下降是预期；`verifyRaw` 的 `ok` 仍可能是 `false`（63 fork + 9 legacy）——要与基线比，不能拿 `ok:true` 当唯一标准。
12. **队友/子智能体消息混进 user**：`Agent delete sent a message: …` 被当 user 落 raw（3 行）。它不是本人说的，不能算「他的原话」、更不能挂 evidenceRef；清理时按方案 B/D 移出（或迁到 auto 侧车），未来在 `isAutomatedMessage` 里加 `^Agent [\w-]+ sent a message:`。

### 5.8 历史 11-15 / 11-16 同类风暴（建议单独立项）

- 规模：11-15 174,286 行 / 646 唯一 / 173,640 重复（576 unique SCHEDULE + 68 真人 + 2 goal_round，全 user）；11-16 39,083 行 / 499 唯一 / 38,584 重复（375 SCHEDULE + 121 真人 + 3 memory，user 496 + memory 3）；合计 213,369 行、166.7 MiB，占全库行数 83.6%、raw 体积 59.5%。
- 证据面：0 条 evidenceRef 指向它们；data/日志/其他 raw 无 filename 引用；raw 无自动备份（只有 11-08/09 `.bak-echo`）。
- 建议：同 12-26 的工具，`--mode runs`；保守保留每类首次（1,145 行，其中 951 条是唯一 schedule 批次）；或激进只留 189 条真人 + 2 条 goal_round + 3 条 memory = 194 行（需用户点头）；验收后全库 255,156 → 40,792 行（−84.0%），raw 280.1 MiB → 约 110 MiB。
- 若同时想清 11-07：**不要**；109 条指针全 −7、226 份备份内 refs 需同步重映射，且 133 条重复多为真实重复；另案评估。
- 未来防止：`[SCHEDULE REMINDER BATCH]` 分类；定时提醒若只是自动投递，落 `who:'schedule'` 或不落 raw；`goal_round` 永不落 user；监听幂等+热重载清理；raw 按月/按大小轮转与配额（如单文件 ≤200k 行、超限告警）。
- 同时：`Agent … sent a message:` 这类子智能体/队友消息，不应被当 user 原话（12-26 已出现 3 行）；`isAutomatedMessage` 或 inbox 入口要识别。

---

## 6. 最小实现、测试、分阶段落地

### 6.1 最小实现（文件/函数级）

**新增**
- `lib/forget.js`：`planForget(sea, scope, opts)`（只读生成 manifest/逐层 diff）、`applyForget(plan)`（journal、staging、逐层）、`verifyForget(plan)`（V1–V7 电池）、`rollbackForget(journal)`。
- `lib/raw-clean.js`：`planRawClean({sea,file,mode:'runs'|'redact'|'delete',dropGoalRound})`、`rewriteRaw(file, plan)`（staging→validate→rename）、`remapRefs(data, mapping)`；复用 `evidence.js` 的 `hashOf`（建议导出为 `rawHashOf`）。
- `lib/backup-scrub.js`：`scrubDataBackups(sea, plan)`、`scrubVectorBackups`、`scrubStrayAndTrash`；枚举 `decay/bak/repair`、`.bak-echo`、`trash-*`。
- `bin/sea-forget.mjs`（`--sea --ids --raw-file --policy D2 --dry-run --yes --no-snapshot`）；`bin/sea-raw-clean.mjs`（`--file --mode runs --drop goal-round --dry-run --yes`）。
- `docs/删除协议.md`（从本文件精简成操作手册）；`docs/research/05-delete-forget.md`（本文件）。

**改动（按优先级）**
1. `lib/routes.js`：
   - purge 清 `relations`、`mergedFrom`/`mergedInto`、重算 `stats`、写 audit；或直接改为调用 `forget`（D1 路径）。
   - `delete` / `seas/delete` 补 audit。
   - `restore` 识别「删除前/已封存」备份并拒绝或警告；恢复后校验 refs。
   - UI 文案：「彻底清」→「清沉底（主库；备份仍可恢复）」；D2 走 CLI/后续入口。
2. `lib/store.js` + `lib/store-js.js`：`writeSea` 支持 `{noBackup:true}`；`backupSea` 支持跳过 `vectors.bin`（可由 `C2_BACKUP_VEC_MAX` 调小或新开关）；两套对齐。
3. `lib/sqlite-mirror.js`：`rebuildFrom(sea, points)` 用 `VACUUM INTO` + 原子替换 + 删 wal/shm；`closeAll` 已存在；FTS 模块缺失时跳过。
4. `lib/evidence.js`：导出 `rawHashOf`、`rewriteRawFile`（加锁/原子写）、`rawStats` 保持只读；`appendRaw` 加「forget 锁存在则等待/拒绝」。
5. `lib/writer-js.js` + `lib/tools.js`（以及 `promise` id）：`nextId` 单调；D2 后不再 `max+1`。
6. `assets/add_memory.py` `build_touch()`：清洗后数据或过滤 dead；`lib/tools.js copyDesktop` 同步；`bin/sea-export.mjs` 明确 dead/archived 选项。
7. `lib/mirror-export.js`：`_data.full.json` 保留（备份用途），但导出说明与 D2 后重导；`mirror-export` 是否过滤 archived 由产品定（当前含）。
8. `lib/autoextract.js`：`isAutomatedMessage` 增补 `[SCHEDULE REMINDER BATCH]` 与 `^Agent [\w-]+ sent a message:`（或独立 `who:'schedule'|'agent'`）；`inject.js` 在 `memory_add` 挂 evidence 前二次检查。
9. `tests/` 与 `package.json`：新增 `test:forget`、`test:raw-clean`、`test:forget-e2e`。
10. README/CHANGELOG：区分「忘/清/删」，备份口径改为实际规则。

### 6.2 测试清单（全部用临时 HOME 沙箱海；不碰真库）

1. **`tests/forget-plan.mjs`**：dry-run 前后全文件 `mtime+size+sha256` 不变（对 `archive` 干跑偷偷写 `archiveDaily` 的回归）；manifest 闭包：目标 id、边、relations、mergedFrom、refs、备份、导出、侧车全部列出；apply 与 plan 同源。
2. **`tests/forget-e2e.mjs`**：造一个小海（data 10 条含沉底/归档/合并/证据 ref、raw 3 天含事件、226→3 份备份、decay、memory.db、vectors、mirror、触屏 HTML、桌面副本、日志侧车）；执行 D2；断言：V1–V7 全过；每层 0 命中；最新备份恢复后目标不在；`nextId` > 最大 id；`verifyRaw` 基线不变；账本不含正文。
3. **`tests/raw-clean.mjs`**：合成 12-26 形态（无真实隐私文本）：L1–104 干净、L105 起重放块、`@file` 类真实重复、goal_round / schedule / `Agent … sent a message` 混入；A/B/D 方案断言：A 保留 1–104 行号与原字节；B 104 行、无 goal_round、真重复保留；D 102 行、只剩 me 与真人；链验证；映射；`drop` 后 refs 重映射正确（另造 11-07 式 109 refs、去重 −7 的用例，断言 refs 同步 −7）。
4. **`tests/forget-id.mjs`**：删除最大 id 后新写 id 不复用；promise id 同理。
5. **`tests/forget-restore.mjs`**：D2 后 `restore` 最新备份/随机旧备份不复活；sealed 备份被拒绝/警告；旧备份中 refs 映射不指错行。
6. **`tests/forget-sqlite.mjs`**：重建后 `integrity_check=ok`；无 `-wal`/`-shm`；空闲页 0；旧 db 字节扫描 0 命中；`vectorStats` 无孤儿。
7. **`tests/forget-lock.mjs`**：`forget.lock`/`data.json.lock`/`raw/*.lock` 被占时拒绝（不硬写）；过期锁可清；崩溃后 pid 死主可恢复；journal 断点续跑。
8. **`tests/forget-atomic.mjs`**：在 raw 替换后、data 替换前杀进程 → 重启按 journal 恢复/续跑，不出现半套状态。
9. **`tests/export-after-forget.mjs`**：`--touch`/`copyDesktop`/`memory_export`/`sea-export` 产物 0 命中；旧桌面副本/`consciousness-stray` 清掉；镜像我删掉的 md 不再出现。
10. **`tests/purge-compat.mjs`**：purge 后 relations 无悬挂、mergedFrom 清理、stats 重算、meta.count、audit 有记录、id 单调。
11. **`tests/raw-lock-race.mjs`**：6 进程追加 72 条 + 离线清理不混合；若实现在线 forget 锁，追加者等待/拒绝（不无锁兜底）。
12. **`tests/forget-verify-fail.mjs`**：故意留一份备份命中 → V5 失败、状态 `failed`、不写完成；磁盘/JSON 损坏拒绝并回滚。
13. **真实库只读演练**：`sea-forget --dry-run --sea main --ids 15`（不写）输出与本文数字一致（9 沉底、226 备份、18 decay、6 归档向量、126 refs、5 沉底 refs）；`sea-raw-clean --dry-run --file 2026-12-26.jsonl` 输出 125/104/102 行（按方案）。

建议命名/命令：`npm run test:forget`（1、2、4–8、10–12）、`npm run test:raw-clean`（3、11）、`npm run audit:forget`（真实库只读）。

### 6.3 分阶段落地

| 阶段 | 时间 | 内容 | 验收 |
|---|---|---|---|
| **P0 今天** | 30–60 分钟 | 停写（`cql`/关 DSH）→ 12-26 raw 清（A/B/D）→ 隔离副本 → `verifyRaw` 基线 → 重启观察 | 12-26 行数 125/104/102、L1–104 原样（A）、0 refs 受影响、raw 不再增长、`npm run test:raw` 绿 |
| **P1 1–2 天** | 低风险 | 改文案（不可恢复→真删除/清沉底）；补 delete/purge audit；purge 清 relations/mergedFrom/stats；`nextId`；导出/触屏过滤 dead；文档口径；11-15/16 单独立项（可后） | 回归全绿；UI 不再说假话；真删入口仅 dry-run |
| **P2 3–7 天** | 核心 | `sea-forget` 离线 CLI + 测试 + 备份清洗 + 镜像 VACUUM + 导出重建 + 沙箱演练；先 dry-run 真库，再小对象真删 | 沙箱 V1–V7 全过；真库 dry-run 与实测一致；真库单条演练可恢复/可验收 |
| **P3 1–2 周** | 架构 | crypto-shred（新写入加密、密钥管理、删除=毁钥）；HMAC 审计；宿主层清理清单/文档；压测 226 备份清洗耗时 | 密钥丢失演练/恢复演练；D2 不再逐份洗备份；D3 边界写明 |
| **P4 之后** | 产品 | UI 的 D2 入口（冷却期/二次确认）；保留策略；合规说明；第三方复核/审计 | 用户可自助真删；收据可查；不承诺取证级 |

### 6.4 不做清单

- 不做全局 `(who,text)` 去重；不为了瘦身动 11-07（109 指针、真实重复）。
- 不在本次混修 12-07 的 63 处 fork；不改 `legacyHashed:9` 的旧算法。
- 不给未加密本地库承诺「取证级不可逆」；不把 D2 说成合规销毁。
- 不保留明文撤销快照却宣称已删除；不把正文写进 manifest/账本。
- 不用 `memory_archive` 冒充删除；不在真库做实验；不改训练模型、不发版。
- 不在验收失败时写「已删除」。

---

## 7. 外部参照

| 来源 | 支持什么 | 证据强弱/备注 |
|---|---|---|
| [GDPR Art. 17](https://gdpr-info.eu/art-17-gdpr/) | 删除权「without undue delay」；公开数据需合理步骤通知；法定例外 | 法条原文；法律适用需专业意见 |
| [ICO · Right to erasure](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/individual-rights/right-to-erasure/) | 备份无法立即覆盖时，把数据「beyond use」、不再使用、随既定周期替换 | 直接抓取 403，引文取自搜索摘要与二次转引（Sidley、Bar Council 等）；引用以 ICO 原文为准 |
| [NIST SP 800-88r2](https://tsapps.nist.gov/publication/get_pdf.cfm?pub_id=960712) / [FAQ](https://csrc.nist.gov/files/pubs/sp/800/88/r2/final/docs/sp800-88r2-faq.pdf) | Clear/Purge/Destroy；verification（操作结果）vs validation（残余风险）；文档与证书 | 标准文本；本文件借其「验证/确认/文档」框架 |
| [SQLite VACUUM](https://www.sqlite.org/lang_vacuum.html) / [PRAGMA secure_delete](https://www.sqlite.org/pragma.html#pragma_secure_delete) | 删除内容通常不擦除；VACUUM 清痕；`VACUUM INTO` 可用于重建；`secure_delete=ON`；WAL 需注意 | 官方文档；与实测 `secure_delete=0`、3272 空闲页一致 |
| [Digital Forensic Validation of Sanitized Solid-State Drives](https://rd.springer.com/chapter/10.1007/978-3-032-38815-5_27) | OS 删除后文件可恢复；FTL/磨损均衡/预留块使覆写不可靠；格式化/TRIM 基线仍可恢复 | 2026 实证研究；说明 SSD 上不能承诺取证级 |
| [Crypto-Erasure in Hash-Linked Audit Logs](https://zenodo.org/records/21687733) | 追加型哈希链与删除权天然冲突；按主体密钥外置 + 毁钥；保证受密钥销毁/残留元数据/哈希寿命限制 | 未同行评审 working paper；作为设计参照，不作为合规依据 |
| [SoK: Cryptographic Erasure on Public Ledgers](https://eprint.iacr.org/2026/1109.pdf) | 加密擦除的应用层架构与对手模型 | 预印本/SoK；扩展阅读 |

（外部材料只借原则与验证方法；本文件全部数字为 2026-12-26 对真库的只读实测，不引用外部数字当基线。）

---

## 附录 A：复现测量（只读脚本思路，不改库）

这些是本次采样的核心口径，落地时写进 `bin/sea-forget.mjs --audit`：

1. `data.json`：点数/活/沉/归/边/relations/非空 refs/沉底 refs/最大 id/是否连续；`mergedFrom`/`mergedInto` 引用；`edges` 触沉底数；`stats` 是否自洽。
2. `raw`：按文件行数/字节/who 分布/相邻块数/重复 `(who,text)`/`goal_round` 行；`verifyRaw` 全量；每条 `evidenceRef` → 读 raw 行 → 校验 `who`、`quote` 命中、是否落重复块。
3. `backups`：按文件名分类计数/字节/日期范围；逐份（sample 或全量）查目标标题/正文前 40 字；`data.json` 还原测试。
4. `memory.db`（`node:sqlite` readonly）：`count(*)`、`sum(dead)`、`page_count`、`freelist_count`、`page_size`、`secure_delete`、`auto_vacuum`、`journal_mode`；对文件字节做目标串扫描。
5. `vectors`：`vectors.json` keys 与 live/all id 差集；`idx` 的 id 集合；`vectors.bin` 大小；queue。
6. 导出/桌面/侧车：`consciousness-mirror` 文件数与 `_data.full.json` 是否存在；HTML 内嵌 JSON 是否含 dead/archived；`.dsh` 根目录与 `sessions`/`记忆` 体量；`grep` 目标词命中清单。
7. 今天污染：12-26 按块压缩、按 who 分类、goal_round 计数、真实重复（`@file`）；`verifyRaw` 基线；0 指针/0 新写/auto-extract 记录。

## 附录 B：一页速查

- **沉底** = `dead` 标记（D0）；**归档** = `archived` 标记（D0'）；**清沉底** = 只清 data.json（D1，备份可恢复）；**真删除** = D2 跨 14 层 + 验证 + 审计；**取证级** = D3（全盘加密/介质销毁）。
- **当前最大谎言**：UI「不可恢复」；**当前最大空洞**：备份（8.65 GB，226/226 含沉底）、raw（280 MiB，无生命周期）、HTML（5.48 MB×2，内嵌 dead）、SQLite 空闲页（13.4 MB）、id 复用、无删除审计。
- **今天先做**：停写 → 12-26 raw 清（A/B；0 指针）→ 记账 → 观察；**不要**动 data/backups，**不要**全局去重，**不要**清 11-07。
- **D2 的三条铁律**：删除不生成新备份；备份/导出/HTML 一起清；验收失败不算删。
