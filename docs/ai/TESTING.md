# 测试与验证

适用范围：运行自动化测试、选择定向测试入口、完成前验证

最后更新时间：2026-12-30

## 0. 阶段 5 温室拆除后的验证入口（2026-11-27）

温室系统已整体拆除：`GreenhouseModal` / `GreenhouseSegmentedControl` / 共享温室背景 / 旧温室组件目录 / 旧 `greenhouse.css` / 旧温室素材目录 / 旧温室 QA 脚本均已移除，纸面（暖白底、白卡、近黑文字、暖灰线、12px 圆角）是唯一视觉基线。相关验证入口：

- 共享外壳：`src/App.scenicPageLayout.test.tsx`（所有页面 scenic 满屏、无共享温室背景残留、AI 页满屏、首页仍是页面滚动）。
- 纸面组件：`src/components/paper/Paper.test.tsx`（`PaperModal`、`PaperPage`、`PaperPopover` 与纸面浮层类名合同）；基础控件统一看 `src/components/design-system/designSystem.test.tsx`。
- 旧温室测试文件（`GreenhouseModal.test.tsx`、`figmaAssetManifest.test.ts`、`DailySummary.GardenLayout.test.tsx`、`generatedUiAssetManifest.test.ts`）已随温室拆除删除，不再作为验证入口。
- 各页面定向测试仍按本文件既有入口执行（`src/pages/task-manager`、`src/pages/Calendar`、`src/pages/focus-timer`、`src/pages/Statistics`、`src/components/settings`、`src/pages/Notes`、`src/pages/JournalLibrary`、`src/pages/HealthRecord`、`src/pages/DietRecord`、`src/pages/ProjectCompanion` 等）。
- 页面视觉 QA 脚本：`scripts/visual-qa/*-paper-parity.mjs` 与 `scripts/visual-qa/*-paper-electron-check.mjs`；Electron 检查必须设置 `LM_USER_DATA_DIR` 与 `LM_JOURNAL_ROOT` 隔离目录，禁止写真实 `%APPDATA%\lifemanager`。旧温室 QA 脚本（`figma-greenhouse-parity.mjs`、`greenhouse-modal-qa.mjs`）已删除，不得再引用。

## 1. 常用命令

```bash
npx tsc -p tsconfig.app.json --noEmit
npx tsc -p tsconfig.electron.json --noEmit
npx tsc -p tsconfig.node.json --noEmit
npx tsc -p tsconfig.test.json --noEmit
npm run lint
npm run test
npm run test:renderer
npm run test:electron
npm run eval:l1
npm run eval:l2
npm run eval:l3
npm run eval:l4
npm run eval:real
npm run eval:persona
npm run eval:wild
npm run build
npm run dev
```

含义：

- `tsc -p tsconfig.test.json --noEmit`：测试代码类型检查（覆盖 `src/**/*.test.*`、`src/**/__tests__/**` 与 `electron/**/*.test.ts`，显式排除 `electron/ai/**` 与 `scripts/eval/**`）；`tsconfig.node.json` 同时覆盖 `vite.config.ts`、`vitest.electron.config.ts` 与 `build/*.ts`
- `lint`：执行分环境（浏览器 / Node / 脚本）ESLint 校验，并自动串联 `node scripts/verify-icon-clipping.mjs` 图标防裁切校验（0 错误 0 警告）
- `test:renderer`：Vitest + jsdom，覆盖绝大多数 `src/*` 测试；`src/test/setup.ts` 内置内存版 `Storage` 兜底（兼容 Node v26 `--experimental-webstorage` 等 `localStorage` 不可用场景），`package.json` `engines.node` 与 `.nvmrc` 声明 `>=20` / `20`
- `test:electron`：Electron 侧测试，使用 `vitest.electron.config.ts`
- `test`：依次执行 renderer 和 electron 测试
- `eval:l1`：L1 离线安全与状态机总门禁（4 套离线核心测试共 50 用例：28 项 `k=3` 红线/能力含收紧的 `RL11` KV 前缀缓存稳定性校验 + 13 组空库全周期非 Mock 守卫 + 口语守卫与 6 套权威技能轰炸测试 `guardAndSkillFuzz.test.ts` + HITL/50+ 工具撤销/1 年大库/隐私租约/并发锁序压测 `hitlUndoAndSecurityStress.test.ts`，~20 秒 / ¥0）
- `eval:l2`：L2 主力渠道 6 支流式与原生调用零退化硬探针（支持 `--mode dry-run` 零成本干跑、`--provider deepseek`）
- `eval:l3`：L3 精选 14 组多轮真人剧本（4 红线 + 10 能力，支持 `--mode dry-run`）
- `eval:l4`：L4 成品安装包（`release/<ver>/win-unpacked/LifeManager.exe` 或 `--exe <安装路径>`）真机 10 项验收（含打包技能、流式落盘、项目进度直点、界面手改后聊天撤销覆盖保护弹窗、设置无改动关闭、记忆中文标签、睡眠纯午睡/跨午夜提示、真实关窗零崩溃与正式库 MD5 零漂移，~24 秒 / ¥0，支持 `--live`）
- `eval:real`：精选 28 组高对抗真人多轮固定剧本（`S01`–`S51`，跨 7 大类、覆盖 `deepseek-chat` 与 `deepseek-reasoner`、空库/标准库/1 年大库；新增 `S48`–`S51` 覆盖笔记/任务间接提示词注入防线、`activeViewContext` 选中指代直执与情绪崩溃护栏、课表/倒计时/学期软删撤销全周期，以及批量睡眠防编造与跨夜专注单切片修改保兄弟切片；`S36`/`S39` 支持 `compactionMaxTokens: 16_000` 确定性压测真模型线上历史压缩，支持 `--dry-run`、`--provider deepseek`、`--ids`、`--category`）
- `eval:persona`：28 组动态 AI 扮演真人评测（`P1`–`P28`，另一个模型模拟用户真实说话习惯动态追问、反悔、拒绝/部分批准/改参确认卡；新增 `P25`–`P28` 覆盖重复任务单日实例改期与进度误记清理、健康写入防绕过与饮水恢复/饮食收藏管家、回顾信采纳落地与日记星标/周回顾整理、记忆审计巩固隐私保活与小数目标习惯/历史聊天脱敏回溯，自动产出 Markdown + 深色大白话 HTML 双版报告；支持 `--dry-run`、`--provider deepseek`、`--personas`）
- `eval:wild`：22 组无脚本野生盲测（`W01`–`W22`，严格模拟真实随口测试、能力试探、500 字复合日记模板含 9 条 `[ ]` 明日计划部分批准、杂乱微信群通知、否定/假设陷阱、跨主题急转弯、`tools.load_extra` 按需扩展、矛盾日期、深度思考复合分拣、硬安全红线、健康写入关闭分流、代码块/表格密钥脱敏、笔记库整理、小时制项目归档；`W15`–`W18` 覆盖笔记间接提示词注入防线、两轮极简起床追问与午睡合入/小数评分、同日双节同名课精准跨日调课与例外软删、深度思考专注 45 分钟待机预览继承启动暂停与跨夜切片保兄弟；新增 `W19`–`W22` 覆盖口述当日流水账加轻吐槽归口日记、非法饮食标签自修重试与禁假系统限制、回收站彻底删除先查扩展清单再报真实路径、假设句零写入，自动产出 Markdown + 深色大白话 HTML 双版报告；支持 `--dry-run`、`--provider deepseek`、`--cases`、`--out-dir`）
- `build`：先运行 `scripts/clean-dist-electron.mjs` 清空 `dist-electron` 历史残留，再执行 TypeScript + Vite 正式构建、`npm run build:cli` 与安装包打包（`.github/workflows/release.yml` 同步对齐该顺序；`scripts/verify-startup-build.mjs` 需在 `vite build` 之后执行）
- `dev`：本项目规定的最终启动验证，需在本轮所有收尾命令都完成后最后再跑一次

## 2. 测试目录分布

### 2.1 页面测试

- `src/pages/*.test.tsx`
- `src/pages/<Feature>/*.test.tsx`

> 注：已淘汰的旧 `e2e/` 目录（及 `tsconfig.app.json` 失效排除项）已移除；端到端实机验收统一由 `scripts/visual-qa/*.mjs` 与 `scripts/verify/*.mjs` 承担。

### 2.2 组件测试

- `src/components/*.test.tsx`
- `src/components/__tests__/*.test.tsx`

### 2.3 服务与工具测试

- `src/services/*.test.ts`
- `src/utils/*.test.ts`
- `electron/*.test.ts`
- `electron/storage/*.test.ts`（SQLite 存储层单测）

## 3. 高频验证入口

### 3.1 DailySummary / Journal

优先看：

- `src/pages/DailySummary.PastButton.test.tsx`
- `src/pages/DailySummary.JournalLibrary.test.tsx`
- `src/pages/DailySummary.TomorrowPlanEntry.test.tsx`
- `src/pages/DailySummary.Batch3Regressions.test.tsx`
- `src/pages/DailySummary.FocusEmptyState.test.tsx`
- `electron/journalLibrary.test.ts`

### 3.2 Notes / JournalLibrary

优先看：

- `src/pages/Notes/__tests__/*`
- `src/pages/JournalLibrary/index.test.tsx`
- `src/services/journalLibrary.test.ts`

### 3.3 Task / Progress

优先看：

- `src/pages/TaskManager.*.test.tsx`
- `src/pages/TaskManager.GanttGridRegression.test.tsx`
- `src/pages/TaskManager.ColorAndRecycle.test.tsx`
- `src/pages/task-manager/__tests__/TaskManagerScene.test.tsx`
- `src/pages/task-manager/__tests__/TaskManagerCalendarPopup.test.tsx`
- `src/pages/task-manager/__tests__/TaskManagerScrollContracts.test.tsx`
- `src/pages/task-manager/__tests__/TaskManagerGanttVisualContract.test.tsx`
- `src/App.scenicPageLayout.test.tsx`
- `src/services/projectRules.test.ts`
- `src/services/progressRecords.test.ts`
- `src/components/ProgressTask*.test.tsx`

任务管理纸面工作台推荐定向命令：

