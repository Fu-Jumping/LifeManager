# 数据模型

适用范围：理解 DB 结构、主数据源和镜像层

最后更新时间：2026-12-28

建议先读：`ARCHITECTURE.md`

## 1. 核心 DB 类型

主要类型位于 `src/types/index.ts`，总入口是 `DBData`，共 26 个集合键（以下为 2026-10-18 权威清单，与 `src/types/index.ts:375-402` 对齐；`?` 标注可缺省键，缺省集合按空处理）：

```ts
export interface DBData {
  tasks: Task[];
  taskOccurrences?: TaskOccurrenceRecord[];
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
  aiChatSessions?: AIChatSession[];
  aiChatMessages?: AIChatMessage[];
  aiActionProposals?: AIActionProposal[];
  aiActionExecutions?: AIActionExecution[];
  aiAssistantProfiles?: AIAssistantProfile[];
  aiExternalToolConfigs?: AIExternalToolConfig[];
  reflectionLetters?: ReflectionLetter[];
  settings?: AppSettings;
}
```

清单构成：24 个数组集合（含 `taskOccurrences`）、1 个日期键对象映射 `journals`、1 个设置对象 `settings`。AI 相关集合共 7 个（`aiMemoryCards` / `aiChatSessions` / `aiChatMessages` / `aiActionProposals` / `aiActionExecutions` / `aiAssistantProfiles` / `aiExternalToolConfigs`），另有周信集合 `reflectionLetters`，它们与 `taskOccurrences`、`progressRecords`、`dailyStats`、`dietFavorites` 一样是可缺省键。

### 1.1 存储形态（SQLite v2，2026-12-25 更新）

主进程持久化引擎为单文件 SQLite（`%APPDATA%/lifemanager/lifemanager.db`，better-sqlite3 驱动，实现位于 `electron/storage/*`；SQLite 打开或迁移失败仅在尚无可用数据库或确认重建时受控处理，若既有 `lifemanager.db` 因锁/只读打开失败则禁止静默退回新建空 `db.json`）。类型结构与 IPC 契约不变，当前 `SCHEMA_VERSION = 2` 共 36 张逻辑表（27 张 v1 核心表 + 6 张 v2 实体表 + 3 张 FTS5 虚拟表，定义见 `electron/storage/schema.ts`）：

- `meta`：元数据键值表，持有 `schema_version` 与迁移审计记录 `migration_from_json`（源 md5、备份文件名、时间戳、应用版本、逐集合计数）。
- `settings_kv`：`settings` 顶层字段逐键一行；`settings` 缺席时表为空、读回 undefined。
- `journals`：唯一的日期键对象映射，以日期为主键一行一篇（`date TEXT PRIMARY KEY, payload`）。
- 24 张实体表（数组集合每集合一张）：统一列为 `seq INTEGER PRIMARY KEY AUTOINCREMENT, ext_id TEXT, date TEXT, status TEXT, type TEXT, payload TEXT NOT NULL`，每张附 `ext_id` 唯一部分索引与 `date` / `status` 普通索引。
- 6 张 v2 实体表与 3 张 FTS5 虚拟表：`user_profile_fields`、`profile_revision_proposals`、`memory_items`、`memory_provenance`、`memory_audit_log`、`agent_pending_runs`，以及 `memory_items_fts`、`fts_records`、`fts_notes`（另含自建幂等表 `agent_committed_idempotency`）。其中 `fts_records` 与 `fts_notes` 通过 `electron/storage/zhSegmenter.ts` 对标题与正文均做预分词写入（索引列 `segmented_title` / `segmented_text`，并保留原始 `title` 展示列）。

关键原则：

- **payload 是记录唯一真源**：每条记录以 JSON 文本整行存储，完整保真；`ext_id / date / status / type` 列由各集合的抽取配置（`COLLECTION_EXTRACTORS`）从 payload 字段路径提取，是派生的信息性索引列，缺字段存 NULL，不参与真源判定，仅服务按日期/状态/类型的查询。
- **外键约束启用**：`SqliteStore.open` 在建表与升级完成后显式执行 `PRAGMA foreign_keys = ON`，保障 `memory_provenance` 等外键级联约束生效。
- **脏表级原子落库**：`SqliteStore.write()`（`electron/storage/sqliteStore.ts`）对各集合序列化行做 SHA-256 摘要比对，仅在单个同步事务内重写发生变更的集合（`DELETE + 批量 INSERT`），未改动集合零 SQL 写入；任一步异常整体回滚。
- **语义微差**：SQLite 路径下 `db:read` 返回的 DBData 恒为 26 键全集（空集合为空数组、`journals` 为 `{}`、`settings` 缺席时为 undefined）；JSON 回退路径下从未写入的可缺省键保持缺席。渲染端 `ensureArray` 补齐使两种形状对页面等价。
- 机器级备份口径：SQLite 保持默认 DELETE journal 模式（不启用 WAL），应用关闭后数据库为单个自洽文件；应用内正式备份支持完整 `.zip` 备份包（`electron/backup/backupService.ts` 通过 `db.backup()` 生成热快照，附带 Notes 工作区、`<userData>/media` 托管媒体 `media/*`、安全偏好与 `manifest.json` SHA-256 摘要）与 `.json` 整库快照。
- 本地软删除与规范化语义：`deletedAt` / `updatedAt` 字段以及 `src/utils/syncFilters.ts`、`src/shared/expandedSyncNormalization.ts`、`src/shared/sleepSanitize.ts` 仅作为本地软删除过滤、回收与字段规范化工具使用（`normalizeDietRecord` 归一化卡路里等非负整数，`normalizeSleepRecord` 与 `sleepImport` 统一通过 `sanitizeSleepMemo` / `sanitizeSleepDurationMinutes` / `sanitizeSleepLatencyForDuration` 清洗睡眠记录；`waterModel` 统一封顶单日 `MAX_WATER_AMOUNT_ML = 20_000` 并抛出 `WaterDailyLimitExceededError`；`habits` 统一要求 `MIN_HABIT_GOAL = 0.01`）。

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
  - 不是独立 source of truth

