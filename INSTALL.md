# 识海 · 安装、升级与回滚

> 这份给 **DSH 里的 AI 和愿意动手的人**看。每一步都能直接执行；数据在哪、坏了好回哪、老用户怎么升，都写清楚。
> 适用版本：**0.8.0（已发布）**。数据统一在新根 `~/.dsh/consciousness`；旧根 `~/.dsh/consciousness-seas` 只读保留。0.7.x 老用户直接看「升级」。当前包 **537 文件 / 144.3 MB**（解包 212.4 MB；2026-12-31 `npm pack --dry-run` 实测）。
> 许可：**PolyForm Noncommercial 1.0.0（只许非商业）**；个人非商业使用免费；**商业/机构商用需先取得作者授权**。

---

## 这是什么

一个 DSH 插件：给 AI 一个可视化的长期记忆球（识海），能写、能看、能按窗口分开。

- 左侧栏会多一个金圈「识」字；默认入口 `http://127.0.0.1:<端口>/consciousness`（新面板）。
- 旧星图一直保留在 `/consciousness/star`。
- 工具 31 个（DSH 默认全量注册；设 `C2_TOOL_SURFACE=core` 只注册 6 个高频工具：`memory_add` / `memory_search` / `memory_list` / `memory_promise` / `memory_annotate` / `memory_doubt`；其余 25 个高级，`C2_TOOL_SURFACE=full` 全开，MCP/HTTP 始终全量）：23 个 `memory_*`（`memory_add` / `memory_list` / `memory_search` / `memory_trace` / `memory_analogy` / `memory_story` / `memory_sediment` / `memory_rhythm` / `memory_ask` / `memory_archive` / `memory_render` / `memory_date` / `memory_judge` / `memory_promise` / `memory_sea` / `memory_confirm` / `memory_doubt` / `memory_think` / `memory_annotate` / `memory_export` / `memory_import` / `memory_count` / `memory_synthesize`）+ 8 个识胎 `shitai_*`（status/attach/detach/chat/memory/identity_channel/identity_score/memory_decay）。默认 `C2_KERNEL=on`；`C2_KERNEL=off` 时全量回 23 个（默认模型面仍 6）并关身份注入/轮账/三守恒运行态。
- 0.8.0 的存储统一到**新根** `~/.dsh/consciousness`；老用户原来的 `~/.dsh/consciousness-seas` 只读保留，启动时自动备份再迁移。
- 运行时**零外部安装**：不装 Python、不启服务、不装外部数据库或向量库；内部用 Node 内置 `node:sqlite` 做 FTS 镜像（`memory.db`），推理用随包 `onnxruntime-node`（第三方原生推理引擎）；模型自训、检索/排序自研——不是所有组件都自研。

## 依赖

| 依赖 | 必需 | 说明 |
|---|---|---|
| DSH | 是 | 桌面版，profile 为 `desktop`（`~/.dsh/profiles/desktop`）。DSH 0.2.2 ~ 0.3.0 都能装 |
| Node + pnpm | 否 | 不另装；DSH 自带 Node/pnpm。只有手动跑 `scripts/*.mjs` 才用到 |
| Python 3.9+ | 否 | 不装也能写、能搜。只有「网页批量导入」、`DSH_WRITER=py` 旧写入回退、迁移极老的 0.3 库才用；DSH 自带的 Python 会自动找到 |
| 网络 | 装/更时要 | 从 npm 装、更新要能访问 npm。记忆写入/检索默认不联网；**H45 QD opt-in 默认关，开启时需网络（仅题面+别名+子问发 deepseek-flash，不含记忆/卡片；离线证书未覆盖）**；宿主模型、`SHIHAI_UPSTREAM` 反代、自动提取、更新检查的出网边界见 `docs/离网边界-2026-12-27.md` |

**不装 Python 也能用**：写入默认在 Node 里跑；向量模型和推理引擎随包发；只有网页上的「批量导入」明确写“要 Python”，单条写/搜不受影响。

---

## 首装 10 分钟检查单

按顺序做完这 6 步，能少走大半弯路：

1. **先确认 DSH 自己能聊天**（见下一节）；插件不碰模型 key。
2. **装包**：`dsh plugin --profile desktop add dsh-consciousness2`；装完完全退出 DSH 再开。
3. **看面板**：打开 `http://127.0.0.1:<端口>/consciousness`，应进新面板（不是 404）；旧星图在 `/consciousness/star`。
4. **问一件自己的事**：比如「我生过什么病」；有记忆时它会给卡+日期，没记过会直说“没记过”，不该编。
5. **跑体检**：`node scripts/doctor.mjs`（或 `--out 诊断包.json`）；11 项只读；`/consciousness/doctor` 也能在面板侧取报告。
6. **有问题**：带脱敏诊断包去开 Issue（README「反馈」），群里问也行；诊断包已把 HOME 换成 `<HOME>`，不含正文和密钥。

