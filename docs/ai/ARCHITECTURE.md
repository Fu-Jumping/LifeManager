# 架构说明

适用范围：理解进程边界、IPC、持久化和页面层关系

最后更新时间：2026-12-29

建议先读：`PROJECT_OVERVIEW.md`

建议后读：`DATA_MODEL.md`、`FEATURE_MAP.md`

## 1. 执行模型

LifeManager 是纯本地桌面端 Electron 应用，采用标准 Electron 三层结构（云同步服务端与客户端同步链路已退役）：

1. 主进程：`electron/main.ts`
2. 预加载：`electron/preload.ts`
3. 渲染进程：`src/*`

## 2. 主进程职责

`electron/main.ts` 负责：

- 创建主窗口（基准最小尺寸 `960×680`，默认 `1200×800`，按主屏 `workAreaSize` 动态夹紧）
- 注册窗口控制 IPC（含 `assertMainWindowSender` + `isMainFrame` 发件人校验与 `windowNavigationGuard.ts` 辅助窗锁定）
- 注册更新相关事件
- 注册媒体授权（临时单文件会话白名单、打包态 `file://` 与 `null` Origin 的 `Access-Control-Allow-Origin` + `Vary: Origin` 响应头）与托管图片保存（`media:save-managed-file` 至 `<userData>/media`）能力
- 注册总结图导出引擎（`electron/export/summaryExportService.ts` + `exportArtifactRegistry.ts`）、导出目录校验（`dialog:validate-export-dir`）与成果白名单打开/定位 IPC（`ai:open-export-artifact` / `ai:reveal-export-artifact`）
- 注册 AI Agent 运行时与 provider 校验相关 IPC
- 注册外部桌面 AI 回环桥接、MCP/CLI 与独立 `allowExport` 导图权限通道
- 注册专注会话运行态、专注原子写入（`focus-log:mutate`）与专注悬浮窗 IPC
- 注册本地完整备份与恢复 IPC（`backup:*`）
- 初始化 DB
- 连接 Notes 和 JournalLibrary handler

相关文件：

- `electron/main.ts`
- `electron/db.ts`
- `electron/saveImage.ts`
- `electron/export/summaryExportService.ts`
- `electron/export/exportArtifactRegistry.ts`
- `electron/notes.ts`
- `electron/journalLibrary.ts`
- `electron/backup/zipArchive.ts`
- `electron/backup/backupService.ts`
- `electron/focusSessionRuntime.ts`
- `electron/focusSessionCommandAdapter.ts`
- `electron/focusFloatingWindow.ts`

## 3. 预加载职责

`electron/preload.ts` 通过 `contextBridge` 向渲染进程暴露三类 API：

### 3.1 `window.electronAPI`

主要负责：

- `dbRead`
- `dbUpdate`
- `dbReplaceAll`
- `dbClearAll`
- `focusLogMutate`（`focus-log:mutate`，主进程单事务原子增删改专注记录及衍生汇总）
- 本地备份与恢复：`backupExportPackage`（`backup:export-package`）、`backupExportJson`（`backup:export-json`）、`backupPickAndInspect`（`backup:pick-and-inspect`）、`backupRestorePackage`（`backup:restore-package`）
- `ai:agent-run` / `ai:agent-resume` / `ai:agent-reject` / `ai:validate-connection` / `ai:discover-models`
- 窗口控制
- 专注会话与专注悬浮窗控制
- 更新相关事件
- 媒体选择、授权、保存图片、导出目录实时校验（`dialog:validate-export-dir`）、AI 导出成果白名单打开/定位（`aiOpenExportArtifact` / `aiRevealExportArtifact`）与托管媒体保存（`media:save-managed-file`）
- 外部桌面 AI 桥接策略管理（`externalAgentUpdateClientPolicy` 支持正交 `allowExport` 开关）

### 3.4 `window.summaryExportInternal`（仅限 `summary-export=1` 隐藏导图窗）

`electron/preload.ts` 对 URL 携带 `?summary-export=1` 的独立隐藏沙箱窗采用最小权限暴露，不注入 `electronAPI` / `notesAPI` / `journalLibraryAPI`，仅暴露 `window.summaryExportInternal`（`getJobPayload` / `submitResult` / `submitError`），并由 `electron/ipcSenderGuard.ts` 的 `assertSummaryExportWindowSender` 强校验顶层帧与辅助窗注册身份。

