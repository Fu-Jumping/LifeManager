# DailySummary 模块

适用范围：修改每日总结、日记联动、明日计划、今日视图逻辑、日期切换与导出联动

最后更新时间：2026-12-29

> **温室拆除标注（2026-11-27）**：温室系统已整体拆除。`DailySummary` 的旧 garden 舞台分支（`layout='garden'`）与 `DailySummaryGardenScene`、`daily-summary-garden` 素材均已删除；App 挂载 `<DailySummary />` 不再传 layout，页面只保留纸面首页路径，首页 UI 由 `src/pages/home/`（`HomeDailySummaryPage.tsx` 等）承载。下文第 3 节「数字花园舞台结构」为已拆除的历史结构，仅作历史记录；Hero 温室窗景、天气装饰、花盆等描述不再对应任何现存代码。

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

### 2.0 纸面首页与容器基线（2026-12-25 更新）

`DailySummary` 当前采用“数据容器 + 纸面首页场景层”结构：

- 数据容器：`src/pages/DailySummary.tsx`（含 `homeModel.ts` 派生）
- 纸面场景层：`src/pages/home/HomeDailySummaryPage.tsx`、`src/pages/home/HomeSummaryScene.tsx`、`src/pages/home/HomeSummaryScene.css`
- 视觉基线：纸面（暖白底、白卡）与 4×6 外观强调色实时衔接，`HomeSummaryScene.css` 使用 `@container` 容器查询断点并在 3 列下采用 `flex: 0 0 auto` 防止卡片压缩裁切
- 2026-12-27「动静聚焦（312）」分区升级：3 列模式下纯状态列（`focus / sleep / diet`）由 `HomeSummaryScene.tsx` 显式标记 `data-column-role="status"`，在 `HomeSummaryScene.css` 中使用无边框、无模糊、零投影的极淡半透明薄雾洗底（`--lm-home-veil-wash`），既成一整块状态栏又完整透出右上棕榈叶影与主题微光（2 列 / 1 列或隐藏卡片时不误染）；`HomeCardShell.tsx` 新增可选 `titleBadge` 插槽，`HomeGoalsCard.tsx` 将 `N 项` 计数与「明日计划 / + 添加」收进标题行并移除独立 `.lm-home-goals__count-row`；全站非书写分区标题提黑加实（`15.5px / 640`），列距拉宽至 `34px`、同列纵距拉宽至 `28px`，跳转按钮默认带柔和底色 `--lm-home-chip-soft`

关键约束：

- 外部行为接口不变：日期切换、AI 实时上下文同步（`onAIContextStateChange`）、导出、日记保存、任务/习惯/专注命令边界不变
- `.figma/` 仅作设计参考，不允许运行时代码直接引用
- Electron 主窗口最小尺寸已于 `2026-12-25`（`T01-05`）下调为 `960×680` 并按主屏 `workAreaSize` 动态夹紧（正式取代历史 `minHeight: 860` 约束）

### 2.1 三态日期视图与逻辑日期（`dayStartHour` 对齐）

当前统一为三态：`today`、`yesterday`、`past`（UI 文案为 `今日 / 昨日 / 自选`）。

关键点：

