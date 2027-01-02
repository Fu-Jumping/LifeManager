# 快速定位索引

适用范围：当你已经知道想改什么，只需要最快找到入口文件

最后更新时间：2026-12-31

> **温室拆除标注（2026-11-27）**：温室系统已整体拆除，纸面是唯一视觉基线。主弹窗用 `PaperModal`（`src/components/paper/PaperModal.tsx`），互斥切换统一切到 `DSSegmented`，浮层类名用 `paperFloatingPanelClassNames` / `paperModalCompatClassNames`，全屏页集合是 `FULL_BLEED_PAGE_KEYS`。旧 `greenhouse.css`、`greenhouse-modal`、`figma-greenhouse`、`daily-summary-garden`、`generated-ui-assets` 与旧温室 QA 脚本均已删除；下文残留的「温室 / greenhouse」字样为历史收口点叙述或已删除素材的历史说明；旧 `*-greenhouse-*` 类名/测试 id 已于 2026-11-28 收口为 paper 命名，不代表温室视觉还在。

## 青竹本地产品介绍页

- 直接打开 [website/index.html](../../website/index.html)。静态站独立于桌面端，页面结构与内嵌图标见该文件，中英双语词典与切换见 `website/i18n.js`（默认简体中文，顶栏固定宽度胶囊按钮无抖动切换，支持 `?lang=en|zh` 与本地记忆并在切换时保留交互状态），样式见 `website/site.css`，首屏光带、35×35 青竹图标点云（`#hero-dots`，沿用桌面端 AI 助手新对话页点阵基因）、放大镜、导航和导览见 `website/site.js`。
- 下载入口集中在 `website/index.html` 的 `#downloads`。发布时分别填写已核对的安装包直链，`data-windows` 为 Windows x64 的 .exe，`data-mac-arm64` 与 `data-mac-x64` 为 Apple 芯片、Intel 处理器的 .dmg，`data-android` 为预留的 Android .apk。留空即不开放，正式地址使用 HTTPS，跨站资源应响应为下载附件。桌面端打包与分发见 `package.json` 和 `.github/workflows/release.yml`。启用和芯片选择见 `website/site.js` 的 `setupDownloads`。「播放导览」在实拍下方。
- 首屏下方的 AI 助手使用 `website/assistant.css` 和 `website/assistant.js`，三段模拟对话随页面滚动依次展示改计划、查专注、读日记。向上滚动可返回前一段，视口高度不足时按顺序排开。示例使用虚构记录，不发模型请求。
- 功能探索与总结长图见 `website/features.css` 与 `website/features.js`。周历只展示任务拖动改期，看板摘取普通任务的完成与恢复，番茄钟只演示一轮阅读。周历和看板中的「整理访谈笔记」共用完成状态。板块间采用首尾落回 `var(--page)` 的柔和渐变过渡。总结长图区使用模拟桌面打印机（`#summary-printer`），切换日报/周报或点击「重新打印」播放纯位移出纸动效并完整展示真实导出 PNG。核对 `src/pages/Calendar/components/WeekView/index.tsx`、`src/pages/task-manager/components/TaskManagerDraggableTaskCard.tsx`、`src/pages/focus-timer/FocusCanvas.tsx`、`FocusControlButtons.tsx` 与 `src/components/AIAssistant/StartupDotMatrixBackground.tsx`。
- `website/assets/` 中只放发布所需的本地图片。品牌与图标取自 `public/logo-128.webp` 和 `src/assets/figma-icons/iconRegistry.ts`。首屏整窗实拍为 `hero.webp`，导览使用 `daily.webp`、 `calendar.webp`、`tasks.webp` 和 `focus.webp`。导出长图用 `summary-daily.png` 和 `summary-weekly.png`。完整桌面始终使用实拍，局部操作允许抽象。
- 桌面界面变更后，先在根目录运行 `npx.cmd vite build`，再用 `node scripts/visual-qa/website-capture.mjs --hero` 独立更新首屏（1440 × 900 窗口、双倍像素、灰阶文字抗锯齿，输出 2880 × 1800），用 `node scripts/visual-qa/website-capture.mjs` 更新导览。脚本启动本地构建的 Electron 客户端，验证新建的临时用户目录后，向隔离库写入虚构样例。导览从 1600 × 1000 的应用窗口按默认缩放截取四张图，使用 ImageMagick 无损转为 WebP。每日总结用应用自带按钮展开侧栏，后三张使用紧凑侧栏。发布前使用目标版本重拍并核对。
- 使用同一构建运行 `node scripts/visual-qa/website-capture.mjs --summaries` 只更新两张真实 PNG，不覆盖四张桌面图。每日图从首页导出弹窗保存，周图从周历「本周概览 → 打开本周总结 → 打开手写周回顾 → 导出本周」保存。锚定 2026-12-30，周图使用所在自然周的最后一天 2027-01-03，使「导出本周」包含 12 月 28 日至 1 月 3 日。导出前复核临时用户和导出目录，导出后检查图头、日记、页脚与尺寸。
- 根目录运行 `node scripts/visual-qa/website-check.mjs`。使用拦截的测试附件检查未开放、单平台、Mac 芯片选择与三个文件名。真实直链在发布时另行核对。在本地文件上验证截图与比例、导览、AI 双向滚动切换和改期反馈、四个功能片段的模拟鼠标循环、手动接管、周历触控与键盘操作、看板联动、计时、每日与每周长图完整展开、中英双语切换与状态保留、英文版 1440/390/320 按钮不裁切与无溢出、窄屏、减少动态效果及中文。检查总结区没有下载和局部翻页入口。Edge 另运行 `artifacts/visual-qa/website/edge-loop-report.json` 对应的本地服务回归，观察桌面与手机上的指针落点和循环状态。报告及截图在 `artifacts/visual-qa/website/`。

## 1. 我想改导航、页面切换动效或青竹加载动画

看：

- `src/App.tsx`
- `src/utils/pageTransitionDirection.ts`（根据侧栏当前排序推导前进/后退切页方向）
- `src/styles/motion.css`（全站双轨物理弹簧切页动画与侧栏激活/深浅切换旋入 keyframes）
- `src/hooks/useSidebarActivePill.ts`、`src/styles/shell.css`（侧栏共享滑动 Q 弹高亮胶囊、按压微缩、图标轻跳反馈）
- `src/components/motion/qingzhuLogoPaths.ts`、`src/components/motion/QingzhuLogoMotion.tsx` / `.css`（青竹三柱波浪弹跳与叶片轻摇动态 Logo 单一真源，支持 `loading` / `splash` / `static` 三态并自动跟随 6 主题 × 深浅色）
- `src/components/CustomLoading.tsx`、`src/components/PageLoadingState.tsx`（通用与整页加载占位）
- `index.html`（原生预启动封面 `#lm-boot-splash` 内联青竹动态变体）、`src/components/SplashScreen.tsx` / `.css`（开屏青竹破土生长动画）
- `src/components/ErrorBoundary.tsx`（页面级与局部错误边界隔离）
- `src/constants/assets.ts`（`DEFAULT_AVATAR` 指向 `src/assets/default-avatar.jpg`）

