# Throughline user guide

[Project overview](README.md) · [简体中文](README.zh-CN.md)

## Install and enable

The plugin requires OpenClaw 2026.11.10 or later and Node.js 24.16+ (24.x) or 26.1+. If you have the packaged archive, run the following command in its directory. It accepts the local source and the plugin’s declared recall tool capability.

```shell
openclaw plugins install --force --accept-capabilities ./throughline-0.1.0.tgz
```

To install from a source checkout, run these commands in the directory containing `openclaw.plugin.json` and keep it in place.

```shell
node --test
openclaw plugins install --link --force --accept-capabilities .
```

Merge these settings into your existing `openclaw.json`. Replace the example with the **exact session key** of a private conversation you want to enable. The list starts empty. If you use `plugins.allow`, add `throughline` to that list as well.

```json
{
  "plugins": {
    "slots": { "contextEngine": "throughline" },
    "entries": {
      "throughline": {
        "enabled": true,
        "config": { "privateSessions": ["agent:main:example:direct:123"] }
      }
    }
  }
}
```

```shell
openclaw gateway restart
openclaw plugins inspect throughline --runtime --json
```

Local linked installation and runtime loading were verified in an isolated OpenClaw 2026.12.3 profile. Seven consecutive turns against a local simulated model produced exactly seven model requests and zero recall tool calls. Requests six and seven contained both earlier excerpts and the previous ordinary reply. This exercise checks what reaches the model. Accurate reconstruction from those cues still needs evaluation with the chosen model and workload.