- 三态胶囊滑块统一定位，不再使用 `Segmented + 额外按钮` 拼接
- `past` 选项内置日期选择能力
- 首屏后切日期不再触发整页 loading
- `DailySummary.tsx` 已接入 `useLogicalToday`（`src/hooks/useLogicalToday.ts`），在 `settings.schedule.dayStartHour` 跨换日点、窗口聚焦及电源恢复时自动切换逻辑今日，并通过 `onBeforeDateChange` 预先冲洗未保存日记草稿
- 睡眠与饮水聚合统一消费 `src/services/wellnessTrends.ts`（`dedupeSleepRecordsByDate`、`isNapOnlySleepRecord`、`resolveNetSleepDurationMinutes`、`resolveTotalNapDurationMinutes`），首页睡眠卡（「近 7 天平均」）与 `dailySummaryExport.ts`、健康记录、统计页口径完全对齐；同日睡眠记录优先保留 `manual` 手动录入（Q10 / `LM-076`），CSV 同日重导保留其他来源已有午睡并按时段去重；单日饮水总量统一封顶 `20,000 mL`（Q7 / `LM-073`），超出时拦截提示
- 首页「今日记录」可见字数与 `dailySummaryExport.ts` 统一使用 `countMarkdownVisibleChars`（Q8 / `LM-079`），去除 Markdown 语法标记
- 首页、`DailySummary`、`WeeklyReviewModal` 与 `HabitTracker` 的周完成率/月历统计统一向 `isHabitDueOnDate` 传入 `{ respectCreatedAt: true, hasRecord }`（`LM-075` / `LM-086`），新建习惯不追溯拉低建前统计分母
- 周历检查器与周历拖拽预览统一通过 `Calendar/utils.ts` 的 `parseTimeToMinutesStrict` 与 `isCrossDayClockRange` 支持跨午夜及跨 `schedule.dayStartHour` 切换时间，并显式标示「次日」（Q9 / `LM-080` / `LM-081`）
- 睡眠文本与入睡耗时清洗收敛到单一真源 `src/shared/sleepSanitize.ts`（`MAX_SLEEP_MEMO_LENGTH = 200`、`MAX_SLEEP_DURATION_MINUTES = 1440`、`sanitizeSleepMemo` 按码点剔除控制字符与双向控制符）；`SleepHealthSection` 仅在 `(selectedDateText, selectedRecord?.id)` 真正切换时清草稿，避免首次水合丢失备注
- 数值习惯最小正目标统一为 `MIN_HABIT_GOAL = 0.01`（`src/commands/habits.ts`，`LM-068`）
- 模板富文本编辑器 `TemplateRichEditor.tsx` 抽取 `resolveSafeInsertRange` 与 `insertPlainTextWithTokens` 共用于粘贴与拖放（`LM-083`）；`useDailyJournalTemplates.ts` 增加递增序号、`lastPersistedStoreRef` 与串行队列防止迟到失败覆盖新保存状态（`LM-084`）
- 关闭设置中 `sections.tomorrow` 时隐藏第 4 格，不再残留静态明日计划计数

### 2.2 日记保存链路、草稿防丢与模板库（2027-01-02 重构更新）

仍通过 `journalLibrary` 命令边界保存，不直接整块覆写 `journals`：

- `src/services/journalLibrary.ts`
- `window.journalLibraryAPI.upsertEntry`
- 切页或切换日期时，仅在草稿写入队列彻底落盘成功后才调用 `clearRendererDirty`，落盘失败时保留本地草稿并弹提示；崩溃恢复草稿会立即排期落盘。
- 干净/未配置模板库默认 `autoApplyOnNewDay: false`、`defaultTemplateId: null`（新的一天默认空白开始，不强制塞入「晚间复盘」）；若日记板块隐藏、`autoApplyOnNewDay === false`、无有效可见默认模板或命中清库单次保护标记 `sessionStorage['lifemanager:skip-auto-template-once']`，则绝不向 `db.journals` 写入幽灵记录。
- 日记模板库单一数据源位于 SQLite `settings.dailySummary.journalTemplates`（`PersistedJournalTemplateStore`，`version: 3`，支持 `presetOverrides`、`hiddenPresetIds`、`templateOrder`，兼容旧 `version: 1|2` 与旧 `localStorage` 迁移），在每日总结、日记库与设置中心（「外观 → 每日记录模板」）间实时共享；`useSettingsAutosave.ts` 将 `'journalTemplates'` 纳入原子替换键集合。
- 模板变量扩展至 8 项（`date`、`doneTasks`、`pendingTasks`、`focusDuration`、`sleepSummary`、`waterSummary`、`habitsSummary`、`dietSummary`），单遍正则回调替换，避免 `$&`/`$$`/二级注入；睡眠变量兼容纯小睡记录，时长统一中文格式。
- `HomeTemplateStudioModal` 采用顶部全局自动套用条 + 左栏统一可排序列表（单 `···` 菜单、就地删除确认、底部「已隐藏预设」折叠恢复）+ 右栏全模板可编辑视图（4 套预设支持直接编辑与一键「恢复初始」、无重复切换按钮、预览态隐藏工具栏并高亮动态变量值、源码态保留动态芯片一键插入、新建空草稿不留垃圾、管理入口主按钮为「完成」防误套用）；`TemplateRichEditor` 支持去假字块转换、待办回车续行/退出、行首 Markdown 快捷输入与 `Ctrl+Z` 撤销栈。
- 首页卡片、放大弹窗与日记库三端模板下拉完全统一（展示全部可见模板、默认徽标、一键开关自动套用、统一空正文「存为模板」拦截与空白模板套用拦截），移除了首页「更多」与放大窗下拉中的重复入口。

