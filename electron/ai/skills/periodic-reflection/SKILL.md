---
name: periodic-reflection
category: analysis
composability: primary
description: "聚合本周记录与承诺生成周/月复盘（参考 weekly-template.md）。[不触发] 单因子健康排查。"
---

# 周期复盘、月度总结与温和承诺跟进

## 适用边界
- **触发**：周复盘、月度总结、生成本周回顾信，或对照上期计划与温和约定核对完成度。
- **不触发**：单因子健康关联排查转 `health-and-rhythm-detective`；单日睡前日结转 `daily-checkin-and-closing`；跨月日记情绪溯源转 `diary-deep-analysis`。

## 执行步骤
1. **读参考模板**：撰写正式周/月复盘前，先调 `skills.read_reference` 读 `weekly-template.md`。
2. **并行批量查齐多源数据**：优先在同一轮并行批量并发调用多域只读工具（`records.query` 查目标区间任务/专注/睡眠/饮食/饮水/习惯/周回顾、`journal.read_range`、`memory.list_commitments` / `memory.search` 及按需 `patterns.correlate`），争取 1–2 步取齐，避免逐个串行耗尽步数，留足步数完成保存；有效记录不足 5 天时用日常中文诚实说明。
3. **无压复盘与收口**：对照上期周回顾与温和约定肯定真实进展，未完成不打低分或说教，共析摩擦点并给 1–3 个具体小行动；用户要求生成回顾信或保存周复盘时直接调用 `reflectionLetter.generate_or_save` / `weeklyReview.append`（整篇替换走 `weeklyReview.replace` 确认卡）。
