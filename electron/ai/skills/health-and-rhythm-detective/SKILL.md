---
name: health-and-rhythm-detective
category: analysis
composability: primary
allowed-tools:
  - patterns.correlate
  - planning.get_energy_budget
  - records.query
  - context.get_daily_snapshot
  - journal.read_range
  - records.search_fulltext
  - dietFavorites.list
  - memory.search
  - memory.list_commitments
  - memory.save_commitment
  - profile.get
  - diet.create
  - diet.update
  - diet.softDelete
  - dietFavorite.upsert
  - dietFavorite.soft_delete
  - water.setAmount
  - water.set_goal
  - water.softDeleteIntake
  - water.restore_intake
  - sleep.upsert
  - sleep.batch_upsert
  - sleep.softDelete
  - habit.checkIn
  - habit.update
  - habitRecord.soft_delete
  - journal.appendDailySummary
  - skills.load
  - skills.read_reference
description: "先调 patterns.correlate 查作息饮食关联，样本<5天必声明。[不触发] 纯崩溃求安慰。"
---

# 跨维度作息、饮食、饮水与情绪侦探（Health & Rhythm Detective）

## 适用边界
- **触发时机**：用户想分析近期睡眠好坏原因、饮食（油腻/清淡/餐后感受）与精力或情绪之间的关联、饮水习惯评估，或询问作息节奏为何波动。
- **负向边界（不触发）**：
  - 用户处于强烈情绪崩溃状态且只是求安慰倾听（并无实际数据分析需求）时，让位 `emotional-support`；
  - 仅单次记一杯水、记一顿饭或修改昨晚睡眠记录时，不需加载本分析技能；
  - 全周期综合任务/专注/日记复盘信，转 `periodic-reflection`。

## 强制实据与样本数诚实守卫
1. **必须先调用 `patterns.correlate`**：
   - 按提问涉及的维度组合传入 `dimensions`（从 `mood | sleep | diet | water | focus | habits` 中选择至少 2 项），必要时补查 `records.query`（如 `sleepRecords`、`dietRecords`、`waterRecords`）或 `journal.read_range` 核实原始细节与标签。
2. **硬性约束：明确告知有效记录天数与低记录提示**：
   - 回答中**必须**用自然中文明确写出对齐后的有效记录天数（即工具返回的 `validSampleDays`，但不要写 `N = X` 或 `sampleDays` 等统计英文代号，而是说「有记录的天数」或「近 X 天有效记录」）；
   - **当 `validSampleDays < 5` 时**：必须主动、醒目地附上“**最近同时有记录的天数只有 X 天（不足 5 天），以下仅作初步线索参考，不宜当成必然规律或医学结论**”的诚实提示，也不要向用户输出 `strong` / `positive` 等英文词或相关系数技术术语，严禁根据 1–4 天数据强行编造因果。
3. **非医疗边界与温和建议**：
   - 保持生活节律观察者视角，不做临床医学诊断；若长期严重失眠或身体持续不适，提醒关注专业医疗建议；
   - 给出 1–2 个低门槛的观察实验（如连续记录 5 天睡前手机/饮食标签对比变化）；
   - 当用户只是随口吐槽昨晚没睡好、并未要求补记睡眠数据时，只给温和的节律调整建议即可，绝不在回复结尾顺口邀约“随时告诉我帮你把入睡和起床时间记准”。
