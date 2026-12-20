# 快速定位索引

适用范围：当你已经知道想改什么，只需要最快找到入口文件

最后更新时间：2026-12-19

> **温室拆除标注（2026-11-27）**：温室系统已整体拆除，纸面是唯一视觉基线。主弹窗用 `PaperModal`（`src/components/paper/PaperModal.tsx`），互斥切换统一切到 `DSSegmented`，浮层类名用 `paperFloatingPanelClassNames` / `paperModalCompatClassNames`，全屏页集合是 `FULL_BLEED_PAGE_KEYS`。`src/styles/greenhouse.css`、`src/components/greenhouse-modal/`、`src/assets/figma-greenhouse/`、`src/assets/daily-summary-garden/`、`src/assets/generated-ui-assets/` 与旧温室 QA 脚本均已删除；下文残留的「温室 / greenhouse」字样为历史收口点叙述或已删除素材的历史说明；旧 `*-greenhouse-*` 类名/测试 id 已于 2026-11-28 收口为 paper 命名，不代表温室视觉还在。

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

## 4. 我想改任务管理纸面工作台、看板、日历、甘特或进度

看：

- `src/pages/TaskManager.tsx`
- `src/pages/taskManagerFilters.ts`
- `src/pages/task-manager/TaskManagerScene.tsx`
- `src/pages/task-manager/TaskManagerScene.css`
- `src/pages/task-manager/hooks/useTaskManagerData.ts`
- `src/pages/task-manager/hooks/useTaskManagerViewState.ts`
- `src/pages/task-manager/hooks/useTaskManagerDerivedData.ts`
- `src/pages/task-manager/hooks/useTaskManagerActions.ts`
- `src/pages/task-manager/components/TaskManagerToolbar.tsx`
- `src/pages/task-manager/components/TaskManagerViewSwitch.tsx`
- `src/pages/task-manager/components/TaskManagerFilterPanel.tsx`
- `src/pages/task-manager/components/TaskManagerTaskTableView.tsx`
- `src/pages/task-manager/components/TaskManagerKanbanView.tsx`
- `src/pages/task-manager/components/TaskManagerQuadrantView.tsx`
- `src/pages/task-manager/components/TaskManagerCalendarView.tsx`
- `src/pages/task-manager/components/TaskManagerDateTaskPopup.tsx`
- `src/pages/task-manager/components/TaskManagerGanttView.tsx`
- `src/pages/task-manager/taskManagerScrollContracts.ts`
- `docs/ai/MODULES/task-and-progress.md`

搜索：

- `task-manager-figma-scene`
- `task-manager-stage`
- `task-manager-workspace-shell`
- `TaskManagerViewSwitch`
- `TaskManagerDateTaskPopup`
- `TASK_MANAGER_SCROLL_TEST_IDS`
- `lmVisualPage=task-manager`
- `task-manager-table-scroll`
- `task-manager-date-task-popup-scroll`
- `task-manager-gantt-scroll-container`
- `task-gantt-label-resize-handle`
- `DEFAULT_GANTT_LABEL_COLUMN_WIDTH`

注意：

- 2026-06-20 后任务管理纳入沉浸式工作台（历史为温室稿；2026-11-27 温室拆除后为纸面稿）；页面入口仍是 `src/pages/TaskManager.tsx`，但主视觉、工具栏、五个显式视图和滚动合同拆到 `src/pages/task-manager/*`。
- 2026-08-18 后任务管理顶部旧 `进度` 视图入口已移除；项目进度的显式陪跑入口统一到 `项目陪跑`。
- 任务管理不再使用温室素材（`src/assets/figma-greenhouse/` 已整体删除），也不得从运行时代码引用 `.figma/*`。
- 业务滚动白名单以 `taskManagerScrollContracts.ts` 为准；页面根、场景壳、主舞台、主工作区外壳和工具栏不得作为业务滚动容器。

## 4.0.1 我想改任务大弹窗（PaperModal）

看：

- `src/components/paper/PaperModal.tsx` / `PaperModal.css`
- `src/components/TaskEditModal.tsx`
- `src/components/TaskInfoModal.tsx`
- `src/components/ProgressTaskInfoModal.tsx` / `ProgressTaskInfoModal.css`
- `src/components/RecycleBinModal.tsx`
- `src/components/TaskDateConfigModal.tsx`
- `src/components/ProgressTaskItem.tsx`

搜索：

- `PaperModal`
- `task-edit-paper-form`
- `task-info-paper`
- `progress-task-paper`
- `task-date-config-paper`
- `progress-task-inline-editor-paper`
- `progress-task-supplement-paper`
- `recycle-bin-paper`
- `paper-floating-panel`
- `lmVisualRecycleEmpty`

注意：

- 任务新建 / 编辑、普通任务详情、进度任务详情和回收站四类大弹窗统一使用 `PaperModal`（原 `GreenhouseModal` 已于 2026-11-27 拆除；旧 `*-greenhouse-*` 类名/测试 id 已于 2026-11-28 统一收口为 `*-paper-*` 命名）。

## 4.0.2 我想改全局弹窗 / 小浮层纸面皮肤

看：

- `src/components/paper/PaperModal.tsx` / `PaperModal.css`、`src/components/paper/paperFloatingPanel.ts`、`src/components/paper/paperModalCompat.ts`、`src/styles/paper-overlays.css`
- 专注：`src/components/SupplementaryFocusModal.tsx`、`src/components/FocusRecordDetailModal.tsx`
- AI 抽屉与候选卡：`src/App.tsx`、`src/components/AIAssistant/CandidateCards.tsx`
- 编辑器工具提示：`src/components/BlockEditor/Toolbar.tsx`、`src/components/BlockEditor/BlockEditor.tsx`、`src/pages/Notes/components/Editor/NotesBlockTypeControls.tsx`、`src/pages/Notes/components/Editor/NotesUndoRedo.tsx`
- 健康 / 饮食：`src/pages/DietRecord/components/*`、`src/pages/HealthRecord/components/*`
- 周历：`src/pages/Calendar/components/*`、`src/pages/Calendar/index.tsx`
- 每日总结 / 明日计划：`src/pages/DailySummary.tsx`、`src/components/TomorrowPlanningModal.tsx`
- 笔记 / 日记库：`src/pages/Notes/index.tsx`、`src/pages/Notes/components/*`、`src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`
- 习惯 / 倒计时：`src/components/HabitForm.tsx`、`src/pages/HabitTracker.tsx`、`src/pages/CountdownTimer.tsx`

