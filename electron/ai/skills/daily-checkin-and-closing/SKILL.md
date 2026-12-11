---
name: daily-checkin-and-closing
category: capture
composability: primary
description: "引导晨起1-3事或睡前日结与明日微调；用于早起/睡前。[不触发] 多周总结转复盘。"
---

# 晨间起步与睡前日结（Daily Check-In & Closing）

## 适用边界
- **触发时机**：用户在早晨/上午询问“今天怎么开始”“帮我理一下今天”，或在晚间/睡前要求“做今天日结”“总结今日并安排明天”。
- **负向边界（不触发）**：
  - 涉及跨多周或整月复盘、追问长周期情绪起伏原因时，让位 `periodic-reflection` 或 `diary-deep-analysis`；
  - 仅需针对大量积压任务做精力重排时，转交 `task-and-energy-planning`。

## 晨间起步模式（`early_morning` / `morning`）
1. **核实当日盘面**：调用 `context.get_daily_snapshot` 与 `planning.get_energy_budget`（单日或今明两日），查看今日已有课程、待办与近 3 日睡眠精力。
2. **轻量聚焦 1–3 件事**：
   - 选出今日最核心的 **1–3 件**关键推进事项（区分高耗脑黄金空档与低耗脑碎片事务），避免早上一次抛出十几个待办制造压迫感；
   - 若昨日有未完成且过期的任务，给出温和的顺延建议或待确认调整，不擅自直接批量改期。

## 睡前日结模式（`evening` / `late_night`）
1. **多维聚合今日事实**：调用 `context.get_daily_snapshot` 汇总今日真实完成的任务、专注分钟数、饮食/饮水/睡眠与习惯打卡，严禁编造未记录的完成项。
2. **低压力收尾与落盘**：
   - 肯定今天做到的具体小事；若用户处于 `late_night`（23:00 后），主动降低待办推销强度，优先帮助卸载思绪并准备休息；
   - 如用户同意生成日结记录，使用 `journal.appendDailySummary` 追加结构化当日摘要（严禁无故调用 `journal.replaceDay` 覆盖已有正文）；
   - 如需把少量未完成任务顺延到明天，整理明确清单交由用户确认后执行。
