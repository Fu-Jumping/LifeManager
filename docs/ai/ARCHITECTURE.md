# 架构说明

适用范围：理解进程边界、IPC、持久化和页面层关系

最后更新时间：2026-03-22

建议先读：`PROJECT_OVERVIEW.md`

建议后读：`DATA_MODEL.md`、`FEATURE_MAP.md`

## 1. 执行模型

LifeManager 是标准 Electron 三层结构：

1. 主进程：`electron/main.ts`
2. 预加载：`electron/preload.ts`
3. 渲染进程：`src/*`

## 2. 主进程职责

`electron/main.ts` 负责：

- 创建主窗口
- 注册窗口控制 IPC
- 注册更新相关事件
- 注册媒体授权与图片保存相关能力
- 初始化 DB
- 连接 Notes 和 JournalLibrary handler

相关文件：

- `electron/main.ts`
- `electron/db.ts`
- `electron/notes.ts`
- `electron/journalLibrary.ts`

## 3. 预加载职责

`electron/preload.ts` 通过 `contextBridge` 向渲染进程暴露三类 API：

### 3.1 `window.electronAPI`

主要负责：

- `dbRead`
- `dbUpdate`
- `dbReplaceAll`
- `dbClearAll`
- 窗口控制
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

### 4.3 组件层

`src/components/*` 提供跨页面复用 UI，复杂页面也会在 `src/pages/<Feature>/components/*` 内维护局部组件。

## 5. 数据流

### 5.1 通用 lowdb 数据流

典型路径：

1. 页面从 `src/services/db.ts` 读取或更新数据
2. `services/db.ts` 调用 `window.electronAPI`
3. 主进程 `electron/db.ts` 写入 lowdb
4. 渲染进程通过自定义事件刷新本地状态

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
5. lowdb `journals` 与 Markdown 镜像同步

## 6. 当前关键边界

### 6.1 Source of truth

- `DBData.journals` 是日记主数据
- Journal Markdown 文件是镜像层
- Notes 文件系统是独立工作区

### 6.2 页面复用边界

- `NotesPage` 与 `JournalLibraryWorkspace` 共享部分 UI 组件与布局心智
- 但 Notes 与 Journal 数据源、可执行操作、权限边界不同

### 6.3 主题系统边界

- React 层主题由 `ThemeProvider` / `ThemeContext` 管理
- 样式变量主要落在 `src/styles/themes.css`
- 页面与组件再通过 CSS 变量消费
