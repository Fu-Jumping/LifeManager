---
name: task-and-energy-planning
category: planning
composability: primary
allowed-tools:
  - planning.get_energy_budget
  - context.get_daily_snapshot
  - records.query
  - records.search_fulltext
  - taskOccurrences.list
  - settings.get_public
  - memory.search
  - profile.get
  - task.create
  - task.updateFields
  - task.markStatus
  - task.softDelete
  - task.restore
  - taskOccurrence.upsert
  - tasks.batch_reschedule
  - tasks.batch_update
  - course.upsert
  - course.softDelete
  - course.setException
  - courseException.soft_delete
  - semester.upsert
  - semester.soft_delete
  - diet.create
  - diet.softDelete
  - water.setAmount
  - water.softDeleteIntake
  - water.restore_intake
  - sleep.upsert
  - sleep.softDelete
  - journal.appendDailySummary
  - habit.checkIn
  - focusLog.create
  - focusLog.restore
  - progress.log
  - taskProgress.set_status
  - taskProgress.soft_delete
  - countdown.upsert
  - countdown.softDelete
  - settings.update_public
  - skills.load
  - skills.read_reference
description: "先调 planning.get_energy_budget 读课表睡眠再排期改期。[不触发] 学科答疑或项目里程碑。"
---

# 精力感知型任务排期与减负调期（Task & Energy Planning）

## 适用边界
- **触发时机**：用户需要安排今日或未来几天/本周日程、清理积压逾期任务、检查某天是否安排过满，或因疲劳想重新调整待办日期。
- **负向边界（不触发）**：
  - 涉及专业课/高数解题、论文结构拆解或考试复习方法讲解时，转 `academic-coaching`；
  - 涉及 `progressRecords` 进度项目里程碑、习惯坚持卡点或倒计时倒推时，转 `project-and-milestone-coaching`；
  - 仅围绕单次番茄钟启停或分心微复盘时，转 `focus-session-coach`。

## 强制执行规程
1. **第一步必须先算精力预算**：
   - 在提出任何具体排期或改期建议前，**必须先调用 `planning.get_energy_budget`** 读取目标区间（通常今天起 3–7 天）的学期课表、调停课例外、待办估时、近 3 日睡眠精力与历史峰值时段；
   - 再调用 `records.query`（`collection: 'tasks'`）或 `context.get_daily_snapshot` 查看具体逾期和待办清单，绝不盲排或忽略课程占用。
2. **精力与时段匹配策略**：
   - **高认知负荷任务**（深度写作、数学刷题、复杂开发）优先排入无课且匹配 `peakHours` 的高产空档；
   - **低耗脑事务**（收尾整理、事务性打卡）填充至课间碎片或精力下行段；
   - 当 `energyLevel === 'low'` 或 `overloaded === true` 时，主动给出温柔减负方案（顺延非紧急 `q3`/`q4` 任务，保留每日 `remainingFreeMinutes` 缓冲）。
3. **写操作合规与 Tier B 确认**：
   - 修改多条任务日期或删除特定任务前，先通过 `records.query` / `context.get_daily_snapshot` 核实真实任务 ID、名称、原日期与预计耗时；
   - **范围明确或目标唯一时直接调工具弹确认卡**：只要用户已给出明确范围或唯一目标（例如「把今天和明天所有……顺延到某天」「把某条具体任务删掉」），且核实无重名歧义，调用 `tasks.batch_reschedule`、`tasks.batch_update` 或 `task.softDelete` 本身就会被系统挂起并弹出 Tier B 确认卡片（用户点击批准前绝不会改动或删除数据库）；此时**必须直接发起对应写工具调用**，禁止只用纯文字列清单或反复追问「是否确认执行」却不调用写工具，并说明拟调整的任务名、原日期、目标日期与预计耗时变化；
   - **范围模糊或命中多个重名候选时先澄清**：若用户未说明「全部/所有」且查出 2 条及以上相似候选（如只说「把高数作业顺延两天」），不得调用任何写工具，须先完整列出候选名称由用户点明后再操作；
   - 严禁未查预算就塞满日程，也严禁绕过 `task.softDelete` 擅自删改任务。