做完这 6 步还卡，再按下面的“安装/升级/回滚”逐段查。

## 先做一件事：确认 DSH 自己能聊天

**这一步不做，会赖到插件头上。** 先开一个新对话说句话；回不了，先修 DSH，别装插件。

### 如果报“没有 API key”

原话大概是 `no API key for provider route "deepseek-official"`、错误码 `MISSING_CREDENTIAL`。

**这不是插件的问题，插件不碰 key。** 按顺序试：

1. **重新登录账号**（退出再扫码）。DSH 会在平台上有一条自己管的 key，登录票一过期就取不到它——重登就能取回来。
2. 还不行，就去 platform.deepseek.com 手动建一条 `sk-`，设成环境变量 `DEEPSEEK_API_KEY` 再启动。
3. 平台打不开、返回 429，是限流，换网络或等十分钟，别反复刷。

**别删平台上那条 `App-managed` 的 key**，那是 DSH 自己在用的。

---

## 新用户：安装

### 1. 装包

优先用 DSH 自带的插件命令（把 profile 写成 `desktop`）：

```powershell
dsh plugin --profile desktop add dsh-consciousness2
```

如果提示「dsh 不是内部或外部命令」，说明 CLI 不在 PATH；桌面版自带的 CLI 在：

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add dsh-consciousness2
```

> 写这份说明时，npm 上最后发布的旧版是 0.7.6；0.8.0 发布后，同一条 `add` 会装到 0.8.0。想确认装到哪版：`npm view dsh-consciousness2 version`。也可以直接钉版本：`... add dsh-consciousness2@0.8.0`。

**离线 / 没有 npm**：0.8.0 只有一个包（代码、页面、示例海、模型、引擎都在里面），把 tgz 发给对方即可：

```powershell
dsh plugin --profile desktop add "C:\你放的位置\dsh-consciousness2-0.8.0.tgz"
```

或者解压后直接 `... add "C:\解压目录\dsh-consciousness2"`。`install.ps1` 是更老的手动安装法（改 profile 的 package.json + 跑 pnpm install），CLI 用不了时再走它。

### 2. 完全退出 DSH 再开

**必须整个退出再开**：不是刷新浏览器、不是关窗口。插件是进程启动时加载的，不重开跑的还是旧代码。托盘/后台进程也要退干净。

### 3. 首次启动：新用户拿到白板

0.8.0 首次启动会自动判断：

- 新根、旧根都没有真数据 → 在新根建**白板** `main`：
  - 名字是中性名「未命名」，不是作者的人格名；
  - 0 条记忆、空人格、空自述、空绑定；
  - 不把任何私人记忆、人格、心跳、旧绑定带进来。
- **示例海不自动装**。随包的 8 个 `sample-*`（`sample-decay` / `sample-cluster` / `sample-search` / `sample-replay` / `sample-dream` / `sample-impulse` / `sample-polarity` / `sample-burial`）只在需要时用：
  - 启动前设环境变量 `C2_INSTALL_SAMPLES=1`，首次启动会复制进新根；
  - 或者旧星图的 `/sea-demo/` 演示页直接看效果，不必往自己的库里塞；
  - 删掉示例后不会再自动装回来。
- 白板建好后，运行时就读新根 `~/.dsh/consciousness`。

> 如果旧根里只有 `sample-*`、没有别的数据，也按新用户白板处理；旧根里的示例不会被当成“老用户数据”搬进新根。

### 4. 验证（至少前四条）

1. 左侧栏出现金圈「识」字，点进去能看到新面板。
2. `http://127.0.0.1:<端口>/consciousness` 返回 200（或 302 到 `/consciousness/home?sea=main`），不是 404。
3. `http://127.0.0.1:<端口>/consciousness/star` 能打开旧星图。
4. 工具 `memory_list` 能跑；`memory_add` 写一条，在页面上能看见那颗新点。
5. 白板确认：`~/.dsh/consciousness/seas/main/data.json` 存在；`~/.dsh/consciousness/identity/identity.json` 里名字是「未命名」；`~/.dsh/consciousness/state/bootstrap.json` 是 `fresh`（或同样意思的迁移记录）。

端口每次重启会变，从 DSH 的窗口地址里抄。

### 不装 DSH 也能接

识海同时开 MCP 和 OpenAI 兼容接口（`http://127.0.0.1:4936/v1`），Claude Desktop、Cursor 或任何支持这两种协议的客户端都能接。走 MCP 时记忆读写仍在本机，但宿主模型/反代是否出网按 `docs/离网边界-2026-12-27.md` 算。

---

## 老用户：升级（0.7.x → 0.8.0）

