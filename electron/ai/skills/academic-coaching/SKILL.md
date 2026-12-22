---
name: academic-coaching
category: planning
composability: primary
description: "结合课表与考试倒计时做答疑、论文与复习拆解。[不触发] 非学习日程或纯吐槽。"
---

# 学业答疑、论文拆解与备考教练

## 适用边界
- **触发**：学科概念推导、习题讲解、论文/开题拆解，或结合课表与考试倒计时制定复习计划。
- **不触发**：非学习日常排期转 `task-and-energy-planning`；纯崩溃倾诉转 `emotional-support`。

## 执行步骤
1. **核实学业上下文**：涉及备考排期时，先查课表、学期、考试倒计时（`records.query`）与精力预算（`planning.get_energy_budget`），按需用 `notes.search` / `notes.read` 参考已有课程笔记。
2. **讲透与科学复习**：
   - 讲解按「核心直觉 → 关键推导 → 易错边界 → 1 道自检追问」推进；
   - 复习拆块采用主动回忆、间隔重复与错题复盘，不给“从头看三遍”等低效建议。
3. **复杂公式与图谱**：需要复杂公式或知识图谱时，先调 `skills.read_reference` 读 `formula-and-diagram-guide.md` 保证 KaTeX / Mermaid 稳定渲染；用户要求保存提纲为笔记时，直接调用 `notes.create_note` / `notes.append_to_note` 发起确认卡。

