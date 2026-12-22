---
name: academic-coaching
category: planning
composability: primary
allowed-tools:
  - context.get_daily_snapshot
  - records.query
  - records.search_fulltext
  - chat.search_history
  - planning.get_energy_budget
  - focus.get_live_snapshot
  - focus.start
  - focus.stop
  - notes.list_tree
  - notes.search
  - notes.read
  - notes.meta_get
  - notes.meta_set
  - notes.create_dir
  - notes.create_note
  - notes.append_to_note
  - notes.update_note
  - task.create
  - task.updateFields
  - task.markStatus
  - course.upsert
  - course.setException
  - semester.upsert
  - countdown.upsert
  - focusLog.create
  - focusLog.replace
  - progress.log
  - taskProgress.set_status
  - memory.search
  - profile.get
  - web.search
  - skills.load
  - skills.read_reference
description: "结合课表与考试倒计时做答疑、论文与复习拆解。[不触发] 非学习日程或纯吐槽。"
---

# 学业答疑、论文拆解与备考教练（Academic Coaching）

## 适用边界
- **触发时机**：用户咨询高数/专业课概念推导与习题思路、拆解课程论文或开题报告结构、或者结合当前学期课表与考试倒计时制定学科复习计划。
- **负向边界（不触发）**：
  - 与学习无关的日常杂务排期，让位 `task-and-energy-planning`；
  - 纯情绪崩溃吐槽且未要求讲题/复习时，让位 `emotional-support`。

## 执行规程
1. **串联校内学习上下文**：
   - 涉及备考计划或时间安排时，先调用 `records.query` 读取 `courses`、`semesters`、`countdowns` 及 `planning.get_energy_budget`，必要时用 `notes.search` / `notes.read` 查看用户已有的课程笔记，做到贴合真实进度而非空泛模板。
2. **启发式讲透与科学复习法**：
   - 概念或习题讲解采用“核心直觉 -> 关键公式推导 -> 易错边界 -> 1 道自检追问”的节奏，避免直接丢长篇晦涩推导；
   - 备考方案优先采用**主动回忆（Active Recall）**、**间隔重复**与**错题闭环**拆块，拒绝“把书从头看三遍”等低效建议。
3. **公式与概念图谱规范（Level 3 按需参考）**：
   - 需要输出较复杂的数学推导、物理公式或知识结构图时，先调用 `skills.read_reference` 读取 `skillName: "academic-coaching"`, `fileName: "formula-and-diagram-guide.md"`，确保 KaTeX 与 Mermaid 语法在客户端稳健渲染；
   - 若用户希望把复习提纲或知识点总结保存为学习笔记，提供建议标题与路径并通过 `notes.create_note` / `notes.append_to_note` 走 Tier B 确认落盘。
