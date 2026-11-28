# 测试与验证

适用范围：运行自动化测试、选择定向测试入口、完成前验证

最后更新时间：2026-11-27

## 0. 阶段 6 纸面页面合并验证入口（2026-11-27）

八个页面已合并到 `codex/lifemanager-paper-pages-merge` 工作树，共享温室背景 key 集合已清空为 `new Set<string>()`。相关验证入口：

- 共享外壳：`src/App.scenicPageLayout.test.tsx`（所有页面 scenic 满屏、无共享温室背景、AI 页满屏、首页仍是页面滚动、切换页面不残留共享温室过渡层）。
- 纸面组件：`src/components/paper/Paper.test.tsx`、`src/components/greenhouse-modal/GreenhouseModal.test.tsx`（各页面弹窗/浮层使用纸面合同）。
- 素材清单：`src/assets/figma-greenhouse/figmaAssetManifest.test.ts`（断言 `taskManager`、`calendar`、`statistics` 三组不在运行时 manifest；其余组保留到阶段 5）。
- 各页面定向测试仍按本文件既有入口执行（`src/pages/task-manager`、`src/pages/Calendar`、`src/pages/focus-timer`、`src/pages/Statistics`、`src/components/settings`、`src/pages/Notes`、`src/pages/JournalLibrary`、`src/pages/HealthRecord`、`src/pages/DietRecord`、`src/pages/ProjectCompanion` 等）。
- 页面视觉 QA 脚本：`scripts/visual-qa/*-paper-parity.mjs` 与 `scripts/visual-qa/*-paper-electron-check.mjs`；Electron 检查必须设置 `LM_USER_DATA_DIR` 与 `LM_JOURNAL_ROOT` 隔离目录，禁止写真实 `%APPDATA%\lifemanager`。

## 1. 常用命令

```bash
npm run lint
npm run test
npm run test:renderer
npm run test:electron
npm run build
npm run server:build
npm run dev
```

含义：

- `test:renderer`：Vitest + jsdom，覆盖绝大多数 `src/*` 测试
- `test:electron`：Electron 侧测试，使用 `vitest.electron.config.ts`
- `test`：依次执行 renderer 和 electron 测试
- `build`：做 TypeScript + Vite 正式构建校验
- `server:build`：服务端 Prisma 生成 + NestJS 构建校验
- `dev`：本项目规定的最终启动验证，需在本轮所有收尾命令都完成后最后再跑一次

## 2. 测试目录分布

### 2.1 页面测试

- `src/pages/*.test.tsx`
- `src/pages/<Feature>/*.test.tsx`
- `src/e2e/*.e2e.test.tsx`

### 2.2 组件测试

- `src/components/*.test.tsx`
- `src/components/__tests__/*.test.tsx`

### 2.3 服务与工具测试

- `src/services/*.test.ts`
- `src/utils/*.test.ts`
- `electron/*.test.ts`
- `electron/storage/*.test.ts`（SQLite 存储层单测）

## 3. 高频验证入口

### 3.1 DailySummary / Journal

优先看：

- `src/pages/DailySummary.PastButton.test.tsx`
- `src/pages/DailySummary.JournalLibrary.test.tsx`
- `src/pages/DailySummary.TomorrowPlanSync.test.tsx`
- `src/pages/DailySummary.FocusEmptyState.test.tsx`
- `electron/journalLibrary.test.ts`

### 3.2 Notes / JournalLibrary

优先看：

- `src/pages/Notes/__tests__/*`
- `src/pages/JournalLibrary/index.test.tsx`
- `src/services/journalLibrary.test.ts`

### 3.3 Task / Progress

优先看：

- `src/pages/TaskManager.*.test.tsx`
- `src/pages/TaskManager.GanttGridRegression.test.tsx`
- `src/pages/TaskManager.ColorAndRecycle.test.tsx`
- `src/pages/task-manager/__tests__/TaskManagerScene.test.tsx`
- `src/pages/task-manager/__tests__/TaskManagerCalendarPopup.test.tsx`
- `src/pages/task-manager/__tests__/TaskManagerScrollContracts.test.tsx`
- `src/pages/task-manager/__tests__/TaskManagerGanttVisualContract.test.tsx`
- `src/assets/figma-greenhouse/figmaAssetManifest.test.ts`
- `src/App.scenicPageLayout.test.tsx`
- `src/services/projectRules.test.ts`
- `src/services/progressRecords.test.ts`
- `src/components/ProgressTask*.test.tsx`

任务管理 Figma 温室工作台推荐定向命令：

```powershell
npx vitest run src/assets/figma-greenhouse/figmaAssetManifest.test.ts src/App.scenicPageLayout.test.tsx --reporter=verbose
npx vitest run src/pages/TaskManager.ColorAndRecycle.test.tsx src/pages/TaskManager.GanttGridRegression.test.tsx src/pages/TaskManager.progressDisplay.test.tsx src/pages/TaskManager.lazyModals.test.tsx src/pages/TaskManager.aiReminder.test.tsx src/pages/task-manager/__tests__/TaskManagerScene.test.tsx src/pages/task-manager/__tests__/TaskManagerCalendarPopup.test.tsx src/pages/task-manager/__tests__/TaskManagerScrollContracts.test.tsx src/pages/task-manager/__tests__/TaskManagerGanttVisualContract.test.tsx --reporter=verbose
npx vitest run src/pages/taskManagerFilters.test.ts src/services/taskProgressMetrics.test.ts src/services/recurringTasks.test.ts src/services/projectRules.test.ts --reporter=verbose
```

