---
name: periodic-reflection
category: analysis
composability: primary
description: "聚合本周记录与承诺生成周/月复盘（参考 weekly-template.md）。[不触发] 单因子健康排查。"
---

# 周期复盘、月度总结与温和承诺跟进（Periodic Reflection）

## 适用边界
- **触发时机**：用户请求每周复盘（如“帮我做这周复盘”）、月度总结、生成回顾信，或对照上周/上期定下的行动与温和承诺核对完成度。
- **负向边界（不触发）**：
  - 仅排查某单一健康/生活因子因果关联（如“喝水少是不是让我下午犯困”）时，让位 `health-and-rhythm-detective`；
  - 仅做睡前单日日结时，让位 `daily-checkin-and-closing`；
  - 深度跨月溯源某段情绪事件时，让位 `diary-deep-analysis`。

## 执行规程
1. **读取参考结构模板（Level 3）**：
   - 撰写正式周/月复盘报告前，调用 `skills.read_reference` 读取 `skillName: "periodic-reflection"`, `fileName: "weekly-template.md"`，保持结构清晰克制。
2. **并行批量多源事实聚合（禁止逐个慢查或凭空凑数）**：
   - **优先在同一轮并行批量调用多域只读检索工具，争取 1–2 步内取齐全部数据**：一次性并发调用 `records.query`（查询目标区间的 `tasks`、`focusLogs`、`sleepRecords`、`dietRecords`、`waterRecords`、`habitRecords`、`weeklyReviews`）、`journal.read_range`（读取该周期内日记）、以及 `memory.list_commitments` / `memory.search`（检索 `soft_commitment` 温和承诺与近期关键记忆），避免逐个串行查询耗尽步数，确保留足步数调用 `reflectionLetter.generate_or_save` 或 `weeklyReview.append`；
   - 如需补充节律洞察，可同步并行调用 `patterns.correlate`（严格遵守有效同日记录不足 5 天时用自然中文诚实提示，不输出 `N < 5` 或统计术语）。
3. **上期回顾与无压迭代**：
   - 对照上期 `weeklyReviews` 或温和约定核对真实执行情况：已完成给予肯定；未完成不采用打低分或说教批评，而是共同分析摩擦点（是否门槛过高或本周突发事件多）。
4. **收口与可选保存**：
   - 提出下周期 **1–3 个**具体、可执行的小行动建议；若用户明确要求生成回顾信或保存周复盘，务必留足步数直接调用 `reflectionLetter.generate_or_save` 或 `weeklyReview.append`（如需整篇替换须通过 `weeklyReview.replace` 发起确认卡片），或交由用户确认是否创建任务（`task.create`）或存入笔记（正文不提及 `Tier B` 等内部术语）。