### 2.3 今日缺失日记的局部补建

当 `viewMode === 'today'`、日记板块开启且当日日记缺失时，仅做局部补建并异步持久化，不重置全页；初始化失败时不残留占位状态。

### 2.4 明日计划与任务联动

`tomorrowPlan` 已从主界面草稿输入里淡出，页面以任务计划为主；查看历史日期点开「明日计划」时仍始终锚定 `logicalToday + 1`，`TomorrowPlanningModal.tsx` 支持成对时间校验、输入法回车防误触与写入锁等待。

相关入口：

- `src/pages/DailySummary.TomorrowPlanEntry.test.tsx`
- `src/pages/DailySummary.Batch3Regressions.test.tsx`
- `src/components/TomorrowPlanningModal.commands.test.tsx`

### 2.5 页面滚动与导出联动

- 全站滚动条已统一收敛为 `src/components/GlobalOverlayScrollbars.tsx` + `src/styles/overlay-scrollbars.css` 的零宽度悬浮自动隐藏滑条（彻底消除非全屏宽度下背景叶影图右侧白缝）。
- 桌面端 2/3 列下锁定 `DailySummary` 视口高度（`isPageScrollPage = false`），不再随列表增多而整页加长；极窄单列（`data-column-count='1'`）或超矮视口（`max-height: 580px`）保留舞台级滚动保底。
- 易长内容区域启用内部滚动与平滑上下边缘羽化（`src/hooks/useScrollEdgeFade.ts` + `.lm-scroll-fade-y`）：
  - `journal` 编辑/预览区（移除旧硬编码 `min-height: 440px`）
  - `goals` 目标计划列表
  - `habits` 习惯打卡列表
- 顶栏已移除与周历入口重复的「本周总结」，新增「导出长图」按钮（`home-export-summary-image`，紧跟日期与第 N 周右侧细竖线后，采用 `26px` 轻透纸面风并悬停显主题色，复用现有导出流程，日记卡隐藏时同样可导出）；日记卡内「更多 → 导出图片」保留兼容。
- 导出图数据统一收口到纯 TS 共享聚合层 `src/shared/summaryAggregation/*`（`buildDailySummaryPayload` / `buildWeeklySummaryPayload` / `buildMonthlySummaryPayload` / `buildRangeSummaryPayload` / `resolveSummaryExportWindow` / `getDailyQuoteForDate`，`src/utils/dailySummaryExport.ts` 与 `src/hooks/useAphorism.ts` 收口为薄转接），`DailySummary`、`Statistics`、`WeeklyReviewModal` 与内外部 AI 工具 `summary.get_export_payload` / `summary.export_image` 100% 同源消费。
- 2026-12-29 全链路 39 项导出修复与稳定性加固（`XV-01` / `DC-01..16` / `RC-01..15`）：
  - **数据新鲜度与生命周期**：`DailySummary.tsx` 补齐 `progressRecords` 与 `'all'` 广播监听；三端导出前强刷 `getDB()` 权威快照（保留未保存手写草稿）；点击保存时锁定 `HomeExportPreviewModal` 直至截图/保存完成，卸载时中止异步链并销毁未关确认框（`RC-05`）；媒体预授权单条 UNC/超长路径跳过不阻断整批且渲染侧补 `.catch()` 容错（`RC-03`）。
  - **捕获、排版与存储健壮性**：`exportCapture.ts` 隐藏破图/去外链后在 `onclone` 内重测自然高度并复核 `16,384px / 36MP` 降采样消除底部空白拖尾（`RC-01`）；`defaultExportPathFlow.ts` 修复 `afterClose` 击穿 `awaitConfirm` 并区分 `EIO`/`EBUSY` 与 `PAYLOAD_TOO_LARGE`/`FOCUS_LOCKED` 不可恢复码（`RC-02` / `RC-07`）；`electron/saveImage.ts` 保留 `2026.12.25` 文件名点号、采用同目录 `.tmp` `datasync` + 硬链原子递增 `(2)` 防覆盖，并提供 `validateExportDirectory` 统一拦截系统目录与全部磁盘根目录（含 `D:\`，`RC-08` / `RC-09` / `RC-11`）；打包态 `lifemanager-file://` 同时放行 `Origin: file://` 与 `null`（`RC-10`）。
  - **海报与图表展示修复**：`ExportMarkdownContent.tsx` 支持引用块内递归嵌套二级引用/图片/表格/分割线/代码块与 `table-layout: fixed` 紧凑宽表零溢出（`RC-04` / `RC-13`）；`DailySummaryExport.tsx` 增加 2 秒图片等待超时防挂死重排（`RC-06`）、饮水缺 `goal` 补齐默认目标、无习惯且无明日计划时隐藏第 3 格 KPI 并对齐历史日金句（`DC-09` / `DC-14`）；`exportSvgCharts.tsx` 修复奇数小时 `AreaTrendChart` 半小时刻度（`1.5h`）、`≥100h` 环形图紧凑字号与 `>6` 标签合并「其他」、`FocusRibbonChart` `次日2:00` 边界对齐防裁切及三态周习惯矩阵（`done`/`missed`/`not_due`，`DC-12` / `DC-15`）。
  - **独立沙箱隐藏窗导图**：主进程新建 `electron/export/summaryExportService.ts` + `exportArtifactRegistry.ts` 与 `?summary-export=1` 隐藏窗（`src/pages/SummaryExport/SummaryExportApp.tsx`），供内外部 AI 安全代导图。