### 升级前

1. **完全退出 DSH**（旧进程还在写的话，迁移会 defer，见下）。
2. 建议手动留一份底：
   ```powershell
   $dsh = "$env:USERPROFILE\.dsh"
   Copy-Item "$dsh\consciousness-seas" "$dsh\consciousness-seas.pre-0.8.0" -Recurse
   Copy-Item "$dsh\.shitai" "$dsh\.shitai.pre-0.8.0" -Recurse -ErrorAction SilentlyContinue
   Copy-Item "$dsh\consciousness-bindings.json" "$dsh\consciousness-bindings.pre-0.8.0.json" -ErrorAction SilentlyContinue
   ```
   旧根在迁移时本来也不会被改；这一步是为了回滚时不挑时间。
3. 确认当前版本/包：`npm view dsh-consciousness2 version`；离线包就记好旧 tgz 的位置。

### 升级

```powershell
dsh plugin --profile desktop update dsh-consciousness2
# 或钉死版本 / 装离线包：
dsh plugin --profile desktop add dsh-consciousness2@0.8.0
dsh plugin --profile desktop add "C:\你放的位置\dsh-consciousness2-0.8.0.tgz"
```

装完**完全退出 DSH 再开**。

> `dsh plugin` 转发给 pnpm：`add` / `update` / `remove` 都行；不要手改 profile 的 `package.json`，除非你在走 `install.ps1` 那条老路。

### 首次启动：自动备份 + 迁移

启动最前面（在加载面板之前）会跑一次自动判断，结果写在新根 `state/bootstrap.json`，也会进 DSH 日志：

| 情况 | 行为 |
|---|---|
| 新根已有真数据 | `already`：什么都不改，直接开 |
| 两边都空（或旧根只有 sample-*） | `fresh`：在新根建白板 main |
| 旧根有真数据、新根空 | `migrated` / `partial`：先按白名单备份，再迁 |
| 旧根最近 30 秒还在被写 | `deferred`：不迁，下次启动再试 |

迁移步骤：

1. **先按白名单备份**到 `~/.dsh/consciousness-backups/auto-migrate-<时间戳>/`（旧根/旧胎只读，只写备份）：
   - 每个旧海 `consciousness-seas/<海>/`：`data.json`、`meta.json`、`pins.json`、`handoff.json`、`raw/*.jsonl`；有本海胎的再备 `identity/` 白名单
   - 旧全局胎 `shitai/`：`identity.json`、`identity.jsonl`、`persona.json`、`self.jsonl`、`narrative.jsonl`、`episodes.jsonl`、`audit.jsonl`、`proposals.jsonl`
   - 旧绑定 `consciousness-bindings.json`、旧置顶 `consciousness-pins.json`（有就备份）
   - **不备份** `provider*.json`、`deepseek.key`、`token`、`lease.json`、`private-seed*`、`*.bak`、`*.pid`、`vectors.*`、`memory.db` 等密钥/缓存/中间产物
   - 备份文件数见命令行 `scripts/auto-bootstrap.mjs` 输出里的 `report.backupFiles`；备份布局：`consciousness-seas/<海>/...`、`shitai/...`、`consciousness-bindings.json`、`consciousness-pins.json`
2. **逐海迁移**到新根：
   - 海：`data.json`、`meta.json`、`pins.json`、`raw/*.jsonl`（非 `.jsonl` 的 raw 不迁，列在报告之外）
   - **主海 `main` 的胎**：从旧全局胎 `~/.dsh/.shitai/` 复制白名单 `identity.json / identity.jsonl / persona.json / self.jsonl / narrative.jsonl / episodes.jsonl`；**不带** key、lease、provider
   - **其它旧海**：只迁它自己的 `<旧根>/<海>/identity/`（有才迁）；没有本海胎就生成一份**空白独立胎**（名字用旧海 `meta.name` 或海名）——**不把 main 的私密自述/对话/episodes 克隆给别的海**。旧根里的 `sample-*` 也按这条处理（有本海胎就迁，没有就空白）
   - **置顶 pins**：旧全局 `~/.dsh/consciousness-pins.json` 与旧 `main/pins.json` 合并进新根 `pins.json`（main 读它）；非 main 的 pins 按海复制；旧文件都留着
3. **绑定表**：`~/.dsh/consciousness-bindings.json` → 新根 `state/bindings.json`；旧 `bindings.json` 也认
4. **写迁移报告**：新根 `state/bootstrap.json`
5. **旧根一条不删、不改**。迁完仍留在原处，用来回滚/对账。

迁移完成后，运行时的注入/写入/旧星图/检索都读新根 `~/.dsh/consciousness`。

### deferred / partial / 手工重试

