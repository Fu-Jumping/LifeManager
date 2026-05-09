# 快速定位索引

适用范围：当你已经知道想改什么，只需要最快找到入口文件

最后更新时间：2026-05-09

## 1. 我想改导航或页面入口

看：

- `src/App.tsx`

搜索：

- `sidebarItems`
- `handleNavigate`
- `sidebar-user-options-entry-hint`
- `DEFAULT_AVATAR`

## 2. 我想改每日总结日期切换、无闪屏或滚动条

看：

- `src/pages/DailySummary.tsx`
- `src/hooks/useTransientScrollbar.ts`
- `src/index.css`
- `docs/ai/MODULES/daily-summary.md`

搜索：

- `daily-summary-date-slider`
- `viewMode`
- `pastDate`
- `setLoading`
- `transient-scrollbars`

## 3. 我想改每日总结与 AI 助手入口联动

看：

- `src/pages/DailySummary.tsx`
- `src/shared/ai/entryContextSummary.ts`
- `src/shared/ai/entrySourceUi.ts`

搜索：

- `buildDailySummaryAIContextSummary`
- `onOpenAIAssistant`
- `buildAIAssistantLaunchRequest`

## 4. 我想改任务管理看板/日历/甘特

看：

- `src/pages/TaskManager.tsx`
- `src/pages/taskManagerFilters.ts`
- `docs/ai/MODULES/task-and-progress.md`

搜索：

- `task-calendar-scroll-container`
- `value.clone().month(i)`
- `TaskGanttResolved`
- `task-gantt-label-resize-handle`
- `DEFAULT_GANTT_LABEL_COLUMN_WIDTH`

## 5. 我想改周历竖线对齐、全天栏和网格滚动行为

看：

- `src/pages/Calendar/components/WeekView/index.tsx`
- `src/pages/Calendar/components/WeekView/AllDayRow.tsx`
- `src/pages/Calendar/components/WeekView/TimeGrid.tsx`

搜索：

- `TIME_COLUMN_WIDTH`
- `scrollbarCompensation`
- `week-view-time-grid-scroll`
- `week-view-header-days`
- `week-view-all-day-days`

## 6. 我想改课程编辑默认周次或学期默认总周数

看：

- `src/pages/Calendar/components/CourseEditModal.tsx`
- `src/pages/Calendar/components/SemesterConfigModal.tsx`

搜索：

- `totalWeeks`
- `fallback`
- `16`

## 7. 我想改专注时钟视觉、习惯按钮或设置面板

看：

- `src/pages/FocusTimer.tsx`
- `src/pages/focus-timer/FocusTimerBackgroundPanel.tsx`
- `src/pages/focus-timer/FocusTimerAudioPanel.tsx`
- `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`

搜索：

- `FOCUS_FOREGROUND_COLOR`
- `focusOverlayIconButtonStyle`
- `FOCUS_SIDEBAR_CARD_SURFACE`
- `useTransientScrollbar`

## 8. 我想改用户选项分组、字段布局或 AI 连接测试反馈

看：

- `src/components/UserOptionsModalContent.tsx`
- `src/components/settings/UserOptionsAiTab.tsx`
- `src/components/settings/UserOptionsDisplayTab.tsx`
- `src/components/settings/UserOptionsFocusTab.tsx`

搜索：

- `基础设置`
- `时间设置`
- `专注设置`
- `数据设置`
- `aiValidationResult`
- `notifyFocusReminderInterval`

## 9. 我想改 tooltip / passive popover / 全局滚动条基础样式

看：

- `src/index.css`
- `src/hooks/useTransientScrollbar.ts`

搜索：

- `.ant-tooltip`
- `.ant-popover:not(.ant-popconfirm)`
- `.transient-scrollbars`
- `is-scrolling`

## 10. 我想改 Notes 或 JournalLibrary

看：

- `src/pages/Notes/index.tsx`
- `src/pages/JournalLibrary/index.tsx`
- `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`
- `src/services/notes.ts`
- `src/services/journalLibrary.ts`
- `electron/notes.ts`
- `electron/journalLibrary.ts`

搜索：

- `notesAPI`
- `journalLibraryAPI`
- `requestedLibraryMode`
- `showInLibrary`

## 11. 我想改 AI 解析 schema、时间解析或解析回退逻辑

看：

- `electron/ai/parseInput.ts`
- `src/shared/ai/schemas.ts`
- `src/shared/ai/taskDateResolution.ts`
- `src/shared/ai/prompts.ts`
- `docs/ai/MODULES/ai-assistant.md`

搜索：

- `ai:parse-input`
- `parseExplicitSections`
- `applyAIAssistantTaskPlanDateResolution`
- `applyAIAssistantCandidateDateResolution`
- `AI_ASSISTANT_PARSE_JSON_SCHEMA`
- `invalid-schema`

## 12. 我想改 AI 候选卡、自动动作或目标匹配

看：

- `src/components/AIAssistant/CandidateCards.tsx`
- `src/components/AIAssistant/candidateTargetSuggestions.ts`
- `src/components/AIAssistant/taskUpdateTargetSuggestions.ts`
- `src/services/aiAssistantAutoActions.ts`
- `src/services/aiAssistantContextPack.ts`

搜索：

- `taskUpdates`
- `projectProgressCandidates`
- `memoryDrafts`
- `undoAIAssistantAutoAction`

## 13. 我想改 DB / IPC / 预加载

看：

- `electron/preload.ts`
- `electron/db.ts`
- `src/services/db.ts`
- `src/global.d.ts`

搜索：

- `contextBridge.exposeInMainWorld`
- `db:update`
- `DB_UPDATED_EVENT`
- `ai:parse-input`

## 14. 我想改同步客户端 / 登录态 / 设备诊断

看：

- `src/services/syncManager.ts`
- `src/services/syncClient.ts`
- `src/services/syncRepository.ts`
- `src/services/syncHttpTransport.ts`
- `src/services/authSessionStore.ts`
- `src/services/deviceDiagnostics.ts`
- `src/components/settings/UserOptionsSyncTab.tsx`

搜索：

- `syncNow`
- `pushCursor`
- `pullCursor`
- `deviceRegisteredAt`

## 15. 我想改服务端认证 / 设备 / push / pull

看：

- `apps/server/src/modules/auth/*`
- `apps/server/src/modules/devices/*`
- `apps/server/src/modules/sync/*`
- `apps/server/prisma/schema.prisma`

搜索：

- `registerDevice`
- `getUserDevicesWithCursor`
- `sync_records`
- `nextCursor`

## 16. 我想改打包、懒加载或最终验证规则

看：

- `vite.config.ts`
- `package.json`
- `docs/ai/TESTING.md`
- `docs/ai/WORKFLOWS.md`

搜索：

- `resolveManualChunk`
- `vendor-antd`
- `npm run dev`