搜索：

- `paper-form-stack`（2026-11-28 收口；旧 greenhouse-modal-form-stack 已改名）
- `paper-section-card`（2026-11-28 收口改名）
- `paper-modal-compat`
- `paper-modal-drawer`
- `paperFloatingPanelClassNames`
- `paperModalCompatClassNames`

注意：

- 弹窗外壳已覆盖主导航可达页面的主弹窗、二级小弹窗、删除确认、Dropdown / Select / DatePicker / TimePicker 等浮层（2026-07-27 推广；2026-11-27 起为纸面外壳）。
- 新增弹窗优先直接使用 `PaperModal`；不能迁移的 AntD `Modal.confirm` / `Drawer` 至少挂 `paperModalCompatClassNames`。
- 小下拉、日期时间面板、Tooltip、Popconfirm 默认挂 `paperFloatingPanelClassNames`，避免回退到 AntD 白底浮层。
- AI 抽屉内的候选卡 Select、块编辑器工具栏 Tooltip、Notes 编辑器工具栏 Tooltip 也走同一套纸面浮层类。
- 任务域已覆盖日期配置、进度条目内的补录 / 编辑小面板、进度详情内补录上层弹窗；用户选项、健康、睡眠、饮食弹窗也已迁到 `PaperModal`。
- 选择下拉、日期面板、确认气泡、提示气泡这类浮在弹窗上方的小面板统一为纸面白底风格；危险确认保留暖红警示。
- 表单和回收站使用固定底部操作区；详情页操作放在自定义标题栏图标按钮。
- 通用弹窗高度治理（标题区 / 内容区 / 按钮区 `box-sizing: border-box`、内容区 `position: relative`，外壳不加 border-box）只在 `src/components/paper/PaperModal.css` 公共样式里做；健康、专注、统计、纸面浮层四个样式文件不再承载弹窗高度补丁（2026-12-07 已清除）。改这块前先跑 `scripts/visual-qa/paper-modal-height-regression.mjs` 留修复前基准 / 把关（用法见 `docs/ai/TESTING.md` 3.4.3）。

## 4.0.3 我想改项目陪跑进度任务、习惯打卡或重要日子正式场景

看：

- 共享入口与切换：`src/pages/ProjectCompanion/index.tsx`、`src/pages/ProjectCompanion/ProjectCompanion.css`、`src/pages/ProjectCompanion/pc-prototype.css`（2026-12-06 Batch C 起原型 `#page-project` 1:1 样式都在此，习惯 / 重要日子子页同源；`ProjectCompanionSectionSwitch.tsx` 与两个场景独立 css 已删除）
- 顶栏三段页签与动态新建按钮：`src/pages/ProjectCompanion/components/ProjectCompanionSceneHeader.tsx`（原型同款 tm-tablist，滑块随选中移动；旧的分段过渡封装已在全站退役，统一改用 `DSSegmented`）
- 项目陪跑 section 配置：`src/pages/ProjectCompanion/components/ProjectCompanionSections.ts`
- 左栏筛选与速览：`src/pages/ProjectCompanion/components/ProjectCompanionLeftRail.tsx`
- 进度任务：`src/pages/ProjectCompanion/components/ProjectCompanionProgressPanel.tsx`、`src/pages/ProjectCompanion/components/ProjectCompanionProgressView.tsx`
- 项目快编弹窗与页内 toast：`src/pages/ProjectCompanion/components/ProjectQuickEditModal.tsx`、`src/pages/ProjectCompanion/pcToastContext.ts`
- 进度任务紧凑卡：`src/components/ProgressTaskItem.tsx`、`src/components/ProgressTaskItem.css`
- 习惯数据壳：`src/pages/HabitTracker.tsx`
- 习惯场景：`src/pages/HabitTracker/HabitTrackerScene.tsx`
- 倒计时数据壳：`src/pages/CountdownTimer.tsx`
- 倒计时场景：`src/pages/CountdownTimer/CountdownTimerScene.tsx`（中文长日期 `formatSceneLongDate` 仅此场景使用）
- 正式运行时素材：已拆除（`src/assets/figma-greenhouse/project-companion/*` 随温室素材整体删除）
- 页面级生成空态：已拆除（`src/assets/generated-ui-assets/` 已删除，空态改用首页同款纸面 3D 图标）
- 共享背景与页面切换：`src/App.tsx`、`src/index.css`
- 视觉 QA：`scripts/visual-qa/project-companion-paper-parity.mjs`

搜索：

- `project-companion-habits`
- `project-companion-countdowns`
- `project-companion-progress`
- `pc-prototype`
- `tm-tablist`
- `habit-tracker-figma-scene`
- `countdown-timer-figma-scene`
- `paperFloatingPanelClassNames.datePicker`

注意：

- 整页为暖白纸面满铺；历史共享背景 `daily-summary-garden/garden-ground.png` 已删除，不得引用。
- 页签、页面标题与新建按钮叫法照原型原文（`进度项目 / 习惯打卡 / 重要日子`，`新建项目 / 新建习惯 / 新建重要日子`；2026-12-07 严格 1:1 起取代决策 P-10 的沿用旧名口径）。
- `project-companion-page` 进入后必须同时挂载进度、习惯、倒计时三个子页；切换只改变可见性，不要恢复 lazy 首次挂载等待。
- `project-companion-page`、嵌入面板和两个场景根都必须保持 `height: 100% / min-height: 0 / overflow: hidden`，业务滚动只留在进度项目列表/记录流、习惯列表和倒计时记录列表内部。
- 倒计时页隐藏时通过 `CountdownTimer active={false}` 暂停秒级 tick；不要卸载倒计时页来省 tick。
- 习惯页日期选择器必须继续走纸面 `DatePicker` 浮层，不要恢复原生日期输入。
- 习惯卡近 7 天记录必须读取真实 `HabitRecord`；项目陪跑主界面不得显示固定占位记录点或固定数字。
- 项目陪跑范围内空卡默认走纸面空态 3D 图标，不要回退 AntD 默认 `Empty`，也不要恢复已删除的生成贴图。
- 进度任务、习惯、倒计时继续使用各自 command / repository / 主进程存储层边界，不要为了统一视觉合并数据模型。
- 进度任务只在项目陪跑内使用摘要、项目卡和记录流；任务管理页不再暴露旧 `进度` 视图入口，历史 `progress` activeView 会回退到列表。

