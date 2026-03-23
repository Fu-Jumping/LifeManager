# DailySummary 模块

适用范围：修改每日总结、日记联动、明日计划、今日视图逻辑、跨模块聚合展示

最后更新时间：2026-03-22

## 1. 模块角色

`DailySummary` 不是单纯的“日记编辑页”，而是多个数据源的聚合页，通常会同时读取：

- tasks
- focusLogs
- journals
- sleep / diet / water 等记录

页面入口：

- `src/pages/DailySummary.tsx`

## 2. 当前关键职责

### 2.1 视图逻辑

围绕“今日 / 昨日 / 往日”等逻辑日期进行展示。

高频相关字段或关键词：

- `viewMode`
- `logicalDate`
- `targetDate`
- `dayStartHour`

### 2.2 日记保存

当前日记保存链路不再直接整块写 `journals`，而是通过：

- `src/services/journalLibrary.ts`
- `window.journalLibraryAPI.upsertEntry`

这样主进程能同时完成：

- DB journal 更新
- Markdown 镜像同步

### 2.3 明日计划同步

`tomorrowPlan` 仍属于 `DailyJournal` 结构的一部分，修改相关逻辑时通常也要关注：

- `tomorrowPlan`
- 当前日期 journal 与次日关系

### 2.4 与项目型任务联动

DailySummary 还会受任务可见性规则影响，相关逻辑不只在页面里，也在：

- `src/services/projectCollections.ts`
- `src/services/projectRules.ts`

## 3. 高频修改入口

### 3.1 改日记相关

先看：

- `src/pages/DailySummary.tsx`
- `src/services/journalLibrary.ts`
- `electron/journalLibrary.ts`

### 3.2 改明日计划

先看：

- `src/pages/DailySummary.tsx`
- `src/pages/DailySummary.TomorrowPlanSync.test.tsx`

### 3.3 改今日专注空状态或统计展示

先看：

- `src/pages/DailySummary.FocusEmptyState.test.tsx`
- `src/pages/DailySummary.LiveStats.test.tsx`

### 3.4 改进入日记库入口

先看：

- `src/pages/DailySummary.JournalLibrary.test.tsx`
- `src/App.tsx`

## 4. 高频测试入口

- `src/pages/DailySummary.*.test.tsx`
- `src/pages/DailySummary.JournalLibrary.test.tsx`
- `src/pages/DailySummary.TomorrowPlanSync.test.tsx`
- `src/pages/DailySummary.FocusEmptyState.test.tsx`

## 5. 搜索关键词

- `journalLibraryAPI.upsertEntry`
- `tomorrowPlan`
- `daily-summary-topbar-journal-button`
- `DB_UPDATED_EVENT`