### 3.2 `window.notesAPI`

主要负责：

- 读取目录树
- 读写 Markdown 文件
- 新建 / 重命名 / 删除 / 移动
- 导入 Markdown
- 设置或打开根目录
- 导出 PDF
- 搜索

### 3.3 `window.journalLibraryAPI`

主要负责：

- 读取日记树
- 读写日记镜像文件
- 搜索
- 打开根目录 / 定位文件
- 通过 `upsertEntry` 回写 `journals`

## 4. 渲染进程层次

### 4.1 页面层

主要页面位于 `src/pages/*`，由 `src/App.tsx` 调度。

### 4.2 服务层

`src/services/*` 负责连接页面和桥接 API，例如：

- `db.ts`
- `notes.ts`
- `journalLibrary.ts`
- `focusService.ts`
- `projectRules.ts`
- `projectCollections.ts`

当前正式业务写入越来越多地收口到：

- `src/commands/*`
- `src/repositories/*`

例如：

- `src/commands/tasks.ts`
- `src/commands/taskProgress.ts`
- `src/commands/focus.ts`

而 `src/services/*` 里仍会保留一部分：

- 兼容 wrapper
- 纯 helper / 派生逻辑
- 页面或模块级 orchestration

本地软删除过滤与数据规范化工具保留在 `src/utils/syncFilters.ts` 与 `src/shared/expandedSyncNormalization.ts`（基于本地 `deletedAt` / `updatedAt` 字段，不涉及云同步）。

### 4.3 组件层

`src/components/*` 提供跨页面复用 UI，复杂页面也会在 `src/pages/<Feature>/components/*` 内维护局部组件。

## 5. 数据流

### 5.1 通用数据流（主进程存储层）

典型路径：

1. 页面从 `src/services/db.ts` 读取或更新数据
2. `services/db.ts` 调用 `window.electronAPI`
3. 主进程 `electron/db.ts` 经统一存储句柄（`{ data, write }`）写入存储层：当前主路径是单文件 SQLite 数据库（`electron/storage/sqliteStore.ts`，落点 `%APPDATA%/lifemanager/lifemanager.db`）；SQLite 打开或迁移失败时回退 legacy JSON 路径（lowdb，`db.json`），详见 5.7
4. 渲染进程通过自定义事件刷新本地状态

补充约束：

- 主进程 `db:update` 写入后会通过 `db:updated` 把 `{ key, value }` 广播给其它 renderer window；发起窗口仍由 `src/services/db.ts` 本地派发 `DB_UPDATED_EVENT`；整库恢复/外部批次提交调用 `broadcastAllDBCollections` 逐集合广播后同步补发 `{ key: 'all', value: null }`，覆盖集合级与全量级两类监听；`summary-export=1` 隐藏导图窗在 `resolveWindowRoleForDb` 中被显式排除广播。
- 这个跨窗口广播目前用于独立专注悬浮窗实时响应主窗口里的 `settings` 变更，不能替代 command 层 source of truth。

### 5.2 Notes 文件系统流

典型路径：

1. `src/pages/Notes/index.tsx`
2. `src/services/notes.ts`
3. `window.notesAPI`
4. `electron/notes.ts`
5. 文件系统工作区

### 5.3 JournalLibrary 镜像流

典型路径：

1. `DailySummary` 或 `JournalLibraryWorkspace`
2. `src/services/journalLibrary.ts`
3. `window.journalLibraryAPI`
4. `electron/journalLibrary.ts`
5. 存储层 `journals`（SQLite `journals` 表）与 Markdown 镜像同步

### 5.4 本地备份与恢复流

本地完整备份与恢复覆盖 SQLite 主库、Notes 工作区及安全偏好，同时严格隔离加密密钥：

1. UI 入口位于 `src/components/UserOptionsModalContent.tsx` 与 `src/components/settings/UserOptionsDataTab.tsx`
2. 类型定义在 `src/types/backup.ts`，预加载桥接 `electron/preload.ts` 与 `src/global.d.ts` 暴露 4 个 IPC 通道：
   - `backup:export-package`（导出 `.zip` 完整备份包）
   - `backup:export-json`（导出 `.json` 整库快照）
   - `backup:pick-and-inspect`（选择文件并校验元数据/摘要）
   - `backup:restore-package`（执行强制应急备份并恢复）