搜索：

- `sidebarItems`
- `handleNavigate`
- `resolvePageTransitionDirection`
- `QingzhuLogoMotion`
- `lm-page-spring-forward`
- `sidebar-user-options-entry-hint`
- `DEFAULT_AVATAR`

## 2. 我想改每日总结日期切换、无闪屏或滚动条

看：

- `src/pages/DailySummary.tsx`
- `src/components/GlobalOverlayScrollbars.tsx`
- `src/utils/overlayScrollbarEngine.ts`
- `src/styles/overlay-scrollbars.css`
- `src/hooks/useScrollEdgeFade.ts`
- `src/hooks/useTransientScrollbar.ts`
- `src/utils/taskTagColors.ts`（任务场景与四象限纯文字着色）
- `src/components/AIAssistant/usePopoverPlacement.ts`（AI 输入区弹层上下避让）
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
- 任务管理不再使用温室素材（旧 `figma-greenhouse` 已整体删除），也不得从运行时代码引用 `.figma/*`。
- 业务滚动白名单以 `taskManagerScrollContracts.ts` 为准；页面根、场景壳、主舞台、主工作区外壳和工具栏不得作为业务滚动容器。

## 4.0.1 我想改任务大弹窗（PaperModal）

看：

- `src/components/paper/PaperModal.tsx` / `PaperModal.css`
- `src/components/TaskEditModal.tsx`
- `src/components/TaskInfoModal.tsx`
- `src/components/ProgressTaskInfoModal.tsx` / `ProgressTaskInfoModal.css`
- `src/components/RecycleBinModal.tsx`
- `src/components/TaskDateConfigModal.tsx`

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
- AI 抽屉与待确认审批卡：`src/App.tsx`、`src/components/AIAssistant/AgentPendingApprovalCard.tsx`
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
- 习惯数据壳：`src/pages/HabitTracker.tsx`
- 习惯场景：`src/pages/HabitTracker/HabitTrackerScene.tsx`
- 倒计时数据壳：`src/pages/CountdownTimer.tsx`
- 倒计时场景：`src/pages/CountdownTimer/CountdownTimerScene.tsx`（中文长日期 `formatSceneLongDate` 仅此场景使用）
- 正式运行时素材：已拆除（旧 `figma-greenhouse/project-companion` 随温室素材整体删除）
- 页面级生成空态：已拆除（旧 `generated-ui-assets` 已删除，空态改用首页同款纸面 3D 图标）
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
- `src/shared/summaryAggregation/*`（2026-12-29 纯 TS 共享总结聚合层真源：`types.ts`、`dailyQuote.ts`、`windowRules.ts`、`projectMetrics.ts`、`periodCore.ts`、`daily.ts`、`weekly.ts`、`monthly.ts`、`range.ts`、`index.ts`，零 DOM/React/Electron/Node 依赖，供首页/统计/周回顾与内外部 AI 导图同源消费）
- `electron/export/summaryExportService.ts`、`electron/export/exportArtifactRegistry.ts`、`src/pages/SummaryExport/SummaryExportApp.tsx`（2026-12-29 主进程共享安全导图引擎、导出成果白名单仓库与 `?summary-export=1` 独立沙箱隐藏窗）
- `electron/saveImage.ts`（`validateExportDirectory` 目录校验真源 + 原子临时文件硬链防覆盖递增落盘）
- `src/components/summary-export/*`（v2 导出共享内核：`exportThemeTokens.ts`、`exportFormatters.ts`、`exportFocusMath.ts`、`exportSvgCharts.tsx`、`ExportMarkdownContent.tsx`、`ExportPosterShell.tsx`、`SummaryExport.css`）
- `src/components/DailySummaryExport.tsx`、`src/components/WeeklySummaryExport.tsx`、`src/components/MonthlySummaryExport.tsx`、`src/components/RangeSummaryExport.tsx`（统一 1080px 双态 6 主题长图；旧 `SummaryExportPrimitives.tsx` 已删除）
- `src/utils/weeklyReflectionExport.ts`（周复盘导出摘要纯函数，含合法日期校验、≥4 天重叠门槛与 `windowStart`/`windowEnd`/`isExactMatch`）
- `src/pages/home/HomeTemplateStudioModal.tsx`、`src/pages/home/HomeTemplateApplyModal.tsx`、`src/pages/home/HomeExportPreviewModal.tsx`、`src/services/dailyJournalTemplates.ts`、`src/hooks/useDailyJournalTemplates.ts`、`src/components/templates/TemplateRichEditor.tsx`、`src/components/templates/JournalTemplateModals.css`、`src/components/settings/UserOptionsDisplayTab.tsx`、`src/utils/markdownPlainText.ts`（2027-01-02 重构：SQLite `version: 3` 默认空白策略模板真源、4 套预设直接编辑/恢复初始/隐藏与统一排序、8 项动态变量芯片与预览高亮、顶部全局自动套用条与设置中心入口、首页/日记库统一菜单与双端撤销条）
- `src/pages/Calendar/components/CalCompactStepper.tsx`（周历弹窗紧凑步进器）
- `src/components/AIAssistant/PermissionPrivacyPopover.tsx`、`src/components/AIAssistant/permissionPrivacyUtils.ts`、`src/components/AIAssistant/AtRefPopover.tsx`、`src/components/AIAssistant/aiLocalRefs.ts`、`src/components/AIAssistant/aiConversationContext.ts`、`src/components/AIAssistant/ChatMetricsStrip.tsx`、`src/components/AIAssistant/chatMetricsStripUtils.ts`、`src/components/AIAssistant/ChatToast.tsx`、`src/components/AppMemoryCenterHost.tsx`（AI 权限与隐私面板、`@引用`、已查阅汇总、指标条、撤销条与设置页按需懒挂载记忆中心宿主）
- `src/pages/focus-timer/focusClockSub.ts`（专注时钟动态环心副文案）、`src/pages/focus-timer/FocusBackgroundBackdrop.tsx` 与 `src/pages/focus-timer/preloadFocusBackground.ts`（背景图预解码去重与双层交叉淡入淡出防闪烁）
- 主进程新增 IPC：`focus-session:skip-break`（`focusSessionSkipBreak`）、`notes:undo-delete`、`notes:delete-folder-keep-notes`、`notes:duplicate`、`notes:export-markdown`、`notes:import-folder`、`ai:memory-restore`
- `src/utils/dailySummaryExport.ts`、`src/utils/exportCapture.ts`、`src/utils/exportRender.ts`（捕获宿主默认宽度已统一为 `1080`）
- `src/constants/sleepFactors.ts`（睡眠影响因素常量，导出链与派生共用）
- 视觉 QA：`scripts/visual-qa/statistics-decarding-electron-check.mjs`、`scripts/visual-qa/decarding-batch-c-electron-check.mjs`、`scripts/visual-qa/summary-export-v2-check.mjs`（4 套导出长图全量 6 主题 × 双态及 5 类补盲场景 `html2canvas` 验收，锚定 `2026-12-25`）、`scripts/visual-qa/summary-export-electron-smoke.mjs`（隔离目录 Electron 打包态 `file://` + `lifemanager-file://` CORS + `summary-export=1` 隐藏窗真实 PNG 落盘与 `(2)` 递增冒烟，锚定 `2026-12-25`）（温室素材已拆除，不再有 Figma 资产清单）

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
- 统计页不再使用温室素材（旧 `figma-greenhouse` 已整体删除），也不得从运行时代码引用 `.figma/*`。
- 页面根与工作台不得作为业务滚动容器；只允许 `statisticsScrollContracts.ts` 中的白名单容器滚动。

