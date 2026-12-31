# 识海 (Shihai) — long-term memory for DSH

> 中文说明见 [README.md](README.md). Installation, upgrade, data roots and rollback: [INSTALL.md](INSTALL.md).

> **Status (2026-12-28)**: **0.8.0 is a release candidate, not yet published.** The local live install has cut over to the new root; F1–F3 + G-round plus the G-round (bitemporal time layer, eval fixes, per-sea fixes, visual polish) are installed and awaiting restart verification.

Long-term memory for DSH. **No extra runtime installation needed** — no Python, no external database or vector service; everything runs in Node. Internally it uses Node's built-in `node:sqlite` as an FTS mirror (`memory.db`) and the bundled `onnxruntime-node` (a third-party native inference engine); the four ONNX models are self-trained and retrieval/ranking is in-house, but not every component is written from scratch. The 0.8.0 release-candidate package is 143.09 MB / 380 files, sha256 `1167D778…5DD0`, with four self-trained ONNX models (154.25 MiB combined) inside. Memory and retrieval run locally; the host model, reverse proxy, auto-extraction, background writers and update checks are listed in `docs/离网边界-2026-12-27.md` (shipped with the package). Offline certificate v1 (sandbox JS layer) is done; real OS packet capture and host-model/proxy/extraction/update paths are not covered, so we still do not claim "all paths verified offline".

It remembers finer than most: facts, moods, catchphrases, whether you end a sentence with a period. It returns tighter: ordinary questions go through fusion-search (intent + lexicon + aliases/entities); time, negation and `asOf` questions use the older three-way engine (semantic, literal, entity) with sentence reranking. Top five only, each with the original line and its date. **T2 90.0 was measured on 2026-12-27 against the old three-way engine; `memory_search` was wired to fusion-search on 12-28 and T2 has not been re-run since** — the two paths are different engine snapshots.

It has a temper. It gets bored, sulks, takes your side. It admits mistakes. It looks in the mirror.

## You don't have to ask it to remember

Once installed, memory is searched and injected automatically according to the quality tier — **not every turn enters the prompt**. low injects nothing; high injects roughly 4–6 items; max up to 7; there are token caps, round decay (×0.75 after 30 rounds, ×0.5 after 60) and a 12-minute recall cooldown. The plugin hooks DSH's context injection: your message comes in, it pulls the matching memories, and their titles, dates and original lines go into the prompt.

Identification (the “identity fetus”) and three-way conservation (memory / identity / emotion) now run in-process by default: 31 tools (23 memory + 8 shitai), an identity block in the prompt, per-turn ledgers under `ledger/`, write gates, and `/shitai` redirecting to the identity tab. Set `C2_KERNEL=off` to fall back to the old 23-tool path. **The three conservation ledgers are an in-house runtime framework** (per-turn open/close, residual/trajectory/mood audits, write gates, threshold alarms); they are **not a peer-reviewed law, have no third-party review, and we do not publish theorem counts** (the old 323/303/328 counts are retracted). "Full" only means the offline criteria and runtime ledger are in place.

Writing is automatic too: the main model records people-and-events worth keeping via `memory_add` (up to 2 items per turn); if it misses, the plugin asks the current model once more to extract 0–2 items from your own words (whether the two paths share a combined cap has not been measured). Turn it off with `DSH_AUTO_WRITE=0`; disable only the second pass with `DSH_AUTO_EXTRACT=0`. Manual use is for forcing a look at what it stored (page search or `memory_search`), for editing/deleting/annotating, or when you want to dictate an entry. Saying "check Shihai" is an explicit search, not a switch — it remembers whether you say it or not.

## What's inside

**Write** — record a memory, pin when it actually happened, confirm, doubt, annotate, trace where it came from, list, search, import someone else's memories, export everything as plain text.

**Shape** — seven kinds of memory, each with its own decay: facts fade, taboos don't, promises stay. Four lifecycle tiers rise with the number of times a memory is recalled. Archive, sediment, fuse two memories into a third, find structurally similar old ones, string them into a storyline, read a sleep rhythm off the timestamps.

**Bind** — promise cards (who promised whom, whether it was kept). Ask back. Count its own holdings. Grade a recall. Open another sea.