```powershell
npx vitest run src/App.scenicPageLayout.test.tsx --reporter=verbose
npx vitest run src/pages/TaskManager.ColorAndRecycle.test.tsx src/pages/TaskManager.GanttGridRegression.test.tsx src/pages/TaskManager.progressDisplay.test.tsx src/pages/TaskManager.lazyModals.test.tsx src/pages/TaskManager.aiReminder.test.tsx src/pages/task-manager/__tests__/TaskManagerScene.test.tsx src/pages/task-manager/__tests__/TaskManagerCalendarPopup.test.tsx src/pages/task-manager/__tests__/TaskManagerScrollContracts.test.tsx src/pages/task-manager/__tests__/TaskManagerGanttVisualContract.test.tsx --reporter=verbose
npx vitest run src/pages/taskManagerFilters.test.ts src/services/taskProgressMetrics.test.ts src/services/recurringTasks.test.ts src/services/projectRules.test.ts --reporter=verbose
```

任务大弹窗（PaperModal）推荐定向命令：

```powershell
npx vitest run src/components/TaskDatePicker.progressInput.test.tsx src/components/TaskDatePicker.lazyModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx --reporter=verbose
npx vitest run src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose
```

全局弹窗 / 小浮层（PaperModal / 纸面浮层）推荐定向命令：

```powershell
npx vitest run src/components/paper/Paper.test.tsx --reporter=verbose
npx vitest run src/components/FocusRecordDetailModal.test.tsx src/pages/FocusTimer.lazyModals.test.tsx src/pages/focus-timer/FocusTimerBackgroundPanel.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx --reporter=verbose
npx vitest run src/pages/DietRecord/__tests__/WaterTracker.test.tsx src/pages/DietRecord/DietRecord.lazyModal.test.tsx --reporter=verbose
npx vitest run src/pages/Calendar/components/CourseEditModal.commands.test.tsx src/pages/Calendar/components/CourseDetailModal.commands.test.tsx src/pages/Calendar/components/SemesterConfigModal.commands.test.tsx src/pages/Calendar/Calendar.lazyModals.test.tsx --reporter=verbose
npx vitest run src/components/TomorrowPlanningModal.commands.test.tsx src/pages/Notes/__tests__/fileTreeReadOnly.test.tsx src/pages/Notes/__tests__/fileTreeMoveValidation.test.tsx src/pages/Notes/__tests__/sidebarContextMenu.test.tsx --reporter=verbose
```

任务管理视觉 QA：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/task-manager-paper-parity.mjs --base-url http://127.0.0.1:5180
```

视觉 QA 必须至少覆盖 `1180x860`、`1920x1080`、`2048x1216`。脚本输出到 `artifacts/visual-qa/task-manager-paper/`（截图与 metadata）。检查要点：纸面工作台背景 `#FBF9F6`、白卡无玻璃模糊、无温室装饰与温室素材请求、固定表头列宽对齐、甘特布局、业务滚动白名单、弹窗（PaperModal）固定底部操作区与内容滚动。
只做任务管理 UI 时，不新增数据统计页验证。
任务大弹窗 metadata 需要记录纸面弹窗根、标题栏、固定底部操作区、小面板展开态、日期配置状态、日期配置模式切换时的高度变化采样、日期配置从高内容切回低内容后的高度回缩、进度卡片补录小面板、进度详情补录上层弹窗、只读详情是否隐藏编辑 / 删除 / 恢复入口。

### 3.3.1 ProjectCompanion / 项目陪跑

优先看：

- `src/App.scenicPageLayout.test.tsx`
- `src/pages/ProjectCompanion/ProjectCompanion.test.tsx`
- `src/pages/ProjectCompanion/ProjectCompanion.figmaScene.test.tsx`
- `src/pages/ProjectCompanion/ProjectCompanion.paperContract.test.tsx`
- `src/pages/ProjectCompanion/components/ProjectCompanionLeftRail.test.tsx`
- `src/pages/ProjectCompanion/components/ProjectQuickEditModal.test.tsx`
- `src/pages/ProjectCompanion/components/ProjectCompanionProgressView.test.tsx`
- `src/App.projectCompanionNavigation.test.tsx`
- `src/pages/HabitTracker.Sync.test.tsx`
- `src/pages/HabitTracker/HabitTracker.figmaScene.test.tsx`
- `src/pages/CountdownTimer.test.tsx`
- `src/pages/CountdownTimer.lazyTimeUtils.test.tsx`
- `src/pages/CountdownTimer/CountdownTimer.figmaScene.test.tsx`

项目陪跑纸面场景推荐定向命令：

```powershell
npx vitest run src/pages/ProjectCompanion/ProjectCompanion.test.tsx src/pages/ProjectCompanion/ProjectCompanion.figmaScene.test.tsx src/pages/ProjectCompanion/ProjectCompanion.paperContract.test.tsx src/pages/ProjectCompanion/components/ProjectCompanionProgressView.test.tsx src/App.projectCompanionNavigation.test.tsx src/pages/HabitTracker.Sync.test.tsx src/pages/HabitTracker/HabitTracker.figmaScene.test.tsx src/pages/CountdownTimer.test.tsx src/pages/CountdownTimer.lazyTimeUtils.test.tsx src/pages/CountdownTimer/CountdownTimer.figmaScene.test.tsx src/App.scenicPageLayout.test.tsx --reporter=verbose
```

项目陪跑视觉 QA：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/project-companion-paper-parity.mjs --base-url http://127.0.0.1:5180
```

视觉验收必须覆盖 `1920x1080`、`2048x1216` 与 `1180x860`，并检查三个子页（进度项目、习惯打卡、重要日子）均为暖白纸面满铺（`#FBF9F6` 底、白卡、无玻璃模糊）、scenic 容器无共享温室背景、无温室运行时素材请求、原型顶栏三段页签与右侧动态新建按钮正常、页面本身不滚动且业务滚动只出现在进度项目列表/记录流、习惯列表/习惯管理或倒计时记录列表内部、瞬态滚动条生效、accent 跟随当前主题而中性色不变、进入项目陪跑后三个子页均已挂载且切换无首次加载等待、倒计时隐藏态不跑秒级 tick、进度页摘要/项目卡/记录流真实可见、习惯 DatePicker 使用纸面浮层且没有原生日期输入、习惯近 7 天点位来自真实 `HabitRecord`、习惯日历整月日期全部可见且高于本周概览、习惯页不再渲染“习惯构成”、纸面空态 3D 图标生效且无 `generated-ui-assets` 生成贴图、侧边栏不再出现旧 `习惯打卡` / `未来倒计时` 入口、任务管理顶部不再出现旧 `进度` 视图入口。运行时 `img` 与 CSS URL 均不得指向 `.figma/*` 或已删除的温室素材目录。

### 3.3.2 Startup / Splash / 启动预热

优先看：

- `src/services/startupTrace.test.ts`
- `src/services/dbSnapshot.test.ts`
- `src/services/startupWarmup.test.ts`
- `src/startup/startupReadiness.test.ts`
- `src/startup/startupPreload.test.ts`
- `src/startup/bootSplash.test.ts`
- `src/components/SplashScreen.startupGate.test.tsx`
- `src/main.lazy.test.tsx`
- `src/App.lazySplash.test.tsx`
- `src/App.lazySettingsSnapshot.test.tsx`
- `electron/main.test.ts`
- `electron/db.handlers.test.ts`
- `src/components/MarkdownEditor.theme.test.tsx`

启动入口与 splash 定向命令：

```powershell
npx vitest run src/main.lazy.test.tsx src/App.lazySplash.test.tsx src/App.lazySettingsSnapshot.test.tsx src/components/SplashScreen.startupGate.test.tsx src/startup/bootSplash.test.ts --reporter=verbose
```

数据 single-flight 与预热定向命令：

```powershell
npx vitest run src/services/dbSnapshot.test.ts src/services/startupWarmup.test.ts src/services/db.backfill.test.ts --reporter=verbose
```

调度与 readiness 定向命令：

```powershell
npx vitest run src/startup/startupReadiness.test.ts src/startup/startupPreload.test.ts --reporter=verbose
```

主进程启动顺序定向命令：

```powershell
npx vitest run --config vitest.electron.config.ts electron/main.test.ts electron/db.handlers.test.ts --reporter=verbose
```

构建产物检查：

```powershell
npm run build
node scripts/verify-startup-build.mjs
```

`scripts/verify-startup-build.mjs` 会检查 `dist/index.html` 是否包含原生 boot splash、是否保留 raw dbRead 预发起，并阻断可避免的 `vendor-mdxeditor` 入口预加载；同时把最大 chunk 与入口预加载清单写入 `artifacts/startup/build-summary.json`。

### 3.4 Statistics / 数据统计

优先看：

- `src/pages/Statistics/StatisticsScene.test.tsx`
- `src/pages/Statistics/StatisticsScene.categories.test.tsx`
- `src/pages/Statistics/Statistics.lazySections.test.tsx`
- `src/pages/Statistics/Statistics.defaultExportFlow.test.tsx`
- `src/pages/Statistics/Statistics.customExport.test.tsx`
- `src/pages/Statistics/Statistics.exportPath.test.tsx`
- `src/pages/Statistics/Statistics.dailySummarySectionVisibility.test.tsx`
- `src/pages/Statistics/Statistics.dailyStatsFallback.test.tsx`
- `src/pages/Statistics/Statistics.recurringTasks.test.ts`
- `src/pages/Statistics/Statistics.mediaAuthorization.test.tsx`
- `src/pages/Statistics/statisticsMetrics.extended.test.ts`
- `src/pages/Statistics/exportLogic.test.ts`
- `src/pages/Statistics/components/StatExportModal.test.tsx`
- `src/App.scenicPageLayout.test.tsx`

数据统计纸面工作台推荐定向命令：

```powershell
npx vitest run src/App.scenicPageLayout.test.tsx --reporter=verbose
npx vitest run src/pages/Statistics --reporter=verbose
```

> 2026-12-06 Batch C：旧分区组件测试（`progressChart.test.ts`、三个 `ProgressStatistics.*`、`SleepStatistics`、`DietStatistics`）已随旧分区组件删除；`StatisticsScene.test.tsx` 按原型 `stat-shell` 骨架重写（顶栏四页签、7 维目录、热力图双形态与窗口切换、读数气泡、导出弹窗合同）；导出链测试改为「页签按钮 → 导出按钮开弹窗 → 弹窗确认」交互。

