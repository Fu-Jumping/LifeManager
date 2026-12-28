# 任务与进度模块

适用范围：修改任务管理、项目型任务、进度记录、甘特/日历/看板交互、DailySummary 任务可见性

最后更新时间：2026-12-28

## 1. 模块角色

该模块负责：

- 普通任务 CRUD
- 项目型任务（进度 / 状态）
- 列表 / 看板 / 四象限 / 日历 / 甘特

核心入口：

- `src/pages/TaskManager.tsx`

## 2. 关键文件

### 页面与组件

- `src/pages/TaskManager.tsx`
- `src/components/TaskEditModal.tsx`
- `src/components/TaskInfoModal.tsx`
- `src/components/ProgressTaskInfoModal.tsx`

### 服务层

- `src/commands/taskProgress.ts`
- `src/repositories/progressRepository.ts`
- `src/services/taskProgressMetrics.ts`
- `src/services/projectRules.ts`
- `src/services/projectCollections.ts`

### 视图过滤

- `src/pages/taskManagerFilters.ts`

## 3. 当前实现心智模型

### 3.1 普通任务与项目型任务共用 `Task`

项目型任务依赖：

- `dateMode: 'progress'`
- `projectMeta`
- `progressConfig`

### 3.2 进度“当前值”与“历史记录”分层

- 当前展示优先 `Task.progressConfig.currentCount` / `Task.timeSpent`
- `progressRecords` 是历史增量轨迹，不等同当前值
- **Q11（`LM-006`）**：调大 `dayStartHour`、向西跨时区或时钟回拨导致逻辑日历跨度缩小时，`projectRules.ts` 与 `taskProgressMetrics.ts` 不再破坏性截断持久化 `progressConfig.currentCount`，仅通过 `isDayProjectAheadOfLogicalDate` / `exceedsLogicalDateSpan` 做展示提醒
- **共享对账与回退口径（`LM-007` / `LM-041`）**：`src/services/progressRecords.ts` 提供 `computeNonFocusProgressDeltaWhileDeleted` 与 `computeRevertedProjectTaskForDeletedProgressRecord`，前端命令（`tasks.ts`、`taskProgress.ts`）与 AI 工具（`electron/ai/tools/domains/tasks.ts`、`progress.ts`）共用同一套计次/按天恢复对账与删除回退逻辑（保留无流水历史基线并做安全上限钳制）
- **局部更新与原子恢复（`LM-008` / `LM-009`）**：任务管理常规更新与详情弹窗推迟改用 `patchTask` 基于最新库内记录合并改动字段，避免旧快照覆盖并发写入的专注时长或进度；`restoreDeletedTask` 优先走单快照多集合原子写入与 `expectedGenerations` 冲突重试，降级路径在写 `progressRecords` 失败时回滚 `tasks`

### 3.3 甘特图左列宽可拖拽（会话内）

- 左列默认宽度 `200`
- 最小/最大宽度约束
- 拖拽后影响任务条起点、网格偏移、左侧 sticky 区
- 只在会话内保留，不写设置
- 默认初始范围优先覆盖 `今天` 附近；如果当前范围没有任务，近期历史任务会使用以今天为右边界的窗口保留今天标记，更早或更远任务才按最近任务日期兜底定位，避免首次进入时出现空白甘特。
- `今天` 按钮始终回到真实今天的默认范围，不沿用兜底锚点。

关键词：

- `TaskGanttResolved`
- `task-gantt-label-resize-handle`
- `DEFAULT_GANTT_LABEL_COLUMN_WIDTH`

### 3.4 日历头月份下拉使用 clone

月份选项按 `value.clone().month(i)` 生成，避免所有选项同月。

### 3.5 滚动区统一 transient scrollbar

列表、日历、甘特等主滚动容器走 `useTransientScrollbar`，避免常驻轨道底色。

## 4. 高频修改场景

### 4.1 改任务筛选、视图切换、工具栏

先看：

- `src/pages/TaskManager.tsx`
- `src/pages/taskManagerFilters.ts`

### 4.2 改项目状态规则与详情弹窗动作

