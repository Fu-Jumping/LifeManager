# DailySummary 模块

适用范围：修改每日总结、日记联动、明日计划、今日视图逻辑、日期切换与导出联动

最后更新时间：2026-05-09

## 1. 模块角色

`DailySummary` 是聚合页，不是单一编辑器。常同时读取：

- tasks / taskOccurrences
- focusLogs
- habits / habitRecords
- journals
- sleep / diet / water
- aiMemoryCards（只做上下文摘要输入，不直接在该页编辑）

页面入口：

- `src/pages/DailySummary.tsx`

## 2. 当前关键职责

### 2.1 三态日期视图与逻辑日期

当前统一为三态：`today`、`yesterday`、`past`（UI 文案为 `今日 / 昨日 / 自选`）。

关键点：

- 三态胶囊滑块统一定位，不再使用 `Segmented + 额外按钮` 拼接
- `past` 选项内置日期选择能力
- 首屏后切日期不再触发整页 loading

高频关键词：

- `viewMode`
- `pastDate`
- `currentDate`
- `daily-summary-date-slider`

### 2.2 日记保存链路

仍通过 `journalLibrary` 命令边界保存，不直接整块覆写 `journals`：

- `src/services/journalLibrary.ts`
- `window.journalLibraryAPI.upsertEntry`

### 2.3 今日缺失日记的局部补建

当 `viewMode === 'today'` 且当日日记缺失时，仅做局部补建并异步持久化，不重置全页。

### 2.4 明日计划与任务联动

`tomorrowPlan` 已从主界面草稿输入里淡出，页面以任务计划为主。

相关入口：

- `src/pages/DailySummary.TomorrowPlanSync.test.tsx`
- `src/components/TomorrowPlanningModal.*.test.tsx`

### 2.5 页面滚动与导出联动

- 页面主滚动区接入 transient scrollbar
- 导出图数据由 `buildDailySummaryExportData` 统一组织

### 2.6 DailySummary 到 AI 的上下文摘要

页面顶部 AI 入口仍然只传一个 `contextSummary` 字符串，但当前会在 `src/pages/DailySummary.tsx` 内先把多模块信息压成稳定摘要，重点包括：

- 睡眠：
  - `bedTime / wakeTime / duration / quality`
  - 睡眠标签
  - 入睡耗时
  - 夜醒次数
  - 起床精力
  - 最多 2 段午睡摘要
- 饮食：
  - 餐数
  - 最多 3 条重点餐次
  - 每条重点餐次用 `餐次 + 名称` 表达
  - 按需补 `feeling / tags / cost`

当前设计目标：

- 让 AI 更容易把睡眠和饮食细节拆进 `sleepCandidate / dietCandidates`
- 不把长 memo、图片信息、自由文本噪声重新灌回 prompt

## 3. 高频修改入口

### 3.1 改日期切换、默认视图、无闪屏切换

先看：

- `src/pages/DailySummary.tsx`
- `src/pages/DailySummary.PastButton.test.tsx`

### 3.2 改日记保存、模板、显示到日记库

先看：

- `src/pages/DailySummary.tsx`
- `src/services/journalLibrary.ts`
- `electron/journalLibrary.ts`

### 3.3 改 AI 上下文入口与来源状态恢复

先看：

- `src/pages/DailySummary.tsx`
- `src/shared/ai/entryContextSummary.ts`
- `src/shared/ai/entrySourceUi.ts`

### 3.4 改导出图字段映射

先看：

- `src/components/DailySummaryExport.tsx`
- `src/utils/dailySummaryExport.ts`
- `src/utils/exportRender.ts`

## 4. 高频测试入口

- `src/pages/DailySummary.PastButton.test.tsx`
- `src/pages/DailySummary.JournalLibrary.test.tsx`
- `src/pages/DailySummary.TomorrowPlanSync.test.tsx`
- `src/pages/DailySummary.SupplementaryButton.test.tsx`
- `src/pages/DailySummary.DayStartDefaultView.test.tsx`

## 5. 搜索关键词

- `daily-summary-date-slider`
- `viewMode`
- `pastDate`
- `journalLibraryAPI.upsertEntry`
- `useTransientScrollbar`
- `buildDailySummaryAIContextSummary`