3. 归档底层 `electron/backup/zipArchive.ts` 提供零依赖 PKZIP 2.0 读写（基于 `node:zlib`，支持 STORED/DEFLATE、UTF-8 文件名、Zip-Slip 路径校验、CRC32 与资源上限防护）
4. 业务编排 `electron/backup/backupService.ts`：
   - 导出 `.zip` 时通过 `db.backup()` 截取 SQLite v2 在线热快照 `lifemanager.db`（设 `journal_mode = DELETE` 并过期挂起的 `agent_pending_runs`；JSON 回退模式写 `db-snapshot.json`），打包 Notes 工作区与 `.lifemanager/note-meta.json`、`<userData>/media` 托管媒体文件（`media/*`）、安全 `electron-store` 与渲染层 `localStorage` 偏好（`backup-prefs.json`），并写入含逐项 SHA-256 摘要的 `manifest.json`（`secretsExcluded: true`）
   - 恢复前强制在 `<userData>/backups/pre-restore-*.zip` 生成应急备份；校验 `manifest.json`、SHA-256 与同源 27 张核心业务表清单 `REQUIRED_SQLITE_SWAP_TABLES`（抽离于 `electron/storage/schema.ts`，由 `backupService.ts` 与 `db.ts` 共用）后，逐段校验 `notes/` 与 `media/` 目标路径不含符号链接或目录联接（即使目标文件已存在），通过 `swapMainSqliteFile`（`electron/db.ts`）原子替换主库（或回退写回 JSON 快照）、恢复 Notes（若 `.zip` 的 `manifest.notesIncluded === false` 或不含任何 `notes/` 条目，则保留本机现有笔记与 `.lifemanager/note-meta.json` 不删除并在预检警告及确认框明确提示）、`<userData>/media` 与安全偏好、清理 `electron-store` 中的 `focusSession.recoveryDraft` 与 `focusLock.earlyExitLog`、调用 `reconcileJournalLibraryMirror` 对账日记库镜像，并触发 FTS5 索引重建（`syncFtsAfterRestore`）
   - `db:clear-all` 调用 `clearManagedMediaDir({ keepSettings })` 时，若保留设置则仅吊销 `<userData>/media` 目录内的会话与持久化媒体授权，保留外部自定义背景/白噪音授权；当 `settings.schedule.dayStartHour` 发生变化时，主进程联动刷新 `tasks` 全文搜索索引日期
   - 0 字节 SQLite 主库在无 `db.json` 场景下与损坏库保持一致：禁止静默回退创建空白 `db.json`，并创建新空库与提示恢复指引
5. `safeStorage` 加密的 AI 与联网搜索 API Key（`electron/ai/secretStore.ts`）永远不写入备份包，恢复后提示用户重新核对/填写密钥（`apiKeysExcludedNotice: true`）

### 5.5 AI 对话与 Agent 运行时流

典型路径（2026-12-24 Wave 3 单轨收口后）：

1. `src/pages/AIAssistant/index.tsx` 经 `useAIChatSessionStore` / `useAgentTurnRunner` / `useAgentApprovalAndUndo` 发起对话与审批
2. `src/services/aiAgentBridge.ts` 调用 `window.electronAPI` 的 Agent IPC（`ai:agent-run` / `ai:agent-resume` / `ai:agent-reject`）与记忆 IPC
3. 主进程 `electron/ai/agentIpc.ts` 与 `electron/ai/agentRuntimeService.ts` 负责原生工具调用、风险分级（Tier A/B/C）、OCC 版本防撞校验与可撤销凭证生成
4. 跨进程接口契约统一收口在 `src/types/electronApi.ts`、`src/types/aiAgent.ts` 与 `src/shared/ai/reflectionContract.ts`

### 5.6 专注会话与悬浮窗流

典型路径：