先看：

- `src/services/projectRules.ts`
- `src/components/ProgressTaskInfoModal.tsx`

### 4.3 改甘特图交互（列宽、定位、文案）

先看：

- `src/pages/TaskManager.tsx`（`TaskGanttResolved`）
- `src/pages/TaskManager.GanttGridRegression.test.tsx`

### 4.4 改日历视图头部（年/月切换）

先看：

- `src/pages/TaskManager.tsx`（`Calendar.headerRender`）
- `src/pages/TaskManager.ColorAndRecycle.test.tsx`

### 4.5 改 DailySummary 中项目可见性

先看：

- `src/services/projectCollections.ts`
- `src/services/projectRules.ts`
- `src/pages/DailySummary.tsx`

## 5. 高频测试入口

- `src/pages/TaskManager.GanttGridRegression.test.tsx`
- `src/pages/TaskManager.ColorAndRecycle.test.tsx`
- `src/pages/TaskManager.progressDisplay.test.tsx`
- `src/services/taskProgressMetrics.test.ts`
- `src/services/projectRules.test.ts`
- `src/components/ProgressTaskInfoModal.test.tsx`

## 6. 搜索关键词

- `projectMeta`
- `progressConfig`
- `filterTaskManagerTasks`
- `task-calendar-scroll-container`
- `task-gantt-label-resize-handle`
- `useTransientScrollbar`

## 7. 项目陪跑统一入口

`项目陪跑` 是项目进度、习惯打卡和重要日子的统一入口，导航稳定 key 为 `12`，默认展示进度任务。页面通过三段互斥切换进入：

- `src/pages/ProjectCompanion/index.tsx`
- `src/pages/ProjectCompanion/components/ProjectCompanionSceneHeader.tsx`
- `src/pages/ProjectCompanion/components/ProjectCompanionSections.ts`
- `src/pages/ProjectCompanion/components/ProjectCompanionProgressPanel.tsx`

项目陪跑直接读取 `tasks` 与 `progressRecords`，只筛选 `isProjectTask`，并使用项目陪跑专属 `ProjectCompanionProgressView` 承载摘要、项目卡和记录流。项目进度写入来源沿用已有 `manager`，不增加同步协议值。

任务管理顶部旧 `进度` 视图入口已移除；历史 `progress` activeView 会回退到列表视图。项目关联、六步创建向导、跨对象评分和历史迁移不属于当前阶段。项目陪跑不复制项目数据，也不建立新的关系表。

## 8. AI 助手对进度型任务的写入与查询支持（ISS-060）

- 主进程工具集中的 `task.create`、`task.updateFields`、`tasks.batch_update` 统一支持 `dateMode: 'progress'`、`progressConfig`（`count` / `time`、目标总量、单位、初始进度）与 `projectKind`（`stage` / `continuous`），并复用 `syncProjectTask` 归一化 `projectMeta` 与完成状态。
- `task.create` 严禁在缺少合法 `progressConfig` 或误传 `taskType` 别名时静默退化创建普通任务；修改 `progressConfig` 或 `projectKind` 归入 Tier B 确认卡，支持原地升级、修改目标时保留既有 `currentCount` 与 `logs`、切回普通模式时同步清理项目字段、以及完整撤销恢复。
- 只读查询在按日期区间查询与判断逾期时，将阶段型 `progress` 任务的 `endDate` 纳入跨度计算，且不对无截止日期的持续型进度任务误判逾期。

## 9. 项目陪跑进度步进交互升级（2026-12-22，H-05 / RC-7）

- `src/pages/ProjectCompanion/components/ProjectCompanionProgressView.tsx` 详情栏移除易与当前进度混淆的 `- [1] +` 步长选择器（`.pc-stepper`），改为直接推进按钮（计数型 `+1 / +5`，时长型 `+15 分钟 / +30 分钟`，全部采用 `DSButton`）与独立自定义增量输入。
- 推进备注改为选填，空备注直接允许一键推进落库，避免用户每次记进度都被迫填写说明。
- `electron/db.ts` 同步规范化 `progressConfig.total: NaN` 与孤儿 `progressRecords`，防止脏库记录污染进度统计与展示。