## 4.1 我想改数据统计纸面工作台、维度目录或统计导出

看：

- `src/pages/Statistics/index.tsx`
- `src/pages/Statistics/StatisticsScene.tsx`
- `src/pages/Statistics/stat-prototype.css`（原型 PAGE 7 / 第二轮 / 时段堆叠 / 无右栏 / 第十四轮段 1:1 抽取，2026-12-06 Batch C 起）
- `src/pages/Statistics/statisticsMetrics.ts`（区间派生 + 热力图窗口 `buildProgressHeatmapCells`）
- `src/pages/Statistics/statisticsPageModel.ts`（7 维目录 all/focus/tasks/progress/habits/sleep/diet）
- `src/pages/Statistics/statisticsRange.ts`
- `src/pages/Statistics/statisticsScrollContracts.ts`
- `src/pages/Statistics/exportLogic.ts`（today/week/month/year/custom 导出目标）
- `src/pages/Statistics/components/StatExportModal.tsx`（导出弹窗，仅 PNG 通道）
- `src/constants/sleepFactors.ts`（睡眠影响因素常量，导出链与派生共用）
- 视觉 QA：`scripts/visual-qa/statistics-decarding-electron-check.mjs`、`scripts/visual-qa/decarding-batch-c-electron-check.mjs`（温室素材已拆除，不再有 Figma 资产清单）

搜索：

- `statistics-figma-scene`
- `stat-shell`
- `stat-topbar`
- `stat-left-rail`
- `stat-center-stage`
- `stat-heatmap-grid`
- `stat-heat-window`
- `stat-tooltip`
- `stat-export-modal`
- `STATISTICS_SCROLL_TEST_IDS`
- `lmVisualPage=statistics`

注意：

- 2026-12-06 Batch C 起统计页按原型重建为 `stat-shell > wb-topbar + wb-workbench(左维度目录 + 主画布) + stat-tooltip`：横向分页舞台、分类短文案胶囊、旧 `statistics-workspace` 卡片语言与 `StatisticsScene.css` 均已退役，不得恢复。
- 热力图双形态（决策 S-5）：默认近 60 天原型网格（`stat-heatmap-grid`，20 列 60 格、末格今天、点选读数条）；近半年 / 近一年为横滚长条（`statistics-heatmap-scroll` + `stat-heatmap-grid--long`，瞬态滚动条白名单容器）。
- 主画布挂原型 `scroll-hint-y` 自滚；`statisticsScrollContracts.ts` 白名单只剩 `statistics-heatmap-scroll`。
- 统计页不再使用温室素材（`src/assets/figma-greenhouse/` 已整体删除），也不得从运行时代码引用 `.figma/*`。
- 页面根与工作台不得作为业务滚动容器；只允许 `statisticsScrollContracts.ts` 中的白名单容器滚动。

## 5. 我想改周历竖线对齐、全天栏和网格滚动行为

看：

- `src/pages/Calendar/components/WeekView/index.tsx`（2026-12-10 起周视图单文件承载表头、全天候选、时间网格与当前时间指示；旧 `AllDayRow.tsx`、`TimeGrid.tsx`、`TaskBlock.tsx`、`CourseBlock.tsx`、`CurrentTimeIndicator.tsx` 已删除）
- `src/styles/shell.css`（共享外壳与周视图视觉；历史 `src/styles/greenhouse.css` 已随温室拆除）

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

## 7. 我想改专注时钟、悬浮窗、视觉、习惯按钮或设置面板

看：

