# 功能地图

适用范围：按功能定位页面、服务、主进程文件和测试

最后更新时间：2026-12-29

> **温室拆除标注（2026-11-27）**：温室系统（`GreenhouseModal` / `GreenhouseSegmentedControl` / 共享温室背景 / 旧温室组件与样式目录 / 旧温室素材与 QA 脚本）已整体拆除，纸面（暖白底 `#FBF9F6`、白卡、近黑文字、暖灰线、12px 圆角）是唯一视觉基线；主弹窗统一用 `PaperModal`（`src/components/paper/PaperModal.tsx`），互斥切换统一用 `DSSegmented`，浮层类名用 `paperFloatingPanelClassNames` / `paperModalCompatClassNames`。下文残留的「温室」字样分两类：带日期的历史收口点保留原叙述；旧 `*-greenhouse-*` 类名与测试 id 已于 2026-11-28 收口为 paper 命名（如 `task-edit-paper-modal`），不代表温室视觉还在。已拆除的组件、素材与脚本路径不得再引用。

建议先读：`LOCATIONS.md`

## 1. 每日总结 DailySummary

- 页面入口：
  - `src/pages/DailySummary.tsx`
  - `src/pages/home/HomeDailySummaryPage.tsx`、`src/pages/home/homeModel.ts`
- 相关服务：
  - `src/services/db.ts`
  - `src/services/journalLibrary.ts`
  - `src/services/projectCollections.ts`
  - `src/services/wellnessTrends.ts`（睡眠/饮水统一聚合真源）
  - `src/shared/ai/entryContextSummary.ts`
- 近期收口点：
  - 三态日期胶囊（`今日 / 昨日 / 自选`）统一滑块；接入 `useLogicalToday` 在 `dayStartHour` 跨日自动刷新并冲洗草稿
  - 首屏后切日期不再回到整页 loading；切页时先等待草稿队列落盘成功再清理 `clearRendererDirty`
  - 页面滚动容器接入 transient scrollbar；历史日期通过 `onAIContextStateChange` 实时同步给全局 AI 入口
  - 顶栏新增「导出长图」按钮（紧跟日期与周次右侧细竖线后，`26px` 轻透纸面风并悬停显主题色）；全部 4 套导出长图（`DailySummaryExport` / `WeeklySummaryExport` / `MonthlySummaryExport` / `RangeSummaryExport`）已于 2026-12-25 按新版原型重构为统一 `1080px` 宽、自动跟随浅/深色与 6 套主题色的纯前端排版长图（共享内核 `src/components/summary-export/*`）；2026-12-29 全面切换消费共享聚合层 `src/shared/summaryAggregation/*`，补齐 `progressRecords`/`'all'` 广播刷新、导出前强刷 `getDB()` 快照（保草稿）、历史日金句对齐、预览窗锁定与卸载清理守卫，并支持内外部 AI 经 `summary-export=1` 安全代导出（详见 §21）
  - 2026-12-27「动静聚焦（312）」分区升级：3 列纯状态右列（`data-column-role="status"`）使用半透明薄雾洗底完整透出棕榈叶影；「目标计划」计数与操作按钮收进 `HomeCardShell` 标题行；非书写分区标题提黑、列距/段距拉宽且跳转按钮附带柔和底色
- 典型测试：
  - `src/pages/DailySummary.PastButton.test.tsx`
  - `src/pages/DailySummary.JournalLibrary.test.tsx`
  - `src/pages/DailySummary.TomorrowPlanEntry.test.tsx`
  - `src/pages/DailySummary.Batch3Regressions.test.tsx`
- 适合搜索的关键词：
  - `daily-summary-date-slider`
  - `viewMode`
  - `pastDate`
  - `useTransientScrollbar`

## 2. 笔记与日记库 Notes / JournalLibrary

- 页面入口：
  - `src/pages/Notes/index.tsx`
  - `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`（App 直接加载的工作区；旧 `index.tsx` 外壳已于 2026-12-10 清理）
- 相关服务：
  - `src/services/notes.ts`
  - `src/services/journalLibrary.ts`
- 主进程：
  - `electron/notes.ts`
  - `electron/journalLibrary.ts`
- 典型测试：
  - `src/pages/Notes/__tests__/*`
  - `src/pages/Notes/__tests__/notesOutline.test.tsx`
  - `src/pages/JournalLibrary/index.test.tsx`
  - `electron/journalLibrary.test.ts`
- 2026-12-05 Batch B 收口：
  - Notes / JournalLibrary 按原型 `#page-notes` 1:1 重建为 `notes-shell` + `wb-workbench` + `notes-left-rail` / `notes-center-stage` / `notes-right-rail`，样式来自 `src/pages/Notes/notes-prototype.css`
  - 文件树主界面改为 `src/pages/Notes/components/FileSidebar/PrototypeFileTree.tsx`，支持文件夹展开、右键菜单、内联重命名、移动到子菜单、空白右键新建、拖拽移动、只读模式与收藏星标
  - 右栏大纲由 `src/pages/Notes/components/Outline/NotesOutlineRail.tsx` 与 `src/pages/Notes/utils/outline.ts` 提供，顶部恢复对称 `14px` 内边距；5–6 级标题收口到 4 级；点击真实滚动编辑器
  - 中栏 `notes-stage-head` 承担标题编辑与对称 `14px` 左右内边距；左栏支持收起与 `248-420px` 拖宽（默认 `248px`）
  - 底部状态栏显示字数、阅读分钟、保存状态；右侧“实时排版 / Markdown 源码 / 实时预览 / 栏宽”菜单
  - Notes 标签写入根目录 `.lifemanager/note-meta.json` 侧车；支持标签栏增删、字体/字号偏好
  - JournalLibrary 新增 `DailyJournal.mood` 心情、`starred` 收藏、心情筛选条、树内心情圆点和模板套用；新建今日日记直接创建
  - 2027-01-02 记录模板全面重构：默认空白开始（`autoApplyOnNewDay: false`），首页/日记库模板菜单、模板库顶部条与设置中心「外观 → 每日记录模板」四处均可一键开关自动套用；内置 4 套预设支持直接编辑、一键恢复初始内容、按需隐藏与统一排序；模板编辑器升级为 8 项动态变量、去假字块转换、待办回车续行、Markdown 快捷输入与 `Ctrl+Z` 撤销；日记库补齐套用后顶部「一键撤销」条、文件树右键模板子菜单，并修复首页清空今日后日记库「回到今天」重灌模板及空模板误报成功漏洞。
  - 2026-12-27 模板与 Markdown 统一升级：日记模板迁入 SQLite `settings.dailySummary.journalTemplates`（与每日总结实时互通，支持所见即所得动态芯片模板工作室与共用套用弹窗）；笔记/日记库补齐 MDXEditor 语言别名与兜底解析器、往返防转义、CSP 放行 `https:`/`http:` 图片、`notes:save-image-asset` / `media:save-managed-bytes` 截图粘贴上传、PDF 等待代码高亮与打印分页；`BlockEditor`、`ExportMarkdownContent`（去 `html2canvas` `object-fit: cover` 畸变）、`ChatMermaidBlock`（`htmlLabels: false` + 暗色色板 + 缩放弹窗）、跨页面纯文本剥离与重复任务规则同步修复
- 适合搜索的关键词：
  - `notesAPI`
  - `journalLibraryAPI`
  - `requestedLibraryMode`
  - `showInLibrary`
  - `notes-prototype.css`
  - `PrototypeFileTree`
  - `note-meta.json`
  - `notesOutlineOpen`
  - `journalOutlineOpen`

## 3. 任务与进度 TaskManager / Progress

- 页面入口：
  - `src/pages/TaskManager.tsx`
- 纸面工作台与拆分组件（2026-11-27 温室已拆除）：
  - `src/pages/task-manager/TaskManagerScene.tsx`
  - `src/pages/task-manager/TaskManagerScene.css`
  - `src/pages/task-manager/components/TaskManagerToolbar.tsx`
  - `src/pages/task-manager/components/TaskManagerViewSwitch.tsx`
  - `src/pages/task-manager/components/TaskManagerFilterPanel.tsx`
  - `src/pages/task-manager/components/TaskManagerTaskTableView.tsx`
  - `src/pages/task-manager/components/TaskManagerKanbanView.tsx`
  - `src/pages/task-manager/components/TaskManagerQuadrantView.tsx`
  - `src/pages/task-manager/components/TaskManagerCalendarView.tsx`
  - `src/pages/task-manager/components/TaskManagerDateTaskPopup.tsx`
  - `src/pages/task-manager/components/TaskManagerGanttView.tsx`
  - `src/pages/task-manager/hooks/useTaskManager*.ts`
  - `src/pages/task-manager/taskManagerScrollContracts.ts`
- 任务大弹窗（PaperModal，原温室外壳已拆除）：
  - `src/components/paper/PaperModal.tsx` / `PaperModal.css`
  - `src/components/TaskEditModal.tsx`
  - `src/components/TaskInfoModal.tsx`
  - `src/components/ProgressTaskInfoModal.tsx`
  - `src/components/RecycleBinModal.tsx`
  - `src/components/TaskDateConfigModal.tsx`
- Figma 运行时资产：已拆除（旧 `figma-greenhouse` 整体删除，任务管理不再使用温室素材）
- 相关命令与服务：
  - `src/commands/taskProgress.ts`
  - `src/repositories/progressRepository.ts`
  - `src/services/taskProgressMetrics.ts`
  - `src/services/projectRules.ts`
  - `src/services/projectCollections.ts`
- 近期收口点：
  - 2026-06-20 后任务管理已进入沉浸式温室工作台，使用 `.figma/45_240` 迁移后的运行时资产，背景和主工作区底边按 scenic 页面处理
  - 顶部显式视图为列表、看板、四象限、日历、甘特图；旧任务管理 `进度` 视图入口已归并到 `项目陪跑`
  - 页面不显示任务管理 AI 助手入口，但保留 `task-manager-open-ai-assistant` 事件和上下文构建能力
  - 日历“更多”改为日期旁边的小任务框，任务项显示标题、状态、时间，点击任务打开现有详情弹窗
  - 甘特图保留前 30 天 / 今天 / 后 30 天、左列会话内拖拽、横向时间轴滚动、周末轻区分和今天轻标记
  - 列表固定表头与列宽必须实时对齐；视觉 QA metadata 会记录列宽差值
  - 业务滚动白名单由 `taskManagerScrollContracts.ts` 管理，视觉 QA 会阻断页面根、场景壳、主舞台、主工作区外壳和工具栏异常滚动
  - 2026-06-22 后任务新建 / 编辑、普通任务详情、进度任务详情和回收站四类大弹窗接入统一弹窗外壳（历史为温室外壳；2026-11-27 起为 `PaperModal`）；表单和回收站有固定底部操作区，详情操作在标题栏，回收站支持上层只读详情
  - 2026-06-24 后任务域补齐阶段覆盖日期与项目设置、进度卡片补录 / 编辑小面板、进度详情内补录上层弹窗；不要再把这些入口当作普通白色弹窗处理
  - 2026-11-27 起 `PaperModal` 与 `paperFloatingPanelClassNames` 服务于专注、饮食、周历、每日总结、明日计划、笔记、日记库、习惯、倒计时、统计、健康记录和任务管理小浮层；新增主弹窗优先直接使用 `PaperModal`，`Modal.confirm` / `Drawer` 使用 `paperModalCompatClassNames`（历史口径 `GreenhouseModal` / `greenhouseModalCompatClassNames` 已拆除）
  - 2026-12-07 起通用弹窗高度全站统一治理只落在 `src/components/paper/PaperModal.css`（标题区 / 内容区 / 按钮区 `box-sizing: border-box` + 内容区 `position: relative`，外壳不加 border-box——外壳边线在三个区块之外）；健康、专注、统计、纸面浮层四个样式文件不再承载弹窗高度补丁（已清除，紧凑设计规则保留）；回归脚本 `scripts/visual-qa/paper-modal-height-regression.mjs`（用法见 `docs/ai/TESTING.md` 3.4.3）