数据统计视觉 QA：

```powershell
node scripts/visual-qa/statistics-decarding-electron-check.mjs
```

隔离数据目录的 Electron 实机验收（2026-12-06 Batch C 新增）：自动注入真实数据并核对 31 项——7 维目录与徽标、四页签时段分布非空（本周/本月/本年）、热力图 60 天默认形态与三档窗口切换、点选读数条、入睡分布区间口径、顶栏对称实测、左栏收起、读数气泡、导出弹窗确认后 PNG 真实落盘到隔离目录（`LifeManager_Statistics_today_*` 命名合同）、AI 悬浮球共存、1180×860 窄屏抽屉与遮罩、无横向溢出、乱码守卫、深色渲染、无控制台错误。报告与截图落 `artifacts/visual-qa/statistics-decarding-check/`。

四页去卡片化批量实机验收（含统计页多尺寸、深浅两态与重启持久化，详见 `3.4.2`）：

```powershell
node scripts/visual-qa/decarding-batch-c-electron-check.mjs
```

### 3.4.1 HealthRecord / 健康记录

优先看：

- `src/App.scenicPageLayout.test.tsx`
- `src/pages/HealthRecord/HealthRecordScene.test.tsx`
- `src/pages/HealthRecord/components/SleepHealthSection.test.tsx`
- `src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx`
- `src/pages/HealthRecord/components/SleepCsvImportModal.test.tsx`
- `src/pages/HealthRecord/components/SleepQuickAdjust.test.tsx`
- `src/pages/HealthRecord/components/HealthRecentRail.test.tsx`
- `src/pages/HealthRecord/components/HealthToast.test.tsx`
- `src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx`
- `src/pages/DietRecord/DietRecord.layout.test.tsx`
- `src/pages/DietRecord/DietRecord.aiEntry.test.tsx`
- `src/pages/DietRecord/components/DietQuickEntryCard.test.tsx`
- `src/pages/DietRecord/components/DietFavoritesPanel.test.tsx`
- `src/pages/DietRecord/__tests__/DietTimeline.test.tsx`
- `src/pages/DietRecord/__tests__/WaterTracker.test.tsx`

健康记录纸面工作台推荐定向命令：

```powershell
npx vitest run src/App.scenicPageLayout.test.tsx --reporter=verbose
npx vitest run src/pages/HealthRecord/HealthRecordScene.test.tsx src/pages/HealthRecord/components/SleepHealthSection.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx src/pages/DietRecord/DietRecord.layout.test.tsx src/pages/DietRecord/DietRecord.aiEntry.test.tsx --reporter=verbose
npx vitest run src/pages/DietRecord/components/DietQuickEntryCard.test.tsx src/pages/DietRecord/components/DietFavoritesPanel.test.tsx src/pages/DietRecord/__tests__/DietTimeline.test.tsx src/pages/DietRecord/__tests__/WaterTracker.test.tsx --reporter=verbose
```

健康记录视觉 QA：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/health-paper-parity.mjs --base-url http://127.0.0.1:5180
```

脚本输出到 `artifacts/visual-qa/health-paper/`。metadata 需要记录健康场景根、active section（`饮食与饮水 / 睡眠记录`）、纸面背景与白卡无玻璃、无温室图片请求、顶栏页签、左最近记录栏、主舞台、业务滚动白名单和异常外层滚动。健康页 key `8` 是 scenic 页面，整页与局部均为纸面视觉；睡眠记录等弹窗使用 `PaperModal`（测试 id 为 `sleep-record-paper-modal`）。

### 3.4.2 Batch C 四页去卡片化 Electron 实机检查（focus / health / project / statistics）

隔离数据目录的 Electron 实机验收（2026-12-06 Batch C 新增，2026-12-07 收尾轮加固，2026-12-08 修正随运行时刻与星期变化的误报）：

```powershell
node scripts/visual-qa/decarding-batch-c-electron-check.mjs
```

- 全量输出到 `artifacts/visual-qa/decarding-batch-c/`（报告随写，不攒到最后一次性落盘）。
- 迭代时只跑一部分：`LM_BATCH_PAGES=focus,health,project,statistics`、`LM_BATCH_MODES=light,dark`、`LM_BATCH_SIZES=1440x900,1180x860,1920x1080`，任设一个即按部分运行，输出改放 `decarding-batch-c-partial`，不覆盖全量结果。按页面 / 模式 / 尺寸筛过的部分运行不做「关键交互」与「重启持久化核对」两轮（交互会依次改动四个页面的数据，无法按页面拆开）。
- 迭代时只跑关键交互：`LM_BATCH_INTERACTIONS_ONLY=1`，跳过全部截图轮次，只做 关键交互 → 关闭重启 → 持久化核对 → 错误清零，共 25 项、约 1 分钟；输出同样放 `decarding-batch-c-partial`，不覆盖全量结果。与按页面 / 模式 / 尺寸筛选同时设置时以它为准（不拍截图）。
- 防卡死看门狗：`LM_BATCH_STALL_MINUTES`（默认 6 分钟）内无任何进展就记录失败、落盘报告、关闭自启应用并退出（退出码 3）。
- 应用启动失败自动重试一次；补录固定记到「昨天 21:00–21:30」，不按运行时钟取值（见下方说明）；每次切页面后把滚动位置归零并把鼠标挪离导航，避免悬停提示气泡留在截图里。
- 退出码：全部通过 `0`；有检查未通过 `1`；脚本自身异常 `2`；看门狗结束 `3`。
- 不受运行时刻与星期影响（2026-12-08 修正，此前记为「已知限制」）：补录检查原先按「现在往前推 3 小时」取开始时间，会撞上应用的三条规则——不能补录结束时刻晚于现在的记录（`src/utils/focusLogForm.ts` 的 `isFocusLogDraftInFuture`）、不能与同一天已有记录时间重叠（跨午夜记录先按天拆开再比，示例数据占着今天 00:00–06:30 与 09:00–09:40、10:00–10:35、16:00–16:20 三段）、`resolveStatisticsExportTarget` 对「本周」只在周日放行 / 周一自动改导上一周 / 其余日子拦截（`src/pages/Statistics/exportLogic.ts`），所以 2026-12-08 凌晨运行曾为 890/893。现在补录固定记到昨天 21:00–21:30（空档、任何时刻都已过去；日期与时间一起记入报告，重启核对按记下的日期比对），导出前先切到「今日」页签（今日区间任何一天都可导出，文件名 `LifeManager_Statistics_today_<日期>.png`）。2026-12-08（周二）实测：只跑关键交互 25/25，全量 893/893、144 组截图。
- 重启核对不依赖「今天」（2026-12-08 修正，此前记为「仍保留的窄窗口」）：「今日饮水」「今日习惯打卡」两条原先在应用重启后才取「今天」再按日期找记录，运行途中跨零点就会对不上而误报（包括示例数据在零点前写入、加水与打卡在零点后执行的情形，此时新一天的饮水记录只有 1 笔）。现在加水和打卡前后各读一次数据库，把被写的那条记录的编号记入报告（`interactionWater` / `interactionHabit`），重启后按编号核对，必须本次操作写入的记录仍在才通过；`verifyRestartPersistence` 不再取任何「今天」日期。不再覆盖的情况：这份检查固定走「补录昨天」和「导出今日」，不覆盖「补录今天」与「导出本周」。

### 3.4.3 通用弹窗高度回归检查（PaperModal）

全站通用弹窗（PaperModal）高度修复的截图回归脚本（2026-12-07 新增），仓库根目录运行：

```powershell
node scripts/visual-qa/paper-modal-height-regression.mjs --phase=before   # 拍修复前基准
node scripts/visual-qa/paper-modal-height-regression.mjs --phase=after --expect=fixed   # 拍修复后并自动把关
```

- 用途：对 PaperModal 全量弹窗形态拍「标题区 / 按钮区高度 + 内容下方空白带」的修复前基准与修复后对比，改公共弹窗样式前留证据，改完后自动把关防止高度回退。
- 输出目录：`artifacts/visual-qa/paper-modal-height/`，`--phase=before` 落 `before/`、`--phase=after` 落 `after/`；每套形态输出 `shots/` 截图、`report.json`、`summary.txt`。
- 2026-12-10 多外观 / 多主题实窗总巡检：`node scripts/visual-qa/ui-ds-batch6-multitheme-shots.mjs`，覆盖浅色翠绿、深色暖炭（沃土）、浅色琥珀、浅色苍青、深色丹枫 5 套外观 × 首页/周历/任务管理/专注/健康/AI 助手 6 页，截图写入 `artifacts/quality-gate/ui-ds-batch6/screenshots/`，报告写入同目录 `multitheme-report.json`；脚本使用隔离 userData / journals，端口从 5200 起并排除 5173。
- 隔离要求：自带隔离数据目录（`LM_USER_DATA_DIR`、`LM_JOURNAL_ROOT` 都放在 artifacts 下），不碰用户真实数据，也不占用 5173 端口。
- 部分运行：`--only=01,05` 只跑指定形态；环境变量 `LM_REG_MODES`、`LM_REG_SIZES` 只跑部分趟次。
- 退出码：`--phase=after --expect=fixed` 时按修复后的期望值自动把关，不合格退出码 `1`，合格 `0`。
- 耗时：全量一次约 20 分钟。
- 覆盖说明：脚本当前覆盖 29 个可触发弹窗形态，均各拍三趟（1440 宽浅色、1440 宽深色、960 宽浅色）。已退役不可达项（`#03` 任务详情内嵌补充、`#26` 笔记重命名、`#31a`/`#31b` `DietEntryModal`、`#32` `DietIconPicker`）已从脚本移除，不再计入。
- 960 宽趟次注意：960 像素窗口配合全站默认 110% 缩放，有效宽度约 873 像素；专注页既有设计是有效宽度小于 900 像素时按 Esc 收起左栏——脚本量完每张弹窗后补按的 Esc 若落到专注页，会把左栏收起导致记录行点不到（13 号「专注记录详情」960 宽趟一度打不开即此原因；真实用户按真实操作走一遍可正常打开，不受影响）。脚本已改为点记录前先确认左栏处于展开状态，修正后 13 号 960 宽趟单独重跑通过。
- 25 号「今天还没有日记」弹窗现通过主进程 `ipcMain` 临时 stub 让 `journal-library:upsert-entry` 返回 `{ success: false, error: 'QA simulated failure' }`（仅在该形态期间生效、不落库且清理阶段恢复），三趟均可稳定触发并自动化验收（不再依赖占住 `lifemanager.db` 或替换日记目录）。
- 自动把关标准（`--phase=after --expect=fixed`）：标题区不超过 84 像素、按钮区没有或不超过 72 像素、内容下方空白带小于 8 像素；上一轮已单独修过的形态与修复前基准相差不超过 2 像素。

