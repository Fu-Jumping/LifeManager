# 架构说明

适用范围：理解进程边界、IPC、持久化和页面层关系

最后更新时间：2026-12-11

建议先读：`PROJECT_OVERVIEW.md`

建议后读：`DATA_MODEL.md`、`FEATURE_MAP.md`

## 1. 执行模型

LifeManager 是纯本地桌面端 Electron 应用，采用标准 Electron 三层结构（云同步服务端与客户端同步链路已退役）：

1. 主进程：`electron/main.ts`
2. 预加载：`electron/preload.ts`
3. 渲染进程：`src/*`

## 2. 主进程职责

`electron/main.ts` 负责：

- 创建主窗口
- 注册窗口控制 IPC
- 注册更新相关事件
- 注册媒体授权与图片保存相关能力
- 注册 AI 解析与 provider 校验相关 IPC
- 注册专注会话运行态与专注悬浮窗 IPC
- 注册本地完整备份与恢复 IPC（`backup:*`）
- 初始化 DB
- 连接 Notes 和 JournalLibrary handler

相关文件：

- `electron/main.ts`
- `electron/db.ts`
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
- 本地备份与恢复：`backupExportPackage`（`backup:export-package`）、`backupExportJson`（`backup:export-json`）、`backupPickAndInspect`（`backup:pick-and-inspect`）、`backupRestorePackage`（`backup:restore-package`）
- `ai:parse-input`
- `ai:validate-connection`
- `ai:discover-models`
- 窗口控制
- 专注会话与专注悬浮窗控制
- 更新相关事件
- 媒体选择、授权、保存图片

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

- 主进程 `db:update` 写入后会通过 `db:updated` 把 `{ key, value }` 广播给其它 renderer window；发起窗口仍由 `src/services/db.ts` 本地派发 `DB_UPDATED_EVENT`。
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
   - 导出 `.zip` 时通过 `db.backup()` 截取 SQLite v2 在线热快照 `lifemanager.db`（设 `journal_mode = DELETE` 并过期挂起的 `agent_pending_runs`；JSON 回退模式写 `db-snapshot.json`），打包 Notes 工作区与 `.lifemanager/note-meta.json`、安全 `electron-store` 与渲染层 `localStorage` 偏好（`backup-prefs.json`），并写入含逐项 SHA-256 摘要的 `manifest.json`（`secretsExcluded: true`）
   - 恢复前强制在 `<userData>/backups/pre-restore-*.zip` 生成应急备份；校验 `manifest.json` 与 SHA-256 后，通过 `swapMainSqliteFile`（`electron/db.ts`）原子替换主库（或回退写回 JSON 快照）、恢复 Notes 与安全偏好、调用 `reconcileJournalLibraryMirror` 对账日记库镜像，并触发 FTS5 索引重建（`syncFtsAfterRestore`）
5. `safeStorage` 加密的 AI 与联网搜索 API Key（`electron/ai/secretStore.ts`）永远不写入备份包，恢复后提示用户重新核对/填写密钥（`apiKeysExcludedNotice: true`）

### 5.5 AI 解析流

典型路径：

1. `src/pages/AIAssistant/index.tsx` 发起解析请求
2. `src/services/aiClient.ts` 调用 `window.electronAPI` 的 AI IPC
3. `electron/ai/parseInput.ts` 负责 provider 调用、schema 规范化、日期规则补全
4. `src/shared/ai/schemas.ts` / `src/shared/ai/taskDateResolution.ts` 提供共享规范化与日期解析

### 5.6 专注会话与悬浮窗流

典型路径：

1. `src/pages/FocusTimer.tsx` 或 `src/focus-floating/FocusFloatingWindowApp.tsx` 调用 `window.electronAPI.focusSession*`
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

