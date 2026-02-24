# 任务管理系统重构规划 (Refactoring Plan)

## 1. 核心目标 (Core Goal)

将系统从分散的"功能点"整合为以**任务 (Task)** 为核心的工作流，打通 `规划 (Plan)` -> `执行 (Do)` -> `检查 (Check)` -> `处理 (Act)` 的 PDCA 闭环。

解决现状痛点：

- 数据割裂：专注记录、待办清单、明日规划互不关联。
- 操作繁琐：专注时需要手动输入 Tag，无法直接关联已有任务。
- 流程断层：明日规划仅为纯文本，无法转化为次日的可执行动作。

---

## 2. 概念架构 (Conceptual Architecture)

重构后的系统将围绕三个核心容器流转：

### 2.1 任务池 (Task Pool)

- **定义**：所有待办事项的仓库（原"待办清单"）。
- **功能**：收集所有想法、任务、项目。
- **状态**：`Backlog`。

### 2.2 明日计划 (Tomorrow Plan)

- **定义**：从任务池中挑选出的、计划明天完成的任务集合。
- **功能**：每日结束时的规划环节，确定次日优先级。
- **数据表现**：`Task.planDate = 'YYYY-MM-DD'` (明天)。

### 2.3 今日计划 (Today's Plan)

- **定义**：当天锁定的任务列表，是专注执行的唯一入口。
- **功能**：
  - 展示今日需完成的任务。
  - 提供"开始专注"入口。
  - 自动统计今日投入时间。
- **数据表现**：`Task.planDate = 'YYYY-MM-DD'` (今天)。

---

## 3. 数据模型重构 (Data Model)

### 3.1 任务 (Task)

增强 `Task` 接口，使其支持时间管理和状态流转。

```typescript
interface Task {
  id: string;
  title: string;
  description?: string;
  
  // 简化状态：只有未完成和已完成
  // "进行中"由是否有今日的专注记录隐式决定
  status: 'todo' | 'completed'; 
  
  // 规划日期：
  // - 有值且为今天 -> 今日行动
  // - 有值且为明天 -> 明日预设
  // - 无值 -> 任务池
  planDate?: string;
  
  // 标记是否为每日精选/重要任务
  isDailyPlan: boolean;
  
  // 时间管理
  estimatedTime?: number;       // 预估时间 (分钟)
  timeSpent: number;            // 已投入时间 (自动累计，毫秒或分钟)
  
  createdAt: string;
  updatedAt: string;
}
```

### 3.2 专注记录 (FocusLog)

建立与 `Task` 的强关联。

```typescript
interface FocusLog {
  id: string;
  taskId?: string;              // 核心关联：指向具体的 Task ID
  date: string;
  startTime: string;
  endTime: string;
  duration: number;
  
  // 兼容性保留，用于非任务类的临时专注
  tag: string; 
  content?: string;
}
```

---

## 4. 用户交互流程 (UX/UI Flow)

### 4.1 晚间规划 (Evening Routine)

- **场景**：用户结束一天工作，打开"每日总结" -> "明日规划"。
- **界面**：**双栏拖拽布局（默认情况左侧任务池不打开，只有明日计划内容，任务池通过按钮打开，添加任务有两种方式，第一种是任务池添加，第二种是手动添加，手动添加就相当于添加任务，优先级高于任务池）**。
  - **左侧 (任务池)**：显示所有未完成的任务。支持搜索、筛选。
  - **右侧 (明日计划)**：显示已选入明天的任务。
- **交互**：
  - 将左侧任务拖入右侧或选中添加，即完成规划 (`update planDate`)。
  - 右侧支持直接新建任务（快速添加）。
  - 支持上下拖拽排序（确定优先级）。

### 4.2 日间执行 (Daily Execution)

- **场景**：用户开始工作，打开"专注时钟"。
- **界面**：
  - **任务选择器**：默认在正计时模式显示"今日行动"列表。
  - **快速开始**：点击列表中的"播放"按钮，直接以该任务为主题开始专注。
- **交互**：
  - 选中任务 -> 开始计时。
  - 计时结束 -> 自动弹窗记录，关联该任务，累加 `timeSpent`。
  - 任务完成 -> 在列表中勾选完成。

### 4.3 数据统计 (Statistics)

- **场景**：查看报表。
- **新增维度**：
  - **任务时间分布**：每个任务投入了多少时间。
  - **计划完成率**：今日计划的任务 vs 实际完成的任务。

---

## 5. 实施策略 (Implementation Strategy)

### Phase 1: 数据层升级 (Data Layer)

1. 修改 `src/types/index.ts` 定义。
2. 更新 `electron/db.ts` 数据库 Schema。
3. 编写**数据迁移脚本**：
   - 将旧版纯文本 `tomorrowPlan` 转换为标准 `Task` 对象。
   - 确保旧数据不丢失。

### Phase 2: 界面层重构 (UI Refactoring)

1. **每日总结页 (`DailySummary.tsx`)**：
   - 移除纯文本输入框。
   - 实现双栏拖拽组件 (`react-beautiful-dnd` 或 `dnd-kit`)。
2. **专注时钟页 (`FocusTimer.tsx`)**：
   - 改造标签输入框为任务选择下拉/列表。
   - 集成任务状态展示。
3. **任务管理页 (`TaskManager.tsx`)**：
   - 适配新的数据结构展示。

### Phase 3: 逻辑层与测试 (Logic & Testing)

1. 实现隐式状态流转逻辑（开始专注 -> 视为进行中）。
2. 完善 E2E 测试，覆盖"规划-执行-完成"全流程。

---

## 6. 验证计划 (Verification)

- [ ] **单元测试**：`TaskService` 的 CRUD 和状态流转逻辑。
- [ ] **迁移测试**：使用旧版本数据备份进行迁移演练，验证数据完整性。
- [ ] **集成测试**：模拟用户从规划到执行的完整操作路径。