## 5. 我想改周历竖线对齐、全天栏和网格滚动行为

看：

- `src/pages/Calendar/components/WeekView/index.tsx`（2026-12-10 起周视图单文件承载表头、全天候选、时间网格与当前时间指示；旧 `AllDayRow.tsx`、`TimeGrid.tsx`、`TaskBlock.tsx`、`CourseBlock.tsx`、`CurrentTimeIndicator.tsx` 已删除）
- `src/styles/shell.css`（共享外壳与周视图视觉；历史 `greenhouse.css` 已随温室拆除）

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
- 悬浮窗 renderer 是 `src/focus-floating/FocusFloatingWindowApp.tsx`，由 `src/main.tsx` 的 `focusFloating=1` 分流加载；专注锁定副屏/劝退遮罩 renderer 是 `src/focus-lock-overlay/FocusLockOverlayApp.tsx`，由 `focusLockOverlay=1` 分流加载；`notes-export=1` 必须继续优先于 `focusFloating=1` 与 `focusLockOverlay=1`。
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

**专注锁定（离屏锁屏 / 工作防分心 / 浏览器伴侣插件，2026-12-27）**

看：

- `src/shared/focusLockTypes.ts`（锁定模式、黑白名单、双端系统免拦进程、单调时钟解锁挑战与恢复提示契约、规范化与类型）
- `src/shared/focusLockUrlMatch.ts`（网站与学习例外子路径/查询参数匹配）
- `src/commands/settings.ts`（`focus.lock` 增量保存与恢复默认重置）
- `electron/focusLockdown/coordinator.ts`（主进程锁定总控、番茄钟休息自动暂解、单调时钟挑战式双档紧急解锁校验、防绕过门禁、15s 扩展心跳超时广播）
- `electron/focusLockdown/overlayWindowManager.ts`（多屏副屏计时提示遮罩与防分心全屏劝退窗，含代次防并发与快捷键拦截）
- `electron/focusLockdown/activeAppMonitor.ts`、`winActiveAppMonitor.ts`（`koffi` 免管理员 Win32 FFI、`ShowWindowAsync` 异步最小化与 UWP 解包）、`macActiveAppMonitor.ts`（`osascript` `argv` 隐藏与 `-1743` 指数退避）
- `electron/focusLockdown/focusLockIpc.ts`、`extensionBundleService.ts`
- `electron/external/bridgeServer.ts`（`/v1/focus-lock/state` 与 `/v1/focus-lock/heartbeat` 独立配对码只读/心跳通道与优先端口段 `47831..47835` 回退）
- `src/pages/focus-timer/useFocusLockBridge.ts`、`FocusLockModeToggle.tsx`、`FocusLockUnlockModal.tsx`（由 `src/App.tsx` 壳层托管防崩溃死锁）
- `src/focus-lock-overlay/FocusLockOverlayApp.tsx`（由 `src/main.tsx` 的 `focusLockOverlay=1` 分流加载）
- `src/components/settings/FocusLockSettingsGroup.tsx`（用户选项 → 专注与提醒 → 专注锁定：规则编辑、自定义冷静/长按时长、最近 50 条提前解锁记录复盘区、配对码与端口展示）
- `extensions/focus-guard-chromium/`（Chromium MV3 伴侣小插件、`background.js`、`ruleBuilder.js`、`blocked.*` 实时倒计时拦截页、`popup.*` 自定义本地端口、SPA/已开标签页拦截与 15 秒心跳断连自动恢复）
- `scripts/build-focus-extension.mjs`（构建产物输出到 `dist-extension/focus-guard-chromium/`）
- 测试：`src/shared/focusLockTypes.test.ts`、`src/shared/focusLockUrlMatch.test.ts`、`src/commands/settings.focusLock.test.ts`、`electron/focusLockdown/coordinator.test.ts`、`electron/focusLockdown/focusLockIpc.test.ts`、`electron/focusLockdown/overlayWindowManager.test.ts`、`electron/focusLockdown/activeAppMonitor.test.ts`、`electron/focusLockdown/extensionBridge.test.ts`、`src/pages/focus-timer/FocusLockUnlockModal.test.tsx`、`src/pages/focus-timer/FocusTimer.lockdown.test.tsx`、`src/App.focusLock.test.tsx`、`src/focus-lock-overlay/FocusLockOverlayApp.test.tsx`、`src/components/settings/FocusLockSettingsGroup.test.tsx`、`extensions/focus-guard-chromium/ruleBuilder.test.mjs`、`extensions/focus-guard-chromium/background.test.mjs`

搜索：`focus.pomodoro`、`PomodoroSettings`、`FocusCycleState`、`resolveNextCycleState`、`phase-changed`、`data-focus-phase`、`番茄钟循环`、`focus.lock`、`FocusLockSettings`、`FocusLockSnapshot`、`FocusLockSettingsGroup`、`focusLockOverlay`、`focus-lock:snapshot`、`focus-lock:begin-unlock-challenge`、`focus-lock:consume-recovery-notice`、`专注锁定`、`紧急解锁`。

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

- `src/components/UserOptionsModalContent.tsx`（无顶栏定高 `PaperModal` 编排外壳）
- `src/components/settings/settingsSearch.ts`、`src/components/settings/useSettingsAutosave.ts`、`src/components/settings/SettingsControls.tsx`
- `src/components/settings/UserOptionsGeneralTab.tsx`、`UserOptionsDisplayTab.tsx`、`UserOptionsScheduleTab.tsx`、`UserOptionsFocusTab.tsx`、`FocusLockSettingsGroup.tsx`、`UserOptionsAiTab.tsx`、`UserOptionsDataTab.tsx`、`UserOptionsAboutTab.tsx`
- `src/components/settings/ExternalAgentStatusPanel.tsx`、`src/components/settings/settings-paper.css`
- `src/shared/pomodoroSettings.ts`、`src/shared/focusLockTypes.ts`
- 检查文件（共 6 份 AI 测试 + 设置中心与专注锁定回归）：`src/components/UserOptionsModal.aiSettings.core.test.tsx`、`.layout.test.tsx`、`.validation.test.tsx`、`.apiKey.test.tsx`、`.models.test.tsx`、`.providers.test.tsx`、`src/components/UserOptionsModal.redesign.test.tsx`、`src/components/settings/FocusLockSettingsGroup.test.tsx`、`src/commands/settings.focusLock.test.ts`
- 共享夹具：`src/test/userOptionsAiSettingsMocks.ts`、`src/test/userOptionsAiSettingsHarness.tsx`