- 存储引擎：单文件 SQLite 数据库（better-sqlite3 驱动，落点 `%APPDATA%/lifemanager/lifemanager.db`）。业务真源仍是内存 `DBData` 快照与 IPC「整库快照进出」契约；SQLite 中每条记录的真源是其 `payload` JSON 文本列，`ext_id / date / status / type` 只是派生的信息性索引列。27 张表与集合的映射见 `DATA_MODEL.md`「存储形态」。
- 兼容壳：`electron/db.ts` 的 `getMainDB()` 返回与 lowdb 句柄结构兼容的 `{ data, write }`（`electron/storage/sqliteStore.ts` 的 `StoreHandle`），`main.ts` / `journalLibrary.ts` / `focusSessionCommandAdapter.ts` 等旁路消费方零改动。
- backend 选择（`setupDB` 三分支，任何 SQLite 打开或迁移失败统一回退 legacy JSON 路径并 `console.error` 详情）：
  1. `lifemanager.db` 存在 → 直接打开；打开失败（损坏 / 占用）→ 归档为 `lifemanager.db.corrupt-<时间戳>` 后建新空库并明确提示（含从 `db.json.pre-sqlite-<时间戳>` 恢复的指引），不静默、不回退 JSON（此时已无 JSON 源）。
  2. 仅 `db.json` 存在 → 首启自动迁移（`electron/storage/jsonMigrator.ts`）。
  3. 都不存在（全新安装）→ 新建库并种入 26 键空库 + 三个 starter habits（对齐旧 JSON 路径的初始数据）。
- 首启自动迁移：只认 `db.json` 本体（目录内 `db.json.import-backup-*` 旧快照与仓库内评测快照一律不作为迁移基线）；迁移前复制备份 `db.json.pre-sqlite-<时间戳>` 并写同名 `.md5`；单事务写库后做「内存比对 + 重连读回比对」双层校验，通过后删除原 `db.json`（其逐字节备份即唯一备份）；任一步失败删除半成品库并回退 JSON 路径，全程幂等（已有可用库时直接跳过，不重复导入）。
- 备份口径：SQLite 显式保持默认 DELETE journal 模式（不启用 WAL），保证「应用关闭后数据库就是单个自洽文件」——机器级备份与评测备份可复制 `lifemanager.db` 单文件并比对 md5；应用内正式导出支持完整 `.zip` 备份包（`backup:export-package`，含 `db.backup()` 热快照 + Notes 工作区 + 安全偏好 + `manifest.json`）与 `.json` 整库快照（`backup:export-json`）。

## 6. 当前关键边界

### 6.1 Source of truth

- `DBData.journals` 是日记主数据
- Journal Markdown 文件是镜像层
- Notes 文件系统是独立工作区
- 专注会话运行态是主进程 `focusSessionRuntime`，专注记录持久化仍落回主进程存储层（SQLite 主路径）并复用 `src/commands/focus.ts`

### 6.2 页面复用边界

- `NotesPage` 与 `JournalLibraryWorkspace` 共享部分 UI 组件与布局心智
- 但 Notes 与 Journal 数据源、可执行操作、权限边界不同

### 6.3 主题系统边界

- React 层主题由 `ThemeProvider` / `ThemeContext` 管理
- 样式变量主要落在 `src/styles/themes.css`
- 页面与组件再通过 CSS 变量消费

### 6.4 本地备份与密钥隔离边界

- 云同步客户端与同步服务端已退役，桌面端运行与备份恢复均纯本地完成，不连接外部同步服务端
- 本地完整备份包（`.zip`）涵盖 SQLite 主库热快照、Notes 工作区（含 `.lifemanager/note-meta.json`）以及安全偏好（`backup-prefs.json`），并通过 `manifest.json` 的逐文件 SHA-256 校验完整性
- `safeStorage` 加密存储的 AI 接口密钥与联网搜索密钥（`electron/ai/secretStore.ts`）严格排除在任何备份导出之外（`secretsExcluded: true`、`apiKeysExcludedNotice: true`）
- `src/utils/syncFilters.ts`、`src/shared/expandedSyncNormalization.ts`、`deletedAt` 与 `updatedAt` 仅承担本地软删除过滤、回收与记录规范化职责

### 6.5 本地专属能力边界

- `window.notesAPI` 对应本地文件系统工作区，其 Markdown 文件与 `.lifemanager/note-meta.json` 随完整 `.zip` 本地备份打包与恢复
- `window.electronAPI.selectMedia / authorizeMediaPaths / getPathForFile` 对应本地桌面文件能力
- `JournalLibrary` 仍然是 `journals` 的本地镜像桥，恢复后通过 `reconcileJournalLibraryMirror` 对账，不是独立主数据源
- 本地媒体素材、窗口大小/位置（`focusFloatingWindow.bounds`）与加密密钥继续保持设备本机状态
