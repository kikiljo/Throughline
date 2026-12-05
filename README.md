# Throughline · 一线相续

让长时间工作的智能体在有限的上下文窗口里接着想、接着做。OpenClaw 自动压缩旧对话时，摘要可能记下「选了方案 B」，却遗漏「为什么放弃 A」。Throughline 让旧对话逐渐淡去。当一点残存的线索让模型重新说出那段理由，这句话就随正常回复追加到对话末尾，从这一刻重新开始遗忘。工作中反复用到的想法，就这样一直留在近处。

Keep a long-running agent’s train of thought within a finite context window. When OpenClaw compacts a conversation, a summary may keep “we chose B” and lose the reason for ruling out A. Throughline lets old exchanges fade into cues. If a cue helps the model voice the rationale again, that ordinary reply joins the tail of the conversation and starts aging from there. An idea that keeps coming up in the work stays close at hand.

## 安装与启用 · Install and enable

插件要求 OpenClaw 2026.11.10 或更高版本，以及 Node.js 24.16+（24.x）或 26.1+。若已取得打包文件，在它所在的目录执行下面的安装命令。该命令接受本地来源及插件声明的回想工具权限。

The plugin requires OpenClaw 2026.11.10 or later and Node.js 24.16+ (24.x) or 26.1+. If you have the packaged archive, run the following command in its directory. It accepts the local source and the plugin’s declared recall tool capability.

```shell
openclaw plugins install --force --accept-capabilities ./throughline-0.1.0.tgz
```

也可以从源码安装。在包含 `openclaw.plugin.json` 的目录执行以下命令，并保留该目录供 OpenClaw 加载。

To install from a source checkout, run these commands in the directory containing `openclaw.plugin.json` and keep it in place.

```shell
node --test
openclaw plugins install --link --force --accept-capabilities .
```

将以下设置合入现有的 `openclaw.json`。用希望启用的私密会话的**完整 session key** 替换示例值。默认列表为空。若配置了 `plugins.allow`，也将 `throughline` 加入原有列表。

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

已在隔离的 OpenClaw 2026.12.3 配置中验证本地链接安装及运行时加载。用本地模拟模型在同一会话连续跑七轮，每轮恰好一次模型请求，全程没有调用回想工具。第六、七轮发给模型的请求中都出现了较早对话的片段，同时保留了上一轮的正常回复。这个实验验证了上下文传递路径。具体模型能否从残片准确想起原意，需要另行评估。

Local linked installation and runtime loading were verified in an isolated OpenClaw 2026.12.3 profile. Seven consecutive turns against a local simulated model produced exactly seven model requests and zero recall tool calls. Requests six and seven contained both earlier excerpts and the previous ordinary reply. This exercise checks what reaches the model. Accurate reconstruction from those cues still needs evaluation with the chosen model and workload.

在启用的私密会话里，可先发「E17 用于分批上线」，下一轮请模型用 `throughline_recall` 查找 `E17`。要使用这个可选工具，OpenClaw 须为该轮提供记忆访问范围，工具策略也须允许调用。在 2026.12.3 的嵌入式运行环境中，这需要一个提供 `providerRuntime` 的原生记忆插件，以及宿主能验证聊天类型的会话。在默认 `memory-core` 配置下，上文的自动遗忘和上下文组装均可运行。未列入配置的会话沿用宿主传入的历史。

