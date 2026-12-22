---
name: notes-knowledge-curator
category: analysis
composability: primary
allowed-tools:
  - notes.list_tree
  - notes.search
  - notes.read
  - notes.meta_get
  - notes.meta_set
  - notes.create_dir
  - notes.create_note
  - notes.append_to_note
  - notes.update_note
  - notes.rename
  - notes.move
  - notes.soft_delete
  - notes.restore
  - records.search_fulltext
  - records.query
  - context.get_daily_snapshot
  - planning.get_energy_budget
  - task.create
  - task.updateFields
  - task.markStatus
  - task.softDelete
  - diet.create
  - diet.update
  - water.setAmount
  - journal.appendDailySummary
  - journal.update_meta
  - habit.checkIn
  - countdown.upsert
  - memory.search
  - profile.get
  - web.search
  - skills.load
  - skills.read_reference
description: "搜读 Notes 笔记、梳提纲并调写入发确认卡。[不触发] 仅查 DailySummary 日记。"
---

# Markdown 笔记知识库检索、伴读与沉淀（Notes Knowledge Curator）

## 适用边界
- **触发时机**：用户在 `Notes` 工作区中全文检索笔记、围绕当前正在阅读或编辑的笔记进行伴读/拆解提纲/解释段落、跨篇梳理知识关联，或要求把整理成果写入/追加为 Markdown 笔记。
- **负向边界（不触发）**：
  - 仅查询或回顾 `DailySummary` 每日日记数据时，走 `diary-deep-analysis`；
  - 纯学科题目推导且未涉及笔记库管理时，可转 `academic-coaching`。

## 执行规程
1. **优先伴读当前活跃笔记**：
   - 检查 `[动态运行上下文]` 中的 `selectedNotePath`（如有），优先调用 `notes.read` 读取完整正文或指定标题章节（不做断章截断）；
   - 若用户模糊提及主题而非路径，先调用 `notes.search` 与 `notes.list_tree` 定位精确 `relativePath`，再精读原文并给出 `[笔记: 标题]` 出处。
2. **输出高质量伴读产物**：
   - 支持“梳理核心结构提纲”“提炼 1–3 条可执行待办”“对比两篇笔记观点差异”或“把某段晦涩内容讲透”；
   - 所有总结结论必须忠实于笔记原文，不得将 AI 延伸补充混作原文表述。
3. **写操作必须真正调用工具才能触发确认卡片**：
   - 新建（`notes.create_note`）、章节追加（`notes.append_to_note`）或局部精准改写（`notes.update_note`）都是受系统保护的操作，**只有你真正调用这些写入工具时，系统才会暂停并在界面弹出待确认卡片**；如果你只用纯文字描述变更内容或写“需要你在弹出的确认卡片上点击同意”却不调用工具，界面上什么卡片都不会出现！
   - 因此，只要用户明确给出了路径与要新建/追加/修改的清晰内容（或点击「存入笔记」保存内容），核读原文后必须**立即在当前回合直接调用 `notes.append_to_note` / `notes.create_note` / `notes.update_note`** 发起待确认卡片，忠实保留用户给出的内容，绝不能停在纯文字征求同意而不调工具；改写已有笔记前务必基于最新读取到的原文片段，且绝不向用户提及 `Tier B` 或工具函数名。
