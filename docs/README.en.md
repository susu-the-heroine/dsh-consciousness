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
| Fully offline | No network, no key, no account. Model and runtime ship with the package |
| Own embedding model | Distilled dual-tower, int8 quantized, 98.9 MB. Not bge, not OpenAI embeddings |
| Hybrid retrieval | Semantic + lexical + entity candidates, sentence-level rerank, top-5 with source quotes and dates |
| Decays like memory | Unused items sink over time; rules and promises do not. Recoverable, never deleted |
| Two interfaces | MCP server, and an OpenAI-compatible endpoint on `127.0.0.1:4936` |
| Zero dependencies | Pure Node. No Python, no vector DB, no service to babysit |

23 memory tools, a clickable memory graph, atomic writes with backup.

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