- 2026-12-25 起全部 4 套导出长图（每日、每周、本月、区间）统一按 `docs/design/2026-12-01-summary-export-prototype.html` 重构为 `1080px` 固定宽、内容驱动高度的 v2 纸面长图，共享内核位于 `src/components/summary-export/*`；运行时根宽固定 `1080px`，截图时读取 `scrollHeight/windowHeight`
- 自动跟随软件当前的浅色/深色模式与 6 套主题色（`mist` / `sunrise` / `sky` / `emerald` / `sunset` / `soil`）；所有色值均预计算为纯 hex/rgba 令牌（禁用 `color-mix()` / `mix-blend-mode` / `backdrop-filter`），避免 `html2canvas` 渲染崩溃
- 该导出长图只影响 `DailySummaryExport` / `WeeklySummaryExport` / `MonthlySummaryExport` / `RangeSummaryExport` 与导出捕获宿主，不得反向改应用内页面舞台
- `DailySummaryExport` 对本地图片启用 `crossOrigin="anonymous"` 且主进程自定义协议始终返回 `Vary: Origin`，对勾图标使用内联 SVG data-URI `<img>` 以避开 `html2canvas` 在表格单元格内的 SVG 偏移，确保画布截图与导出稳定性
- `DailySummaryExport` 当前信息结构（彻底移除 `recharts` 与 `MarkdownEditor` 导出依赖）：
  - 顶栏含日期角标、主标题、当日金句与右上大号日数字，背景配柔和主题光晕、细微 SVG 纸纹与可选叶影（深浅双态自动切换）。
  - 4 格核心 KPI 带：第 3 格在存在习惯数据时显示 `习惯打卡`，无习惯时自动切换为 `明日计划`。
  - 睡眠 / 饮食独立成行：睡眠显示净睡眠时长、质量、入睡起床时间、可选 `previousSleep` 较昨日差值及午睡汇总；饮食显示 10 杯水杯进度条与 3 列/2 列餐次卡片（支持可选餐次缩略图）。
  - 专注区采用纯内联 SVG：左侧 `专注时间轴`（含上午/下午/晚间小计），右侧 `专注分布` 环形图与图例。
  - 主内容区支持三档自适应布局（单栏/双栏/超长自动切换）并经 `useLayoutEffect` 精调；`今日记录` 使用静态 `ExportMarkdownContent` 渲染，不得复用可交互编辑器，也不得退回纯文本输出。
  - 导出页脚显示 `LifeManager` Logo 和中文 `导出时间 YYYY-MM-DD HH:mm`，不显示英文 `Generated on`。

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

## 3. 数字花园舞台结构（历史记录，2026-11-27 已拆除）

> **已拆除标注**：本节描述的 garden 舞台（含 Hero 温室窗景、天气装饰、六卡花园舞台）已随温室拆除整体删除；当前每日总结首页为纸面布局，入口在 `src/pages/home/HomeDailySummaryPage.tsx` 与 `src/pages/home/*`。以下内容仅作历史结构记录，不得据此恢复。

