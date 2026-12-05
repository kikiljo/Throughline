# 一线相续 · 中文指南

[项目简介](README.md) · [English](README.en.md)

## 安装与启用

插件要求 OpenClaw 2026.11.10 或更高版本，以及 Node.js 24.16+（24.x）或 26.1+。若已取得打包文件，在它所在的目录执行下面的安装命令。该命令接受本地来源及插件声明的回想工具权限。

```shell
openclaw plugins install --force --accept-capabilities ./throughline-0.1.0.tgz
```

也可以从源码安装。在包含 `openclaw.plugin.json` 的目录执行以下命令，并保留该目录供 OpenClaw 加载。

```shell
node --test
openclaw plugins install --link --force --accept-capabilities .
```

将以下设置合入现有的 `openclaw.json`。用希望启用的私密会话的**完整 session key** 替换示例值。默认列表为空。若配置了 `plugins.allow`，也将 `throughline` 加入原有列表。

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

在启用的私密会话里，可先发「E17 用于分批上线」，下一轮请模型用 `throughline_recall` 查找 `E17`。要使用这个可选工具，OpenClaw 须为该轮提供记忆访问范围，工具策略也须允许调用。在 2026.12.3 的嵌入式运行环境中，这需要一个提供 `providerRuntime` 的原生记忆插件，以及宿主能验证聊天类型的会话。在默认 `memory-core` 配置下，上文的自动遗忘和上下文组装均可运行。未列入配置的会话沿用宿主传入的历史。[OpenClaw 的记忆访问范围](https://docs.openclaw.ai/plugins/sdk-overview/memory-and-context)

在单独的集成测试中，OpenClaw 为合成私聊提供了记忆访问范围。模拟模型调用一次 `throughline_recall` 查找 `Cedar`，下一次模型请求收到了匹配的历史片段。

记忆按完整会话键和 `sessionId` 隔离。重置若保留这两者，主动回想仍可能找到重置前的片段。自动组装仅选取宿主当前提供的历史。换用新的 `sessionId` 会另起一份存储。[OpenClaw 会话标识与重置](https://docs.openclaw.ai/reference/session-management-compaction/schema)

## 回想怎样接上当前任务

旧对话缺了几个词，模型仍可能根据留下的线索和手头的任务补出原意。只要模型在正常回复里再次用到这条信息，OpenClaw 就会把它随回复追加到上下文末尾，供下一轮使用。原片段继续淡去。工作中反复用到的理由会一次次回到近期上下文，很少再提的细节则逐渐淡出。这个过程无需额外调用模型或回想工具。

例如，摘要可能记下「选了 B」，却遗漏「为什么放弃 A」。如果旧对话还留下「A … 全站停机」和「B … 分批」，模型就可能在升级计划里写出「用 B 分批升级，避免全站停机」。下一轮可以直接沿用这句话。至于 A 究竟要停机多久，仍需核对原始记录。也可以把记得的词交给 `throughline_recall`，命中的原文片段会作为工具结果追加到对话中，其后续遗忘也会放慢。

艾宾浩斯用重学同一组音节时省下的时间来观察记忆。受这个实验启发，Throughline 给较早的对话留下一些线索，供模型下次需要时接上原意。对正在进行的工作，Throughline 优先带入最近几轮的原文，预算允许时最多四轮，以保留当前任务的措辞和约束。[艾宾浩斯原始实验，第七章](https://psychclassics.yorku.ca/Ebbinghaus/memory7.htm) · [Murre 与 Dros 的复现实验](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0120644)

![120 根细柱从新到旧显示局部 token 留存率。右图的圆点表示艾宾浩斯从约 20 分钟到第 6 天的六个实测均值，菱形表示 Finkenbinder 从半小时到第 3 天的十一个实测均值。](assets/forgetting-comparison.png)

左图取自动画末帧，最新的 20 个 token 全部保留。120 根柱从新到旧排列，柱高取该位置与两侧各最多 15 个 token 的加权留存率。权重随距离线性递减，两端只计入实际存在的位置。

右图用线性时间轴展示首周，每个小刻度为 6 小时。每个标记都是一个实际测试时距的平均重学节省率。圆点来自艾宾浩斯（1885），首周有六个时距，最晚测到第 6 天。菱形来自 Finkenbinder（1913），在半小时至 72 小时之间测了十一个时距。两项实验的学习条件不同，各自的连线到图中最后一个实测点为止。Finkenbinder 的原表报告平均忘却百分比，用 100% 减去该值即可换算为节省率。[图中数据（CSV）](assets/relearning-savings.csv) · [Finkenbinder 原论文](https://doi.org/10.2307/1413271) · [Pyle 汇录的数据，表 17](https://upload.wikimedia.org/wikipedia/commons/5/52/The_psychology_of_learning%3B_an_advance_text_in_educational_psychology_%28IA_psycholgyoflear00pyle%29.pdf#page=146)

**用什么计量遗忘？** 默认时钟计算模型新生成的输出 token。空闲一晚，时钟停在原处。连续运行多个工具的繁忙一轮，可以跨过多个衰减步。优先使用模型服务报告的输出用量，缺失时估算生成内容。用户输入、历史重放和召回结果都不推进这个时钟。也可以选择按实际经过的小时衰减。

`plugins.entries.throughline.config` 中的参数

| 参数 | 默认值 | 含义 |
| --- | --- | --- |
| `clock` | `"tokens"` | `tokens` 按生成量推进，`time` 按小时推进。 |
| `tokenInterval` | `4096` | 一个 token 衰减步的输出量。 |
| `halfLife` | token 模式 `0.75`，时间模式 `8` | 未经回想工具强化的词段的基础半衰期，单位为衰减步。 |
| `historyBudget` | `16384` | 每次组装历史的目标上限，以估算 token 计。 |
| `maxEntries` | `256` | 每个会话可保留的热记忆条目数。 |
| `maxStateBytes` | `1048576` | 热记忆快照的大小上限。 |

token 模式每生成 4,096 个 token 才衰减一次。默认半衰期为 3,072 个输出 token（0.75 步），因此第一次衰减时每个未强化词段约有 40% 的概率留下。时间模式默认仍为 8 小时。升级时，已有快照中尚存的词段也按所选速率计算。如要沿用旧版 token 模式的速率，可显式设置 `"halfLife": 8`。

### 怎样让残片自然装进窗口

选默认值时，我们关注的是最近四轮原文带入后，**剩余的旧片段还有多少轮能全部装下**。下面使用同一组合成对话，每轮写入一条用户消息和一条助手回复，预算为 16,384 个估算 token。表中的 `r` 是每个报告的输出 token 对应多少新增正文，正文按 UTF-8 字节数除以 2 估算。预热 192 轮后，逐轮比对存储中旧片段的来源 ID、全文与实际送出的引文。少带一条或再剪短一次，都算这一轮截断。

| 输出 token 半衰期 | 每轮输出 token | r | 发生截断的轮数 |
| ---: | ---: | ---: | ---: |
| 32,768（旧默认） | 512 | ≈1 | 64 / 64 |
| 约 7,000 | 512 | ≈1 | 64 / 64 |
| 3,072（新默认） | 512 | ≈1 | 0 / 64 |
| 3,072（新默认） | 512 | ≈2 | 64 / 64 |

在新默认、`r ≈ 1` 的这组，最近四轮占约 2,400 个估算 token，连同全部残存引文，峰值为 15,455。观测期内也没有触及快照的硬上限。从源码目录运行 `node bench-decay.mjs` 可复现。这是选取起始参数的合成基线。模型、用户消息长度和工具使用方式都会影响实际结果。

校准自己的负载时，先给最近原文、工具结果和引文包装留出空间。若剩余的正文预算为 `B`，写入近似匀速且没有主动强化，连续衰减下的半衰期起点是 `H ≈ ln(2) × B / r`。实际按步长 `Δ` 衰减，下次衰减前的裸正文峰值约为 `r × Δ / (1 − 2^(−Δ/H))`。短轮会产生更多来源标记，词间的 `[…]` 也占预算。最终应以完整引文能否装下、任务所需的旧线索能否留下来选参数。硬上限仍负责兜底。即使一次也没截断，跨步衰减仍会改动引文前缀，缓存命中率需通过模型服务另测。

## 何时能避开自动压缩

以下预算适用于实际采用引擎组装结果的运行方式，例如 OpenClaw 内嵌运行时。自己管理历史的外部 CLI 有各自的窗口策略。历史的目标预算是 `historyBudget`。若宿主提供预算，再取其 75% 与配置上限中的较小值。当前请求和相连的工具调用要完整保留，即使单轮已超出目标。空间足够时，最近四轮保留原文，更早的对话只取当前分支仍存的片段。读取历史本身不会刷新片段。[OpenClaw 上下文引擎](https://docs.openclaw.ai/concepts/context-engine)

**零次自动压缩是一个有条件、可测量的目标。** 遗忘速率决定还有多少旧线索可找。每次请求的实际大小才决定是否触及宿主阈值。只要每一轮的系统提示、工具定义、当前工作、保留历史和回复预留量加起来都在阈值以内，会话长度本身就不必触发压缩。一条过大的工具结果、模型计数差异或运行时自己的压缩策略都可能打破这个条件。

验证一个模型的配置时，可在同一会话运行有代表性的长任务，比较前后的 `/status` 压缩次数，并检查智能体能否找回早先决策的理由。记录模型、上下文窗口、最大工具结果和负载范围，这样「这次一直没有触发」才可复现。[OpenClaw 自动压缩](https://docs.openclaw.ai/concepts/compaction)

## 把值得核对的记忆落盘

例如，决定「E17 只发到 staging，等负责人签字再上生产」时，让已有的笔记工具把决定和来源写入项目记录。经过很多轮工作，热记忆也许只剩「E17 … 生产」。它足以提示模型去哪里查。完整条件要从原记录读回。模型自己补出的细节仍然只是推断，尤其是可能淡去的「只」「未」和人名。

热记忆片段保存在本地 OpenClaw 状态目录下的 SQLite 数据库中，按会话隔离。文件含明文。每个已处理轮次还留一条 SHA-256 回执，用来避免重复处理。回执会随轮数增加，单独于快照大小限制。

## 独立状态引擎

原有 `state.mjs` 接口仍可单独使用。建一个专用目录，在 `control.json` 中写入 `{"private_sessions":["demo:local"],"forget_scale":1.25}`，再从自己的程序调用下列接口。这个引擎沿用每小时衰减的 v1 状态格式。

| API | 用途 |
| --- | --- |
| `seedState(dir, entries)` | 首次建库。 |
| `advanceState(dir, entries)` | 存入新条目并应用衰减。 |
| `previewState(dir)` | 预览当前剩余片段。 |

每个条目含 `id`、ISO 时间戳 `ts`、`session`、`role`（`user` 或 `assistant`）和 `text`。每个状态目录只用一个写入进程。状态文件含明文对话片段，应存放在私有目录中。校验和用于发现文件损坏。逐步遗忘不能代替安全擦除。

## OpenClaw 与许可证

Throughline 通过 OpenClaw 的插件 SDK 注册上下文引擎和回想工具。[OpenClaw 官方仓库](https://github.com/openclaw/openclaw)

本项目采用 [MIT 许可证](LICENSE)，版权归 Jianjun Ou（2026）所有。
