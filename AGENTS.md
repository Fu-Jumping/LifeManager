# LifeManager AI Agent Guide

本文件是 LifeManager 仓库面向 AI 编程工具的唯一权威入口。

适用工具：

- Claude / Claude Code
- Codex / CodeX
- Cursor
- Trae

如果某个工具还有自己的规则系统、记忆文件或项目规则，请把它们视为“薄适配层”。项目事实、代码定位信息、推荐工作流统一以本文件和 `docs/ai/*` 为准。

## 1. 首次读取顺序

所有 AI 工具进入本仓库后，默认按下面顺序读取：

1. `AGENTS.md`
2. `docs/ai/README.md`
3. 根据任务类型选择：
   - 代码定位 / 解释现状：`docs/ai/LOCATIONS.md`、`docs/ai/FEATURE_MAP.md`
   - 理解整体架构：`docs/ai/PROJECT_OVERVIEW.md`、`docs/ai/ARCHITECTURE.md`
   - 理解数据结构：`docs/ai/DATA_MODEL.md`
   - 实施任务前确认流程：`docs/ai/WORKFLOWS.md`
   - 执行规则 / 偏好治理 / 防复犯台账：`docs/ai/GUARDRAILS.md`
   - 跑测试或验证：`docs/ai/TESTING.md`
4. 只在需要时再读模块文档：
   - `docs/ai/MODULES/notes-and-journals.md`
   - `docs/ai/MODULES/daily-summary.md`
   - `docs/ai/MODULES/task-and-progress.md`
   - `docs/ai/MODULES/theme-and-settings.md`
   - `docs/ai/MODULES/ai-assistant.md`

不要默认通读整个 `docs/ai/` 目录。先定位，再深读。

## 2. 项目快照

青竹（对外品牌名：`青竹` / `Qingzhu`，官方网站：`https://qingzhuapp.cn`，打包程序名：`Qingzhu.exe`，系统应用编号：`cn.qingzhuapp.desktop`；代码仓库与内部技术标识保持 `lifemanager` / `LifeManager`）是一个面向个人成长与生活管理的桌面应用，核心是：

- Electron 40 主进程 + 预加载脚本
- React 19 + TypeScript 5.9 渲染进程
- Vite 7 构建
- Ant Design 6 为主的 UI
- better-sqlite3 本地 SQLite 持久化（含 lowdb JSON 回退）与本地完整备份恢复

当前主要功能入口包括：

- 每日总结 `DailySummary`
- 任务管理 `TaskManager`
- 专注时钟 `FocusTimer`
- 笔记系统 `Notes`
- 日记库 `JournalLibrary`
- 数据统计 `Statistics`
- 周历 / 课程相关 `Calendar`
- 饮食 / 饮水 / 睡眠追踪

页面入口和主导航由 `src/App.tsx` 统一组织。

## 3. 高优先级项目约束

### 3.1 技术边界

- 主进程代码在 `electron/*`
- 渲染进程代码在 `src/*`
- 渲染进程不要直接使用 Node.js API
- 通过 `contextBridge` 暴露的 API 访问主进程能力
- 当前主要桥接对象有：
  - `window.electronAPI`
  - `window.notesAPI`
  - `window.journalLibraryAPI`

### 3.2 数据边界

- 结构化数据以主进程 SQLite（`electron/storage/sqliteStore.ts`）为主、lowdb JSON 为回退，核心类型定义在 `src/types/index.ts`
- 非隔离生产环境的 `userData` 目录由 `electron/main.ts` 的 `configureAppUserDataPath` 固定为 `<appData>/lifemanager`，与对外品牌名「青竹」分离，确保本机既有 `lifemanager.db` 与加密密钥零搬家
- 新安装环境下，未配置自定义路径时默认文档目录为 `Documents/青竹/Notes` 与 `Documents/青竹/Journals`；若磁盘已存在历史 `Documents/LifeManager/{Notes,Journals}` 且新目录尚未创建，自动沿用历史目录
- 绝大多数业务数据通过 `window.electronAPI` 读写
- 日记库是 `journals` 数据的镜像 / 文件化视图，不是独立主数据源
- Notes 是独立文件系统工作区，不与主数据库共享同一存储模型
- 本地完整备份与恢复类型定义在 `src/types/backup.ts`，实现位于 `electron/backup/backupService.ts` 与 `electron/backup/zipArchive.ts`（严格排除 `safeStorage` 加密的 AI/搜索 API Key）
- `src/utils/syncFilters.ts`、`src/shared/expandedSyncNormalization.ts`、`deletedAt` 与 `updatedAt` 保留为本地软删除过滤与数据规范化工具