- `src/pages/FocusTimer.tsx`
- `src/shared/focusSessionTypes.ts`
- `src/pages/focus-timer/useFocusSessionBridge.ts`
- `src/pages/focus-timer/useFocusTimerController.ts`
- `src/pages/focus-timer/useFocusTimerMedia.ts`
- `src/pages/focus-timer/useFocusTargets.ts`
- `src/pages/focus-timer/useFocusRecords.ts`
- `src/pages/focus-timer/useSegmentedThumb.ts`（分段选中滑块尺寸计算，顶部模式切换条与左栏页签共用）
- `src/pages/focus-timer/FocusTimerPaperScene.tsx`（场景壳：`focus-shell > focus-left-rail + focus-canvas`）
- `src/pages/focus-timer/FocusCanvas.tsx`（中央舞台与顶部模式切换条；原 `FocusMainCard` / `FocusGoalCard` / `FocusModePill` 已删除）
- `src/pages/focus-timer/FocusLeftRail.tsx`（左栏「今日任务 / 习惯打卡」页签）
- `src/pages/focus-timer/FocusDock.tsx`（底部控制坞）
- `src/pages/focus-timer/focus-prototype.css`（原型 `#page-focus` 1:1 样式；原 `FocusTimerPaperScene.css` 已删除）
- `src/pages/focus-timer/prototypeIcons.tsx`（原型内联 SVG 图标，含进入全屏 / 退出全屏 / 沉浸页退出三态）
- `src/pages/focus-timer/FocusFullscreenScene.tsx`
- `src/pages/focus-timer/FocusGrowthPanel.tsx`
- `src/pages/focus-timer/FocusContentPicker.tsx`
- `src/pages/focus-timer/FocusTimerBackgroundPanel.tsx`
- `src/pages/focus-timer/FocusTimerAudioPanel.tsx`
- `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
- `src/focus-floating/FocusFloatingWindowApp.tsx`
- `src/focus-floating/FocusFloatingWindowApp.css`
- `electron/focusSessionRuntime.ts`
- `electron/focusSessionCommandAdapter.ts`
- `electron/focusFloatingWindow.ts`
- `electron/preload.ts`
- `electron/main.ts`
- 视觉 QA：`scripts/visual-qa/focus-timer-paper-parity.mjs`、`scripts/visual-qa/focus-paper-background-panel-qa.mjs`、`scripts/visual-qa/focus-timer-paper-electron-check.mjs`

搜索：

- `FocusSessionSnapshot`
- `focusSessionGetSnapshot`
- `focus-session:snapshot`
- `focusFloating`
- `focus-floating-window`
- `focus-paper-scene`
- `focus-canvas`
- `focus-left-rail`
- `focus-log-paper-modal`
- `focus-prototype`
- `focus-control-buttons`
- `focus-fullscreen-scene`
- `useFocusTimerController`
- `useFocusTargets`
- `useFocusRecords`

注意：

- 普通页是纸面执行台（历史称温室执行台；2026-11-27 温室拆除；2026-12-06 去卡片化起按原型重建为左栏 + 中央画布 + 底部控制坞，样式在 `focus-prototype.css`），全屏态是独立沉浸窗；唯一内置背景预设为「纸面光影」（`focus-paper-background.png`）。
- 2026-06-05 后专注会话运行态不再属于 renderer 页面本地 hook；主进程 `focusSessionRuntime` 是唯一 source of truth，主页面和悬浮窗都只能订阅 snapshot 并通过 IPC 发起 start/pause/resume/stop。
- 悬浮窗 renderer 是 `src/focus-floating/FocusFloatingWindowApp.tsx`，由 `src/main.tsx` 的 `focusFloating=1` 分流加载；`notes-export=1` 必须继续优先于 `focusFloating=1`。
- 专注记录保存必须经过 `electron/focusSessionCommandAdapter.ts` 复用 `src/commands/focus.ts`，不要把跨午夜拆分、dailyStats、任务耗时、习惯记录或 progress 派生重新写回 renderer。
- 后续改专注 UI 时必须先跑 renderer 定向测试和 `focus-timer-paper-parity.mjs` / `focus-paper-background-panel-qa.mjs` 截图 QA；不得恢复底部小贴士横条、伪造植物等级/经验，或把用户背景铺成整页温室背景。

**番茄钟间隔休息与多轮循环（2026-11-04）**

看：

- `src/shared/pomodoroSettings.ts`
- `src/shared/settings.ts`
- `src/types/index.ts`（`PomodoroSettings`）
- `src/shared/focusSessionTypes.ts`
- `electron/focusSessionRuntime.ts`
- `src/pages/focus-timer/useFocusTimerController.ts`
- `src/components/settings/UserOptionsFocusTab.tsx`
- `src/components/UserOptionsModalContent.tsx`
- `electron/focusSessionRuntime.pomodoro.test.ts`
- `src/components/UserOptionsModal.pomodoro.test.tsx`
- `docs/plans/2026-11-04-pomodoro-interval-break-and-repeat-implementation-plan.md`

搜索：`focus.pomodoro`、`PomodoroSettings`、`FocusCycleState`、`resolveNextCycleState`、`phase-changed`、`data-focus-phase`、`番茄钟循环`。

注意：

- 循环阶段状态机只在主进程 `focusSessionRuntime`；不要在 renderer 监听 `completed` 后二次 `start()`，否则破坏唯一真源并让悬浮窗断链。
- `focus.pomodoro` 整组保存在 `DBData.settings.focus.pomodoro`；不要放进页面 localStorage。
- 运行中修改在下次「开始」才生效；只有 `focus` 段落 `focusLogs`，休息段与阶段切换不产生记录或完成通知。
- 入参必须经 `normalizePomodoroSettings` clamp 后才能进入状态机。
- 番茄钟专注时长读取 `settings.focus.defaultDuration`，不要再写死 25 分钟。

## 7.1 我想改健康记录睡眠、饮食/饮水纸面工作台

看：

- `src/pages/HealthRecord/index.tsx`
- `src/pages/HealthRecord/components/HealthRecordScene.tsx`（场景壳：顶栏「折叠钮 + 饮食与饮水 / 睡眠记录 页签 + CSV 钮 + 日期导航 + 回到今天」→ 工作台「左最近记录栏 + 主舞台」→ 页内 toast；切页签或进入时间线编辑态经 `HEALTH_RECORD_SCROLL_TOP_EVENT` 滚回顶部）
- `src/pages/HealthRecord/HealthRecordScene.css`（2026-12-07 起不再含弹窗高度补丁；弹窗高度已由 `src/components/paper/PaperModal.css` 全站统一处理）
- `src/pages/HealthRecord/health-prototype.css`（原型 `#page-health` 1:1 样式；窄窗口容器查询分界 `< 1100px`，左最近记录栏变页顶横向卡片）
- `src/pages/HealthRecord/components/HealthRecentRail.tsx`、`HealthPageChrome.tsx`、`TopbarButtons.tsx`、`HealthToast.tsx`
- `src/pages/HealthRecord/components/SleepCsvImportModal.tsx`、`SleepQuickAdjust.tsx`、`healthMetrics.ts`、`healthPrototypeIcons.tsx`
- `src/pages/HealthRecord/components/SleepHealthSection.tsx`
- `src/pages/HealthRecord/components/DietHealthSection.tsx`
- `src/pages/DietRecord/components/DietQuickEntryCard.tsx`
- `src/pages/DietRecord/components/DietFavoritesPanel.tsx`
- `src/pages/DietRecord/components/DietTimeline.tsx`
- `src/pages/DietRecord/components/WaterTracker.tsx`
- 视觉 QA：`scripts/visual-qa/health-paper-parity.mjs`、`scripts/visual-qa/decarding-batch-c-electron-check.mjs`

搜索：

