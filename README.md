# Throughline · 一线相续

**[中文使用指南](README.zh-CN.md) · [English guide](README.en.md)**

Throughline 是一个 OpenClaw 上下文引擎，目标是让智能体在有限的窗口里持续工作，减少自动压缩对思路的打断。

Throughline is an OpenClaw context engine for long-running agents. It aims to keep the conversation within a finite window so the agent can carry on with fewer interruptions from automatic compaction.

一段旧对话即使缺了几个词，模型仍可能凭剩下的线索和手头的任务补出原意。当它在回复里再次说出某个决定的理由，这段理由就随回复自动追加到上下文末尾，下一轮还能接着用。工作中反复提起的信息就这样自然刷新，久未提及的细节则逐渐淡去。

Even when a few words are missing from an old exchange, the surviving cues and the task at hand can help the model piece together what was meant. When it explains an earlier decision again, OpenClaw appends that explanation along with the rest of the reply. The next turn can build on it. Details the agent keeps referring to stay fresh this way. Those it seldom mentions gradually fade.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/context-window.png">
  <img src="assets/context-window.gif" alt="一条按生成顺序排列的 token 带，左端零星，中段疏密相间，右端密集。累计生成 120 个 token，后半程的历史占用在 50–58 / 60 之间波动。 A strip of 120 tokens in generation order, sparse on the left, patchy in the middle and dense on the right. In the later stages, 50–58 tokens remain in a history budget of 60.">
</picture>

[打开动图 · Open animation](assets/context-window.gif) · [查看静态图 · View still](assets/context-window.png)

## 艾宾浩斯的启发 · The idea from Ebbinghaus

艾宾浩斯发现，隔了一段时间再学同一组音节，仍能省下一部分工夫。Throughline 借用的直觉是，记不全的内容仍可能对下一次有用。对还在进行的任务，设计上则优先保留最近几轮的原文，让模型能直接沿用刚刚说定的条件。[原始实验，第七章](https://psychclassics.yorku.ca/Ebbinghaus/memory7.htm)

Ebbinghaus found that he could relearn a series of syllables in less time than it took him to learn them the first time. Throughline borrows the intuition that even an incomplete trace can help later. For work still in progress, it gives recent turns priority so the agent can use the exact terms it just agreed to. [Original experiment, Chapter VII](https://psychclassics.yorku.ca/Ebbinghaus/memory7.htm)

![120 根细柱按从新到旧的顺序显示局部 token 留存率。右图用平滑线连接艾宾浩斯的七个实测点，重学节省率从 58.2% 降至 21.1%。 Local token retention declines across 120 positions from newest to oldest. A smooth curve connects seven observations of relearning savings, from 58.2% to 21.1%.](assets/forgetting-comparison.png)

---

[中文安装与配置](README.zh-CN.md#安装与启用) · [Installation and configuration in English](README.en.md#install-and-enable)

[插件宿主 · OpenClaw](https://github.com/openclaw/openclaw) · [上下文引擎 · Context engine](https://docs.openclaw.ai/concepts/context-engine) · [MIT License](LICENSE)