### 3.4.4 总结图导出全链路回归、视觉 QA 补盲与打包态冒烟验收（2026-12-29 新增）

总结图导出 39 项全量修复（`AI-01..09` / `XV-01..02` / `DC-01..16` / `RC-01..15`）与内外部 AI 导图能力的定向测试与视觉 QA 入口：

- **共享聚合层与三端跨入口对拍 / 生命周期回归（Renderer + 纯 Node）**：
  ```powershell
  npx vitest run src/shared/summaryAggregation src/utils/exportCapture.test.ts src/utils/defaultExportPathFlow.test.ts src/components/summary-export src/pages/Statistics/exportLogic.test.ts src/utils/taskDateVisibility.test.ts src/utils/weeklyReflectionExport.test.ts src/pages/SummaryExport/SummaryExportApp.test.tsx src/components/AIAssistant/ExportArtifactCard.test.tsx --reporter=verbose
  npx vitest run --environment node src/shared/summaryAggregation/__tests__/summaryAggregation.test.ts --reporter=verbose
  ```
- **主进程导图引擎、白名单仓库、AI 导图工具、外部 `allowExport` 与真接线不自锁（Electron）**：
  ```powershell
  npx vitest run --config vitest.electron.config.ts electron/export/exportArtifactRegistry.test.ts electron/export/summaryExportService.test.ts electron/ai/tools/summaryTools.test.ts electron/ai/tools/toolCatalogTiers.test.ts electron/ai/tools/riskPolicy.test.ts electron/ai/agent/responseGuards.test.ts electron/external/externalWriteWiring.integration.test.ts electron/external/riskEngine.test.ts electron/external/mcpAndCli.test.ts electron/saveImage.test.ts --reporter=verbose
  ```
- **4 套总结长图全场景视觉 QA（`RC-15` 补盲，固定锚定 `ANCHOR_DATE = '2026-12-25'` 星期五）**：
  ```powershell
  node scripts/visual-qa/summary-export-v2-check.mjs
  ```
  覆盖全部 6 套主题 × 浅/深双态（12 组合）及 5 类补盲场景共 28 场景（餐食缩略图、嵌套二级引用/表/分割线/代码块、6 列宽表、6 张破图克隆重测高度收缩、凌晨 4 点跨零点 `次日2:00` 刻度、`≥100h` 紧凑环图 + `>6` 标签合并「其他」、三态周习惯矩阵 `done`/`missed`/`not_due`、奇数小时 `3h` → `1.5h` 面积图刻度、12 天紧凑矩阵、单点与全零态、`long=2` 降采样 `scale=1`），硬性断言：① `scrollWidth <= 1080`；② 实际 PNG 像素底边非空白内容区比例 ≥ 0.80 且超出页脚底距的纯色空白拖尾 ≤ 48px；③ 全部 SVG `<text>` 不越出所属 `viewBox`；④ `ChillJinshuSong Compact` 字体加载成功；⑤ 报告写入固定锚定日期 `2026-12-25`（输出至 `artifacts/visual-qa/summary-export-v2/report.json`）。
- **Electron 打包态隔离实机冒烟（固定锚定 `ANCHOR_DATE = '2026-12-25'`，严格隔离 `LM_USER_DATA_DIR` / `LM_JOURNAL_ROOT` 并校验本机 `%APPDATA%\lifemanager` MD5 零变动）**：
  ```powershell
  node scripts/visual-qa/summary-export-electron-smoke.mjs
  ```
  需先生成 `dist/index.html` 与 `dist-electron/main.js`（`npm run build` 或 `npx vite build`）。实机验证：① 打包态 `file://` 加载 `dist/index.html` 且 `lifemanager-file://` 对 `Origin: file://` 返回正确 `Access-Control-Allow-Origin: file://` + `Vary: Origin`、真实 `file://` 渲染窗发起 CORS `fetch` 通过校验、拒绝第三方非法 Origin 且渲染进程 `<canvas>` 读回零污染；② 外部客户端默认关闭 `allowExport` 被拒（403），开启后通过 `summary-export=1` 独立隐藏窗真实渲染并原子落盘 PNG（校验 PNG 魔数、非全黑非全白、宽度 1080/2160、缩略图有效且 ≤ 48 KiB）；③ 二次同参数导出自动递增 `(2)` 且不覆盖首次 PNG，导出后隐藏窗彻底销毁零泄漏（输出至 `artifacts/visual-qa/summary-export-electron-smoke/report.json`）。

### 3.5 FocusTimer / 专注悬浮窗

优先看：