- `health-record-figma-scene`
- `health-sleep-layout`
- `health-diet-layout`
- `health-sleep-history-scroll`
- `health-diet-timeline-scroll`
- `water-intake-panel`
- `sleep-csv-paper-modal`
- `lmVisualPage=health-sleep`
- `lmVisualPage=health-diet`

注意：

- 健康记录页是 scenic/full-bleed 页面，整页与局部均为纸面视觉（历史 health Figma 背景已随温室素材拆除）。
- 原型 `#page-health` 的窄窗口分界 880px 是在原型自身宽导航栏之外量的；应用左侧是窄图标栏，分界统一换算为 1100px，不得直接照抄 880。
- 页面根、scene 壳、hero、主舞台外壳不得成为业务滚动容器；历史列表、导入预览、饮食时间线、录入表单、右栏和常吃列表等业务滚动必须使用 `useTransientScrollbar`。
- 饮食、饮水、睡眠写入继续走 `src/commands/wellness.ts` 和 `src/commands/settings.ts`，不要把主进程存储层（SQLite）写入逻辑散回页面层。

## 8. 我想改用户选项分组、字段布局或 AI 连接测试反馈

看：

- `src/components/UserOptionsModalContent.tsx`
- `src/components/settings/UserOptionsAiTab.tsx`
- `src/components/settings/UserOptionsDisplayTab.tsx`
- `src/components/settings/UserOptionsFocusTab.tsx`
- `src/shared/pomodoroSettings.ts`
- 检查文件（2026-12-10 拆分，共 6 份 / 32 条）：`src/components/UserOptionsModal.aiSettings.core.test.tsx`、`.layout.test.tsx`、`.validation.test.tsx`、`.apiKey.test.tsx`、`.models.test.tsx`、`.providers.test.tsx`
- 共享夹具：`src/test/userOptionsAiSettingsMocks.ts`、`src/test/userOptionsAiSettingsHarness.tsx`

搜索：

- `基础设置`
- `时间设置`
- `专注设置`
- `番茄钟循环`
- `数据设置`
- `aiValidationResult`
- `notifyFocusReminderInterval`
- `focus.pomodoro`
- `pomodoroEnabled`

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
- `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`（当前唯一工作区入口；旧 `index.tsx` 外壳已于 2026-12-10 清理）
- `src/pages/Notes/notes.css`（`.notes-paper-scene` 双栏工作台覆盖；2026-11-28 收口改名）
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
- `docs/plans/2026-05-23-ai-parse-entry-hardening-design.md`
- `docs/plans/2026-05-23-ai-parse-entry-hardening-implementation-plan.md`

搜索：

- `ai:parse-input`
- `parseExplicitSections`
- `applyAIAssistantTaskPlanDateResolution`
- `applyAIAssistantCandidateDateResolution`
- `AI_ASSISTANT_PARSE_JSON_SCHEMA`
- `invalid-schema`
- `normalizeAIAssistantParsePayload`
- `normalizeAIAssistantParsePayloadWithReport`
- `CandidateCards`
- `confirmSleepCandidate`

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

## 12.1 我想改周复盘（对话式）、周历复盘入口或反思信数据

看：

- 入口与编排：`src/services/aiChatOrchestrator.ts`（`handleWeeklyReflection` 分支）、`src/services/reflectionWindow.ts`（滚动 7 天窗口与锚点口径）、`src/services/reflectionActionBridge.ts`（行动确认回写信件协议）
- 周历入口：`src/pages/Calendar/components/WeeklyReflectionLauncherModal.tsx`、`src/pages/Calendar/index.tsx`（「本周总结」按钮）
- 聊天入口：`src/pages/AIAssistant/index.tsx`（快捷指令「本周复盘」与 `weekly-reflection` 意图）、`src/components/AIAssistant/ReflectionConsentModal.tsx`、`src/components/AIAssistant/ChatMessageList.tsx`（`reflection-letter` 块渲染）
- 信件数据与共享组件：`src/commands/reflectionLetters.ts`、`src/services/weeklyReflectionPack.ts`、`src/components/reflection-letter/*`
- 定时提醒：`src/services/weeklyReflectionSchedule.ts`、`src/App.tsx`（到点轻提示条）
- 实施计划：`docs/plans/2026-10-11-weekly-reflection-entry-conversation-transformation-plan.md`

## 13. 我想改 AI 对话助手、动作卡或智能自动执行策略

看：

- `src/pages/AIAssistant/index.tsx`
- `src/types/ai.ts`
- `src/services/aiAssistantContextPack.ts`
- `src/services/aiAssistantAutoActions.ts`
- `src/services/aiClient.ts`
- `src/commands/aiAssistant.ts`
- `docs/plans/2026-05-23-ai-chat-assistant-automation-design.md`
- `docs/plans/2026-05-23-ai-chat-assistant-automation-implementation-plan.md`

如果任务涉及 AI 对话助手 UI 原型、右侧详情栏、卡片呈现或设计师重构交接，优先在上述两份计划文档内搜索：

- `UI 防重构`
- `功能原型布局`
- `AIChatBlock 显示规范`
- `温室书房`（历史视觉方向；2026-11-27 温室拆除后 AI 页面为纸面工作台，见 `scripts/visual-qa/ai-paper-parity.mjs`）
- `设计/生图主提示词`

如果任务是让 AI 从头到尾自动开发整条对话助手主线，优先在 implementation plan 内搜索：

- `End-to-End Auto-Development Control`
- `Package Map`
- `Package Gates`
- `Stop Conditions`
- `Definition of Done`
- `Task 0: Add shared AI chat scenario fixtures`
- `Final Manual QA Script`
- `Auto-Developer Completion Checklist`

当前已落地入口优先看：

