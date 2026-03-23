# 数据模型

适用范围：理解 DB 结构、主数据源和镜像层

最后更新时间：2026-03-22

建议先读：`ARCHITECTURE.md`

## 1. 核心 DB 类型

主要类型位于 `src/types/index.ts`，总入口是：

```ts
export interface DBData {
  tasks: Task[];
  habits: Habit[];
  habitRecords: HabitRecord[];
  focusLogs: FocusLog[];
  progressRecords?: ProgressRecord[];
  countdowns: Countdown[];
  journals: { [date: string]: DailyJournal };
  dailyStats?: DailyStat[];
  courses: Course[];
  courseExceptions: CourseException[];
  semesters: Semester[];
  weeklyReviews: WeeklyReview[];
  sleepRecords: SleepRecord[];
  dietRecords: DietRecord[];
  waterRecords: DailyWater[];
  settings?: AppSettings;
}
```

## 2. 高频业务模型

### 2.1 Task

关键字段：

- `status`
- `scene`
- `quadrant`
- `dateMode`
- `projectMeta`
- `progressConfig`
- `deletedAt`
- `archived`

与进度型任务相关的字段主要集中在：

- `dateMode: 'progress'`
- `projectMeta`
- `progressConfig`

### 2.2 DailyJournal

```ts
export interface DailyJournal {
  date: string;
  lifeLog: string;
  tomorrowPlan: string;
  showInLibrary?: boolean;
}
```

注意：

- `journals[date]` 是主数据
- `lifeLog` 是日记正文
- `tomorrowPlan` 是明日计划
- `showInLibrary` 用于控制空日记是否仍显示在日记库中

### 2.3 Settings

`AppSettings` 结构较大，重点分区有：

- `general`
- `companion`
- `schedule`
- `focus`
- `notifications`
- `interface`

设置既影响 UI，也影响业务行为，比如：

- `schedule.dayStartHour`
- `focus.sounds`
- `interface.showSplashScreen`

## 3. Source of truth 规则

### 3.1 lowdb 主数据

以下通常以 lowdb 为唯一主数据源：

- tasks
- habits
- focusLogs
- journals
- progressRecords
- settings
- courses
- sleep/diet/water

### 3.2 JournalLibrary 是镜像层

日记库的 Markdown 文件不是独立主数据源。典型规则：

- 主数据：`DBData.journals`
- 镜像：`Documents/LifeManager/Journals/.../*.md`
- `DailySummary` 和 `JournalLibrary` 的回写最终都应回到 `journals`

### 3.3 Notes 是独立文件系统工作区

Notes 不依赖 `DBData` 存储文档正文，而是：

- 使用 `window.notesAPI`
- 在文件系统根目录下组织 Markdown
- 维护自己的目录树与文件操作

## 4. 常见数据链路

### 4.1 页面更新低层数据

页面 -> `src/services/db.ts` -> `window.electronAPI` -> `electron/db.ts`

### 4.2 DailySummary 更新日记

`DailySummary.tsx` -> `src/services/journalLibrary.ts` -> `window.journalLibraryAPI.upsertEntry` -> `electron/journalLibrary.ts` -> `db.data.journals`

### 4.3 Notes 文件操作

`NotesPage` -> `src/services/notes.ts` -> `window.notesAPI` -> `electron/notes.ts` -> 文件系统

## 5. 调试数据问题时的优先检查项

### 5.1 Journal 问题

先确认：

- `src/types/index.ts` 的 `DailyJournal`
- `src/pages/DailySummary.tsx`
- `src/services/journalLibrary.ts`
- `electron/journalLibrary.ts`

### 5.2 Task / Progress 问题

先确认：

- `Task`
- `ProgressRecord`
- `src/services/projectRules.ts`
- `src/services/progressRecords.ts`

### 5.3 Settings / Theme 问题

先确认：

- `AppSettings`
- `ThemeProvider`
- `UserOptionsModalContent`
- `themes.css`