1. `src/pages/FocusTimer.tsx` 或 `src/focus-floating/FocusFloatingWindowApp.tsx` 调用 `window.electronAPI.focusSession*`；历史专注记录的增删改恢复优先经 `src/commands/focus.ts` 调用主进程原子通道 `focus-log:mutate`（`electron/focusSessionCommandAdapter.ts` `executeFocusLogMutate`，在 `mutateMainDB` 单事务写锁内一次性同步更新 `focusLogs`、`dailyStats`、`tasks`、`progressRecords` 与 `habitRecords`，杜绝多进程交错覆写）
2. `electron/preload.ts` 将 start/pause/resume/stop/getSnapshot/subscribe 暴露给 renderer
3. `electron/main.ts` 把 IPC 转发给 `electron/focusSessionRuntime.ts`
4. `focusSessionRuntime` 负责 tick、暂停恢复、完成只触发一次、状态 snapshot 广播
5. 保存专注记录时，runtime 通过 `electron/focusSessionCommandAdapter.ts` 复用 `src/commands/focus.ts`
6. `src/pages/focus-timer/focusDisplaySettings.ts` 把 session snapshot 与 `settings.focus.display` 组合为主时间、副时间和状态文案
7. `electron/focusFloatingWindow.ts` 负责置顶小窗创建、隐藏、位置保存、三档预设与自定义宽高同步、全屏隐藏/恢复和返回主窗口
8. 悬浮窗本地显示偏好通过 `focus-floating:get-display-settings` / `focus-floating:update-display-settings` IPC 与 `focusFloatingWindow.display` 设备本地 store 读写

约束：

- 专注会话运行态的唯一 source of truth 是主进程 runtime，renderer 不再自行维护 interval 或直接保存 focus log。
- 主页面和悬浮窗都订阅 `focus-session:snapshot`，UI 状态来自同一份 `FocusSessionSnapshot`。
- 基础显示偏好属于 `settings.focus.display`，保存于 `DBData.settings`；普通主卡、全屏沉浸窗和悬浮窗必须消费同一显示计算结果。
- `FocusSessionSnapshot` 不承载字体、真实时钟、秒数、字号或悬浮窗版式等 UI 偏好，避免 runtime 混入 renderer 显示策略。
- 悬浮窗位置和悬浮窗本地显示偏好属于设备本地偏好，由 `electron-store` 保存，键为 `focusFloatingWindow.bounds` 和 `focusFloatingWindow.display`（其中 `focusFloatingWindow.display` 随安全 `electron-store` 偏好纳入本地完整备份）。
- `focusFloatingWindow.display` 包含 `layoutPreset / showTargetName / width / height`；三档预设为 `compact 220x96`、`standard 260x128`、`bar 320x72`，切换预设时会重置实际宽高。
- 悬浮窗宽高范围限制为 `220..420` 与 `72..220`，主进程按实际尺寸重新约束 bounds；renderer 由实际尺寸推导 `bar / stack / standard` 响应式布局。
- 悬浮窗窗口本体使用非透明、非白色背景、`roundedCorners:true` 与 `thickFrame:true`，让 Windows 原生窗口边缘和四角负责真实 resize 命中；入口层和 renderer 层必须保证 `html / body / #root / main` 使用同源 chrome 背景并填满视口，不自绘第二套固定外框、白边或描线。renderer 使用整卡 `-webkit-app-region: drag` 交给 Electron 原生拖动，按钮区 `no-drag`；renderer 不再渲染贴边 resize 热区，也不在 `pointermove` 中高频调用窗口 move/resize IPC。
- 主窗口全屏沉浸时，悬浮窗由主进程隐藏；退出全屏后按用户本轮打开状态恢复。

### 5.7 存储引擎与首启迁移

主进程业务数据库的持久化引擎与迁移规则（实施计划见 `docs/plans/2026-10-18-storage-sqlite-migration-plan.md`，实现位于 `electron/storage/*`）：