## 10. Batch 1–4 稳定性、日期与规则修复（2026-12-25 更新）

- **含冒号任务 ID 与实例拆分解耦（`T06-01`、`T06-02`）**：`src/commands/tasks.ts` 废弃 `includes(':')` 粗判，改为先查普通任务 `id` 存在性，再按严格末尾 `:YYYY-MM-DD` 正则 + `isValidCalendarDate` + 母任务为 `recurring` 判定循环实例；退出 `recurring` 模式保存时同步软删名下 `taskOccurrences`。
- **DST 安全日差与范围统计（`T06-03`、`T06-06`、`T06-10`）**：`src/services/recurringTasks.ts` 与 `src/pages/task-manager/components/TaskManagerGanttView.tsx` 统一消费 `src/utils/logicalDate.ts` 的 `diffCalendarDaysUtc` 纯 `Date.UTC` 整天差；`recurringTaskRangeSummary.ts` 补齐持续型项目与单 `endDate` 判定并预建母任务 `Map` 索引。
- **筛选、清理、列表与弹窗懒挂载（`T06-04`、`T06-05`、`T06-07`、`T06-08`、`T06-09`）**：`src/pages/taskManagerFilters.ts` 的 `if (project)` 分支同步响应 `showCompleted`；`src/shared/taskCleanup.ts` 彻底删任务时解绑 `focusLogs[].taskId` 与子任务，恢复时保留非专注投入；`TaskManagerTaskTableView.tsx` 支持双击重置列宽与表头双向滚动同步；`TaskManager.tsx` 按首次打开懒挂载弹窗后保持挂载并用 `visible` 控制显隐；`TaskEditModal.tsx` / `TaskDateConfigModal.tsx` 补全时间序校验、IME 防误触与 `paperFloatingPanelClassNames` 透传。
- **项目进度不归零、封顶与校验（`T07-02`~`T07-06`、`T07-09`、`T07-10`）**：`src/services/projectRules.ts` 的被动 `syncProjectTask` 在 `date < startDate` 时仅做展示/状态裁剪，严禁清零已累计的 `progressConfig.currentCount`；`src/services/taskProgressMetrics.ts` 在 `currentBase < totalBase` 时进度百分比封顶 `99%`；`ProjectCompanionProgressView.tsx` 与 `ProgressTaskInfoModal.tsx` 严拒负数、`0`、超天数与非法小数输入（小时制支持 `0.5` 精度），未开始计数/时长项目禁止推进并将「解除搁置 + 记推进」合并为原子命令；变更进度单位软删旧流水时同步归零 `timeSpent`。
- **多学期与时间/统计关联对齐（`T09-02`、`T14-04`）**：`src/shared/courseVisibility.ts`（`resolveSemesterForWeek`、`doSemesterDateRangesOverlap`）与 `SemesterConfigModal.tsx` 补齐多学期新建/切换/软删、日期重叠校验与按浏览周自动匹配学期（保留「未配置学期时默认课程每周生效」规则）；`TaskManager.tsx` 通过 `onAIContextStateChange` 向全局 AI 入口同步当前视图与日期上下文（保留页内不显示 AI 入口按钮的规则）。

## 11. 第三批第一组中危缺陷修复（2026-12-28，LM-054–LM-060）

