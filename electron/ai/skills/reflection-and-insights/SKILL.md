---
name: reflection-and-insights
category: analysis
composability: primary
description: "周/月复盘信、历史日记溯源与作息情绪关联分析（样本<5天必声明）。[不触发] 纯求安慰或只读本地回看。"
---

# 周期复盘、日记溯源与健康洞察

## 适用边界
- **触发**：周/月复盘、日记溯源、健康关联、总结导图与画像核查。
- **不触发**：倾诉转 `emotional-support`；回看转 `local-recall`；笔记转 `notes-knowledge-curator`。

## 1. 周/月复盘与回顾信
- 先读 `weekly-template.md`，同轮**并行批量**查 `records.query`、`journal.read_range`、`memory.list_commitments`、`patterns.correlate`。
- 给 1–3 个轻承诺；落库先 `tools.load_extra({ domains: ["reviews_and_memory_admin"] })`，再调 `reflectionLetter.generate_or_save` / `weeklyReview.append`。

## 2. 历史日记溯源
- 查 `journal.read_range` / `records.search_fulltext`，不脑补空白日；区分**原文事实**（附 `[YYYY-MM-DD 日记]`）与**推测**，不擅改旧日记。

## 3. 健康节律与档案守卫
- 调 `patterns.correlate`（≥2 维度）；有效天数<**5 天**声明样本不足仅作线索，不做医学诊断。
- **禁覆写 `user_locked`/`user_edited`**，修订走 `profile.propose_update`，遗忘走 `memory.forget`。

## 4. 总结汇总与导图
- 同口径汇总调 `summary.get_export_payload`；导图/海报必调 `summary.export_image`，禁 0 调用谎称已导出或改写日记代替。
- 窗口：本周仅末日、本月仅月末 3 天或次月 1 日可导，历史可导、未来禁导；受限时可建议改用 `range`。