搜索：

- `通用`
- `外观`
- `时间与日程`
- `专注与提醒`
- `番茄钟循环`
- `专注锁定`
- `FocusLockSettingsGroup`
- `focus.lock`
- `数据与备份`
- `aiValidationResult`
- `useSettingsAutosave`
- `DaylightThemeRail`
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

## 11. 我想改 AI 解析、JSON 恢复或反思信共享契约（2026-12-24 Wave 3 更新）

> 旧版独立解析入口 `parseInput.ts`、`schemas.ts`、`taskDateResolution.ts`、`prompts.ts` 与 `CandidateCards.tsx` 已于 2026-12-24 Wave 3 重构中正式退场；所有自然语言录入与分拣统一经主进程 Agent 运行时与 `electron/ai/tools/domains/*.ts` 工具入参校验完成。

看：

- `electron/ai/jsonRecovery.ts`（统一结构化 JSON 提取与容错恢复）
- `electron/ai/providers/structuredOutput.ts`
- `src/shared/ai/reflectionContract.ts`（反思信结构化契约与校验）
- `electron/ai/reflection.ts`、`electron/ai/reflectionLock.ts`
- `electron/ai/agent/tier0Perception.ts`（7 天日历映射与相对日期/星期矛盾识别）
- `electron/ai/tools/sharedToolUtils.ts`、`electron/ai/tools/domains/*.ts`
- `docs/ai/MODULES/ai-assistant.md`

搜索：

- `recoverJsonFromText`
- `parseReflectionLetterPayload`
- `analyzeTier0Perception`
- `buildDynamicTailContext`

## 12. 我想改 AI 待确认审批卡、撤销队列或风险分级策略（2026-12-24 Wave 3 更新）

> 旧版 `CandidateCards.tsx`、`ActionProposalCards.tsx`、`aiAssistantAutoActions.ts`、`aiActionRiskPolicy.ts`、`aiActionExecutor.ts` 已于 Wave 3 退场；当前唯一真源在主进程工具中间件与前端审批/撤销 Store。

看：

- 主进程风险策略与审批闸门：`electron/ai/tools/riskPolicy.ts`（唯一 Tier A/B/C 风险分级真源）、`electron/ai/tools/hitlGate.ts`、`electron/ai/tools/toolMiddleware.ts`、`electron/ai/runtime/occVersionService.ts`（统一 OCC 版本快照与防撞校验）
- 主进程撤销与快照契约：`electron/ai/tools/undoTypes.ts`、`electron/ai/tools/agentUndo.ts`、`electron/ai/tools/notesUndo.ts`、`electron/ai/tools/notes/notesSecurity.ts`（符号链接逃逸硬防线）
- 前端审批与 LIFO 撤销：`src/pages/AIAssistant/stores/useAgentApprovalAndUndo.ts`、`src/components/AIAssistant/AgentPendingApprovalCard.tsx`（Schema 驱动内联编辑/勾选卡，含日期主键锁与数值前置校验）

搜索：

- `classifyWriteRisk`
- `undoAgentWriteByToken`
- `useAgentApprovalAndUndo`
- `AgentPendingApprovalCard`

## 12.1 我想改周复盘（对话式）、周历复盘入口或反思信数据

看：

- 聊天入口与技能：快捷模式 `src/shared/ai/quickTaskModes.ts`（`本周复盘` 显式绑定 `reflection-and-insights` 权威技能，统一走新版 Agent 运行时；旧 `aiChatOrchestrator.ts` 与 `ReflectionConsentModal.tsx` 已退场）
- 周历入口：`src/pages/Calendar/components/WeeklyReflectionLauncherModal.tsx`、`src/pages/Calendar/index.tsx`（「本周总结」按钮）
- 聊天渲染：`src/pages/AIAssistant/index.tsx`、`src/components/AIAssistant/ChatMessageList.tsx`（`reflection-letter` 块渲染）
- 信件数据、窗口与共享契约：`src/shared/ai/reflectionContract.ts`、`src/commands/reflectionLetters.ts`、`src/services/reflectionWindow.ts`、`src/services/reflectionActionBridge.ts`、`src/services/weeklyReflectionPack.ts`、`src/components/reflection-letter/*`
- 定时提醒：`src/services/weeklyReflectionSchedule.ts`、`src/App.tsx`（到点轻提示条）
- 主进程反思信工具与生成：`electron/ai/reflection.ts`、`electron/ai/reflectionLock.ts`、`electron/ai/tools/signatureTools.ts`

## 13. 我想改 AI 对话助手、Agent 主进程运行时、工具总线或工作台 UI（2026-12-24 Wave 3 更新）

> Wave 3 已完成单轨收口：旧版前端编排与工具桩（`aiChatOrchestrator.ts`、`aiActionProposalBuilder.ts`、`aiActionRiskPolicy.ts`、`aiActionExecutor.ts`、`aiClarificationFlow.ts`、`coach.ts`、`freeformChat.ts`、`recallAnswer.ts`、`workbenchSync.ts`、`aiPendingMemoryReminder.ts`）均已删除。请直接查看下列现行入口：

前端工作台、三套单向 Store 与组件：