- `src/shared/ai/chatScenarioFixtures.ts`
- `src/shared/ai/modelRuntimeSettings.ts`
- `src/shared/ai/actionRegistry.ts`
- `src/shared/ai/entryContextSummary.ts`
- `src/shared/ai/entrySourceUi.ts`
- `src/components/AIAssistant/useAIChatController.ts`
- `src/pages/AIAssistant/hooks/useAIAssistantTurnOrchestration.ts`
- `src/services/aiChat/intentVocabulary.ts`
- `src/services/aiChat/turnContext.ts`
- `src/services/aiIntentRouting.ts`
- `electron/ai/coach.ts`
- `src/components/AIAssistant/ChatShell.tsx`
- `src/components/AIAssistant/InspectorPanel.tsx`
- `src/components/AIAssistant/ComposerBar.tsx`
- `src/components/AIAssistant/ModelCapabilityBar.tsx`
- `src/components/AIAssistant/ChatMessageList.tsx`
- `src/components/AIAssistant/ActionProposalCards.tsx`
- `src/services/aiChatOrchestrator.ts`
- `src/services/aiActionProposalBuilder.ts`
- `src/services/aiActionRiskPolicy.ts`
- `src/services/aiActionExecutor.ts`
- `src/services/aiClarificationFlow.ts`
- `src/services/aiToolCapabilityState.ts`
- `src/services/aiWebSearch.ts`
- `src/services/aiKnowledgeBaseTool.ts`
- `src/services/aiMcpToolConfig.ts`
- `src/repositories/aiChatRepository.ts`
- `src/commands/aiChat.ts`
- `src/services/aiActionSafety.test.ts`

主进程 Agent 运行时、工具总线、14 项内置技能、记忆中心与分层评测（Phase A–E，2026-12-11 更新）：

- Provider 原生工具调用与缓存冻结：`electron/ai/providers/openaiCompatible.ts`、`electron/ai/providers/azureOpenAI.ts`、`electron/ai/providers/structuredOutput.ts`、`electron/ai/providerRegistry.ts`、`electron/ai/agentToolTypes.ts`、`electron/ai/toolSchemaFreeze.ts`、`electron/ai/xmlReactFallback.ts`、`src/shared/ai/agentModelCapabilities.ts`（步执行测试：`electron/ai/providers/agentStep.test.ts`）
- 主循环、感知与 IPC：`electron/ai/agent/agentLoop.ts`、`electron/ai/agent/tier0Perception.ts`、`electron/ai/agent/contextHygiene.ts`、`electron/ai/agentIpc.ts`、`src/types/aiAgent.ts`
- 工具总线与 HITL：`electron/ai/tools/toolContract.ts`、`electron/ai/tools/toolRegistry.ts`、`electron/ai/tools/readTools.ts`、`electron/ai/tools/writeTools.ts`、`electron/ai/tools/notesTools.ts`、`electron/ai/tools/signatureTools.ts`、`electron/ai/tools/skillTools.ts`、`electron/ai/tools/memoryTools.ts`、`electron/ai/tools/hitlGate.ts`
- 14 项内置核心技能：`electron/ai/skills/skillLoader.ts`、`electron/ai/skills/skillTypes.ts`、`electron/ai/skills/*/SKILL.md`
- 双层画像与记忆中心：`electron/ai/memory/memoryGuards.ts`、`electron/ai/memory/inlineMemoryExtractor.ts`、`electron/ai/memory/sleepTimeConsolidator.ts`、`electron/ai/memory/softCommitments.ts`、`electron/ai/memoryIpc.ts`、`src/services/aiPendingMemoryReminder.ts`、`src/types/aiMemory.ts`
- 渲染层桥接、工作台与富文本：`src/services/aiAgentBridge.ts`、`src/pages/AIAssistant/hooks/useAIMemoryCenter.ts`、`src/types/aiWorkbench.ts`、`src/components/AIAssistant/workbenchSync.ts`、`src/components/AIAssistant/aiWorkbenchIcons.tsx`、`src/components/AIAssistant/ProfileAndMemoryPanel.tsx`、`src/components/AIAssistant/AgentPendingApprovalCard.tsx`、`src/components/AIAssistant/chatMarkdown.tsx`、`src/components/AIAssistant/ChatCodeBlock.tsx`、`src/components/AIAssistant/ChatMermaidBlock.tsx`、`src/components/AIAssistant/ChatMiniChartBlock.tsx`
- 分层评测：`electron/ai/eval/agentEvalTypes.ts`、`electron/ai/eval/agentEvalSuite.ts`、`electron/ai/eval/agentEvalRunner.ts`、`electron/ai/eval/agentEvalRunner.test.ts`、`scripts/eval/run-agent-eval.mjs`、`scripts/eval/run-eval.mjs`

设计文档中的下列名称是长期 renderer/API 方向，当前第一版可由现有 `ChatMessageList / ActionProposalCards / InspectorPanel / CandidateCards` 临时承载，不要误判为必须已有同名文件：

- `ChatStream`
- `InlineSummaryCard`
- `CandidateSummaryGroup`
- `ActionDiffCard`
- `EvidenceSummaryCard`
- `ClarificationCard`

页面来源入口当前落在：

- `src/pages/DailySummary.tsx`
- `src/pages/TaskManager.tsx`
- `src/pages/Calendar/index.tsx`
- `src/pages/HealthRecord/index.tsx`
- `src/App.tsx`

安全回归优先看：

- `src/services/aiActionSafety.test.ts`
- `src/services/aiActionRiskPolicy.test.ts`
- `src/services/aiActionExecutor.test.ts`

搜索：

- `AIChatSession`
- `AIChatMessage`
- `AIChatBlock`
- `AIActionProposal`
- `AIActionExecution`
- `AIModelRuntimeSettings`
- `AIAssistantProfile`
- `AIExternalToolConfig`
- `decideAIActionExecutionMode`
- `executeAIActionProposal`
- `runAIChatTurn`
- `lastRouteId`
- `deriveTurnContext`
- `shouldContinuePreviousIntent`
- `runAIWebSearch`
- `AIClarificationState`
- `chatScenarioFixtures`
- `AIActionPreview`
- `useAIChatController`
- `ChatShell`
- `ChatStream`
- `InspectorPanel`
- `ComposerBar`
- `InlineSummaryCard`
- `CandidateSummaryGroup`
- `ActionDiffCard`
- `EvidenceSummaryCard`
- `ClarificationCard`
- `prepareAgentStepContext`
- `freezeToolDefinitions`
- `parseXmlToolCalls`
- `runAgentLoop`
- `analyzeTier0Perception`
- `createAgentToolRegistry`
- `loadSkillCatalog`
- `buildMemoryTailContext`
- `consolidateOfflineMemories`
- `runAgentTurnThroughBridge`
- `useAIMemoryCenter`
- `ProfileAndMemoryPanel`
- `AgentPendingApprovalCard`
- `ChatMiniChartBlock`
- `applyAgentStreamWorkbenchEvent`
- `ai-composer-incognito-toggle`
- `ai-msg-save-to-note`
- `computePassAtK`
- `computePassPowK`
- `runAgentEvalSuite`
- `AGENT_EVAL_SUITE`

