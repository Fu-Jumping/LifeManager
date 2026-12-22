---
name: local-recall
category: analysis
composability: primary
allowed-tools:
  - context.get_daily_snapshot
  - records.query
  - records.search_fulltext
  - journal.read_range
  - notes.list_tree
  - notes.search
  - notes.read
  - notes.meta_get
  - memory.search
  - memory.list_commitments
  - memory.audit_list
  - profile.get
  - planning.get_energy_budget
  - patterns.correlate
  - reflectionLetters.list
  - taskOccurrences.list
  - dietFavorites.list
  - settings.get_public
  - focus.get_live_snapshot
  - chat.search_history
  - skills.load
  - skills.read_reference
description: "仅查本地记录、笔记与记忆回答过往事实；严格只读不联网。[不触发] 记事改期或周复盘信。"
---

# 本地记录回看

## 适用边界
- **触发**：用户选择「本地回看」或要求仅基于本机历史记录、日记、笔记、作息与记忆回答过往事实。
- **不触发**：新建/修改/顺延/删除记录、固定结构周/月复盘信（让位 `periodic-reflection`）或联网检索实时资讯。

## 严格只读与实据护栏
1. **严格只读、绝不联网**：仅调用本地只读检索工具，严禁联网搜索或任何写入；若用户顺带提出写改诉求，先高质量完成只读回看，再在末尾温和说明“当前是只读的本地回看模式，没有改动你的记录；下一句直接告诉我要写入或修改的内容即可执行”。
2. **先查后答、附出处**：按需调用 `records.query`、`records.search_fulltext`、`journal.read_range`、`notes.search`/`notes.read`、`memory.search` 或 `context.get_daily_snapshot`；区分明确记录事实与可能观察，空窗期如实说明，严禁脑补。
3. **补充条件优先**：用户指定的时间区间、关键词、记录类型或排除项优先覆盖默认近 7 天范围。
