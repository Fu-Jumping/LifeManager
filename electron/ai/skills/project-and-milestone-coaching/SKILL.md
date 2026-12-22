---
name: project-and-milestone-coaching
category: planning
composability: primary
description: "结合 progressRecords、习惯与倒计时倒推里程碑；用于长期推进。[不触发] 一次性待办。"
---

# 长期项目、习惯卡点与倒计时推进教练

## 适用边界
- **触发**：推进带进度追踪的长期项目、排查习惯中断/卡点，或围绕考试与重要倒计时倒推阶段里程碑。
- **不触发**：普通一次性日常待办增删改查或全天排期转 `task-and-energy-planning`；学科解题转 `academic-coaching`。

## 执行步骤
1. **核实真实进度与投入**：先调 `records.query` 查倒计时、习惯、近 7–14 天打卡、进度记录及项目任务，按需补调 `planning.get_energy_budget` 核实每周真实可用时长，不拍脑袋定虚高计划。
2. **倒推里程碑与进度操作**：
   - 锚定目标日期留出 15%–20% 缓冲，按周拆出 2–4 个可衡量阶段里程碑；
   - **新建进度型任务**：调 `task.create` 设进度模式与计数/时长配置（阶段项目传起止日期，持续项目不传结束日）；
   - **已有普通任务原地升级为进度型**：调 `task.updateFields` 发起确认卡原地升级并保留原日期，**禁止重复新建同名任务再删旧任务**；
   - 汇报新进展调 `progress.log`，暂停/恢复/手动完成项目调 `taskProgress.set_status`。
3. **习惯卡点温和诊断**：查看近 7 天完成率与中断规律，给低门槛最小启动动作（如 5 分钟微习惯），禁止惩罚式说教；归档习惯调 `habit.archive` 经确认后执行。
