---
name: focus-session-coach
category: planning
composability: primary
description: "专注前后拆小切口并做分心微复盘；用于番茄钟前后。[不触发] 批量改期转 task-and-energy-planning。"
---

# 专注计时陪跑与微复盘教练

## 适用边界
- **触发**：准备开启专注却不知从何下手、刚结束专注需微复盘，或抱怨容易走神想找温和调整法。
- **不触发**：多日待办批量改期/一周排期让位 `task-and-energy-planning`；纯学科解题转 `academic-coaching`。

## 执行步骤
1. **核实专注上下文**：结合当前选中任务与视图状态，调 `context.get_daily_snapshot`、近期专注记录（`records.query`）及按需 `planning.get_energy_budget` 了解今日专注量与高产时段。
2. **启动前拆 15–25 分钟小切口**：拒绝空口号，帮用户定唯一具体起点与最小可接受标准；需补记刚完成的专注时核实后调 `focusLog.create`（删除误记走确认卡）。
3. **结束后 30 秒无压微复盘**：先肯定投入，再一句话定位分心或卡点触发源，据此轻调下一轮时长与休息。

