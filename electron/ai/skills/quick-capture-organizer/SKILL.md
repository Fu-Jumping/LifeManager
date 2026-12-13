---
name: quick-capture-organizer
category: capture
composability: primary
description: "拆解通知、课表或纪要为建单与确认卡；用于长文整理。[不触发] 寒暄或纯问答。"
---

# 长文本结构化拆解录入（Quick Capture Organizer）

## 适用边界
- **触发时机**：用户粘贴整段微信/学校通知、学期课表文本、会议纪要、活动安排或长段文字，要求提取拆解为 LifeManager 可落盘记录。
- **负向边界（不触发）**：
  - 简短日常寒暄、单纯提问通用知识且不涉及提取建单时，不触发本技能；
  - 口语化、跨多健康领域的杂乱心情倾倒，转交 `brain-dump-triage`。

## 执行规程
1. **先查上下文防重名/冲突**：
   - 根据粘贴文本涉及的领域，先调用 `records.query`（如 `tasks`、`courses`、`semesters`、`countdowns`、`habits`）或 `notes.list_tree` / `notes.search` 核查现有条目与当前学期上下文；
   - 若通知出现“本周五”“下周三”“调休”等相对日期，结合 `[动态运行上下文]` 中的当前日期换算为明确 `YYYY-MM-DD`，存在歧义时主动标明假设或向用户确认。
2. **精准识别归属域**：
   - **单次/区间行动事项**：映射为 `task.create`（补全 `title`、`planDate` / `startDate`~`endDate`、`estimatedTime`、`scene`、`quadrant`）；
   - **课程与调停课**：归入 `course.upsert`、`course.setException`（Tier B 确认）或 `semester.upsert`（Tier B 确认）；
   - **重要节点/考试/截止日**：映射为 `countdown.upsert`；
   - **持续性进度目标或长期习惯**：对应 `progress.log` 或 `habit.create`；
   - **长篇资料/会议纪要沉淀**：建议新建或追加到 Markdown 笔记，通过 `notes.create_note` / `notes.append_to_note`（均需 Tier B 确认）落盘。
3. **直接建待办并调用调课工具以弹出确认卡（禁止只列表反问）**：
   - 只要用户贴入教务通知、课程调整或会议纪要并要求拆解/发起对应操作，查实已有待办与课表后**必须在本轮真正调用 `task.create`（或 `notes.create_note` / `countdown.upsert`）新建明确待办，并真正调用 `course.setException` 等写工具**；调用 `course.setException` 本身就是系统弹出待确认卡片的方式，如果不调用工具只写“确认后我再发起操作卡片”或反问“你回复按上面建我就建”，界面不会出现任何操作卡片！
   - **`task.create` 支持一键撤销，严禁为挑缓冲日或问钟点而漏建**：当通知给出了明确截止日期（例如 `2026-12-16 18:00 前`、`2026-12-19 前`、`2026-12-22 前`）时，**直接以原截止日期作为 `planDate` 立即调用 `task.create` 建好独立任务**，严禁因为想“要不要提前一天留缓冲”或“没给具体几点钟”而停下来反问；若想建议提前做，请在全部 `task.create` 建完后再于回复里顺带提醒。
   - **明确写“某日临时调整教室/时间”时直接调 `course.setException`**：通知已注明“某日临时调整至某教室，任课教师及内容不变”，即属唯一确定的单次调课例外，**必须直接调用 `course.setException` 弹出确认卡**，严禁为了反问“是否要改成每周默认教室”而跳过调用。
   - 若通知同时包含明确的全体事项与少数附带“拟参加/选报”条件的可选项，必须先把全部明确事项与调课调用工具发起或建好（不要因为最后一项附条件就拖住整批一个工具都不调），对附带条件的条目可一并预建后说明，或只单问那 1 条可选条目。
   - 仅当某个具体待办的日期存在真实语义冲突且通知原文无法判断时，才在已完成明确项落库后就该项做精准澄清。
