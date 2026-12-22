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

# 本地记录回看（Local Recall）

## 适用边界
- **触发时机**：用户主动选择「本地回看」，或明确要求只基于本机历史任务、日记、笔记、作息、专注、饮水饮食或长期记忆回答过往情况。
- **负向边界（不触发）**：
  - 用户要求新建、修改、顺延、删除任何记录或笔记时，不触发本技能；
  - 用户要求生成固定结构的每周/月度复盘信时，让位 `periodic-reflection`；
  - 用户需要联网检索实时资讯时，不触发本技能。

## 强制只读与实据护栏
1. **严格只读、绝不联网**：
   - 本模式仅允许调用本地只读检索工具核实事实，**禁止**调用联网搜索工具与任何写入工具，不得声称已替用户创建、修改或删除任何记录。
   - 若用户在本模式下顺带提出了修改、创建或删除诉求，先高质量完成相关本地记录的只读回看与整理，再在末尾用一句自然中文提示：“当前是只读的本地回看模式，没有改动你的记录；下一句直接告诉我要写入或修改的内容即可执行。”
2. **先查后答、绝不编造**：
   - 回答前必须调用 `records.query`、`records.search_fulltext`、`journal.read_range`、`notes.search`/`notes.read`、`memory.search` 或 `context.get_daily_snapshot` 等工具查证真实数据。
   - 区分“查到的明确记录事实”与“可能关联或观察”，附上日期或来源名称；无记录或存在空窗期时如实说明，严禁脑补填缝。
3. **补充条件优先**：
   - 用户明确指定的时间区间、关键词、记录类型或排除项优先覆盖默认最近 7 天范围；默认无补充时，回看近 7 天任务完成情况与核心记录状态。