## 14. 我想改 DB / IPC / 预加载 / 逻辑日期与串行队列

看：

- `electron/preload.ts`
- `electron/db.ts`（含 `swapMainSqliteFile` 原子替换主库、`enqueueMainDBWrite` 串行写队列与 `broadcastDBUpdated` 广播）
- `electron/backup/zipArchive.ts`
- `electron/backup/backupService.ts`
- `electron/storage/schema.ts`（`SCHEMA_VERSION = 2`：27 张 v1 核心表 + 6 张 AI 画像/记忆/挂起运行表 + 3 张 FTS5 虚拟表）
- `electron/storage/zhSegmenter.ts`（`Intl.Segmenter` 中文预分词）
- `electron/storage/ftsIndexRepository.ts`
- `electron/storage/agentMemoryRepository.ts`
- `electron/storage/agentPendingRunRepository.ts`
- `electron/ai/agentIpc.ts`、`electron/ai/memoryIpc.ts`
- `src/services/db.ts`、`src/services/dbSnapshot.ts`
- `src/utils/logicalDate.ts`（全站 `dayStartHour` 逻辑今天、本地时间与日历校验统一工具：`resolveLogicalDate`、`formatLogicalDate`、`isLogicalToday`、`isValidCalendarDate`、`parseHourMinute`、`formatLocalDateFromIso`、`formatLocalClockTime`、`resolveLogicalDateTime`、`toLogicalDayMinutes`、`computeCircularMeanMinutes`、`computeCircularStdDevMinutes`）
- `src/utils/habitSchedule.ts`（全站唯一习惯排期与连胜工具：`isHabitDueOnDate`、`calculateHabitStreak`，支持月末吸附与逻辑日归零）
- `src/hooks/useLogicalToday.ts`（跨 `dayStartHour` 换日边界自动刷新的共享 Hook）
- `src/utils/commandQueue.ts`（按集合 key 串行化读-改-写队列 `enqueueCollectionOp`）
- `src/types/backup.ts`
- `src/global.d.ts`

搜索：

- `contextBridge.exposeInMainWorld`
- `db:update`
- `DB_UPDATED_EVENT`
- `resolveLogicalDate`
- `formatLogicalDate`
- `isLogicalToday`
- `enqueueCollectionOp`
- `enqueueMainDBWrite`
- `backup:export-package`
- `backup:export-json`
- `backup:pick-and-inspect`
- `backup:restore-package`
- `swapMainSqliteFile`
- `ai:parse-input`
- `SCHEMA_VERSION`
- `segmentForFtsIndex`
- `ai:agent-run`
- `ai:memory-snapshot`

## 15. 我想改本地完整备份与恢复 / 软删除过滤工具

看：

- 归档底层：`electron/backup/zipArchive.ts`
- 备份与恢复服务：`electron/backup/backupService.ts`
- 类型定义：`src/types/backup.ts`
- 主库原子替换：`electron/db.ts`（`swapMainSqliteFile`）
- 日记库镜像对账：`electron/journalLibrary.ts`（`reconcileJournalLibraryMirror`）
- 预加载与全局声明：`electron/preload.ts`、`src/global.d.ts`
- 设置页 UI：`src/components/UserOptionsModalContent.tsx`、`src/components/settings/UserOptionsDataTab.tsx`
- 本地软删除过滤与规范化工具：`src/utils/syncFilters.ts`、`src/shared/expandedSyncNormalization.ts`

搜索：

- `createBackupService`
- `createZipBuffer` / `readZipBuffer`
- `backup:export-package` / `backup:export-json` / `backup:pick-and-inspect` / `backup:restore-package`
- `pre-restore-`
- `secretsExcluded`
- `swapMainSqliteFile`
- `reconcileJournalLibraryMirror`
- `isActiveSyncEntity` / `EXPANDED_SYNC_COLLECTION_KEYS`

## 17. 我想改打包、懒加载或最终验证规则

看：

- `vite.config.ts`
- `package.json`
- `docs/ai/TESTING.md`
- `docs/ai/WORKFLOWS.md`

搜索：

- `resolveManualChunk`
- `vendor-antd`
- `npm run dev`

## 18. 我想改启动预热、原生 boot splash、开屏门控或启动产物检查

看：

- 主进程启动顺序：`electron/main.ts`
- 原生启动层与预发起 dbRead：`index.html`
- React 开屏与最短/最长门控：`src/components/SplashScreen.tsx`
- boot splash 接管：`src/startup/bootSplashBridge.ts`
- 启动数据 single-flight：`src/services/dbSnapshot.ts`
- 数据预热与图片预热：`src/services/startupWarmup.ts`
- 就绪门控：`src/startup/startupReadiness.ts`
- 后台预载调度：`src/startup/startupPreload.ts`
- 关键图片清单：`src/startup/criticalAssets.ts`
- 启动埋点：`src/services/startupTrace.ts`
- 产物检查：`scripts/verify-startup-build.mjs`

搜索：

- `show: false`
- `ready-to-show`
- `lm-boot-splash`
- `__lmRawDbSnapshotPromise`
- `app:get-startup-snapshot`
- `beginStartupWarmup`
- `getStartupReadiness`
- `scheduleStartupPreload`
- `MIN_SPLASH_MS`
- `vendor-mdxeditor`

注意：

