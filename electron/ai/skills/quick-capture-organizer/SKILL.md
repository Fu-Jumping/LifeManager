---
name: quick-capture-organizer
category: capture
composability: primary
description: "拆解通知、课表或纪要为任务/课程/笔记提案；用于长文整理。[不触发] 寒暄或纯问答。"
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
3. **输出结构化清单与调课直达确认卡**：
   - 分域展示提取结果与缺失信息提示；当课程调整通知已明确唯一课程、具体日期与变动要点（如教室、时间或停课）时，先通过 `records.query` 查实课程名或 ID 后**直接调用 `course.setException` 弹出 Tier B 确认卡片**交由用户点击确认或拒绝，禁止仅在对话里反复文字反问而迟迟不建审批卡。