- 存储引擎：单文件 SQLite 数据库（better-sqlite3 驱动，落点 `%APPDATA%/lifemanager/lifemanager.db`）。业务真源仍是内存 `DBData` 快照与 IPC「整库快照进出」契约；SQLite 中每条记录的真源是其 `payload` JSON 文本列，`ext_id / date / status / type` 只是派生的信息性索引列。打开库时启用 `busy_timeout = 5000`、`journal_mode = DELETE` 与 `PRAGMA foreign_keys = ON`。表结构与集合映射见 `DATA_MODEL.md`「存储形态」。
- 脏表级原子写入：`SqliteStore.write()`（`electron/storage/sqliteStore.ts`）按表对序列化行做 SHA-256 摘要比对，仅在单个同步事务内重写发生变更的集合（`DELETE + 批量 INSERT`），未改动集合零 SQL 写入。
- FTS5 中文全文检索：`electron/storage/schema.ts` 与 `electron/storage/ftsIndexRepository.ts` 维护 `fts_records` 与 `fts_notes` 虚拟表，通过 `electron/storage/zhSegmenter.ts` 对正文及标题同时进行预分词写入（标题索引列为 `segmented_title`，同时保留原始展示列 `title`）；`setupDB` 完成迁移与过期清理后自动同步 `fts_records`，`journalLibrary` 亦在 `runSerializedDBWrite` 锁内通过 `getSharedFtsIndexRepository` 同步。
- 兼容壳：`electron/db.ts` 的 `getMainDB()` 返回与 lowdb 句柄结构兼容的 `{ data, write }`（`electron/storage/sqliteStore.ts` 的 `StoreHandle`），`main.ts` / `journalLibrary.ts` / `focusSessionCommandAdapter.ts` 等旁路消费方零改动。
- backend 选择（`setupDB` 三分支）：
  1. `lifemanager.db` 存在 → 直接打开；若因文件锁占用、只读或权限拒绝打开失败（`T03-01`），**严禁**静默回退到新建空 `db.json`，改为弹出系统提示对话框（提供重试或定位数据目录）阻止双写分裂；确认损坏时归档为 `lifemanager.db.corrupt-<时间戳>` 后再按恢复优先级重建。
  2. 仅 `db.json` 存在 → 首启自动迁移（`electron/storage/jsonMigrator.ts`）。
  3. 都不存在（全新安装）→ 新建库并种入 26 键空库 + 三个 starter habits（对齐旧 JSON 路径的初始数据）。
- 首启自动迁移：只认 `db.json` 本体（目录内 `db.json.import-backup-*` 旧快照与仓库内评测快照一律不作为迁移基线）；迁移前复制备份 `db.json.pre-sqlite-<时间戳>` 并写同名 `.md5`；单事务写库后做「内存比对 + 重连读回比对」双层校验，通过后删除原 `db.json`（其逐字节备份即唯一备份）；任一步失败删除半成品库并回退 JSON 路径，全程幂等（已有可用库时直接跳过，不重复导入）。
- 备份口径：SQLite 显式保持默认 DELETE journal 模式（不启用 WAL），保证「应用关闭后数据库就是单个自洽文件」——机器级备份与评测备份可复制 `lifemanager.db` 单文件并比对 md5；应用内正式导出支持完整 `.zip` 备份包（`backup:export-package`，含 `db.backup()` 热快照 + Notes 工作区 + 安全偏好 + `manifest.json`）与 `.json` 整库快照（`backup:export-json`）。

### 5.8 共享总结聚合层与独立隐藏窗导图流（2026-12-29 新增）

每日/每周/每月/区间总结长图导出与内外部 AI 导图共用统一聚合层与主进程安全导图引擎：

