# 周历面板设计方案

## 1. 定位与核心目标

**定位**：以“课程为骨架、任务为血肉”的学习周视图。
**目标**：
1.  **一眼看清**：每日的时间占用（课程 vs 自由时间）。
2.  **区分明确**：视觉上清晰区分固定课程、灵活任务、全天事项。
3.  **灵活排程**：支持任务拖拽、课程临时变动。
4.  **双重适配**：同时满足课程密集型（高中）和自主型（大学）用户。

---

## 2. 界面架构设计

### 2.1 整体布局
采用经典的周视图网格布局，但增强了信息展示密度和交互性。

*   **顶部栏 (Header)**：
    *   周切换器（上周/下周/本周）。
    *   当前学期/周数提示（如“第 5 教学周”）。
    *   每日负载指示器（轻/中/重）。
*   **全天区 (All-Day Row)**：
    *   位于时间轴上方。
    *   显示：全天任务、无具体时间任务（待办）、多日任务。
    *   作为任务的“暂存区”，可从中拖拽任务到具体时间段。
*   **时间轴主视图 (Time Grid)**：
    *   **纵轴**：时间刻度（默认 7:00 - 23:00，可配置）。
    *   **横轴**：周一至周日（列）。
    *   **内容块**：
        *   **课程块**：底色固定，高度对应时长，显示名称+地点。
        *   **任务块**：颜色区分，支持拖拽调整时间/时长。
    *   **辅助线**：当前时间红线，贯穿全周。

### 2.2 视觉规范
*   **课程**：使用柔和的背景色（Pastel colors），无边框或弱边框，强调“固定背景”的感觉。
*   **任务**：使用较强的边框或左侧色条，带阴影，强调“可操作对象”的感觉。
*   **冲突处理**：
    *   不强制禁止重叠。
    *   重叠时，块宽度自动收缩并排显示（如各占 50% 宽度），或层叠显示带透明度。

---

## 3. 数据模型设计 (Schema)

我们将新增 `Course` 和 `Semester` 相关数据结构，并利用现有的 `Task` 结构。

### 3.1 新增：课程 (Course)
```typescript
interface Course {
  id: string;
  name: string;        // 课程名称 (e.g. 高等数学)
  teacher?: string;    // 授课老师
  color: string;       // 课程代表色
  defaultLocation?: string; // 默认教室
  
  // 时间规则列表（支持一门课多个时间段）
  schedule: CourseSchedule[];
  
  semesterId: string;  // 关联学期
}

interface CourseSchedule {
  id: string;
  dayOfWeek: number;   // 1-7 (周一至周日)
  startTime: string;   // HH:mm (e.g. "08:00")
  endTime: string;     // HH:mm (e.g. "09:40")
  location?: string;   // 该时间段的教室（覆盖默认）
  
  // 周期规则
  weekType: 'all' | 'odd' | 'even'; // 每周 | 单周 | 双周
  startWeek: number;   // 开始周 (e.g. 1)
  endWeek: number;     // 结束周 (e.g. 16)
}
```

### 3.2 新增：课程变动 (CourseException)
用于处理“临时取消”、“换教室”等一次性变更。
```typescript
interface CourseException {
  id: string;
  courseId: string;
  originalDate: string; // YYYY-MM-DD 原定上课日期
  
  type: 'cancel' | 'modify'; // 取消 或 修改
  
  // 如果是 modify，则读取以下字段覆盖原规则
  newStartTime?: string;
  newEndTime?: string;
  newLocation?: string;
  reason?: string;      // 备注 (e.g. "老师请假")
}
```

### 3.3 新增：学期 (Semester)
```typescript
interface Semester {
  id: string;
  name: string;         // e.g. "2025-2026 第一学期"
  startDate: string;    // YYYY-MM-DD 学期开始日期（用于计算周数）
  totalWeeks: number;   // 总周数 (e.g. 20)
  isCurrent: boolean;   // 是否为当前学期
}
```

### 3.4 任务 (Task) - 现有扩展
现有的 `Task` 结构已支持 `startTime`, `endTime`, `dateMode`。
*   **有时间任务**：`dateMode='single'` 且有 `startTime` + `endTime` -> 渲染在时间轴。
*   **无时间任务**：`dateMode='single'` 但无具体时间 -> 渲染在全天区。
*   **Deadline**：任务如有 `dueDate`，显示在对应日期的全天区或时间轴底部提示。

---

## 4. 交互逻辑详解

### 4.1 课程管理
*   **创建/编辑**：
    *   表单支持添加多个时间段（例如：周一 1-2 节，周三 3-4 节）。
    *   智能周数选择器（单/双/全选）。
    *   支持“教学楼+教室”双字段输入，提升信息记录精度。
*   **临时变动**：
    *   在周视图中右键点击课程块 -> 菜单选择“本节课取消”或“修改本节课”。
    *   生成一条 `CourseException` 记录，界面上该课程块变灰/打叉或移动位置。

### 4.2 任务排程
*   **拖拽 (Drag & Drop)**：
    *   从全天区拖入时间轴 -> 自动设置 `startTime` 和默认时长（如 30 分钟）。
    *   在时间轴内拖动 -> 修改 `startTime`。
    *   拖动底部边缘 -> 修改 `duration` / `endTime`。
*   **冲突检测**：
    *   拖动时，如果覆盖了课程，显示红色警告边框，但允许放置（“由用户决定”）。

### 4.3 视图逻辑
*   **当前周计算**：
    *   根据 `Semester.startDate`和当前日期，计算当前是“第几周”。
    *   根据单双周规则，过滤不显示的课程。
*   **视觉增强**：
    *   加大课程与任务的显示字号，提升可读性。
    *   非每周（单/双周）课程在块右上角显示对应标签。
*   **每日负载**：
    *   计算公式（示例）：`(课程时长 + 任务时长) / 每日可用时长`。
    *   < 30% 轻，30-70% 中，> 70% 重。

---

## 5. 技术实现建议

### 5.1 组件结构 (React)
```
src/pages/Calendar/
├── components/
│   ├── WeekView/
│   │   ├── TimeGrid.tsx       // 核心网格背景
│   │   ├── CourseBlock.tsx    // 课程渲染
│   │   ├── TaskBlock.tsx      // 任务渲染 (Draggable)
│   │   ├── AllDayRow.tsx      // 全天/待办区
│   │   └── CurrentTimeLine.tsx
│   ├── CalendarHeader.tsx     // 顶部控制栏
│   ├── CourseEditModal.tsx    // 课程编辑弹窗
│   └── SemesterConfigModal.tsx// 学期配置弹窗
├── hooks/
│   ├── useCalendarData.ts     // 聚合 Course + Task + Exception
│   └── useWeekCalculation.ts  // 周数计算逻辑
└── index.tsx                  // 入口
```

### 5.2 关键库
*   **拖拽**：使用 `@hello-pangea/dnd` (项目已安装)。
*   **时间处理**：继续使用 `dayjs`。
*   **布局**：建议使用 CSS Grid 或 Flexbox 手写布局，以便完全控制“课程”与“任务”的重叠与视觉差异，不依赖重型日历库。

### 5.3 数据流
1.  **Read**: `getDB()` 获取所有 `courses`, `exceptions`, `tasks`。
2.  **Filter**: `useCalendarData` 根据当前选中的周，筛选出该周生效的课程（处理单双周）和任务。
3.  **Merge**: 将课程变动应用到课程实例上（例如，如果发现有 cancel 的 exception，则不渲染该课程块）。
4.  **Render**: 传递给 UI 渲染。
