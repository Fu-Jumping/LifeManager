# 架构说明

适用范围：理解进程边界、IPC、持久化和页面层关系

最后更新时间：2026-10-18

建议先读：`PROJECT_OVERVIEW.md`

建议后读：`DATA_MODEL.md`、`FEATURE_MAP.md`

## 1. 执行模型

LifeManager 当前是“桌面端 Electron 应用 + 仓库内同步服务端”的双侧结构。

桌面端仍是标准 Electron 三层结构：

1. 主进程：`electron/main.ts`
2. 预加载：`electron/preload.ts`
3. 渲染进程：`src/*`

服务端单独位于：

4. `apps/server/*`

## 2. 主进程职责

`electron/main.ts` 负责：

- 创建主窗口
- 注册窗口控制 IPC
- 注册更新相关事件
- 注册媒体授权与图片保存相关能力
- 注册 AI 解析与 provider 校验相关 IPC
- 注册专注会话运行态与专注悬浮窗 IPC
- 初始化 DB
- 连接 Notes 和 JournalLibrary handler

相关文件：

- `electron/main.ts`
- `electron/db.ts`
- `electron/notes.ts`
- `electron/journalLibrary.ts`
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

其中同步相关新增服务主要集中在：

- `authSessionStore.ts`
- `syncManager.ts`
- `syncClient.ts`
- `syncRepository.ts`
- `syncHttpTransport.ts`
- `deviceDiagnostics.ts`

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
- 这个跨窗口广播目前用于独立专注悬浮窗实时响应主窗口里的 `settings` 变更，不能替代同步协议或 command 层 source of truth。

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

### 5.4 正式同步流

设置边界在这条链路上有一个额外约束：

- `settings` 虽然统一存一份，但命令层必须继续区分 `userSettings` 与 `deviceSettings`
- `userSettings` 的路径级变更由 `src/commands/settings.ts` 结合 `src/shared/settings.ts` 写入 `syncMetadata`
- `deviceSettings` 继续只在本地生效，不进入当前跨端第一波真源
- 因此看到设置保存逻辑时，要优先判断“它会不会影响同步 metadata”，而不是只看它有没有落到 `settings`

典型路径：

1. UI 入口在 `src/components/UserOptionsModalContent.tsx`
2. 同步编排由 `src/services/syncManager.ts` 负责
3. 本地待推与本地 apply 由 `src/services/syncRepository.ts` 负责
4. HTTP 传输由 `src/services/syncHttpTransport.ts` 负责
5. 服务端入口位于 `apps/server/src/modules/auth|devices|sync/*`
6. 服务端数据落点位于 `apps/server/prisma/schema.prisma`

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
- 基础显示偏好属于 `settings.focus.display`，进入 userSettings 路径级同步；普通主卡、全屏沉浸窗和悬浮窗必须消费同一显示计算结果。
- `FocusSessionSnapshot` 不承载字体、真实时钟、秒数、字号或悬浮窗版式等 UI 偏好，避免 runtime 混入 renderer 显示策略。
- 悬浮窗位置和悬浮窗本地显示偏好属于设备本地偏好，存储键为 `focusFloatingWindow.bounds` 和 `focusFloatingWindow.display`，不进入同步合同。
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
- 备份口径：SQLite 显式保持默认 DELETE journal 模式（不启用 WAL），保证「应用关闭后数据库就是单个自洽文件」——机器级备份与评测备份只需复制 `lifemanager.db` 单文件并比对 md5；用户可见导出仍走渲染层整库 JSON 快照，导入 / 导出对用户零感知。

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

### 6.4 同步边界

- 共享同步协议类型位于 `src/types/sync.ts`
- 桌面端不直接写远端表，只通过正式 `push / pull` API 与服务端交互
- 服务端负责：
  - Bearer JWT 认证校验
  - 设备归属与生命周期
  - `sync_records` 持久化
  - `sync_cursors` 持久化
- 桌面端负责：
  - 本地待推准备
  - 本地拉取应用
  - 登录态与设备状态壳层

### 6.5 本地专属能力边界

- `window.notesAPI` 对应的是本地文件系统工作区，不是同步域
- `window.electronAPI.selectMedia / authorizeMediaPaths / getPathForFile` 对应的是本地桌面文件能力，不是跨端共享数据
- `JournalLibrary` 仍然是 `journals` 的本地镜像桥，不是独立主数据源
- 默认导出路径、本地媒体素材、窗口 / 托盘行为等内容继续保持本地，不纳入当前跨端第一波设计