1. **纯 TS 共享聚合层（唯一统计口径真源）**：`src/shared/summaryAggregation/*`（`daily.ts` / `weekly.ts` / `monthly.ts` / `range.ts` / `periodCore.ts` / `projectMetrics.ts` / `windowRules.ts` / `dailyQuote.ts` / `types.ts`），零 React / DOM / Electron / Node 依赖，供 `DailySummary`、`Statistics`、`WeeklyReviewModal`、内部/外部 AI 工具 `summary.get_export_payload` 与主进程 `summaryExportService` 100% 同源消费。
2. **主进程共享导图引擎与隔离隐藏窗**：
   - `electron/export/summaryExportService.ts` 维护单通道串行队列（同一时刻最多 1 个渲染任务），创建无 `parent`、开启 `sandbox: true` / `contextIsolation: true` / `paintWhenInitiallyHidden: true`、强锁 `setZoomFactor(1)` 的隐藏 `BrowserWindow` 加载 `?summary-export=1&jobId=...`（`src/pages/SummaryExport/SummaryExportApp.tsx`，经 `src/main.tsx` `React.lazy` 分流且 `public/lm-boot.js` 直接跳过开屏与启动 `dbRead`）。
   - 主进程预先收集本地餐食/日记图片路径经 `mediaAccess.ts` 单次预授权，并显式注入 `{ theme, colorMode }` 快照；`local-only` 隐私模式下通过主进程载荷剥离 + 渲染层剥离 + `webRequest.onBeforeRequest` 三道防线阻断一切外网图片请求。
   - 渲染侧复用 `src/utils/exportCapture.ts`（`html2canvas` 内容驱动高度 + 破图/去外链克隆后重测高度 + `16,384px / 36MP` 自动降采样）捕获 PNG 并生成 `≤ 320px / ≤ 48 KiB` 缩略图回传；主进程校验 PNG 魔数与非全黑像素后，经 `electron/saveImage.ts`（`validateExportDirectory` + 临时文件 `datasync` + 硬链原子递增 `(2)` 防覆盖，绝不接受用户任意 `outputPath`）落盘，并登记至 `electron/export/exportArtifactRegistry.ts`（内存 LRU + `<userData>/export-artifacts-registry.json`）。
   - **生命周期与无头降级**：`window-all-closed` 排除活跃导图任务与托盘/无头态绝不误退应用；`before-quit` 强制调用 `cleanupAllExportWindows()`；`headlessLifecycle.isBusy` 纳入 `summaryExportService.hasActiveJob()`；常规隐藏窗失败时自动尝试 `offscreen: true` 软渲染重试 1 次，无头仍不可用时诚实返回同口径 JSON + 自包含 SVG 摘要（`degraded: true`，绝不伪造 PNG 路径）。
3. **内外部 AI 导图权限与安全打开**：
   - 内部 AI 经 `electron/ai/tools/summaryTools.ts`（Core 44 工具）按规则动态分流 Tier A（已配有效 `exportPath` + 非无痕 + 开启自动低风险写）与 Tier B（审批卡），结果在聊天流展示 `src/components/AIAssistant/ExportArtifactCard.tsx`，打开图片/所在文件夹走 `artifactId` 白名单 IPC（`ai:open-export-artifact` / `ai:reveal-export-artifact`）并受专注离屏锁屏门禁约束；撤销令牌 `ExportImageDeleteUndoToken` 严检路径沙箱、非软链、`.png` 与 SHA-256 指纹后仅删本次新建文件。
   - 外部桌面 AI 经独立正交布尔权限 `BridgeClientPolicy.allowExport`（默认关闭）授权，由 `leaseManager` 专属导出分支执行，不签发写租约、不进入观战锁、仅在聚合读库瞬间持共享读锁，并将模板/范围/路径/字节数/SHA-256 写入 `bridge-audit.json`。

## 6. 当前关键边界

### 6.1 Source of truth

- `DBData.journals` 是日记主数据
- Journal Markdown 文件是镜像层
- Notes 文件系统是独立工作区
- 专注会话运行态是主进程 `focusSessionRuntime`，专注记录持久化仍落回主进程存储层（SQLite 主路径）并复用 `src/commands/focus.ts`
- 总结图全口径统计、导出窗口判定与每日金句算法的唯一真源是 `src/shared/summaryAggregation/*`；导出目录校验与原子防覆盖写盘真源是 `electron/saveImage.ts`；导出成果白名单与指纹撤销真源是 `electron/export/exportArtifactRegistry.ts`

### 6.2 页面复用边界

- `NotesPage` 与 `JournalLibraryWorkspace` 共享部分 UI 组件与布局心智
- 但 Notes 与 Journal 数据源、可执行操作、权限边界不同

### 6.3 主题系统边界

- React 层主题由 `ThemeProvider` / `ThemeContext` 管理
- 样式变量主要落在 `src/styles/themes.css`
- 页面与组件再通过 CSS 变量消费

### 6.4 本地备份、安全边界与跨域计算真源