- 页面与状态 Store：`src/pages/AIAssistant/index.tsx`（839L）、`src/pages/AIAssistant/stores/useAIChatSessionStore.ts`、`src/pages/AIAssistant/stores/useAgentTurnRunner.ts`、`src/pages/AIAssistant/stores/useAgentApprovalAndUndo.ts`、`src/pages/AIAssistant/stores/aiActiveRunRegistry.ts`（会话级活跃运行保活注册表）
- Hooks 与工具：`src/pages/AIAssistant/hooks/useAIAssistantInspectorContent.tsx`、`src/pages/AIAssistant/hooks/useAIMemoryCenter.ts`、`src/pages/AIAssistant/utils/aiAssistantPageHelpers.ts`、`src/pages/AIAssistant/utils/inspectorEvidenceSearch.ts`
- 核心壳层与富文本组件：`src/components/AIAssistant/useAIChatController.ts`、`streamDeltaPump.ts`（按推理步隔离的 rAF 流式增量缓冲器）、`ChatShell.tsx`、`ChatInfoBar.tsx`、`ConversationSidebar.tsx`、`ChatMessageList.tsx`、`InspectorPanel.tsx`（257L）、`ComposerBar.tsx`、`ModelSelect.tsx`、`ClarificationDock.tsx`、`MemoryCenterModal.tsx`、`ProfileAndMemoryPanel.tsx`、`AgentPendingApprovalCard.tsx`、`CompletedActionsCard.tsx`、`ExportArtifactCard.tsx` + `ExportArtifactCard.css`（AI 导图成果预览卡与 `artifactId` 白名单打开/定位）、`cards/{cardStateTypes.ts,AICardFrame.tsx,AICardFrame.css}`（统一 10 态生命周期与暖白纸面五段式卡片骨架）、`StartupDotMatrixBackground.tsx`、`chatMarkdown.tsx`、`ChatCodeBlock.tsx`、`ChatMermaidBlock.tsx`、`ChatMiniChartBlock.tsx`、`chatCards.tsx`、`aiWorkbenchIcons.tsx`（2027-01-01 已退场 `dsPrimitives.tsx`、`ReasoningEffortSelect.tsx`、`ReplyLengthSelect.tsx` 与旧 `ExecutionCard`）
- 渲染层桥接与持久化：`src/services/aiAgentBridge.ts`、`src/services/aiClient.ts`、`src/services/aiConnectionValidation.ts`、`src/services/aiModelDiscovery.ts`、`src/services/aiSecretStore.ts`、`src/services/aiAssistantDraftStorage.ts`、`src/services/aiOperationDigest.ts`、`src/repositories/aiChatRepository.ts`、`src/commands/aiChat.ts`
- 共享类型与策略：`src/types/electronApi.ts`（Preload 唯一契约）、`src/types/aiAgent.ts`、`src/types/ai.ts`、`src/types/aiMemory.ts`、`src/types/aiWorkbench.ts`、`src/shared/ai/{agentModelCapabilities,chatCollections,chatScenarioFixtures,dateKeyedLock,endpointProfile,entryContextSummary,entrySourceUi,modelIdClassification,modelRuntimeSettings,providerPresets,providerTypes,quickTaskModes,reflectionContract,surfacePolicy,userFacingCopy}.ts`

主进程 Agent 运行时、Provider 传输、10 域工具总线、6 套权威技能、记忆中心与分层评测：

- Provider 原生工具调用与统一传输：`electron/ai/providers/httpTransport.ts`（单遍 SSE + 流前瞬时网络重试）、`electron/ai/providers/openaiCompatible.ts`、`electron/ai/providers/azureOpenAI.ts`、`electron/ai/providers/structuredOutput.ts`、`electron/ai/providerRegistry.ts`、`electron/ai/providerValidation.ts`、`electron/ai/jsonRecovery.ts`、`electron/ai/agentToolTypes.ts`、`electron/ai/toolSchemaFreeze.ts`、`electron/ai/xmlReactFallback.ts`
- 主循环（344L 薄门面 + 拆分模块）、运行时服务与 IPC：`electron/ai/agent/agentLoop.ts`、`runPreflight.ts`、`stepRunner.ts`、`toolExecutor.ts`、`checkpointLifecycle.ts`、`checkpointState.ts`、`responseGuards.ts`、`toolMessageFormatting.ts`、`tier0Perception.ts`、`contextHygiene.ts`、`replyStylePolish.ts`、`electron/ai/runtime/occVersionService.ts`、`electron/ai/agentRuntimeService.ts`、`electron/ai/agentIpc.ts`（87L）、`electron/storage/agentIdempotencyRepository.ts`
- 工具总线、10 个写业务域、总结导图工具、风险策略与撤销：`electron/ai/tools/toolContract.ts`、`toolRegistry.ts`、`toolMiddleware.ts`、`riskPolicy.ts`（含 `resolveSummaryExportRiskTier`）、`hitlGate.ts`、`sharedToolUtils.ts`、`sharedCourseSchedule.ts`（课表与调停课统一投影引擎）、`notes/notesSecurity.ts`（笔记路径符号链接防御）、`undoTypes.ts`（含 `ExportImageDeleteUndoToken`）、`agentUndo.ts`、`notesUndo.ts`、`toolCatalogTiers.ts`（45 Core + 7 扩展包，含 `summary.get_export_payload`、`summary.export_image` 与 `ui.ask_clarification`）、`toolDiscoveryTools.ts`（`tools.load_extra` 严格尾追）、`clarificationTools.ts`（`ui.ask_clarification` 内部常驻只读澄清工具）、`readTools.ts`（含只读 `general.hasExportPath`）、`summaryTools.ts`、`writeTools.ts`（34L 聚合导出）、`electron/ai/tools/domains/{tasks,taskBatch,journals,wellness,sleep,habits,focus,progress,calendar,settings}.ts`、`notesTools.ts`、`focusControlTools.ts`、`signatureTools.ts`、`skillTools.ts`、`memoryTools.ts`
- 6 套内置权威技能：`electron/ai/skills/skillLoader.ts`、`skillTypes.ts`、`skillHintRouter.ts`、`electron/ai/skills/{capture-and-triage,planning-and-study,reflection-and-insights,notes-knowledge-curator,local-recall,emotional-support}/SKILL.md`
- 双层画像与记忆中心：`electron/ai/memory/memoryGuards.ts`、`inlineMemoryExtractor.ts`、`sleepTimeConsolidator.ts`（已接入 `electron/main.ts` 每日空闲定时调度）、`softCommitments.ts`、`electron/ai/memoryIpc.ts`
- 后端严格类型检查配置：`tsconfig.electron.json`（已接入根 `tsconfig.json` `references`，随 `npx tsc -b` 全量校验 `electron/*`）
- 分层与真人化评测：`electron/ai/eval/{agentEvalTypes,agentEvalSuite,agentEvalRunner,guardAndSkillFuzz.test,hitlUndoAndSecurityStress.test}.ts`、`electron/ai/eval/realUser/{wildBlindCases,wildBlind.runner,personaSim.runner}.ts`、`scripts/eval/{run-agent-eval,run-eval-wild,run-eval-persona,run-eval-real,run-agent-live-eval}.mjs`

页面来源入口当前落在：

- `src/pages/DailySummary.tsx`
- `src/pages/TaskManager.tsx`
- `src/pages/Calendar/index.tsx`
- `src/pages/HealthRecord/index.tsx`
- `src/App.tsx`

搜索：

- `ElectronAPI`（`src/types/electronApi.ts`）
- `useAIChatSessionStore` / `useAgentTurnRunner` / `useAgentApprovalAndUndo`
- `searchInspectorEvidence`
- `runAgentLoop` / `createAgentRuntimeService` / `createAgentIdempotencyRepository`
- `createAgentToolRegistry` / `classifyWriteRisk` / `tools.load_extra`
- `freezeToolDefinitions` / `parseXmlToolCalls` / `recoverJsonFromText`
- `loadSkillCatalog` / `buildMemoryTailContext` / `consolidateOfflineMemories`
- `runAgentTurnThroughBridge` / `useAIMemoryCenter` / `AgentPendingApprovalCard`
- `ai-composer-incognito-toggle` / `ai-msg-save-to-note` / `ai-memory-center-modal`

