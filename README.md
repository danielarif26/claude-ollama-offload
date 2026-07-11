# claude-ollama-offload

**Your idle GPU answers before Claude does.**

A tiny [Claude Code](https://claude.com/claude-code) hook that detects mechanical prompts — *summarize this, classify these, convert to JSON, extract the emails, proofread this* — and pre-computes them on your **local Ollama model** before Claude even starts thinking. Claude reviews the local draft and hands it over instead of generating it token-by-token on your paid plan.

**Grunt work → your GPU. Judgment → Claude. Tokens → saved.**

```
You:    summarize: <500 words of meeting notes>

        ⚡ qwen3.5:4b drafts it locally in ~2s, injected as context

Claude: <reviews draft → delivers it>   ← ~50 output tokens instead of ~200+
```

## Why this works

Claude Code hooks can inject context before Claude sees your prompt. This hook classifies your prompt in **zero LLM calls** (pure regex, conservative on purpose), and when it's safe grunt work, asks your local model for a draft. Claude gets the draft with one instruction: *verify it — deliver if good, discard and redo if not.*

**Claude keeps the quality gate.** A bad local draft costs you nothing — Claude throws it away and answers itself. A good one costs you a fraction of the output tokens.

## What gets offloaded (and what never does)

| ✅ Offloaded (inline text only) | ❌ Never offloaded |
|---|---|
| `summarize: <text>` | anything mentioning files or paths |
| `classify these: <items>` | anything mentioning code, repos, bugs, tests |
| `convert this into json/csv/yaml/table: <data>` | anything with URLs (needs fetching) |
| `extract the emails/names/dates from: <text>` | anything with @-mentions |
| `proofread: <text>` | questions, reasoning, debugging, writing that matters |

Three more guarantees:

- **Warm-hit only** — if the model isn't already loaded, your prompt is *never* stalled by a 10-30s model load. The hook skips instantly and warms the model in the background, so the *next* mechanical prompt hits fast.
- **Fail-open** — Ollama down, busy, or slow? Silent skip. Claude Code behaves exactly as if this hook didn't exist.
- **Hard timeout** — the draft attempt is capped (10s default); the hook kills itself rather than hold your prompt hostage.

## Install

Requires: Node 18+, [Ollama](https://ollama.com), Claude Code.

```bash
git clone https://github.com/danielarif26/claude-ollama-offload
cd claude-ollama-offload
./install.sh
```

That's it. Open a new Claude Code session and paste a long paragraph after `summarize:`.

## Real output

Tested on a 16GB MacBook running qwen3.5:4b:

```
[LOCAL-OFFLOAD] Task class "classify" pre-computed by local model qwen3.5:4b in 1655ms
--- LOCAL DRAFT START ---
1) High   ← payment page down
2) Low    ← footer typo
3) Medium ← delayed reset emails
4) High   ← cross-account data leak
5) Low    ← dark mode toggle
--- LOCAL DRAFT END ---
```

Claude verified and delivered. Output tokens spent on generation: **zero**.

## Config

Everything is an env var — no config file.

| Variable | Default | What |
|---|---|---|
| `LOCAL_OFFLOAD` | `on` | set `off` to disable |
| `LOCAL_OFFLOAD_MODEL` | `qwen3.5:4b` | any small instruct model you've pulled |
| `LOCAL_OFFLOAD_TIMEOUT_MS` | `10000` | draft time cap |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | remote Ollama works too |

Audit every offload: `tail -f ~/.claude/local-offload.log` (jsonl — class, latency, draft size, skip reasons).

## FAQ

**Doesn't a 4B model give worse answers?**
It drafts; Claude decides. Flawed drafts are discarded — you only ever receive output Claude signed off on. And the offloaded classes (reformat, extract, classify, summarize inline text) are exactly what small models are reliably good at.

**Why regex classification instead of a classifier model?**
A classifier call would cost latency on *every* prompt. Regex costs microseconds, and being conservative means false negatives (missed savings) instead of false positives (wrong offloads). Right tradeoff.

**Does this send my prompts anywhere?**
Only to your own Ollama at localhost (or wherever `OLLAMA_BASE_URL` points). Nothing else.

**Works with subscription (Pro/Max) plans?**
Yes — it's a hook, not a proxy. No API rerouting, no auth games.

**Uninstall?**
`./uninstall.sh` — removes the hook and its registration, restores nothing else.

## How it fits your stack

This is deliberately the *smallest possible* version of the idea: one file, one hook, zero dependencies. If you want the full version — 3-tier routing (local → cheap API → premium), quota windows, hallucination verification — this pairs well with a tiered router; the hook's classifier and the router's tiers use the same philosophy: **route before you reason.**

## License

MIT © S M Arifuzzaman
