# AI 文档中心

适用范围：本仓库内的 Claude / Codex / Cursor / Trae 等所有 AI 编程工具

最后更新时间：2026-12-30

独立的[青竹产品介绍页](../../website/index.html)可直接在浏览器打开。维护时参见[代码与验证入口](LOCATIONS.md#青竹本地产品介绍页)、[官网调研](../pm/2026-12-30-website-research.md)及[本轮重建计划](../plans/2026-12-30-website.md)。仓库根目录的同名网页是桌面应用入口。

## 1. 纸面与标准组件基线说明

- 温室系统已拆除，纸面（暖白底 `#FBF9F6`、白卡、近黑文字、暖灰线、12px 圆角）是唯一视觉基线。
- 2026-12-10 起，新版界面标准组件库收口完成：基础控件与场景原语统一来自 `src/components/design-system/` 的 18 个 `DS*` 组件与 `FigmaIcon`；桌面容器只保留 `PaperModal`、`PaperPage`、`PaperPopover` 与浮层类名。全站禁止回流 `@ant-design/icons`、`lucide-react`、`.paper-btn`、`var(--color-*)`、业务裸 AntD `<Modal>` / `<Drawer>` 与已淘汰的 `PaperButton` / `PaperTag` / `PaperTabs` / `PaperSegmentedControl`。
- 2026-11-28 已完成旧温室类名/测试 id 到 paper 命名的迁移：
  - 专注场景组件已改名 `FocusTimerPaperScene`，场景 testid 已改为 `focus-paper-scene`。
  - 生产代码中的旧 greenhouse 类名/测试 id 已统一改为 paper 命名。
  - 旧温室布局补位工具文件已删除；`notes.css.snapshot.txt` 是测试冻结证据，不参与生产扫描。
- 后续不得新增 `*-greenhouse-*` 类名/测试 id；测试与 QA 中的 greenhouse 字样只允许作为
  「确认已删除素材/装饰不存在」的负向守卫，且需附注释。
- 已拆除的组件、素材与脚本路径不得再引用（`GreenhouseModal`、`GreenhouseSegmentedControl`、
  共享温室背景、`greenhouse-modal`、`greenhouse.css`、
  `figma-greenhouse`、`daily-summary-garden` 与旧温室 QA 脚本）。

## 2. 推荐读取顺序

### 第一步：总入口

- [../../AGENTS.md](../../AGENTS.md)

### 第二步：按任务类型选择

- 想快速定位代码：[LOCATIONS.md](LOCATIONS.md)
- 想按功能理解入口：[FEATURE_MAP.md](FEATURE_MAP.md)
- 想建立整体心智模型：[PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md)
- 想理解进程边界和数据流：[ARCHITECTURE.md](ARCHITECTURE.md)
- 想理解 DB 字段和 source of truth：[DATA_MODEL.md](DATA_MODEL.md)
- 想看执行规则、偏好治理、踩坑防复犯：[GUARDRAILS.md](GUARDRAILS.md)
- 想修改代码前确认流程：[WORKFLOWS.md](WORKFLOWS.md)
- 想跑测试或做完成验证：[TESTING.md](TESTING.md)
- 想看桌面端产品说明：[../product/README.md](../product/README.md)
  - 说明：`docs/product/*` 用于产品现状与设计意图说明，不是 AI 规则权威入口
- 想做用户调研或产品经理调研：[../pm/README.md](../pm/README.md)
  - 说明：`docs/pm/*` 是调研资料归档，不替代产品现状说明文档
- 想做仓库卫生、忽略规则检查、提交前清理：优先看 [WORKFLOWS.md](WORKFLOWS.md)，必要时看 [TESTING.md](TESTING.md)

## 3. 当前本地备份与恢复入口

想改本地备份、导出快照、ZIP 归档或恢复链路，按以下顺序：

1. 文档：[LOCATIONS.md](LOCATIONS.md)、[FEATURE_MAP.md](FEATURE_MAP.md)，必要时再看 [ARCHITECTURE.md](ARCHITECTURE.md)
2. 主进程归档与备份服务：
   - `electron/backup/zipArchive.ts`（零依赖 ZIP 归档读写）
   - `electron/backup/backupService.ts`（SQLite v2 热快照、Notes 工作区与安全偏好打包、SHA-256 校验、强制恢复前应急备份与恢复编排）
   - `electron/db.ts`（`swapMainSqliteFile` 原子替换主库）
   - `electron/journalLibrary.ts`（`reconcileJournalLibraryMirror` 日记库镜像对账）
3. 共享类型与 IPC 桥接：
   - `src/types/backup.ts`
   - `electron/preload.ts` 与 `src/global.d.ts`（`backup:export-package`、`backup:export-json`、`backup:pick-and-inspect`、`backup:restore-package`）
4. UI 入口：
   - `src/components/UserOptionsModalContent.tsx`
   - `src/components/settings/UserOptionsDataTab.tsx`
5. 本地软删除/规范化保留工具：`src/utils/syncFilters.ts`、`src/shared/expandedSyncNormalization.ts`（仅用于本地 `deletedAt` 过滤与数据规范化；云同步客户端与同步服务端已退役）

## 4. 模块文档

- 笔记与日记库：[MODULES/notes-and-journals.md](MODULES/notes-and-journals.md)
- 每日总结：[MODULES/daily-summary.md](MODULES/daily-summary.md)
- 任务与进度：[MODULES/task-and-progress.md](MODULES/task-and-progress.md)
- 主题与设置：[MODULES/theme-and-settings.md](MODULES/theme-and-settings.md)
- AI 助手：[MODULES/ai-assistant.md](MODULES/ai-assistant.md)

## 5. 工具适配

- [TOOLS/CLAUDE.md](TOOLS/CLAUDE.md)
- [TOOLS/CODEX.md](TOOLS/CODEX.md)
- [TOOLS/CURSOR.md](TOOLS/CURSOR.md)
- [TOOLS/TRAE.md](TOOLS/TRAE.md)

## 6. 历史资料

- [LEGACY.md](LEGACY.md)
- `docs/plans/*` 仅用于追溯历史决策，不作为当前 TODO 来源；其中带日期的历史计划
  只反映当时的决策，不代表现状。

## 7. 维护规则

- 新增/删除文档时同步更新本文件。
- 所有 Markdown 链接必须能解析；不引用不存在的文件。
- 每轮工作收尾前最后跑一次 `npm run dev` 做启动验证。
