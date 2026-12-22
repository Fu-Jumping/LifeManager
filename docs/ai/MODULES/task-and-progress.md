# 任务与进度模块

适用范围：修改任务管理、项目型任务、进度记录、甘特/日历/看板交互、DailySummary 任务可见性

最后更新时间：2026-12-22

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
- `src/components/ProgressTaskItem.tsx`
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
- `src/pages/ProjectCompanion/components/ProjectCompanionSectionSwitch.tsx`
- `src/pages/ProjectCompanion/components/ProjectCompanionProgressPanel.tsx`

项目陪跑直接读取 `tasks` 与 `progressRecords`，只筛选 `isProjectTask`，并使用项目陪跑专属 `ProjectCompanionProgressView` 承载摘要、项目卡和记录流。项目进度写入来源沿用已有 `manager`，不增加同步协议值。

任务管理顶部旧 `进度` 视图入口已移除；历史 `progress` activeView 会回退到列表视图。项目关联、六步创建向导、跨对象评分和历史迁移不属于当前阶段。项目陪跑不复制项目数据，也不建立新的关系表。

## 8. AI 助手对进度型任务的写入与查询支持（ISS-060）

- `electron/ai/tools/writeTools.ts` 中的 `task.create`、`task.updateFields`、`tasks.batch_update` 统一支持 `dateMode: 'progress'`、`progressConfig`（`count` / `time`、目标总量、单位、初始进度）与 `projectKind`（`stage` / `continuous`），并复用 `syncProjectTask` 归一化 `projectMeta` 与完成状态。
- `task.create` 严禁在缺少合法 `progressConfig` 或误传 `taskType` 别名时静默退化创建普通任务；`task.updateFields` / `tasks.batch_update` 修改 `progressConfig` 或 `projectKind` 归入 Tier B 确认卡，支持原地升级、修改目标时保留既有 `currentCount` 与 `logs`、切回普通模式时同步清理项目字段、以及通过 `agentUndo` 完整撤销恢复。
- `electron/ai/tools/readTools.ts` 在按日期区间查询与判断逾期时，将阶段型 `progress` 任务的 `endDate` 纳入跨度计算，且不对无截止日期的持续型进度任务误判逾期。

## 9. 项目陪跑进度步进交互升级（2026-12-22，H-05 / RC-7）

- `src/pages/ProjectCompanion/components/ProjectCompanionProgressView.tsx` 详情栏移除易与当前进度混淆的 `- [1] +` 步长选择器（`.pc-stepper`），改为直接推进按钮（计数型 `+1 / +5`，时长型 `+15 分钟 / +30 分钟`，全部采用 `DSButton`）与独立自定义增量输入。
- 推进备注改为选填，空备注直接允许一键推进落库，避免用户每次记进度都被迫填写说明。
- `electron/db.ts` 与 `electron/ai/tools/readTools.ts` 同步规范化 `progressConfig.total: NaN` 与孤儿 `progressRecords`，防止脏库记录污染进度统计与展示。