### 3.1 Hero 区（历史结构，已拆除）

历史 Hero 区承担顶部信息与操作总入口，包含：

- 问候语主标题
- 问候语副标题
- 每日金句
- 日期与统计条
- `今日 / 昨日 / 自选` 三态胶囊
- AI 助手入口
- 日记库入口
- 导出图片按钮
- 温室窗景与天气装饰素材（已拆除）

历史实现细节（已拆除）：

- 顶部窗景作为右锚 `scenic block`
- 右侧花盆、木架、玻璃罩可见性优先
- Hero 下半区承载金句与日期统计条
- 金句保持水平阅读
- 六卡舞台与 Hero 之间只保留小间距

### 3.2 主舞台卡槽

首屏主舞台固定使用四个语义列、六个业务卡：

- 第 1 列：`sleep` 小卡 + `focus` 主卡
- 第 2 列：`diet` 小卡 + `journal` 主卡
- 第 3 列：`goals` 高卡
- 第 4 列：`tomorrow` 高卡

其中：

- `sleep` 显示昨夜睡眠时长、质量、入睡/起床时间和最多 2 个标签；无记录时给出 `记录睡眠` 入口
- `diet` 显示今日饮食与饮水摘要；饮水无记录时显示 `暂无记录`
- `goals` 持续承载 `待办清单 + 项目进度 + 习惯打卡`
- `journal` 必须以素材外框作为真正板块边界，不能只是把外框图塞进普通卡片内部

当前评审版材质分工：

- 六张一级业务卡统一遵循 `.figma/14_122` 的浅色半透明双层细边框外壳：外层约 `16px` 圆角、内层约 `12px` 圆角、`#fdfcf7cc` 背景、`#d9dfc8` 细边框、轻微 `blur(2px)`
- 一级外壳不再使用旧“木框 + 玻璃窗框”体系，也不使用 AntD `Card` 替代；AntD 只用于按钮、Tooltip、Tag、Progress 等标准交互控件
- `sleep / diet`：轻量摘要小卡，默认不挂外置藤蔓，避免遮挡信息
- `goals`：保留当前内部层级，二级 `section` 继续是玻璃托盘，具体任务 / 习惯等三级条目继续是陶土内容块
- `tomorrow`：具体计划条目继续按三级陶土内容块处理
- `journal`：编辑器内部玻璃承载层继续保留，不被一级卡片外壳重刷

### 3.3 补位规则

显示开关继续读取 `settings.dailySummary.sections.*`。

布局补位规则见 `buildDailySummaryGardenLayout`，当前约定：

- 主舞台按 `columns` 输出，而不是旧 `primary/secondary` 数组
- 全量可见时固定为 `sleep/focus`、`diet/journal`、`goals`、`tomorrow` 四列
- `sleep` 读取 `settings.dailySummary.sections.sleep`
- `diet` 读取 `settings.dailySummary.sections.diet`，并同时承载饮食与饮水摘要，不新增独立 `water` 设置项
- `goals` 由 `tasks || projectProgress || habits` 决定是否显示
- 隐藏任意卡片后过滤空列并自动补位；同列只剩一张卡时使用 `fill`，避免小卡悬空

### 3.4 响应式规则

- 当前桌面端按主屏工作区及 `960×680`（历史为 `1180×860`）窗口约束演进，四个语义列曾在该宽度段保持横向一排；现行首页布局见 `src/pages/home/HomeSummaryScene.css`（支持 `@container` 自适应断点）
- 响应式调整主要体现在 Hero 高度、间距、素材缩放和卡内内容密度，不再把四主卡改成竖向堆叠
- 若高度不足，优先压缩 Hero 并让局部长列表内部滚动，而不是让整页继续向下拉长
- 舞台底图必须横向优先铺满；不能再使用会在低高度下两侧露白的 `contain` 式策略
- 舞台底部当前拆成“石墙层 + 草地前景层”的视觉分工，石墙和草地都要稳定锚定在主界面底部
- 每个可见纵向列的最下方卡片底边需响应式贴近背景石墙上沿；当前实现继续保留运行时 `garden-ground.png`，不直接使用 Figma 横向背景

### 3.5 局部视觉规则