- 典型测试：
  - `src/App.scenicPageLayout.test.tsx`
  - `src/pages/TaskManager.ColorAndRecycle.test.tsx`
  - `src/pages/TaskManager.GanttGridRegression.test.tsx`
  - `src/pages/TaskManager.progressDisplay.test.tsx`
  - `src/pages/TaskManager.lazyModals.test.tsx`
  - `src/pages/TaskManager.aiReminder.test.tsx`
  - `src/pages/task-manager/__tests__/TaskManagerScene.test.tsx`
  - `src/pages/task-manager/__tests__/TaskManagerCalendarPopup.test.tsx`
  - `src/pages/task-manager/__tests__/TaskManagerScrollContracts.test.tsx`
  - `src/pages/task-manager/__tests__/TaskManagerGanttVisualContract.test.tsx`
  - `src/components/paper/Paper.test.tsx` 覆盖全局弹窗 / 小浮层换肤静态合同（原 `GreenhouseModal.test.tsx` 已拆除）
  - `src/components/TaskEditModal.projectMode.test.tsx`
  - `src/components/TaskDatePicker.progressInput.test.tsx`
  - `src/components/TaskDatePicker.lazyModal.test.tsx`
  - `src/components/TaskInfoModal.test.tsx`
  - `src/components/ProgressTaskInfoModal.test.tsx`
  - `src/components/RecycleBinModal.commands.test.tsx`
- 视觉 QA：
  - `scripts/visual-qa/task-manager-paper-parity.mjs --base-url <renderer-only 服务地址>`
  - `scripts/visual-qa/task-manager-paper-electron-check.mjs`（Electron 检查，需 `LM_USER_DATA_DIR` / `LM_JOURNAL_ROOT` 隔离目录）
  - 截图输出：`artifacts/visual-qa/task-manager-paper/`（截图与 metadata，覆盖 `1180x860`、`1920x1080`、`2048x1216`）
  - metadata 记录纸面背景、主工作区边界、滚动白名单、列表表头对齐、甘特布局、无温室装饰与温室素材请求
  - 任务大弹窗覆盖新建、编辑含确认、日期配置、日期面板、详情、进度详情含状态菜单、进度卡片补录小面板、进度详情补录上层弹窗、回收站、回收站空态和上层只读详情（旧温室弹窗截图目录 `artifacts/visual-qa/greenhouse-modal/` 已随脚本废弃）
- 适合搜索的关键词：
  - `task-manager-figma-scene`
  - `TaskManagerScene`
  - `TaskManagerDateTaskPopup`
  - `TASK_MANAGER_SCROLL_TEST_IDS`
  - `lmVisualPage=task-manager`
  - `task-manager-table-scroll`
  - `task-manager-date-task-popup-scroll`
  - `task-manager-gantt-scroll-container`
  - `task-gantt-label-resize-handle`
  - `DEFAULT_GANTT_LABEL_COLUMN_WIDTH`
  - `filterTaskManagerTasks`
  - `PaperModal`
  - `paper-floating-panel`
  - `paperModalCompatClassNames`
  - `recycle-bin-paper`

### 项目陪跑纸面入口（2026-11-27 温室拆除后）

- 页面入口：
  - `src/pages/ProjectCompanion/index.tsx`
  - `src/pages/ProjectCompanion/components/ProjectCompanionSections.ts`
  - `src/pages/ProjectCompanion/components/ProjectCompanionSceneHeader.tsx`（顶栏三段页签 + 右侧动态新建主按钮）
  - `src/pages/ProjectCompanion/components/ProjectCompanionLeftRail.tsx`（左栏筛选与速览）
  - `src/pages/ProjectCompanion/components/ProjectCompanionProgressPanel.tsx`
  - `src/pages/ProjectCompanion/components/ProjectCompanionProgressView.tsx`
  - `src/pages/ProjectCompanion/components/ProjectQuickEditModal.tsx`（项目快编弹窗）、`src/pages/ProjectCompanion/pcToastContext.ts`（页内 toast）
  - 原型样式：`src/pages/ProjectCompanion/pc-prototype.css`（2026-12-06 Batch C 按原型 `#page-project` 1:1 抽取，习惯 / 重要日子子页样式同源；`ProjectCompanionSectionSwitch.tsx` 已删除）
- 正式场景：
  - 习惯：`src/pages/HabitTracker/HabitTrackerScene.tsx`（样式并入 `pc-prototype.css`，原 `HabitTrackerScene.css` 已删除）
  - 重要日子：`src/pages/CountdownTimer/CountdownTimerScene.tsx`（样式并入 `pc-prototype.css`，原 `CountdownTimerScene.css` 已删除）
  - 运行时贴图：已拆除（`src/assets/figma-greenhouse/project-companion/*` 随温室素材整体删除）
- 场景合同：
  - App 页面键 `12` 属于 `FULL_BLEED_PAGE_KEYS`（历史常量 `SCENIC_PAGE_KEYS` / `SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS` 已拆除）
  - 整页为暖白纸面满铺，不再使用 `daily-summary-garden/garden-ground.png`（已删除）
  - 顶栏三段页签为 `进度项目 / 习惯打卡 / 重要日子`（2026-12-07 严格 1:1 起照原型叫法，决策 P-10 的「沿用进度任务 / 新建倒计时」已被取代），正常入口默认进度项目
  - 项目陪跑、习惯页和倒计时页的互斥切换由顶栏 `ProjectCompanionSceneHeader` 的原型同款 tm-tablist 承担（滑块随选中移动）；旧的分段过渡封装已退役，统一改用 `DSSegmented`
  - 三个子页之间切换采用局部横向滑入过渡，支持 `prefers-reduced-motion`
  - 进入项目陪跑后进度、习惯、倒计时三个子页同时挂载并保活；倒计时隐藏态通过 `active={false}` 暂停秒级 tick
  - 习惯页日期选择使用 Ant Design `DatePicker` + `paperFloatingPanelClassNames.datePicker`，不得恢复原生 `input[type=date]`
  - 习惯卡近 7 天记录必须来自真实 `HabitRecord`，无记录显示 `—`，不得写固定占位值
  - 项目陪跑空态使用首页同款纸面空态 3D 图标；历史 `GeneratedEmptyState` / `generatedUiAssetManifest` 生成贴图方案已拆除
  - 进度任务使用项目陪跑专属摘要、项目轨道和记录流，不复用 TaskManager 通用进度外壳
  - 进度任务外层大卡、二级列表/记录流和三级项目卡需要保持可见层级差异，按钮风格向 DailySummary 纸面收敛
  - 开发截图入口为 `lmVisualPage=project-companion-progress`、`lmVisualPage=project-companion-habits` 与 `lmVisualPage=project-companion-countdowns`
- 数据边界：
  - 项目进度继续使用 `tasks` / `progressRecords`
  - 习惯继续使用 `habits` / `habitRecords`
  - 重要日子继续使用 `countdowns`
- 入口归并：
  - 项目陪跑是进度任务、习惯打卡、重要日子的唯一显式主导航入口
  - 侧边栏旧 `习惯打卡` / `未来倒计时` 入口已移除，历史 `sidebarOrder` 中的旧 key 不再恢复
  - 任务管理顶部旧 `进度` 视图入口已移除；历史 `progress` activeView 会回退到列表视图
- 典型测试：
  - `src/pages/ProjectCompanion/ProjectCompanion.test.tsx`
  - `src/pages/ProjectCompanion/ProjectCompanion.figmaScene.test.tsx`
  - `src/pages/ProjectCompanion/components/ProjectCompanionLeftRail.test.tsx`
  - `src/pages/ProjectCompanion/components/ProjectQuickEditModal.test.tsx`
  - `src/pages/ProjectCompanion/components/ProjectCompanionProgressView.test.tsx`
  - `src/pages/HabitTracker/HabitTracker.figmaScene.test.tsx`
  - `src/pages/CountdownTimer/CountdownTimer.figmaScene.test.tsx`
  - `src/pages/ProjectCompanion/ProjectCompanion.paperContract.test.tsx`（断言无 `GeneratedEmptyState` 等已拆除生成贴图引用）
  - `src/App.scenicPageLayout.test.tsx`
  - `src/App.projectCompanionNavigation.test.tsx`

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
  - `src/pages/focus-timer/useSegmentedThumb.ts`（分段选中滑块尺寸计算，顶部模式切换条与左栏页签共用，2026-12-07 从 `FocusCanvas.tsx` 抽出）
- Scene / UI components：
  - `src/focus-floating/FocusFloatingWindowApp.tsx`
  - `src/pages/focus-timer/FocusTimerPaperScene.tsx`（场景壳：`focus-shell > focus-left-rail + focus-canvas`）
  - `src/pages/focus-timer/FocusCanvas.tsx`（中央舞台与顶部模式切换条，2026-12-06 去卡片化重建；原 `FocusMainCard` / `FocusGoalCard` / `FocusModePill` 已删除）
  - `src/pages/focus-timer/FocusLeftRail.tsx`（左栏「今日任务 / 习惯打卡」页签）
  - `src/pages/focus-timer/FocusDock.tsx`（底部控制坞）
  - `src/pages/focus-timer/focus-prototype.css`（原型 `#page-focus` 1:1 样式，替代已删除的 `FocusTimerPaperScene.css`）
  - `src/pages/focus-timer/prototypeIcons.tsx`（原型内联 SVG 图标，含进入全屏 / 退出全屏 / 沉浸页退出三态）
  - `src/pages/focus-timer/FocusFullscreenScene.tsx`
  - `src/pages/focus-timer/FocusBackgroundBackdrop.tsx`、`src/pages/focus-timer/preloadFocusBackground.ts`（`BUG-02`：背景图切换预解码去重与双层交叉淡入淡出防闪烁，兼容外层 `style={{ backgroundImage }}`、`::before` 暗衬底与 `prefers-reduced-motion`）
  - `src/pages/focus-timer/focusClockSub.ts`（动态环心副文案）
  - `src/pages/focus-timer/FocusGrowthPanel.tsx`
  - `src/pages/focus-timer/FocusContentPicker.tsx`
  - `src/pages/focus-timer/FocusRecentRecords.tsx`
  - `src/pages/focus-timer/FocusTargetRow.tsx`
  - `src/pages/focus-timer/useFocusLockBridge.ts`、`FocusLockModeToggle.tsx`、`FocusLockUnlockModal.tsx`（壳层挂载于 `src/App.tsx`）
  - `src/focus-lock-overlay/FocusLockOverlayApp.tsx`（副屏计时提示遮罩与桌面软件分心劝退页）
  - `src/components/settings/FocusLockSettingsGroup.tsx`（用户选项 → 专注与提醒 → 专注锁定：规则、自定义时长、最近 50 条提前解锁记录复盘与伴侣插件配对区）
- 相关服务与工具：
  - `src/shared/focusSessionTypes.ts`
  - `src/shared/focusLockTypes.ts`、`src/shared/focusLockUrlMatch.ts`
  - `extensions/focus-guard-chromium/*`、`scripts/build-focus-extension.mjs`
  - `src/pages/focus-timer/focusDisplaySettings.ts`
  - `src/focus-floating/focusFloatingDisplaySettings.ts`
  - `src/commands/focus.ts`
  - `src/utils/focusTimer.ts`
  - `src/hooks/useTransientScrollbar.ts`
  - `scripts/visual-qa/focus-timer-paper-parity.mjs` / `focus-paper-background-panel-qa.mjs` / `focus-timer-paper-electron-check.mjs`
