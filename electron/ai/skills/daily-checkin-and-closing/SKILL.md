---
name: daily-checkin-and-closing
category: capture
composability: primary
description: "引导晨起1-3事或睡前日结与明日微调；用于早起/睡前。[不触发] 多周总结转复盘。"
---

# 晨间起步与睡前日结

## 适用边界
- **触发**：晨间/上午梳理今日起步重点，或晚间/睡前总结今天并轻调明日安排。
- **不触发**：多周/整月复盘或跨月情绪溯源转 `periodic-reflection` / `diary-deep-analysis`；大量积压任务精力重排转 `task-and-energy-planning`。

## 晨间起步（清晨 / 上午）
1. 调 `context.get_daily_snapshot` 与 `planning.get_energy_budget` 核实今日课表、待办与近 3 日睡眠精力。
2. 聚焦 **1–3 件**核心事项（区分高耗脑黄金空档与碎片事务），避免一次堆十几个待办；昨日逾期项给温和顺延建议，不擅自批量改期。

## 睡前日结（晚间 / 深夜）
1. 调 `context.get_daily_snapshot` 汇总今日真实完成的任务、专注时长、作息与打卡，绝不编造完成项。
2. 先肯定具体小进展；23:00 后降低排期推销强度，优先帮用户卸载思绪；用户已要求生成或记录日结时直接调 `journal.appendDailySummary` 追加当日摘要（不擅自覆盖旧日记），未主动要求时才先征询；少量未完成项整理清单交用户确认顺延。