- 云同步客户端与同步服务端已退役，桌面端运行与备份恢复均纯本地完成，不连接外部同步服务端
- 本地完整备份包（`.zip`）涵盖 SQLite 主库热快照、Notes 工作区（含 `.lifemanager/note-meta.json`）、`<userData>/media` 托管媒体文件（`media/*`）以及安全偏好（`backup-prefs.json`），并通过 `manifest.json` 的逐文件 SHA-256 校验完整性
- `safeStorage` 加密存储的 AI 接口密钥与联网搜索密钥（`electron/ai/secretStore.ts`）严格排除在任何备份导出之外（`secretsExcluded: true`、`apiKeysExcludedNotice: true`）
- `src/utils/syncFilters.ts`、`src/shared/expandedSyncNormalization.ts`、`deletedAt` 与 `updatedAt` 仅承担本地软删除过滤、回收与记录规范化职责
- 纯公历日期差真源：`src/utils/logicalDate.ts` 导出 `parsePureCalendarDateParts` 与 `diffCalendarDaysUtc`（基于 `Date.UTC` 精确整天差），全站任务循环、甘特、倒计时、习惯与统计统一消费，消除夏令时 23h/25h 偏移
- 睡眠与饮水聚合唯一真源：`src/services/wellnessTrends.ts` 统一提供 `dedupeSleepRecordsByDate`、`isNapOnlySleepRecord`、`resolveNetSleepDurationMinutes`、`resolveTotalNapDurationMinutes`、`resolveEffectiveSleepDurationMinutes` 与 `dedupeWaterRecordsByDate`，首页、每日总结导出、健康记录顶部/左栏/洞察与统计页全部对齐该口径；饮水目标区间（`MIN_WATER_GOAL_ML = 500`、`MAX_WATER_GOAL_ML = 5000`）与原子调水命令 `setDailyWaterAmount` 收口在 `src/commands/waterModel.ts` / `src/commands/wellness.ts`
- XSS 与富文本安全边界：`src/utils/htmlSanitize.ts` 对 Notes Markdown 编辑态（`NotesEditableMdxSurface.tsx`）、只读阅读与导出态（`MarkdownReadRenderer.tsx`）以及 Mermaid SVG（`ChatMermaidBlock.tsx`）执行统一白名单 HTML/属性/协议净化
- 媒体与托管文件边界：`media:save-managed-file` 将桌面端饮食照片等受管媒体写入 `<userData>/media`；`electron/mediaAccess.ts` 对自动预授权仅授单文件内存会话白名单（不自动永久写入整父目录或自动放行 SVG），拒收 Windows NTFS 备用数据流（盘符后 `:`），授权文件采用 POSIX `0o600` 权限落盘。
- 2026-12-30 全仓安全、生命周期与 macOS 签名加固：
  - 开发态门禁真源：`electron/shared/devServerUrl.ts`（仅未打包态且回环地址才允许 `VITE_DEV_SERVER_URL`），覆盖主进程窗口、导航守卫、笔记导出、总结导出与 `mediaAccess.ts`；
  - 专注锁定与备份恢复原子性：`swapMainSqliteFile` 与外部批次撤销在离屏/防分心锁期间均拒止；`backup:restore-package` 通过 `onBeforeDestructiveApply` 延后中止活跃专注；`focus-session:*` 仅在破坏性 `restore` 期间阻断，导出期间保持延后暂存契约；`onSqliteReopened` 专用于失败回滚重开原库时刷新缓存而不误触切换广播；
  - 外部桥接与凭据加固：`/v1/focus-lock/ping` 无鉴权探针 + 桌面端身份头核验 + 首次配对扩展 Origin 绑定；MCP SSE 全局 16 / 单客户端 4 连接与 30 分钟 TTL 上限；全入口 SQLite 打开强制 `trusted_schema = OFF` 并拦截备份库触发器/视图；`scopedTokens` 改存加盐 SHA-256 哈希，`lmfg_` 配对码走 `safeStorage` 加密；
  - 跨通道契约真源：`src/shared/recurringOccurrenceReconcile.ts` 统一界面与 AI 的周期任务单日实例对账；`external/riskEngine.ts` 将外部通道修改 AI 权限/外发开关升格为 `R3`；
  - macOS 双模式打包与自动更新：`package.json` 移除 `mac.identity: null`，补齐 `build/entitlements.mac.plist`、`build/icon.icns`、`build/tray-mac*.png`、`dmg` + `zip` 目标、ASCII 含架构名 `artifactName`（Windows 统一 `Qingzhu-Setup-${version}.${ext}`）及 `signIgnore`；`.github/workflows/{build-macos-adhoc,release}.yml` 在无苹果证书时使用有效 ad-hoc 签名（`identity=-`, `hardenedRuntime=false`），有证书时切正式签名与公证，并强制执行 `codesign --verify --deep --strict` 与原生架构校验。