- **deferred**：旧根最近 30 秒内还在被写（旧进程没退干净、备份脚本刚碰过）。先完全退出 DSH，再开一次；下次启动会重试。
- 想手动跑一次/看报告：
  ```powershell
  # 有 Node 时（没装 Node 就换成 DSH 自带的 node.exe，见下）
  node "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-consciousness2\scripts\auto-bootstrap.mjs" --help
  node "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-consciousness2\scripts\auto-bootstrap.mjs"
  ```
  DSH 自带 Node 通常是 `~\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`。
  `--force` 会忽略“旧根刚被写”的 30 秒静默期；**只在旧进程已经彻底退出时用**，别边写边搬。
- **partial**（某片海或某个文件没迁成功）：新根 `state/bootstrap.json` 和 `notes` 里会写；旧根仍完整保留，先查原因，别急着删旧根。新根已有数据后再次启动不会重迁，需要人工处理或从备份恢复。
- 迁移失败/中断不会动旧根；最坏情况是新根没建成，老引擎仍回退读旧根（见「数据在哪」）。

### 升级后验证

1. 新根里能看到老海：`~/.dsh/consciousness/seas/<海>/data.json`，条数与原旧根对得上。
2. 旧星图 `/consciousness/star` 能看到旧记忆；新面板 `/consciousness` 能看到同一批海。
3. 新根 `state/bootstrap.json`：`mode` 是 `migrated` 或 `already`，`backup` 指向 `auto-migrate-*`。
4. 旧根还在原处：`~/.dsh/consciousness-seas/main/data.json` 没被改。
5. 绑定：原来哪个窗口绑哪片海，升级后仍对得上（`state/bindings.json`）。
6. 跑一次 `memory_search` 或 `memory_list`，再写一条新记忆，确认写的是新根。

---

## 数据在哪（老根 → 新根）

**老根（≤0.7.x；0.8.0 只读保留，不删不改）**

- 每个海一个目录：`~/.dsh/consciousness-seas/<海>/data.json`（同目录还有 `meta.json`、`pins.json`、`raw/`）
- 写前备份：`~/.dsh/consciousness-backups/<海>/`
- 窗口→海绑定：`~/.dsh/consciousness-bindings.json`
- 旧识胎/人格：`~/.dsh/.shitai/`（`identity.json`、`persona.json`、`identity.jsonl`、`self.jsonl`、`narrative.jsonl`、`episodes.jsonl`）
- 文本镜像（`memory_export`）：`~/.dsh/consciousness-mirror/<识海名>/`

**新根（0.8.0）**

- 根：`~/.dsh/consciousness/`
- 每个海：`seas/main/data.json`（主海）；其它海 `seas/<海>/data.json`（各自还有 `meta.json`、`pins.json`、`raw/`）
- 主海身份：`identity/`；其它海身份：`seas/<海>/identity/`（每海独立，生成时默认不从 main 抄人格）
- 窗口→海绑定：`state/bindings.json`
- 启动/迁移报告：`state/bootstrap.json`
- 写前备份：`backups/<海>/`
- 账本/轮次等运行态：`ledger/`、`ops/`

**迁移备份（白名单；回滚用）**

`~/.dsh/consciousness-backups/auto-migrate-<时间戳>/`，里面是迁移那一刻按白名单备的 `consciousness-seas/`（data/meta/pins/handoff/raw + 本海胎）、`shitai/`（旧胎白名单）、`consciousness-bindings.json`、`consciousness-pins.json`；不含 key/租约/缓存（`provider*`、`deepseek.key`、`token`、`lease.json`、`*.bak`、`vectors.*`、`memory.db` 等）。旧根本身也还在原处，两份互为保险。

**配置不在海里**

`~/.dsh/consciousness-quality.json`（low/high/max）、`consciousness-tuning.json`（`voiceOn` 等）、`consciousness-user.json`、`consciousness-voice.json`、`consciousness-extend.json` 等仍在 `~/.dsh/` 根目录，不随海迁移；升级不动它们。非 main 海的覆盖写 `seas/<海>/state/<name>.json`（quality/tuning/temperament/roles/selfmode/voicecheck 等），无覆盖回全局。quality 走面板/接口立即生效，手改文件要重开 DSH。`C2_BACKUP_KEEP_DAYS` 默认 30 天、`C2_BACKUP_KEEP_RECENT` 默认 200 份，可用环境变量改。

**运行时读哪个根**

- 显式设 `CONSCIOUSNESS_HOME=<目录>`：只读/写这个目录（预览、沙箱、测试用；不碰默认新根，也不回退旧根）。
- 否则：新根 `~/.dsh/consciousness` 有真数据（`seas/main/data.json`、`identity/identity.json` 或某个非 `sample-*` 海的 `data.json`）→ 读新根。
- 新根没有、旧根有真数据（还没迁、迁移 deferred/partial）→ 回退读旧根；某片海在当前根找不到时，也会回退另一个根去读（显式 `CONSCIOUSNESS_HOME` 的沙箱不回退）。
- 两边都空 → 启动早期按旧根，白板建好后切新根。
- 迁移完成后**写**只写新根；旧根保持只读。