- 主进程：
  - `electron/focusSessionRuntime.ts`
  - `electron/focusSessionCommandAdapter.ts`
  - `electron/focusFloatingWindow.ts`
  - `electron/focusLockdown/coordinator.ts`、`overlayWindowManager.ts`、`activeAppMonitor.ts`、`winActiveAppMonitor.ts`、`macActiveAppMonitor.ts`、`focusLockIpc.ts`、`extensionBundleService.ts`
  - `electron/main.ts`
  - `electron/preload.ts`
- 近期收口点：
  - 2026-05-27 普通页按 scenic/full-bleed 重做为执行台（历史称温室执行台；2026-11-27 温室拆除后为纸面执行台）：右侧复合计时主卡，左侧今日目标，成长预览与真实 `focusLogs` 派生成就
  - 全屏态为独立沉浸窗，用户自选背景只作用于右侧计时氛围窗和全屏态，不替换整页背景
  - Focus 视觉 QA 已纳入 `focus-timer-paper-parity.mjs` 与 `focus-paper-background-panel-qa.mjs`（2026-11-27 温室拆除；唯一内置背景预设为「纸面光影」，指向 `focus-paper-background.png`，旧「沙漏背景 / 植物温室」已拆除）
  - 背景/音频/显示设置面板保持懒加载
  - 2026-06-05 新增 Electron 专注悬浮窗：主卡可手动打开，独立 renderer surface 通过 `focusFloating=1` 分流，置顶、关闭只隐藏，并与主页面订阅同一个主进程 session snapshot
  - 2026-06-06 修复专注显示设置消费链路：`settings.focus.display` 统一影响普通主卡、全屏沉浸窗和悬浮窗；支持计时 / 真实时钟 / 双显、12/24 小时制、真实时钟秒数、字体和主时间字号
  - 悬浮窗本地显示偏好保存在 `focusFloatingWindow.display`，支持 `compact 220x96`、`standard 260x128`、`bar 320x72` 三档预设、任务名显隐和 `220..420` / `72..220` 自定义宽高，不进入同步合同
  - 悬浮窗 renderer 通过实际宽高推导 `bar / stack / standard` 响应式布局，并在入口层填满视口；窗口本体使用非透明原生可缩放 `BrowserWindow`，避免透明窗口导致 Windows 边缘 resize 失效
  - 专注会话保存从 renderer 页面移到主进程 runtime + command adapter，必须继续复用 `src/commands/focus.ts` 的跨午夜、dailyStats、任务耗时、习惯记录和 progress 派生链路
  - 2026-12-06/07 去卡片化 1:1 收尾：普通页为左栏 + 中央画布 + 底部控制坞骨架；计时参数浮层在深色 / 照片画布下按 `is-dark-surface` 反转为深底可读文字；补录与专注记录详情弹窗收紧为 `focus-log-paper-modal`（时长与快捷时长一行、「关联任务 | 关联习惯」两列）；全屏按钮与沉浸退出改用 `prototypeIcons.tsx` 原型内联 SVG
  - 2026-12-27 新增免管理员「专注锁定」体系：支持离屏锁屏（全屏 + 多屏副屏计时提示遮罩 + 应用内/菜单/托盘/快捷键/悬浮窗/AI/CLI/更新/恢复防绕过 + 渲染进程崩溃 fail-open 防死锁）与工作防分心（`koffi` Win32 用户态前台识别、UWP 解包与 `ShowWindowAsync` 异步最小化 + macOS `osascript` 适配 + 全屏劝退遮罩 + Chromium MV3 伴侣小插件按黑白名单与学习例外拦截网站、已开标签页与 SPA 路由并在拦截页展示实时倒计时）；支持番茄钟休息自动暂解、首分钟单调时钟无责反悔期、可自定义时长的双档单调时钟挑战式紧急解锁（严格冷静 + 原因 / 轻门槛长按）、最近 50 条提前解锁记录复盘区、崩溃/重启草稿结算轻提示，以及插件 15 秒心跳断连自动清空规则
- 典型测试：
  - `src/shared/focusLockTypes.test.ts`、`src/shared/focusLockUrlMatch.test.ts`、`src/commands/settings.focusLock.test.ts`
  - `electron/focusLockdown/coordinator.test.ts`、`focusLockIpc.test.ts`、`overlayWindowManager.test.ts`、`activeAppMonitor.test.ts`、`extensionBridge.test.ts`
  - `src/pages/focus-timer/FocusLockUnlockModal.test.tsx`、`FocusTimer.lockdown.test.tsx`、`src/App.focusLock.test.tsx`、`src/focus-lock-overlay/FocusLockOverlayApp.test.tsx`
  - `src/components/settings/FocusLockSettingsGroup.test.tsx`
  - `extensions/focus-guard-chromium/ruleBuilder.test.mjs`、`extensions/focus-guard-chromium/background.test.mjs`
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
  - `src/pages/focus-timer/FocusTimerPaperScene.test.tsx`
  - `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - `src/pages/FocusTimer.visualContrast.test.tsx`
  - `src/pages/FocusTimer.settingsButtons.test.tsx`
  - `src/pages/FocusTimer.lazyPanels.test.tsx`
  - `src/pages/FocusTimer.pauseResume.test.tsx`
  - `src/pages/FocusTimer.notificationSync.test.tsx`
  - `src/pages/FocusTimer.crossMidnight.test.tsx`
  - `src/App.scenicPageLayout.test.tsx`
- 适合搜索的关键词：
  - `FocusSessionSnapshot`
  - `focus.display`
  - `focusFloatingWindow.display`
  - `buildFocusTimeDisplay`
  - `focus-floating-window`
  - `focusFloating`
  - `focus-session:snapshot`
  - `focus-paper-scene`
  - `focus-fullscreen-scene`
  - `focus-control-buttons`
  - `FocusControlButtons`
  - `mpnkv0zl-z71efwx.svg`
  - `成长预览`
  - `refreshFocusRecords`
  - `focus.lock`
  - `FocusLockSnapshot`
  - `FocusLockSettingsGroup`
  - `focusLockOverlay`
  - `focus-lock:snapshot`
  - `focus-lock:begin-unlock-challenge`
  - `focus-lock:consume-recovery-notice`
  - `专注锁定`
  - `紧急解锁`

### 4.1 番茄钟间隔休息与多轮循环（2026-11-04）

- 主进程 `electron/focusSessionRuntime.ts` 仍是唯一 source of truth，循环阶段状态机内建在 runtime：
  - `FocusSessionPhase = 'focus' | 'shortBreak' | 'longBreak'`
  - `FocusCycleState` 记录 `phase / roundInSet / setIndex / roundsPerSet / totalSets / completedFocusRounds / plannedFocusRounds`
  - `resolveNextCycleState(current, config)` 是纯函数；返回 `null` 表示整套循环结束
  - 只有 `focus` 段落 `focusLogs`；阶段切换只发 `phase-changed`，只有整套循环结束才发 `completed` 并触发完成通知
  - `autoStartNext = false` 时阶段切换停在暂停态等待用户继续；`sets = 0` 为持续循环，只能手动结束
- 配置真源：`DBData.settings.focus.pomodoro`（`PomodoroSettings`），整组持久化在 `settings_kv`。
  - `src/shared/pomodoroSettings.ts` 的 `normalizePomodoroSettings` 是设置合并、表单回填、runtime 入参共用的规范化入口
  - 涉及 `src/shared/settings.ts`、`src/commands/settings.ts`、`src/types/index.ts`
  - 运行中修改不打断当前循环，下一次「开始」才生效
- 番茄钟专注时长不再写死 25 分钟，改为读取 `settings.focus.defaultDuration`。
- 三处展示端沿用 `modeStatusText`，并通过 `data-focus-phase` 暴露阶段：
  - `src/pages/focus-timer/FocusCanvas.tsx`（额外渲染 `第 N/M 轮 · 第 K 组` 短标签）
  - `src/pages/focus-timer/FocusFullscreenScene.tsx`
  - `src/pages/focus-timer/FocusBackgroundBackdrop.tsx`、`src/pages/focus-timer/preloadFocusBackground.ts`（`BUG-02`：背景图切换预解码去重与双层交叉淡入淡出防闪烁，兼容外层 `style={{ backgroundImage }}`、`::before` 暗衬底与 `prefers-reduced-motion`）
  - `src/pages/focus-timer/focusClockSub.ts`（动态环心副文案）
  - `src/focus-floating/FocusFloatingWindowApp.tsx` + `FocusFloatingWindowApp.css`（休息态独立配色）
- 共享类型：`src/shared/focusSessionTypes.ts`；`cycle` 为可选字段，兼容历史 snapshot 与既有测试夹具。
- 设置 UI：`src/components/settings/UserOptionsFocusTab.tsx` 的「番茄钟循环」分组，以及 `src/components/UserOptionsModalContent.tsx` 的回填 / 保存映射。
- 新增测试入口：
  - `electron/focusSessionRuntime.pomodoro.test.ts`
  - `src/shared/pomodoroSettings.test.ts`
  - `src/pages/focus-timer/useFocusTimerController.pomodoro.test.tsx`
  - `src/pages/focus-timer/focusPomodoroSurfaces.test.tsx`
  - `src/focus-floating/FocusFloatingWindowApp.pomodoro.test.tsx`
  - `src/components/settings/UserOptionsFocusTab.test.tsx`
  - `src/components/UserOptionsModal.pomodoro.test.tsx`
- 关键词：`focus.pomodoro`、`PomodoroSettings`、`FocusCycleState`、`resolveNextCycleState`、`phase-changed`、`data-focus-phase`、`番茄钟循环`。
- 详细实施计划：`docs/plans/2026-11-04-pomodoro-interval-break-and-repeat-implementation-plan.md`。

## 5. 习惯 HabitTracker

- 页面入口：
  - `src/pages/HabitTracker.tsx`
- 正式场景：
  - `src/pages/HabitTracker/HabitTrackerScene.tsx`（2026-12-06 起样式并入 `src/pages/ProjectCompanion/pc-prototype.css`，原 `HabitTrackerScene.css` 已删除；习惯频率标签照原型为「每日」）
- 相关数据：
  - `Habit`
  - `HabitRecord`
- 典型测试：
  - `src/pages/HabitTracker.Sync.test.tsx`
  - `src/pages/HabitTracker/HabitTracker.figmaScene.test.tsx`

## 6. 倒计时 CountdownTimer

- 页面入口：
  - `src/pages/CountdownTimer.tsx`
- 正式场景：
  - `src/pages/CountdownTimer/CountdownTimerScene.tsx`（2026-12-06 起样式并入 `src/pages/ProjectCompanion/pc-prototype.css`，原 `CountdownTimerScene.css` 已删除）
- 重要日子叫法（2026-12-07 严格 1:1）：右上按钮与空态主按钮为「新建重要日子」，弹窗标题「新建 / 编辑重要日子」，空态提示「还没有重要日子」；主卡和列表行日期显示中文长日期（`formatSceneLongDate`，如「2026 年 12 月 20 日」，仅本场景使用）
- 典型测试：
  - `src/pages/CountdownTimer.test.tsx`
  - `src/pages/CountdownTimer.lazyTimeUtils.test.tsx`
  - `src/pages/CountdownTimer/CountdownTimer.figmaScene.test.tsx`
- 适合搜索的关键词：
  - `targetDate`
  - `getTimeRemaining`
  - `getProgress`
  - `formatSceneLongDate`

## 7. 周历 / 课程 Calendar

- 页面入口：
  - `src/pages/Calendar/index.tsx`
- 关键组件：
  - `src/pages/Calendar/components/WeekView/index.tsx`
  - `src/pages/Calendar/components/CalendarLeftRail.tsx`
  - `src/pages/Calendar/components/CalendarInspector.tsx`
  - `src/pages/Calendar/components/calendarLayers.ts`
  - `src/pages/Calendar/components/CourseEditModal.tsx`
  - `src/pages/Calendar/components/SemesterConfigModal.tsx`
  - `src/pages/Calendar/calendar-prototype.css`
- 近期收口点：
  - 课程新增时间段周次默认读取当前学期 `totalWeeks`（fallback `16`）
  - 2026-12-05 Batch B：按原型 `#page-calendar` 1:1 重建为 `cal-shell` / `cal-topbar` / `cal-workbench`；顶栏在 L 型外壳下左右对称（`--lm-win-controls-inset: 20px`）；左栏提供迷你月历、四图层与待排任务；周网格使用 `cal-week-head` / `cal-allday-strip` / `cal-time-body`；右栏按需显示本周概览与详情
  - WeekView 使用原生 HTML5 拖拽与 15 分钟吸附，任务可跨天拖入全天、在时间轴内移动和上下缩放；当前时间线只在真实今天显示
  - 周一起始 / 周日起始都由真实星期计算，表头、课程落格、迷你月历与统计标签保持一致
  - 课程块支持选中高亮、本周调休（`CourseException`）与备注 / 关联任务；右栏待排任务显示精确空档
  - 拖选时间段和全天“+”使用格内快速输入框；操作反馈使用原型右下角 toast