## 14. 我想改 DB / IPC / 预加载 / 逻辑日期与串行队列

看：

- `electron/preload.ts`、`src/types/electronApi.ts`（Preload 唯一共享契约真源）、`src/global.d.ts`
- `electron/db.ts`（含 `swapMainSqliteFile` 原子替换主库、`enqueueMainDBWrite` 串行写队列与 `broadcastDBUpdated` 广播）
- `electron/backup/zipArchive.ts`
- `electron/backup/backupService.ts`
- `electron/storage/schema.ts`（`SCHEMA_VERSION = 2`：27 张 v1 核心表 + 6 张 AI 画像/记忆/挂起运行表 + 3 张 FTS5 虚拟表）
- `electron/storage/zhSegmenter.ts`（`Intl.Segmenter` 中文预分词）
- `electron/storage/ftsIndexRepository.ts`
- `electron/storage/agentMemoryRepository.ts`
- `electron/storage/agentPendingRunRepository.ts`
- `electron/storage/agentIdempotencyRepository.ts`（SQLite `agent_committed_idempotency` 幂等键持久化表，自建表）
- `electron/ai/agentIpc.ts`（87L 薄 IPC 入口）、`electron/ai/agentRuntimeService.ts`、`electron/ai/memoryIpc.ts`
- `src/services/db.ts`、`src/services/dbSnapshot.ts`
- `src/utils/logicalDate.ts`（全站 `dayStartHour` 逻辑今天、本地时间与日历校验统一工具：`resolveLogicalDate`、`formatLogicalDate`、`isLogicalToday`、`isValidCalendarDate`、`parseHourMinute`、`formatLocalDateFromIso`、`formatLocalClockTime`、`resolveLogicalDateTime`、`toLogicalDayMinutes`、`computeCircularMeanMinutes`、`computeCircularStdDevMinutes`）
- `src/utils/habitSchedule.ts`（全站唯一习惯排期与连胜工具：`isHabitDueOnDate`、`calculateHabitStreak`，支持月末吸附与逻辑日归零）
- `src/hooks/useLogicalToday.ts`（跨 `dayStartHour` 换日边界自动刷新的共享 Hook）
- `src/hooks/useResponsiveRailState.ts`（全站侧边栏宽屏偏好与窄屏临时抽屉双层状态 Hook，窄屏自动折叠且不污染持久化偏好；遮罩视觉令牌契约测试见 `src/styles/railBackdropContract.test.ts`）
- `src/utils/commandQueue.ts`（按集合 key 串行化读-改-写队列 `enqueueCollectionOp`）
- `src/types/backup.ts`

搜索：

- `contextBridge.exposeInMainWorld`
- `ElectronAPI`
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
- `SCHEMA_VERSION`
- `segmentForFtsIndex`
- `agent_committed_idempotency`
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

- `notes-export=1`、`summary-export=1`、`focusFloating=1` 与 `focusLockOverlay=1` 入口不加载 startupWarmup，也不发起启动 dbRead 预热（`public/lm-boot.js` 亦将其作为独立入口直接隐藏原生启动遮罩）；`src/main.tsx` 中 `SummaryExportApp` 使用 `React.lazy` 懒加载，零增加主入口启动闭包。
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
- R0–R3 风险引擎、操作前快照、整批撤销与租约状态机：`electron/external/atomicFile.ts`（随机后缀 + Windows 瞬时锁重试原子写盘）、`electron/external/riskEngine.ts`（未明确 `overwritesExisting` 的覆盖型工具保守按 R2 定级）、`electron/external/snapshotService.ts`（含 `.lifemanager/trash/` 备份恢复、`agent_committed_idempotency` 表同步与 Notes 恢复失败 SQLite 原子回滚）、`electron/external/batchUndoManager.ts`（单事务原子 DB 撤销、批后水位防误回滚守卫、`finally` 必跑镜像/FTS 同步）、`electron/external/focusDeferralTray.ts`、`electron/external/auditStore.ts`、`electron/external/leaseManager.ts`（含 `clientId` 批次归属与 `undoBatch` R2 范围校验）
- MCP `2025-11-25`、JSON CLI、`--dry-run` 与 5 客户端配置：`electron/external/toolNaming.ts`（下划线 MCP 命名双向兼容与显式批次工具名）、`electron/external/cliPaths.ts`（模块相对路径定位，零 `process.cwd()` 依赖）、`electron/external/dryRunPlanner.ts`（实时读取只读/风险元数据并传入 SQLite/专注快照、追踪空目录差异）、`electron/external/mcpServer.ts`（含 `batch_begin` / `batch_commit` / `batch_undo`、`_batchId` / `_dryRun`、`tools/call` 实时客户端启用态与权限交集重验、会话活跃刷新，以及 Wave 3 `excludeInternal: true` 物理隔离对外工具）、`electron/external/mcpStdioProxy.ts`（跨进程启动锁 + 冷却防重入）、`electron/external/clientConfigs.ts`（Z Code `mcp.servers` 与真实配置路径）、`electron/external/lmCli.ts`（支持 `--args-file` / `--args-base64`）、`bin/lm.mjs`、`scripts/build-cli.mjs`
- 全域读写对等与实时专注控制：`electron/ai/tools/readTools.ts`、`notesTools.ts`、`writeTools.ts`（34L 聚合入口）+ `domains/*.ts`、`memoryTools.ts`、`focusControlTools.ts`、`riskPolicy.ts`、`undoTypes.ts`、`agentUndo.ts`、`electron/ai/agentIpc.ts`、`electron/ai/agentRuntimeService.ts`、`src/shared/ai/userFacingCopy.ts`
- 主进程集成与预加载：`electron/main.ts`、`electron/preload.ts`、`electron/trayManager.ts`、`electron/focusSessionCommandAdapter.ts`、`src/global.d.ts`
- 前端观战态、双层守卫与协同中心：`src/services/externalAgentLeaseState.ts`、`src/services/db.ts`、`src/services/notes.ts`、`src/services/journalLibrary.ts`、`src/components/SpectatorModeBanner.tsx`、`src/components/settings/ExternalAgentStatusPanel.tsx`、`src/components/settings/ExternalAgentHubModal.tsx`、`src/components/settings/clipboardUtils.ts`、`src/components/settings/UserOptionsAiTab.tsx`、`src/App.tsx`
- 验证脚本：`scripts/verify/external-agent-stage1-e2e.mjs`、`scripts/verify/external-agent-stage1-stress.mjs`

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

## 21. 2026-12-29 接口全量加固与小宽度布局改造收口（提交 `408a4af1` / `a5804e0c`）

