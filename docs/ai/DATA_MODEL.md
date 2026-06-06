# 数据模型

适用范围：理解 DB 结构、主数据源和镜像层

最后更新时间：2026-06-06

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
  dietFavorites?: DietFavorite[];
  waterRecords: DailyWater[];
  aiMemoryCards?: AIMemoryCard[];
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

补充语义：

- 项目“当前总进度”以 `Task.progressConfig.currentCount` / `Task.timeSpent` 为准
- `progressRecords` 是增量历史记录与本地兼容集合，不等同于当前总进度本身
- 统计页里的热力图、趋势、历史列表可以消费 `progressRecords`，但当前值展示不应只靠它回推

### 2.1.1 `progressRecords` / `dailyStats` 的地位

- `progressRecords`
  - 记录项目增量、补录和专注衍生的历史轨迹
  - 当前仍主要服务于历史回看、统计趋势和兼容迁移
- `dailyStats`
  - 是 `focusLogs` 的派生缓存
  - 不是独立 source of truth，也不进入未来同步真源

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

补充边界说明：

- `DBData.settings` 是持久化落点，但不能把它整体理解成“全部可同步设置”
- 需要继续区分：
  - `userSettings`：跨设备一致的正式偏好
  - `deviceSettings`：只在本机生效的设备配置
- 当前明确属于 `deviceSettings` / 本地侧的典型字段包括：
  - `general.exportPath`
  - `focus.sounds.volume`
  - `interface.*`
  - `sync.serverBaseUrl`
- 当前明确属于 `userSettings` / 可同步偏好的典型字段包括：
  - `schedule.*`
  - `focus.allowManualEntry`
  - `focus.sounds.enabled`
  - `focus.display.*`
  - `notifications.*`
  - `dailySummary.sections.*`
- `userSettings` 的同步语义依赖 `syncMetadata.userSettingsPathUpdatedAt` 与 `syncMetadata.userSettingsPathOperations`
- 因此后续新增设置项时，第一步不是“往 settings 里加字段”，而是先判断它属于 `userSettings` 还是 `deviceSettings`

`AppSettings` 结构较大，重点分区有：

- `general`
- `companion`
- `schedule`
- `focus`
- `notifications`
- `interface`

### 2.4 AI Memory

`aiMemoryCards` 当前作为 AI 助手的已确认记忆集合，主要由 AI 候选确认链路维护：

- 写入入口：`src/commands/aiMemory.ts`
- 仓储入口：`src/repositories/aiMemoryRepository.ts`
- 类型：`AIMemoryCard`

设置既影响 UI，也影响业务行为，比如：

- `schedule.dayStartHour`
- `focus.sounds`
- `focus.display`
- `interface.showSplashScreen`

`focus.display` 是专注时钟的基础显示偏好，属于跨设备 userSettings：

- `clockMode`：专注计时 / 真实时钟 / 双显
- `clockHourCycle`：`24h` 或 `12h`
- `showClockSeconds`：真实时钟是否显示秒数
- `fontFamily`：主时间数字字体风格
- `timeSize`：主时间数字字号档位

悬浮窗版式、任务名显隐和实际宽高不属于 `DBData.settings`，也不进入 userSettings；它们由 Electron 本地 store 保存为 `focusFloatingWindow.display`，当前字段为 `layoutPreset`、`showTargetName`、`width` 和 `height`。三档预设只是快捷入口，实际窗口尺寸以 `width / height` 为准。

### 2.5 DietRecord / DietFavorite

- `DietRecord`
  - 当前仍保持 `一餐一条总记录`
  - `name` 是主信息，`icons` 是当前这顿饭的可视化食物集合
  - 历史 `icon` 仍兼容读取，避免旧记录失效
- `DietFavorite`
  - 代表全局长期 `常吃列表`
  - 至少包含 `id / name / icons / tags / feeling / createdAt / updatedAt / deletedAt`
  - 当前还包含 `lastUsedAt`，用于按最近使用优先排序
  - 只服务快速填表，不进入饮食统计口径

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
- dietFavorites（全局常吃收藏，不参与饮食统计）

### 3.2 JournalLibrary 是镜像层

日记库的 Markdown 文件不是独立主数据源。典型规则：

- 主数据：`DBData.journals`
- 镜像：`Documents/LifeManager/Journals/.../*.md`
- `DailySummary` 和 `JournalLibrary` 的回写最终都应回到 `journals`

### 3.3 Notes 是独立文件系统工作区

同类本地专属内容还包括：

- Notes 工作区根目录
- 本地背景图 / 本地音频素材路径
- 默认导出目录
- 窗口 / 托盘 / 启动页等设备行为偏好
- 专注悬浮窗位置 `focusFloatingWindow.bounds`
- 专注悬浮窗本地显示偏好 `focusFloatingWindow.display`

这些内容即使出现在 `settings`、preload bridge 或本地主进程能力中，也不进入当前跨端第一波同步真源。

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
- `src/commands/taskProgress.ts`
- `src/repositories/progressRepository.ts`
- `src/services/projectRules.ts`
- `src/services/progressRecords.ts`

### 5.3 Settings / Theme 问题

先确认：

- `AppSettings`
- `ThemeProvider`
- `UserOptionsModalContent`
- `themes.css`