- 典型测试：
  - `src/pages/Calendar/components/WeekView/WeekView.layout.test.tsx`
  - `src/pages/Calendar/components/WeekView/WeekView.dragDrop.test.tsx`
  - `src/pages/Calendar/Calendar.leftRail.test.tsx`
  - `src/pages/Calendar/Calendar.inspector.test.tsx`
  - `src/pages/Calendar/components/CourseEditModal.commands.test.tsx`
  - `src/pages/Calendar/components/SemesterConfigModal.commands.test.tsx`
- 适合搜索的关键词：
  - `cal-grid-inner`
  - `cal-time-body`
  - `cal-event-block`
  - `cal-allday-strip`
  - `calendar-prototype.css`
  - `calendarLayers`
  - `onTaskResize`
  - `CourseException`

## 8. 数据统计 Statistics

- 页面入口：
  - `src/pages/Statistics/index.tsx`
- 纸面场景与派生（2026-12-06 Batch C 按原型 `#page-statistics` 1:1 重建）：
  - `src/pages/Statistics/StatisticsScene.tsx`（`stat-shell > wb-topbar + wb-workbench + stat-tooltip` 骨架）
  - `src/pages/Statistics/stat-prototype.css`（原型 PAGE 7 / 第二轮 / 时段堆叠 / 无右栏 / 第十四轮段 1:1 抽取）
  - `src/pages/Statistics/statisticsMetrics.ts`（区间派生、KPI 与图卡读数、热力图窗口 `buildProgressHeatmapCells`）
  - `src/pages/Statistics/statisticsPageModel.ts`（7 维目录 all/focus/tasks/progress/habits/sleep/diet）
  - `src/pages/Statistics/statisticsRange.ts`（today/week/month/year/custom 区间）
  - `src/pages/Statistics/exportLogic.ts`
  - `src/pages/Statistics/components/StatExportModal.tsx`（导出弹窗，仅 PNG 通道）
  - `src/pages/Statistics/statisticsScrollContracts.ts`（白名单只剩 `statistics-heatmap-scroll`）
  - `src/constants/sleepFactors.ts`（睡眠影响因素常量，2026-12-06 从旧组件目录迁出）
- 旧统计子模块：已删除（`components/Focus|Progress|Sleep|Diet`、`CustomPieLabel`、`progressChart`、`GitHubHeatmap` 于 2026-12-06 Batch C 随翻页舞台退役清理）
- Figma 运行时资产：已拆除（旧 `figma-greenhouse` 整体删除，统计页不再使用温室素材）
- 近期收口点：
  - 2026-12-06 Batch C：横向分页舞台与分类短文案胶囊退役（决策 S-1/S-4），改为左维度目录（7 项全名 + 实时徽标 + 速览三行）+ 同页多图；顶栏四页签 today/week/month/year + 日历图标钮开 RangePicker（自定义区间保留，决策 S-2）
  - 热力图默认近 60 天原型形态（20 列 60 格、末格今天、点选读数条），区头三档窗口切换「近 60 天 / 近半年 / 近一年」（决策 S-5），长视图为 `statistics-heatmap-scroll` 横滚长条
  - 主画布挂原型 `scroll-hint-y` 自滚；KPI 与图卡读数全部真实聚合，无写死演示数值（决策 S-9）
  - 健康记录页「前往数据统计」会带初始分类 `diet` 进入统计页，再次手动进入回落 `全部总览`
  - `lmVisualPage=statistics` 可直接进入统计视觉预览；视觉 QA 会检查纸面背景、顶部栏对称与溢出、7 维目录徽标、热力图双形态与窗口切换、读数气泡、白名单滚动容器瞬态滚动条、无温室装饰与温室素材请求
  - 周/月/本年/自定义导出继续复用既有统计数据映射（本年与自定义走 range 模板，按 `<= 14` 天切周版式、`> 14` 天切月/年度 12 月热力网格版式）；今日导出继续复用每日总结导出合同；全部 4 种导出长图（`src/components/summary-export/*` + `DailySummaryExport` / `WeeklySummaryExport` / `MonthlySummaryExport` / `RangeSummaryExport`）已于 2026-12-25 统一升级为 `1080px` 双态 6 主题 v2 长图；导出统一从 `StatExportModal` 弹窗确认触发
  - 2026-12-25 收尾对齐：读数气泡 `stat-tooltip` 改经 `createPortal(..., document.body)` 挂载避免父容器 `transform` 偏移与裁切；今日时段柱状图与全统计对齐 `dayStartHour` 排序，待办统计扣除 `skipped`，饮水/睡眠聚合统一消费 `src/services/wellnessTrends.ts`（按日去重且仅用有效净睡眠计均值）；本年/自定义导出按 `min(endDate, logicalToday)` 评估项目进度并将实际导出范围与受限提示展示在 `StatExportModal` 中
- 典型测试：
  - `src/components/summary-export/summaryExportCore.test.tsx`
  - `src/components/SummaryExports.standalone.test.tsx`
  - `src/pages/Statistics/StatisticsScene.test.tsx`
  - `src/pages/Statistics/StatisticsScene.categories.test.tsx`
  - `src/pages/Statistics/Statistics.lazySections.test.tsx`
  - `src/pages/Statistics/Statistics.defaultExportFlow.test.tsx`
  - `src/pages/Statistics/Statistics.customExport.test.tsx`
  - `src/pages/Statistics/Statistics.exportPath.test.tsx`
  - `src/pages/Statistics/statisticsMetrics.extended.test.ts`
  - `src/pages/Statistics/components/StatExportModal.test.tsx`
- 视觉 QA：
  - `scripts/visual-qa/statistics-decarding-electron-check.mjs`（隔离数据目录 Electron 实机验收，2026-12-06 Batch C 新增；31 项检查覆盖 7 维目录 / 热力图双形态与窗口切换 / 导出 PNG 真实落盘 / 窄屏抽屉 / 深浅两态；报告落 `artifacts/visual-qa/statistics-decarding-check/`）
  - `scripts/visual-qa/decarding-batch-c-electron-check.mjs`（隔离数据目录四页去卡片化批量实机验收，覆盖专注 / 健康 / 项目 / 统计）

## 9. 饮食 / 饮水 / 睡眠

- 页面入口：
  - `src/pages/HealthRecord/index.tsx`
  - `src/pages/DietRecord/index.tsx`
- 纸面工作台与拆分组件（2026-12-06 起按原型 `#page-health` 1:1 重建为 `顶栏 + 工作台` 骨架）：
  - `src/pages/HealthRecord/components/HealthRecordScene.tsx`（场景壳：顶栏「折叠钮 + 饮食与饮水 / 睡眠记录 页签 + CSV 钮 + 日期导航 + 回到今天」→ 工作台「左最近记录栏 + 主舞台」→ 页内 toast）
  - `src/pages/HealthRecord/HealthRecordScene.css` 与 `src/pages/HealthRecord/health-prototype.css`（原型样式；窄窗口分界为容器查询 `< 1100px`，左最近记录栏变页顶横向卡片）
  - `src/pages/HealthRecord/components/HealthRecentRail.tsx`、`HealthPageChrome.tsx`、`TopbarButtons.tsx`、`HealthToast.tsx`
  - `src/pages/HealthRecord/components/SleepCsvImportModal.tsx`、`SleepQuickAdjust.tsx`、`healthMetrics.ts`、`healthPrototypeIcons.tsx`
  - `src/pages/HealthRecord/components/SleepHealthSection.tsx`
  - `src/pages/HealthRecord/components/DietHealthSection.tsx`
  - `src/pages/DietRecord/components/DietQuickEntryCard.tsx`
  - `src/pages/DietRecord/components/DietFavoritesPanel.tsx`
  - `src/pages/DietRecord/components/DietTimeline.tsx`
  - `src/pages/DietRecord/components/WaterTracker.tsx`
- Figma 运行时资产：已拆除（旧 `figma-greenhouse/health` 随温室素材整体删除）
- 相关命令：
  - `src/commands/wellness.ts`（含 `setDailyWaterAmount` 原子调水与 CSV 导入锁内合并）
  - `src/commands/waterModel.ts`（统一饮水目标 `500..5000` ml 区间）
  - `src/commands/settings.ts`
  - `src/services/wellnessTrends.ts`（睡眠与饮水聚合唯一真源）
- 近期收口点：
  - 2026-07-26 后健康记录纳入沉浸式工作台（历史为温室稿；2026-11-27 起为纸面稿），页面 key `8` 是 scenic/full-bleed。
  - `lmVisualPage=health-sleep` 与 `lmVisualPage=health-diet` 可直接进入健康视觉预览（纸面视觉，无专属背景图）。
  - 页面按「饮食与饮水 / 睡眠记录」两个页签组织（默认饮食与饮水），切换页签或进入时间线编辑态时主舞台滚回顶部（`HEALTH_RECORD_SCROLL_TOP_EVENT` 页内事件）。
  - `DietRecord` 页面入口保留为兼容入口，实际承接到 `HealthRecord`。
  - 新增 `常吃列表`，支持从已记录卡片收藏，也支持直接把表单保存为常吃。
  - 新增与编辑统一走左侧录入卡，图片改为时间线卡片内展示，`icons` 继续兼容旧 `icon`
  - 业务滚动白名单包括睡眠历史、睡眠导入预览、饮食时间线、饮食录入、饮食右栏、常吃列表和餐盘图标选择；这些容器必须使用 transient scrollbar。
  - 2026-07-27 细节打磨收口：睡眠历史条目可点击切换日期，选中项带右缘箭头；睡眠与饮食左栏 `查看全部记录` 可在"最近窗口 / 全部或最近 14 天"间切换；`编辑睡眠` 按钮位于床图卡底部；趋势卡藤蔓在左、植物在右；饮水卡蓝色笔触对齐进度环盒。排查与计划见 `docs/plans/2026-07-27-health-record-greenhouse-polish-audit.md` 与 `docs/plans/2026-07-27-health-record-greenhouse-polish-fix-plan.md`。
  - 2026-12-07 去卡片化收尾：逐笔饮水记录改为一行横向小胶囊（`.water-intake-panel`）；睡眠 CSV 导入弹窗文件选择改为「选择文件｜已选文件名 / 未选择任何文件」组合控件，解析预览后主按钮显示「导入 N 条记录」；睡眠质量 / 晨间精力五档显示文字照原型为 很差 / 较差 / 一般 / 较好 / 很好 与 极差 / 疲惫 / 一般 / 恢复 / 充沛（`src/components/Sleep/constants.ts`，记录仍存 1～5）；餐后感受与睡眠影响因素标签去掉表情小图标；健康页五个弹窗（睡眠 CSV 导入 / 睡眠记录 / 饮食录入 / 饮水目标 / 餐盘图标）当时在弹窗范围内补的 `box-sizing: border-box` 与内容区 `position: relative` 临时补丁，已于 2026-12-07 被全站统一修复取代（改在 `PaperModal.css` 公共样式统一处理，`HealthRecordScene.css` 里的逐弹窗补丁已删，紧凑设计规则保留，见任务管理条目同日收口点）。
  - 2026-12-27「动静聚焦（312）」分区升级：睡眠页将当晚调节与主观感受合进全页唯一无边暖底工作台（`.sleep-core`，浅 `#F6F3ED` / 深 `#262420`），20 项影响归因默认展示 6 项常用 + 当晚已选（其余经 `sleep-factor-expand-toggle` 折叠展开），未选标签去硬边框，节律图收窄为 `16px`/`12px` 细柱；饮食页顶部移除重复大号饮水数字改「餐次 + 餐后感受」并与右饮水舱升顶平齐（`grid-template-areas: "kpi side" "flow side"`），`WaterTracker` 成为唯一饮水 UI 真源并把 `.water-intake-panel` 迁入 `.diet-side-surface` 内部（移除重复 `.diet-digest`），底部「常吃快记」改为纯白底横向圆胶囊（点主体填表、点尾部 `+` 一键记入）。