- **接口全量修复入口（`408a4af1`，70 项 `API-01..API-70`）**：
  - 大模型与传输：`src/shared/ai/reflectionContract.ts`、`src/shared/ai/{providerPresets,endpointProfile,agentModelCapabilities,modelRuntimeSettings}.ts`、`electron/ai/networkSafety.ts`、`electron/ai/providers/{httpTransport,openaiCompatible,azureOpenAI,structuredOutput}.ts`、`electron/ai/{jsonRecovery,xmlReactFallback,toolSchemaFreeze,streamBridge}.ts`（反思信 Schema 修复、代理避让直连、DNS 超时取消、Azure `/chat/completions` 回退、429/5xx 有界重试）。
  - 密钥与校验桥接：`electron/ai/secretStore.ts`、`electron/ai/{providerValidation,modelDiscovery,reflection,agentIpc,agentRuntimeService}.ts`、`src/services/{aiConnectionValidation,aiSecretStore,aiModelDiscovery,aiClient,aiAgentBridge}.ts`、`src/components/AIAssistant/{streamDeltaPump,ModelSelect,modelSelectUtils,ReplyLengthSelect}.tsx`、`src/pages/AIAssistant/stores/useAgentTurnRunner.ts`（写-only 密钥移除 `ai-secret:read`、按 `providerPreset` 隔离密钥槽、取消 450ms 自动覆写保存）。
  - 外部桥接与 IPC 安全：`electron/external/{cliPaths,clientConfigs,mcpServer,mcpStdioProxy,bridgeAuth,bridgeServer,leaseManager,lmCli}.ts`、`electron/focusLockdown/extensionBundleService.ts`、`electron/ipcSenderGuard.ts`、`electron/db.ts`、`electron/notes.ts`、`electron/journalLibrary.ts`、`electron/main.ts`、`electron/preload.ts`、`src/types/electronApi.ts`、`.github/workflows/release.yml`（`app.asar.unpacked`、插件导出白名单不删用户文件、按窗口角色裁剪 `db:read`/`db:updated`、macOS 未签名更新引导）。
- **小宽度布局改造入口（`a5804e0c`，66 项 `UI-01..UI-66`）**：
  - 外壳与共享弹窗：`src/App.tsx`（`< 920px` 主侧栏临时自动收起、响应式 AI 抽屉 `min(560px, calc(100dvw - 32px))`）、`electron/main.ts`（`viewportCompressed` 阈值升至 `780`）、`src/styles/{paper-prototype-shared,paper-overlays}.css`、`src/components/paper/PaperModal.{tsx,css}`、`src/components/settings/settings-paper.css`、`src/components/templates/JournalTemplateModals.css`、`src/components/{TaskEditModal,TaskDateConfigModal,TomorrowPlanningModal,TaskInfoModal,ProgressTaskInfoModal,FocusRecordDetailModal,UpdateNotification}.tsx`。
  - 业务页面 `@container` 与窄屏收起：`src/pages/home/{useHomeColumnCount.ts,HomeSummaryScene.tsx,HomeSummaryScene.css}`、`src/pages/task-manager/{TaskManagerScene.tsx,TaskManagerScene.css,components/TaskManagerTaskTableView.tsx,components/TaskManagerLeftRail.tsx}`（`< 980px` 左栏自动收起、紧凑操作列）、`src/pages/Calendar/{calendar-prototype.css,calendar-paper.css,index.tsx,components/WeekView/index.tsx}`、`src/pages/focus-timer/{useFocusZenAndShortcuts.ts,FocusTimerPaperScene.tsx,FocusLeftRail.tsx,focus-prototype.css,FocusFullscreenScene.css}`（`< 900px` 左栏自动收起与遮罩抽屉）、`src/focus-floating/FocusFloatingWindowApp.{tsx,css}`、`src/pages/HealthRecord/{HealthRecordScene.css,health-prototype.css}`、`src/pages/ProjectCompanion/pc-prototype.css`、`src/pages/Statistics/{StatisticsScene.tsx,stat-prototype.css}`、`src/pages/Notes/{index.tsx,notes-prototype.css,notes.css,utils/workspacePreferences.ts,components/Editor/NotesEditableMdxSurface.tsx,components/FileSidebar/PrototypeFileTree.tsx}`（右大纲栏底部 `padding-bottom: 76px` 避让悬浮球）、`src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`、`src/pages/AIAssistant/{index.css,index.tsx,stores/useAIChatSessionStore.ts}`、`src/components/AIAssistant/{ChatShell.tsx,chatRichContent.css,ChatMiniChartBlock.tsx}`。
- **双版本报告与实机复测档案**：`artifacts/audit-api-and-narrow-ui/{API与小宽度布局全面排查报告.md,index.html,report-data.json,report.js,report.css,live-ui-reprobe-after-report.json,screenshots/,screenshots-after/}`。

## 22. 2026-12-29 Agent 运行报错全面排查与修复（提交 `2b5e1b79` / `13ca5914`）

- **Wave A 主进程与记忆检索加固（`2b5e1b79`，47 项）**：
  - 主循环与检查点：`electron/ai/agent/{stepRunner,checkpointLifecycle,checkpointState,runPreflight,contextHygiene,toolExecutor,toolMessageFormatting,responseGuards,tier0Perception}.ts`、`electron/ai/runtime/{occVersionService.ts,occVersionService.test.ts}`、`electron/storage/{agentPendingRunRepository,agentIdempotencyRepository}.ts`。
  - 工具总线与技能：`electron/ai/tools/{notesUndo,notesTools,toolMiddleware,toolRegistry,riskPolicy,agentUndo,readTools,memoryTools}.ts`、`electron/ai/tools/domains/{taskBatch,tasks,journals,wellness}.ts`、`electron/ai/skills/skillLoader.ts`、`electron/external/batchUndoManager.ts`、`electron/main.ts`（`busy: true` 透传）。
  - 服务、IPC、记忆与 FTS5：`electron/ai/{agentRuntimeService,agentIpc,memoryIpc}.ts`、`electron/ai/memory/{inlineMemoryExtractor,sleepTimeConsolidator,softCommitments}.ts`、`electron/storage/{agentMemoryRepository,ftsIndexRepository}.ts`。
- **Wave B 前端状态流转与共享脱敏（`13ca5914`，22 项）**：
  - 共享脱敏规则：`src/shared/ai/userFacingCopy.ts`、`src/shared/userFacingErrors.ts`、`electron/ai/agent/replyStylePolish.ts`。
  - AI 工作台前端：`src/services/aiAgentBridge.ts`、`src/pages/AIAssistant/{index.tsx,stores/useAgentTurnRunner.ts,stores/useAgentApprovalAndUndo.ts,stores/useAIChatSessionStore.ts}`、`src/components/AIAssistant/{streamDeltaPump.ts,ChatMessageList.tsx,AgentPendingApprovalCard.tsx,chatCards.tsx,ChatMiniChartBlock.tsx,ComposerBar.tsx}`。