### 2.2 DailyJournal

```ts
export interface DailyJournal {
  date: string;
  lifeLog: string;
  showInLibrary?: boolean;
  mood?: string;
  starred?: boolean;
  updatedAt?: string;
}
```

注意：

- `journals[date]` 是主数据
- `lifeLog` 是日记正文
- `showInLibrary` 用于控制空日记是否仍显示在日记库中
- `mood` 是日记心情（平静 / 充实 / 开心 / 思考 / 疲惫），只存主数据，不写入 Markdown 正文
- `starred` 是日记库收藏标记
- `updatedAt` 是主数据最后更新时间，日记库右侧统计优先显示该时间

### 2.2.1 Notes 标签侧车

Notes 仍然是纯文件工作区。标签保存在笔记根目录：

`<notes-root>/.lifemanager/note-meta.json`

```json
{
  "version": 1,
  "docs": {
    "相对路径/笔记.md": { "tags": ["学习", "复盘"] }
  }
}
```

- `.lifemanager` 目录不进入文件树
- 重命名、移动、删除笔记时同步迁移或清理标签
- 标签不得写入 Markdown 正文，也不得以 localStorage 作为唯一存储

### 2.2.2 Course 扩展字段

`Course` 新增可选字段：

- `note?: string`：课程备注
- `linkedTaskIds?: string[]`：关联任务 id，最多 3 个

课程调休仍使用既有的 `CourseException`（`type: 'cancel'`），不新增 `skippedWeeks` 字段。

### 2.3 Settings

补充边界说明：

- `DBData.settings` 是本机配置的主要持久化落点（SQLite `settings_kv` 表）
- 云同步退役后，历史遗留的 `sync` 与 `syncMetadata` 键会在 `src/shared/settings.ts` 合并/规范化时被自动剥离，不再持久化
- 在本地完整备份体系中（`src/types/backup.ts`）：
  - `DBData.settings` 随 `lifemanager.db`（或 JSON 快照）一并备份与恢复
  - 额外安全偏好单独打包为 `backup-prefs.json`：`BackupSafeStorePrefs`（`aiWebSearchConfig`、`focusFloatingWindowDisplay`）与 `BackupRendererPrefs`（`dailyJournalTemplate`、`dailyJournalTemplatesV1`、`focusSettings`、`sidebarOrder`、`sidebarOrderVersion`、`sidebarCollapsed`、`notesShowTags`、`customBackgrounds`、`customNoises`）；新版模板主数据源位于 `DBData.settings.dailySummary.journalTemplates`（SQLite `settings_kv`），`dailyJournalTemplatesV1` 仅作旧备份兼容吸收
  - `safeStorage` 加密的 AI 与联网搜索 API Key 永久排除在备份包之外（`secretsExcluded: true`）

`AppSettings` 结构较大，重点分区有：

- `general`
- `companion`
- `schedule`
- `focus`
- `notifications`
- `dailySummary`
- `interface`
- `ai`

### 2.4 AI Memory

- `aiMemoryCards` 为历史兼容记忆集合，仓储入口：`src/repositories/aiMemoryRepository.ts`（类型 `AIMemoryCard`）
- 现行双层画像与记忆条目持久化在 SQLite v2 表 `user_profile_fields` / `memory_items`（`electron/storage/agentMemoryRepository.ts`、`electron/ai/memoryIpc.ts`）

设置既影响 UI，也影响业务行为，比如：

- `schedule.dayStartHour`
- `focus.sounds`
- `focus.display`
- `interface.showSplashScreen`

`focus.display` 是专注时钟的基础显示偏好，保存在 `DBData.settings.focus.display`：

- `clockMode`：专注计时 / 真实时钟 / 双显
- `clockHourCycle`：`24h` 或 `12h`
- `showClockSeconds`：真实时钟是否显示秒数
- `fontFamily`：主时间数字字体风格
- `timeSize`：主时间数字字号档位