- 典型测试：
  - `src/App.scenicPageLayout.test.tsx`
  - `src/pages/HealthRecord/HealthRecordScene.test.tsx`
  - `src/pages/HealthRecord/components/SleepHealthSection.test.tsx`
  - `src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx`
  - `src/pages/HealthRecord/components/SleepCsvImportModal.test.tsx`
  - `src/pages/HealthRecord/components/SleepQuickAdjust.test.tsx`
  - `src/pages/HealthRecord/components/HealthRecentRail.test.tsx`
  - `src/pages/HealthRecord/components/HealthToast.test.tsx`
  - `src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx`
  - `src/pages/DietRecord/DietRecord.layout.test.tsx`
  - `src/pages/DietRecord/DietRecord.aiEntry.test.tsx`
  - `src/pages/DietRecord/__tests__/*`
  - `src/pages/DietRecord/components/DietQuickEntryCard.test.tsx`
  - `src/pages/DietRecord/components/DietFavoritesPanel.test.tsx`
  - `src/components/Sleep/*.test.tsx`
- 视觉 QA：
  - `scripts/visual-qa/health-paper-parity.mjs --base-url <renderer-only 服务地址>`
  - `scripts/visual-qa/decarding-batch-c-electron-check.mjs`（隔离数据目录 Electron 四页去卡片化批量实机验收，覆盖专注 / 健康 / 项目 / 统计）
- 适合搜索的关键词：
  - `health-record-figma-scene`
  - `health-sleep-layout`
  - `health-diet-layout`
  - `health-sleep-history-scroll`
  - `health-diet-timeline-scroll`
  - `health-sleep-history-item__chevron`
  - `health-sleep-main-card__edit-button`
  - `health-sleep-import-confirm`
  - `water-tracker-card__ring`
  - `health-diet-timeline-day`

## 10. 主题与用户选项

- 主题上下文与样式：
  - `src/context/ThemeProvider.tsx`
  - `src/styles/themes.css`
  - `src/index.css`
- 设置入口：
  - `src/components/UserOptionsModalContent.tsx`
  - `src/components/settings/settingsSearch.ts`、`useSettingsAutosave.ts`、`SettingsControls.tsx`
  - `src/components/settings/UserOptions*.tsx`、`FocusLockSettingsGroup.tsx`、`ExternalAgentStatusPanel.tsx`、`settings-paper.css`
- 近期收口点：
  - 2026-12-24 重构为无顶栏、无底部强制保存栏的现代桌面设置中心：左侧 `218px` 搜索与 3 组 7 项导航（`通用 / 外观 / 时间与日程 / 专注与提醒` — `AI 助手` — `数据与备份 / 关于`），右侧独立顶级标题 + 卡片外二级子分区标题；常规偏好经串行队列即时自动保存；新增 `Ctrl + ,` 全局入口、`/` 搜索聚焦、`Esc` 先清搜索再关窗
  - 外观区采用 4 张高精内联 SVG 模式预览卡、单行 6 色「一日天色滑轨」与左减右加缩放步进器；每日总结板块改为 2×4 全格开关网格；专注与提醒并入每日总结/专注久坐/每周复盘提醒
  - AI 连接测试结果采用图标 + 紧凑扁平状态行（无带色胶囊）；外部桌面 AI 协同标题与状态点移到卡片外，卡片内原生折叠预览客户端配置
  - tooltip 与 passive popover 统一纸面圆角气泡；页面级滚动容器统一 transient scrollbar（thumb-only）
  - 2026-12-25 收尾加固：新增 `UserOptionsAiTab.tsx` API Key 显式「清除密钥」确认弹窗（`PaperModal`，关闭设置窗即清空内存草稿）；`useSettingsAutosave` 在 `flushPendingSaves()` 失败时真实返回 `false` 阻断关窗丢数；全局悬浮滚动条按页面 `950` / 标题栏 `960` / 弹窗遮罩 `1000` / 弹窗滚动条 `1005` / 浮层 `1050+` 确定性分层；`paper-overlays.css` 补齐 AntD 6 `.ant-modal-container` 匹配
- 典型测试：
  - `src/components/UserOptionsModal.*.test.tsx`
  - `src/components/UserOptionsModal.redesign.test.tsx`
  - `src/components/UserOptionsModal.pomodoro.test.tsx`
  - `src/components/settings/UserOptionsFocusTab.test.tsx`
  - `src/components/settings/FocusLockSettingsGroup.test.tsx`
  - `src/commands/settings.focusLock.test.ts`
  - `src/components/settings/__tests__/UserOptionsDisplayTab.zoom.test.tsx`
  - `src/App.aiAssistantSurface.test.tsx`
- 适合搜索的关键词：
  - `normalizeUserOptionsTab`
  - `focus.pomodoro`
  - `pomodoroEnabled`
  - `normalizePomodoroSettings`
  - `focus.lock`
  - `FocusLockSettingsGroup`
  - `专注锁定`
  - `notifyFocusReminderInterval`
  - `transient-scrollbars`
  - `ant-tooltip`
  - `ant-popover:not(.ant-popconfirm)`

## 11. AI 助手、Agent 主进程运行时与周复盘（2026-12-24 Wave 3 单轨收口更新）

> Wave 3 已完成单轨收口：旧版前端编排与解析桩（`parseInput.ts`、`schemas.ts`、`taskDateResolution.ts`、`prompts.ts`、`aiChatOrchestrator.ts`、`ReflectionConsentModal.tsx`、`CandidateCards.tsx`、`ActionProposalCards.tsx`、`actionRegistry.ts`、`aiActionProposalBuilder.ts`、`aiActionRiskPolicy.ts`、`aiActionExecutor.ts`、`aiAssistantQuery.ts`、`aiPendingMemoryReminder.ts`、`workbenchSync.ts`）均已正式退场。完整现行文件索引见 `LOCATIONS.md` 第 11–13 节与 `docs/ai/MODULES/ai-assistant.md`。

- 前端页面、三套单向 Store 与核心组件：
  - `src/pages/AIAssistant/index.tsx`、`src/pages/AIAssistant/stores/useAIChatSessionStore.ts`、`useAgentTurnRunner.ts`、`useAgentApprovalAndUndo.ts`
  - `src/components/AIAssistant/ChatShell.tsx`、`ComposerBar.tsx`、`ChatMessageList.tsx`、`InspectorPanel.tsx`、`AgentPendingApprovalCard.tsx`、`MemoryCenterModal.tsx`、`ProfileAndMemoryPanel.tsx`、`StartupDotMatrixBackground.tsx`、`ModelSelect.tsx`、`ClarificationDock.tsx`
  - `src/components/AIAssistant/chatMarkdown.tsx`、`ChatCodeBlock.tsx`、`ChatMermaidBlock.tsx`、`ChatMiniChartBlock.tsx`
  - `src/App.tsx` 中的全局 AI 抽屉（与独立工作台来源分离，支持从首页/任务管理/健康/周历实时同步 `activeViewContext`，抽屉与工作台返回按钮统一支持所有页面键）
- 渲染层桥接与共享契约：
  - `src/services/aiAgentBridge.ts`、`src/services/aiClient.ts`、`src/services/aiConnectionValidation.ts`、`src/services/aiModelDiscovery.ts`、`src/services/aiSecretStore.ts`、`src/services/aiAssistantDraftStorage.ts`
  - `src/shared/ai/quickTaskModes.ts`、`src/shared/ai/reflectionContract.ts`、`src/shared/ai/entryContextSummary.ts`、`src/shared/ai/entrySourceUi.ts`、`src/types/electronApi.ts`、`src/types/aiAgent.ts`、`src/types/aiMemory.ts`
- 近期收口点（Batch 1–4 前端加固）：
  - 单条消息/迷你图/Mermaid/代码块均包裹 `ErrorBoundary`；`ChatMermaidBlock.tsx` SVG 注入前二次清洗且切换深浅外观不再关闭大图弹窗
  - `AgentPendingApprovalCard.tsx` 补齐跨字段时间顺序、正数下限、日期主键只读锁与同步点击锁；`UserOptionsAiTab.tsx` 新增 API Key 显式清除确认弹窗（`PaperModal`），且关闭设置窗即清空内存密钥草稿
  - 浮动提示与下拉统一走 `paperFloatingPanelClassNames`

### 11.1 周复盘（对话式）WeeklyReflection（2026-10-10 新增；2026-10-11 入口转型；2026-12-21/24 接入新版 Agent）

- 定位：AI 基于最近 7 天行为数据生成带证据引用的复盘信（仅本地持久化），行动确认写回任务域，下次生成自动对账上一份复盘。2026-10-11 形态转型后独立页面已移除，统一作为一次 AI 复盘对话运行；2026-12-21 起「本周复盘」直接走新版主进程 Agent 运行时（`reflection-and-insights` 权威技能），移除冗余外发确认弹窗。
- 两个入口：
  - 周历面板「本周总结」→ 周复盘中心弹层：`src/pages/Calendar/components/WeeklyReflectionLauncherModal.tsx`（发起对话 / 历史信件回看与行动操作 / 定时提醒设置 / 手写周回顾次入口）；周历按钮接线在 `src/pages/Calendar/index.tsx`（`data-testid="calendar-open-weekly-review"`）
  - AI 对话快捷模式「本周复盘」：`src/shared/ai/quickTaskModes.ts`、`src/pages/AIAssistant/index.tsx`、`src/shared/ai/entrySourceUi.ts`（`buildAIAssistantLaunchRequest`）
- 窗口语义、共享组件与行动桥接：
  - `src/services/reflectionWindow.ts`（`resolveReflectionWindow`、`resolveCalendarReflectionAnchor`、`findPreviousReflectionLetter`）
  - `src/components/reflection-letter/`（`ReflectionLetterView`、`ReflectionLetterBody`、`WeeklyReflectionScene.css`、`letterLabels.ts`、`coverageRows.ts`）
  - `src/repositories/reflectionLetterRepository.ts`、`src/commands/reflectionLetters.ts`、`src/services/reflectionActionBridge.ts`（支持 `dayStartHour` 透传与撤销前修改冲突检测）、`src/services/weeklyReflectionPack.ts`、`src/services/aiOperationDigest.ts`
