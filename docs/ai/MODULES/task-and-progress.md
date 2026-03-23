# 任务与进度模块

适用范围：修改任务管理、项目型任务、进度记录、DailySummary 中的任务可见性

最后更新时间：2026-03-22

## 1. 模块角色

该模块不仅负责普通任务，还包含项目型任务和进度记录体系。

核心入口：

- `src/pages/TaskManager.tsx`

关键数据结构：

- `Task`
- `ProjectMeta`
- `ProgressRecord`

## 2. 关键文件

### 页面与组件

- `src/pages/TaskManager.tsx`
- `src/components/TaskEditModal.tsx`
- `src/components/TaskInfoModal.tsx`
- `src/components/ProgressTaskItem.tsx`
- `src/components/ProgressTaskInfoModal.tsx`

### 服务层

- `src/services/projectRules.ts`
- `src/services/projectCollections.ts`
- `src/services/progressRecords.ts`
- `src/services/taskScheduler.ts`

### 类型定义

- `src/types/index.ts`

## 3. 当前实现心智模型

### 3.1 普通任务与项目型任务共存

任务共用 `Task` 类型，但项目型任务依赖：

- `dateMode: 'progress'`
- `projectMeta`
- `progressConfig`

### 3.2 可见性规则不只在页面层

如果要改：

- DailySummary 是否显示某项目
- 项目状态对视图的影响

重点先看：

- `src/services/projectRules.ts`
- `src/services/projectCollections.ts`

### 3.3 进度记录是独立集合

不要把进度只理解为 `Task.progressConfig.currentCount`。

当前还有：

- `progressRecords`
- 与项目状态自动计算有关的逻辑

## 4. 高频修改场景

### 4.1 改项目状态展示或规则

先看：

- `src/services/projectRules.ts`
- `src/components/ProgressTaskInfoModal.tsx`

### 4.2 改任务筛选 / 视图切换

先看：

- `src/pages/taskManagerFilters.ts`
- `src/pages/TaskManager.tsx`

### 4.3 改进度型任务输入与回写

先看：

- `src/components/ProgressTaskItem.tsx`
- `src/components/ProgressTaskInfoModal.tsx`
- `src/services/progressRecords.ts`

### 4.4 改 DailySummary 中的任务联动

先看：

- `src/services/projectCollections.ts`
- `src/services/projectRules.ts`
- `src/pages/DailySummary.tsx`

## 5. 高频测试入口

- `src/pages/TaskManager.*.test.tsx`
- `src/services/projectRules.test.ts`
- `src/services/progressRecords.test.ts`
- `src/components/ProgressTaskItem.test.tsx`
- `src/components/ProgressTaskInfoModal.test.tsx`

## 6. 搜索关键词

- `projectMeta`
- `progressConfig`
- `ProgressRecord`
- `shouldShowProjectInDailySummary`
- `filterTaskManagerTasks`
