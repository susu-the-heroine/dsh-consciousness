# Shihai — offline long-term memory for AI clients

**Your AI forgets everything between sessions. Shihai gives it a memory that lives on your machine — no cloud, no API keys, no account.**

An MCP server plus an OpenAI-compatible endpoint, backed by a vector model that ships inside the package. Runs on Node alone: no Python, no vector database, no daemon to keep alive.

If your agents run where data is not allowed to leave — a hospital intranet, a bank workstation, an air-gapped lab — this is the memory layer that actually fits.

## The problem

Every new chat starts from zero. Decisions you made last month, constraints you explained twice, the reason you abandoned approach A: gone.

Hosted memory products solve that by uploading your history. Which works until it does not — the machines that need memory most are the ones that cannot connect.

## What it does

| | |
|---|---|
| Unplug the cable | No key, no account, nothing phoned home. Model and runtime ride inside the package; first boot works offline |
| We trained the model | 98.9 MB int8 dual-tower. Not bge, not OpenAI embeddings. bge alone is 2.3 GB — the entire Shihai package is 142 MB |
| Three-way recall | Semantic, lexical and entity candidates, reranked at sentence level. You get five memories with source quotes and dates, not a wall of cosine scores |
| Forgets on purpose | Unused memories sink on a curve; rules and promises do not. Sunk ones are recoverable, never deleted |
| Zero dependencies | Pure Node. No Python, no vector DB, no service to babysit |
| Two interfaces | MCP, plus an OpenAI-compatible endpoint on `127.0.0.1:4936`. Works without DSH |

The difference in one line: **every other memory layer asks you to hand your data over. Shihai never planned to leave the machine.**

23 memory tools, a clickable memory graph, atomic writes with backup.

## A memory layer, not a retrieval layer

Most memory addons store vectors. Shihai stores **entries** — each with a date, the original words, an emotional reading, a strength, and who it was about.

- What you said in anger, what slipped out at 2am, the sentence you never finished three months ago: all of it kept verbatim, with dates.
- Eight emotional dimensions, a mood curve, and time-since-recalled all feed the ranking. It knows which item is heavy. "What I ate" and "my father died" do not sit at the same weight.
- Promise cards: who owed whom what, and whether it was kept. They stay open until resolved.
- A thought pool: anything it writes down is permanent — deletable, never editable.
- The graph holds at most 300 nodes, chosen by recall weight. Click one and you are back on that day.
- The same thing showing up across different days consolidates into something it knows, not something you taught it.

It remembers a person, not a list of rows.

## Benchmark

Self-built Chinese retrieval benchmark (T2Ranking-derived), same machine, same protocol, 2026-11-30:

| Corpus | top1 | top5 | top10 | top20 | misses in top-20 |
|---|---|---|---|---|---|
| 3,371 | **89.0** | 96.0 | 96.0 | 98.0 | 4 |
| 10,000 | **82.0** | 90.5 | 94.0 | 95.5 | 9 |
| 1,500 | **92.0** | 96.0 | 97.0 | 97.5 | 5 |

Baseline: bge single-tower scores 88.5 top1 on the same 3,371-item set. Shihai fuses two of its own models by rank and lands at 89.0, in a 142 MB package.

Reproduce: `node scripts/eval-t2-sizes.mjs --size=3371`

## Install

Standalone, for any MCP client (Claude Desktop, Cursor, custom agents):

```
npm i -g shihai-mcp
```

Point the client at `shihai mcp`. For OpenAI-compatible clients, use the local endpoint after the first run.

As a DeepSeek Harness plugin (DSH is a desktop AI client; Shihai is its memory layer):

```
dsh plugin --profile desktop add dsh-consciousness2
```

No Python, no network at runtime. Everything the model needs is in the package.

## Names

- Product: **Shihai** (识海)
- Standalone npm package: **`shihai-mcp`**
- DSH plugin package: **`dsh-consciousness2`**
- Repository: `dsh-consciousness`

The older `dsh-consciousness` package is a redirect stub — installing it pulls the current package.

## Status

Early. One developer, one month, 13 releases, 8,000+ installs. Retrieval quality is measured rather than claimed: the numbers above are reproducible with the command given. Interfaces are not guaranteed stable across minor versions yet.

## Feedback

Open an [issue](https://github.com/susu-the-heroine/dsh-consciousness/issues). A question answered in public is worth more than a private thank-you.