- 定时提醒（可选，默认关）：`src/services/weeklyReflectionSchedule.ts`（仅周五/六/日/一可选），到点检查在 `src/App.tsx`
- 典型测试：
  - `src/commands/reflectionLetters.test.ts`、`src/services/reflectionWindow.test.ts`、`src/services/reflectionActionBridge.test.ts`、`src/services/weeklyReflectionSchedule.test.ts`
  - `src/services/weeklyReflectionPack.test.ts`、`src/services/aiOperationDigest.test.ts`、`src/shared/ai/reflectionContract.test.ts`
  - `src/pages/AIAssistant/AIAssistant.weeklyReflectionChat.test.tsx`、`src/pages/Calendar/Calendar.weeklyReflectionLauncher.test.tsx`
  - `src/pages/AIAssistant/index.test.tsx`、`src/pages/AIAssistant/stores/useAIChatSessionStore.test.ts`、`src/pages/AIAssistant/stores/stage3Stores.integration.test.tsx`、`src/pages/AIAssistant/agentHardeningFrontend.test.tsx`

### 11.4 智能体主进程运行时、工具总线与 14 项内置技能（Phase A–C1，2026-12-11 更新）

- Provider 原生工具调用与缓存冻结：
  - `electron/ai/providers/openaiCompatible.ts`（`prepareAgentStepContext` / `buildResponsesAgentBody` / `readAgentStepStreamingBody` / `readAgentStepNonStreamingBody` / `finalizeAgentStepResult` / `isNativeToolUnsupportedHttpError`）、`electron/ai/providers/azureOpenAI.ts`、`electron/ai/providers/structuredOutput.ts`、`electron/ai/providerRegistry.ts` 与 `electron/ai/agentToolTypes.ts`（对应步执行测试：`electron/ai/providers/agentStep.test.ts`）
  - `electron/ai/toolSchemaFreeze.ts`（`freezeToolDefinitions` / `canonicalizeJsonValue` / `stripForeignProviderMeta`）保证多轮前缀缓存字节级一致
  - `electron/ai/xmlReactFallback.ts`（`buildXmlReactToolInstructions` / `parseXmlToolCalls` / `createXmlToolTagStreamFilter` / `formatXmlToolResultMessage`）与 `src/shared/ai/agentModelCapabilities.ts`（`resolveAgentModelToolProfile`）承接非原生工具模型的 XML ReAct 回退
- SQLite v2 存储与中文分词 FTS5：
  - `electron/storage/schema.ts`（`SCHEMA_VERSION = 2`，27 张 v1 核心表 + 6 张画像/记忆/挂起运行实体表 + 3 张 FTS5 虚拟表 `memory_items_fts` / `fts_records` / `fts_notes`）
  - `electron/storage/zhSegmenter.ts`（`Intl.Segmenter` 分词 `tokenizeForSearch` / `segmentForFtsIndex` / `buildFtsMatchQuery`）、`electron/storage/ftsIndexRepository.ts`、`electron/storage/agentMemoryRepository.ts`、`electron/storage/agentPendingRunRepository.ts`
- Agent Loop、Tier 0 感知与工具总线：
  - `electron/ai/agent/agentLoop.ts`（`DEFAULT_AGENT_SYSTEM_PROMPT` / `runAgentLoop` / `resumeAgentLoop` / `rejectPendingAgentRun`）、`electron/ai/agent/tier0Perception.ts`（`analyzeTier0Perception` / `routeTier0` / `buildDynamicTailContext`）、`electron/ai/agent/contextHygiene.ts`（`pruneToolObservations` / `compactConversationHistory`）
  - `electron/ai/tools/toolContract.ts`、`toolRegistry.ts`、`readTools.ts`（7 个只读工具）、`writeTools.ts`（29 个 Tier A/B 写工具 + 4 个 Tier C 永久禁止占位）、`notesTools.ts`、`signatureTools.ts`（`planning.get_energy_budget` / `patterns.correlate`）、`skillTools.ts`、`memoryTools.ts`、`hitlGate.ts`（三级风险与乐观锁版本校验）
  - IPC 与共享类型：`electron/ai/agentIpc.ts`（`AI_AGENT_IPC_CHANNELS`：`ai:agent-run` / `ai:agent-resume` / `ai:agent-reject` / `ai:agent-pending-list`）、`electron/preload.ts`、`src/types/aiAgent.ts`
- 14 项内置核心 `SKILL.md` 技能与三级渐进加载：
  - `electron/ai/skills/skillLoader.ts`（`loadSkillCatalog` / `buildLevel1SkillsIndexPrompt` / `loadSkillBody` / `readSkillReference` / `createRunSkillState` / `getEffectiveAllowedTools` / `activateSkillInRun`）与 `electron/ai/skills/skillTypes.ts`
  - 内置 14 个技能目录（`electron/ai/skills/*/SKILL.md`）：`academic-coaching`、`brain-dump-triage`、`daily-checkin-and-closing`、`diary-deep-analysis`、`emotional-support`、`focus-session-coach`、`health-and-rhythm-detective`、`memory-and-profile-steward`、`notes-knowledge-curator`、`output-formatting-aesthetics`、`periodic-reflection`、`project-and-milestone-coaching`、`quick-capture-organizer`、`task-and-energy-planning`

### 11.5 双层画像与记忆中心、无痕模式、富文本工作台与分层评测（Phase C2–E，2026-12-11 更新）

- 双层画像与双时态记忆守护：
  - `electron/ai/memory/memoryGuards.ts`（防巴纳姆与行为锚点校验 `hasConcreteBehavioralAnchor` / `isBarnumOrVagueStatement` / `buildMemoryTailContext`）、`inlineMemoryExtractor.ts`（`extractAndPersistInlineMemories`）、`sleepTimeConsolidator.ts`（`consolidateOfflineMemories`）、`softCommitments.ts`（`listSoftCommitmentSummaries` / `formatSoftCommitmentsForContext`）
  - `electron/ai/memoryIpc.ts`（`AI_MEMORY_IPC_CHANNELS`：`ai:memory-snapshot` / `ai:profile-upsert` / `ai:profile-set-lock` / `ai:profile-resolve-proposal` / `ai:memory-update` / `ai:memory-forget` / `ai:memory-consolidate`）、`src/types/aiMemory.ts`
- 无痕模式、前端桥接与工作台 UI：
  - 无痕隔离贯穿 `agentIpc.ts` / `agentLoop.ts` / `readTools.ts` / `memoryTools.ts` / `inlineMemoryExtractor.ts`，前端入口为 `ComposerBar.tsx` 可选开关（`ai-composer-incognito-toggle`）与 `ProfileAndMemoryPanel.tsx` 无痕徽标/横幅（`ai-memory-incognito-badge` / `ai-memory-incognito-banner`）
  - 桥接与 Hook：`src/services/aiAgentBridge.ts`（`runAgentTurnThroughBridge` / `mapAgentRunResultToChatTurn` / `resumeAgentRun` / `rejectAgentRun` / `getMemoryCenterSnapshot` 等）与 `src/pages/AIAssistant/hooks/useAIMemoryCenter.ts`（`useAIMemoryCenter`）
  - 富文本与审批/工作台组件：`chatMarkdown.tsx`（表格 / `<details>` / KaTeX / 围栏分派）、`ChatCodeBlock.tsx`、`ChatMermaidBlock.tsx`、`ChatMiniChartBlock.tsx`、`AgentPendingApprovalCard.tsx`、`ProfileAndMemoryPanel.tsx`、`InspectorPanel.tsx`、`ChatMessageList.tsx`（含 `ai-msg-save-to-note` 一键存入笔记按钮）
- 分层评测基建：
  - `electron/ai/eval/agentEvalTypes.ts`、`electron/ai/eval/agentEvalSuite.ts`（`AGENT_EVAL_SUITE`）、`electron/ai/eval/agentEvalRunner.ts`（`computePassAtK` / `computePassPowK` / `runAgentEvalSuite` / `formatEvalScorecardMarkdown`，支持 `regression_redline` 的 `pass^k` 与 `capability` 的 `pass@k`）、`scripts/eval/run-agent-eval.mjs`
- 典型测试补充：
  - `electron/ai/providers/agentStep.test.ts`、`electron/ai/toolSchemaFreeze.test.ts`、`electron/ai/xmlReactFallback.test.ts`、`electron/storage/zhSegmenter.test.ts`、`electron/storage/ftsIndexRepository.test.ts`、`electron/storage/agentMemoryRepository.test.ts`、`electron/storage/agentPendingRunRepository.test.ts`、`electron/ai/agent/agentLoop.test.ts`、`electron/ai/agentIpc.test.ts`、`electron/ai/tools/*.test.ts`、`electron/ai/skills/*.test.ts`、`electron/ai/memory/*.test.ts`、`electron/ai/memoryIpc.test.ts`、`electron/ai/eval/agentEvalRunner.test.ts`
  - `src/components/AIAssistant/ProfileAndMemoryPanel.test.tsx`、`AgentPendingApprovalCard.test.tsx`、`ChatMiniChartBlock.test.tsx`、`ChatMermaidBlock.test.tsx`、`ChatCodeBlock.test.tsx`、`ComposerBar.test.tsx`、`ChatMessageList.test.tsx`、`InspectorPanel.test.tsx`、`src/services/aiAgentBridge.test.ts`、`src/pages/AIAssistant/hooks/useAIMemoryCenter.test.ts`

## 12. DB 与跨页面公共入口

- DB 入口：
  - `src/services/db.ts`、`src/services/dbSnapshot.ts`（写前立即失效缓存，补全 26 键与空 `settings` 默认回退）
  - `electron/db.ts`（含 `enqueueMainDBWrite` 串行写入队列、按集合代次防护与 `broadcastDBUpdated` 跨窗口实时广播）
  - `electron/storage/sqliteStore.ts`（`PRAGMA foreign_keys = ON` 与 SHA-256 脏表级事务写入）、`electron/storage/schema.ts`（SQLite Schema v2：27 张 v1 表 + 6 张 AI 画像/记忆/挂起运行表 + 3 张 FTS5 虚拟表）
  - `electron/storage/zhSegmenter.ts`、`electron/storage/ftsIndexRepository.ts`（含标题预分词 `segmented_title`）、`electron/storage/agentMemoryRepository.ts`、`electron/storage/agentPendingRunRepository.ts`
- 跨页面公共规则与队列：
  - `src/utils/logicalDate.ts`（统一全应用 `dayStartHour` 逻辑日计算、`diffCalendarDaysUtc` DST 安全整天差与严格公历校验）
  - `src/utils/commandQueue.ts`（渲染进程写命令串行队列，避免连续读写冲突）
  - `src/components/ErrorBoundary.tsx`（全站页面级与局部轻量错误边界）
- 类型定义：
  - `src/types/index.ts`
- 应用导航：
  - `src/App.tsx`（含多窗口 `dbSubscribeUpdated` 监听转发及 `lifemanager:ai-surface-sync` 同步）
- 近期收口点：
  - 侧边栏用户卡片新增用户选项入口提示图标
  - 默认头像 fallback 统一 `DEFAULT_AVATAR`（`src/constants/assets.ts` → `src/assets/default-avatar.jpg`）
  - 桌面端主窗口基准最小尺寸下调至 `960×680` 并按 `workAreaSize` 动态夹紧（`electron/main.ts`）

## 13. 本地完整备份与恢复 / 软删除过滤