- 2026-12-30 外部 AI 协作子系统 51 项深度加固：
  - 状态脱敏与鉴权发现真源：抽取 `electron/external/statusRedaction.ts` 由 `GET /v1/status` 与 `lifemanager://status/bridge` 共用；历史明文 `scopedTokens` 水合即刻持久化哈希并归一化自定义 `clientId`；HTTP `/v1/batch/*` 阻断空 `allowedGroups`；`bridgeServer` 补齐 `startPromise` 去重、`stop()` 中断 `listenOnPort`、`res.headersSent` 守卫与 `408` 响应刷新；`discovery.ts` 与 `atomicFile.ts` 改用 `wx` 独占创建与 `rename` 前 `0o600`；`headlessLifecycle` 修复同步抛错/拒绝导致的 `promotingPromise` 泄漏与空闲定时器丢失；
  - 写租约、撤销与快照安全：防分心锁下允许当前未提交活跃写租约回滚而继续拦截历史撤销；`JOURNAL_RECONCILE_FAILED` 保留并重排暂存专注记录；无快照撤销备份 `.lifemanager/trash/<trashId>` 与 `.lifemanager/undo-snapshots/*`；损坏快照/清单拒止恢复，全链路防目录软链/联接逃逸，保留空目录；暂存回滚副本迁至私有 `.restore-staging`（`0o700`/`0o600`）；`auditStore` 先写盘再更新内存、增原子 `updateBatchRecord`、脱敏错误摘要并清除已撤销 `undoToken`；`focusDeferralTray` 返回精确 `flushedItems` 并修复等待/排空竞态；
  - MCP、CLI、预演与主进程接线：`mcpServer` 仅固化客户端显式 `initialize` 缩窄头，实时放行 Hub 权限升级并补齐会话空闲 TTL 惰性过期与 SSE 同步清理；`mcpStdioProxy` 修复只读下划线工具重连、`--allow-export` 全链路透传、`X-LM-Request-Id` 净化、`SIGINT`/`SIGTERM` 与非 Windows `SIGKILL` 清理；`riskEngine` 统一归一化工具名并把敏感设置/`focus.lock`/`externalFocusDeferralPolicy` 升格 `R3`；`dryRunPlanner` 在禁读本地记录时同时脱敏 `before`/`after`/摘要并注册 `summaryTools` 与 `checkFocusLockGate`；外部 `focus.stop` 透传 `externalBatchId` 避免自延后；`generate-client-config` 先校验后签发令牌；`onRestored` 发送 `notes:changed { forceReload: true }`；
  - 渲染端观战与同步：回执撤销冲突弹窗提升至顶层并保留在途回执；`dirtySources` 支持实例级 `ownerToken` 避免卸载死锁；Hub 与状态面板用单调推送序号防止陈旧快照覆盖实时租约；`JournalLibrary` 在 `onChanged` 同步文件版本并在 `'all'` 刷新时接受回滚时间戳；`Notes` 与 `JournalLibrary` 监听观战锁并去重提示。

### 6.5 本地专属能力边界

- `window.notesAPI` 对应本地文件系统工作区，其 Markdown 文件与 `.lifemanager/note-meta.json` 随完整 `.zip` 本地备份打包与恢复
- `window.electronAPI.selectMedia / authorizeMediaPaths / getPathForFile` 对应本地桌面文件能力
- `JournalLibrary` 仍然是 `journals` 的本地镜像桥，恢复后通过 `reconcileJournalLibraryMirror` 对账，不是独立主数据源
- 本地媒体素材（除写入 `<userData>/media` 的托管附件外）、窗口大小/位置（`focusFloatingWindow.bounds`）与加密密钥继续保持设备本机状态
