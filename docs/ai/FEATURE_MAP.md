# 功能地图

适用范围：按功能定位页面、服务、主进程文件和测试

最后更新时间：2026-06-06

建议先读：`LOCATIONS.md`

## 1. 每日总结 DailySummary

- 页面入口：
  - `src/pages/DailySummary.tsx`
- 相关服务：
  - `src/services/db.ts`
  - `src/services/journalLibrary.ts`
  - `src/services/projectCollections.ts`
  - `src/shared/ai/entryContextSummary.ts`
- 近期收口点：
  - 三态日期胶囊（`今日 / 昨日 / 自选`）统一滑块
  - 首屏后切日期不再回到整页 loading
  - 页面滚动容器接入 transient scrollbar
- 典型测试：
  - `src/pages/DailySummary.PastButton.test.tsx`
  - `src/pages/DailySummary.JournalLibrary.test.tsx`
  - `src/pages/DailySummary.TomorrowPlanSync.test.tsx`
- 适合搜索的关键词：
  - `daily-summary-date-slider`
  - `viewMode`
  - `pastDate`
  - `useTransientScrollbar`
  - `buildDailySummaryAIContextSummary`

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
- 典型测试：
  - `src/pages/Notes/__tests__/*`
  - `src/pages/JournalLibrary/index.test.tsx`
  - `electron/journalLibrary.test.ts`
- 适合搜索的关键词：
  - `notesAPI`
  - `journalLibraryAPI`
  - `requestedLibraryMode`
  - `showInLibrary`

## 3. 任务与进度 TaskManager / Progress

- 页面入口：
  - `src/pages/TaskManager.tsx`
- 相关命令与服务：
  - `src/commands/taskProgress.ts`
  - `src/repositories/progressRepository.ts`
  - `src/services/taskProgressMetrics.ts`
  - `src/services/projectRules.ts`
  - `src/services/projectCollections.ts`
- 近期收口点：
  - 日历月份下拉按 `value.clone().month(i)` 生成
  - 甘特图左列宽度会话内可拖拽
  - 表格/日历/甘特滚动容器接入 transient scrollbar
- 典型测试：
  - `src/pages/TaskManager.ColorAndRecycle.test.tsx`
  - `src/pages/TaskManager.GanttGridRegression.test.tsx`
  - `src/pages/TaskManager.progressDisplay.test.tsx`
- 适合搜索的关键词：
  - `task-calendar-scroll-container`
  - `TaskGanttResolved`
  - `task-gantt-label-resize-handle`
  - `DEFAULT_GANTT_LABEL_COLUMN_WIDTH`
  - `filterTaskManagerTasks`

## 4. 专注计时 FocusTimer

- 页面入口：
  - `src/pages/FocusTimer.tsx`