- `notes-export=1` 与 `focusFloating=1` 入口不加载 startupWarmup，也不发起启动 dbRead 预热。
- 修改 vite 分包时必须保持 NotesExportApp 仍能运行时加载 mdxeditor；`vendor-runtime` 承载 Vite preload-helper，不得删掉后让 App 重新静态引用 vendor-mdxeditor。
- 改动启动预热后必须跑 `scripts/verify-startup-build.mjs`，并最后补一次 `npm run dev`。

## 19. 我想改 Figma 设计系统、Tokens、基础组件或矢量图标库

看：

- 导出组件与图标运行时库：`src/components/design-system/*`（`<FigmaIcon />` 与 18 个 `DS*` 组件：`DSButton`、`DSGhostButton`、`DSSwitch`、`DSCheckbox`、`DSCheckmark`、`DSTodoCheck`、`DSInput`、`DSInputClearAll`、`DSTextarea`、`DSTextareaResizeHandle`、`DSSegmented`、`DSSegmentedItem`、`DSTag`、`DSAvatar`、`DSTimeDivider`、`DSCalendarWeek`、`DSFocusIndicator`、`DSWeeklySummaryCard`）
- 设计系统 tokens：`src/styles/figma-tokens.css`（Light + Emerald 1:1 对齐 Figma 变量真源，动态衔接 `--lm-paper-*`）
- 纸面通用容器与浮层类名：`src/components/paper/*`（只保留 `PaperModal`、`PaperPage`、`PaperPopover`、`paperFloatingPanelClassNames`、`paperModalCompatClassNames`；`PaperButton` / `PaperTag` / `PaperTabs` / `PaperSegmentedControl` 已淘汰）
- 图标同步脚本：`scripts/sync-figma-icons.mjs`（源 `.design/figma-refresh-v1/sources/home/assets/` 与 `icons/svg/`）
- 生成后图标资产：`src/assets/figma-icons/svg/*`、`src/assets/figma-icons/iconRegistry.ts`
- AntD 全局同步：`src/context/ThemeProvider.tsx`

搜索：

- `FIGMA_ICON_REGISTRY`
- `--lm-ds-`
- `DSButton`
- `DSGhostButton`
- `DSSwitch`
- `DSTodoCheck`
- `DSSegmented`
- `DSWeeklySummaryCard`

## 20. 我想改外部桌面 AI 智能体协同、MCP / CLI、观战模式或协同中心（2026-12-18 Stage 1）

看：

- 共享契约与基础不变量：`src/shared/externalAgentTypes.ts`、`electron/external/bridgeContract.ts`、`src/utils/logicalDate.ts`（`dayStartHour` 统一 `0..12`）、`electron/storage/sqliteErrors.ts`（`SQLITE_BUSY` 防误归档）、`electron/shared/notesFsCore.ts`（纯 Node 笔记与侧车核心）
- 受保护回环桥接与无头生命周期：`electron/external/bridgeAuth.ts`、`electron/external/discovery.ts`、`electron/external/bridgeServer.ts`、`electron/external/headlessLifecycle.ts`、`electron/singleInstance.ts`
- R0–R3 风险引擎、操作前快照、整批撤销与租约状态机：`electron/external/atomicFile.ts`（随机后缀 + Windows 瞬时锁重试原子写盘）、`electron/external/riskEngine.ts`、`electron/external/snapshotService.ts`、`electron/external/batchUndoManager.ts`、`electron/external/focusDeferralTray.ts`、`electron/external/auditStore.ts`、`electron/external/leaseManager.ts`
- MCP `2025-11-25`、JSON CLI、`--dry-run` 与 5 客户端配置：`electron/external/toolNaming.ts`（下划线 MCP 命名双向兼容与显式批次工具名）、`electron/external/cliPaths.ts`（模块相对路径定位，零 `process.cwd()` 依赖）、`electron/external/dryRunPlanner.ts`、`electron/external/mcpServer.ts`（含 `batch_begin` / `batch_commit` / `batch_undo` 与 `_batchId` / `_dryRun`）、`electron/external/mcpStdioProxy.ts`（跨进程启动锁 + 冷却防重入）、`electron/external/clientConfigs.ts`（Z Code `mcp.servers` 与真实配置路径）、`electron/external/lmCli.ts`（支持 `--args-file` / `--args-base64`）、`bin/lm.mjs`、`scripts/build-cli.mjs`
- 全域读写对等与实时专注控制：`electron/ai/tools/readTools.ts`、`notesTools.ts`、`writeTools.ts`、`memoryTools.ts`、`focusControlTools.ts`、`agentUndo.ts`、`electron/ai/agentIpc.ts`、`src/shared/ai/userFacingCopy.ts`
- 主进程集成与预加载：`electron/main.ts`、`electron/preload.ts`、`electron/trayManager.ts`、`electron/focusSessionCommandAdapter.ts`、`src/global.d.ts`
- 前端观战态、双层守卫与协同中心：`src/services/externalAgentLeaseState.ts`、`src/services/db.ts`、`src/services/notes.ts`、`src/services/journalLibrary.ts`、`src/components/SpectatorModeBanner.tsx`、`src/components/settings/ExternalAgentStatusPanel.tsx`、`src/components/settings/ExternalAgentHubModal.tsx`、`src/components/settings/clipboardUtils.ts`、`src/components/settings/UserOptionsAiTab.tsx`、`src/App.tsx`
- 验证脚本与 5 客户端台账：`scripts/verify/external-agent-stage1-e2e.mjs`、`scripts/verify/external-agent-stage1-stress.mjs`、`docs/testing/external-agent-stage1-client-verification.md`

搜索：

- `ExternalBridgeServer`
- `createExternalAgentLeaseManager`
- `createBatchUndoManager`
- `createFocusDeferralTray`
- `createMcpHttpHandler`
- `runMcpStdioProxy`
- `generateClientConfig`
- `SpectatorModeBanner`
- `ExternalAgentStatusPanel`
- `ExternalAgentHubModal`
- `bridge-discovery.json`
- `--headless-bridge`