**示例海**

随包 `assets/samples/sample-*` 共 8 片；新用户默认不装，`C2_INSTALL_SAMPLES=1` 才装。删了不再生成；需要时可在面板里另建海。`/consciousness` 是默认新面板，`/consciousness/star` 是旧星图；旧 `/consciousness?id=<海>`、`/consciousness?inner=1` 仍能走。

---

## 回滚

> 回滚前先**完全退出 DSH**。新旧两版不要同时写同一个根。

### A. 刚升级、还没在新根写新东西（最省事）

旧根一直没动，装回旧版即可：

```powershell
dsh plugin --profile desktop add dsh-consciousness2@0.7.6
```

（`0.7.6` 是发布前 npm 上最后一版；你原来装的是 0.7.7 的 tgz 就装回那个 tgz，或直接 `... add "C:\旧包.tgz"`。）
装完完全退出重启。旧版读旧根 `~/.dsh/consciousness-seas`，数据就是升级前那份。

### B. 已经在 0.8.0 新根里写过新记忆

**只降版本不够**：0.7.6 只认旧根，新根里的新写入不会自动回去。按需要选一条：

1. **先保新根**：`Copy-Item "$env:USERPROFILE\.dsh\consciousness" "$env:USERPROFILE\.dsh\consciousness.pre-rollback" -Recurse`，再导出文本/HTML（`memory_export` 或页面导出）；然后降级。新根副本留给以后恢复或人工迁回。
2. **以迁移时刻为准**：用 `auto-migrate-*` 备份把旧根恢复成迁移那一刻（会丢掉升级后写入，谨慎）。Dsh 退出后：
   ```powershell
   $bk = Get-ChildItem "$env:USERPROFILE\.dsh\consciousness-backups" -Directory -Filter 'auto-migrate-*' |
         Sort-Object Name -Descending | Select-Object -First 1
   # 先确认 $bk 指向你要回的那次；把旧根改名留底，再拷回
   Rename-Item "$env:USERPROFILE\.dsh\consciousness-seas" "consciousness-seas.before-restore"
   Copy-Item "$($bk.FullName)\consciousness-seas" "$env:USERPROFILE\.dsh\consciousness-seas" -Recurse
   ```
   旧识胎/绑定同理（备份里有 `shitai/`、`consciousness-bindings.json`）。这一步**不要**直接覆盖唯一一份数据。
3. 如果你有升级前手动备份，直接用那份更稳。

**不要做**：把新根 `data.json` 直接盖到旧根就当回滚——两个根的目录布局、绑定表、身份档位置不同；`seas/main` 与 `consciousness-seas/main` 表面像，内部字段/版本并不保证旧版能读。要迁回就按上面备份/导出走。

### C. 插件本身坏了（白屏/加载失败）

先把插件摘掉，数据不会丢：

```powershell
dsh plugin --profile desktop remove dsh-consciousness2
```

再完全退出重启；DSH 恢复成没装识海的状态。之后可以重装旧版或修好再装。手工装（`install.ps1`）的，把 profile `package.json` 里 `dependencies` 的 `dsh-consciousness2` 和 `dsh.profile.bundles` 里的同名项去掉，跑一次 pnpm install，重启。

### D. 单海/单条恢复

- 每次写入前会留一份：旧根在 `~/.dsh/consciousness-backups/<海>/`；新根在 `~/.dsh/consciousness/backups/<海>/`（保留最近 30 天，至少留最新，最多 200 份；环境变量可改）。
- 旧星图的「历史版本/恢复」（`/consciousness/backups`、`/consciousness/restore`）走同一批备份；新面板动作默认开（确认/存疑/批注/归档/删/身份保存/写自述/导入导出/离线体检）；`C2_PANEL_ACTIONS=0` 关回只读。要手工恢复就退出 DSH 后把对应备份拷回 `data.json`（先挪走当前文件留底）。
- 迁移备份 `auto-migrate-*` 是白名单备份（不含 key/租约/缓存），不走这里的日常备份轮转。

---

## 出问题先看这里

