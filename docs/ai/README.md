# AI 文档中心

适用范围：本仓库内的 Claude / Codex / Cursor / Trae 等 AI 编程工具

最后更新时间：2026-03-22

## 1. 推荐读取顺序

### 第一步：总入口

- `AGENTS.md`

### 第二步：按任务类型选择

- 想快速定位代码：`LOCATIONS.md`
- 想按功能理解入口：`FEATURE_MAP.md`
- 想先建立整体心智模型：`PROJECT_OVERVIEW.md`
- 想理解进程边界和数据流：`ARCHITECTURE.md`
- 想理解 DB 字段和 source of truth：`DATA_MODEL.md`
- 想修改代码前确认流程：`WORKFLOWS.md`
- 想跑测试或做完成验证：`TESTING.md`

### 第三步：只在需要时读模块文档

- `MODULES/notes-and-journals.md`
- `MODULES/daily-summary.md`
- `MODULES/task-and-progress.md`
- `MODULES/theme-and-settings.md`

## 2. 文档用途

### `PROJECT_OVERVIEW.md`

建立项目整体印象，适合第一次进入仓库时阅读。

### `ARCHITECTURE.md`

解释 Electron 主进程、预加载、渲染进程、IPC、文件系统与 lowdb 的边界关系。

### `FEATURE_MAP.md`

按功能模块列出：

- 页面入口
- 关键组件
- service / main-process 文件
- 典型测试文件
- 搜索关键词

这是最常用的定位文档。

### `DATA_MODEL.md`

描述 `DBData`、重要业务类型、镜像层与文件系统工作区之间的关系。

### `TESTING.md`

说明测试命令、测试目录分布、回归重点和推荐验证方式。

### `WORKFLOWS.md`

定义当前推荐的 agent 工作流与 skill 分层。

### `LOCATIONS.md`

按“我要改什么”给出最快跳转路径。

### `LEGACY.md`

解释历史规则文件、历史 specs、工具私有目录的地位。

## 3. 阅读原则

- 先定位，再深读
- 先读共享文档，再读工具私有文件
- 只在任务需要时加载对应模块文档
- 历史 `docs/plans/*` 设计文档只在需要追溯决策时再读

## 4. 关联入口

- 总入口：`../../AGENTS.md`
- 工具适配：`TOOLS/CLAUDE.md`、`TOOLS/CODEX.md`、`TOOLS/CURSOR.md`、`TOOLS/TRAE.md`
- 历史说明：`LEGACY.md`