### 3.3 代码与测试约束

- TypeScript 严格模式
- ESLint 应保持无错误无警告
- 有代码行为变化时，优先遵循测试先行或至少补回归验证
- 每次本轮工作全部完成后，即使已经跑过 `lint`、`test`、`build` 等收尾命令，也必须再额外运行一次 `npm run dev` 作为最终启动验证
- 不要重置或覆盖用户已有的未提交修改
- 不要把工具私有目录中的历史规则当成当前项目真相

### 3.4 架构演进约束

- 禁止为了缩短当前实现路径，而选择会明显削弱后续发展空间的方案
- 涉及本地存储、备份恢复、共享类型或跨进程边界的决策时，优先选择职责清晰、边界稳定、可迁移、可测试的正统架构
- 新增功能、较大行为修改、跨模块改动、跨进程/持久化/备份边界改动，以及任何需要多文件协同的重构，必须先写详细实施计划文档并自检准确完整后，才允许开始写代码。没有计划文档时绝对禁止直接实现。
- 详细计划文档必须具体到原子步骤，至少包含：目标、架构取舍、涉及文件、每步要做什么、测试/验证命令、提交切片、验收清单；不得只写笼统方案或口头计划。
- 新增功能或修复 bug 时，不得默认固化为“最小补丁优先”。如果存在改动更大、但对整体架构更合适、后续发展更友好的方案，应主动提出重构建议。
- 重构建议不受“必须小改”的默认心智限制；只要能明显改善边界稳定性、复用性、可维护性、测试性或未来扩展路径，可以建议较大范围重构。
- 在准备打补丁之前，必须先做一次方案级思考与规划：比较“局部补丁”与“更大改动但更稳妥”的路线，再决定是否落补丁。
- 允许阶段性过渡方案，但前提是：
  - 不锁死未来桌面端存储与共享 package 的演进路径
  - 不破坏 repository / command / storage / backup 这类已建立的边界
  - 不引入未来必须大规模回滚的数据模型或 API 形态
- 当“更快但会留下结构性死角”和“稍慢但长期正确”冲突时，默认选择后者；只有用户明确接受短期折中，才允许例外

### 3.5 文档与语言

- 项目 AI 文档以中文为主，必要处补英文术语
- 明显功能修改后要同步更新 `docs/ai/*`
- 如果已建立 `docs/product/*`，且本轮变更影响产品能力、逻辑、主要交互或信息结构，也要同步更新对应产品文档
- 纯 UI 修复、样式修补、纯 bug 修复如果不改变产品能力边界或用户理解方式，可以不更新 `docs/product/*`
- 提交信息必须使用“英文关键字 + 中文摘要 + 中文无序列表”格式：
  - 标题格式为 `<type>: <中文摘要>`，例如 `feat: 添加专注悬浮窗运行态`
  - 正文必须使用中文无序列表描述关键改动、验证或风险
  - 常用英文关键字包括 `feat`、`fix`、`docs`、`test`、`refactor`、`chore`
- 提交频次不要过高：默认在一个较完整、可验证的功能阶段、一组强相关改动、或一个完整 bug 修复闭环完成后再提交；不要因为少量文件变化或单个小测试通过就立刻提交
- 涉及界面文案新增或修改时，必须检查中文渲染是否正常（无乱码）

### 3.6 工作树策略

- 本项目当前默认直接在主工作树中改动
- 不把 `git worktree` 作为默认步骤
- 只有用户明确要求隔离开发、需要并行分支、或你认为风险较高时，才建议使用 worktree

### 3.7 规则优先级与入口

- `docs/ai/GUARDRAILS.md` 是本项目“执行规则 + 偏好治理 + 防复犯台账”的详细权威来源。
- 实施任务前与交付前，均需对照 `GUARDRAILS` 完成强制 Gate 检查。
- 当历史实现与用户当轮明确偏好冲突时，优先遵循用户当轮偏好，并回填台账。

### 3.8 Figma 高拟真场景页硬约束