- **装上了、界面正常，但 AI 好像不知道有记忆**：看 `~/.dsh/consciousness-audit.log`（每几秒一行）。一直刷 `inject-tick-err` 是注入没挂上；`inject-no-systemPrompt` 是宿主没这个服务，插件在安静降级。
- **改了配置没反应**：没重开 DSH。
- **换说法就翻不出来**：看 `http://127.0.0.1:<端口>/consciousness/vector`；`missing` 不是 0 就是向量层有问题，检索会明说“语义层没连上，只按字面找”。
- **记忆没写进去**：看 `backups/` 有没有今天的备份；有备份说明写入通路是活的，只是那条没被判定成「该记的」。
- **老用户升级后看到空库**：先看 `~/.dsh/consciousness/state/bootstrap.json` 的 `mode`。`deferred` = 旧进程还在写；完全退出重开，或按上面手动跑 `auto-bootstrap.mjs`。`migrated` 还看不到就核对 `seas/<海>/data.json` 是否在、`/consciousness/star?id=<海>` 是否能看到。
- **首装体检（先跑这个）**：`node scripts/doctor.mjs`（11 项：Node/插件安装/热配置/数据根/备份/原话/自动写/向量/日志明文/磁盘；✓/!/✗ 带下一步；`--json`、`--out 诊断包.json`；只读、不吐正文与用户名）。
- **脱敏诊断包**：`node scripts/diagnose.mjs`（只读：版本/平台/海数量/点数/规则/承诺/证据/审计计数/自动写心跳；不输出原话和用户名路径）。`node scripts/count.mjs --json` 数工具/路由/海/点。都随包。
- **自检脚本边界**：npm 包带 `scripts/doctor.mjs`、`scripts/count.mjs`、`scripts/diagnose.mjs`、`scripts/auto-bootstrap.mjs`、`scripts/identity-life.mjs`（心跳/待办/wants runner；wants 也可在面板识胎页「想要 / 未兑现」看/加/关，走 `GET/POST /consciousness/home/api/wants`）、`scripts/forget-audit.mjs`（只读盘点）、`scripts/forget-execute.mjs`（真删除 D2 执行器）、`scripts/migrate-temporal.mjs`（旧卡双时态回填，默认 dry-run，非上线前置）、`scripts/consolidate.mjs`（休眠巩固：近重复合并/待复核提案；默认 dry-run；自动 tick 只出提案；`--list/--pending/--reject/--rollback`）、`scripts/sync-episodes.mjs`（raw→episodes 回填，默认 dry-run；默认跳过 sample-*）、`lib/evidence-chain.js`+`lib/query-router.js`（E3，默认 shadow；`C2_CHAIN=0` 回退）、`lib/write-ops.js`（E4 写时操作账；H21 起以 shadow 接 `autoextract`，默认开、`C2_WRITE_OPS=0` 关；只写 `state/write-ops/<海>.jsonl` + 审计；`C2_WRITE_OPS=1/enforce` 不执行严闸）；`lib/hottext.js`/`lib/inject.js` 的规矩栏过滤 `supersededBy`/`mergedInto` 的旧 taboo/rule（旧 #1069 不再注入，现行 #1089/#1106：圆桌由大肥鱼自己判断开）；**不带** `tests/`、`experiments/` 和发版用的 `scripts/privacy-audit.mjs`。要跑测试或发版审计，用仓库/源码包。

---

## 已知限制

