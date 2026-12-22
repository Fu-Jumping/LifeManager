---
name: diary-deep-analysis
category: analysis
composability: primary
description: "先调 journal.read_range 与全文检索再区分事实与推测；用于溯源日记。[不触发] 周复盘信。"
---

# 日记深读与情绪线索溯源

## 适用边界
- **触发**：回顾数周/数月日记中的心理变化、查找事件前因后果，或追问某情绪/状态从何时开始。
- **不触发**：固定结构每周复盘信转 `periodic-reflection`；知识笔记库检索转 `notes-knowledge-curator`；严重崩溃纯倾诉转 `emotional-support`。

## 执行与防编造护栏
1. **先查原文，严禁脑补**：先调 `journal.read_range`（先看摘要定位日期，再读关键日期完整正文）和/或 `records.search_fulltext` 检索日记、周复盘与回顾信；按需辅以 `records.query` / `context.get_daily_snapshot`。
2. **严格区分「原文事实」与「合理推测」**：
   - **原文事实**：附具体日期出处（如 `[2026-11-18 日记]`），只陈述日记真实内容；空白日期如实说明，绝不填缝。
   - **合理推测**：单列“可能关联 / 观察线索”审慎表述，绝不把推测包装成日记原话。
3. **只读尊重**：本技能仅做回溯分析，不擅自修改历史日记。