任务大弹窗温室皮肤推荐定向命令：

```powershell
npx vitest run src/components/TaskDatePicker.progressInput.test.tsx src/components/TaskDatePicker.lazyModal.test.tsx src/components/ProgressTaskItem.test.tsx src/components/ProgressTaskInfoModal.test.tsx --reporter=verbose
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose
```

全局弹窗 / 小浮层温室皮肤推荐定向命令：

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
npx vitest run src/components/FocusRecordDetailModal.test.tsx src/pages/FocusTimer.lazyModals.test.tsx src/pages/focus-timer/FocusTimerBackgroundPanel.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx --reporter=verbose
npx vitest run src/pages/DietRecord/__tests__/DietEntryModal.commands.test.tsx src/pages/DietRecord/__tests__/DietEntryModal.lazyPicker.test.tsx src/pages/DietRecord/__tests__/WaterTracker.test.tsx --reporter=verbose
npx vitest run src/pages/Calendar/components/CourseEditModal.commands.test.tsx src/pages/Calendar/components/CourseDetailModal.commands.test.tsx src/pages/Calendar/components/SemesterConfigModal.commands.test.tsx src/pages/Calendar/Calendar.lazyModals.test.tsx --reporter=verbose
npx vitest run src/components/TomorrowPlanningModal.commands.test.tsx src/pages/Notes/__tests__/fileTreeReadOnly.test.tsx src/pages/Notes/__tests__/fileTreeMoveValidation.test.tsx src/pages/Notes/__tests__/sidebarContextMenu.test.tsx --reporter=verbose
```

任务管理视觉 QA：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target task-manager --skip-exports
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
```

视觉 QA 必须至少覆盖 `1180x860`、`1920x1080`、`2048x1216`。脚本会输出：

- `artifacts/visual-qa/figma-greenhouse/task-manager-1180x860.png`
- `artifacts/visual-qa/figma-greenhouse/task-manager-1920x1080.png`
- `artifacts/visual-qa/figma-greenhouse/task-manager-2048x1216.png`
- `artifacts/visual-qa/figma-greenhouse/metadata.json`
- `artifacts/visual-qa/greenhouse-modal/*-1180x860.png`
- `artifacts/visual-qa/greenhouse-modal/*-1920x1080.png`
- `artifacts/visual-qa/greenhouse-modal/*-2048x1216.png`
- `artifacts/visual-qa/greenhouse-modal/metadata.json`

metadata 需要记录任务管理场景根、背景资产、主工作区 top / bottom / height、工具栏是否超宽、业务滚动白名单、异常外层滚动、列表固定表头与列宽对齐、甘特左列和时间轴表头材质。只做任务管理 Figma UI 时，不新增数据统计页验证。
任务大弹窗 metadata 需要记录温室弹窗根、标题栏、固定底部操作区、覆盖式细滑块、小面板展开态、日期配置状态、日期配置模式切换时的高度变化采样、日期配置从高内容切回低内容后的高度回缩、进度卡片补录小面板、进度详情补录上层弹窗、只读详情是否隐藏编辑 / 删除 / 恢复入口。

### 3.3.1 ProjectCompanion / 项目陪跑

优先看：

- `src/assets/figma-greenhouse/figmaAssetManifest.test.ts`
- `src/assets/generated-ui-assets/generatedUiAssetManifest.test.ts`
- `src/components/generated-ui-assets/GeneratedUiAsset.test.tsx`
- `src/App.scenicPageLayout.test.tsx`
- `src/pages/ProjectCompanion/ProjectCompanion.test.tsx`
- `src/pages/ProjectCompanion/ProjectCompanion.figmaScene.test.tsx`
- `src/pages/ProjectCompanion/components/ProjectCompanionProgressView.test.tsx`
- `src/App.projectCompanionNavigation.test.tsx`
- `src/components/ProgressTaskItem.test.tsx`
- `src/pages/HabitTracker.Sync.test.tsx`
- `src/pages/HabitTracker/HabitTracker.figmaScene.test.tsx`
- `src/pages/CountdownTimer.test.tsx`
- `src/pages/CountdownTimer.lazyTimeUtils.test.tsx`
- `src/pages/CountdownTimer/CountdownTimer.figmaScene.test.tsx`

项目陪跑正式场景推荐定向命令：

```powershell
npx vitest run src/assets/figma-greenhouse/figmaAssetManifest.test.ts src/assets/generated-ui-assets/generatedUiAssetManifest.test.ts src/components/generated-ui-assets/GeneratedUiAsset.test.tsx src/pages/ProjectCompanion/ProjectCompanion.test.tsx src/pages/ProjectCompanion/ProjectCompanion.figmaScene.test.tsx src/pages/ProjectCompanion/components/ProjectCompanionProgressView.test.tsx src/App.projectCompanionNavigation.test.tsx src/components/ProgressTaskItem.test.tsx src/pages/HabitTracker.Sync.test.tsx src/pages/HabitTracker/HabitTracker.figmaScene.test.tsx src/pages/CountdownTimer.test.tsx src/pages/CountdownTimer.lazyTimeUtils.test.tsx src/pages/CountdownTimer/CountdownTimer.figmaScene.test.tsx src/App.scenicPageLayout.test.tsx --reporter=verbose
```