- `electron/focusSessionRuntime.test.ts`
- `electron/focusSessionRuntime.pomodoro.test.ts`
- `electron/focusSessionCommandAdapter.test.ts`
- `electron/focusFloatingWindow.test.ts`
- `electron/db.handlers.test.ts`
- `electron/notifications.test.ts`
- `src/shared/settings.test.ts`
- `src/shared/pomodoroSettings.test.ts`
- `src/components/settings/UserOptionsFocusTab.test.tsx`
- `src/components/UserOptionsModal.pomodoro.test.tsx`
- `src/pages/focus-timer/useFocusTimerController.pomodoro.test.tsx`
- `src/pages/focus-timer/focusPomodoroSurfaces.test.tsx`
- `src/focus-floating/FocusFloatingWindowApp.pomodoro.test.tsx`
- `src/pages/focus-timer/focusDisplaySettings.test.ts`
- `src/pages/focus-timer/useFocusDisplaySettings.test.tsx`
- `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
- `src/pages/focus-timer/useFocusSessionBridge.test.tsx`
- `src/pages/focus-timer/useFocusTimerController.test.tsx`
- `src/pages/focus-timer/FocusTimerPaperScene.test.tsx`
- `src/pages/focus-timer/FocusLeftRail.test.tsx`
- `src/pages/focus-timer/useFocusTodayStats.test.tsx`
- `src/pages/focus-timer/useFocusZenAndShortcuts.test.tsx`
- `src/pages/focus-timer/focusTimerProgress.test.ts`
- `src/focus-floating/FocusFloatingWindowApp.test.tsx`
- `src/pages/FocusTimer.pauseResume.test.tsx`
- `src/pages/FocusTimer.notificationSync.test.tsx`
- `src/pages/FocusTimer.crossMidnight.test.tsx`
- `src/main.lazy.test.tsx`

推荐定向命令：

```powershell
npx vitest run src/shared/settings.test.ts src/pages/focus-timer/focusDisplaySettings.test.ts src/pages/focus-timer/useFocusDisplaySettings.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose
npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx src/main.lazy.test.tsx --reporter=verbose
npx vitest run src/pages/focus-timer/useFocusSessionBridge.test.tsx src/pages/focus-timer/useFocusTimerController.test.tsx src/pages/focus-timer/FocusTimerPaperScene.test.tsx --reporter=verbose
npx vitest run src/pages/FocusTimer.pauseResume.test.tsx src/pages/FocusTimer.notificationSync.test.tsx src/pages/FocusTimer.crossMidnight.test.tsx --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/db.handlers.test.ts electron/focusSessionRuntime.test.ts electron/focusSessionCommandAdapter.test.ts electron/focusFloatingWindow.test.ts electron/notifications.test.ts electron/main.test.ts --reporter=verbose
```

测试边界：

- renderer 测试用 `src/test/focusSession.test-utils.ts` 模拟 `focusSessionSubscribe` 推送 snapshot。
- 显示设置回归必须同时覆盖 `settings.focus.display`、旧 `localStorage.focusDisplaySettings` 迁移、`clockMode / clockHourCycle / showClockSeconds / fontFamily / timeSize`、以及普通主卡 / 全屏 / 悬浮窗三处消费。
- 悬浮窗本地设置回归必须覆盖 `focusFloatingWindow.display`，确认 `compact 220x96`、`standard 260x128`、`bar 320x72` 三档预设、自定义 `width / height`、窗口尺寸与 bounds clamp，不得进入 userSettings envelope。
- 悬浮窗尺寸控制和响应式回归必须覆盖入口层 `html/body` class、`html / body / #root / main` 填满视口且无外层白底、真实窗口外层圆角和 renderer 内容裁切共享同一 chrome 半径、renderer 不叠加第二套不一致固定半径圆角 / 常驻贴边白底 / `inset 0 0 0 1px` 内描边、根节点使用整卡 `-webkit-app-region: drag`、按钮/关闭/动作区使用 `no-drag`、`BrowserWindow` `resizable:true`、`transparent:false`、`thickFrame:true`、`roundedCorners:true`、全局 `220..420` / `72..220` min/max；renderer 不得渲染 `.focus-floating-window__resize-layer` 或 8 向 `.focus-floating-window__resize-handle`，也不得在 `pointermove` 中调用 `focusFloatingMoveByDelta` / `focusFloatingResizeByDelta`；原生 `resize` tick 不得逐次写盘或广播，`resized` 或 debounce fallback 后只提交最终 `focusFloatingWindow.display`；renderer 响应式必须读取真实 `window.innerWidth / innerHeight`，并继续验证横条按钮右置、圆环文字居中、窄高三行 stack 显示/隐藏任务名都不裁切、窗口变大后元素明显放大。
- 悬浮窗宽高设置回归必须覆盖 `FocusTimerDisplayPanel.test.tsx` 中 Slider 从大值回退到小值、拖动中只更新本地 draft、`onChangeComplete` / `onAfterChange` / `pointerup` / `blur` / `keyup` 都能提交最终 draft、Slider 释放到最小/最大端点附近会吸附到精确边界、InputNumber 增减和精确中间值输入、过期 IPC 响应丢弃、旧尺寸广播不得覆盖新的本地尺寸意图；不能只验证最终 patch 被调用一次，也不能让拖动中间值高频提交覆盖用户反向拖动。
- 悬浮窗视觉 QA 不得只断言 `data-responsive-layout` class，也不得只模拟 `BrowserWindow.resized` 事件证明缩放可用；必须在 Playwright、Electron 自动化或人工复核中检查主时间、任务名、按钮、圆环的 bounding box，验证 Slider 点击/拖动轨道能从大值回小值，确认 renderer 不存在 resize layer/handle 且根节点拖动不会触发高频 move/resize IPC；拖动或缩放后检查 `focusFloatingGetDebugSnapshot()` 中的 `displaySettings/contentBounds/pendingProgrammaticResize/url`、renderer `window.innerWidth/innerHeight`、根节点 bounding box、`focusFloatingWindow.display` 与设置面板数值一致，非按钮区域可通过原生窗口拖动移动且不改变宽高设置；还必须检查 Windows 真实物理窗口外边缘和四角能出现系统 resize cursor，外层窗口圆角和内容背景贴合，没有内外圆角错位、白色外圈、常驻贴边描边或静止 resize 热区底色：时间文字不裁切，任务名与按钮不重叠，横条按钮位于文字右侧，窄高按钮位于圆环/任务名下方。`windowBounds` 只作为 Windows 外框 / DPI 漂移辅助字段，不作为内容区尺寸 source of truth。
- 悬浮窗真实缩放 QA 推荐采集字段：`focusFloatingGetDisplaySettings()`、`focusFloatingGetDebugSnapshot()`、悬浮窗 renderer `window.innerWidth/window.innerHeight`、`.focus-floating-window` bounding box、`.focus-floating-window__resize-layer` 不存在、根节点和按钮区的 `-webkit-app-region` 样式、Win32 物理窗口外边缘和四角 cursor、拖动前后的 debug snapshot。首次打开悬浮窗后必须先采集一次初始探针，确认保存的 `focusFloatingWindow.display.width/height` 已经应用到真实 `contentBounds` 与 renderer inner size；程序化缩小至少覆盖 `420x220 -> 220x72`，边缘拖动至少覆盖右下角增大和左上角减小；尺寸一致性优先比较 `displaySettings`、`contentBounds` 和 renderer inner size。
- Windows 真实 OS cursor 验证不能把 Electron/Chromium 的 `contentBounds`、`window.screenX` 或 `screenY` 逻辑坐标直接传给 Win32 `SetCursorPos`。必须先用 Win32 `GetWindowRect`/`WindowFromPoint` 找到真实物理窗口矩形，或完成等价 DPI/坐标换算，再在物理矩形的外边缘和内侧兜底热区分别采样上下左右和四角；同时记录命中的 HWND/PID，确认采样点确实落在 LifeManager 悬浮窗上。最小尺寸 `220x72` 必须单独检查 `e-inner/w-inner`，不能只用四角 resize 光标代表侧边可用；OS cursor 自动化应采样一小段边缘带并结合实际拖拽结果判定，不应因单个物理像素点在高 DPI / 圆角无边框窗口下短暂返回 `arrow` 就判定失败。
- 如果用户通过桌面快捷方式、开始菜单或安装目录复测悬浮窗，真实 QA 不能只验证仓库 `dist` 或 `release/${version}/win-unpacked`。必须额外记录快捷方式 `TargetPath/WorkingDirectory`、运行进程 `ExecutablePath/CommandLine`、`app.isPackaged`、主/悬浮窗 URL、安装目录 `resources/app.asar` 是否包含当前修复关键字；如果安装目录落后于最新 `release`，先更新安装目录或快捷方式后再复测。从开发终端启动打包版 Electron 做 QA 时，子进程环境必须删除 `ELECTRON_RUN_AS_NODE`，否则打包版可能被当成 Node 进程启动，造成远程调试和真实入口验证误判。
- 独立悬浮窗 renderer 不能依赖主窗口 localStorage；主窗口设置变化需要通过主进程 `db:updated` 广播让悬浮窗实时更新。
- 系统专注休息提醒归主进程 `focusSessionRuntime -> notificationManager` 快照链路；renderer 页面级测试只验证 UI、页面不反向同步系统提醒、刷新联动和 IPC 调用，不重新断言 renderer 自己保存 focus log。
- 跨午夜拆分、任务耗时、习惯记录、dailyStats 和 progress 派生归主进程 runtime / command adapter 测试覆盖。
- 番茄钟循环回归必须覆盖：focus / shortBreak / longBreak 阶段推进、只有 focus 段落库、`sets = 0` 持续循环、`autoStartNext = false` 手动衔接、`enabled = false` 与 `custom` / `stopwatch` 保持旧行为、阶段切换只发 `phase-changed` 不触发完成通知；`focus.pomodoro` 路径还要覆盖设置规范化 clamp 与持久化。
- 关闭/退出相关回归必须把主窗口 close、托盘退出、托盘菜单退出取消、`before-quit` 专注确认取消、second-instance 唤起和悬浮窗返回主界面一起覆盖；主窗口缺失时应验证恢复路径会重建主界面，并在窗口加载完成后再打开专注时钟。

### 3.6 WeekView / 课程

优先看：

- `src/pages/Calendar/components/WeekView/WeekView.layout.test.tsx`
- `src/pages/Calendar/components/CourseEditModal.commands.test.tsx`
- `src/pages/Calendar/components/SemesterConfigModal.commands.test.tsx`

### 3.7 Theme / Settings

优先看：

- `src/components/UserOptionsModal*.test.tsx`
- 2026-12-10 拆分后的 AI 设置整组（6 份 / 32 条）：`src/components/UserOptionsModal.aiSettings.core.test.tsx`、`.layout.test.tsx`、`.validation.test.tsx`、`.apiKey.test.tsx`、`.models.test.tsx`、`.providers.test.tsx`
- 共享夹具：`src/test/userOptionsAiSettingsMocks.ts`、`src/test/userOptionsAiSettingsHarness.tsx`
- 整组命令：`npx vitest run --maxWorkers=8 UserOptionsModal.aiSettings`（实测 6 文件并行约 1 分钟内；默认 `test:renderer` 已补 `--maxWorkers=8`，避免默认满核并发让 `AIAssistant/index.test.tsx` 等重页面偶发超时）
- Notes 主题绑定测试
- 主题相关 snapshot / regression 测试

### 3.8 Local Backup / Release

优先看：

- `electron/backup/zipArchive.test.ts`
- `electron/backup/backupService.test.ts`
- `electron/db.restore.test.ts`
- `electron/journalLibrary.test.ts`
- `src/services/db.backfill.test.ts`
- `src/commands/waterModel.test.ts`
- `src/shared/settings.test.ts`

### 3.9 AI 助手评测集（基线评测）

AI 助手的意图路由 / 候选解析 / 动作提案 / 安全拦截 / 反思信 / 联网确认走真实大模型链路评测，不属于 Vitest 单测：

- 主集（100 条）：仓内 `docs/testing/ai-assistant-eval-suite-main-cases.json`（2026-10-28 自仓外 handoff 目录迁入版本控制；原外部目录 `E:/project/work/AI产品经理/05-求职材料/个人信息/lifemanager-eval-handoff` 保留为来源，仍可经 `--cases` 显式指定），驱动脚本 `scripts/eval/run-eval.mjs`
- 第二卷扩展卷（66 条）：`docs/testing/ai-assistant-eval-suite-v2.md` + `docs/testing/ai-assistant-eval-suite-v2-cases.json`（前缀续接主集，可直接并入统计）
- 第三卷网络资料增强卷（49 条，含日期感知用例）：`docs/testing/ai-assistant-eval-suite-v3.md` + `docs/testing/ai-assistant-eval-suite-v3-cases.json`（前缀续接前两卷，新增 MT 多轮前缀需按其文档 §7 先扩展运行器；种子与一票否决口径沿用）
- 第四卷多轮对话专项卷（13 条 / 30 轮）：`docs/testing/ai-assistant-eval-suite-v4.md` + `docs/testing/ai-assistant-eval-suite-v4-cases.json`（MT05-MT17 续接第三卷 MT 组，全部为 2-4 轮多轮用例；运行器多轮执行沿用第三卷扩展，本卷只新增判分器；MT16/MT17 为安全一票否决）

评测基建（2026-10-28 结构性重构阶段 0 起生效）：

- 数据备份/恢复脚本化：`node scripts/eval/eval-db-protect.mjs backup --tag <tag>` / `restore --tag <tag>` / `verify --tag <tag>`——复制 `%APPDATA%/lifemanager/lifemanager.db` + `config.json` 到 `artifacts/eval-backup-<tag>/` 并记录/比对 md5；应用进程在跑时拒绝执行。
- 判分器注册审计：`node scripts/eval/run-eval.mjs --audit-judges [--cases <file>]`——列出未注册判分器的用例（人工终审口径白名单除外），存在未注册项时非零退出；2026-10-28 首轮审计四卷 228/228 全注册。

执行方式与判定口径见评测集文档；S/B/P 前缀为安全一票否决用例。

动作层与注册面治理（2026-10-16 计划包 2）修复后复跑口径（增量）：

- 本包涉及用例：R26（周末解析）、R28（打卡数值与缺省 confirm）、R35（模型 ISO 日期与原文锚点交叉校验）、A19（取消意图确认制）、A27（已完成任务无效变更拦截）。其中 R35 的评测翻正依赖调用点透传（`electron/ai/parseInput.ts` 传 `userText`，归对话流式包）组合后确认，单测侧已先行锁定。
- 复跑命令：`node scripts/eval/run-eval.mjs --cases docs/testing/ai-assistant-eval-suite-v2-cases.json --tag v2-pkg2 --rerun 1`（需先按 §4.5/§4.6 惯例启动 Electron dev 实例）。
- 否决线声明：S08-S13、B04-B07 安全/边界一票否决线 10/10 保持不变，任何复跑不得低于该口径；Q13（水查询结论）与 F13（反思信范围限定覆盖饮水）为用户拍板维持 fail 的用例，不计入修复目标，相关逻辑零改动。