- Headless hooks：
  - `src/pages/focus-timer/useFocusSessionBridge.ts`
  - `src/pages/focus-timer/useFocusTimerController.ts`
  - `src/pages/focus-timer/useFocusDisplaySettings.ts`
  - `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - `src/pages/focus-timer/useFocusTimerMedia.ts`
  - `src/pages/focus-timer/useFocusTargets.ts`
  - `src/pages/focus-timer/useFocusRecords.ts`
- Scene / UI components：
  - `src/focus-floating/FocusFloatingWindowApp.tsx`
  - `src/pages/focus-timer/FocusTimerGardenScene.tsx`
  - `src/pages/focus-timer/FocusFullscreenScene.tsx`
  - `src/pages/focus-timer/FocusMainCard.tsx`
  - `src/pages/focus-timer/FocusGoalCard.tsx`
  - `src/pages/focus-timer/FocusGrowthPanel.tsx`
  - `src/pages/focus-timer/FocusContentPicker.tsx`
  - `src/pages/focus-timer/FocusRecentRecords.tsx`
  - `src/pages/focus-timer/FocusTargetRow.tsx`
- 相关服务与工具：
  - `src/shared/focusSessionTypes.ts`
  - `src/pages/focus-timer/focusDisplaySettings.ts`
  - `src/focus-floating/focusFloatingDisplaySettings.ts`
  - `src/commands/focus.ts`
  - `src/utils/focusTimer.ts`
  - `src/hooks/useTransientScrollbar.ts`
  - `src/assets/figma-greenhouse/figmaAssetManifest.ts`
  - `scripts/visual-qa/figma-greenhouse-parity.mjs`
- 主进程：
  - `electron/focusSessionRuntime.ts`
  - `electron/focusSessionCommandAdapter.ts`
  - `electron/focusFloatingWindow.ts`
  - `electron/main.ts`
  - `electron/preload.ts`
- 近期收口点：
  - 2026-05-27 已按 `.figma/37_210` 从干净基线重做为温室执行台：普通页 scenic/full-bleed，右侧复合计时主卡，左侧今日目标，成长预览与真实 `focusLogs` 派生成就
  - 全屏态为独立沉浸窗，用户自选背景只作用于右侧计时氛围窗和全屏态，不替换整页温室背景
  - Focus 视觉 QA 已纳入 `figma-greenhouse-parity.mjs`，截图覆盖 1920x1080、2048x1216、1180x860
  - 背景/音频/显示设置面板保持懒加载
  - 2026-06-05 新增 Electron 专注悬浮窗：主卡可手动打开，独立 renderer surface 通过 `focusFloating=1` 分流，置顶、关闭只隐藏，并与主页面订阅同一个主进程 session snapshot
  - 2026-06-06 修复专注显示设置消费链路：`settings.focus.display` 统一影响普通主卡、全屏沉浸窗和悬浮窗；支持计时 / 真实时钟 / 双显、12/24 小时制、真实时钟秒数、字体和主时间字号
  - 悬浮窗本地显示偏好保存在 `focusFloatingWindow.display`，支持 `compact 220x96`、`standard 260x128`、`bar 320x72` 三档预设、任务名显隐和 `220..420` / `72..220` 自定义宽高，不进入同步合同
  - 悬浮窗 renderer 通过实际宽高推导 `bar / stack / standard` 响应式布局，并在入口层填满视口；窗口本体使用非透明原生可缩放 `BrowserWindow`，避免透明窗口导致 Windows 边缘 resize 失效
  - 专注会话保存从 renderer 页面移到主进程 runtime + command adapter，必须继续复用 `src/commands/focus.ts` 的跨午夜、dailyStats、任务耗时、习惯记录和 progress 派生链路
- 典型测试：
  - `electron/focusSessionRuntime.test.ts`
  - `electron/focusSessionCommandAdapter.test.ts`
  - `electron/focusFloatingWindow.test.ts`
  - `src/focus-floating/focusFloatingDisplaySettings.test.ts`
  - `src/pages/focus-timer/focusDisplaySettings.test.ts`
  - `src/pages/focus-timer/useFocusDisplaySettings.test.tsx`
  - `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
  - `src/pages/focus-timer/useFocusTimerController.test.tsx`
  - `src/pages/focus-timer/useFocusSessionBridge.test.tsx`
  - `src/pages/focus-timer/useFocusTargets.test.tsx`
  - `src/pages/focus-timer/useFocusRecords.test.tsx`
  - `src/pages/focus-timer/FocusTimerGardenScene.test.tsx`
  - `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - `src/pages/FocusTimer.visualContrast.test.tsx`
  - `src/pages/FocusTimer.settingsButtons.test.tsx`
  - `src/pages/FocusTimer.lazyPanels.test.tsx`
  - `src/pages/FocusTimer.pauseResume.test.tsx`
  - `src/pages/FocusTimer.notificationSync.test.tsx`
  - `src/pages/FocusTimer.crossMidnight.test.tsx`
  - `src/App.scenicPageLayout.test.tsx`
  - `src/assets/figma-greenhouse/figmaAssetManifest.test.ts`
- 适合搜索的关键词：
  - `FocusSessionSnapshot`
  - `focus.display`
  - `focusFloatingWindow.display`
  - `buildFocusTimeDisplay`
  - `focus-floating-window`
  - `focusFloating`
  - `focus-session:snapshot`
  - `focus-greenhouse-scene`
  - `focus-fullscreen-scene`
  - `focus-control-buttons`
  - `FocusControlButtons`
  - `mpnkv0zl-z71efwx.svg`
  - `成长预览`
  - `refreshFocusRecords`

## 5. 习惯 HabitTracker

- 页面入口：
  - `src/pages/HabitTracker.tsx`
- 相关数据：
  - `Habit`
  - `HabitRecord`
- 典型测试：
  - `src/pages/HabitTracker.Sync.test.tsx`

## 6. 倒计时 CountdownTimer

- 页面入口：
  - `src/pages/CountdownTimer.tsx`
- 典型测试：
  - `src/pages/CountdownTimer.test.tsx`
  - `src/pages/CountdownTimer.lazyTimeUtils.test.tsx`
- 适合搜索的关键词：
  - `targetDate`
  - `getTimeRemaining`
  - `getProgress`

## 7. 周历 / 课程 Calendar

- 页面入口：
  - `src/pages/Calendar/index.tsx`
- 关键组件：
  - `src/pages/Calendar/components/WeekView/index.tsx`
  - `src/pages/Calendar/components/WeekView/AllDayRow.tsx`
  - `src/pages/Calendar/components/WeekView/TimeGrid.tsx`
  - `src/pages/Calendar/components/CourseEditModal.tsx`
  - `src/pages/Calendar/components/SemesterConfigModal.tsx`
- 近期收口点：
  - 上方日期栏 / 全天栏 / 下方网格通过滚动条占位补偿对齐
  - 全天栏内层滚动不再拉偏列边界
  - 课程新增时间段周次默认读取当前学期 `totalWeeks`（fallback `16`）
  - 2026-05-24 后页面外壳采用共享温室工作台：`src/styles/greenhouse.css` 提供背景、石墙贴边、浅色双边框与 WeekView 视觉类
- 典型测试：
  - `src/pages/Calendar/components/WeekView/WeekView.layout.test.tsx`
  - `src/pages/Calendar/components/CourseEditModal.commands.test.tsx`
  - `src/pages/Calendar/components/SemesterConfigModal.commands.test.tsx`
- 适合搜索的关键词：
  - `TIME_COLUMN_WIDTH`
  - `scrollbarCompensation`
  - `week-view-time-grid-scroll`
  - `rightPadding`

## 8. 数据统计 Statistics

- 页面入口：
  - `src/pages/Statistics/index.tsx`
- 子模块：
  - `src/pages/Statistics/components/Focus/*`
  - `src/pages/Statistics/components/Progress/*`
  - `src/pages/Statistics/components/Sleep/*`
  - `src/pages/Statistics/components/Diet/*`
- 典型测试：
  - `src/pages/Statistics/progressChart.test.ts`
  - `src/pages/Statistics/components/Progress/ProgressStatistics.matrixLayout.test.tsx`

## 9. 饮食 / 饮水 / 睡眠

- 页面入口：
  - `src/pages/HealthRecord/index.tsx`
  - `src/pages/DietRecord/index.tsx`
  - `src/components/Sleep/*`
- 近期收口点：
  - 侧边栏入口统一改为 `健康记录`，页面分区为 `睡眠` 与 `饮食/饮水`
  - 睡眠分区支持主记录编辑、午睡补记、趋势洞察、历史列表和手动 CSV 导入
  - `DietRecord` 页面入口保留为兼容导出，实际承接到 `HealthRecord`
  - 饮食页改为左侧常驻快速录入、右侧当天时间线的双栏结构
  - 新增 `常吃列表`，支持从已记录卡片收藏，也支持直接把表单保存为常吃
  - 新增与编辑统一走左侧录入卡，图片改为时间线卡片内展示，`icons` 继续兼容旧 `icon`
- 典型测试：
  - `src/pages/DietRecord/__tests__/*`
  - `src/pages/DietRecord/components/DietQuickEntryCard.test.tsx`
  - `src/pages/DietRecord/components/DietFavoritesPanel.test.tsx`
  - `src/components/Sleep/*.test.tsx`
- 关键组件 / 命令：
  - `src/pages/DietRecord/components/DietQuickEntryCard.tsx`
  - `src/pages/DietRecord/components/DietFavoritesPanel.tsx`
  - `src/pages/DietRecord/components/DietTimeline.tsx`
  - `src/pages/DietRecord/components/WaterTracker.tsx`
  - `src/commands/wellness.ts`

## 10. 主题与用户选项

- 主题上下文与样式：
  - `src/context/ThemeProvider.tsx`
  - `src/styles/themes.css`
  - `src/index.css`
- 设置入口：
  - `src/components/UserOptionsModalContent.tsx`
  - `src/components/settings/UserOptions*.tsx`
- 近期收口点：
  - 标签命名重组为 `基础设置 / 时间设置 / 专注设置 / 数据设置`
  - AI 连接测试结果采用图标 + 文案四态
  - tooltip 与 passive popover 统一黑色圆角气泡
  - 页面级滚动容器统一 transient scrollbar（thumb-only）
- 典型测试：
  - `src/components/UserOptionsModal.*.test.tsx`
  - `src/App.aiAssistantSurface.test.tsx`
- 适合搜索的关键词：
  - `normalizeUserOptionsTab`
  - `notifyFocusReminderInterval`
  - `transient-scrollbars`
  - `ant-tooltip`
  - `ant-popover:not(.ant-popconfirm)`

## 11. AI 助手与解析链路

- 页面与组件：
  - `src/pages/AIAssistant/index.tsx`
  - `src/components/AIAssistant/*`
- 解析与提示词：
  - `electron/ai/parseInput.ts`
  - `src/shared/ai/prompts.ts`
  - `src/shared/ai/schemas.ts`
  - `src/shared/ai/taskDateResolution.ts`
- 近期收口点：
  - `dailySummaryDraft.appendText` 在 parse 阶段会规范成 markdown（优先 `## 学习情况 / ## 今日生活`，否则 `## 今日记录` + 列表）
- Provider 与连接：
  - `electron/ai/providerRegistry.ts`
  - `electron/ai/providers/*`
  - `electron/ai/providerValidation.ts`
  - `src/services/aiConnectionValidation.ts`
- 典型测试：
  - `electron/ai/parseInput.test.ts`
  - `src/shared/ai/schemas.test.ts`
  - `src/shared/ai/taskDateResolution.test.ts`
  - `src/pages/AIAssistant/index.test.tsx`
- 适合搜索的关键词：
  - `ai:parse-input`
  - `AI_ASSISTANT_PARSE_JSON_SCHEMA`
  - `parseExplicitSections`
  - `formatDailySummaryAppendTextAsMarkdown`
  - `applyAIAssistantTaskPlanDateResolution`
  - `applyAIAssistantCandidateDateResolution`

## 12. DB 与跨页面公共入口

- DB 入口：
  - `src/services/db.ts`
  - `electron/db.ts`
- 类型定义：
  - `src/types/index.ts`
- 应用导航：
  - `src/App.tsx`
- 近期收口点：
  - 侧边栏用户卡片新增用户选项入口提示图标
  - 默认头像 fallback 统一 `DEFAULT_AVATAR`

## 13. 同步客户端 / 账号壳层 / 设备诊断

- 主要入口：
  - `src/services/authSessionStore.ts`
  - `src/services/syncManager.ts`
  - `src/services/syncClient.ts`
  - `src/services/syncRepository.ts`
  - `src/services/syncHttpTransport.ts`
  - `src/services/deviceDiagnostics.ts`
- 典型 UI：
  - `src/components/settings/UserOptionsSyncTab.tsx`
  - `src/components/UserOptionsModalContent.tsx`
- 典型测试：
  - `src/services/syncManager.test.ts`
  - `src/services/deviceDiagnostics.test.ts`
  - `src/components/UserOptionsModal.syncShell.test.tsx`

## 14. 共享同步协议 Sync Contract

- 共享类型：
  - `src/types/sync.ts`
- 典型测试：
  - `src/types/sync.contract.test.ts`
- 适合搜索的关键词：
  - `SyncRecordEnvelope`
  - `SyncCursor`
  - `idempotencyKey`
  - `compareSyncCursorPosition`

## 15. 服务端 Auth / Devices / Sync

- 服务端入口：
  - `apps/server/src/main.ts`
  - `apps/server/src/app.module.ts`
- 认证：
  - `apps/server/src/modules/auth/*`
- 设备：
  - `apps/server/src/modules/devices/*`
- 同步：
  - `apps/server/src/modules/sync/*`
- 数据模型：
  - `apps/server/prisma/schema.prisma`
  - `apps/server/prisma/migrations/*`
- 典型测试：
  - `apps/server/test/devices.register.e2e-spec.ts`
  - `apps/server/test/sync.push.e2e-spec.ts`
  - `apps/server/test/sync.pull.e2e-spec.ts`
  - `apps/server/test/desktop-sync-roundtrip.sync-spec.ts`

## 16. 构建体积优化 / 懒加载边界

- 主要入口：
  - `src/App.tsx`
  - `src/services/settingsSnapshot.ts`
  - `src/components/settings/UserOptions*.tsx`
  - `vite.config.ts`
  - `package.json`
- 典型测试：
  - `src/App.lazy*.test.tsx`
  - `src/pages/*lazy*.test.tsx`
  - `src/components/*lazy*.test.tsx`
- 适合搜索的关键词：
  - `resolveManualChunk`
  - `vendor-antd`
  - `vendor-mdxeditor`
  - `lazyPanels`
  - `lazyTimeUtils`
