# Throughline · 一线相续

**[中文使用指南](README.zh-CN.md) · [English guide](README.en.md)**

让智能体在有限的上下文窗口里持续工作。OpenClaw 压缩旧对话时，摘要可能记下「选了 B」，却遗漏「为什么放弃 A」。Throughline 随新输出逐步淡化旧对话。某条线索让模型再次说出那段理由时，它就随正常回复回到上下文末尾。

Keep an agent working within a finite context window. When OpenClaw compacts a conversation, a summary may keep “we chose B” and lose the reason for ruling out A. Throughline lets older exchanges fade as new output arrives. If a surviving cue brings the reason to mind, the agent’s ordinary reply carries it back to the end of the context.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/context-window.png">
  <img src="assets/context-window.gif" alt="一条按生成顺序排列的 token 带，左端零星，中段疏密相间，右端密集。累计生成 120 个 token，后半程的历史占用在 50–58 / 60 之间波动。 A strip of 120 tokens in generation order, sparse on the left, patchy in the middle and dense on the right. In the later stages, 50–58 tokens remain in a history budget of 60.">
</picture>

每格代表一个 token。新输出从右侧追加，旧片段在原位淡出。示意动画生成到 120 个 token 时，最早的 40 个还剩 5 个，中间的 40 个还剩 14 个，最近的 40 个保留了 36 个。早期只剩零星线索，中段仍能看到一些相连的片段。后半程每次带入 50–58 个 token，示意预算为 60 个。

Each cell represents one token. New output arrives on the right as older fragments fade in place. At 120 generated tokens, 5 of the earliest 40 survive, alongside 14 of the middle 40 and 36 of the latest 40. The early stretch holds scattered cues, and the middle still contains short runs of adjacent tokens. In the later stages, each request carries 50–58 tokens within the illustrative history budget of 60.

[打开动图 · Open animation](assets/context-window.gif) · [查看静态图 · View still](assets/context-window.png)

## 与艾宾浩斯遗忘曲线对照 · Comparing forgetting curves

![由近到远，六组各 20 个 token 分别留下 20、16、9、5、3、2 个。艾宾浩斯的七个实测点显示，重学节省率从约 20 分钟后的 58.2% 降至 31 天后的 21.1%。 From newest to oldest, six groups of 20 tokens retain 20, 16, 9, 5, 3 and 2. Ebbinghaus measured relearning savings of 58.2% after about 20 minutes and 21.1% after 31 days.](assets/forgetting-comparison.png)

从近到远读，左图数的是动图里每 20 个 token 还剩几个。右图是艾宾浩斯的实验结果。初学后隔得越久，重学同一组音节时省下的时间越少。31 天后，重学仍比初学省时 21.1%。[原始实验，第七章](https://psychclassics.yorku.ca/Ebbinghaus/memory7.htm)

Read from recent to older. The left panel counts how many of each 20 tokens survive in the animation. The right shows how much time Ebbinghaus saved when relearning the same syllables after a delay. Even after 31 days, relearning took 21.1% less time than the original learning. [Original experiment, Chapter VII](https://psychclassics.yorku.ca/Ebbinghaus/memory7.htm)

---

[中文安装与配置](README.zh-CN.md#安装与启用) · [Installation and configuration in English](README.en.md#install-and-enable)

[插件宿主 · OpenClaw](https://github.com/openclaw/openclaw) · [上下文引擎 · Context engine](https://docs.openclaw.ai/concepts/context-engine) · [MIT License](LICENSE)