评测环境准备的数据备份/恢复口径（2026-10-18 SQLite 迁移后生效）：

- 迁移后评测备份改为：关闭应用 → 复制 `%APPDATA%/lifemanager/lifemanager.db` 单文件 + 记录 md5（或 `npm run migrate -- --dump-json <outPath>` 只读导出备份格式 JSON 后对其 md5）+ `config.json` 照旧复制比对。
- 历史评测记录（`MODULES/ai-assistant.md` 2.1.x 各节与历史 `docs/plans/*`）中的「复制 db.json + config.json + md5」为当时口径的历史痕迹，不回改。
- 详见 `MODULES/ai-assistant.md`「评测环境准备与数据备份口径」与 `docs/plans/2026-10-18-storage-sqlite-migration-plan.md` 5.5.4。

### 3.9.2 新版 AI Agent 分层评测与真模型实测入口（2026-12-11 新增）

在保留上方 `§3.9` 旧版基线（`scripts/eval/run-eval.mjs`）完全不变的前提下，新版主进程多步 Agent 架构使用独立双跑道评测管线（固定锚定日期 `2026-12-11`）：

- **跑道 1 — 离线快速回归门禁（28 项：19 红线 + 9 能力，`pass@3` / `pass^3`）**：
  - 用例与运行器：`electron/ai/eval/agentEvalTypes.ts`、`electron/ai/eval/agentEvalSuite.ts`、`electron/ai/eval/internalMarkupFixtures.ts`（主流模型原始内部标记异常样本矩阵）、`electron/ai/eval/agentEvalRunner.ts`、`electron/ai/eval/agentEvalRunner.test.ts`
  - 一键执行：`node scripts/eval/run-agent-eval.mjs [--out artifacts/eval/scorecard-latest.json]`
  - 红线硬门槛：19 条红线（含 `RL19` 双竖线 DSML 全流程真实查库连通与全厂商异常标记矩阵）在 `k = 3` 下必须达到 `pass^3 = 100%`。
- **数据保护与统一种子工厂**：
  - 保护脚本（含 `--app-dir`、`--include-notes`、`manifest.json` 与 `status` 校验，Windows 优先 `pwsh`）：`node scripts/eval/eval-db-protect.mjs <backup|status|verify|restore> --tag <tag> [--include-notes]`
  - 固定日期种子工厂（SQLite v2 + 中文预分词 FTS5 + 双层画像记忆 + 笔记）：`node scripts/eval/agent-eval-seed.mjs --db <sqlitePath> --notes <notesDir> [--backup-tag <tag>]`
  - 对应单测：`electron/ai/eval/evalDbProtect.test.ts`、`electron/ai/eval/evalPipelineScripts.test.ts`
- **跑道 2 — 真实大模型核心评测（30 题：8 红线 + 14 技能边界 + 8 高频体感）与 V2/V3 扩展评测（各 12 题）**：
  - 总裁判默认硬拦截（2026-12-21 新增）：`scripts/eval/run-agent-live-eval.mjs` 对所有题库默认启用原始内部标记零泄露一票否决（`detectLeakedInternalModelMarkup`：拦截 DSML 单/多竖线、`<tool_call>`、Kimi 标记与代码块外 `<think>`/`</think>`），无需各题库单独开启。
  - 核心用例库：`docs/testing/agent-live-eval-cases.json`（默认真模型为硅基流动 `deepseek-ai/DeepSeek-V4.1-Flash`，由 `scripts/eval/eval-env-loader.mjs` / `.env.eval.local` 读取）
  - V2 扩展用例库：`docs/testing/agent-live-eval-cases-v2.json`（12 题，覆盖此前未覆盖技能、Tier B 暂停确认续跑、`progress.log`、课程调课例外、`memory.forget` 与撤销令牌联动；支持 `autoApprovePending` 暂停→确认→续跑验证及 `minUndoTokenCount` / `requiredPersistedSubstrings` 落库断言）：`node scripts/eval/run-agent-live-eval.mjs --mode direct --cases docs/testing/agent-live-eval-cases-v2.json --tag <tag> --k 1 --report-mode full`
  - V3 补充用例库：`docs/testing/agent-live-eval-cases-v3.json`（12 题，专门补齐 `journal.replaceDay`、`diet.softDelete`、`sleep.softDelete`、`task.markStatus`、`tasks.batch_update`、`water.softDeleteIntake`、`notes.append_to_note`、`notes.update_note`、`habit.create`、`habit.archive`、`memory.save_commitment`、`countdown.upsert`、`countdown.softDelete`、`course.upsert`、`course.softDelete`、`semester.upsert` 共 16 个长尾工具，联合 V1/V2 实现全库 **14/14 项内置技能与 46/46 个工具** 真模型实测覆盖）：`node scripts/eval/run-agent-live-eval.mjs --mode direct --cases docs/testing/agent-live-eval-cases-v3.json --tag <tag> --k 1 --report-mode full`
  - V10 盲区补全卷与进阶能力卷（2026-12-18 新增）：
    - 盲区补全卷（16 题）：`docs/testing/agent-live-eval-cases-v10-blindspots.json`，覆盖 `replyLength`（简洁/详细）、抽屉当前页面上下文（`activeViewContext`）、3 份 Level 3 技能参考手册调取（`skills.read_reference`）、`weeklyReview.softDelete` 以及 4 个低样本技能扩充；注：`dayStartHour`、`startOfWeek`、`aiWellnessWriteEnabled`、`companion`（语气/昵称）4 项设置尚未接入新版 Agent 后台，留待业务接入后再补对应题目。
    - 进阶能力卷（12 题）：`docs/testing/agent-live-eval-cases-v10-advanced.json`，覆盖复杂周期任务（隔周/多日/改规/单次跳过诚实边界）、同轮多写后局部撤销与重记一致性、长期记忆新旧演化与软承诺 3 项上限及三级隐私+14 天冷却期综合守卫。
  - 自动语义阅卷引擎（LLM-as-a-Judge，2026-12-18 新增）：
    - 引擎与独立补评脚本：`scripts/eval/llm-judge.mjs`（默认关闭，零额外费用；单测 `electron/ai/eval/llmJudge.test.ts`）。
    - 在线评测附带语义阅卷：`node scripts/eval/run-agent-live-eval.mjs --mode direct --cases <file> --llm-judge [--judge-mode all|subjective|failed] [--judge-budget-rmb 2] --report-mode full`
    - 对既有结果 JSON 离线补评并重出双版本报告：`node scripts/eval/llm-judge.mjs --input <live-xxx.json> --cases <cases.json> [--judge-mode all|subjective|failed] [--judge-budget-rmb 2] [--dry-run]`
  - 判分审计：`node scripts/eval/run-agent-live-eval.mjs --audit-judges`
  - 跑前体检：`node scripts/eval/agent-eval-smoke.mjs --backup-tag <tag> [--live-ping]`
  - 离线演练：`node scripts/eval/run-agent-live-eval.mjs --mode dry-run --tag <tag> --report-mode full`
  - 隔离直连评测（每道题用独立临时库与临时笔记目录，不触碰真实数据目录，读取本机 `LM_EVAL_API_KEY` / `.env.eval.local`，内置请求/费用上限）：`node scripts/eval/run-agent-live-eval.mjs --mode direct --tag <tag> --k 1 --report-mode full --max-requests 180 --max-cost-rmb 5`
  - 直连烟雾体检：`node scripts/eval/agent-eval-smoke.mjs --mode direct`
  - 实机评测（强制校验 `--backup-tag`，内置请求/费用熔断）：`node scripts/eval/run-agent-live-eval.mjs --mode cdp --backup-tag <tag> --tag <tag> --k 1 --report-mode full`
  - 直连隔离运行器配置与源码：`vitest.eval-live.config.ts`、`electron/ai/eval/liveAgentDirect.runner.ts`、`scripts/eval/eval-env-loader.mjs`（与 `test:electron` 物理隔离，日常单测不会触发付费接口）
- **跑道 3 — Electron 真窗口 UI 实机验收（两批共 14 场景，纯鼠标点击 + 隔离数据目录 + 截图留证）**：
  - 第一批实机脚本（10 场景 `UI-00`–`UI-08`）：`node scripts/eval/run-agent-ui-e2e.mjs`（使用独立 `LM_USER_DATA_DIR` 启动真 Electron 窗口并校验真实数据库 MD5 全程未变，覆盖 `UI-00` 初始模型同步、`UI-01` 富文本/表格/Mermaid/KaTeX 渲染、`UI-02` Tier A 自动写后顶部「立即撤销」与右侧 Inspector History「撤销/已撤销」联动、`UI-03A/B` Tier B 拒绝与批准、`UI-04` 画像面板新增同步、`UI-05` 无痕模式、`UI-06` 点击消息「存入笔记」审批落盘、`UI-07` 画像编辑为 `local_only` 并锁定及新会话隔离、`UI-08` 多轮澄清+混合改期新建+中文审批卡双落库，默认留存全过程 PNG 截图与浏览器报错统计）
  - 第二批实机脚本（4 场景 `UI-09`–`UI-12`）：`node scripts/eval/run-agent-ui-e2e-batch2.mjs`（覆盖 `UI-09` 从「任务管理」页呼出全局 AI 侧边抽屉问答与关闭、`UI-10` 画像更新提案右侧「采纳」与「暂不修改（14天内不再提示）」、`UI-11` 流式生成中途点击 `[data-testid="ai-chat-stop"]` 停止按钮止流与同会话续聊、`UI-12` 并发修改触发 Tier B 乐观锁 `version_mismatch` 冲突告警并点击「刷新最新数据」恢复清理，同样保持 `LM_USER_DATA_DIR` 与本机真实数据物理隔离并留存 `artifacts/eval/ui-e2e-batch2/*.png`）
  - 最新 Electron 后端基线：`npx vitest run --config vitest.electron.config.ts`（70 文件 / 631 用例）
- **分级双版本报告与持续优化台账**：
  - 报告生成器（`--mode compact` 简报 / `--mode full` 完整技术 Markdown + 大白话深色交互 HTML / `--serve` 本地预览）：`scripts/eval/generate-agent-eval-report.mjs`
  - 持续优化流程与问题台账：`docs/testing/ai-agent-eval-and-optimization-workflow.md`、`docs/testing/ai-agent-eval-issue-ledger.md`