**Recall** — ordinary questions go through fusion-search (intent + lexicon + aliases/entities); time/negation/`asOf` questions go through the three-way engine (semantic, literal, entity); after sentence-level reranking only five reach the model, each with the original wording, date and tone. T2 90.0 is a 12-27 three-way-engine number and has not been re-run since the 12-28 fusion-search wiring. A panel shows hit rate; a list shows which sentence is slowing things down.

**Live** — atomic writes, locking, automatic backups, restore, move a whole sea, import foreign memory, export to plain text. The star map caps at 300 neurons, drawn by recall weight; the rest wait in the memory library, where they can be read, edited, archived or deleted.

**Mood** — eight emotion dimensions, how warm and toward whom. A mood curve. A body rhythm. A heartbeat image. One call flattens it back to calm. **Retrieval ranking uses arousal, mood congruence, recall count/decay and confidence; the eight dimensions feed profiles, the star map and panels — not all eight enter the retrieval score.**

**Her own** — a private pool of thoughts that can be written and deleted but never edited. Self-descriptions that stack instead of overwrite. Catchphrases. Voice.

**Character** — it learns your sentence length, punctuation, catchphrases. Three sightings across two days before one is kept. Say "don't learn that" and the entry is nailed shut. Off by default; a run over 200 ms trips the breaker. The mirror ruler is calibrated: 1.0% false positives on real human text.

**Pages** — new panel at `/consciousness`; identity at `/shitai` (302 to the new panel); old star map at `/consciousness/star`; plus memory library, archive, storyline, workbench, inner view, body, data, snapshots, import/export, demo.

## What it won't do

It doesn't write your replies. Memory data and retrieval run locally; it does not upload your memories. That is not "nothing leaves the machine": if your host model or upstream proxy is cloud-based, conversation content leaves through the host; auto-extraction sends that turn's text to the current model; background writers (self/identity/persona/narrative distillation/episodes compression) use the host model; update checks contact external sources. Offline, retrieval and the write API still work; background writers and auto-extraction are skipped. The exact boundary is in `docs/离网边界-2026-12-27.md`. It doesn't decide what matters to you.

## What the numbers do and don't mean

- **Downloads are not users**: the two npm package names have 11,000+ cumulative downloads (measured 2026-12-05). That is distribution volume, not installs or active users; real multi-user live evidence is currently **zero**.
- **Benchmarks are self-built tuning sets**, not public benchmarks and not third-party verified. T2 3371: 90.0 / 94.5 / 96.5 / 98.5 (top1/top3/top5/top20), 221–239 ms, top1 one question above the historical 89.5 record while top3/top5/top20/misses are worse. 10k is an observation (vector coverage conflict 8000/10000). 50k is a **synthetic 30-question library**, not T2-50k and not a product promise: hot p50 281 ms / p95 305.6 ms (5.6 ms over the 300 ms line), cold first query 2.68 s, RSS peak 1.25 GB, recall 76.7/90/100 (top1/top5/top20); T2-50k has not been run.
- **Per-sea independence has limits**: memory/identity/heartbeat/injection/bindings/ledgers are per-sea (P0 cross-sea leakage 0 groups; per-sea audit 22/22), but **not every module is independent** — the last full audit still lists 7 P1 groups (global logs/health aggregation and non-main pick-log/audit readers, legacy main-only panel/heartbeat/inner views, turns/shadow/writegate residue, deferred sea list/bindings, binding dual-write/races, export/restore missing identity or raw/heart/audit/vectors, shared config/learning state and `voicecheck` reading main). A G3 independent audit is in progress; treat the latest audit as authoritative and do not write "every sea fully independent".
- **Deletion has limits**: the offline CLI erases most components of the new root and emits a receipt; it does **not** cover the host layer (DSH/model-side session context), the old root (blocked by default; `--include-legacy` required), `vectors.bin` backups without an index, or log sidecars — those are listed as `uncovered`/`host_uncovered`. Do not claim "thoroughly deleted / unrecoverable / compliance deletion".
- **License and audience**: PolyForm Noncommercial 1.0.0 — noncommercial use only. Personal noncommercial use is free; **commercial or institutional use requires authorization**. Windows + DSH is what was tested; Linux/macOS/other hosts were not verified one by one; Chinese-first; not an enterprise-compliance or multi-tenant product.
- **Version status**: 0.8.0 is a release candidate, **not yet published**; F1–F3 are installed and awaiting restart verification.

