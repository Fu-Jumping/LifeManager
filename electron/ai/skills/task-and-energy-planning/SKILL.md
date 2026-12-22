---
name: task-and-energy-planning
category: planning
composability: primary
description: "先调 planning.get_energy_budget 读课表睡眠再排期改期。[不触发] 学科答疑或项目里程碑。"
---

# 精力感知型任务排期与减负调期

## 适用边界
- **触发**：安排今日/近几日/本周日程、清理积压逾期任务、评估当日负荷，或因疲劳重新调期。
- **不触发**：学科解题/复习法转 `academic-coaching`；长期进度项目/习惯卡点/倒计时转 `project-and-milestone-coaching`；单次番茄专注启停与微复盘转 `focus-session-coach`。

## 执行步骤
1. **先算精力预算**：任何排期或改期前**必须先调 `planning.get_energy_budget`** 读取目标区间（常为 3–7 天）的课表、调停课、待办估时、近 3 日睡眠精力与高产时段，再调 `records.query` 或 `context.get_daily_snapshot` 核实逾期与待办清单，绝不盲排。
2. **按精力高低匹配时段**：高认知任务排入无课且精力高产空档，低耗脑事务填碎片时段；精力偏低或超负荷时，主动给温柔减负方案（顺延非紧急任务，留足每日空闲缓冲）。
3. **改期与删除按范围执行**：先核实真实任务 ID、名称、原日期与估时；范围明确或目标唯一（如“今天和明天所有未完成顺延两天”或唯一任务名）时，直接调用 `tasks.batch_reschedule` / `tasks.batch_update` / `task.softDelete` 发起确认卡片（禁止仅列文字反问）；未说“全部/所有”且命中多条重名候选时，先完整列出候选名让用户指定后再操作。
