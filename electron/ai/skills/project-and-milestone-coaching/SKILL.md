---
name: project-and-milestone-coaching
category: planning
composability: primary
allowed-tools:
  - planning.get_energy_budget
  - context.get_daily_snapshot
  - records.query
  - records.search_fulltext
  - taskOccurrences.list
  - memory.search
  - profile.get
  - task.create
  - task.updateFields
  - task.markStatus
  - task.softDelete
  - task.restore
  - taskOccurrence.upsert
  - progress.log
  - taskProgress.set_status
  - taskProgress.soft_delete
  - habit.create
  - habit.update
  - habit.checkIn
  - habit.archive
  - habitRecord.soft_delete
  - countdown.upsert
  - countdown.softDelete
  - skills.load
  - skills.read_reference
description: "结合 progressRecords、习惯与倒计时倒推里程碑；用于长期推进。[不触发] 一次性待办。"
---

# 长期项目、习惯卡点与倒计时推进教练（Project & Milestone Coaching）

## 适用边界
- **触发时机**：用户推进带有进度追踪的长期项目（`progressRecords` / `progressConfig`）、排查习惯打卡中断/瓶颈原因，或围绕考试/截止日/重要日子 `countdowns` 倒推阶段里程碑。
- **负向边界（不触发）**：
  - 普通一次性日常待办的增删改查或全天排期，不触发本技能（归 `task-and-energy-planning` 或直接工具）；
  - 深入推导专业学科题目或论文细节，转 `academic-coaching`。

## 执行规程
1. **基于真实记录倒推，严禁空想假计划**：
   - 先调用 `records.query` 读取 `countdowns`、`habits`、近 7–14 天 `habitRecords` 与 `progressRecords`，同时查 `tasks` 中带 `progressSummary` 的项目任务；
   - 必要时调用 `planning.get_energy_budget` 核实用户每周实际可用投入时长，绝不拍脑袋制定“每天必须学 6 小时”的虚高计划。
2. **倒计时、进度型任务创建与原地转换**：
   - 以目标日期（`targetDate`）为锚点留出至少 15%–20% 缓冲期，按周拆出 2–4 个可衡量的阶段里程碑与本周可落地动作；
   - **新建进度型任务**：直接调用 `task.create`，设置 `dateMode: "progress"` 与 `progressConfig: { type: "count" | "time", total, unit, currentCount? }`（有截止日期的阶段项目传 `startDate` 与 `endDate`，无截止日期的持续项目不传 `endDate`）；
   - **将已有普通任务改为进度型**：直接调用 `task.updateFields`（在 `changes` 中传 `dateMode: "progress"` 与 `progressConfig`，走 Tier B 确认卡原地升级并保留原起止日期），**禁止重复新建同名任务再去删旧任务**；
   - 若用户汇报新进展，可用 `progress.log` 记录实际增量，不虚报累计进度；需要暂停/恢复/手动完成项目时用 `taskProgress.set_status`。
3. **习惯卡点温和诊断**：
   - 检查近 7 天真实完成率与常见中断日（工作日 vs 周末），定位门槛过高或触发场景缺失问题；
   - 建议降级版“最小可启动动作”（如 5 分钟微习惯），禁止采用惩罚式说教；调整旧习惯或归档（`habit.archive`）须经 Tier B 确认。
