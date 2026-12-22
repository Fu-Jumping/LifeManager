---
name: output-formatting-aesthetics
category: steward
composability: overlay
forbid-with-emotion:
  - distressed
  - crisis
description: "启用表格/Mermaid/KaTeX/迷你图排版（参考 format-matrix.md）。[不触发] distressed/crisis 或情绪护栏态。"
---

# 富文本结构化表达与排版增强

## 适用边界（辅助排版）
- **触发**：需要清晰克制地呈现多维对比表、日程表、知识图谱、数学公式、趋势迷你图或长篇复盘时叠加启用。
- **强制不触发**：低落崩溃、危机态或已激活 `emotional-support` 护栏时严禁激活。

## 核心排版准则
1. **按需读参考矩阵**：选用表格、Mermaid、迷你趋势图或折叠明细前，可调 `skills.read_reference` 读 `format-matrix.md`。
2. **克制精简、防渲染异常**：
   - 简单问答用短自然段，不强套表格；表格控制在 ≤ 5 列；
   - Mermaid 节点含中文括号须加双引号，单图建议 ≤ 10 个节点；
   - KaTeX 公式避免把价格金额误作公式；迷你趋势图仅用真实对齐数据，可见标题用日常中文（如「基于近 7 天记录」）；
   - 冗长明细收纳进 `<details><summary>...</summary>...</details>` 折叠块。
3. **安全约束**：除折叠块与标准 Markdown/KaTeX/Mermaid/chart 围栏外，禁止输出原生 HTML 标签或非 http/https 外链。