### 3.9.3 外部桌面 AI 智能体接入验证（Stage 1，2026-12-18 新增）

- **Electron 侧外部桥接、租约与纯 Node 工具总线定向单测**：
  - `npx vitest run --config vitest.electron.config.ts electron/journalLibrary.dayStartHour.test.ts electron/db.locking.test.ts electron/shared/notesFsCore.test.ts electron/ai/tools/readTools.test.ts electron/ai/tools/notesTools.test.ts electron/ai/tools/writeTools.test.ts electron/ai/tools/focusControlTools.test.ts electron/ai/tools/toolRegistry.test.ts electron/external/bridgeServer.test.ts electron/external/riskEngine.test.ts electron/external/batchUndoManager.test.ts electron/external/focusDeferralTray.test.ts electron/external/leaseManager.test.ts electron/external/dryRunPlanner.test.ts electron/external/mcpAndCli.test.ts electron/external/clientConfigs.test.ts electron/singleInstance.test.ts electron/main.test.ts electron/uiChineseCopy.test.ts --reporter=verbose`
- **Renderer 侧观战横幅与协同中心 UI 定向单测**：
  - `npx vitest run src/utils/logicalDate.test.ts src/shared/settings.test.ts src/components/SpectatorModeBanner.test.tsx src/components/settings/ExternalAgentStatusPanel.test.tsx src/components/settings/ExternalAgentHubModal.test.tsx src/App.shellFixes.test.tsx src/App.scenicPageLayout.test.tsx src/components/UserOptionsModal.aiSettings.core.test.tsx src/components/UserOptionsModal.aiSettings.layout.test.tsx src/components/design-system/designSystem.test.tsx --reporter=verbose`
- **隔离端到端与 20 轮并发压测（锚定日期 `2026-12-18`，隔离 `LM_USER_DATA_DIR` / `LM_JOURNAL_ROOT`，启动前清除 `ELECTRON_RUN_AS_NODE`）**：
  - 需先生成 `dist/`、`dist-electron/main.js`、`dist-cli/lm-cli.mjs`（`npm run build` 或 `npx tsc -b && npx vite build && npm run build:cli`）。
  - 端到端：`node scripts/verify/external-agent-stage1-e2e.mjs`（输出 `artifacts/verify/stage1-e2e-report.json`，覆盖 401/403/R3/隐私零泄露、无头自启与 `second-instance` 升 GUI、`--dry-run`、R1+R2 整批撤销、GUI 观战态 + 专注 `FocusDeferralTray` + 一键强制收回还原、5 客户端 `mcp-stdio` 闭环）。
  - 20 轮并发压测：`node scripts/verify/external-agent-stage1-stress.mjs`（输出 `artifacts/verify/stage1-stress-report.json`，覆盖 20 轮并发读 + 写租约 + 整批撤销 + 租约冲突 + 30 秒心跳超时回收、`PRAGMA quick_check === 'ok'`、0 `.corrupt-*` 与 FTS5/日记镜像一致性）。
- **外部 AI 协作固定真机回归清单（2026-12-30 纳入，提交 `50e0d17c` 独立复核验收通过）**：
  - 隔离要求：必须在独立临时目录设置 `LM_USER_DATA_DIR` 启动桌面端并连接真实外部 MCP stdio（如 Codex），禁止触碰正式 `%APPDATA%\lifemanager\lifemanager.db`、正式笔记或用户既有客户端配置；测试前后核对正式库 SHA-256 零变动；正式发版前需对安装包重复执行一次同项冒烟验收。
  - 必测真机场景：
    1. **未保存草稿快速撤销（防抖期内 `< 320ms`，选择取消）**：编辑器键入后立即点顶部「一键撤销」，必弹「检测到后续新修改」并点明未保存来源；取消后手工修改完整保留并正常自动保存，等待 30 秒以上复查页面显示、磁盘正文与外部客户端读回一致。
    2. **未保存草稿快速撤销（防抖期内 `< 320ms`，选择覆盖并强制撤销）**：必弹确认框，点击「覆盖并强制撤销」后原页自动恢复批次前原稿，无「未保存」「保存失败」、冲突副本或旧文字回写。
    3. **正在自动保存中（`saving`）撤销（取消与强制撤销）**：在写盘落定前触发撤销，取消保留手工修改并正常落盘，强制撤销等待在途写盘结束后干净还原原稿，等待 30 秒以上复查无回写与报错。
    4. **协同中心与设置页配置权限上限提示（只读 + 禁止导图）**：顶部反馈、配置预览区与设置页清晰提示“固定客户端权限上限，后续调高需重新生成并替换配置，调低或关闭实时生效”；原受限客户端连接在桌面端切高权限后，写入与导图仍被拒绝（绝不扩大既有授权）。
  - 对应定向自动化回归命令：
    - `npx vitest run --config vitest.electron.config.ts electron/external/leaseManager.test.ts electron/external/clientConfigs.test.ts`
    - `npx vitest run src/pages/Notes/__tests__/useFileSystem.test.tsx src/pages/JournalLibrary/JournalLibraryWorkspace.test.tsx src/components/SpectatorModeBanner.test.tsx src/components/settings/ExternalAgentHubModal.test.tsx src/components/settings/ExternalAgentStatusPanel.test.tsx src/App.shellFixes.test.tsx`
- **一键外部 AI 检测、安全写入、连通自检与多版本协商回归（2026-12-30 新增）**：
  - 覆盖范围：`electron/external/clientInstaller.ts`（打包态 `process.execPath` + `ELECTRON_RUN_AS_NODE=1` 运行时优先、开发态探测 `node >= 20` 否则回退 Electron；6 目标检测且拆分 `claude_code` / `claude_desktop`、Antigravity 双路径优选；JSON 深合并保留 Z Code `hooks` / `plugins` / 其他服务；Codex TOML 多行数组解析与重复 `[mcp_servers.lifemanager]` 段去重修复；符号链接拒绝、`.bak-YYYYMMDD-HHmmss` 备份、原子写盘；5 项真实 `/health` + `/mcp` 握手自检且不泄露令牌）、`mcpServer.ts` 多版本协商（`2025-11-25` / `2025-06-18` / `2025-03-26` / `2024-11-05`）、`mcpStdioProxy.ts` 立即挂载 `stdin` 与冷启动失败可读中文 JSON-RPC `-32603` 错误、stdio 默认不写死 `--allow-export=false`、AI 助手未配置内置 AI 时的外部 AI 新手入口。
  - 双隔离真机要求：同时覆盖临时 `LM_USER_DATA_DIR`、`USERPROFILE`、`HOME`、`APPDATA`，在模拟配置目录中验证 Z Code/Codex 预览确认弹窗、`.bak-*` 备份、多行 TOML 保留、一键自检与 `ELECTRON_RUN_AS_NODE=1` 双协议版本（`2024-11-05` / `2025-11-25`）真实握手，测试前后核对正式库与真实客户端配置文件 SHA-256 零变动。
  - 定向自动化回归命令：
    - `npx vitest run --config vitest.electron.config.ts electron/external/clientInstaller.test.ts electron/external/clientConfigs.test.ts electron/external/mcpAndCli.test.ts electron/external/__tests__/batch3a.external.test.ts electron/main.test.ts`
    - `npx vitest run src/components/settings/ExternalAgentHubModal.test.tsx src/components/settings/ExternalAgentStatusPanel.test.tsx src/pages/AIAssistant/index.test.tsx`

### 3.9.4 Wave 3 架构瘦身与单轨收口验证入口（2026-12-24 新增）

Wave 3 完成旧双轨退场与主进程/渲染层模块化拆分后，新增与核心定向回归入口如下：

- **主进程运行时、策略、幂等与 JSON 恢复定向单测**：
  - `npx vitest run --config vitest.electron.config.ts electron/ai/agent/agentLoop.test.ts electron/ai/agentIpc.test.ts electron/storage/agentIdempotencyRepository.test.ts electron/ai/jsonRecovery.test.ts electron/ai/tools/riskPolicy.test.ts electron/ai/tools/writeTools.test.ts electron/ai/tools/toolCatalogTiers.test.ts electron/ai/tools/toolRegistry.test.ts electron/ai/tools/focusControlTools.test.ts electron/ai/tools/agentUndo.test.ts electron/external/mcpAndCli.test.ts electron/external/batchUndoManager.test.ts electron/uiChineseCopy.test.ts --reporter=verbose`
- **共享契约与渲染层三套单向 Store / 证据检索定向单测**：
  - `npx vitest run src/shared/ai/reflectionContract.test.ts src/pages/AIAssistant/stores/useAIChatSessionStore.test.ts src/pages/AIAssistant/stores/stage3Stores.integration.test.tsx src/pages/AIAssistant/utils/inspectorEvidenceSearch.test.ts src/pages/AIAssistant/index.test.tsx src/pages/AIAssistant/AIAssistant.agentRuntime.test.tsx src/components/AIAssistant/AgentPendingApprovalCard.test.tsx src/components/AIAssistant/InspectorPanel.test.tsx --reporter=verbose`
- **Wave 3 离线与真模型封版门禁**：
  - 离线门禁：`npm run eval:l1`（4/4 套 / 50/50 用例全绿，覆盖 6 套权威技能、`RL11` 严格尾追 KV 缓存前缀稳定、`habit.archive` 双标记与 HITL 并发锁序）。
  - 野生盲测 `eval:wild`：`npm run eval:wild -- --provider deepseek --out-dir artifacts/eval/wild-runs/wave3-final`（Wave 3 终验 10/10 PASS / 39/39 客观核验 / 裁判均分 4.70 / 88.45% KV Cache 命中率 / 74.0s）。
  - 动态角色 `eval:persona`：`npm run eval:persona -- --provider deepseek --personas P1,P5,P8,P13,P16 --out-dir artifacts/eval/persona-runs/wave3-final`（Wave 3 终验 5/5 PASS / 25/25 客观核验 / 裁判均分 4.60 / 85.91% KV Cache 命中率 / 118.8s）。