- 手机连不进来：DSH 默认只监听 `127.0.0.1`；除非改启动参数或做端口转发。
- 记忆超过几万条的性能没有正式基线：T2 10k 只是**观测**（84.5/92.5/93.5/96.5，向量覆盖 8000/10000 两口径冲突，见 `docs/口径总账-2026-12-27.md`）；2026-12-29 沙箱实测（H25；**合成库 30 题，非 T2-50k、非产品承诺**）：10k 热 p50 62ms/p95 74ms；25k 热 p50 136ms/p95 166ms；50k 热 **p50 68.1ms / p95 75.5ms**、冷首问 2.59s、RSS 峰 1.14GB、召回 top1/top5/top20 = 76.7/90/100；磁盘 371MiB、建向量 28s、无向量时回退全库仍是成本；**T2-50k（200 题）已跑（H25 产品链）**：lex **60.5/86.5/92.5**、vec 词袋 **63.0/84.0/92.0**（组件 60.5/86.5/91.5；H22 旧 56.0/74.0/84.0、56.0/74.5/85.0）；冷 22–33s、RSS 2.6–3.0GB；**不写 T2 达标**；T2-10k/双塔/PerLTQA 未测。别把 10k/50k 数字当承诺，详见 `docs/50k-链路-20261228.md`、`docs/T2-50k-产品层-H25-20261229.md`。
- 写入默认是 Node；要退回旧 Python 写入路径：设 `DSH_WRITER=py`（需要 Python；批量导入也走 Python）。没有 Python 时单条写/搜不受影响。
- 真删除：面板「删」仍是沉底/归档 + 清 `data.json` 里那条；**真删除走离线 CLI**：`node scripts/forget-execute.mjs --id <n>`（v1.1：默认 dry-run；apply 需 `--apply --confirm "FORGET <manifestId>"`；新根全层清洗；旧根命中默认阻断，`--include-legacy` 才清；V2 语义/V7 恢复探针已做；收据只 id/计数/哈希/HMAC/文件/未覆盖；宿主层/`host_uncovered`、无 idx 的 `vectors.bin` 备份、旧根 V2、V5/V6 等如实列 uncovered；见 `docs/真删除.md`）。不把 D2 说成 D3。
- 全修后默认：全量 31 工具、DSH 默认全量（`C2_TOOL_SURFACE=core` 收窄到 6 个高频）、身份块注入、每轮账/三守恒、自动写者/治理巡检、事件索引（`C2_EVENT_INDEX` 默认 on）、关系链栏（`C2_CHAIN_MODE` 默认 safe，`C2_CHAIN=0` 全关；显示护栏 `C2_CHAIN_GUARD=0` 可关）、主动提及值不值得闸（`C2_MENTION_WORTH=0` 回退）都开；BM25 默认 off、卡数门 2000（`C2_BM25_HYBRID=on` 才开）；要回退旧行为设 `C2_KERNEL=off`；要关自动写者设 `C2_WRITERS=0`；要关治理巡检设 `C2_NO_GOVERNANCE=1`；写闸只看不拦设 `CONSERVATION_MODE=shadow`；关面板动作设 `C2_PANEL_ACTIONS=0`。
- 仍未做/有限：真删除执行器 v1 只覆盖离线+停写根的新根数据/raw/vectors/SQLite/backups/mirror/导出/侧车全层清洗（旧根命中默认阻断、`--include-legacy` 才清；**宿主层、无 idx 的 `vectors.bin` 备份、日志侧车**等未覆盖，收据 `uncovered`/`host_uncovered` 明列）；断网证书 v1 不含真实 OS 抓包、宿主模型与 H45 QD opt-in（开启时仅题面+别名+子问发 deepseek-flash，不含记忆/卡片；默认关）/反代/自动提取/更新检查；50k 合成库 30 题热 p50 68.1ms/p95 75.5ms；T2-50k 产品链已跑（lex 60.5/86.5/92.5，不写达标）；DSH 无 hidden 字段：默认只注册 6 个高频工具，4 个 compat 壳属高级、`C2_TOOL_SURFACE=full` 时可见；wants 有面板/API + 库 + CLI（无 DSH 工具、不自动写/关）；独立 runner 不调模型；**每海独立仍有 P1 7 组未清（见 `docs/全自动启动-2026-12-28.md`；G3 审计在跑）**；不写「真删除已完成」「彻底删除」「全链路零出网已验证」「50k 可用」「每海全独立」。
- 许可与适用：PolyForm Noncommercial 1.0.0，**只许非商业**；个人非商业免费，**商业/机构商用需授权**；Windows + DSH 实测，Linux/macOS/其它宿主未逐一验；中文优先；不是企业合规/多租户产品；真实多用户 live 证据为 0（npm 11,000+ 是截至 12-05 的下载量，不是用户数）。
- 宿主模型/反代/自动提取/更新检查的出网边界另算；断网证书 v1 只证明临时沙箱默认本地链路/旧星图只读服务的 JS 层无回环外尝试，真实 OS 抓包未做（非管理员）；**H45 QD opt-in 默认关、未覆盖；开启时会出网，只发题面+别名+子问（不含记忆/卡片）**；不写“全链路零出网已验证/所有记忆路径 0 外部 API”。

---

## 装完之后有什么

侧边栏一个金圈「识」字，点进去是一整个星网状的东西。主要几样：

- **球**：一条记忆一个神经元；星图封顶 300 条，按被想起的权重挑着画，其余在「记忆库」里。
- **极性**：内核按分类上色（事实青／情绪蓝／禁区红），外面光晕是情绪（暖金正向／冷紫负向）。
- **会淡忘**：久没碰的按曲线沉底，搜到就亮回来，自动衰减不删；规矩/禁区/承诺/画像不淡。显式归档/面板删/真删除会删（见 `docs/真删除.md`）。
- **自己会动**：光扫过、按时间重放、梦线、心跳图。
- **导入／导出／快照**：旧对话批量粘进来（要 Python）；整海导成文本；存成网页；最近备份能恢复。
- **改／删／批注／钉时间**：正文不覆盖；面板「删」是沉底 + 清 data 里那条；真删除走离线 CLI，覆盖边界见 `docs/真删除.md`。

「性格」默认关；想开在 `~/.dsh/consciousness-tuning.json` 写 `{"voiceOn":1}`。

## 它怎么记住东西