- 归档底层：
  - `electron/backup/zipArchive.ts`（零依赖 PKZIP 2.0 归档读写：STORED / DEFLATE、UTF-8 文件名、Zip-Slip 路径校验、CRC32 与资源上限校验）
- 备份与恢复服务：
  - `electron/backup/backupService.ts`（SQLite v2 `db.backup()` 在线热快照、`notes` 工作区及 `.lifemanager/note-meta.json`、安全 `electron-store` 与渲染层偏好 `backup-prefs.json`、`manifest.json` SHA-256 校验、强制恢复前 `<userData>/backups/pre-restore-*.zip` 应急备份、JSON 快照导出、严格排除 `safeStorage` 加密的 AI/搜索 API Key）
  - `electron/db.ts`（`swapMainSqliteFile` 原子替换主库）
  - `electron/journalLibrary.ts`（`reconcileJournalLibraryMirror` 日记库镜像对账）
  - `electron/main.ts`（恢复后触发 FTS5 索引重建 `syncFtsAfterRestore`）
- 共享类型与 IPC 桥接：
  - `src/types/backup.ts`
  - `electron/preload.ts`、`src/global.d.ts`（`backup:export-package`、`backup:export-json`、`backup:pick-and-inspect`、`backup:restore-package`）
- 典型 UI：
  - `src/components/UserOptionsModalContent.tsx`
  - `src/components/settings/UserOptionsDataTab.tsx`
- 本地软删除过滤与规范化工具：
  - `src/utils/syncFilters.ts`、`src/shared/expandedSyncNormalization.ts`、`deletedAt` 与 `updatedAt`（云同步服务端与同步客户端已退役，仅保留本地软删除/规范化职责）
- 典型测试：
  - `electron/backup/zipArchive.test.ts`
  - `electron/backup/backupService.test.ts`
  - `electron/db.restore.test.ts`
  - `electron/journalLibrary.test.ts`
  - `src/components/UserOptionsModal.settingsPaper.test.tsx`

## 14. 构建体积优化 / 懒加载边界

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

## 15. 新版界面标准组件库与图标规范（2026-12-10 收口）

- 唯一基础控件来源：`src/components/design-system/`
  - 基础控件：`DSButton`、`DSGhostButton`、`DSSwitch`、`DSCheckbox`、`DSCheckmark`、`DSTodoCheck`、`DSInput`、`DSInputClearAll`、`DSTextarea`、`DSTextareaResizeHandle`、`DSSegmented`、`DSSegmentedItem`、`DSTag`、`DSAvatar`
  - 轻量场景零件：`DSTimeDivider`、`DSCalendarWeek`、`DSFocusIndicator`、`DSWeeklySummaryCard`
- 唯一图标入口：`FigmaIcon`（`src/components/design-system/FigmaIcon.tsx`）；名称来自 `src/assets/figma-icons/iconRegistry.ts`，SVG 资产在 `src/assets/figma-icons/svg/*`。全站禁止 `@ant-design/icons` 业务导入与 `lucide-react`。
- 桌面容器只保留：`PaperModal`、`PaperPage`、`PaperPopover`、`paperFloatingPanelClassNames`、`paperModalCompatClassNames`；`PaperButton`、`PaperTag`、`PaperTabs`、`PaperSegmentedControl` 已淘汰。
- 4 个轻量场景零件的真实落点：
  - `DSTimeDivider`：`src/pages/Calendar/components/CalendarInspector.tsx`、`src/pages/home/homeModel.ts`、`src/pages/home/HomeSleepCard.tsx`
  - `DSCalendarWeek`：`src/pages/Calendar/index.tsx`、`src/pages/home/HomeHero.tsx`
  - `DSFocusIndicator`：`src/pages/focus-timer/FocusCanvas.tsx`、`src/pages/focus-timer/FocusFullscreenScene.tsx`、`src/pages/home/HomeFocusCard.tsx`
  - `DSWeeklySummaryCard`：`src/pages/Calendar/components/CalendarInspector.tsx`、`src/pages/home/HomeHero.tsx`
- AI 助手 960px 窄窗规则：左右两栏同时展开时，主栏必须保留 `min-width: min(340px, 40vw)`（`src/pages/AIAssistant/index.css`），发送按钮不得被详情栏覆盖；回归入口 `src/pages/AIAssistant/index.test.tsx` 的「keeps the send button fully clickable with both side panes open in a 960px window」。
- 防回流门禁见 `docs/ai/GUARDRAILS.md` 2.10；交付前必须给出只读扫描原始输出（业务裸 `<Modal>` / `<Drawer>`、旧图标库、旧按钮类名、旧颜色变量、未定义 `--lm-*`、`DS*` 零引用均为 0）。

## 16. 外部桌面 AI 智能体协同（2026-12-18 Stage 1）

- 定位：让用户可在桌面端运行中或关闭态下，从 Google Antigravity、OpenAI Codex、Claude、腾讯 WorkBuddy、智谱 Z Code 经受保护回环桥接（MCP `2025-11-25` + `lm` CLI）安全读写全部生活业务域（除 R3 永久禁区），并提供 `--dry-run` 预演、只读观战模式、专注 Pending Tray 延后冲刷与操作前全量快照 + 整批一键撤销。
- 核心链路：
  - 受保护本地回环桥接：`electron/external/bridgeServer.ts`（仅绑 `127.0.0.1`、Host/Origin 防 DNS Rebinding 403、256-bit Bearer 鉴权 401、`bridge-discovery.json` 0o600 原子写入）与 `electron/external/headlessLifecycle.ts`（`--headless-bridge` 按需无头自启 + `second-instance` 无缝升 GUI + 空闲退出）。
  - R0–R3 风险引擎、全量快照与整批撤销：`electron/external/riskEngine.ts`（R3 永久硬阻断）、`snapshotService.ts`（DB + Notes + Journals + Memory 操作前热备）、`batchUndoManager.ts`（`BatchUndoRecord` 一键整批还原并同步 FTS5/日记镜像）、`focusDeferralTray.ts`（外写租约期间缓冲专注完成记录，解锁自动冲刷入库）、`leaseManager.ts`（只读不锁、Clean-Slate 预检、独占写租约、心跳 TTL 回收与强制收回还原）。
  - 协议入口与客户端适配：`electron/external/toolNaming.ts`（MCP 工具名统一 `.`→`_` 且调用双向兼容）、`cliPaths.ts`（模块相对路径与打包 `app.asar.unpacked` 解析）、`mcpServer.ts`（Streamable HTTP `2025-11-25`，按域分组 `all|core|notes|wellness|focus|memory|system`，新增 `batch_begin` / `batch_commit` / `batch_undo` 与 `_batchId` / `_dryRun`）、`mcpStdioProxy.ts`（跨目录冷启动 + 互斥锁 + 冷却防僵尸进程）、`dryRunPlanner.ts`（`【预演·未落盘】` 文案）、`clientConfigs.ts`（5 客户端真实路径与 Z Code `mcp.servers` 结构）、`lmCli.ts`（支持 `--args-file` / `--args-base64`）+ `bin/lm.mjs` + `dist-cli/lm-cli.mjs`。
  - 只读观战 UI 与协同中心：`src/services/externalAgentLeaseState.ts` + 双层编辑守卫（`src/services/{db,notes,journalLibrary}.ts` + 主进程 `assertNoExternalWriteLease`）、`src/components/SpectatorModeBanner.tsx`（非阻塞横幅 + 一键强制收回并还原）、`src/components/settings/ExternalAgentStatusPanel.tsx`（AI 设置页内嵌配置面板）、`src/components/settings/ExternalAgentHubModal.tsx`（`PaperModal` 协同中心：作用域策略、观战态与批次撤销）。
- 全仓数据不变量加固：`dayStartHour` 统一收口 `0..12`（`src/utils/logicalDate.ts` / `src/shared/settings.ts` / `electron/journalLibrary.ts` / `electron/ai/tools/writeTools.ts`）；`SqliteStore.open` 启用 `busy_timeout = 5000` 并识别 `SQLITE_BUSY`/`SQLITE_LOCKED` 防止误归档 `.corrupt-*`（`electron/storage/sqliteErrors.ts` / `electron/db.ts` / `electron/storage/jsonMigrator.ts`）；`electron/shared/notesFsCore.ts` 抽离纯 Node 笔记核心。
- 典型测试与实测脚本：
  - Electron：`electron/external/*.test.ts`、`electron/ai/tools/{readTools,notesTools,writeTools,memoryTools,focusControlTools,toolRegistry,agentUndo}.test.ts`、`electron/shared/notesFsCore.test.ts`、`electron/journalLibrary.dayStartHour.test.ts`、`electron/db.locking.test.ts`、`electron/singleInstance.test.ts`、`electron/main.test.ts`
  - Renderer：`src/components/SpectatorModeBanner.test.tsx`、`src/components/settings/ExternalAgentStatusPanel.test.tsx`、`src/components/settings/ExternalAgentHubModal.test.tsx`
  - 隔离 E2E / 压测脚本：`scripts/verify/external-agent-stage1-e2e.mjs`、`scripts/verify/external-agent-stage1-stress.mjs`

## 17. 全仓时间与日期计算基座收口（2026-12-19；2026-12-25 Batch 2–4 补充）

- 统一时间基座：`src/utils/logicalDate.ts` 统一承载本地日期/钟点转换、严格公历校验（`isValidCalendarDate` / `parsePureCalendarDateParts`）、纯公历整天差（`diffCalendarDaysUtc` 消除夏令时偏移）、`dateKind` 物理/逻辑时刻还原、逻辑日内分钟排序与 24 小时环形统计；`src/hooks/useLogicalToday.ts` 提供跨 `dayStartHour` 边界、窗口聚焦与电源恢复自动刷新（支持 `enabled` 控流与 `onBeforeDateChange` 预冲回调）。
- 唯一习惯与重复排期：`src/utils/habitSchedule.ts` 统一全站习惯到期判定与连续天数（月末吸附、休息日禁点、逻辑日归零）；`src/services/recurringTasks.ts` 与 `recurringTaskRangeSummary.ts` 对齐 `startOfWeek` 算隔周差、月末/闰年吸附、区间重叠与跳过复核（并采用 `diffCalendarDaysUtc`）。
- 全站展示与设置：`src/utils/dateFormatting.ts` 固定 `12h` 输出 `AM / PM` 并修复 `DD.MM.YYYY` 短日期；`src/context/ThemeProvider.tsx` 动态同步 `startOfWeek` 至 `dayjs` / AntD；`src/shared/settings.ts` 归一化提醒/作息配置并保留 `lastPromptedDate`。
- 核心运行态与域口径：专注运行态分离墙钟与单调时钟、维护活跃分段、休眠到点封顶、跨轮累计久坐提醒与暂停态落库切换；`FocusLog` 拆分/冲突/未来校验显式区分 `dateKind: 'physical' | 'logical'`；重要日子新增可选 `isAllDay` 与 `repeatYearly`；回收站启用超 7 天启动清理与精确剩余天数；统计进行中周期截断至逻辑今天，今日时段柱状图与各页面对齐 `dayStartHour`；首页睡眠卡改标「近 7 天平均」并与导出、健康记录、统计统一消费 `src/services/wellnessTrends.ts`；明日计划三处统一复用 `getTomorrowPlanTasks`；规则台账见 `docs/ai/GUARDRAILS.md`（2026-12-19 及 2026-12-25 条目）。

## 18. 2026-12-29 接口全量加固与小宽度视口改造收口（提交 `408a4af1` / `a5804e0c`）