悬浮窗版式、任务名显隐和实际宽高不属于 `DBData.settings`；它们由 Electron 本地 store 保存为 `focusFloatingWindow.display`，当前字段为 `layoutPreset`、`showTargetName`、`width` 和 `height`。三档预设只是快捷入口，实际窗口尺寸以 `width / height` 为准（导出完整本地备份时随 `BackupSafeStorePrefs.focusFloatingWindowDisplay` 打包）。

`focus.pomodoro` 整组保存在 `DBData.settings.focus.pomodoro`：

- 字段：`enabled`、`rounds`（1..12）、`shortBreakMinutes`（1..60）、`longBreakMinutes`（0..60，0 跳过）、`sets`（0..12，0 持续循环）、`autoStartNext`
- 默认值与 clamp 统一在 `src/shared/pomodoroSettings.ts` 的 `normalizePomodoroSettings`，供设置合并、表单回填与主进程状态机入口共用
- 整组对象随设置表单一次保存写入 `DBData.settings.focus.pomodoro`，避免产生半配置状态
- 循环运行态只存在于主进程 runtime 内存，不落 `DBData`，不跨应用重启恢复

### 2.5 DietRecord / DietFavorite

- `DietRecord`
  - 当前仍保持 `一餐一条总记录`
  - `name` 是主信息，`icons` 是当前这顿饭的可视化食物集合，支持可选非负整数 `calories`（卡路里，千卡，2026-12-22 补齐以对齐 `diet.create` 与归一化链路）
  - 历史 `icon` 仍兼容读取，避免旧记录失效
- `DietFavorite`
  - 代表全局长期 `常吃列表`
  - 至少包含 `id / name / icons / tags / feeling / createdAt / updatedAt / deletedAt`
  - 当前还包含 `lastUsedAt`，用于按最近使用优先排序
  - 只服务快速填表，不进入饮食统计口径

### 2.6 Agent Memory 软遗忘字段（2026-12-22）

- SQLite `memory_items` 表保持 `SCHEMA_VERSION = 2`，通过幂等 `PRAGMA table_info` 增量追加可空列 `deleted_at TEXT`（兼容既有 2.3.0 二进制与完整 `.zip` 备份恢复）。
- AI 对话内 `memory.forget` 默认执行软遗忘（写 `deleted_at` 与 `invalid_at`、`status = 'invalidated'`）并返回可撤销凭证，聊天内「立即撤销」可原样恢复记忆条目；用户在「记忆与画像」中心手动删除仍为显式硬删。

### 2.7 跨模块聚合、原子写入与日历安全约束（2026-12-25 Batch 1–4）

- **睡眠与饮水聚合唯一真源**：`src/services/wellnessTrends.ts` 统一提供 `dedupeSleepRecordsByDate`、`isNapOnlySleepRecord`、`hasMainNightSleepRecord`、`resolveNetSleepDurationMinutes`、`resolveTotalNapDurationMinutes`、`resolveEffectiveSleepDurationMinutes` 与 `dedupeWaterRecordsByDate`，首页（`homeModel.ts`）、每日总结导出（`dailySummaryExport.ts`）、健康记录（`healthMetrics.ts` / `SleepHealthSection.tsx`）及数据统计（`statisticsMetrics.ts`）共用同一口径。饮水每日目标区间（`MIN_WATER_GOAL_ML = 500`、`MAX_WATER_GOAL_ML = 5000`）与原子调水命令 `setDailyWaterAmount` 收口在 `src/commands/waterModel.ts` 与 `src/commands/wellness.ts`。
- **专注记录主进程原子变更**：桌面环境下 `src/commands/focus.ts` 通过 `window.electronAPI.focusLogMutate`（`focus-log:mutate` IPC → `electron/focusSessionCommandAdapter.ts` `executeFocusLogMutate`）在 `mutateMainDB` 单事务锁内一次性更新 `focusLogs`、`dailyStats`、`tasks`、`progressRecords` 与 `habitRecords`。
- **DST 安全日历天数差**：`src/utils/logicalDate.ts` 导出 `parsePureCalendarDateParts` 与 `diffCalendarDaysUtc`（纯 `Date.UTC` 整天差），供循环任务、甘特图、倒计时（含 `Countdown.repeatYearly` 周年重复）、习惯与统计统一使用。
- **托管图片存储**：桌面端饮食照片等受管文件经 `media:save-managed-file` 写入 `<userData>/media/...`，并随 `electron/backup/backupService.ts` 完整 `.zip` 备份包打包与恢复。

## 3. Source of truth 规则

### 3.1 主进程存储层主数据

以下集合以主进程存储层（SQLite 主路径）为唯一主数据源：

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

这些内容均保存在本地工作区或本机存储中；其中 Notes 工作区与 `.lifemanager/note-meta.json` 会随完整 `.zip` 本地备份包一并打包与恢复。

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