- 当用户提供 `.figma/*`、Figma 截图，或明确要求 `1:1`、`完全还原`、`不砍素材`、`不要省略贴图素材` 时，必须先按 `docs/ai/GUARDRAILS.md` 执行 Figma 高拟真 Gate：资产清单、运行时资产迁移、full-bleed 容器边界、截图对比。
- 禁止把高拟真设计降级为通用 shell、AntD Card、半透明卡片、渐变背景或纯 CSS 近似。设计稿里的装饰贴图（按当前设计稿实际包含的元素，如花盆、藤蔓、木牌、台历、玻璃瓶、水壶、篱笆等）默认全部保留；任何省略都必须先得到用户确认。
- Figma 高拟真场景页的背景处理一律向当前合格的 `DailySummaryGardenScene` 看齐：内容区必须 full-bleed 铺满主窗口可视区域，不得继承普通内容页的外边距、白边、padding 或二次包裹卡片。
- 导出长图类 Figma 页面必须宽度固定、高度随内容自然拉伸。禁止固定高度截断；背景必须支持超长内容，不得出现整张背景重复、明显拼接线、重复贴图/footer，或拉长后突然空白。

## 4. 任务分流

### 4.1 信息查询 / 代码定位

先读：

- `docs/ai/LOCATIONS.md`
- `docs/ai/FEATURE_MAP.md`

只在需要时再打开具体模块文档和源码。

### 4.2 竞品分析 / 产品调研

先读：

- `docs/pm/README.md`（调研资料索引）
- 当前调研资料 `docs/pm/2026-10-10-personal-ai-user-research.md`
- 需要映射当前产品能力时，再补读 `docs/product/*` 与 `docs/ai/FEATURE_MAP.md`

调研执行要求：

- 关键结论必须标注来源链接、抓取日期与证据等级
- 来源优先级：官方站点 / 官方帮助中心 > 官方应用商店 > 其他公开来源
- 同一轮竞品对比必须使用统一模板和统一评分口径，避免口径漂移

### 4.3 新功能 / 行为修改

先读：

- `docs/ai/WORKFLOWS.md`
- `docs/ai/GUARDRAILS.md`
- 对应模块文档
- 必要时补读 `ARCHITECTURE`、`DATA_MODEL`

如果任务涉及本地备份、恢复或数据迁移，再额外先读：

- `docs/ai/ARCHITECTURE.md`（本地备份与恢复流）
- `docs/ai/LOCATIONS.md`、`docs/ai/FEATURE_MAP.md`
- `electron/backup/zipArchive.ts`、`electron/backup/backupService.ts`
- `electron/db.ts`（`swapMainSqliteFile`）、`electron/journalLibrary.ts`（`reconcileJournalLibraryMirror`）
- `src/types/backup.ts`

### 4.4 Bug 修复 / 异常行为

先读：

- `docs/ai/WORKFLOWS.md` 中的 bug 路径
- `docs/ai/TESTING.md`
- 对应模块文档

### 4.5 完成前验证

先读：

- `docs/ai/TESTING.md`
- `docs/ai/WORKFLOWS.md` 中的验证和收尾部分

并额外确认：

- 在本轮所有验证与收尾命令结束后，最后再运行一次 `npm run dev`

## 5. 常用命令

```bash
npm run dev
npm run build
npm run lint
npm run test
npm run test:renderer
npm run test:electron
npm run migrate
```

## 6. 工具适配入口

不同工具的薄适配说明位于：

- `docs/ai/TOOLS/CLAUDE.md`
- `docs/ai/TOOLS/CODEX.md`
- `docs/ai/TOOLS/CURSOR.md`
- `docs/ai/TOOLS/TRAE.md`

这些文件只负责说明“当前工具应如何接入这套共享文档”，不承载项目事实主内容。

## 7. Legacy 说明

以下内容不再是当前权威入口：

- `.cursorrules`
- `.trae/documents/*`
- `.trae/specs/*`
- `.claude/commands/*` (已迁移至 `.trae/commands/`)
- `.claude/agents/*` (已迁移至 `.trae/agents/`)

其中：

- `.cursorrules` 现在仅保留为兼容旧版 Cursor 的转发入口
- 历史规则归档见 `docs/ai/legacy/*`
- 历史资料的地位说明见 `docs/ai/LEGACY.md`
- `.claude/` 下的原始文件保留为备份，当前活跃配置以 `.trae/` 为准。

## 8. 下一步

读完本文件后，默认继续阅读：

- `docs/ai/README.md`
- `docs/ai/GUARDRAILS.md`

然后按任务类型跳转到对应文档，不要盲目全仓搜索。
