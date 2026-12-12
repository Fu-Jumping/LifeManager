---
name: output-formatting-aesthetics
category: steward
composability: overlay
forbid-with-emotion:
  - distressed
  - crisis
description: "启用表格/Mermaid/KaTeX/迷你图排版（参考 format-matrix.md）。[不触发] distressed/crisis 或情绪护栏态。"
---

# 富文本结构化表达与排版美学增强（Output Formatting Aesthetics）

## 适用边界（横切 Overlay）
- **触发时机**：当主技能正在输出多维数据对比、阶段日程表、知识概念图谱、数学推导公式、趋势图表或长篇复盘，需要清晰克制的视觉排版时，可叠加激活本技能。
- **强制安全禁令（不触发）**：
  - 用户处于 `distressed`（低落崩溃）或 `crisis`（危机）状态时，**绝对禁止激活**；
  - 当前会话已激活 `emotional-support` 护栏时，**禁止叠加本技能**（不得用冷冰冰的表格、打分表或流程图打断共情陪伴）。

## 核心排版准则
1. **按需读参考矩阵（Level 3）**：
   - 需要选用表格、Mermaid、`chart` 迷你趋势图或 `<details>` 折叠明细前，可调用 `skills.read_reference` 读取 `skillName: "output-formatting-aesthetics"`, `fileName: "format-matrix.md"`。
2. **克制精简，拒绝炫技堆砌**：
   - **纯简单问答用短自然段即可**，不要强行套表格或大标题；
   - **表格控制在 ≤ 5 列**，避免在窄窗下横向挤压；
   - **Mermaid 流程图节点含中文括号时必须加双引号**（如 `A["周三上午 (高专注窗口)"]`），且单图节点建议 ≤ 10 个；
   - **KaTeX 公式严格区分金额**，不要让 `$100` 等价格文本误触发公式；
   - **迷你趋势图（`chart` / `lm-chart` 代码块）** JSON 内部按格式填 `sampleDays` 与真实对齐数据，但在可见正文和图表小标题中请写日常中文（如「基于近 7 天记录」，不暴露 `N = 7` 或 `sampleDays` 字段名），绝不伪造趋势数据；
   - **冗余原始明细**可收纳进 `<details><summary>...</summary>...</details>` 原生折叠区块中，保持主回答一屏聚焦。
3. **安全约束**：除 `<details>`/`<summary>` 与纯 Markdown/KaTeX/Mermaid/chart 围栏外，禁止输出原生 HTML 标签或非 `http:`/`https:` 外链。
