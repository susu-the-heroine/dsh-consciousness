# Shihai (识海) — local long-term memory for DeepSeek Harness

[![version](https://img.shields.io/badge/version-0.8.0-blue)](https://www.npmjs.com/package/dsh-consciousness2)
[![dsh](https://img.shields.io/badge/DSH-0.2.2%20~%200.3.0-blue)](https://github.com/deepseek-ai/deepseek-harness)
[![tools](https://img.shields.io/badge/tools-6%20default%20%C2%B7%2031%20total-8A2BE2)](#all-31-tools)
[![models](https://img.shields.io/badge/ONNX-4%20self--trained-orange)](#ten-hard-facts)
[![local-first](https://img.shields.io/badge/memory%20%26%20retrieval-local--first-9cf)](#scope-and-boundaries)
[![mcp](https://img.shields.io/badge/MCP%20%2B%20OpenAI--compatible-8A2BE2)](#interfaces-and-cli)
[![license](https://img.shields.io/badge/license-PolyForm%20Noncommercial-lightgrey)](./LICENSE)

**Close the window and the AI forgets you. Shihai makes it remember the person, not the rows.** Dates, quotes, evidence, promises, corrections, boundaries — and who they are: what should stick sticks, what should fade sinks, and what should be truly deleted comes with a receipt; self-trained models, self-run retrieval, self-conserved identity, all on your machine.

**They are always themselves.** Across base models, windows and time, Shitai and the three conservations guard exactly that.

Shihai is not a chat log dropped into a vector store. It turns the whole path from "write a memory" to "use that memory in an answer" into a product: **dated cards with original quotes, evidence, relations, old values and promises; four self-trained local models; fusion search + a bitemporal layer + graph/multi-hop; five-state answer policy; the Shitai identity layer; runtime identity/memory/emotion conservation ledgers; mute/no-record/true-delete/audit; a five-page panel; 31 tools (6 high-frequency visible by default, the rest advanced); MCP + OpenAI-compatible API.** Install it into DSH and it works through the injection hook automatically; without DSH it still serves other clients.

Chinese README (fuller): [README.md](README.md).

![Shihai · overview](docs/readme-overview.jpg)

| Memory | Identity |
|---|---|
| ![Memory](docs/readme-memory.png) | ![Identity](docs/readme-identity.png) |
| **Three conservations** | **This turn** |
| ![Conservations](docs/readme-conservation.png) | ![This turn](docs/readme-turn.png) |

## Hard numbers

- **31 tools (all visible in DSH by default; set `C2_TOOL_SURFACE=core` to narrow to 6)**: 23 `memory_*` + 8 `shitai_*`, all local; DSH registers all 31 by default; `C2_TOOL_SURFACE=core` narrows to the 6 high-frequency tools (`memory_add` / `memory_search` / `memory_list` / `memory_promise` / `memory_annotate` / `memory_doubt`) for the model by default; the other 25 are advanced (`C2_TOOL_SURFACE=full` opens all 31; MCP/HTTP always expose all 31).
- **4 bundled self-trained ONNX models**: dual-tower 102.8M params / 512-d / 98.9MB; bag-of-words 20.5MB; core 17.4MB; cross 17.5MB. No bge, no OpenAI embeddings.
- **One package: 144.3MB / 537 files** (212.4MB unpacked; measured 2026-12-31 with `npm pack --dry-run`) — no Python, no external service, no vector DB; memory/retrieval stay local by default.
- **Repository**: 292 `lib` modules, 86 ops/audit scripts, 384 test files, 750 guard tests.
- **Live library (author machine, 2026-12-31, changes with use)**: 4 seas, 1,229 points (1,199 active / 21 sunk), 5,008 edges; auto-write enabled.
- **Community**: a **300+ person** test group (QQ 1134693158); first beta testers, installs and bug reports came from there.
- **Star map**: one memory = one neuron; 300 neurons on stage + a 45-second rotation across the full library; neurons brighten, dim and sink; sunk/deleted cards stay as dark dots; click one to jump back to that day.
- **Retrieval**: hard32 hit@10 **28/28**, hit@1 **22/28**; LoCoMo-200 evidence recall@5 **76.1%**; LME-S-100 plain **99/99**; 50k synthetic hot search p95 **75.5ms**.
- **End-to-end**: internal 118-task eval **118/118**; top1 62/72 (86.1%); top5 72/72 (100%).
- **Gates**: `preflight` 42/42, `QA` 10/10, `inject-smoke` 15/15; L1 guard covers hard32/real100/injection/answer/evidence/correction/deletion/backup.
- **Runtime validation**: dsh.so L5 runtime verified, low risk; `/consciousness` returned 200 on DSH 0.3.0-rc.1 (earlier validation); the 6-default / 31-total tool-surface narrowing is unit/sandbox tested only — not verified in a restarted live DSH.

## Ten hard facts

No adjectives; every line has something to check.

1. **The models are ours.** Four bundled ONNX models: dual-tower 102.8M params / 512-d / int8 98.9MB, plus bag-of-words, core and cross; not bge, not OpenAI embeddings, no cloud embedding calls. Package 144.3MB; a single bge model is ~2.3GB.
2. **Retrieval is not one path.** fusion-search (intent/lexicon/aliases/entities/topics/time/negation/old values) + bitemporal layer + semantic/literal/entity paths + graph/multi-hop + candidate narrowing + rare-word anchors + must-word gate + rerank + English BM25; hard32 hit@10 28/28, LoCoMo-200 evidence recall@5 76.1%, LME-S-100 plain 99/99, 50k synthetic hot search p95 75.5ms.
3. **A memory is a card with evidence.** 10 kinds; dates, quotes, sources, evidence pointers, assertions, old values, correction chains, repair ledger, promises, wants, relations, insights, story; live library 2026-12-31 measured: 1,199 active / 21 sunk / 5,008 edges (changes with use).
4. **Answers follow rules.** Five states (direct/hedge/two/ask/hold), pair lock, no-quote hedging, two-sided answers, gap ask, date ledger, promise reminders, old/new versions, "we" evidence gate, counterfactual hold, compositional executor — similarity is never treated as fact.
5. **Shitai is not a persona prompt.** 8 `shitai_*` tools; identity file/self/narrative/persona/episodes/wants/proposals/lifecycle; only the human edits identity, the model only proposes; lock/lease/drift; identity block every turn; per-sea identity; proposals do not land before approval.
6. **Three conservations are runtime ledgers.** `Φ_id` trajectory equivalence, `Φ_mem` weighted detection purity, `Φ_emo` observable rank; per-turn open/close, post-turn audit, write gates, threshold alarms, offline checks, regressions; high arousal 22.5/28.5/36.5 days; one-year retention 47%/52%/56%.
7. **It can forget, mute, delete and recover.** Power-law sinking, archive marks without deleting, archive echo, unarchive loss 0; mute / window no-record / sea pause / offline true-delete receipts; mute ≠ delete, archive ≠ delete, sink ≠ delete; mute sandbox 20 rounds: 0 injected / 0 retrieved / 0 fallback.
8. **The front end is a tool too.** Star map: 300 on stage + 45s rotation, one memory one neuron, 24-cell heartbeat, flowing synapses, nerve impulses, past-event replay; five WebGL/OffscreenCanvas-worker pages; 61 FPS over 30 switches; star map single file 1.26MB.
9. **It is not only a DSH plugin.** 31 tools (all visible by default; `core` narrows to 6), MCP + OpenAI-compatible API, 86 ops/audit scripts, 384 test files, 750 guard tests, 42 preflight items, 10 QA items, 15 inject-smoke items; DSH 0.2.2–0.3.0; tested on Windows; dsh.so L5.
10. **Every number has a source.** Public benchmarks, self-built T2, frozen subsets, real live library, same-protocol 0.7.7 comparison, L1 guard; numbers have sources, scripts and baselines; rollback-able, auditable, portable.

## The layers in three minutes

```
Host model / client (DSH desktop · MCP · OpenAI-compatible API)
        │  every message you say
        ▼
┌─ Shitai (who they are) ─────────────────────────────────────────┐
│ identity file · self · autobiography/narrative · persona        │
│ episodes · boundaries/goals/relations · wants · proposals       │
│ lifecycle · locks/lease/heartbeat · 8 shitai_* tools            │
└────────────────────────────────────────────────────────────────┘
        │  every turn starts with "who I am, who you are, my limits"
        ▼
┌─ Shihai (what they remember) ─────────────────────────────────┐
│ write: memory_add / auto-extract / auto-writers / import        │
│ store: cards + quotes + dates + kinds + emotion + relations +   │
│        old values + promises                                    │
│ find: fusion-search + bitemporal layer + graph/multi-hop +      │
│       literal/semantic/entity                                   │
│ use: five-state answer policy + gap ask + date ledger +         │
│      promise reminders + counterfactual hold                    │
│ correct: confirm/doubt/annotate/supersede/repair/dual snapshot │
│ forget: power-law decay → sink/archive (kept) → recover → echo  │
│ mute/delete: mute · window no-record · sea pause · offline true │
│              delete receipts · hashed logs                      │
└────────────────────────────────────────────────────────────────┘
        │  three conservation ledgers stay open
        ▼
┌─ Three conservations (why they are still themselves) ──────────────────┐
│ Φ_id trajectory equivalence · Φ_mem weighted detection purity   │
│ Φ_emo observable rank (obsRank)                                 │
│ per-turn ledgers · post-turn audit · write gates · alarms ·     │
│ offline check · regression tests                                │
└────────────────────────────────────────────────────────────────┘
        │
        ▼
panel (5 pages + legacy star map) · API · CLI (86 scripts) · backup/migration/export
```

**Technical skeleton (`lib/`: 277 modules, selected)**

| Layer | Key modules | What you see |
|---|---|---|
| Access / tools | `tools.js`, `fusion-tools.js`, `fusion-mount.js`, `index.js`, `server/` | 31 tools (all visible by default; `core` narrows to 6), MCP / OpenAI-compatible, panel and HTTP routes |
| Storage / evidence | `kinds.js`, `decay.js`, `archive.js`, `evidence.js`, `evidence-chain.js`, `assertions.js`, `correction.js`, `conflict.js`, `contradict.js`, `analysis.js`, `insight.js` | 10 kinds, evidence chain, old values, corrections, conflicts, archive, insights, story |
| Retrieval / time | `fusion-search.js`, `intent.js`, `embed-onnx.js`, `embed-dual.js`, `embed-multi.js`, `rerank`, `event-date.js`, `edges.js`, `graph-health.js` | fusion retrieval, bitemporal layer, graph/multi-hop, rerank, English BM25 |
| Answers / facts | `ask-policy.js`, `answer-path.js`, `answer-ledger.js`, `answer-checklist.js`, `claim-guard.js`, `compaction.js`, `gap.js`, `absence.js` | five states, gap ask, date ledger, fact slots, hold, evidence discipline |
| Identity / conservation | `identity.js`, `fusion-identity-actions.js`, `fusion-identity-context.js`, `fusion-conservation.js`, `fusion-life.js`, `fusion-proposals.js`, `fusion-self.js`, `hervoice.js`, `voicecheck.js` | Shitai, three conservations, proposal approval, lifecycle, voice fingerprint |
| Governance / automation | `mute-intent.js`, `fusion-writegate.js`, `forget-execute.js`, `fusion-turn.js`, `fusion-inject.js`, `fusion-bootstrap.js` | mute, no-record, true delete, write gates, injection, auto-write, migration |
| Panel / star map | `fusion-v04.js`, `fusion-panel.js`, `fusion-palette.js`, `assets/意识海.html`, `assets/panel-v04/` | five pages, star map, theme layer, visual worker |
| Ops / eval | `scripts/*` (78), `tests/*` (357), `doctor-api.js`, `l1-guard`, `preflight`, `bench-public` | doctor, acceptance, benchmarks, migration, rollback, audit |

## Life of a memory

1. **Write** — host `memory_add` (up to 2/turn) + auto-extract fallback; event time `born`, missing slots `missing`/`missingAsk` → `gaps`, `factKey`, `sourceRefs`, `quote`, importance, emotion polarity/arousal, entities/aliases, kind. Manual writes, imports, promises and time pinning are supported.
2. **Recall** — fusion-search (intent + lexicon + aliases/entities/topics) for normal questions; bitemporal layer for time/negation/`asOf`; semantic/literal/entity paths, candidate narrowing, rare-word anchors, must-word gates, multi-hop chains, time ranges, old-value dual snapshots, English BM25, literal fast path, rescue scan.
3. **Answer** — results carry title, date, quote, evidence pointer, source and answer policy; five states (direct / hedge / two / ask / hold), pair lock, no-quote hedging, two-sided answers, gap ask, date ledger, promise reminders, old/new versions, "we" evidence gate, counterfactual hold, compositional executor.
4. **Correct** — confirm, doubt (up to 3 related cards), annotate without rewriting, archive, pin event time, add assertions, repair old-value chains, repair ledger; corrections only affect the affected claim/range; old and new statements sit side by side.
5. **Forget** — power-law decay; display brightness compressed by ^2.5 with 0.06 floor; raw extractability `rawDecayOf` used for archive; settings/taboos/promises/profile/self/pinned cards never decay; the faintest of a kind sink to archive (marked, not deleted, recoverable); archive echo says "something was here, sank X days ago".
6. **Mute / delete / audit** — card mute, natural-language topic mute (up to 8 cards), per-window no-record, per-sea 30-minute pause, offline true delete (sidecars/logs covered by default, canary rescan 0 residue, receipt lists the 6 host-level untouched items), write gates, audit, hashed query logs, 14-day rotation, full-tree backup/restore.
7. **Take it with you** — plain-text `.md` export, sea export/import, migration scripts, mirror rebuild, backup/rollback; MCP + OpenAI-compatible HTTP for other clients.

## Ten design principles

These are not wall slogans; they are constraints in code and tests.

1. **Never rewrite the old text; keep the correction chain.** Old text is not deleted or overwritten; corrections only affect the affected claim/range; old and new statements sit side by side; repair ledger remains.
2. **No quote, soft wording.** Facts lacking `quote`/`sourceQuote` are not passed off as "what you said"; `claimGuard` tags verbal/plan/draft/goal claims.
3. **Two versions side by side; never choose for the user.** Pair lock for two-sided answers; old/new versions together; never close a page or pick a side on the user's behalf.
4. **Emotion is background.** The eight dimensions are observables; they never replace facts or change conclusions; observable rank stays stable; calm within 24h.
5. **Only the human changes identity.** The model only proposes; boundaries/goals/promises are never auto-rewritten; versions, history, rollback and drift checks remain.
6. **Mute is not delete; archive is not delete; sink is not delete.** Four semantics are separate; true delete goes through offline receipts; the 6 host-level untouched items are listed.
7. **Failures leave receipts.** Auto-write failures keep attempts / finish / rawPreview / groundQuote; evidence mismatches are audited; never disguised as success.
8. **Measure first; protocol first.** Run baselines before changing; compare under the same protocol; frozen sets/pre-registration; numbers with sources.
9. **Reproducible, rollback-able, portable.** Backup/restore/migrate/export/import/rollback drills; old root kept read-only; no breakage on a new machine.
10. **Local first; boundaries stated.** Memory/retrieval local by default; host model, auto-writers, reverse proxy, update checks and H45 opt-in network scope documented.

## Star map and neurons: one memory, one neuron

![Star map: one memory, one neuron](docs/readme-star.png)

`/consciousness/star` is the other face of Shihai: **one memory, one neuron**. All memories gather into a sphere; the name at its center is the one you gave it (and follows the identity when Shitai is installed); "Day N" at the top is how long this sea has lived, and the sphere grows with days. It is not a static graph — it is a breathing, glowing, forgetting neural network.

### How a neuron grows

- **One neuron = one memory card**: core color is the kind (facts cyan, emotions blue, taboos red, etc.); the halo is emotion polarity (warm gold positive, cool purple negative); a gold ring marks a milestone (`gold` / core) that never dims.
- **Brighten and dim**: after 60 cards, the longer a memory is untouched the dimmer it gets: halo first, then gray with no dendrites, finally a single dot. **It never disappears**; search or click it and it lights up again, counting from that day.
- **Sink**: sunk/deleted cards sink to the center as a dark dot (alpha 0.24), excluded from search, but kept forever — a dark dot is memory history, not true deletion; true deletion goes through `forget-*` receipts or the panel/CLI, with coverage listed separately.
- **Synapses**: links between memories (`causes` / `next` / `fulfills` / `abandons` / `supersedes` / `contradicts`, etc.); stronger links carry flowing light dots; additive blending makes crossings brighter; dangling edges are skipped instead of breaking the page.
- **It moves by itself**: every ~10–18s a nerve impulse sweeps from a point and lights neurons by distance; after 3 minutes idle, every 6 minutes it replays a past event in time order, one by one; while idle it occasionally draws a purple dashed link between two unrelated memories that fades in 10s.
- **24-cell heartbeat**: bottom strip shows how many memories were written in each of the last 24 hours — which days you talked, which stayed empty.

### 300 on stage, full library rotation

- At most **300 neurons** on stage (`TOP300 + SEA_CYCLE`); slots are allocated by category quota (at least 6 each) then filled by score, so one kind cannot flood the screen.
- Score = importance×100 + arousal×10 + log₂(recall count+1)×10 + stability ratio×10 + freshness within 24 days + relation/promise bonus + `core` +35 + open +8 − test/demo/write penalty − sunk penalty; ties break by recall count then id — **the same library always opens in the same order**, no reshuffling on refresh.
- Overflow goes to the memory library (toolbar "memory N"), searchable and editable; the star map rotates a new batch every **45 seconds** and cycles the whole library; rotation is a change of stage, not data loss.
- The bottom row opens real pages: inner view, body, archive, story line, workbench, memory library, style/personality, data, snapshots, import/export, settings, cycle, proactive, HIGH.

### How to play

- **Rotate**: drag, wheel zoom; double-click empty space to reset; top-right "Aa" toggles floating titles, "⏱" shows FPS.
- **Find**: type a query on the right; related neurons light up and connected ones follow; recent searches stay below; click a card to see its connections — click a name and that neuron flashes in place without moving the camera; "propagate links" lights the connected chain; "timeline" shows only memories around a day; kind/polarity filters.
- **Edit**: card "edit" changes title/text/kind and appends a "current view" without overwriting the original; history versions kept 14 days and restorable.
- **Take it**: "export all" copies the whole sea as text; "snapshot" creates a standalone HTML others can view/rotate but not edit; "import" pastes old dialogue (blank-line separated, ≥12 chars each); real migration uses `memory_export` / `memory_import` / `sea-export`.
- **Entry**: `/consciousness/star` is always kept; `C2_FUSION_PANEL=0` makes `/consciousness` go straight to the star map; `?mini=1` embeds it; `?inner=1` opens the inner-view overlay; legacy `/consciousness/inner` 302s to the star-map inner view. The new overview orb is a separate layer; the star map is not replaced.
- The star map page is a self-contained single file (`assets/意识海.html`, ~1.26MB), works offline, no external resources.

## Shitai, three conservations and personality conservation

Shihai remembers *what*. Shitai (识胎) keeps *who*. Since 0.8.0, Shitai ships inside the same package and runs by default with `C2_KERNEL=on`. It is not a separate plugin and not a persona prompt pasted into every turn.

### Shitai: "who they are" as a local, versioned file

Under `~/.dsh/consciousness/identity/` (for non-main seas: `seas/<sea>/identity/`):

- **Identity file `identity.json`**: name, address/name used, relationship, boundaries, goals, projects, aliases, tone (`tone.address` / `tone.style`), version; each save bumps version+1 and keeps old versions.
- **Self `self.jsonl`, narrative `narrative.jsonl`, dialogue episodes `episodes.jsonl`, persona `persona.json`, wants `wants.jsonl`, proposals `proposals.jsonl`**: self-history is append-only; writes pass an integrity gate (≥10 chars, first person, complete sentence, finish check) so fragments never become versions; episodes are per-sea, deduplicated and continue across restarts; persona and autobiography carry basis/source.
- **Only the human changes identity**: model auto-writes and auto-extraction cannot enter the identity layer; the model can only propose, and a human approves (proposals carry evidence, expiry, per-turn cap); approvals/rejections are audited. Identity, goals and boundaries cannot be silently rewritten.
- **Binding, lease, lock, heartbeat**: identity is checked together with heartbeat, version, lock and drift; `identity-life` manages self-due, pending and lifecycle; drift is reported in checks and the panel; save/import/migrate/rollback keep backups and audits.
- **Identity block before every turn**: `【识胎 · 这是你，不是用户画像】` — name, address, relationship, boundaries, goals and self-summary go first, memory context follows; disable with `C2_IDENTITY_INJECT=0`.
- **Per-sea identity**: main uses the main identity; other seas use their own (migration only brings their own; a blank independent identity is created rather than copying main's private self); switching seas does not leak another personality.
- **8 `shitai_*` tools**: `shitai_status` / `attach` / `detach` / `chat` / `memory` / `identity_channel` / `identity_score` / `memory_decay`; `shitai-dsh` remains available as a standalone companion for other hosts.
- **Panel**: the Identity page combines identity file, relationship/boundaries/goals, self versions, persona, autobiography, dialogue episodes, lifecycle, promises/wants, proposal approval and card actions.

### Three conservations: three auditable ledgers

| Conservation | Criterion | What it watches | Write gate / regression |
|---|---|---|---|
| Identity | `Φ_id = trajectory equivalence` | identity + self + narrative stay on one trajectory; revisions, proposals, import/migration, lock/lease changes are booked; drift points to the changed trajectory | identity writes and proposal approvals gated; human-only identity; version history rollback |
| Memory | `Φ_mem = weighted detection purity` | evidence/quote/source purity and coverage; decay no inflation, reinforcement no silent loss, archive only sinks, unarchive loss 0, dedup only tags `dupOf`, delete leaves receipts, raw and evidence never vanish together | `memory_add`/`promise`/`annotate`/`archive`/`restore`/`date`/`import` gated; `conservation-mem`, `preflight` |
| Emotion | `Φ_emo = observable rank (obsRank)` | the eight emotion dimensions are observables only — never replace facts or change conclusions; decay no inflation, keeps sign, calms within 24h; high arousal remembers longer; rank invariant under time reparameterization/reversal/shift, non-increasing under merging | `conservation-emo`, `mood-judge`, `emotion-judge-bench`, `empathy-gate`, `audit:emotion` |

- **Runtime**: open/close a ledger every turn; post-turn review of card residuals, identity trajectory and emotion; writes `ledger/conservation.jsonl`, `state/thresholds.json`, `state/conservation-alarms.jsonl`; `CONSERVATION_MODE=enforce` by default, `shadow` observes only; `doctor` and the Three Conservations page run checks; `C2_KERNEL=off` returns to 23 tools and disables the runtime.
- **Figures**: same imp, arousal 2/5/9 → initial 22.5/28.5/36.5 days; one-year retention 47%/52%/56%; below presence threshold 0.02 after 24h returns to calm; archive sweeps at most 1 card/day; `unarchive` loss 0.
- **Protocol**: a self-built runtime framework — criteria, ledgers, gates, alarms and regressions are in place; measured, scripted and regression-tested.

### Personality conservation: same person across base models, windows and time

**They are always themselves.** Engineering meaning: they do not re-enact a persona every turn; they speak from the same identity trajectory.

- **Across base models**: swap the host model; identity file, self, narrative, relationship, boundaries, goals and promises stay local and are injected from the same identity; `shitai_identity_score` / identity channel accounting inspect whether the voice still reads as the same person; `shitai-dsh` can carry the identity to another host.
- **Across windows**: windows bind to seas; identity is sea-scoped; windows of the same sea share memory and identity, different seas never mix personalities; bindings, leases and locks stop two windows from overwriting each other.
- **Across time**: self/autobiography/narrative append rather than overwrite; identity revisions keep version and history; old and new statements sit side by side; corrections leave a repair ledger; rollback returns to an old version.
- **Boundaries do not drift**: boundaries, taboos, promises and relationship terms cannot be auto-written by the model; changes go through proposals, evidence and human approval; write gates and three-conservation ledgers check every turn.
- **Two layers, one package**: Shihai (what) + Shitai (who) + three conservations (identity/memory/emotion) ship in one package and one panel; `C2_KERNEL=on` enables them by default. They can argue, joke, or correct themselves — but why they are their remains a line you can inspect, audit and roll back.

## Memory core

### 10 kinds + derived tags

| kind | Label | Decays? | Injection | Meaning |
|---|---|---|---|---|
| `fact` | fact | yes | recall | something that happened |
| `feeling` | feeling | yes | recall | how it felt then |
| `taboo` | taboo | no | always | must not touch |
| `promise` | promise | no | always | owed / promised |
| `profile` | profile | no | always | who you are |
| `event` | event | yes | recent | dated milestone |
| `state` | state | no | none | singleton runtime state |
| `setting` | setting | no | always | how things always are: name, rules, body, home road |
| `style` | style | yes | style | pet phrases, punctuation, sentence length; at most 2 injected |
| `self` | self | no | self | their self-description; append-only, old versions marked |

Derived tags/states: `rule:true` (rules), `needsReview`, `supersededBy` (old values), `quarantined`, `archived`, `open`, `gold`, `layer=core|sediment`; these drive panel tabs, injection, retrieval and audit.

### What a card looks like (selected fields)

```json
{
  "id": 1234,
  "kind": "promise",
  "title": "Promised to send the first contract batch before Friday",
  "text": "…body…",
  "rule": false,
  "born": "2026-12-30",
  "imp": 0.8,
  "arousal": 4,
  "confidence": 0.9,
  "category": ["promise"],
  "entities": ["contract"],
  "sourceRefs": ["raw/2026-12-30.jsonl:42"],
  "sourceQuote": "…original words…",
  "promiseWho": "he",
  "promiseStatus": "open",
  "dueAt": "2027-01-02",
  "layer": "experience"
}
```

> Illustrative card, not real data; field names follow the actual store. Real cards also carry evidence pointers, assertions, old-value chains, review, quarantine, archive, repair ledger and more.

- **Identity / content**: `id` / `title` / `text` / `kind` / `rule` / `category` / `entities` / `alias`.
- **Time / weight**: `born` / `lastSeen` / `strength` / `imp` / `arousal` / `polarity` / `confidence` / `recallCount`.
- **Evidence**: `evidenceRef` / `sourceQuote` / `quote` / `sourceRefs` / `attribution` / `sourceClass` / `provenance` / `claimGuard` / `assertions[]`.
- **Relations / old values**: `supersededBy` / `supersedes` / `corrects` / `qualifies` / `conflictWith` / `partialStaleBy` / `repair`.
- **Promises / wants**: `promiseWho` / `promiseWhat` / `promiseStatus` / `dueAt` / `resolvedBy` / `open` / `closedAt`.
- **Gaps / review**: `gaps` / `missingAsk` / `needsReview` / `doubtWhy` / `quarantined` / `quarantineWhy`.
- **Lifecycle**: `layer` / `gold` / `archived` / `archivedAt` / `dupOf`.

### Decay, archive, recovery

- Display brightness `decayOf`: power-law extractability compressed by ^2.5, floor 0.06; archive uses raw `rawDecayOf`.
- Stability `S = strength` (default `30 + arousal*6`); same imp, higher arousal remembers longer.
- Non-decaying: setting, taboo, promise, profile, self, `gold`, `factKey`, `layer=core`, etc.
- Archive: faintest of a kind (`ARCHIVE_DAYS` + `imp < ARCHIVE_IMP` + `rawDecayOf < ARCHIVE_R`); max 1 card per sweep, max 1 per day; marks `archived` only; `unarchive` loss 0; archived cards skip normal retrieval.
- Archive echo: an uncommon 4+ char phrase only present in archived cards triggers "something was here, sank X days ago" instead of pretending never recorded.
- Dedup: `flagDuplicates` only tags `dupOf`, never deletes/merges; merge and sediment are separate flows.
- `gold` / `layer=core|sediment`: core/sediment cards lead story line, star map and injection; repeated themes can sediment into an insight (`sediment`) without mutating originals.

### Evidence and provenance

- `evidenceRef` (file + line), `sourceQuote`, `quote` sidecar, `evidenceSource`, `attribution`, `sourceClass`, `provenance`, `claimGuard`, `sourceRefs`, `assertions[]` (span/aid/hash/status).
- Quote sidecar backfilled; facts without a quote are hedged, never passed off as "what you said"; `claimGuard` tags verbal/plan/draft/goal claims as "not landed yet".
- Evidence chain multi-hop, evidence meta checks, audit/label-audit/recover scripts, assertion-level selection; clear exits for missing evidence/cards/broken DB (`absence`, `hollow`, `broken-db`).

### Corrections, conflicts and repair ledger

- Fields/edges: `supersededBy`/`supersedes`, `corrects`, `qualifies`, `conflictWith`, `partialStaleBy`, `needsReview`, `doubtWhy`, `repair{closedBy,basis,status}`.
- Principle: don't rewrite/erase the old text; corrections only affect the affected claim/range; old and new statements sit side by side; "wrong" first acknowledges, marks review, repair ledger remains; two-sided answers with pair lock.
- Tools/scripts: `memory_annotate`/`confirm`/`doubt`, `repair-conflicts`, `review-repair-*`, `audit-repair-ledger`, `needs-review-*`, `change-ledger-*`, `audit-conflicts`, conflict/contradiction shadow.

### Promises, wants and relations

- Promise cards: `promiseWho`/`promiseWhat`/`promiseStatus` (open/done/forget)/`dueAt`/`resolvedBy`; `memory_promise` add/done/forget/list; due/open promises can trigger reminders; no more unconditional 4-item list every turn.
- Wants: `wants.jsonl` open/close; panel add/close; explicitly omitted from identity block when absent.
- Relations: `relation`, shared events, directed edges (causes/next/fulfills/abandons/supersedes/contradicts), "we" evidence gate (A/B+ only), `canWe` wording; "brightest/hardest" must have evidence or downgrade to "inferred/pending".
- Graph: `graph-health`, `graph-edges`, `evidence-chain`, chain answers (why/later/promise/stance, chain bar shown by default `safe`), candidate narrowing, `C2_CHAIN_MODE`.

### Insights, thoughts, story, autobiography

- Insight layer `memory_sediment` (list/propose/support/counter/confirm/retire/reopen) with claim/falsifier/evidence/status; proposals read-only until human approves; not in normal injection.
- Thought pool `memory_think` (max tier only, up to 3/day; inner-view page only, never surfaced proactively).
- `memory_story` timeline; autobiography auto + manual; `memory_rhythm`; `memory_analogy` structural analogy; `memory_synthesize`; `memory_trace`.
- Self/narrative/episodes/persona: see Shitai; `self` append-only with old versions; `sync-episodes` backfill; `identity-life` due/pending.

### Multi-sea, migration, export, backup

- Per-sea `data.json`, `raw/`, `identity/`, `mute.json`, no-record, color, bindings; `memory_sea` list/create; old-root migration backs up by whitelist first; per-sea identity.
- Export: `memory_export` `.md` (read-only copy, per sea, strong-privacy mode); `sea-export` includes raw/pins/heart/audit/vectors.
- Import: `memory_import` into a new sea (empty target only; protected kinds quarantined unless `confirmProtected`); sea import/migration.
- Backup: pre-write backups; `backup-full`/`restore-full`; full-tree restore supports AES-256-GCM encryption; `rollback-drill`; old root kept for rollback.

## Retrieval and answers

### Path of a question

```
query
  → intent / time / negation / aliases / entities
  → bitemporal layer (event vs recorded, ledger, asOf, range, relative time)
  → candidates (fusion + semantic + literal + entity + English BM25 + literal fast path)
  → candidate narrowing / rare-word anchors / must-word gate
  → graph/multi-hop and evidence-chain expansion
  → rerank
  → answer policy (direct / hedge / two / ask / hold)
  → injection or tool output (cards, dates, quotes, sources, policy, logId)
  → write-back / review / repair / audit
```

### Retrieval stack

- **fusion-search**: intent + lexicon + aliases/entities/topics + time + negation + old values/corrections; candidate narrowing, rare-word anchors, must-word multi-value gate, literal fast path, rescue scan, rerank.
- **Bitemporal time layer**: event vs recorded time, today row, event dates, `asOf`, ranges, relative time, three clocks; date questions check the ledger first; `C2_TEMPORAL=0` fallback.
- **Legacy three-way engine**: semantic/literal/entity candidates + sentence-level rerank; `C2_FUSE_MINPTS` can switch back.
- **Graph/multi-hop**: evidence chain, chain answers, relation edges, graph health; `C2_CHAIN_MODE=shadow|safe|on` (default `safe`).
- **English retrieval**: pure-English BM25 main + fusion union; mixed Chinese/English fusion main + BM25 supplement.
- **Quality tiers**: `low` no injection/literal only; `high` default (vector+entity+literal, ~4–6 items); `max` one more relation hop (up to 7 items); ×0.75 after 30 turns, ×0.5 after 60; at least 12 minutes between recalls; token caps.
- **Observability**: each search logs a logId; `memory_judge` hit/miss/wrong; `memory_search` supports `prev`, `asOf`, `from/to`, `review`, `probes`; old/current values, quotes, sources and hit reasons are visible.

### Answer layer and evidence discipline

- Five states direct/hedge/two/ask/hold; pair lock; hard-gate wording is only routed, never rewritten.
- No-quote hedging, two-sided answers, gap ask (`gaps` must match; `open` is not a gap; 7-day cooldown, 2 asks max), date ledger, promise reminders, counterfactual hold, "we" evidence gate, `claimGuard`.
- Fact usage: fact slots / required-answer list, numbers/units/dates priority, old-value dual snapshots, answer-gap alignment, compositional executor (count/compare/order/check/conditional), prime evidence block and assertion-level selection; `answer-path`/`answer-ledger`/`answer-need`/`answer-checklist`/`compaction`.
- Injection structure: identity block → persona/state (`voiceOn=1` only) → norms/rules/answer policy → memory context; `smartBrief` protects digits and quotes (≤6 key points, 120 chars for risky kinds); `C2_QUOTE_SIDECAR` supplies quotes; `C2_ANSWER_V2` answer layer.
- Regressions: `answer-policy-search`, `answer-policy-inject`, `answer-evidence-policy`, `ask-policy` (95/95), `compositional`, `counterfactual`, etc.

### Five answer states

| State | When | What it looks like |
|---|---|---|
| `direct` | evidence complete, unambiguous, on-target | conclusion directly + card/date/quote; no detour |
| `hedge` | weak evidence, no quote, only a vague memory | soft wording "roughly / I recall"; never fake quotation marks |
| `two` | old/new coexist or two accounts conflict | both versions side by side + which is effective/pending; pair lock |
| `ask` | missing slot or ambiguity worth asking | one question at a time; 7-day cooldown, 2 asks max; `open` is not a gap |
| `hold` | counterfactual, hypothetical, or too little evidence to guess | state the hold reason; do not force an answer |

### Question → route → answer

| You ask | Layer | What comes out |
|---|---|---|
| When did I say X? | bitemporal + literal/semantic | date + quote; event vs recorded time; "don't remember clearly" when unclear |
| What did he promise me? | promise cards + open/status | promise, due date, kept/open, who owes whom |
| Didn't we say Y before? | old-value dual snapshot + correction chain | old and new side by side, which is effective, repair ledger |
| First time we / us… | relation evidence gate | "we" only with A/B+ evidence; otherwise "inferred / only a record" |
| This month / before / how long ago | temporal layer + date ledger | relative anchor, range, three clocks; state uncertainty |
| Why / what happened next | graph/multi-hop + evidence chain | follow `causes`/`next`/`fulfills`; say where the chain breaks |
| Did he say that? / exact words? | `evidenceRef` / `sourceQuote` | quotes only with a real quote; otherwise soft wording |
| When / which year / how many | digits/dates/required list + fact slots | ask or mark missing; never invent a number |
| Suppose… / if… | counterfactual hold | hypotheticals never become facts; give the hold reason |
| Don't bring up… / don't record… | mute / no-record gate | receipt says "mute ≠ delete", "no-record ≠ delete" |
| Bring X back / delete X | archive restore / `forget-*` | unarchive loss 0; true delete receipt + untouched items |
| How many / which first / how far apart (compositional) | compositional executor | count / compare / order / check / conditional |

## Automation and runtime

- **Per-turn automatic**: injection hook runs retrieval/injection; not every turn enters context — quality tier, token cap, turn-count decay, 12-minute gap, empty queries skipped.
- **Automatic writing**: host `memory_add` (≤2/turn); fallback extractor; auto-writers (self/persona/narrative/episode/identity distillation); `backfill`/`backfill-accept`.
- **Automatic runs**: auto recall, auto thoughts, auto sediment candidates, auto review, auto conflict candidates, auto event-date/time calibration, auto audit, auto archive (rate-limited), heartbeat/lifecycle.
- **Observable failures**: auto-write failure receipts, `attempts`, `finish`, `rawPreview`, `groundQuote`, evidence mismatch audit, `autoextract-report`; failures are never disguised as success.
- **Switches**: dozens of `C2_*` flags (answer layer, quote sidecar, date ledger, kernel, temporal, quality, panel actions, auto probes/dialog/promise, chain, retrieval paths, writers, no-record minutes, backup retention, writer intervals); `C2_KERNEL=off` returns 23 tools; `C2_PANEL_ACTIONS=0` makes the panel read-only; `C2_AUTO_BOOTSTRAP=0` disables auto-migration.
- **Replayable**: "This turn" page shows query, answer policy, hit cards, hit reasons, injection blocks, writes/auto-writes/gates/receipts; `inject.log`/`pick-log`/`search-log`/`audit.log` are auditable.

## Emotion, style, voice and body

Shihai does not only store facts; it stores how something felt, who they have become, and how you speak. These are first-class fields in retrieval, injection and the panel.

### Eight emotion dimensions + 51 emotion names

- Eight dimensions: **calm / lonely / wistful / flutter / unreconciled / weary / dazed / tender**, each with a PAD prototype (valence / arousal / dominance).
- The 51 emotion names are labels; the eight dimensions are coordinates. The dimensions are the primary vector and the name is the nearest word — never merged or substituted for one another.
- The eight dimensions hold "how one feels when alone"; high-arousal states (being scolded, scared, teased) stay in the original emotion layer and do not blend into the baseline.
- Emotion carries polarity, arousal, target and time; feeds mood curve, heartbeat and body rhythm; affects retention (same imp, arousal 2/5/9 → initial 22.5/28.5/36.5 days; one-year retention 47%/52%/56%); **emotion is background only — it never changes facts or conclusions**.
- Modules: `emotion-lexicon`, `mood`, `appraise`, `empathy`, `feel-head`, `moodword`; regressions: `mood-judge`, `emotion-judge-bench`, `empathy-gate`, `conservation-emo`, `audit:emotion`.
- Panel: emotion ring in Three Conservations, body page, inner view, star map; one-click mood reset; "how they feel now" block only injected with `voiceOn=1`.

### Style learning (off by default)

- Learns your pauses, pet phrases, punctuation and sentence length; **three sightings across two days** to accept one; "don't learn that" pins that item immediately; default off; cuts off above 200ms; calibrated against real human corpus with 1.0% false positives.
- `kind=style` is injected on a separate path, at most two items; never pollutes normal recall or facts.

### Voice (optional)

- The plugin does not speak; it exposes an interface: `~/.dsh/consciousness-voice.json` points to your own TTS; without it, it answers "no voice engine" and never fakes audio.
- Voice/timbre/weights are machine-level, not per-sea; `hervoice` / `voicecheck` inspect voice fingerprint and private address; `shitai_identity_score` is a 10-dim voice fingerprint (≥0.36 same, ≥0.60 strong).
- No button on the page: one sentence takes 2–30s while the conversation moves on; use it as "tap to hear one line".

### Body, heartbeat and inner view

- Heartbeat chart, body rhythm, eight-dim mood curve; "how they feel now" block; thought pool only on inner view (never surfaced proactively); self-description append-only; style/phrase learning gated.
- Legacy pages: inner view, body, memory library, archive, story line, workbench, data, snapshots, import/export, demo; the new five pages connect overview, memory, identity, three conservations and this turn.

## Governance, privacy and deletability

| Action | Semantics | Injection | Proactive | Search | Quote/card | Reversible |
|---|---|---|---|---|---|---|
| Mute | stop mentioning card/topic | off | off | off | kept | restore via panel/NL/tool |
| Archive | sink, still stored | off | off | skipped (echo) | kept | unarchive |
| Window/sea no-record | pause writing | existing usable | — | — | no new raw | auto-expire / "can record now" |
| True delete | offline delete receipt | gone | gone | gone | sidecars/logs covered; rescan 0 residue | receipt lists 6 host-level untouched items |

- **Mute**: card drawer "don't mention again / restore" + "muted" badge; top-bar "muted N" manager; NL "don't bring up X" mutes topic cards (up to 8; score 6 / relative 0.6; short target title-only; weak incidental mentions excluded); 20-round sandbox test 0 injection/0 retrieval/0 fallback; restore re-enables search; mute table stores only id/time/note.
- **No-record**: "don't record this window" (current window); "pause this sea 30 minutes" (all windows of the sea); raw/extraction/auto-writers/turn-end all gated; existing memories still usable; `/api/record-gate` GET/POST with receipts.
- **True delete**: `forget-audit` (read-only) → `forget-execute` (sidecars/logs covered; receipts; 6 host-level untouched listed) → `forget-verify` (rescan); canary 10 classes 0 residue; raw/backups/mirror/desktop/log sidecars all accounted; no forensic-grade claim.
- **Logs**: new queries hashed (`qh`); audit stores no reply snippets; search/pick/inject/refusal rotate at 2MB, audit 2MB×5, 14-day retention; `log-hash-old --apply` cleans old plaintext; `audit-log-privacy`.
- **Privacy**: `memory_export` strong-privacy mode; `privacy-audit`; panel export/import redaction; `raw-quarantine`; no keys/accounts; memory/retrieval local by default.
- **Write-path safety**: write gates (model auto-write cannot create/void rules, taboos, promises, settings; `memory_promise` limits; attribution gates); atomic writes, per-sea locks, CAS, pre-write backups, import/restore gating, audit, `governance-tick`, `rollback-drill`.
- **Backup/restore**: pre-write backups, `backup-full`/`restore-full`, AES-256-GCM encryption, migration whitelist backup, old root kept read-only; rollback scripts.
- **No author data baked in**: `~/.dsh/consciousness-user.json` controls address; default "他"; memories/identity/sample seas generated at install; new users start blank.

## Panel and visual layer

- **Overview**: WebGL golden orb (OffscreenCanvas worker; shader compile and first frame off the main thread), quick start, live ledger, recent memories, empty/error fallbacks, global status.
- **Memory**: card stream, tabs (all/facts/rules/promises/review/old), pagination, search, semantic hits, card drawer (why recalled, excerpt, quote/evidence, ledger, action receipts), confirm/doubt/annotate/archive/delete/mute/restore, inline annotation, raw line.
- **Identity**: identity file, relationship/boundaries/goals, self versions, persona, autobiography, dialogue episodes, lifecycle, promises/wants, proposals and approvals, card actions, import/export, lease/doctor.
- **Three conservations**: identity/memory/emotion rings, ledger, criteria detail, offline check, write/audit/conservation records, alarms; gold/blue/rose.
- **This turn**: query, answer policy, hit cards, hit reasons, injection blocks, write/auto-write/gate/receipts, replay; honest empty state.
- **Legacy kept**: `/consciousness/star`, memory library, archive, story line, workbench, inner view, body, data, snapshots, import/export, demo; `/shitai` 302s to new panel.
- **Visual layer**: gold/purple/rose/blue/cyan five-page system; orb, memory compass, identity double helix, conservation rings, turn filaments; self-contained theme (9 layer files + 12 vendored files); switching seas changes data only, colors pinned, no freeze; `prefers-reduced-motion`; 1440/1280 no overflow; visible interactive elements hit-test 0 overlap; 61 FPS over 30 switches.
- **Controls**: quality tier (low/high/max), tier state, more entries, mute manager, sea pause; narrow-screen nav collapse; JS error banner filters only benign ResizeObserver warnings, real errors still show.

## All 31 tools

> **DSH exposes all 31 tools to the model by default**; set `C2_TOOL_SURFACE=core` to narrow to the 6 high-frequency tools: `memory_add`, `memory_search`, `memory_list`, `memory_promise`, `memory_annotate`, `memory_doubt` (marked ★ below). The other **25 are advanced** and keep full capability: `C2_TOOL_SURFACE=full` opens all 31, or `C2_TOOL_SURFACE=memory_trace,memory_date` adds chosen ones; MCP / HTTP / `core.listTools()` always expose all 31. With `C2_KERNEL=off`, the total is 23 (default surface still 6 / full 23).

### Memory tools (23; ★ = 6 visible by default)

| Tool | Purpose |
|---|---|
| `memory_add` ★ | Write a new memory: title/text/kind/event time/missing slots/importance/emotion/source/evidence |
| `memory_search` ★ | Search old memories: `query`/`prev`/`asOf`/`from`/`to`/`limit`/`review`/`probes`; returns answer policy and logId |
| `memory_list` ★ | List what this sea has; conditions/pagination (review/rules/open/quarantined, etc.) |
| `memory_date` | Pin event time; only clears the when slot; supports dates/relative/evening/dawn |
| `memory_confirm` | Confirm: clear review flag, confidence to 0.95, record checked time |
| `memory_doubt` ★ | Doubt: lower confidence, up to 3 related cards marked review |
| `memory_annotate` ★ | Annotate/alias without rewriting the original |
| `memory_promise` ★ | Promise card: add/done/forget/list; `dueAt`, `resolvedBy` |
| `memory_archive` | Archive/quarantine/release/restore: sweep/list/restore/dry/quarantine/release |
| `memory_trace` | Trace a memory: when recorded/happened, recall count, edges, evidence |
| `memory_ask` | Decide whether this sentence deserves a follow-up question |
| `memory_count` | Count holdings: seas, active, sunk, edges, per-sea breakdown |
| `memory_sea` | List/create seas (color, identity) |
| `memory_analogy` | Find structurally similar memories, not lexically similar |
| `memory_synthesize` | Pair two memories into a third candidate (never auto-writes) |
| `memory_story` | Timeline of core memories (dreams optional) |
| `memory_rhythm` | Infer rhythm from memory timestamps |
| `memory_sediment` | Insight layer: list/propose/support/counter/confirm/retire/reopen |
| `memory_export` | Export Markdown (read-only copy, per sea, strong-privacy mode) |
| `memory_import` | Import export package into a new sea (empty only; protected kinds need confirmation) |
| `memory_render` | Legacy touch-page redraw (deprecated; new panel at `/consciousness`) |
| `memory_think` | Their own thought (max tier, up to 3/day, inner view only) |
| `memory_judge` | Grade a retrieval: hit/miss/wrong for calibration |

### Shitai tools (8; all advanced, not exposed by default)

| Tool | Purpose |
|---|---|
| `shitai_status` | Identity kernel status: data root, write lock, identity version/count, conservation ledgers, pending proposals |
| `shitai_attach` / `shitai_detach` | Acquire/release data-root write lock (not a daemon lease) |
| `shitai_chat` | Legacy name: returns current identity block/self summary; host model speaks |
| `shitai_memory` | Compatibility shell → `memory_add`; no second memory store |
| `shitai_identity_channel` | Personality conservation channel ledger (pure): ΔC, λ, per-turn residual, auth price; single-base internal accounting only |
| `shitai_identity_score` | 10-dim voice fingerprint similarity: ≥0.36 same, ≥0.60 strong; single-base same-person criterion only |
| `shitai_memory_decay` | Memory-emotion conservation ledger (pure): H-step strength, total loss bound, pinned strength |

## Interfaces and CLI

### Pages and HTTP API

- Pages: `/consciousness` (→ `/consciousness/home?sea=…`), `/consciousness/home`, `/consciousness/star`, `/shitai` (302 to identity page), `/sea-demo/`; legacy `/consciousness/panel/*` kept.
- Panel API: `/consciousness/home/api/search`, `card/action`, `identity/save|evolve|export|import`, `self/write`, `lease`, `conservation/check`, `quality`, `wants`, `proposals`, `proposals/create|approve|reject`, `consolidate`, `bind|unbind|sea/create`, `seas`, `bindings`, `windows`, `record-gate`, `raw`, `autobiography`, `self`, `persona`.
- Card actions: `confirm`/`doubt`/`annotate`/`wrong`/`archive`/`delete`/`mute`/`unmute`/`quarantine`/`release`/`propose-insight`/`forget-plan`; identity actions: save, evolve, export/import, self-write; proposals, merge, quality, wants, no-record, bindings, sea create.
- Legacy API: `/consciousness/panel/state|cards|card|identity|autobiography|conservation|turn|episodes|raw|proposals`, `/consciousness/home/data.js`, `real-v04-data.js`.
- Without DSH: **MCP** + **OpenAI-compatible** `http://127.0.0.1:4936/v1`; `sea-api`, `sea-export`, `sea-check`, `shihai` CLI.

### 86 ops/audit scripts (`scripts/`)

- **Check/acceptance/release**: `doctor`, `preflight`, `verify-live`, `stranger-acceptance`, `release-check`, `offline-cert`, `rollback-drill`, `l1-guard`, `refreeze-l1-baseline`, `diagnose`, `count`.
- **Retrieval/bench**: `search-eval`, `bench-public`, `eval-t2-sizes`, `run-fusion-tests-guard`.
- **Migration/data**: `auto-bootstrap`, `fusion-migrate-plan`, `fusion-dryrun`, `cutover-preflight`, `cutover-execute`, `live-cutover.ps1`, `sync-episodes`, `migrate-temporal`, `event-date-backfill`, `event-date-promote`.
- **Identity/repair/backfill**: `identity-life`, `governance-tick`, `consolidate`, `repair-conflicts`, `review-repair-plan`, `review-repair-apply`, `needs-review-dryrun`, `needs-review-apply`, `change-ledger-dryrun`, `change-ledger-apply`, `merge-backlog`, `backfill`, `backfill-accept`, `quote-sidecar-backfill`.
- **Audit**: `audit-conflicts`, `audit-event-date`, `audit-log-privacy`, `audit-memory-math`, `audit-raw-noise`, `audit-we-evidence`, `audit-repair-ledger`, `evidence-audit`, `evidence-label-audit`, `evidence-recover`, `graph-health`, `privacy-audit`, `e4b-shadow-summary`, `autoextract-report`.
- **Cleanup/true delete**: `raw-quarantine`, `clean-raw-noise`, `prune-noisy-links`, `link-isolated`, `forget-audit`, `forget-execute`, `forget-verify`, `log-hash-old`.
- **Backup/restore**: `backup-full`, `restore-full`.
- **Panel/tools**: `fusion-panel-server`, `panel-v04-server`, `make-panel-v04`, `patch-panel-v04-detail`, `verify-panel-mute-h394`.

### Key configuration

| File / switch | Purpose |
|---|---|
| `~/.dsh/consciousness-quality.json` / `C2_QUALITY` | quality tier `low/high/max` |
| `~/.dsh/consciousness-user.json` | address/name (`{"name":"..."}`); default "他" |
| `~/.dsh/consciousness-tuning.json` | style learning etc. (`styleOn` default off; 200ms fuse) |
| `~/.dsh/consciousness-voice.json` | optional TTS endpoint; missing → "no voice engine", never fakes audio |
| `C2_ANSWER_V2` / `C2_QUOTE_SIDECAR` / `C2_EVENT_DATE` | answer layer / quote sidecar / date ledger |
| `C2_KERNEL` | Shitai + three-conservation runtime (default `on`; `off` → total 23, default model surface still 6) |
| `C2_TOOL_SURFACE` | Model-visible tool surface in DSH: unset/`full`/`all` = all 31 (default); `core` = 6 high-frequency; `memory_trace,memory_date` = core + chosen advanced; MCP/HTTP unaffected |
| `C2_TEMPORAL` / `C2_CHAIN_MODE` / `C2_FUSE_MINPTS` | temporal layer / evidence chain / fusion retrieval; `C2_CHAIN_MODE` defaults to `safe` (chain bar visible; `shadow` hides it; `C2_CHAIN=0` disables all; `C2_CHAIN_GUARD=0` disables display guards) |
| `C2_EVENT_INDEX` / `C2_MENTION_WORTH` / `C2_BM25_HYBRID` / `C2_BM25_MAXPTS` | event time index defaults `on` (`=0` fallback; reorder sub-gate off); active-mention worth gate defaults on (`=0` fallback); BM25 defaults `off`, cap 2000 (1001–2000 uses large-library conservative mode; enable with `=on`) |
| `C2_PANEL_ACTIONS` / `C2_IDENTITY_INJECT` / `C2_INSTALL_SAMPLES` | panel writes / identity block / sample seas on first install |
| `C2_AUTO_PROBES` / `C2_DIALOG` / `C2_PROMISE` / `C2_AUTO_BOOTSTRAP` | auto probes / dialog / promise reminders / auto-migration |
| `C2_NORECORD_MIN` / `C2_BACKUP_KEEP_DAYS` / `C2_BACKUP_KEEP_RECENT` | no-record minutes / backup retention |
| `C2_SELF_GAP_MS` / `C2_IDENTITY_GAP_MS` / `C2_PERSONA_GAP_MS` / `C2_WRITERS` / `C2_WANTS` | auto-writer throttles and switches |

## What you can say

Once installed, no need to say "check Shihai":

- "Remember: I promised to send the first contract batch before Friday." — auto-write/extraction; promise + date.
- "Did I ever say anything about quitting smoking?" "What did he promise me?" "When did we first talk about…" — auto recall + temporal layer + promise/relation ledgers.
- "Don't bring up appendicitis again." — natural-language topic mute; receipt says mute ≠ delete; restore from "muted N".
- "Don't record this window." "You can record now." — per-window pause; panel "pause this sea 30 minutes".
- "Bring #102 back." "Pin #102 to the evening of Nov 3." "That's wrong, fix it." — unarchive, event time, correction/review.
- "Export my memories as text." "Import this export into a new sea." — `.md` export / new-sea import.
- "Show me what this turn used and why." — "This turn" ledger and hit reasons.
- "Switch quality to low." — save tokens; `high` default, `max` one extra hop.
- Without DSH: point Claude Desktop / Cursor at MCP or `http://127.0.0.1:4936/v1`.

## Install and first 10 minutes

Install DSH, then add Shihai:

```
dsh plugin --profile desktop add dsh-consciousness2
```

If `dsh` is not on PATH, use the desktop CLI:

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add dsh-consciousness2
```

**Fully quit DSH** (not a page refresh, not just closing the window) and reopen; a gold "识" icon means it is loaded.

> **0.8.0 is released**: the command above installs 0.8.0; for offline install use the bundled `dsh-consciousness2-0.8.0.tgz` (see [INSTALL.md](INSTALL.md)). Existing 0.7.x upgrades: first start backs up the old root by whitelist to `~/.dsh/consciousness-backups/auto-migrate-<time>/`, then migrates to `~/.dsh/consciousness`; old root kept, rollback possible.

**New users start blank**: `main` sea created automatically, 0 memories, empty identity, empty bindings; sample seas off by default (`C2_INSTALL_SAMPLES=1` or `/sea-demo/`). No author data in the package.

**10-minute check**:

1. Gold "识" in the sidebar; open `/consciousness` to see the orb and five-page nav.
2. Tell them one real thing; check the new card in the panel; see whether they recall it next turn.
3. Ask "what did I say about…"; inspect cards, quotes, dates and answer policy.
4. Say "don't bring up X" / "don't record this window"; verify "muted N" / pause state; restore.
5. Open `/consciousness/star`, memory library, archive, story line; find import/export/backup in panel and CLI.
6. Run `node scripts/doctor.mjs` and `node scripts/verify-live.mjs` for checks and read-only acceptance.

### Names and packages

- Product: **Shihai (识海)**
- npm package: **`dsh-consciousness2`** (install this); `dsh-consciousness@0.7.0` is a forwarding package
- Repo: `dsh-consciousness`; standalone MCP package: `shihai-mcp`; companion identity plugin: `shitai-dsh`

### Data locations

```
~/.dsh/consciousness/seas/<sea>/data.json     cards
~/.dsh/consciousness/seas/<sea>/raw/          raw dialogue flow
~/.dsh/consciousness/seas/<sea>/mute.json     mute table
~/.dsh/consciousness/identity/                main identity (others: seas/<sea>/identity/)
~/.dsh/consciousness/state/                   bindings / thresholds / lifecycle / proposals
~/.dsh/consciousness/ledger/conservation.jsonl  three-conservation runtime ledger
~/.dsh/consciousness/backups/                 pre-write backups
```

Atomic replacement, per-sea lock, pre-write backup; full-tree backup/restore, sea migration, export/import via CLI and panel. Restore supports AES-256-GCM.

### Update and rollback

```
dsh plugin --profile desktop update dsh-consciousness2
```

No reinstall, no config reset, no memory loss; **fully quit DSH and reopen** after updating. Migration/upgrade/rollback steps: [INSTALL.md](INSTALL.md); `rollback-drill` for rehearsal.

## Benchmarks and verification

### Public benchmarks (retrieval-only)

| Benchmark | Result |
|---|---|
| LoCoMo-200 (pre-registered frozen subset) | evidence recall@5 **76.1%** (v1 45.3 → v2 51.1 → v3 76.1); hit@5 84.0%; hit@10 85.5%; empty 0 |
| LongMemEval-S-100 | plain gold-in-pool **99/99**; full recall@5 **92.5%** |

### Self-built T2 Chinese retrieval

| Size | top1 | top3 | top5 | top20 | misses |
|---|---|---|---|---|---|
| 3,371 | **90.0** | 94.5 | 96.5 | 98.5 | 3 |
| 1,500 | **92.0** | 96.0 | 97.5 | 98.0 | 4 |
| 10,000 | 84.5 | 92.5 | 93.5 | 96.5 | 7 |
| 50,000 (synthetic 30 questions, current `memory_search`) | **76.7** | — | 90.0 | 100 | — |

50k hot search p50 **68.1ms** / p95 **75.5ms**; cold first query 2.59s; RSS peak 1.14GB.

### Target recall, stability and end-to-end

- hard32: hit@1 **22/28**, hit@10 **28/28**, coverage 63/69; same protocol on 0.7.7: 13/28 and 19/28.
- real100: display match with frozen baseline **95/100** (5 diffs, all recorded).
- Internal end-to-end v1 (118 tasks / 14 categories): **118/118**; top1 62/72 (86.1%); top5 72/72 (100%).
- Same-protocol 0.7.7 → current: hard32 hit@10 19/28 → 28/28 (**1.47×**); hit@1 13/28 → 22/28 (**1.69×**); real100 78/100 → 95/100 (**1.22×**).

### 0.7.7 → 0.8.0 (same protocol)

| Item | 0.7.7 | Now | Change |
|---|---|---|---|
| hard32 hit@1 | 13/28 | **22/28** | 1.69× |
| hard32 hit@10 | 19/28 | **28/28** | 1.47× |
| real100 | 78/100 | **95/100** | 1.22× |
| Auto-written cards | 0 (8 auto-extract runs, all n=0) | **enabled** (16 cards on 2026-12-27 live library; count varies) | 0→16 |
| Shitai | separate plugin | merged into this package, 8 `shitai_*` tools | one package |
| Mute / window no-record / sea pause | — | available; 20 rounds 0 injected / 0 retrieved / 0 fallback | 0→1 |
| Three conservations | offline checks | runtime ledger + write gates + alarms + offline doctor | checks→runtime |
| Panel / star map | legacy star map | five-page visual layer + star map kept; 61 FPS over 30 switches | 0→1 |
| Guards | — | 750 guard tests + 42 preflight items | thickened |

### Check it yourself

```powershell
node scripts/preflight.mjs                      # 42 items: conservation / auto-write / evidence / answer / injection / correction / forgetting / graph
node scripts/run-fusion-tests-guard.mjs         # 750 guard tests
node scripts/l1-guard.mjs --with-hard32         # hard32 / real100 L1 guard (sandbox)
node scripts/doctor.mjs                         # health check
node scripts/verify-live.mjs                    # read-only live acceptance
```

### Regressions and gates

- **384 test files**; `run-fusion-tests-guard` **750 guard tests**; `preflight` **42/42**; `QA` **10/10**; `inject-smoke` **15/15**.
- Domains: conservation/memory & emotion, evidence/quotes, assertions, corrections/conflicts, review propagation, promises/wants, gap ask, five-state answers, dates/bitemporal, old values, graph/multi-hop, English, injection hygiene, lifecycle, mount rollback, write gates, attribution, source class, true-delete audit/verify, sidecar coverage, log hashing, backup/restore, privacy, retrieval quality, tool contracts, stranger-HOME acceptance.
- Examples: `node scripts/preflight.mjs`, `node scripts/doctor.mjs`, `node scripts/l1-guard.mjs --with-hard32`, `node tests/conservation-mem.mjs`, `node tests/conservation-emo.mjs`, `node tests/ask-policy.mjs`, `node scripts/verify-live.mjs`.

> Protocol: measured on self-built and pre-registered frozen subsets. Different protocols and datasets are not mixed. LoCoMo/LME are retrieval-only; 50k uses a synthetic library, not T2-50k.

## Troubleshooting first

- **Nothing happens after install**: fully quit DSH and reopen; plugins load at process start, a page refresh is not enough.
- **They did not remember**: check This turn / audit; auto-write and auto-extract switches, `memory_add` errors, raw flow; `goal_round` / `system-reminder` auto messages are never stored as memory.
- **The right memory is not found**: check quality tier, mute/archive/quarantine, old values; `memory_search` supports `asOf` / `from` / `to` / `review`; use `doctor` and search-log.
- **Something shows that should not**: mute (restorable), archive (recoverable), quarantine (releasable) are three different states; see "muted N" / archive box / quarantine.
- **Worried deletion is incomplete**: `forget-audit` first; `forget-execute` produces a receipt; `forget-verify` rescans; the 6 host-level untouched items are listed in the receipt.
- **Data looks broken**: `doctor` → `backup-full` / `restore-full` → `rollback-drill`; pre-write backups live in `backups/`.
- **Upgrade or new machine**: follow [INSTALL.md](INSTALL.md); first start backs up the old root by whitelist.

## Scope and boundaries

**Good fit**: a local AI that should remember one person, a relationship, and a set of long-running projects; Chinese dialogue; quote evidence; promises and corrections; identity continuity; local data and retrieval; query/edit/mute/delete/export; multi-sea, multi-window, MCP/API.

**Not a fit**: multi-tenant cloud service, team permissions/compliance, pure document RAG, image/audio content memory, or "personality cloning". Shihai is a memory system: it remembers how you speak; it does not promise to become someone.

**Boundaries**: memory/retrieval are local by default, but the conversation itself, the host model, auto-extraction, auto-writers, `SHIHAI_UPSTREAM` reverse proxy, update checks and H45 QD opt-in follow their own network rules — see `docs/口径总账-2026-12-27.md` and `docs/离网边界-2026-12-27.md`. H45 QD is off by default; when on, it sends only the question, aliases and sub-queries — no memories/cards. Chinese-first; English/Japanese not specifically tuned. Images/audio content do not enter memory (file names do). Tested on DSH desktop web + Windows; other hosts/platforms via generic Node plugin.

## Docs

- [INSTALL.md](INSTALL.md): install, upgrade, data roots, rollback
- `docs/口径总账-2026-12-27.md`: metrics and wording rules
- `docs/离网边界-2026-12-27.md`: network boundaries
- Without DSH: see "Interfaces and CLI" in this README and [INSTALL.md](INSTALL.md)
- `docs/工具面-收窄-T-P2-12-20261231.md`, `docs/工具面-隐藏能力-20261228.md`: tool-surface and visibility rules
- `docs/真删除.md`, `docs/公开基准-*.md`, `docs/信任页-20261231.md`: bundled design/audit documents

## Update

```
dsh plugin --profile desktop update dsh-consciousness2
```

No reinstall, no config reset, no memory loss. After updating (or manually changing code), **fully quit DSH and reopen**; a browser refresh is not enough because plugins load at process start.

## Feedback

- GitHub Issues: <https://github.com/susu-the-heroine/dsh-consciousness/issues>
- QQ group: **300+ members**, 1134693158
- Companion plugin: `shitai-dsh` (`https://github.com/susu-the-heroine/shitai`) — Shihai remembers *what*; Shitai keeps *who*. Use both: neither forgetting nor drifting.

## License and name

PolyForm Noncommercial 1.0.0 (SPDX: `PolyForm-Noncommercial-1.0.0`), non-commercial use only; commercial/institutional use requires prior authorization. See [LICENSE](LICENSE).

**Name statement**: Shihai (识海) has been used by susu-the-heroine since November 2026; this repository and npm packages `dsh-consciousness2` and `shihai-mcp` are the original source of the software under that name.

**Author**: 苏苏侠 · [gitee.com/susu-the-heroine](https://gitee.com/susu-the-heroine) · [github.com/susu-the-heroine](https://github.com/susu-the-heroine)

## Thanks

This was not built in a vacuum. These people used it while it was still rough and sent the problems back raw — today's stability is partly theirs.

- **北夜归客（夜雨北归客）** — first beta tester; first feedback reported "mock silent" and a list 404.
- **秋霁.暮梧** — early beta, stayed through the whole flow.
- **果子狸** — early beta, every issue remembered.
- **一汐一月予一生** — early beta; long name, remembered.