- **核验总账与双版本报告**：`artifacts/audit-agent-errors/{agent-errors-verified-ledger.md,remediation-plan.md,Agent运行报错全面排查与修复报告.md,index.html,report.css,report.js,report-data.json}`。

## 23. 2026-12-29 时间逻辑全面排查与修复（提交 `d6a811da` / `c432ac0e` / `a18786b6`）

- **新增共享时间真相源**：
  - `src/shared/courseScheduleProjection.ts`（+ `.test.ts`，`TM-18`）：UI 与 AI 共享课表投影唯一实现。
  - `src/shared/taskDateAnchor.ts`（+ `.test.ts`，`TM-41`）：任务日期区间锚点（`dateMode === 'single'` 优先级 `startDate ?? planDate ?? endDate`）。
  - `src/utils/logicalDate.ts`：`resolveYearWeekNumber` 纯 UTC 年周次计算（`TM-49`）与严格 `parseStrictDateInput`（`TM-34`）。
- **三批修复范围**：
  - **Wave 1（`d6a811da`，29 项）**：`electron/focusSessionRuntime.ts`、`electron/focusLockdown/*`、`extensions/focus-guard-chromium/*`、`src/hooks/useLogicalToday.ts`、`electron/notifications.ts`、`electron/backup/zipArchive.ts`、`electron/storage/ftsIndexRepository.ts`（伴随表 `fts_record_ranges`）、`electron/notes.ts`、`electron/db.ts`、`src/context/ThemeProvider.tsx`。
  - **Wave 2（`c432ac0e`，40 项，含 `TM-23` 醒来日归属）**：`src/services/{recurringTasks,recurringTaskRangeSummary,countdownMetrics,projectRules}.ts`、`src/commands/{tasks,taskProgress,habits}.ts`、`src/pages/task-manager/*`、`src/pages/{Calendar,DailySummary,JournalLibrary,HealthRecord,Statistics,HabitTracker}/*`、`src/components/{Sleep/*,RecycleBinModal,summary-export/*}`、`src/utils/sleepImport.ts`。
  - **Wave 3（`a18786b6`，15 项）**：`electron/storage/agentMemoryRepository.ts`、`electron/ai/agent/{checkpointLifecycle,checkpointState,tier0Perception}.ts`、`electron/ai/{agentRuntimeService,agentIpc}.ts`、`electron/ai/memory/*`、`electron/ai/tools/{sharedCourseSchedule,readTools,signatureTools,memoryTools}.ts`、`electron/ai/tools/domains/{taskBatch,journals,habits,sleep}.ts`、`src/shared/ai/{dateKeyedLock,quickTaskModes}.ts`、`src/pages/AIAssistant/*`、`src/components/AIAssistant/{AgentPendingApprovalCard,ProfileAndMemoryPanel,MemoryCenterModal}.tsx`、`src/components/AppMemoryCenterHost.tsx`。
- **双版本报告与实施计划**：`artifacts/audit-time-logic/{remediation-plan.md,时间逻辑全面排查报告.md,index.html,report.css,report.js,report-data.json}`。

## 24. 2026-12-29 总结图导出全链路 39 项修复与内外部 AI 导图能力

- **纯 TS 共享聚合层（唯一统计口径真源）**：`src/shared/summaryAggregation/{types,dailyQuote,windowRules,projectMetrics,periodCore,daily,weekly,monthly,range,index}.ts`（零 DOM/React/Electron/Node 依赖，`src/hooks/useAphorism.ts` 与 `src/utils/dailySummaryExport.ts` 收口为薄包装，`src/utils/taskDateVisibility.ts` 委托 `resolveTaskDateBounds`）。
- **主进程共享安全导图引擎与独立沙箱窗**：`electron/export/{summaryExportService,exportArtifactRegistry}.ts`、`src/pages/SummaryExport/SummaryExportApp.tsx`（`?summary-export=1` 经 `src/main.tsx` `lazy()` 挂载 + `public/lm-boot.js` 独立入口 + `electron/ipcSenderGuard.ts` / `electron/windowNavigationGuard.ts` / `electron/mediaAccess.ts` / `electron/preload.ts` / `electron/db.ts` 最小权限与广播隔离）。
- **内部 AI 导图工具、安全撤销与聊天成果卡**：`electron/ai/tools/{summaryTools,toolCatalogTiers,riskPolicy,undoTypes,agentUndo}.ts`（`summary.get_export_payload`、`summary.export_image` 纳入 Core 44、`ExportImageDeleteUndoToken` SHA-256 指纹撤销）、`src/components/AIAssistant/{ExportArtifactCard.tsx,ExportArtifactCard.css,ChatMessageList.tsx,AgentPendingApprovalCard.tsx}`、`src/services/aiAgentBridge.ts`、`src/types/{aiAgent,aiChat,electronApi}.ts`、`electron/main.ts`（`ai:open-export-artifact` / `ai:reveal-export-artifact` 白名单打开与离屏锁屏拦截）。
- **外部桌面 AI 独立 `export` 权限与外写自锁修复**：`src/shared/externalAgentTypes.ts`（`BridgeClientPolicy.allowExport`）、`electron/external/{riskEngine,bridgeAuth,bridgeContract,bridgeServer,leaseManager,mcpServer,lmCli,clientConfigs}.ts`（正交 `allowExport`、`X-LM-Export-Scope`、`lm summary payload` / `lm summary export`、不签写租约不进观战锁并记 `bridge-audit.json`、`AI-03` 外写租约豁免与 `AI-09` 严格离屏锁屏拦截）、`src/components/settings/{ExternalAgentHubModal,ExternalAgentStatusPanel}.tsx`。
- **渲染捕获、三端页面合流与视觉 QA 补盲**：`electron/saveImage.ts`（`validateExportDirectory`、保留日期点号文件名、原子 `.tmp` → 硬链递增 `(2)` 防覆盖）、`src/utils/{exportCapture,defaultExportPathFlow,urlUtils,markdownPlainText,weeklyReflectionExport}.ts`、`src/components/summary-export/{ExportMarkdownContent,exportSvgCharts,SummaryExport.css}`、`src/components/{Daily,Weekly,Monthly,Range}SummaryExport.tsx`、`src/pages/{DailySummary,Statistics/index,Calendar/components/WeeklyReviewModal,home/HomeExportPreviewModal,home/HomeDailySummaryPage}.tsx`、`src/test/visualFixtures.ts`、`scripts/visual-qa/{summary-export-v2-check,summary-export-electron-smoke}.mjs`。
- **核验与实施计划**：`docs/plans/2026-12-29-summary-export-full-remediation-and-ai-export-plan.md`、`artifacts/audit-summary-export/2026-12-29-summary-export-audit-report.md`。