默认每轮按质量档自动检索/注入（**low 不注入**，high 约 4–6 条，max 最多 7 条；不是每轮必进上下文）；写默认自动（主模型每轮最多 2 条，漏了独立补抽 0–2 条，两路合计封顶未实测），不用你喊「查一下识海」。要关自动写设 `DSH_AUTO_WRITE=0`；只关独立补写设 `DSH_AUTO_EXTRACT=0`。想强制看一条旧账，用页面搜索或 `memory_search`。

装了之后可以在自己的 `AGENTS.md` 里写一条硬规矩：每次开窗口第一件事查一次识海（`memory_list`）——比每次手动说管用。

---

## 导入不等于设定

**导入进来的东西，默认不是永远不淡的。** 只有规矩、禁区、承诺、画像，或显式标成里程碑的，才永不淡。

导入旧聊天时，一条会不会永远留在注入里，看它自己的文字：有“那天/第一次/上个月”这种时间锚的，算经历，按幂律淡；有“永远/以后/别再/不许”的，算规矩，留着。

**想强制留一条**：标成里程碑（gold），或类型选禁区/规矩。想看某条为什么落在那层：字段里有「理由」，写的是命中了哪条判据。

---

## 语音（可选，默认不暴露）

插件**自己不发声**。只留接口 `/consciousness/speak`，把字交给你自己的 TTS：

- 配置写 `~/.dsh/consciousness-voice.json`（格式见 `lib/voice.js` 顶部）
- 没配就回“没配声音引擎”，不假装能响
- 页面上没有按钮——它慢：一句话 2~30 秒，等生成完人早聊到下一句了

**别把它当对话用**，当“点一下听一句”可以。

---

## 向量层：全在包里

模型（量化版 20.5 MB 词袋）和推理引擎都在安装包里；0.8.0 还带双塔/核心/交叉三个模型，**装完就有向量，不用装 Python、不用装 torch、不用联网下模型**。

- 首次检索多约 0.24 秒（加载模型），之后每次约 4 毫秒；常规检索平均 73.5–76.1ms（含句重排）
- 想更准可以自己换 fp32 模型（多 90 MB，实测头名只差两句，不划算，默认不给）
- 删掉 `assets/embed` 也不影响记忆：只是检索少“换个说法也能翻到”这一层
- 包内 4 个自研 ONNX 合计 154.25 MiB（`model_dual` 98.9 MB、`model_shihai` 20.5 MB、`shihai_core` 17.4 MB、`xiaohai_cross` 17.5 MB）；不是 bge/OpenAI embeddings

---

## 发版

发版步骤、包内容、隐私审计、未完成项和 go/no-go 结论，看仓库 `docs/发布-0.8.0-候选-收口-20261228.md`（不随包；历史 H5/H7.x 状态以该文档为准）。**0.8.0 已发布。** 旧的 `docs/发布-0.8.0候选.md` 与 `docs/发版清单.md` 只作历史记录。

## 文档

- `README.md` / `README.en.md`：完整说明
- `docs/口径总账-2026-12-27.md`：所有对外数字/允许与禁止的说法（先看这个）
- `docs/离网边界-2026-12-27.md`：哪些本地、哪些可能出网、哪些话不能说
- `docs/工具面-收窄-T-P2-12-20261231.md`、`docs/工具面-隐藏能力-20261228.md`：工具面/可见性口径（默认 6 个高频、`C2_TOOL_SURFACE=full` 全开）
- `docs/全自动启动-2026-12-28.md`：白板/备份/迁移的启动判断
- `docs/答案级评测-LLM-reader-20261229.md`：H24 答案级 LLM reader/judge pilot-40（n=40 不显著；H26 不在本包）
- `docs/T2-50k-产品层-H25-20261229.md`：H25 T2-50k 产品层修复（`C2_FOREIGN_DOC=0` 回退）
- `docs/多跳与开放域-H27-20261229.md`：H27 英文重排（`C2_EN_RERANK` 默认 0；flag on LoCoMo 77.6、LME −0.20pp）
- `docs/回轮残差P0误报-H28-20261229.md`：H28 回轮审计 P0 误报（残差 loss-only + 熔断清理/观察）
- `docs/商用化缺口-多租户权限合规-20261229.md`：H37 商用缺口/B1–B3（B1 许可待拍板；LICENSE 未改）
- `docs/H5验收与故障演练-H38-20261229.md`：H38 H5 重启后验收 / H21 / H28 / 回滚 / 备份演练
- `docs/安全应答包-20261229.md`：H39 安全应答（非认证；不封 SOC2/HIPAA/SLA）
- `docs/商用许可-选项-20261229.md`：H39 许可选项（只推荐，不代拍板）
- `docs/销售路演-10问10答-20261229.md`：H39 销售 10 问 10 答
- `docs/备份恢复-加密-20261229.md`：H40 整根加密备份/恢复（口令只走 env；非容灾/非一致快照）
- `CHANGELOG.md`：每版改了什么
