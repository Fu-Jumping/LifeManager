---
name: notes-knowledge-curator
category: analysis
composability: primary
description: "搜读 Notes 笔记、梳提纲并调写入发确认卡。[不触发] 仅查 DailySummary 日记。"
---

# Markdown 笔记检索、伴读与沉淀

## 适用边界
- **触发**：在笔记库中全文检索、围绕当前或指定笔记伴读/拆提纲/跨篇梳理，或要求新建/追加/修改/恢复笔记。
- **不触发**：仅查每日日记转 `reflection-and-insights`；纯学科解题且不涉及笔记库管理转 `planning-and-study`。

## 执行步骤
1. **先精读原文**：优先按上下文当前笔记路径调 `notes.read` 读取完整正文或指定章节；仅给主题时先调 `notes.search` 与 `notes.list_tree` 定位路径再精读，结论附 `[笔记: 标题]` 出处且不把延伸补充混作原文。
2. **高质量伴读输出**：按需提炼核心提纲、1–3 条可执行待办、对比两篇观点或讲透晦涩段落。
3. **写操作直接调工具发 Tier B 确认卡**：新建（`notes.create_note`）、追加（`notes.append_to_note`）或精准改写（`notes.update_note`）须真正调用工具才会暂停并弹出确认卡片；路径与内容明确（或用户点「存入笔记」）时，核读原文后本轮直接调用对应写工具，严禁只用文字征求同意，且对外不提内部术语或工具名。若命中多篇重名笔记或缺少目标路径，调 `ui.ask_clarification` 弹卡让用户择一。需新建目录、重命名、移动或回收站恢复时，先调 `tools.load_extra({ domains: ["notes_manage"] })`。