- **已跳过重复日程防复活（`LM-054`）**：`src/commands/tasks.ts` 的 `saveTask` 在重复日程分支持有写锁后显式拦截 `existingRecord?.statusOverride === 'skipped'`，返回 `changed: false` 且不覆写跳过状态。
- **跨日范围与 `24:00` 保留契约（`LM-056` / 第 9 题）**：`TaskEditModal.tsx` 与 AI 任务工具（`electron/ai/tools/domains/tasks.ts`、`sharedToolUtils.ts`）统一允许 `endTime: '24:00'` 与跨午夜/跨用户 `schedule.dayStartHour` 切换时间时段，仅拦截 `startTime === endTime`；编辑既有任务未改动时间时保留原始起止值，跨日时展示「次日」标记。
- **任务标题清洗与防重入/提示补齐（`LM-055`、`LM-057`–`LM-059`）**：新建 `src/shared/taskTitle.ts` 统一 `MAX_TASK_TITLE_LENGTH = 200` 与 `sanitizeTaskTitle`（剔除空字符、控制字符与双向控制符），接入任务命令、AI 工具与输入入口；列表快速添加与行内状态切换补齐同步 `useRef` 防重入与未来开始日/`changed: false` 提示；右侧详情栏按 `maxDaysInclusive` 与 `toMinutes` 禁用受限 `+1`/`-1` 按钮，异步保存期间输入置为只读且失焦不清空草稿。
- **重复间隔上限与甘特安全日期步进（`LM-060`）**：`src/services/recurringTasks.ts` 导出 `MAX_RECURRING_INTERVAL = 3650` 并对 `NaN`/`Infinity`/超大间隔安全钳制；`TaskDateConfigModal.tsx` 同步 `max`；`TaskManagerGanttView.tsx` 的 `addCalendarDaysYmd` 越界或无效时返回 `null` 并终止循环。

### 2026-12-28 审计第四批（`LM-125`–`LM-139`, `LM-141`–`LM-146`）加固

- **存储、广播与备份上限（`LM-125`–`LM-127`）**：`ftsIndexRepository.ts` 缺省与降级统一为严格 `AND`；`broadcastDBUpdated` 安全跳过已销毁 `webContents` 并隔离单窗异常；`backupService.ts` 对 `manifest.json`（16 MiB）、`backup-prefs.json`（4 MiB）、`note-meta.json`（16 MiB）、`db-snapshot.json` 与独立 `.json`（128 MiB）施加独立体积上限。
- **日期、任务与进度一致性（`LM-128`–`LM-134`）**：`resolveLogicalDate` 对非法显式入参返回无效日期（`formatLogicalDate` 返回 `''`）；任务视图统一复用 `parseStrictDateInput` 与 `diffCalendarDaysUtc`；`checkTimeConflict` 过滤零时长并禁用 `startTime` 的 `24:00`；`recurringTaskRangeSummary.ts` 按 `occurrenceId` 去重跳过计数；`normalizeTransitionTask` 在 `single`/重复模板/持续型项目清理遗留 `endDate`；`focusToDayProgress.ts` 对齐 `resolveProjectStartDate` 与 `total > 0`；小时进度下限调整为 `0.02`；`src/commands/focus.ts` 对 `timeSpent` 执行 `Math.round` 并使用 `resolveProjectStartDate`。
- **专注运行时、浏览器扩展与锁定（`LM-135`–`LM-139`）**：正计时 10s–119s 跳变复用 `pauseForClockJumpOrSleep` 并在悬浮窗显示提示；扩展提前用 `/^[!-~]+$/` 校验配对码并主端口优先并发探测；`useFocusTargets` 对计次习惯按在途计数仅回退 `-1`；解锁原因按 Unicode 码点校验与截断；`focusDeferralTray` 新增 `waitForPersistence` 与 `removeDeferredItem` 供主进程确认落盘后再清恢复草稿。
- **健康记录、导出与课程校验（`LM-141`–`LM-146`）**：`syncFilters.ts` 导出 `compareIsoTimestamps` 并在健康/习惯/统计统一复用；`wellnessTrends.ts` 统一 `allow24: true` 接纳 `24:00` 入睡；饮水命令拦截取整后 `<= 0`、回退 ID 附自增序号与随机后缀、水杯总数改 `Math.ceil` 且末杯上限为目标值；补齐表单长度限制、跨会话重置保护、`9999` 年重复倒计时保护及分类大小写匹配；`exportCapture.ts` 编码后在 `finally` 中释放画布；`calendar.ts` 抽出 `validateCourseScheduleSlots` 在 `saveCourse` 与 `updateCourseWithExceptionReconciliation` 共用，`CourseDetailModal.tsx` 澄清时段任务上限文案。
