# 项目概览

适用范围：快速建立对 LifeManager 的整体认识

最后更新时间：2026-03-22

建议先读：`README.md`

建议后读：`ARCHITECTURE.md`、`FEATURE_MAP.md`

## 1. 产品定位

LifeManager 是一个运行在桌面端的个人成长与生活管理应用，核心功能覆盖：

- 任务与项目管理
- 每日总结与日记
- 专注计时
- 习惯打卡
- 课程 / 周历
- 数据统计
- 饮食、饮水、睡眠记录
- Notes 文件系统工作区

## 2. 技术栈

- Electron 40
- React 19
- TypeScript 5.9
- Vite 7
- Ant Design 6
- lowdb 7
- Vitest 4 + React Testing Library

常用命令：

```bash
npm run dev
npm run build
npm run lint
npm run test
```

## 3. 目录速览

### 根目录

- `electron/`：主进程、预加载、IPC、桌面能力
- `src/`：渲染进程页面、组件、服务、类型、样式
- `docs/`：设计、计划、评审与 AI 文档
- `scripts/`：迁移或辅助脚本

### `src/`

- `pages/`：页面级入口
- `components/`：复用组件
- `services/`：数据访问与业务服务
- `context/`：全局上下文，如主题
- `styles/`：主题样式
- `types/`：核心类型
- `utils/`：纯工具函数

### `electron/`

- `main.ts`：应用启动、窗口、IPC 注册、媒体/更新/窗口控制
- `preload.ts`：向渲染进程暴露安全桥接 API
- `db.ts`：lowdb 初始化和 DB 读写
- `notes.ts`：Notes 文件系统相关 IPC
- `journalLibrary.ts`：日记库镜像与 IPC

## 4. 应用入口

`src/App.tsx` 维护主导航和页面切换。当前主入口包括：

- `DailySummary`
- `CalendarPage`
- `NotesPage`
- `JournalLibrary`（通过 Notes 页面 journal 模式进入）
- `DietRecordPage`
- `TaskManager`
- `HabitTracker`
- `CountdownTimer`
- `FocusTimer`
- `Statistics`

## 5. 当前项目的特殊点

### 5.1 Notes 与 JournalLibrary 共存

- Notes 是独立文件系统工作区
- JournalLibrary 是 `journals` 数据的镜像式文件视图
- UI 组件有复用，但主数据源不同

### 5.2 Electron 边界明确

- 渲染进程通过 `window.electronAPI`、`window.notesAPI`、`window.journalLibraryAPI` 访问桌面能力
- 不应在 `src/` 中直接假设 Node API 可用

### 5.3 历史 AI 工具痕迹较多

仓库同时存在：

- `.claude/`
- `.codex/`
- `.cursor-plugin/`
- `.trae/`

这些目录说明本项目长期与多种 AI 工具协作开发，因此新的 AI 文档体系强调“统一入口 + 共享文档中心 + 薄适配层”。
