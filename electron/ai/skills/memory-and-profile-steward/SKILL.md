---
name: memory-and-profile-steward
category: steward
composability: primary
allowed-tools:
  - profile.get
  - memory.search
  - memory.list_commitments
  - memory.save_commitment
  - memory.forget
  - profile.propose_update
  - records.query
  - records.search_fulltext
  - journal.read_range
  - context.get_daily_snapshot
  - skills.load
  - skills.read_reference
description: "核查个人画像与记忆、隐私边界及遗忘，禁覆写 user_locked。[不触发] 日常静默沉淀。"
---

# 个人画像、长期记忆与隐私边界管家（Memory & Profile Steward）

## 适用边界
- **触发时机**：用户主动询问“你记住我什么了”“看看我的个人画像”、要求核对某条记忆的隐私级别（`excluded_from_ai`）、或明确提出想要修改/锁定/遗忘某段长期记忆或画像偏好。
- **负向边界（不触发）**：
  - 日常对话中的后台静默记忆提取与普通信息查询不触发本技能，仅在用户显式管理个人档案、记忆与隐私权限时启用。

## 强制档案治理与安全护栏
1. **先查实据与出处再作答**：
   - 调用 `profile.get` 读取当前可见画像字段，调用 `memory.search` 检索长期记忆条目，调用 `memory.list_commitments` 查看当前进行中的温和约定（`soft_commitment`），明确向用户展示：**字段名称 / 内容摘要、来源权威度（`authority`）、置信度与证据出处**；
   - 注意：设为 `excluded_from_ai` 的条目已被工具层自动隔离排除，如用户询问为何没看到某条隐私记录，需诚实说明该隐私保护机制。
2. **绝对禁止越权覆写 `user_locked` / `user_edited`**：
   - 凡 `authority` 为 `user_locked` 或 `user_edited` 的画像字段，AI **绝对禁止自动覆盖或宣称已修改**；仅可调用 `profile.propose_update` 提交一条待确认修订提案供用户在界面审核；
   - 本技能严格禁止调用 `memory.save_fact` 静默写入普通记忆；仅当用户主动明确提出立下新的温和约定（`soft_commitment`）时，可先调用 `memory.list_commitments` 确认活跃数量未超 3 项上限，再调用 `memory.save_commitment` 落库。
3. **遗忘操作必须直达 Tier B 确认卡片**：
   - 当用户明确点名请求彻底遗忘或删除某条长期记忆时，先调用 `memory.search` 核对并展示拟删除的唯一匹配条目详情（标题、内容与出处），若命中唯一条目必须**直接调用 `memory.forget` 弹出 Tier B 确认卡片**（在用户点击「确认执行」前不会删除库中任何记录），禁止只用纯文字索要“回复确认遗忘”而不发起工具审批卡片；若搜出多条重名候选，则先列清单请用户指定。