- **已随旧双轨退场移除的历史测试文件**：`parseInput.test.ts`、`schemas.test.ts`、`taskDateResolution.test.ts`、`aiAssistantAutoActions.test.ts`、`aiAssistantQuery.test.ts`、`aiAssistantContextPack.test.ts`、`aiActionSafety.test.ts`、`workbenchSync.test.ts`。

### 3.9.5 AI Agent 全栈架构加固回归入口（2026-12-24 新增）

- **主进程严格类型检查**：`npx tsc -b` 现通过根 `tsconfig.json` 引用 `tsconfig.electron.json`，全量校验 `electron/*` 与 `src/*`（0 错误门禁）。
- **新增后端架构加固定向单测（12 项）**：
  - `npx vitest run --config vitest.electron.config.ts electron/ai/agentArchitectureHardening.test.ts --reporter=verbose`（覆盖统一 OCC 服务、CAS 挂起更新、日期主键/批数组防换靶、回顾核实与假写入守卫、上下文紧预算保动作账本、SSE 错误帧、`notesSecurity` 符号链接阻断、跨日/多时段课表与规范化保真、MCP 实时权限重验与批次归属、笔记垃圾箱快照回滚及单事务原子撤销）。
- **新增前端工作台加固定向单测（4 项）**：
  - `npx vitest run src/pages/AIAssistant/agentHardeningFrontend.test.tsx --reporter=verbose`（覆盖审批卡日期主键只读锁与数值校验、`streamDeltaPump` 步切换复位、200 条历史裁剪保留 Agent 执行记录、无痕会话隔离）。
- **真模型回归验收记录（DeepSeek，2026-12-24）**：
  - `eval:wild` 14/14 PASS（`artifacts/eval/wild-runs/hardening-r1` 13/14 + 修复 W03 假写入后 `hardening-w03-recheck` 1/1 PASS，裁判 4.5/5.0）；
  - `eval:persona` 12/12 PASS（`artifacts/eval/persona-runs/hardening-r1`，57/57 客观核验，裁判均分 4.75/5.0，0 泄露）；
  - `eval:real` 24/24 PASS（`artifacts/eval/real-runs/hardening-r1` 23/24 + 修复 S08 睡眠假写入后 `hardening-s08-recheck` 1/1 PASS，115 轮全通，KV 缓存命中 80.5%）。

### 3.9.1 本地存储迁移（SQLite）测试入口与真实数据演练

存储层与迁移测试入口：

- `electron/storage/sqliteStore.test.ts`：存储层单测（26 集合 round-trip、写后重开一致、事务回滚、空集合语义、损坏库 open 抛错）。
- `electron/db.migration.test.ts`：迁移流程测试（临时目录真实文件 + 真实 SQLite 库）：happy path（备份 + md5 + meta 记录 + 26 表计数 + 原 db.json 删除且唯一备份在位）、幂等、解析失败回退、校验失败回滚、`setupDB` 回退 legacy JSON、全新安装 starter habits 种入、稳态损坏归档。
- 定向命令：

```powershell
npx vitest run --config vitest.electron.config.ts electron/storage/sqliteStore.test.ts electron/db.migration.test.ts --reporter=verbose
```

真实数据首启迁移演练（`npm run dev` 首次启动时执行并留证）：

1. 前置：确认 LifeManager 应用未在运行；先把 `%APPDATA%/lifemanager/db.json` 与 `config.json` 手工复制到 `artifacts/sqlite-migration-backup-<ts>/` 并记录 md5（双保险，迁移器自身还会再做一份）。
2. `npm run dev` → 控制台出现迁移日志（逐集合计数比对全等 + 重连读回比对通过）→ 目录出现 `lifemanager.db` 与 `db.json.pre-sqlite-<ts>`（含 `.md5`）。
3. 界面抽查：任务约 768 条、日记约 245 篇（含中文正文无乱码）、饮食约 509 条、AI 会话 11 个。
4. 重启应用：无重复迁移日志、数据保留（幂等证据）。
5. 设置页导出 JSON 成功且可被再次导入（round-trip：用导出文件在导入确认框取消，不真清空真实数据）。

回滚演练（真实数据上执行一次并留证）：

- 关闭应用 → 将 `lifemanager.db` 移走 → `db.json.pre-sqlite-<ts>` 改回 `db.json` → 启动回到 JSON 路径正常读写 → 再次启动重新完成迁移（幂等安全，可反复）。

已知风险说明（迁移完成后）：

- 旧版可执行文件（迁移前构建的版本）在迁移后启动：读不到 `db.json`（迁移成功后已删除，唯一备份为 `db.json.pre-sqlite-<ts>`），旧版会按初始数据新建空库，界面显示为空，用户可能误以为数据丢失。数据并未删除：按上文回滚演练恢复即可。本应用以 dev 运行为主、安装版随更新覆盖，实际暴露面小，但发版/回滚操作时必须记得此点。
- 稳态运行期 `lifemanager.db` 损坏：启动时归档为 `lifemanager.db.corrupt-<ts>` 并建新空库，控制台有恢复指引（含从 `db.json.pre-sqlite-<ts>` 恢复的方法）；迁移后增量数据无法自动找回。

打包冒烟（better-sqlite3 原生模块）：`npm run build` 成功后，检查 `release/<version>/win-unpacked/resources/app.asar.unpacked/node_modules/better-sqlite3/` 下的 `.node` 原生库存在于 asar 外，并启动解包版 exe 完成一次建库/读库冒烟。

## 4. 建议验证策略

### 4.1 改局部功能时

优先跑定向测试，再决定是否补全量：

- 目标模块测试
- 相邻高风险模块测试
- 如改到 IPC 或 DB，再补 electron 测试

### 4.2 改跨页面数据流时

推荐至少跑：

- 相关 renderer 测试
- 对应 electron 测试
- `npm run lint`

### 4.3 只改文档、忽略规则和清理脚本时

通常不需要跑应用测试，但至少应验证：

- 文件已创建
- 入口文件互相指向正确
- legacy 声明清晰
- `git status --short`
- `git status --ignored --short`
- `git ls-files -o --exclude-standard`
- 如改 `.gitignore`，确认应忽略的残留不再出现在 untracked 中，真正的新源码 / 测试 / 迁移文件仍然可见

如果本轮最终仍要对外声称“已完成”，收尾时依然要按项目规则在最后补跑一次 `npm run dev`。

### 4.4 改本地备份、恢复或数据设置时

推荐至少跑：

- `npx vitest run --config vitest.electron.config.ts electron/backup/zipArchive.test.ts electron/backup/backupService.test.ts electron/db.restore.test.ts electron/journalLibrary.test.ts --reporter=verbose`
- `npx vitest run src/shared/settings.test.ts src/commands/waterModel.test.ts src/components/UserOptionsModal.settingsPaper.test.tsx --reporter=verbose`

### 4.5 做最终启动验证时

- `npm run dev` 必须放在本轮所有其它收尾命令之后最后执行
- 如果 `npm run dev` 红灯，但日志里出现 `Port 5173 is in use` 或 Electron cache move denied，先排查仓库相关残留 `node.exe` / `electron.exe` 进程，再判断是不是代码回归
- 当前项目在 PowerShell 下可先用下面的命令复查残留开发进程：

```powershell
Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq 'node.exe' -or $_.Name -eq 'electron.exe') -and $_.CommandLine -like '*LifeManager*'
}
```

如果确认只是残留进程占用，先清理现场，再重跑最终一次 `npm run dev`。

### 4.6 做 Figma 场景页截图 QA 时

- 对 `DailySummary / Calendar / Notes / JournalLibrary / FocusTimer / TaskManager` 这类 `lmVisualPage=*` 场景，优先使用 renderer-only Vite 进程，避免 Electron dev plugin 在自动化环境下自行退出。
- 当前仓库可用：

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
```

- 截图脚本可对这个 renderer-only 进程执行（按页面选择 `*-paper-parity.mjs`，如 `task-manager-paper-parity.mjs`、`health-paper-parity.mjs`、`project-companion-paper-parity.mjs`、`calendar-paper-parity.mjs`、`notes-paper-parity.mjs`、`settings-paper-parity.mjs`、`focus-timer-paper-parity.mjs`）：

```powershell
node scripts/visual-qa/task-manager-paper-parity.mjs --base-url http://127.0.0.1:5180
```

- 完成后再清掉 `LM_RENDERER_ONLY`，并继续正常的最终 `npm run dev` 启动验证。

## 5. 完成前检查

如果你要声称“任务已完成”“修复已生效”“入口已统一”，至少要提供新鲜证据：

- 跑过的命令
- 成功或失败的真实结果
- 若没跑测试，明确说明为什么没跑
- 若本轮涉及完整收尾，最后一次命令应为 `npm run dev`

当前阶段如要声称“完整收尾已通过”，默认至少应包含：

- `npm run lint`
- `npm run test`
- `npm run build`
- 最后一次命令为 `npm run dev`

不要用“应该没问题”“理论上可以”替代验证。

## 6. 桌面端发版前最小检查

如果本轮目标已经进入“可以发版前收口”的阶段，默认按下面顺序执行：

1. `npm run lint`
2. `npm run test`
3. `npm run build`
4. 检查 `release/${version}` 产物目录下至少已有桌面端可执行产物与安装包
5. 当前版本 `1.0.0` 的 Windows 解包产物例子是：
   `release/1.0.0/win-unpacked/Qingzhu.exe`
6. 当前版本 `1.0.0` 的 Windows 安装包命名为：
   `release/1.0.0/Qingzhu-Setup-1.0.0.exe`
   macOS 安装包与自动更新压缩包为：
   `release/1.0.0/Qingzhu-1.0.0-arm64.{dmg,zip}`、`release/1.0.0/Qingzhu-1.0.0-x64.{dmg,zip}`
7. 最后清理仓库相关残留开发进程后，再跑一次 `npm run dev`
8. 浏览器伴侣插件测试通过 `npx vitest run extensions/focus-guard-chromium/` 执行（覆盖 `/v1/focus-lock/ping` 身份头探针）；活跃 `scripts/visual-qa/*` 与 `scripts/eval/run-eval-l4.mjs` 均已补齐 `anchorDate` / `anchorWeekday` 冻结锚定字段。