- **70 项接口全量修复（`408a4af1`）**：覆盖大模型服务商、传输、Schema/XML、连接校验、模型发现、密钥安全、反思信、联网搜索、外部桥接/MCP/CLI、专注伴侣插件与桌面 IPC/自动更新。核心能力变化包括：写-only 密钥移除 `ai-secret:read` 与按服务商隔离密钥槽、Azure `/deployments/` 回退 `/chat/completions`、代理避让直连与 DNS 超时取消、周反思信 `strict: true` Schema 修复、打包态 `app.asar.unpacked` CLI 路径、插件导出白名单保护用户个人文件、按窗口角色裁剪 `db:read`/`db:updated`、macOS 未签名包手动下载引导与 Release CI 补全。
- **66 项小宽度视口改造（`a5804e0c`）**：主外壳 `< 920px` 临时自动收起侧栏且不覆盖大屏偏好，AI 抽屉改为 `min(560px, calc(100dvw - 32px))` 响应式宽度；共用顶栏、设置弹窗、任务编辑、模板工作室及各业务页面统一迁为 `@container` 容器查询；专注（`< 900px`）、任务（`< 980px`）、AI 工作台（`< 960px`）窄屏自动收起侧栏或强制左右两栏互斥并配遮罩关闭按钮；任务列表窄宽切换紧凑操作列（常显完成+更多+删除，零溢穿裁切）；笔记/日记库补齐可滚工具栏、星标与心情微标防碰撞、三栏宽度动态钳制及大纲栏底部 `76px` 安全留白避让 AI 悬浮球（深浅两态净距 `25px`）。
- **验证与实机复测**：`tsc -b`、`tsc -p tsconfig.test.json --noEmit`、`npm run lint`（149/149 图标防裁切）、Electron 138/138（1,594 项）、Renderer 484/484 全绿、扩展 2/2（15 项）、构建与启动产物检查全过；真实 Electron 隔离复测覆盖 5 种窄视口与有数据笔记/日记库三栏（0 控制台错误、0 页面错误、0 请求失败、0 重叠、0 弹窗越界）。报告见 `artifacts/audit-api-and-narrow-ui/`。

## 19. 2026-12-29 Agent 运行报错全面排查与修复（提交 `2b5e1b79` / `13ca5914`）

- **全量覆盖 69 项核实缺陷（`P0×1 / P1×25 / P2×31 / P3×12`；`A-SV-03` 并入 `A-LP-07`，纯误报 0 条）**：
  - **主进程修复（`2b5e1b79`，47 项）**：根除笔记强制撤销先删后校丢数据风险（`A-TL-01` P0）；保护已提交写入不丢 `undoToken` 与禁自动重试；上下文 400/413 深度压缩重试、审批恢复异常回退与二次暂停断点更新（`allowFromResumed`）、流式提前 EOF 准确归类可重试网络错误；技能损坏单条隔离与批量任务母子冲突防护；拦截空 `runId` 杜绝 `__empty_session__` 锁泄漏；运行/写/撤销 IPC 备份互斥锁与写前租约复核；FTS/记忆仓按需懒初始化隔离单表损坏；轮内记忆单事务与控制标签防护；离线整固共享锁、畸形字段防护与恢复抑制。
  - **前端与脱敏修复（`13ca5914`，22 项）**：统一 `stripIpcErrorPrefix`、`SQLITE_*`/文件系统中文映射、UNC 与常见系统/相对路径拦截以及批流共享密钥前缀清单；修复已提交写入后误留审批卡、`syncPendingRunsAfterResumeCancel` 死代码、`invalid_input`/`concurrent_resume` 误分类与 `isCancelling` 禁用态 + 180s/15s 看门狗；尾随失败原位重试去重、撤销发起作用域防切无痕丢落盘、`allExecutionsLoaded` 与水合失败重试条；收敛流式错误边界 `resetKey` 杜绝反复重崩，补齐局部错误边界、脱敏展示与防连点守卫。
- **验证门禁**：`tsc -b`、`tsc -p tsconfig.test.json --noEmit`、`npm run lint`（0 错 0 警 + 149/149 图标）、Electron 139/139（1,626 项）、Renderer 483/484（3,716/3,717；唯一 `htmlSanitize.test.ts:593` 并发计时波动单跑 16/16 通过）、离线 `eval:l1` 全过（19/19 红线 + 9/9 能力 + 13/13 空库 + 50 写工具执行/撤销压测）、`build:cli` / `build:extension` / `vite build` / `verify-startup-build.mjs --skip-unpacked` 全过。报告见 `artifacts/audit-agent-errors/`。

## 20. 2026-12-29 时间逻辑全面排查与修复（提交 `d6a811da` / `c432ac0e` / `a18786b6`）

- **全量覆盖 84 项核实时间逻辑缺陷（`P0×3 / P1×25 / P2×34 / P3×22`，用户拍板 `TM-23` 按「醒来那一天」统一归属）**：
  - **Wave 1 专注锁定与核心存储（`d6a811da`，29 项）**：修通 Windows 休眠挂起超时与单调时钟防小步改表绕过、伴侣插件正计时/暂停与 `45 秒` 心跳对齐、单段专注透传精确起止毫秒、`useLogicalToday` 同步派生防凌晨幽灵日记与异步竞态、每日总结提醒按 `dayStartHour` 持久化去重、备份保留真实修改时间与 FTS5 区间伴随表 `fts_record_ranges`；新建 `src/shared/courseScheduleProjection.ts`、`src/shared/taskDateAnchor.ts`、`resolveYearWeekNumber`。
  - **Wave 2 任务周期、周历总结、健康睡眠与导出（`c432ac0e`，40 项）**：统一 `SleepRecord.date` 为「醒来那一天」（保留 `L4-09` 兼容定位标记）；修正 `taskDateAnchor` 优先级为 `startDate ?? planDate ?? endDate`（对齐 `CAL-22`）；缩短重复 `until` 后隐藏未完成超期改期实例并保留已完成历史；统一习惯打卡分母、持续型项目状态过滤、倒计时逻辑日边界、周历跨午夜与多学期课程归属、日记库跨日模板及导出长图进行中周期/跨年标签。
  - **Wave 3 AI 助手、工具总线与记忆系统（`a18786b6`，15 项）**：统一 `dayStartHour`（`0..12`）与跨午夜任务校验；`memory.search` / 召回按显式 `includeExpired: false` 过滤过期 `valid_to`；记忆与软承诺统一 UTC ISO / 纯日期 / 逻辑日比较；补齐 `dateKeyedLock` 对 `habitRecords` / `habitRecord.soft_delete` / `habit.checkIn` 的日期锁定；动态上下文补充下周日历与清洗字段。
- **验证门禁**：`tsc -b`、`tsc -p tsconfig.test.json --noEmit`、`npm run lint`（0 错 0 警 + 149/149 图标校验）、Electron 139/139（1,637/1,637）、前端全量 485/489 后修复/重跑其余 4 个文件 42/42 全过、扩展 2/2、离线 `eval:l1` 全过（19/19 红线 + 9/9 能力 + 14/14 空库 + 16/16 模糊测试 + 27/27 撤销安全压测）、`build:cli` / `build:extension` / `vite build` / `verify-startup-build.mjs --skip-unpacked` 及设计规范扫描全过。报告见 `artifacts/audit-time-logic/`。

## 21. 2026-12-29 总结图导出全链路 39 项修复与内外部 AI 导图能力

- **全量闭环 39 项唯一确认问题（`P0×2 / P1×16 / P2×19 / P3×2`：`AI-01..09`、`XV-01..02`、`DC-01..16`、`RC-01..15`）**：
  - **Phase 0 止血与全链路缺陷清零**：修复外部 AI 写工具复用未豁免租约守卫的 `toolBus` 导致自锁（`AI-03`）；补齐严格离屏锁屏拦截 `FOCUS_LOCK_ACTIVE` 与动态 `internalOnly` 检查（`AI-09`）；补齐内部 AI 导图幻觉守卫与系统提示/技能指引（`AI-02`）；周复盘 AI 写入按 `startOfWeek` 自动对齐完整自然周（`XV-02`）；主进程 `broadcastAllDBCollections` 补发 `'all'` 且外部批次提交后统一广播，三大入口补齐监听并在导出前强刷 `getDB()` 快照保草稿（`XV-01`）；修复破图/去外链克隆高度重测消空白拖尾（`RC-01`）、确认框 `afterClose` 击穿（`RC-02`）、UNC/超长单条跳过不阻断整批预授权（`RC-03`）、引用块递归嵌套渲染（`RC-04`）、预览窗锁定与卸载销毁清理（`RC-05`）、挂死图 2 秒超时重排（`RC-06`）、结构化错误码防误弹路径重设（`RC-07`）、保留 `2026.12.25` 点号文件名（`RC-08`）、原子 `.tmp` → 硬链递增 `(2)` 防覆盖（`RC-09`）、打包态 `file://` CORS 响应头（`RC-10`）、导出目录禁磁盘根目录实时校验（`RC-11`）、宽表 `table-layout: fixed` 零溢出（`RC-13`）及 SVG 图表（`1.5h` 奇数小时刻度、`≥100h` 紧凑中心、`>6` 标签合并「其他」、`次日2:00` 刻度防裁切）。
  - **Phase 1 纯 TS 共享聚合层与 `summary.get_export_payload`**：下沉 `src/shared/summaryAggregation/*`（零 DOM/React/Electron/Node 依赖），`DailySummary`、`Statistics`、`WeeklyReviewModal` 与内外部 AI 100% 同源消费，彻底消除三端周/月/区间口径漂移（含计时项目叠加手动推进、历史重叠过滤与截至日期还原、周复盘 ≥4 天重叠门槛与非精确日期标注、`resolveTaskDateBounds` 唯一真源、睡眠别名归并与 `Map` 防原型污染、无评分「暂无评分」、三态周习惯矩阵 `done`/`missed`/`not_due`、未来周/未来区间/未来年统一拦截）。
  - **Phase 2 主进程共享安全导图引擎与内外部 AI 导图**：新建 `electron/export/summaryExportService.ts` + `exportArtifactRegistry.ts` + 独立沙箱隐藏窗 `summary-export=1`（`src/pages/SummaryExport/SummaryExportApp.tsx` 经 `React.lazy` 懒挂载），完整落地 8 大安全防坑与无头软渲染/诚实 JSON+SVG 降级（`AI-06` / `AI-07`）；注册 Core 44 工具 `summary.get_export_payload` 与 `summary.export_image`（动态 Tier A/B、严禁任意 `outputPath`、`ExportImageDeleteUndoToken` SHA-256 指纹撤销、聊天流 `ExportArtifactCard.tsx` 与 `artifactId` 白名单打开/定位 IPC + 锁屏门禁）；外部桥接新增正交 `allowExport` 权限（默认关闭，不签写租约不进观战锁、记 `bridge-audit.json`、支持 `lm summary payload` / `lm summary export` 与协同中心开关，`AI-01` / `AI-04` / `AI-08`）。
- **视觉 QA 补盲与打包冒烟（`RC-15`）**：`scripts/visual-qa/summary-export-v2-check.mjs` 扩至 28 场景覆盖 6 主题 × 双态与 5 类盲区（加横向无溢出、底部像素空白拖尾、SVG 文本 `viewBox` 边界与 `ChillJinshuSong Compact` 字体断言）；新建 `scripts/visual-qa/summary-export-electron-smoke.mjs` 在隔离目录实测 `file://` + `lifemanager-file://` CORS 与 `summary-export=1` 两次连续落盘递增 `(2)`（锚定 `2026-12-25`）。
- **审计报告与实施计划**：`artifacts/audit-summary-export/2026-12-29-summary-export-audit-report.md`、`docs/plans/2026-12-29-summary-export-full-remediation-and-ai-export-plan.md`。