In an enabled private conversation, send a phrase such as “E17 is the staged rollout.” On the next turn, ask the model to look up `E17` with `throughline_recall`. For this optional tool, OpenClaw must provide a memory audience, and the tool policy must allow the call. The 2026.12.3 embedded runtime requires a selected native memory plugin with `providerRuntime` and a session whose chat type the host can verify. Automatic forgetting and context assembly work with the default `memory-core` configuration. Unlisted sessions use the history supplied by the host. [OpenClaw memory audiences](https://docs.openclaw.ai/plugins/sdk-overview/memory-and-context)

在单独的集成测试中，OpenClaw 为合成私聊提供了记忆访问范围。模拟模型调用一次 `throughline_recall` 查找 `Cedar`，下一次模型请求收到了匹配的历史片段。

In a separate integration check, OpenClaw supplied a memory audience for a synthetic direct conversation. The simulated model called `throughline_recall` once with `Cedar`, and its next request contained the matching historical fragment.

记忆按完整会话键和 `sessionId` 隔离。重置若保留这两者，主动回想仍可能找到重置前的片段。自动组装仅选取宿主当前提供的历史。换用新的 `sessionId` 会另起一份存储。

Throughline partitions memory by the exact session key and `sessionId`. When a reset preserves both, explicit recall can still find older fragments. Automatic assembly uses only history visible in the host’s current prefix. A new `sessionId` starts a separate store. [OpenClaw session identity and reset events](https://docs.openclaw.ai/reference/session-management-compaction/schema)

## 回想怎样接上当前任务 · How recall rejoins the conversation

```mermaid
flowchart TD
    accTitle: 自然回想与可选的查找 / Natural recollection and optional lookup
    accDescr: 旧片段勾起回想，模型在回复中重述，新的表达进入最近历史。 A fading cue can evoke a new formulation in the ordinary reply, which then becomes recent history.
    A["对话留下的片段<br/>A fading conversation fragment"] --> B["模型从线索想起旧事<br/>A cue brings an idea to mind"]
    B --> C["在正常回复中重新说出<br/>Voice it in the ordinary reply"]
    C --> D["新表达追加到上下文末尾<br/>New wording enters recent history"]
    D --> A
    B -.-> E["需要查找时可用 throughline_recall<br/>Optional lookup by a remembered word"]
    E --> F["命中片段随工具结果返回<br/>Matching fragments return as a tool result"]
    F --> C
    classDef stored fill:#e1f2ed,stroke:#286758,color:#163d33
    classDef turn fill:#eef0fb,stroke:#555389,color:#302e5b
    classDef recall fill:#fff0d4,stroke:#986624,color:#553a10
    class A,D stored
    class B,C turn
    class E,F recall
```

**为什么一点线索就有用？** 艾宾浩斯用「再学同样材料省下的时间」衡量记忆。即使一时背不出，过去学过仍可能让下一次学得更快。Throughline 借用了这个思路。上文可能只剩「E17 … 分批」，模型在回答时自然想起「上次要分阶段上线」，换个说法写出来也算一次新的表达。OpenClaw 照常追加回复，Throughline 在轮次提交时收下可见文字。原片段继续按自己的节奏淡去。

**Why can a small cue help?** Ebbinghaus measured memory by the time saved when relearning material. Something you cannot fully recite can still be easier to learn again. Throughline borrows that idea. Seeing “E17 … staged” might prompt the model to write “we wanted to roll it out in phases.” Even a paraphrase is a fresh mention. OpenClaw appends the reply as usual, and Throughline keeps its visible text when the turn commits. The older fragment continues to age. [Murre & Dros, *Replication and Analysis of Ebbinghaus’ Forgetting Curve*](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0120644)

这种自然回想随着正常生成就能发生，无需额外调用模型或工具。需要主动查找时，模型也可向 `throughline_recall` 提供记得的词。命中的残存原文作为工具结果追加到对话中，其来源片段的后续遗忘会放慢。

Natural recollection happens during ordinary generation, with no extra model or tool call. For a deliberate lookup, the model can also pass a remembered word to `throughline_recall`. Matching source fragments return at the conversation tail as a tool result, and their future decay slows.

**用什么计量遗忘？** 默认时钟计算模型新生成的输出 token。空闲一晚，时钟停在原处。连续运行多个工具的繁忙一轮，可以跨过多个衰减步。优先使用模型服务报告的输出用量，缺失时估算生成内容。用户输入、历史重放和召回结果都不推进这个时钟。也可以选择按实际经过的小时衰减。

**What advances forgetting?** The default clock counts newly generated model output tokens. An idle night leaves it still. A busy turn with several tool calls can cross several decay steps. The engine uses provider-reported output usage when available and estimates from generated content otherwise. User input, replayed history, and recalled tool results add no ticks. Elapsed hours are also available as a clock.

`plugins.entries.throughline.config` 中的参数 · Settings under `plugins.entries.throughline.config`

| 参数 · Setting | 默认 · Default | 含义 · Meaning |
| --- | --- | --- |
| `clock` | `"tokens"` | `tokens` 按生成量推进，`time` 按小时推进。Use generated output or elapsed hours. |
| `tokenInterval` | `4096` | 一个 token 衰减步的输出量。New output tokens per decay step in token mode. |
| `halfLife` | `8` | 基础半衰期，单位为衰减步。Base half-life in decay steps. |
| `historyBudget` | `16384` | 每次组装历史的目标上限，以估算 token 计。Target ceiling for assembled history, in estimated tokens. |
| `maxEntries` | `256` | 每个会话可保留的热记忆条目数。Maximum hot entries retained per session. |
| `maxStateBytes` | `1048576` | 热记忆快照的大小上限。Byte limit for the working-memory snapshot. |

按默认参数，一条从未被主动查找的记忆，其基础半衰期为 32,768 个新生成的 token（4,096 × 8）。半衰期描述片段的保留概率，不能保证某个词会保留。

With the defaults, the base half-life of a memory that has never been explicitly looked up is 32,768 newly generated tokens (4,096 × 8). A half-life describes segment survival probability. An individual word can disappear sooner.

## 何时能避开自动压缩 · When can a session avoid auto-compaction?

```mermaid
flowchart TD
    accTitle: 一次模型调用的历史预算 / History budget for one model call
    accDescr: 保住当前一轮，在余量内选择历史，超限交给宿主。 The active turn is preserved, history uses the remaining space, and overflow goes to the host.
    A["宿主给出的 token 预算<br/>Host token budget"] --> B["只分配部分预算给历史<br/>Set aside headroom"]
    B --> C["保留当前请求及工具调用链<br/>Keep the active request and tool chain"]
    C --> D["依余额保留近轮原文和旧片段<br/>Fit recent turns and older fragments"]
    D --> E["提交本次上下文<br/>Send this call’s context"]
    C -.-> F["当前一轮单独超限<br/>Active turn alone exceeds the budget"]
    F --> G["交由宿主恢复<br/>Host overflow recovery"]
    classDef budget fill:#e1f2ed,stroke:#286758,color:#163d33
    classDef call fill:#eef0fb,stroke:#555389,color:#302e5b
    classDef overflow fill:#fff0d4,stroke:#986624,color:#553a10
    class A,B budget
    class C,D,E call
    class F,G overflow
```

以下预算适用于实际采用引擎组装结果的运行方式，例如 OpenClaw 内嵌运行时。自己管理历史的外部 CLI 有各自的窗口策略。历史的目标预算是 `historyBudget`。若宿主提供预算，再取其 75% 与配置上限中的较小值。当前请求和相连的工具调用要完整保留，即使单轮已超出目标。空间足够时，最近四轮保留原文，更早的对话只取当前分支仍存的片段。读取历史本身不会刷新片段。

These budgets apply to runtimes that send the engine’s assembled messages, including OpenClaw’s embedded runtime. External CLIs that own their transcripts apply their own window policies. Assembly targets the smaller of `historyBudget` and 75% of the host budget when one is supplied. It keeps the active request and its tool chain intact, even if that turn exceeds the target. Space permitting, it keeps the last four turns verbatim and draws older excerpts from surviving fragments on the current branch. Reading the assembled history alone leaves a fragment’s age unchanged. [OpenClaw runtime capabilities](https://docs.openclaw.ai/concepts/context-engine)

**零次自动压缩是一个有条件、可测量的目标。** 遗忘速率决定还有多少旧线索可找。每次请求的实际大小才决定是否触及宿主阈值。只要每一轮的系统提示、工具定义、当前工作、保留历史和回复预留量加起来都在阈值以内，会话长度本身就不必触发压缩。一条过大的工具结果、模型计数差异或运行时自己的压缩策略都可能打破这个条件。

**Zero automatic compactions is a conditional, measurable goal.** Decay controls how many old cues remain available. The actual request size determines whether it reaches the host’s threshold. If instructions, tool definitions, active work, retained history and reply headroom fit on every call, session length alone need never force compaction. One oversized tool result, a difference in token accounting, or a runtime’s own compaction policy can break that condition.

验证一个模型的配置时，可在同一会话运行有代表性的长任务，比较前后的 `/status` 压缩次数，并检查智能体能否找回早先决策的理由。记录模型、上下文窗口、最大工具结果和负载范围，这样「这次一直没有触发」才可复现。

To evaluate a model configuration, run a representative long task in one session. Compare the compaction count in `/status` before and after, and check whether the agent can recover an early decision’s rationale. Record the model, window size, largest tool result and workload so another run can reproduce the observation. [OpenClaw compaction](https://docs.openclaw.ai/concepts/compaction)

## 把值得核对的记忆落盘 · Give durable memories a source

例如，决定「E17 只发到 staging，等负责人签字再上生产」时，让已有的笔记工具把决定和来源写入项目记录。经过很多轮工作，热记忆也许只剩「E17 … 生产」。它足以提示模型去哪里查。完整条件要从原记录读回。模型自己补出的细节仍然只是推断，尤其是可能淡去的「只」「未」和人名。

Suppose the team decides “E17 goes to staging only, pending sign-off for production.” Have your existing note-taking workflow record the decision and its source. Many turns later, “E17 … production” may be all the hot memory retains. That cue can lead the agent back to the note for the full condition. Details filled in by the model remain inferences, especially when a qualifier, a negation, or a name has faded.

热记忆片段保存在本地 OpenClaw 状态目录下的 SQLite 数据库中，按会话隔离。文件含明文。每个已处理轮次还留一条 SHA-256 回执，用来避免重复处理。回执会随轮数增加，单独于快照大小限制。

Working fragments live in per-session SQLite storage under the local OpenClaw state directory. The files contain plaintext. Each committed turn also leaves a SHA-256 receipt to prevent reprocessing. Receipts grow with the number of turns and are stored outside the snapshot limit.

## 独立状态引擎 · Standalone state engine

原有 `state.mjs` 接口仍可单独使用。建一个专用目录，在 `control.json` 中写入 `{"private_sessions":["demo:local"],"forget_scale":1.25}`，再从自己的程序调用下列接口。这个引擎沿用每小时衰减的 v1 状态格式。

Existing integrations can continue importing `state.mjs`. Create a dedicated directory, put `{"private_sessions":["demo:local"],"forget_scale":1.25}` in its `control.json`, and call the functions below. This engine keeps its hourly v1 state format.

| API | 用途 · Purpose |
| --- | --- |
| `seedState(dir, entries)` | 首次建库。Initialize once with admitted entries. |
| `advanceState(dir, entries)` | 存入新条目并应用衰减。Ingest new entries and persist decay. |
| `previewState(dir)` | 预览当前剩余片段。Preview surviving text without writing. |

每个条目含 `id`、ISO 时间戳 `ts`、`session`、`role`（`user` 或 `assistant`）和 `text`。每个状态目录只用一个写入进程。状态文件含明文对话片段，应存放在私有目录中。校验和用于发现文件损坏。逐步遗忘不能代替安全擦除。

Each entry has an `id`, ISO timestamp `ts`, `session`, `role` (`user` or `assistant`), and `text`. Use one writer per state directory. State files contain plaintext conversation fragments and belong in a private directory. Checksums detect file corruption. Use a separate secure-erasure process if you need one.
