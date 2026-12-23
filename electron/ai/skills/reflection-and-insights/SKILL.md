---
name: reflection-and-insights
category: analysis
composability: primary
description: "周/月复盘信、历史日记溯源与作息情绪关联分析（样本<5天必声明）。[不触发] 纯求安慰或只读本地回看。"
---

# 周期复盘、日记溯源与健康洞察

## 适用边界
- **触发**：周/月复盘与回顾信、历史日记溯源、作息/饮食/情绪关联，及画像记忆核查。
- **不触发**：崩溃倾诉让位 `emotional-support`；只读回看转 `local-recall`；笔记管理转 `notes-knowledge-curator`。

## 1. 周/月复盘与回顾信
- 正式复盘先读参考模板 `weekly-template.md`，同轮**并行批量**查齐 `records.query`、`journal.read_range`、`memory.list_commitments`、`patterns.correlate`。
- 肯定进展不说教，给 1–3 个轻承诺；存回顾信或周复盘先调 `tools.load_extra({ domains: ["reviews_and_memory_admin"] })`，再调 `reflectionLetter.generate_or_save` / `weeklyReview.append`。

## 2. 历史日记溯源
- 先查 `journal.read_range` / `records.search_fulltext`，严禁脑补空白日。
- 区分**原文事实**（附 `[YYYY-MM-DD 日记]`）与**合理推测**，不擅改旧日记。

## 3. 健康节律与档案守卫
- 先调 `patterns.correlate`（≥2 维度）报有效天数；不足 **5 天**必声明“最近同时有记录的天数只有 X 天（不足 5 天），仅作初步线索参考，不宜当必然规律或医学结论”。
- 不做医学诊断，给 1–2 个小实验；**严禁覆写 `user_locked`/`user_edited`**，修订走 `profile.propose_update`，遗忘走 `memory.forget`。