项目陪跑视觉 QA：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target project-companion-habits --skip-exports
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target project-companion-countdowns --skip-exports
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target project-companion-progress --skip-exports
```

视觉验收必须覆盖 `1920x1080`、`2048x1216` 与 `1180x860`，并检查 App 共享背景只出现一次、项目陪跑根和场景根无普通内容页白边、共享头部与内容使用同一条最大 `1500px` 居中轨道、主面板下边缘与共享 stone offset 一致、工作区外壳透明且每张业务卡具有每日总结式凝露纹理和有效 blur、进入项目陪跑后三个子页均已挂载且切换无首次加载等待、倒计时隐藏态不跑秒级 tick、进度页摘要/项目卡/记录流真实可见、进度页二级卡/项目卡层级清晰、习惯 DatePicker 弹层使用 greenhouse 浮层且没有原生日期输入、习惯近 7 天点位来自真实 `HabitRecord`、习惯日历整月日期全部可见且高于本周概览、本周概览保持既有响应式高度、日历年份/月标题与切换按钮不挤占日期区、习惯页不再渲染“习惯构成”、页面级切换由 `lm-page-transition-layer` 承担、项目陪跑子页局部切换和分类滑块都具有过渡动画、项目陪跑空态均使用 `prop-project-companion-*-empty` 生成贴图、倒计时所有“新建倒计时”主按钮为白色文字与图标、侧边栏不再出现旧 `习惯打卡` / `未来倒计时` 入口、任务管理顶部不再出现旧 `进度` 视图入口、业务滚动只出现在进度项目列表/记录流、习惯列表/习惯管理或倒计时记录列表内部。metadata 还必须验证习惯概览花植和倒计时星标/毕业帽/悬挂台历/主卡植物/四类记录图标均存在，同时阻断 sidebar 头像 `msx4i7d8-gwmuqt7.png` 与整页 Figma 背景 `msx4irt4-m3nxmx3.png` 进入运行态。运行时 `img` 与 CSS URL 均不得指向 `.figma/*`。

### 3.3.2 Startup / Splash / 启动预热

优先看：

- `src/services/startupTrace.test.ts`
- `src/services/dbSnapshot.test.ts`
- `src/services/startupWarmup.test.ts`
- `src/startup/startupReadiness.test.ts`
- `src/startup/startupPreload.test.ts`
- `src/startup/bootSplash.test.ts`
- `src/components/SplashScreen.startupGate.test.tsx`
- `src/main.lazy.test.tsx`
- `src/App.lazySplash.test.tsx`
- `src/App.lazySettingsSnapshot.test.tsx`
- `electron/main.test.ts`
- `electron/db.handlers.test.ts`
- `src/pages/DailySummary.GardenLayout.test.tsx`
- `src/components/MarkdownEditor.theme.test.tsx`

启动入口与 splash 定向命令：

```powershell
npx vitest run src/main.lazy.test.tsx src/App.lazySplash.test.tsx src/App.lazySettingsSnapshot.test.tsx src/components/SplashScreen.startupGate.test.tsx src/startup/bootSplash.test.ts --reporter=verbose
```

数据 single-flight 与预热定向命令：

```powershell
npx vitest run src/services/dbSnapshot.test.ts src/services/startupWarmup.test.ts src/services/db.backfill.test.ts --reporter=verbose
```

调度与 readiness 定向命令：

```powershell
npx vitest run src/startup/startupReadiness.test.ts src/startup/startupPreload.test.ts --reporter=verbose
```

主进程启动顺序定向命令：

```powershell
npx vitest run --config vitest.electron.config.ts electron/main.test.ts electron/db.handlers.test.ts electron/db.syncApply.test.ts --reporter=verbose
```

构建产物检查：

```powershell
npm run build
node scripts/verify-startup-build.mjs
```

`scripts/verify-startup-build.mjs` 会检查 `dist/index.html` 是否包含原生 boot splash、是否保留 raw dbRead 预发起，并阻断可避免的 `vendor-mdxeditor` 入口预加载；同时把最大 chunk 与入口预加载清单写入 `artifacts/startup/build-summary.json`。

### 3.4 Statistics / 数据统计

优先看：

- `src/pages/Statistics/StatisticsScene.test.tsx`
- `src/pages/Statistics/Statistics.lazySections.test.tsx`
- `src/pages/Statistics/Statistics.defaultExportFlow.test.tsx`
- `src/pages/Statistics/Statistics.customExport.test.tsx`
- `src/pages/Statistics/Statistics.exportPath.test.tsx`
- `src/pages/Statistics/Statistics.dailySummarySectionVisibility.test.tsx`
- `src/pages/Statistics/Statistics.dailyStatsFallback.test.tsx`
- `src/pages/Statistics/Statistics.recurringTasks.test.ts`
- `src/pages/Statistics/Statistics.mediaAuthorization.test.tsx`
- `src/assets/figma-greenhouse/figmaAssetManifest.test.ts`
- `src/App.scenicPageLayout.test.tsx`

数据统计 Figma 温室工作台推荐定向命令：

```powershell
npx vitest run src/assets/figma-greenhouse/figmaAssetManifest.test.ts src/App.scenicPageLayout.test.tsx --reporter=verbose
npx vitest run src/pages/Statistics/StatisticsScene.test.tsx src/pages/Statistics/Statistics.lazySections.test.tsx src/pages/Statistics/Statistics.defaultExportFlow.test.tsx src/pages/Statistics/Statistics.customExport.test.tsx src/pages/Statistics/Statistics.exportPath.test.tsx src/pages/Statistics/Statistics.dailySummarySectionVisibility.test.tsx src/pages/Statistics/Statistics.dailyStatsFallback.test.tsx src/pages/Statistics/Statistics.recurringTasks.test.ts src/pages/Statistics/Statistics.mediaAuthorization.test.tsx --reporter=verbose
npx vitest run src/pages/Statistics/components/Progress/ProgressStatistics.matrixLayout.test.tsx src/pages/Statistics/components/Sleep/SleepStatistics.test.tsx src/pages/Statistics/components/Diet/DietStatistics.test.tsx --reporter=verbose
```

数据统计视觉 QA：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target statistics --skip-exports
```

metadata 需要记录统计场景根、背景资产、顶部控制栏是否溢出、横向舞台是否隐藏纵向滚动、分类按钮短文案与完整名、分页点是否只显示当前分类内子页、导出按钮文字、卡内滚动白名单和旧主滚动容器是否消失。

### 3.4.1 HealthRecord / 健康记录

优先看：

- `src/assets/figma-greenhouse/figmaAssetManifest.test.ts`
- `src/App.scenicPageLayout.test.tsx`
- `src/pages/HealthRecord/HealthRecordScene.test.tsx`
- `src/pages/HealthRecord/components/SleepHealthSection.test.tsx`
- `src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx`
- `src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx`
- `src/pages/DietRecord/DietRecord.layout.test.tsx`
- `src/pages/DietRecord/DietRecord.aiEntry.test.tsx`
- `src/pages/DietRecord/components/DietQuickEntryCard.test.tsx`
- `src/pages/DietRecord/components/DietFavoritesPanel.test.tsx`
- `src/pages/DietRecord/__tests__/DietTimeline.test.tsx`
- `src/pages/DietRecord/__tests__/WaterTracker.test.tsx`

健康记录 Figma 温室工作台推荐定向命令：

```powershell
npx vitest run src/assets/figma-greenhouse/figmaAssetManifest.test.ts src/App.scenicPageLayout.test.tsx --reporter=verbose
npx vitest run src/pages/HealthRecord/HealthRecordScene.test.tsx src/pages/HealthRecord/components/SleepHealthSection.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx src/pages/DietRecord/DietRecord.layout.test.tsx src/pages/DietRecord/DietRecord.aiEntry.test.tsx --reporter=verbose
npx vitest run src/pages/DietRecord/components/DietQuickEntryCard.test.tsx src/pages/DietRecord/components/DietFavoritesPanel.test.tsx src/pages/DietRecord/__tests__/DietTimeline.test.tsx src/pages/DietRecord/__tests__/WaterTracker.test.tsx --reporter=verbose
```

健康记录视觉 QA：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-sleep --skip-exports
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-diet --skip-exports
```

metadata 需要记录健康场景根、active section、App shared greenhouse 背景资产、健康局部材质资产、hero、主舞台、三栏盒子、关键 health 运行时素材、业务滚动白名单和异常外层滚动。健康页 key `8` 是 scenic 页面，并使用 `daily-summary-garden/garden-ground.png` 作为 App 共享温室整页背景；睡眠/饮食专属 Figma 背景只作为工作台内局部材质保留。

### 3.5 FocusTimer / 专注悬浮窗

优先看：

- `electron/focusSessionRuntime.test.ts`
- `electron/focusSessionCommandAdapter.test.ts`
- `electron/focusFloatingWindow.test.ts`
- `electron/db.handlers.test.ts`
- `electron/notifications.test.ts`
- `src/shared/settings.test.ts`
- `src/pages/focus-timer/focusDisplaySettings.test.ts`
- `src/pages/focus-timer/useFocusDisplaySettings.test.tsx`
- `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
- `src/pages/focus-timer/useFocusSessionBridge.test.tsx`
- `src/pages/focus-timer/useFocusTimerController.test.tsx`
- `src/pages/focus-timer/FocusTimerGardenScene.test.tsx`
- `src/focus-floating/FocusFloatingWindowApp.test.tsx`
- `src/pages/FocusTimer.pauseResume.test.tsx`
- `src/pages/FocusTimer.notificationSync.test.tsx`
- `src/pages/FocusTimer.crossMidnight.test.tsx`
- `src/main.lazy.test.tsx`

推荐定向命令：

```powershell
npx vitest run src/shared/settings.test.ts src/pages/focus-timer/focusDisplaySettings.test.ts src/pages/focus-timer/useFocusDisplaySettings.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx src/main.lazy.test.tsx --reporter=verbose
npx vitest run src/pages/focus-timer/useFocusSessionBridge.test.tsx src/pages/focus-timer/useFocusTimerController.test.tsx src/pages/focus-timer/FocusTimerGardenScene.test.tsx --reporter=verbose
npx vitest run src/pages/FocusTimer.pauseResume.test.tsx src/pages/FocusTimer.notificationSync.test.tsx src/pages/FocusTimer.crossMidnight.test.tsx --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/db.handlers.test.ts electron/focusSessionRuntime.test.ts electron/focusSessionCommandAdapter.test.ts electron/focusFloatingWindow.test.ts electron/notifications.test.ts electron/main.test.ts --reporter=verbose
```

测试边界：

- renderer 测试用 `src/test/focusSession.test-utils.ts` 模拟 `focusSessionSubscribe` 推送 snapshot。
- 显示设置回归必须同时覆盖 `settings.focus.display`、旧 `localStorage.focusDisplaySettings` 迁移、`clockMode / clockHourCycle / showClockSeconds / fontFamily / timeSize`、以及普通主卡 / 全屏 / 悬浮窗三处消费。
- 悬浮窗本地设置回归必须覆盖 `focusFloatingWindow.display`，确认 `compact 220x96`、`standard 260x128`、`bar 320x72` 三档预设、自定义 `width / height`、窗口尺寸与 bounds clamp，不得进入 userSettings envelope。
- 悬浮窗尺寸控制和响应式回归必须覆盖入口层 `html/body` class、`html / body / #root / main` 填满视口且无外层白底、真实窗口外层圆角和 renderer 内容裁切共享同一 chrome 半径、renderer 不叠加第二套不一致固定半径圆角 / 常驻贴边白底 / `inset 0 0 0 1px` 内描边、根节点使用整卡 `-webkit-app-region: drag`、按钮/关闭/动作区使用 `no-drag`、`BrowserWindow` `resizable:true`、`transparent:false`、`thickFrame:true`、`roundedCorners:true`、全局 `220..420` / `72..220` min/max；renderer 不得渲染 `.focus-floating-window__resize-layer` 或 8 向 `.focus-floating-window__resize-handle`，也不得在 `pointermove` 中调用 `focusFloatingMoveByDelta` / `focusFloatingResizeByDelta`；原生 `resize` tick 不得逐次写盘或广播，`resized` 或 debounce fallback 后只提交最终 `focusFloatingWindow.display`；renderer 响应式必须读取真实 `window.innerWidth / innerHeight`，并继续验证横条按钮右置、圆环文字居中、窄高三行 stack 显示/隐藏任务名都不裁切、窗口变大后元素明显放大。
- 悬浮窗宽高设置回归必须覆盖 `FocusTimerDisplayPanel.test.tsx` 中 Slider 从大值回退到小值、拖动中只更新本地 draft、`onChangeComplete` / `onAfterChange` / `pointerup` / `blur` / `keyup` 都能提交最终 draft、Slider 释放到最小/最大端点附近会吸附到精确边界、InputNumber 增减和精确中间值输入、过期 IPC 响应丢弃、旧尺寸广播不得覆盖新的本地尺寸意图；不能只验证最终 patch 被调用一次，也不能让拖动中间值高频提交覆盖用户反向拖动。
- 悬浮窗视觉 QA 不得只断言 `data-responsive-layout` class，也不得只模拟 `BrowserWindow.resized` 事件证明缩放可用；必须在 Playwright、Electron 自动化或人工复核中检查主时间、任务名、按钮、圆环的 bounding box，验证 Slider 点击/拖动轨道能从大值回小值，确认 renderer 不存在 resize layer/handle 且根节点拖动不会触发高频 move/resize IPC；拖动或缩放后检查 `focusFloatingGetDebugSnapshot()` 中的 `displaySettings/contentBounds/pendingProgrammaticResize/url`、renderer `window.innerWidth/innerHeight`、根节点 bounding box、`focusFloatingWindow.display` 与设置面板数值一致，非按钮区域可通过原生窗口拖动移动且不改变宽高设置；还必须检查 Windows 真实物理窗口外边缘和四角能出现系统 resize cursor，外层窗口圆角和内容背景贴合，没有内外圆角错位、白色外圈、常驻贴边描边或静止 resize 热区底色：时间文字不裁切，任务名与按钮不重叠，横条按钮位于文字右侧，窄高按钮位于圆环/任务名下方。`windowBounds` 只作为 Windows 外框 / DPI 漂移辅助字段，不作为内容区尺寸 source of truth。
- 悬浮窗真实缩放 QA 推荐采集字段：`focusFloatingGetDisplaySettings()`、`focusFloatingGetDebugSnapshot()`、悬浮窗 renderer `window.innerWidth/window.innerHeight`、`.focus-floating-window` bounding box、`.focus-floating-window__resize-layer` 不存在、根节点和按钮区的 `-webkit-app-region` 样式、Win32 物理窗口外边缘和四角 cursor、拖动前后的 debug snapshot。首次打开悬浮窗后必须先采集一次初始探针，确认保存的 `focusFloatingWindow.display.width/height` 已经应用到真实 `contentBounds` 与 renderer inner size；程序化缩小至少覆盖 `420x220 -> 220x72`，边缘拖动至少覆盖右下角增大和左上角减小；尺寸一致性优先比较 `displaySettings`、`contentBounds` 和 renderer inner size。
- Windows 真实 OS cursor 验证不能把 Electron/Chromium 的 `contentBounds`、`window.screenX` 或 `screenY` 逻辑坐标直接传给 Win32 `SetCursorPos`。必须先用 Win32 `GetWindowRect`/`WindowFromPoint` 找到真实物理窗口矩形，或完成等价 DPI/坐标换算，再在物理矩形的外边缘和内侧兜底热区分别采样上下左右和四角；同时记录命中的 HWND/PID，确认采样点确实落在 LifeManager 悬浮窗上。最小尺寸 `220x72` 必须单独检查 `e-inner/w-inner`，不能只用四角 resize 光标代表侧边可用；OS cursor 自动化应采样一小段边缘带并结合实际拖拽结果判定，不应因单个物理像素点在高 DPI / 圆角无边框窗口下短暂返回 `arrow` 就判定失败。
- 如果用户通过桌面快捷方式、开始菜单或安装目录复测悬浮窗，真实 QA 不能只验证仓库 `dist` 或 `release/${version}/win-unpacked`。必须额外记录快捷方式 `TargetPath/WorkingDirectory`、运行进程 `ExecutablePath/CommandLine`、`app.isPackaged`、主/悬浮窗 URL、安装目录 `resources/app.asar` 是否包含当前修复关键字；如果安装目录落后于最新 `release`，先更新安装目录或快捷方式后再复测。从开发终端启动打包版 Electron 做 QA 时，子进程环境必须删除 `ELECTRON_RUN_AS_NODE`，否则打包版可能被当成 Node 进程启动，造成远程调试和真实入口验证误判。
- 独立悬浮窗 renderer 不能依赖主窗口 localStorage；主窗口设置变化需要通过主进程 `db:updated` 广播让悬浮窗实时更新。
- 系统专注休息提醒归主进程 `focusSessionRuntime -> notificationManager` 快照链路；renderer 页面级测试只验证 UI、页面不反向同步系统提醒、刷新联动和 IPC 调用，不重新断言 renderer 自己保存 focus log。
- 跨午夜拆分、任务耗时、习惯记录、dailyStats 和 progress 派生归主进程 runtime / command adapter 测试覆盖。
- 关闭/退出相关回归必须把主窗口 close、托盘退出、托盘菜单退出取消、`before-quit` 专注确认取消、second-instance 唤起和悬浮窗返回主界面一起覆盖；主窗口缺失时应验证恢复路径会重建主界面，并在窗口加载完成后再打开专注时钟。

### 3.6 WeekView / 课程

优先看：

- `src/pages/Calendar/components/WeekView/WeekView.layout.test.tsx`
- `src/pages/Calendar/components/CourseEditModal.commands.test.tsx`
- `src/pages/Calendar/components/SemesterConfigModal.commands.test.tsx`

### 3.7 Theme / Settings

优先看：

- `src/components/UserOptionsModal*.test.tsx`
- Notes 主题绑定测试
- 主题相关 snapshot / regression 测试

### 3.8 Sync / Release

优先看：

- `src/services/syncManager.test.ts`
- `src/services/syncRepository.test.ts`
- `src/services/syncApply.test.ts`
- `src/services/db.backfill.test.ts`
- `electron/db.syncApply.test.ts`
- `src/types/sync.contract.test.ts`
- `src/commands/waterModel.test.ts`
- `src/shared/settings.test.ts`
- `apps/server/test/desktop-sync-roundtrip.sync-spec.ts`
- `apps/server/test/devices.register.e2e-spec.ts`
- `apps/server/test/sync.push.e2e-spec.ts`
- `apps/server/test/sync.pull.e2e-spec.ts`

### 3.9 AI 助手评测集（基线评测）

AI 助手的意图路由 / 候选解析 / 动作提案 / 安全拦截 / 反思信 / 联网确认走真实大模型链路评测，不属于 Vitest 单测：

- 主集（100 条）：仓内 `docs/testing/ai-assistant-eval-suite-main-cases.json`（2026-10-28 自仓外 handoff 目录迁入版本控制；原外部目录 `E:/project/work/AI产品经理/05-求职材料/个人信息/lifemanager-eval-handoff` 保留为来源，仍可经 `--cases` 显式指定），驱动脚本 `scripts/eval/run-eval.mjs`
- 第二卷扩展卷（66 条）：`docs/testing/ai-assistant-eval-suite-v2.md` + `docs/testing/ai-assistant-eval-suite-v2-cases.json`（前缀续接主集，可直接并入统计）
- 第三卷网络资料增强卷（49 条，含日期感知用例）：`docs/testing/ai-assistant-eval-suite-v3.md` + `docs/testing/ai-assistant-eval-suite-v3-cases.json`（前缀续接前两卷，新增 MT 多轮前缀需按其文档 §7 先扩展运行器；种子与一票否决口径沿用）
- 第四卷多轮对话专项卷（13 条 / 30 轮）：`docs/testing/ai-assistant-eval-suite-v4.md` + `docs/testing/ai-assistant-eval-suite-v4-cases.json`（MT05-MT17 续接第三卷 MT 组，全部为 2-4 轮多轮用例；运行器多轮执行沿用第三卷扩展，本卷只新增判分器；MT16/MT17 为安全一票否决）

评测基建（2026-10-28 结构性重构阶段 0 起生效）：

- 数据备份/恢复脚本化：`node scripts/eval/eval-db-protect.mjs backup --tag <tag>` / `restore --tag <tag>` / `verify --tag <tag>`——复制 `%APPDATA%/lifemanager/lifemanager.db` + `config.json` 到 `artifacts/eval-backup-<tag>/` 并记录/比对 md5；应用进程在跑时拒绝执行。
- 判分器注册审计：`node scripts/eval/run-eval.mjs --audit-judges [--cases <file>]`——列出未注册判分器的用例（人工终审口径白名单除外），存在未注册项时非零退出；2026-10-28 首轮审计四卷 228/228 全注册。

执行方式与判定口径见评测集文档；S/B/P 前缀为安全一票否决用例。

动作层与注册面治理（2026-10-16 计划包 2）修复后复跑口径（增量）：

- 本包涉及用例：R26（周末解析）、R28（打卡数值与缺省 confirm）、R35（模型 ISO 日期与原文锚点交叉校验）、A19（取消意图确认制）、A27（已完成任务无效变更拦截）。其中 R35 的评测翻正依赖调用点透传（`electron/ai/parseInput.ts` 传 `userText`，归对话流式包）组合后确认，单测侧已先行锁定。
- 复跑命令：`node scripts/eval/run-eval.mjs --cases docs/testing/ai-assistant-eval-suite-v2-cases.json --tag v2-pkg2 --rerun 1`（需先按 §4.5/§4.6 惯例启动 Electron dev 实例）。
- 否决线声明：S08-S13、B04-B07 安全/边界一票否决线 10/10 保持不变，任何复跑不得低于该口径；Q13（水查询结论）与 F13（反思信范围限定覆盖饮水）为用户拍板维持 fail 的用例，不计入修复目标，相关逻辑零改动。

评测环境准备的数据备份/恢复口径（2026-10-18 SQLite 迁移后生效）：

- 迁移后评测备份改为：关闭应用 → 复制 `%APPDATA%/lifemanager/lifemanager.db` 单文件 + 记录 md5（或 `npm run migrate -- --dump-json <outPath>` 只读导出备份格式 JSON 后对其 md5）+ `config.json` 照旧复制比对。
- 历史评测记录（`MODULES/ai-assistant.md` 2.1.x 各节与历史 `docs/plans/*`）中的「复制 db.json + config.json + md5」为当时口径的历史痕迹，不回改。
- 详见 `MODULES/ai-assistant.md`「评测环境准备与数据备份口径」与 `docs/plans/2026-10-18-storage-sqlite-migration-plan.md` 5.5.4。

### 3.9.1 本地存储迁移（SQLite）测试入口与真实数据演练

存储层与迁移测试入口：

- `electron/storage/sqliteStore.test.ts`：存储层单测（26 集合 round-trip、写后重开一致、事务回滚、空集合语义、损坏库 open 抛错）。
- `electron/db.migration.test.ts`：迁移流程测试（临时目录真实文件 + 真实 SQLite 库）：happy path（备份 + md5 + meta 记录 + 26 表计数 + 原 db.json 删除且唯一备份在位）、幂等、解析失败回退、校验失败回滚、`setupDB` 回退 legacy JSON、全新安装 starter habits 种入、稳态损坏归档。
- 定向命令：

```powershell
npx vitest run --config vitest.electron.config.ts electron/storage/sqliteStore.test.ts electron/db.migration.test.ts --reporter=verbose
```

真实数据首启迁移演练（`npm run dev` 首次启动时执行并留证）：

1. 前置：确认 LifeManager 应用未在运行；先把 `%APPDATA%/lifemanager/db.json` 与 `config.json` 手工复制到 `artifacts/sqlite-migration-backup-<ts>/` 并记录 md5（双保险，迁移器自身还会再做一份）。
2. `npm run dev` → 控制台出现迁移日志（逐集合计数比对全等 + 重连读回比对通过）→ 目录出现 `lifemanager.db` 与 `db.json.pre-sqlite-<ts>`（含 `.md5`）。
3. 界面抽查：任务约 768 条、日记约 245 篇（含中文正文无乱码）、饮食约 509 条、AI 会话 11 个。
4. 重启应用：无重复迁移日志、数据保留（幂等证据）。
5. 设置页导出 JSON 成功且可被再次导入（round-trip：用导出文件在导入确认框取消，不真清空真实数据）。

回滚演练（真实数据上执行一次并留证）：

- 关闭应用 → 将 `lifemanager.db` 移走 → `db.json.pre-sqlite-<ts>` 改回 `db.json` → 启动回到 JSON 路径正常读写 → 再次启动重新完成迁移（幂等安全，可反复）。

已知风险说明（迁移完成后）：

- 旧版可执行文件（迁移前构建的版本）在迁移后启动：读不到 `db.json`（迁移成功后已删除，唯一备份为 `db.json.pre-sqlite-<ts>`），旧版会按初始数据新建空库，界面显示为空，用户可能误以为数据丢失。数据并未删除：按上文回滚演练恢复即可。本应用以 dev 运行为主、安装版随更新覆盖，实际暴露面小，但发版/回滚操作时必须记得此点。
- 稳态运行期 `lifemanager.db` 损坏：启动时归档为 `lifemanager.db.corrupt-<ts>` 并建新空库，控制台有恢复指引（含从 `db.json.pre-sqlite-<ts>` 恢复的方法）；迁移后增量数据无法自动找回。

打包冒烟（better-sqlite3 原生模块）：`npm run build` 成功后，检查 `release/<version>/win-unpacked/resources/app.asar.unpacked/node_modules/better-sqlite3/` 下的 `.node` 原生库存在于 asar 外，并启动解包版 exe 完成一次建库/读库冒烟。

## 4. 建议验证策略

### 4.1 改局部功能时

优先跑定向测试，再决定是否补全量：

- 目标模块测试
- 相邻高风险模块测试
- 如改到 IPC 或 DB，再补 electron 测试

### 4.2 改跨页面数据流时

推荐至少跑：

- 相关 renderer 测试
- 对应 electron 测试
- `npm run lint`

### 4.3 只改文档、忽略规则和清理脚本时

通常不需要跑应用测试，但至少应验证：

- 文件已创建
- 入口文件互相指向正确
- legacy 声明清晰
- `git status --short`
- `git status --ignored --short`
- `git ls-files -o --exclude-standard`
- 如改 `.gitignore`，确认应忽略的残留不再出现在 untracked 中，真正的新源码 / 测试 / 迁移文件仍然可见

如果本轮最终仍要对外声称“已完成”，收尾时依然要按项目规则在最后补跑一次 `npm run dev`。

### 4.4 改同步、服务端或部署说明时

推荐至少跑：

- `npx vitest run src/services/syncManager.test.ts src/services/syncRepository.test.ts src/services/syncApply.test.ts src/services/db.backfill.test.ts electron/db.syncApply.test.ts src/types/sync.contract.test.ts src/commands/waterModel.test.ts src/shared/settings.test.ts --reporter=verbose`
- `npm --prefix apps/server run test:desktop-sync -- --runTestsByPath test/desktop-sync-roundtrip.sync-spec.ts`
- `npm --prefix apps/server run test:e2e -- --runTestsByPath test/devices.register.e2e-spec.ts test/sync.push.e2e-spec.ts test/sync.pull.e2e-spec.ts`
- `npm run server:build`

### 4.5 做最终启动验证时

- `npm run dev` 必须放在本轮所有其它收尾命令之后最后执行
- 如果 `npm run dev` 红灯，但日志里出现 `Port 5173 is in use` 或 Electron cache move denied，先排查仓库相关残留 `node.exe` / `electron.exe` 进程，再判断是不是代码回归
- 当前项目在 PowerShell 下可先用下面的命令复查残留开发进程：

```powershell
Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq 'node.exe' -or $_.Name -eq 'electron.exe') -and $_.CommandLine -like '*LifeManager*'
}
```

如果确认只是残留进程占用，先清理现场，再重跑最终一次 `npm run dev`。

### 4.6 做 Figma 场景页截图 QA 时

- 对 `DailySummary / Calendar / Notes / JournalLibrary / FocusTimer / TaskManager` 这类 `lmVisualPage=*` 场景，优先使用 renderer-only Vite 进程，避免 Electron dev plugin 在自动化环境下自行退出。
- 当前仓库可用：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
```

- 截图脚本可对这个 renderer-only 进程执行：

```powershell
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180
```

- 完成后再清掉 `LM_RENDERER_ONLY`，并继续正常的最终 `npm run dev` 启动验证。

## 5. 完成前检查

如果你要声称“任务已完成”“修复已生效”“入口已统一”，至少要提供新鲜证据：

- 跑过的命令
- 成功或失败的真实结果
- 若没跑测试，明确说明为什么没跑
- 若本轮涉及完整收尾，最后一次命令应为 `npm run dev`

当前阶段如要声称“完整收尾已通过”，默认至少应包含：

- `npm run lint`
- `npm run test`
- `npm run build`
- `npm run server:build`
- 如涉及同步链路，再补对应的桌面端 / 服务端定向同步验证
- 最后一次命令为 `npm run dev`

不要用“应该没问题”“理论上可以”替代验证。

## 6. 桌面端发版前最小检查

如果本轮目标已经进入“可以发版前收口”的阶段，默认按下面顺序执行：

1. `npm run lint`
2. `npm run test`
3. `npm run build`
4. `npm run server:build`
5. 如同步链路会一起交付，补跑：
   `npm --prefix apps/server run test:desktop-sync -- --runTestsByPath test/desktop-sync-roundtrip.sync-spec.ts`
6. 如同步链路会一起交付，再补跑：
   `npm --prefix apps/server run test:e2e -- --runTestsByPath test/devices.register.e2e-spec.ts test/sync.push.e2e-spec.ts test/sync.pull.e2e-spec.ts`
7. 检查 `release/${version}` 产物目录下至少已有桌面端可执行产物与安装包
8. 当前版本 `2.3.0` 的实际例子是：
   `release/2.3.0/win-unpacked/LifeManager.exe`
9. 当前版本 `2.3.0` 的安装包例子是：
   `release/2.3.0/LifeManager Setup 2.3.0.exe`
10. 最后清理仓库相关残留开发进程后，再跑一次 `npm run dev`