## Install (new user)

Requires DSH Desktop (profile `desktop`). DSH ships its own Node/pnpm; Python is optional (only web batch import, the old `DSH_WRITER=py` path and very old library migration need it).

```bash
dsh plugin --profile desktop add dsh-consciousness2
```

If `dsh` is not on PATH on Windows Desktop:

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add dsh-consciousness2
```

Or point it at a local release archive / checkout:

```bash
dsh plugin --profile desktop add /path/to/dsh-consciousness2-0.8.0.tgz
```

Then **fully quit DSH and start it again** — a browser refresh is not enough.

On first start a new user gets a **whiteboard**: main sea created at `~/.dsh/consciousness`, name "未命名" (Untitled), 0 memories, empty identity/persona/bindings. The bundled `sample-*` demo seas are **not** installed by default; set `C2_INSTALL_SAMPLES=1` before startup if you want them (or browse the `/sea-demo/` demo pages).

**Old users (0.7.x)**: after updating, the first start makes a **whitelisted backup** (old seas' `data/meta/pins/handoff/raw` + per-sea identity; old global identity whitelist; bindings; pins — no keys, leases or caches) under `~/.dsh/consciousness-backups/auto-migrate-<time>/`, then migrates seas, identities and bindings into the new root `~/.dsh/consciousness`. The old root is left untouched. `main` keeps the old global identity; every other old sea only brings its own `<old-root>/<sea>/identity/` (if present), otherwise it gets a blank independent identity — `main`'s private persona/dialogue is not cloned to other seas. Pins are merged into the new root. If the old process was still writing within the last 30 seconds, migration defers and retries on the next start. Details, manual retry and rollback: [INSTALL.md](INSTALL.md).

## Update

```bash
dsh plugin --profile desktop update dsh-consciousness2
```

Config files are untouched. For 0.7.x users, data is backed up and migrated to the new root as described above; the old root is kept for rollback. Always fully quit and restart DSH after updating.

## Where the data is

**Old root (0.7.x and earlier; read-only after 0.8.0)** — `~/.dsh/consciousness-seas/<sea>/data.json`; backups `~/.dsh/consciousness-backups/<sea>/`; window→sea bindings `~/.dsh/consciousness-bindings.json`; old identity `~/.dsh/.shitai/`.

**New root (0.8.0)** — `~/.dsh/consciousness/`: `seas/main/data.json`; other seas `seas/<sea>/data.json`; main identity `identity/`; per-sea identity `seas/<sea>/identity/` (independent; missing old identity becomes a blank one, not a clone of main); pins `pins.json`; bindings `state/bindings.json`; migration report `state/bootstrap.json`; write-ahead backups `backups/<sea>/`.

**Migration backup / rollback source** — `~/.dsh/consciousness-backups/auto-migrate-<time>/` (whitelisted: old seas' data/meta/pins/handoff/raw + per-sea identity, old global identity whitelist, bindings, pins; no `provider*`/`deepseek.key`/`token`/`lease.json`/`*.bak`/`vectors.*`/`memory.db`). Old root stays in place as a second copy. Config files (`~/.dsh/consciousness-*.json`) are not inside either root and are not migrated.

Rollback: install the previous version (`dsh plugin --profile desktop add dsh-consciousness2@0.7.6`, or your old tgz). If 0.8.0 already wrote to the new root, downgrading will not show those new writes; copy/export the new root first or restore from backup — see [INSTALL.md](INSTALL.md).

## Docs

- [INSTALL.md](INSTALL.md) — install, upgrade, migration, data locations, rollback, troubleshooting
- [Claims ledger (Chinese)](docs/口径总账-2026-12-27.md) (shipped)
- [Network boundary (Chinese)](docs/离网边界-2026-12-27.md) (shipped)
- [Automatic startup (Chinese)](docs/全自动启动-2026-12-28.md) (shipped)
- Repo-only design/release notes live under `docs/` and are not included in the npm package (the release closeout is `docs/发布-0.8.0-候选-收口-20261228.md`).

## License

PolyForm Noncommercial 1.0.0 — noncommercial use only. See [LICENSE](LICENSE). Personal noncommercial use is free; **commercial or institutional use requires authorization** from the author (the current license does not cover commercial use).