DailySummary 页面固定使用拟真浅色材质，不参与全局强调色背景切换或暗色外观切换。

说明：

- 背景贴图、木框、玻璃、陶土等材质以固定浅色场景为基线
- 少量交互强调态可以继续读取 `--color-primary`
- 不再通过专用 DOM tone 属性或局部 resolver 输出深色变量分支

## 4. 高频修改入口

### 4.1 改日期切换、默认视图、无闪屏切换

先看：

- `src/pages/DailySummary.tsx`
- `src/pages/DailySummary.PastButton.test.tsx`

### 4.2 改日记保存、模板、显示到日记库

先看：

- `src/pages/DailySummary.tsx`
- `src/services/journalLibrary.ts`
- `electron/journalLibrary.ts`

### 4.3 改首页纸面舞台结构与响应式布局

先看：

- `src/pages/DailySummary.tsx`
- `src/pages/home/HomeDailySummaryPage.tsx`
- `src/pages/home/HomeSummaryScene.tsx`
- `src/pages/home/HomeSummaryScene.css`
- `src/pages/home/homeModel.ts`

### 4.4 改 AI 上下文入口与实时状态同步

先看：

- `src/pages/DailySummary.tsx`（通过 `onAIContextStateChange` 向 `src/App.tsx` 同步实时 `currentDate` 与摘要）
- `src/shared/ai/entryContextSummary.ts`
- `src/shared/ai/entrySourceUi.ts`

### 4.5 改导出图字段映射

先看：

- `src/shared/summaryAggregation/*`（纯 TS 共享聚合层真源）
- `electron/export/summaryExportService.ts`、`electron/export/exportArtifactRegistry.ts`、`electron/saveImage.ts`
- `src/pages/SummaryExport/SummaryExportApp.tsx`（`summary-export=1` 独立沙箱隐藏导图窗）
- `src/components/summary-export/*`（`exportThemeTokens.ts`、`exportFormatters.ts`、`exportFocusMath.ts`、`exportSvgCharts.tsx`、`ExportMarkdownContent.tsx`、`ExportPosterShell.tsx`、`SummaryExport.css`）
- `src/components/DailySummaryExport.tsx`
- `src/components/DailySummaryExport.css`
- `src/components/WeeklySummaryExport.tsx`
- `src/components/MonthlySummaryExport.tsx`
- `src/components/RangeSummaryExport.tsx`
- `src/utils/dailySummaryExport.ts`
- `src/utils/exportCapture.ts`
- `src/utils/exportRender.ts`
- `scripts/visual-qa/summary-export-v2-check.mjs`
- `scripts/visual-qa/summary-export-electron-smoke.mjs`

注意：

- `DailySummary.tsx`、`Statistics/index.tsx` 与 `WeeklyReviewModal.tsx` 的 hidden export host 宽度统一保持 `1080`
- 所有导出捕获必须继续使用内容驱动高度，不要恢复 `1600px` / `800px` 旧图或固定高度
- 历史温室竖图背景 `ExportedImageBackground.png`、贴图 `mpjtpwxv-l35etev.svg` / `mpjtpwxv-y0abchs.png` 及已删除的 `SummaryExportPrimitives.tsx` 均已退役，不得恢复。
- 修改导出组件时必须同步检查纯 hex/rgba 双态 6 主题令牌（无 `color-mix()` / `mix-blend-mode` / `backdrop-filter`）、内联 SVG 图表与 data-URI 对勾、静态 `ExportMarkdownContent` 今日记录/复盘以及页脚 `LifeManager + 导出时间` 合同。

## 5. 高频测试入口

- `src/pages/DailySummary.PastButton.test.tsx`
- `src/pages/DailySummary.JournalLibrary.test.tsx`
- `src/pages/DailySummary.TomorrowPlanEntry.test.tsx`
- `src/pages/DailySummary.Batch3Regressions.test.tsx`
- `src/pages/DailySummary.SupplementaryButton.test.tsx`
- `src/pages/DailySummary.DayStartDefaultView.test.tsx`

## 6. 搜索关键词

- `daily-summary-date-slider`
- `viewMode`
- `pastDate`
- `journalLibraryAPI.upsertEntry`
- `useTransientScrollbar`
- `useLogicalToday`
- `buildDailySummaryAIContextSummary`
- `HomeDailySummaryPage`
