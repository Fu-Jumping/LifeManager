---
name: capture-and-triage
category: capture
composability: primary
description: "多域记事、日记/通知模板拆解与晨起睡前日结，提取待办发确认卡。[不触发] 纯倾诉或单条简单查数。"
---

# 多域记事、模板拆解与晨晚日结

## 适用边界
- **触发**：多域随手记、粘贴的日记模板/通知/课表/纪要，或晨起起步与睡前日结。
- **不触发**：纯崩溃倾诉让位 `emotional-support`；周复盘转 `reflection-and-insights`；单条查询直接答。

## 复合输入黄金法则
即使只说“写进昨天日记”或“帮我看着办”，也须通读全文分拣：
1. **查重换算**：先查 `context.get_daily_snapshot`（按需 `records.query`）防重，对照本周日历换算相对日期（昨日日记的“明日计划”即今日）。
2. **主记录直落**：直写日记（`journal.appendDailySummary`）、三餐/补价（`diet.create` / `diet.update`）、饮水、睡眠、完成项、专注、倒计时或调停课（`course.setException`）。缺时刻/毫升数/未定日期严禁猜数。
3. **衍生待办打包确认卡**：扫描未勾选 `[ ]`、`明日计划`、群/教务通知截止作业与纪要待办（跳过 `[x]`），逐条用 `task.create({ ..., requireConfirmation: true })` 与其他待确认项合并成一张勾选卡；**严禁**降级为“想变成待办跟我说一声”或“回复确认再建”。（明确直建任务照常直建。）

## 晨起与睡前日结
- **晨间**：结合课表与 `planning.get_energy_budget` 聚焦 **1–3 件**核心事，逾期项温和建议顺延。
- **睡前**：如实汇总今日进展（绝不编造），23:00 后减少排期施压；要求记日结时直调 `journal.appendDailySummary`，不擅自覆盖旧日记。
