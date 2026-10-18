# 项目概览

适用范围：快速建立对 LifeManager 的整体认识

最后更新时间：2026-10-18

建议先读：`README.md`

建议后读：`ARCHITECTURE.md`、`FEATURE_MAP.md`

## 1. 产品定位

LifeManager 的主体仍是桌面端个人成长与生活管理应用，但当前仓库已经同时包含：

- 桌面端 Electron 应用
- 配套同步服务端 `apps/server`

桌面端核心功能覆盖：

- 任务与项目管理
- 每日总结与日记
- 专注计时
- AI 助手（结构化解析 + 候选确认）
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
- better-sqlite3 13（本地 SQLite 持久化主路径）
- lowdb 7（JSON 回退路径）
- Vitest 4 + React Testing Library
- NestJS 11
- Prisma + PostgreSQL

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
- `apps/server/`：同步服务端、Prisma schema、e2e 测试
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
- `db.ts`：DB 初始化与读写（SQLite 主路径 + JSON 回退，见 `electron/storage/*`）
- `notes.ts`：Notes 文件系统相关 IPC
- `journalLibrary.ts`：日记库镜像与 IPC

### `apps/server/`

- `src/modules/auth/*`：Bearer JWT、issuer / audience / JWKS 校验
- `src/modules/devices/*`：设备注册、诊断、移除
- `src/modules/sync/*`：`push` / `pull` 与游标持久化
- `prisma/schema.prisma`：用户、设备、同步记录、同步游标模型
- `test/*`：设备注册、拉取与双桌面 round-trip e2e

## 4. 应用入口

`src/App.tsx` 维护主导航和页面切换。当前主入口包括：

- `DailySummary`
- `CalendarPage`
- `NotesPage`
- `JournalLibrary`（通过 Notes 页面 journal 模式进入）
- `HealthRecordPage`（`DietRecordPage` 兼容导出到健康记录入口）
- `TaskManager`
- `HabitTracker`
- `CountdownTimer`
- `FocusTimer`
- `AIAssistant`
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

### 5.4 已进入“桌面端 + 同步服务端”并行演进阶段

- 桌面端同步相关 UI 和状态壳层已经落在 `src/services/*` 与设置弹窗中
- 服务端同步边界已经落在 `apps/server`
- 因此后续涉及同步、账号、设备、游标、幂等的问题，不要只在桌面端目录里找