In an enabled private conversation, send a phrase such as “E17 is the staged rollout.” On the next turn, ask the model to look up `E17` with `throughline_recall`. For this optional tool, OpenClaw must provide a memory audience, and the tool policy must allow the call. The 2026.12.3 embedded runtime requires a selected native memory plugin with `providerRuntime` and a session whose chat type the host can verify. Automatic forgetting and context assembly work with the default `memory-core` configuration. Unlisted sessions use the history supplied by the host. [OpenClaw memory audiences](https://docs.openclaw.ai/plugins/sdk-overview/memory-and-context)

In a separate integration check, OpenClaw supplied a memory audience for a synthetic direct conversation. The simulated model called `throughline_recall` once with `Cedar`, and its next request contained the matching historical fragment.

Throughline partitions memory by the exact session key and `sessionId`. When a reset preserves both, explicit recall can still find older fragments. Automatic assembly uses only history visible in the host’s current prefix. A new `sessionId` starts a separate store. [OpenClaw session identity and reset events](https://docs.openclaw.ai/reference/session-management-compaction/schema)

## How recall rejoins the conversation

When a few words are missing from an earlier exchange, the remaining cues and the task at hand may give the model enough to piece the idea back together. If the model uses that idea in its reply, OpenClaw appends the reply to the conversation as usual. The original fragment keeps fading. Each time the agent explains the same decision, the next turn has its rationale close at hand again. Details that rarely come up gradually fade. This takes no extra model or tool call.

A summary might record “we chose B” and leave out why the team ruled out A. Suppose the earlier exchange still contains “A … site-wide downtime” and “B … in batches.” While drafting the upgrade plan, the agent might write “Use B to upgrade in batches and keep the site online.” The next turn can work from that sentence. How long A would have taken the site offline is a detail to check against the original record. For an explicit lookup, the agent can pass a remembered term to `throughline_recall`. Matching source fragments return as a tool result and subsequently decay more slowly.

Ebbinghaus studied memory by measuring the time he saved when relearning the same syllables. Throughline borrows the intuition that even an incomplete trace can help the next time the material matters. For work in progress, Throughline gives priority to the exact wording of up to four recent turns as the budget permits, preserving the current task’s phrasing and constraints. [Ebbinghaus’s original experiment, Chapter VII](https://psychclassics.yorku.ca/Ebbinghaus/memory7.htm) · [Murre & Dros, *Replication and Analysis of Ebbinghaus’ Forgetting Curve*](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0120644)

![Local token retention across 120 positions, newest to oldest. On the right, circles show Ebbinghaus’s six measured means from about 20 minutes to day 6. Diamonds show Finkenbinder’s eleven measured means from half an hour to day 3.](assets/forgetting-comparison.png)

All 20 newest tokens survive in the animation’s final frame. The 120 bars on the left run from newest to oldest. Each shows local retention across that position and up to 15 neighbors on each side, with weights falling linearly with distance. At the edges, only available positions count.

The right panel shows the first week on a linear time axis with minor ticks every 6 hours. Each marker gives the mean relearning savings at a delay actually tested. Circles mark Ebbinghaus’s six delays within the first week (1885), ending on day 6. Diamonds mark Finkenbinder’s eleven delays from half an hour to 72 hours (1913). The two experiments used different learning conditions. Each line joins the observations from one experiment and ends at its last measurement in view. Finkenbinder’s savings are calculated by subtracting the reported mean percentage forgotten from 100%. [Chart data (CSV)](assets/relearning-savings.csv) · [Finkenbinder’s original paper](https://doi.org/10.2307/1413271) · [Pyle’s tabulation, Table 17](https://upload.wikimedia.org/wikipedia/commons/5/52/The_psychology_of_learning%3B_an_advance_text_in_educational_psychology_%28IA_psycholgyoflear00pyle%29.pdf#page=146)

**What advances forgetting?** The default clock counts newly generated model output tokens. An idle night leaves it still. A busy turn with several tool calls can cross several decay steps. The engine uses provider-reported output usage when available and estimates from generated content otherwise. User input, replayed history, and recalled tool results add no ticks. Elapsed hours are also available as a clock.

Settings under `plugins.entries.throughline.config`

| Setting | Default | Meaning |
| --- | --- | --- |
| `clock` | `"tokens"` | Use `tokens` for generated output or `time` for elapsed hours. |
| `tokenInterval` | `4096` | New output tokens per decay step in token mode. |
| `halfLife` | `0.75` in token mode, `8` in time mode | Base half-life of a segment before reinforcement by the recall tool, in decay steps. |
| `historyBudget` | `16384` | Target ceiling for assembled history, in estimated tokens. |
| `maxEntries` | `256` | Maximum hot entries retained per session. |
| `maxStateBytes` | `1048576` | Byte limit for the working-memory snapshot. |

In token mode, decay happens once per 4,096 generated tokens. The default half-life is 3,072 output tokens (0.75 steps), so an unreinforced segment has about a 40% chance of surviving its first decay step. Time mode still defaults to eight hours. Existing snapshots apply the selected rate to their surviving segments. Set `"halfLife": 8` to keep the previous token-mode rate.

### Sizing the history budget for surviving fragments

To choose a starting rate, we measured **how often all surviving excerpts fit alongside the last four verbatim turns**. Each synthetic turn contains one user message and one assistant reply. The history budget is 16,384 estimated tokens. Here `r` is the volume of incoming visible text per reported output token, estimating text tokens as UTF-8 bytes divided by two. After 192 warm-up turns, each request’s quotes are compared with every eligible stored fragment by source ID and exact text. A request counts as clipped if even one fragment is omitted or shortened further.

| Half-life in output tokens | Output tokens per turn | r | Requests clipped |
| ---: | ---: | ---: | ---: |
| 32,768 (previous default) | 512 | ≈1 | 64 / 64 |
| About 7,000 | 512 | ≈1 | 64 / 64 |
| 3,072 (new default) | 512 | ≈1 | 0 / 64 |
| 3,072 (new default) | 512 | ≈2 | 64 / 64 |

With the new default and `r ≈ 1`, the last four turns used about 2,400 estimated tokens. History including every surviving excerpt peaked at 15,455. No snapshot cap evicted a fragment during the observation period. Run `node bench-decay.mjs` from a source checkout to reproduce the synthetic baseline. Real workloads vary with the model, input lengths and tool use.

For your own workload, reserve space for verbatim turns, tool results and quote metadata. If `B` is the remaining text budget, a continuous-decay starting point under steady intake and no reinforcement is `H ≈ ln(2) × B / r`. With discrete steps of size `Δ`, the approximate raw-text peak just before decay is `r × Δ / (1 − 2^(−Δ/H))`. Short turns add more source records, and each `[…]` gap also costs tokens. Check both whether whole excerpts fit and whether the cues needed for the task survive. Hard limits still apply under pressure. Even a run with zero clipping can change the quoted prefix at a decay step. Cache hit rates require separate measurements from the provider.

## When can a session avoid auto-compaction?

These budgets apply to runtimes that send the engine’s assembled messages, including OpenClaw’s embedded runtime. External CLIs that own their transcripts apply their own window policies. Assembly targets the smaller of `historyBudget` and 75% of the host budget when one is supplied. It keeps the active request and its tool chain intact, even if that turn exceeds the target. Space permitting, it keeps the last four turns verbatim and draws older excerpts from surviving fragments on the current branch. Reading the assembled history alone leaves a fragment’s age unchanged. [OpenClaw runtime capabilities](https://docs.openclaw.ai/concepts/context-engine)

**Zero automatic compactions is a conditional, measurable goal.** Decay controls how many old cues remain available. The actual request size determines whether it reaches the host’s threshold. If instructions, tool definitions, active work, retained history and reply headroom fit on every call, session length alone need never force compaction. One oversized tool result, a difference in token accounting, or a runtime’s own compaction policy can break that condition.

To evaluate a model configuration, run a representative long task in one session. Compare the compaction count in `/status` before and after, and check whether the agent can recover an early decision’s rationale. Record the model, window size, largest tool result and workload so another run can reproduce the observation. [OpenClaw compaction](https://docs.openclaw.ai/concepts/compaction)

## Give durable memories a source

Suppose the team decides “E17 goes to staging only, pending sign-off for production.” Have your existing note-taking workflow record the decision and its source. Many turns later, “E17 … production” may be all the hot memory retains. That cue can lead the agent back to the note for the full condition. Details filled in by the model remain inferences, especially when a qualifier, a negation, or a name has faded.

Working fragments live in per-session SQLite storage under the local OpenClaw state directory. The files contain plaintext. Each committed turn also leaves a SHA-256 receipt to prevent reprocessing. Receipts grow with the number of turns and are stored outside the snapshot limit.

## Standalone state engine

Existing integrations can continue importing `state.mjs`. Create a dedicated directory, put `{"private_sessions":["demo:local"],"forget_scale":1.25}` in its `control.json`, and call the functions below. This engine keeps its hourly v1 state format.

| API | Purpose |
| --- | --- |
| `seedState(dir, entries)` | Initialize once with admitted entries. |
| `advanceState(dir, entries)` | Ingest new entries and persist decay. |
| `previewState(dir)` | Preview surviving text without writing. |

Each entry has an `id`, ISO timestamp `ts`, `session`, `role` (`user` or `assistant`), and `text`. Use one writer per state directory. State files contain plaintext conversation fragments and belong in a private directory. Checksums detect file corruption. Use a separate secure-erasure process if you need one.

## Host and license

Throughline is a context engine plugin for OpenClaw and uses its plugin SDK. [OpenClaw project](https://github.com/openclaw/openclaw) · [Context engine SDK](https://docs.openclaw.ai/concepts/context-engine)

Throughline is distributed under the [MIT License](LICENSE).
