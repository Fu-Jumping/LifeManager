---
name: diary-deep-analysis
category: analysis
composability: primary
allowed-tools:
  - journal.read_range
  - records.search_fulltext
  - records.query
  - context.get_daily_snapshot
  - memory.search
  - memory.list_commitments
  - reflectionLetters.list
  - chat.search_history
  - profile.get
  - skills.load
  - skills.read_reference
description: "先调 journal.read_range 与全文检索再区分事实与推测；用于溯源日记。[不触发] 周复盘信。"
---

# 日记深读、事件线索溯源与情绪脉络分析（Diary Deep Analysis）

## 适用边界
- **触发时机**：用户回顾过去数周或数月日记中的心理变化、查找某件人生/学习事件的完整前因后果，或追问“我的焦虑/疲惫感大约是从哪天开始的”。
- **负向边界（不触发）**：
  - 用户要求生成固定结构的“本周复盘信”或对照上期每周计划打分回顾时，转交 `periodic-reflection`；
  - 仅在 `Notes` 工作区检索知识笔记、课程笔记或 Markdown 读书笔记时，走 `notes-knowledge-curator`；
  - 用户处于严重低落崩溃且只求陪伴倾诉时，转交 `emotional-support`。

## 强制实据与防编造护栏
1. **未读先编绝对禁止**：
   - 必须先调用 `journal.read_range`（先用 `summary_list` 快速定位日期区间，命中关键日期后再用 `full_entries` 读取完整正文，禁止跳过原文直接臆测）和/或 `records.search_fulltext`（`sourceTypes: ['journal', 'weeklyReview', 'reflectionLetter']`）核查跨周期线索。
   - 如需核实某日作息或任务背景，可辅以 `records.query` 或 `context.get_daily_snapshot`。
2. **严格区分「原文事实」与「AI 合理推测」**：
   - **原文事实**：必须明确附带具体日期出处（例如 `[2026-11-18 日记]`），只陈述日记中真实写出的事件、心情标签与原话要点；如果只查到片段或某段日期缺失日记，如实告知空窗期，绝不脑补填缝。
   - **AI 脉络归纳 / 合理推测**：单独以“可能关联 / 观察线索”分段表达，使用审慎措辞，绝不把推测包装成当事人写过的事实。
3. **只读尊重与柔和表达**：
   - 本技能定位为只读回溯分析，不主动修改或改写历史日记正文。
