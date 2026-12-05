# Throughline · 一线相续

**[English guide](README.en.md) · [中文使用指南](README.zh-CN.md)**

Throughline is an OpenClaw context engine designed to let an agent work continuously, ideally without ever triggering automatic compaction, so the user can pick up where they left off. This requires tuning decay to the workload and keeping each request, including room for the reply, below the compaction threshold.

Throughline 是一个为长期任务设计的 OpenClaw 上下文引擎，目标是让智能体在理想情况下持续工作，全程不触发自动压缩，保持用户自然对话和智能体记忆上下文的连贯性。引擎要求遗忘速率与实际负载匹配，每轮请求都能在压缩阈值以内为回复留足空间。

The design philosophy of Throughline can be easily adapted to other long-running agents and dialogue systems.

Throughline 的设计思路可以轻松移植到其他需要长期运行的智能体以及对话系统中。

Even when a few words are missing from an old exchange, the surviving cues and the task at hand can help the model piece together what was meant. When it restates an earlier decision or the reasoning behind it, OpenClaw appends that explanation along with the rest of the reply, where it starts fresh. The next turn can build on it. In this respect the agent’s working memory behaves a little like ours. Details it keeps referring to stay fresh, while those it seldom mentions gradually fade.

一段旧对话即使缺失部分token，先进的模型仍可能凭剩下的线索和手头的任务补出原意。模型针对不完整信息的回引会自然输出模型尝试补全的信息或理由，由于回复自动追加到上下文末尾，该补全信息因此可以继续以高记忆程度存在于上下文缓存中。模型的工作记忆因此可以类比人的记忆。反复提起的信息容易记住，久未用到的细节则逐渐淡去。

We think this approach can be applied directly to long-running personal AI assistants. When an assistant loses the thread less often, users spend less time explaining what they have already decided. That continuity could make a substantial difference in everyday use. The trade-off is that fading fragments change the prompt prefix and can cause more cache misses. Setting how many output tokens accumulate between decay steps controls how often decay changes the prefix.

我们认为，这种方法可以直接用于长期运行的 AI 个人助手。助手在长对话中得以减少甚至去除突然”断片“的时刻，用户也能减少从头交代来龙去脉的负担，从而显著改善对话体验。这种优化的代价是旧片段淡去时会改写提示前缀，可能提高缓存未命中率。但这类损失是可控的，因为可以按照一定密度离散化持续遗忘的频率。通过设定每生成多少个 token 才集中执行一次遗忘，可以控制这类前缀缓存未命中的频率。

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/context-window.png">
  <img src="assets/context-window.gif" alt="A strip of 120 tokens in generation order, sparse on the left, patchy in the middle and dense on the right. In the later stages, 50–58 tokens remain in a history budget of 60. 一条按生成顺序排列的 token 带，左端零星，中段疏密相间，右端密集。累计生成 120 个 token，后半程的历史占用在 50–58 / 60 之间波动。">
</picture>

[Open animation · 打开动图](assets/context-window.gif) · [View still · 查看静态图](assets/context-window.png)

## The idea from Ebbinghaus · 艾宾浩斯的启发

Ebbinghaus found that he could relearn a series of syllables in less time than it took him to learn them the first time. Throughline borrows the intuition that even an incomplete trace can help later. For work still in progress, it gives recent turns priority so the agent can use the exact terms it just agreed to. [Original experiment, Chapter VII](https://psychclassics.yorku.ca/Ebbinghaus/memory7.htm)

艾宾浩斯发现，隔了一段时间再学同一组音节，仍能省下一部分工夫。Throughline 借用的直觉是，记不全的内容仍可能对下一次有用。对还在进行的任务，设计上则优先保留最近几轮的原文，让模型能直接沿用刚刚说定的条件。[原始实验，第七章](https://psychclassics.yorku.ca/Ebbinghaus/memory7.htm)

![The left panel shows local token retention across 120 positions, newest to oldest. On the right, circles show Ebbinghaus’s mean relearning savings at six delays in the first week. Diamonds show Finkenbinder’s means at eleven delays in the first three days. 左图显示从新到旧 120 个位置的局部 token 留存率。右图中，圆点是艾宾浩斯在首周六个时距的平均重学节省率，菱形是 Finkenbinder 在前三天十一个时距的均值。](assets/forgetting-comparison.png)

[Chart data (CSV) · 图中数据](assets/relearning-savings.csv) · [Finkenbinder’s experiment (1913) · Finkenbinder 的实验](https://doi.org/10.2307/1413271)

---

[Installation and configuration in English](README.en.md#install-and-enable) · [中文安装与配置](README.zh-CN.md#安装与启用)

[OpenClaw host · 插件宿主](https://github.com/openclaw/openclaw) · [Context engine · 上下文引擎](https://docs.openclaw.ai/concepts/context-engine) · [MIT License · MIT 许可证](LICENSE)
