# 任务与进度模块

适用范围：修改任务管理、项目型任务、进度记录、甘特/日历/看板交互、DailySummary 任务可见性

最后更新时间：2026-05-09

## 1. 模块角色

该模块负责：

- 普通任务 CRUD
- 项目型任务（进度 / 状态）
- 列表 / 看板 / 四象限 / 日历 / 甘特 / 进度视图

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

## 7. 项目陪跑过渡入口

当前新增的 `项目陪跑` 是兼容性过渡入口，导航稳定 key 为 `12`，默认展示进度任务。页面通过三段互斥切换进入：

- `src/pages/ProjectCompanion/index.tsx`
- `src/pages/ProjectCompanion/components/ProjectCompanionSectionSwitch.tsx`
- `src/pages/ProjectCompanion/components/ProjectCompanionProgressPanel.tsx`

项目陪跑直接读取 `tasks` 与 `progressRecords`，只筛选 `isProjectTask`，并复用 `TaskManagerProgressView`、`ProgressTaskItem`、`ProgressTaskInfoModal` 和 `TaskEditModal`。项目进度写入来源可选，旧任务管理默认使用 `daily`，项目陪跑传入已有的 `manager`，不增加同步协议值。

任务管理旧入口和其中的进度视图继续保留；项目关联、六步创建向导、跨对象评分和历史迁移不属于当前阶段。项目陪跑不复制项目数据，也不建立新的关系表。
