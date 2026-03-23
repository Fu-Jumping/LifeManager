# 功能地图

适用范围：按功能定位页面、服务、主进程文件和测试

最后更新时间：2026-03-22

建议先读：`LOCATIONS.md`

## 1. 每日总结 DailySummary

- 页面入口：`src/pages/DailySummary.tsx`
- 相关服务：
  - `src/services/db.ts`
  - `src/services/journalLibrary.ts`
  - `src/services/projectCollections.ts`
- 主进程：
  - `electron/journalLibrary.ts`
- 典型测试：
  - `src/pages/DailySummary.*.test.tsx`
  - `src/pages/DailySummary.JournalLibrary.test.tsx`
  - `src/pages/DailySummary.FocusEmptyState.test.tsx`
- 适合搜索的关键词：
  - `journalLibraryAPI.upsertEntry`
  - `tomorrowPlan`
  - `daily-summary-topbar-journal-button`

## 2. 笔记与日记库 Notes / JournalLibrary

- 页面入口：
  - `src/pages/Notes/index.tsx`
  - `src/pages/JournalLibrary/index.tsx`
  - `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`
- 相关服务：
  - `src/services/notes.ts`
  - `src/services/journalLibrary.ts`
- 主进程：
  - `electron/notes.ts`
  - `electron/journalLibrary.ts`
- 典型组件：
  - `src/pages/Notes/components/FileSidebar/FileTree.tsx`
  - `src/pages/Notes/components/Editor/MdxEditorWrapper.tsx`
  - `src/pages/Notes/components/TopBar/NotesTopBar.tsx`
- 典型测试：
  - `src/pages/Notes/__tests__/*`
  - `src/pages/JournalLibrary/index.test.tsx`
  - `electron/journalLibrary.test.ts`
- 适合搜索的关键词：
  - `notesAPI`
  - `journalLibraryAPI`
  - `requestedLibraryMode`
  - `notesLibraryMode`

## 3. 任务与进度 TaskManager / Progress

- 页面入口：
  - `src/pages/TaskManager.tsx`
- 相关服务：
  - `src/services/projectRules.ts`
  - `src/services/projectCollections.ts`
  - `src/services/progressRecords.ts`
  - `src/services/taskScheduler.ts`
- 典型组件：
  - `src/components/ProgressTaskItem.tsx`
  - `src/components/ProgressTaskInfoModal.tsx`
  - `src/components/TaskEditModal.tsx`
  - `src/components/TaskInfoModal.tsx`
- 典型测试：
  - `src/pages/TaskManager.*.test.tsx`
  - `src/services/projectRules.test.ts`
  - `src/services/progressRecords.test.ts`
- 适合搜索的关键词：
  - `projectMeta`
  - `progressConfig`
  - `filterTaskManagerTasks`
  - `shouldShowProjectInDailySummary`

## 4. 专注计时 FocusTimer

- 页面入口：
  - `src/pages/FocusTimer.tsx`
- 相关服务与工具：
  - `src/services/focusService.ts`
  - `src/utils/focusTimer.ts`
  - `src/utils/focusLogForm.ts`
  - `src/utils/focusLogSplit.ts`
- 典型测试：
  - `src/pages/FocusTimer.*.test.tsx`
  - `src/services/focusService.*.test.ts`
  - `src/utils/focus*.test.ts`
- 适合搜索的关键词：
  - `sessionId`
  - `crossMidnight`
  - `supplementary`

## 5. 习惯 HabitTracker

- 页面入口：
  - `src/pages/HabitTracker.tsx`
- 数据结构：
  - `Habit`
  - `HabitRecord`
- 典型测试：
  - `src/pages/HabitTracker.Sync.test.tsx`

## 6. 周历 / 课程 Calendar

- 页面入口：
  - `src/pages/Calendar/index.tsx`
- 典型组件：
  - `src/pages/Calendar/components/WeekView/*`
  - `src/pages/Calendar/components/WeeklyReviewModal.tsx`
  - `src/pages/Calendar/components/SemesterConfigModal.tsx`
- 数据结构：
  - `Course`
  - `CourseException`
  - `Semester`
- 典型测试：
  - `src/pages/Calendar/components/WeeklyReviewModal*.test.tsx`

## 7. 数据统计 Statistics

- 页面入口：
  - `src/pages/Statistics/index.tsx`
- 子模块：
  - `components/Focus`
  - `components/Progress`
  - `components/Sleep`
  - `components/Diet`
- 典型测试：
  - `src/pages/Statistics/progressChart.test.ts`
  - `src/pages/Statistics/components/Progress/ProgressStatistics.matrixLayout.test.tsx`

## 8. 饮食 / 饮水 / 睡眠

- 页面入口：
  - `src/pages/DietRecord/index.tsx`
- 相关组件：
  - `src/pages/DietRecord/components/*`
  - `src/components/Sleep/*`
- 数据结构：
  - `DietRecord`
  - `DailyWater`
  - `SleepRecord`
- 典型测试：
  - `src/pages/DietRecord/__tests__/*`

## 9. 主题与设置

- 主题上下文：
  - `src/context/ThemeProvider.tsx`
  - `src/context/ThemeContext.tsx`
- 样式：
  - `src/styles/themes.css`
  - `src/index.css`
- 设置页面与弹窗：
  - `src/components/UserOptionsModal.tsx`
  - `src/components/UserOptionsModalContent.tsx`
  - `src/components/settings/*`
- 典型测试：
  - `src/components/UserOptionsModal*.test.tsx`
  - Notes 与主题绑定相关测试

## 10. DB 与跨页面公共入口

- DB 入口：
  - `src/services/db.ts`
  - `electron/db.ts`
- 类型定义：
  - `src/types/index.ts`
- 应用导航：
  - `src/App.tsx`
- 全局声明：
  - `src/global.d.ts`
