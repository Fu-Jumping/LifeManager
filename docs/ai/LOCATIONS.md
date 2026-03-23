# 快速定位索引

适用范围：当你已经知道想改什么，只需要最快找到入口文件

最后更新时间：2026-03-22

## 1. 我想改导航或页面入口

看：

- `src/App.tsx`

搜索：

- `initialItems`
- `sidebarItems`
- `handleNavigate`

## 2. 我想改每日总结

看：

- `src/pages/DailySummary.tsx`
- `docs/ai/MODULES/daily-summary.md`

搜索：

- `viewMode`
- `tomorrowPlan`
- `journalLibraryAPI.upsertEntry`

## 3. 我想改日记库

看：

- `src/pages/JournalLibrary/index.tsx`
- `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`
- `src/services/journalLibrary.ts`
- `electron/journalLibrary.ts`
- `docs/ai/MODULES/notes-and-journals.md`

搜索：

- `journal-library:`
- `showInLibrary`
- `readDir`
- `writeFile`

## 4. 我想改 Notes

看：

- `src/pages/Notes/index.tsx`
- `src/pages/Notes/components/FileSidebar/FileTree.tsx`
- `src/pages/Notes/components/Editor/MdxEditorWrapper.tsx`
- `src/services/notes.ts`
- `electron/notes.ts`
- `docs/ai/MODULES/notes-and-journals.md`

搜索：

- `notesAPI`
- `requestedLibraryMode`
- `exportPDF`
- `importMarkdown`

## 5. 我想改任务管理或进度型任务

看：

- `src/pages/TaskManager.tsx`
- `src/services/projectRules.ts`
- `src/services/progressRecords.ts`
- `src/components/ProgressTaskItem.tsx`
- `src/components/ProgressTaskInfoModal.tsx`
- `docs/ai/MODULES/task-and-progress.md`

搜索：

- `projectMeta`
- `progressConfig`
- `ProgressRecord`

## 6. 我想改专注时钟

看：

- `src/pages/FocusTimer.tsx`
- `src/services/focusService.ts`
- `src/utils/focusTimer.ts`

搜索：

- `crossMidnight`
- `sessionId`
- `supplementary`

## 7. 我想改周历 / 课程 / 周回顾

看：

- `src/pages/Calendar/index.tsx`
- `src/pages/Calendar/components/*`

搜索：

- `WeeklyReviewModal`
- `Semester`
- `CourseException`

## 8. 我想改统计页

看：

- `src/pages/Statistics/index.tsx`
- `src/pages/Statistics/components/*`

搜索：

- `rangeType`
- `ProgressStatistics`
- `SleepStatistics`

## 9. 我想改主题或设置

看：

- `src/context/ThemeProvider.tsx`
- `src/context/ThemeContext.tsx`
- `src/styles/themes.css`
- `src/components/UserOptionsModalContent.tsx`
- `docs/ai/MODULES/theme-and-settings.md`

搜索：

- `ThemeProvider`
- `showSplashScreen`
- `buttonSfxEnabled`

## 10. 我想改 DB / IPC / 预加载

看：

- `electron/db.ts`
- `electron/preload.ts`
- `src/services/db.ts`
- `src/global.d.ts`

搜索：

- `contextBridge.exposeInMainWorld`
- `db:update`
- `DB_UPDATED_EVENT`
