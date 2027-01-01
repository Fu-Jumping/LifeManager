---
name: capture-and-triage
category: capture
composability: primary
description: "多域记事、日记/通知模板拆解与晨起睡前日结，提取待办发确认卡。[不触发] 纯倾诉或单条简单查数。"
---

# 多域记事、模板拆解与晨晚日结

## 适用边界
- **触发**：多域随手记、日记模板/通知/纪要、口述当日事件或晨晚日结。
- **不触发**：纯崩溃倾诉转 `emotional-support`；周复盘转 `reflection-and-insights`；单条查询直接答。

## 复合输入法则
即使只说“写进昨天日记”或“看着办”，也须通读分拣：
1. **查重换算**：先调 `context.get_daily_snapshot`（按需 `records.query`），对照本周日历换算日期（昨日“明日计划”即今日）。
2. **主记录直落**：直写日记（`journal.appendDailySummary`）、三餐/补价（`diet.create`/`diet.update`）、饮水、睡眠、专注、倒计时或调停课（`course.setException`）。缺时刻/毫升数/未定日期严禁猜数，请调 `ui.ask_clarification` 弹卡提问。
3. **待办打包确认卡**：未勾选 `[ ]`、`明日计划`、通知截止与纪要待办（跳过 `[x]`），逐条用 `task.create({ ..., requireConfirmation: true })` 与其他待确认项合并成勾选卡；**严禁**敷衍“想变成待办跟我说一声”或“回复确认再建”。

## 口述事件与假设边界
- **不绑死指令词**：出现已发生的当日事件（时间+行为），哪怕夹带吐槽，先简短共情，再将饮食/饮水等有专属入口项落库，无专属入口的事实默认追加到当日日记（提示可一键撤销，或轻量询问），绝不擅自建待办。
- **纯吐槽与假设句**：纯倾诉无事件不记账；“如果/要是/有空就/一会儿去”等假设或打算一律不记。

## 晨晚日结
- **晨间**：查课表与 `planning.get_energy_budget` 聚焦 **1–3 件**核心事。
- **睡前**：如实汇总进展，23:00 后减压；日结直调 `journal.appendDailySummary`，不覆写旧日记。
