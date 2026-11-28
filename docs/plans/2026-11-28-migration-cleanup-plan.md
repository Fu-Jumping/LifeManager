# 迁移收口实施计划（2026-11-28）

## 0. 目标与边界

### 0.1 目标

把 LifeManager 从温室视觉迁移到纸面视觉后残留的命名、孤儿文件、死样式和文档欠账一次收干净。完成后：

- 生产代码中不再出现 `greenhouse` 作为类名、测试 id、组件名、文件名或 CSS 变量名。
- 专注场景使用纸面命名，不再保留 `FocusTimerGardenScene` / `focus-greenhouse-scene`。
- 删除确认无引用的 `gardenLayout.ts` 及其测试。
- 删除确认无匹配元素的日历温室装饰选择器。
- `shell.css` 中来自已删除花园素材的取色 token 改成中性纸面命名，颜色值保持不变。
- `docs/ai/*` 当前权威文档与新代码一致；`docs/ai/README.md` 不再包含失效链接。
- 根 `README.md`、`AGENTS.md` 中指向不存在文档的入口修正。
- 所有定向测试、全量渲染测试、Electron 测试、lint、tsc、构建和最终 `npm run dev` 通过。
- 专注、任务、日历、设置、健康五个关键界面完成视觉抽查。

### 0.2 非目标

- 不改业务行为、数据结构、同步协议、AI 交互、任务五视图、番茄钟逻辑。
- 不重命名 `DailySummaryGardenScene`、`gardenLayout` 之外的 garden 命名，不扩大为全站 garden 清理。
- 不删除 `src/pages/Notes/notes.css.snapshot.txt`（见 1.2）。
- 不删除旧工作树、旧远端分支，不 commit、不 push、不 merge。
- 不安装新依赖，不改 `package.json` / lockfile。
- 不写真实 `%APPDATA%\lifemanager` 数据库；Electron / dev 验收必须使用 `LM_USER_DATA_DIR` 与 `LM_JOURNAL_ROOT` 隔离目录。
- 不为了通过测试修改业务断言；测试只随命名同步更新，负向守卫保留。

### 0.3 完成定义

本计划第 4 节验收清单全部勾选，且工作树只包含本轮收口改动，没有 commit。

---

## 1. 当前基线

### 1.1 仓库基线

- 主仓库：`E:\project\code\LifeManager`，`main` = `86a6e4f`，工作树干净。
- 本轮工作树：`E:\project\code\LifeManager-worktrees\migration-cleanup`。
- 分支：`codex/lifemanager-migration-cleanup`，从 `86a6e4f` 创建。
- `node_modules`：已指向主仓库的 junction，不要重新安装。

### 1.2 关键事实（先读，避免误删）

1. **`notes.css.snapshot.txt` 不是孤儿。**
   - `src/pages/Notes/__tests__/editorScrollContrastRegression.test.ts`
   - `src/pages/Notes/__tests__/task7ChecklistEvidence.test.tsx`
   - `src/pages/Notes/__tests__/editorThemeBinding.test.ts`
   三个测试都以 `?raw` 导入它。它包含旧温室类名是冻结证据，不是生产 CSS。
   - 本轮不删除、不重写、不纳入“生产零 greenhouse”扫描。

2. **`gardenLayout.ts` 是孤儿。**
   - 生产代码无引用，只被自身测试和 `docs/ai` 文档引用。
   - 可以删除 `src/pages/daily-summary/gardenLayout.ts` 与 `gardenLayout.test.ts`。
   - 删除后要同步修 `docs/ai/MODULES/daily-summary.md`、`docs/ai/GUARDRAILS.md` 中的当前引用。

3. **`shell.css` 的 `--lm-shell-sample-*` / `--lm-shell-grass-*` 是活 token，不是死代码。**
   - 它们仍被 `shell.css` 大量 `color-mix()` 使用，也被 `src/App.scenicPageLayout.test.tsx` 断言。
   - 本轮只改名为中性命名，颜色值和视觉效果必须保持不变，不能删除。

4. **`calendar-paper.css` 里的 `.greenhouse-action` 是死选择器。**
   - 生产按钮实际使用 `calendar-paper-action`。
   - 可以删除 `.greenhouse-action` 相关选择器片段。
   - `.greenhouse-modal__texture` / `mist-layer` / `specular-layer` / `condensation-layer` / `ripple-surface` / `vine` 也是已删除装饰的死选择器，可以整块删除。

5. **`docs/ai/README.md` 的坏链远不止 5 个。**
   - 当前实际有 50 个以上失效 Markdown 引用，包括同步、AI、历史计划、根 `AGENTS.md` 相对路径、`docs/pm/README.md`。
   - 本轮按“只保留真实存在的入口”重写该文件，不补造不存在的历史计划。

6. **`ProgressTaskItem` 默认值仍是 `greenhouse`。**
   - 生产调用都传 `appearance="paper"`，但默认值仍会渲染旧类名和 AntD Popover。
   - 本轮把类型/默认值收为 `paper`，保留 `appearance` 入参以避免破坏调用方；编辑器统一使用 `progress-task-inline-editor-paper` 和 `PaperPopover`。

7. **测试和 QA 脚本里的 `greenhouse` 分两类。**
   - 正向断言当前元素：必须改成新名字。
   - 负向守卫：检查已删除的 `figma-greenhouse` 素材路径或已删除的装饰类名不存在，可以保留，但必须加注释说明是“历史负向守卫”。

### 1.3 现有残留规模（执行前记录）

- `src` + `electron` + `scripts` 生产文件中含 `greenhouse` 的文件：约 58 个，其中 `src` 生产文件约 36 个。
- 含 `greenhouse` 的测试文件：35 个。
- 含 `greenhouse` 的 visual QA 脚本：22 个。
- 专注场景相关文件：
  - `src/pages/focus-timer/FocusTimerGardenScene.tsx`
  - `src/pages/focus-timer/FocusTimerGardenScene.css`
  - `src/pages/focus-timer/FocusTimerGardenScene.test.tsx`

---

## 2. 命名与文件映射

### 2.1 专注场景

| 旧 | 新 |
| --- | --- |
| `FocusTimerGardenScene` | `FocusTimerPaperScene` |
| `FocusTimerGardenSceneProps` | `FocusTimerPaperSceneProps` |
| `FocusTimerGardenScene.tsx` | `FocusTimerPaperScene.tsx` |
| `FocusTimerGardenScene.css` | `FocusTimerPaperScene.css` |
| `FocusTimerGardenScene.test.tsx` | `FocusTimerPaperScene.test.tsx` |
| `focus-greenhouse-scene` | `focus-paper-scene` |
| `focus-greenhouse-scene__content` | `focus-paper-scene__content` |
| `focusGardenCss`（测试变量） | `focusPaperCss` |
| `focusTimerGardenSceneCss`（测试变量） | `focusTimerPaperSceneCss` |

引用点至少包括：

- `src/pages/FocusTimer.tsx`
- `src/pages/focus-timer/FocusMainCard.tsx`
- `src/pages/focus-timer/FocusGoalCard.tsx`
- `src/pages/focus-timer/FocusTimerBackgroundPanel.test.tsx`
- `src/pages/focus-timer/focusPomodoroSurfaces.test.tsx`
- `src/pages/FocusTimer.visualContrast.test.tsx`
- `src/App.notificationNavigation.test.tsx`
- `scripts/visual-qa/focus-timer-paper-parity.mjs`
- `scripts/visual-qa/focus-timer-paper-electron-check.mjs`
- `docs/ai/*` 中当前文件路径/类名引用

### 2.2 通用弹窗与表单

| 旧 | 新 |
| --- | --- |
| `greenhouse-modal-form-stack` | `paper-form-stack` |
| `greenhouse-modal-form-row` | `paper-form-row` |
| `greenhouse-modal-form-grid` | `paper-form-grid` |
| `greenhouse-modal-section-card` | `paper-section-card` |
| `greenhouse-modal-compact-actions` | `paper-compact-actions` |
| `greenhouse-modal-icon-grid` | `paper-icon-grid` |
| `greenhouse-modal-icon-tile` | `paper-icon-tile` |
| `greenhouse-modal-scroll-panel` | `paper-scroll-panel` |
| `greenhouse-modal-field-preview` | `paper-field-preview` |

### 2.3 业务域类名与测试 id

| 旧 | 新 |
| --- | --- |
| `task-edit-greenhouse-form` | `task-edit-paper-form` |
| `task-edit-greenhouse-modal` | `task-edit-paper-modal` |
| `task-info-greenhouse` | `task-info-paper` |
| `progress-task-greenhouse` | `progress-task-paper` |
| `progress-task-supplement-greenhouse` | `progress-task-supplement-paper` |
| `progress-task-inline-editor-greenhouse` | `progress-task-inline-editor-paper` |
| `recycle-bin-greenhouse` | `recycle-bin-paper` |
| `sleep-record-greenhouse` | `sleep-record-paper` |
| `focus-record-detail-greenhouse` | `focus-record-detail-paper` |
| `supplementary-focus-greenhouse` | `supplementary-focus-paper` |
| `task-date-config-greenhouse` | `task-date-config-paper` |
| `course-detail-greenhouse` | `course-detail-paper` |
| `course-edit-greenhouse` | `course-edit-paper` |
| `course-list-greenhouse` | `course-list-paper` |
| `semester-config-greenhouse` | `semester-config-paper` |
| `daily-summary-template-greenhouse` | `daily-summary-template-paper` |
| `tomorrow-planning-greenhouse` | `tomorrow-planning-paper` |
| `tomorrow-add-task-greenhouse` | `tomorrow-add-task-paper` |
| `notes-create-greenhouse` | `notes-create-paper` |
| `notes-rename-greenhouse` | `notes-rename-paper` |
| `user-options-greenhouse` | `user-options-paper` |

说明：

- `user-options-greenhouse` 同时覆盖 `user-options-greenhouse__*` 和 `user-options-greenhouse-shell`。
- `task-edit-greenhouse-form__delete` 等带后缀的名字随前缀一起替换。
- `paper-form-stack` 等新名字已检查，当前代码库无冲突。
- 顺序要求：先替换更长的业务前缀，再替换通用 `greenhouse-modal-*`，避免重复替换。

### 2.4 直接删除的遗留类名

| 位置 | 处理 |
| --- | --- |
| `Notes/index.tsx` 的 `notes-greenhouse` | 从 className 删除；当前 `notes.css` 无该选择器 |
| `JournalLibraryWorkspace.tsx` 的 `notes-greenhouse` / `journal-greenhouse` | 从 className 删除；保留 `notes-paper-scene` / `journal-paper-scene` |
| `calendar-paper.css` 的 `.greenhouse-action` | 删除相关选择器片段，保留 `.calendar-paper-action` 和通用 `.ant-btn` |
| `calendar-paper.css` 的 `.greenhouse-modal__texture` 等 | 整块删除 |
| `shell.css` 注释中的 `.greenhouse-workspace` / `.calendar-greenhouse__*` | 重写注释时一并删除 |
| `ProgressTaskItem` 的 `'greenhouse'` appearance | 收为 `'paper'`，默认 `'paper'` |

### 2.5 shell 取色 token

只改名字和注释，颜色值、`color-mix` 比例、选择器结构全部不变。

| 旧 | 新 |
| --- | --- |
| `--lm-shell-sample-title-left` | `--lm-shell-tone-title-left` |
| `--lm-shell-sample-title-mid` | `--lm-shell-tone-title-mid` |
| `--lm-shell-sample-side-top` | `--lm-shell-tone-side-top` |
| `--lm-shell-sample-side-upper` | `--lm-shell-tone-side-upper` |
| `--lm-shell-sample-side-mid` | `--lm-shell-tone-side-mid` |
| `--lm-shell-sample-side-low` | `--lm-shell-tone-side-low` |
| `--lm-shell-sample-side-bottom` | `--lm-shell-tone-side-bottom` |
| `--lm-shell-sample-content-top-left` | `--lm-shell-tone-content-top-left` |
| `--lm-shell-grass-top` | `--lm-shell-canvas-top` |
| `--lm-shell-grass-upper` | `--lm-shell-canvas-upper` |
| `--lm-shell-grass-mid` | `--lm-shell-canvas-mid` |
| `--lm-shell-grass-low` | `--lm-shell-canvas-low` |
| `--lm-shell-grass-bottom` | `--lm-shell-canvas-bottom` |

同步更新 `src/App.scenicPageLayout.test.tsx` 中对应的字符串断言和测试名。测试名里的 “shell sample tokens” 改为 “shell tone tokens”。

### 2.6 允许保留的 greenhouse 字样

以下位置可以保留，但必须能解释为历史或负向守卫：

- 测试/QA 中的负向断言：检查 `figma-greenhouse` 素材路径、`greenhouse-workspace`、`greenhouse-glass`、`GREENHOUSE_STATUS_LABELS` 等旧名字不存在。
- `docs/ai/GUARDRAILS.md` 的历史台账条目：日期、叙述和已失效的旧做法可以保留，但顶部必须加 2026-11-28 收口说明。
- `notes.css.snapshot.txt`：测试证据，不参与生产扫描。
- 历史 `docs/plans/*`：不批量改写。

以下位置不允许保留：

- `src/**` 生产 TS/TSX/CSS 中的类名、测试 id、组件名、CSS 变量名、文件名。
- `scripts/visual-qa/**` 中对当前生产元素的旧选择器/旧测试 id。
- `docs/ai` 中作为“当前代码入口”给出的旧路径/旧测试 id。
- `README.md`、`AGENTS.md` 中指向不存在文件的链接。

---

## 3. 原子步骤

每一步完成后先跑该步的定向验证，再进入下一步。不要把所有改名攒到最后一次性跑全量。

### Step 0：预检

1. 确认工作树和分支：

```powershell
git -C E:\project\code\LifeManager-worktrees\migration-cleanup log -1 --oneline
git -C E:\project\code\LifeManager-worktrees\migration-cleanup branch --show-current
git -C E:\project\code\LifeManager-worktrees\migration-cleanup status --porcelain=v1
```

期望：HEAD `86a6e4f`，分支 `codex/lifemanager-migration-cleanup`；status 只包含本计划文件（未跟踪），没有其他改动。

2. 记录当前残留清单：

```powershell
rg -l "greenhouse" src electron scripts --glob '!**/*.test.*' --glob '!**/__tests__/**' --glob '!**/*.snapshot.txt'
rg -l "greenhouse" src --glob '**/*.test.*' --glob '**/__tests__/**'
```

3. 不跑全量基线；`main` 已在 `86a6e4f` 验证通过，本轮从干净基线开始。

### Step 1：专注场景改名

1. 用 `git mv` 重命名三个文件：

```powershell
git mv src/pages/focus-timer/FocusTimerGardenScene.tsx src/pages/focus-timer/FocusTimerPaperScene.tsx
git mv src/pages/focus-timer/FocusTimerGardenScene.css src/pages/focus-timer/FocusTimerPaperScene.css
git mv src/pages/focus-timer/FocusTimerGardenScene.test.tsx src/pages/focus-timer/FocusTimerPaperScene.test.tsx
```

2. 替换：

- `FocusTimerGardenScene` → `FocusTimerPaperScene`
- `FocusTimerGardenSceneProps` → `FocusTimerPaperSceneProps`
- `focus-greenhouse-scene` → `focus-paper-scene`
- `focus-greenhouse-scene__content` → `focus-paper-scene__content`
- `FocusTimerGardenScene.css` → `FocusTimerPaperScene.css`
- 测试变量 `focusGardenCss` → `focusPaperCss`
- 测试变量 `focusTimerGardenSceneCss` → `focusTimerPaperSceneCss`

3. 更新 import：

- `src/pages/FocusTimer.tsx`
- `src/pages/focus-timer/FocusMainCard.tsx`
- `src/pages/focus-timer/FocusGoalCard.tsx`

4. 更新测试与 QA 中的 testid/class：

- `src/pages/focus-timer/FocusTimerPaperScene.test.tsx`
- `src/pages/focus-timer/FocusTimerBackgroundPanel.test.tsx`
- `src/pages/focus-timer/focusPomodoroSurfaces.test.tsx`
- `src/pages/FocusTimer.visualContrast.test.tsx`
- `src/App.notificationNavigation.test.tsx`
- `scripts/visual-qa/focus-timer-paper-parity.mjs`
- `scripts/visual-qa/focus-timer-paper-electron-check.mjs`

5. 定向验证：

```powershell
npx vitest run src/pages/focus-timer/FocusTimerPaperScene.test.tsx src/pages/focus-timer/FocusTimerBackgroundPanel.test.tsx src/pages/focus-timer/focusPomodoroSurfaces.test.tsx src/pages/FocusTimer.visualContrast.test.tsx src/pages/FocusTimer.mediaCompatibility.test.tsx src/App.notificationNavigation.test.tsx
```

期望：全部通过；`rg "FocusTimerGardenScene|focus-greenhouse" src scripts` 为 0。

### Step 2：通用弹窗/表单类名

1. 对 `src/**` 生产代码（排除 `*.test.*`、`__tests__`、`*.snapshot.txt`）和 `src/**/*.css` 执行 2.2 的映射。
2. 重点文件：

- `src/components/countdown/CountdownFormModal.tsx`
- `src/components/HabitForm.tsx`
- `src/components/FocusRecordDetailModal.tsx`
- `src/components/ProgressTaskInfoModal.tsx`
- `src/components/RecycleBinModal.tsx`
- `src/components/TaskEditModal.tsx`
- `src/components/TaskInfoModal.tsx`
- `src/components/TaskDateConfigModal.tsx`
- `src/components/TomorrowPlanningModal.tsx`
- `src/components/SupplementaryFocusModal.tsx`
- `src/components/Sleep/SleepRecordModal.tsx`
- `src/components/UserOptionsModalContent.tsx`
- `src/pages/Calendar/index.tsx`
- `src/pages/Calendar/components/*.tsx`
- `src/pages/DailySummary.tsx`
- `src/pages/DietRecord/components/DietIconPicker.tsx`
- `src/pages/DietRecord/components/WaterTracker.tsx`
- `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`
- `src/pages/Notes/index.tsx`
- `src/components/paper/PaperModal.css`
- `src/styles/paper-overlays.css`
- `src/pages/HealthRecord/HealthRecordScene.css`
- `src/pages/Calendar/calendar-paper.css`
- `src/index.css`

3. `src/components/settings/settings-paper.css` 的文件头注释里“旧 greenhouse 变量”改为“旧皮肤变量”，避免生产 CSS 残留英文旧名。

4. 检查新类名没有重复/冲突：

```powershell
rg -n "paper-form-stack|paper-form-row|paper-form-grid|paper-section-card|paper-compact-actions|paper-icon-grid|paper-icon-tile|paper-scroll-panel|paper-field-preview" src
```

5. 定向验证（按域）：

```powershell
npx vitest run src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx
npx vitest run src/components/Sleep/SleepRecordModal.commands.test.tsx src/pages/HealthRecord/HealthRecordScene.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx
npx vitest run src/pages/Calendar/Calendar.figmaScene.test.tsx src/pages/Calendar/components/WeeklyReviewModal.test.tsx src/pages/Calendar/components/WeekView/WeekView.layout.test.tsx
npx vitest run src/pages/Notes/__tests__/notesFigmaScene.test.tsx src/pages/JournalLibrary/JournalLibrary.figmaScene.test.tsx
```

注意：这些测试里的正向断言要改新名；负向守卫可以保留旧名，但要加注释。

### Step 3：设置与进度外观

1. 设置域：

- `user-options-greenhouse` → `user-options-paper`
- `user-options-greenhouse__*` → `user-options-paper__*`
- `user-options-greenhouse-shell` → `user-options-paper-shell`
- 涉及：
  - `src/components/UserOptionsModalContent.tsx`
  - `src/components/settings/UserOptionsAboutTab.tsx`
  - `src/components/settings/UserOptionsAiTab.tsx`
  - `src/components/settings/UserOptionsDataTab.tsx`
  - `src/components/settings/UserOptionsDisplayTab.tsx`
  - `src/components/settings/UserOptionsFocusTab.tsx`
  - `src/components/settings/settings-paper.css`
  - `src/index.css`
  - 三个 `UserOptionsModal.*.test.tsx`

2. `ProgressTaskItem`：

- `appearance?: 'greenhouse' | 'paper'` → `appearance?: 'paper'`，保留该入参以兼容现有调用方。
- 从函数解构参数中移除 `appearance`，避免已无分支后触发 unused 检查。
- `InlinePopover` 固定为 `PaperPopover`。
- 编辑器类名固定为 `progress-task-inline-editor-paper`。
- 更新 `src/components/ProgressTaskItem.test.tsx` 中两处 `.progress-task-inline-editor-greenhouse` 断言。

3. 定向验证：

```powershell
npx vitest run src/components/UserOptionsModal.settingsPaper.test.tsx src/components/UserOptionsModal.closeAction.test.tsx src/components/UserOptionsModal.aiSettings.test.tsx
npx vitest run src/components/ProgressTaskItem.test.tsx src/pages/ProjectCompanion/ProjectCompanion.paperContract.test.tsx
npx tsc -b
```

### Step 4：死样式、孤儿与 shell token

1. `calendar-paper.css`：
   - 删除 `.calendar-paper-toolbar .greenhouse-action.ant-btn` 相关选择器片段。
   - 删除 `.calendar-paper-modal .greenhouse-modal__texture` 等整块装饰选择器。
   - 保留 `.calendar-paper-toolbar .ant-btn` 与 `.calendar-paper-action` 规则。

2. `shell.css`：
   - 重写文件头注释，去掉 `greenhouse` / 已删除素材路径。
   - 按 2.5 改名所有 `--lm-shell-sample-*` / `--lm-shell-grass-*`。
   - 颜色值、比例、选择器结构不变。

3. `src/App.scenicPageLayout.test.tsx`：
   - 更新 token 字符串断言。
   - 测试名 `derives ambient shell chrome colors from the shell sample tokens` → `... shell tone tokens`。
   - 删除对 `240px average samples from daily-summary-garden/garden-ground.png` 的断言，改为断言新注释或不再断言注释。
   - 其余 `shared greenhouse` 负向守卫可保留并注释。

4. 删除孤儿：

```powershell
git rm src/pages/daily-summary/gardenLayout.ts src/pages/daily-summary/gardenLayout.test.ts
```

5. 更新 `docs/ai/MODULES/daily-summary.md`、`docs/ai/GUARDRAILS.md` 中 `gardenLayout.ts` 的当前引用（详见 Step 6）。

6. 定向验证：

```powershell
npx vitest run src/App.scenicPageLayout.test.tsx src/pages/Calendar/Calendar.figmaScene.test.tsx src/pages/daily-summary/gardenLayout.test.ts
```

注意：`src/pages/DailySummary.GardenLayout.test.tsx` 当前不存在，不要创建；`gardenLayout.test.ts` 在删除前先跑一次确认基线，删除后该文件不再参与测试。文档中引用 `DailySummary.GardenLayout.test.tsx` 的旧条目一并删除。

### Step 5：测试与 visual QA 脚本对齐

1. 对 35 个含 `greenhouse` 的测试文件逐个判断：
   - 正向断言当前元素 → 改成新名字。
   - 负向守卫 → 保留旧名，并加注释：
     ```ts
     // 负向守卫：确认已删除的温室素材/装饰类名不再出现。
     ```
2. 对 22 个 visual QA 脚本：
   - 更新当前生产 testid/class。
   - `figma-greenhouse` 素材路径、`.greenhouse-modal__texture` 等装饰选择器的负向检查保留；在每个脚本第一次出现这些旧名的地方加一行注释：
     ```js
     // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
     ```
   - `lm-shared-greenhouse-background` / `lm-page-viewport--shared-greenhouse` 只作为历史负向守卫；如果脚本已经不再检查真实元素，可以删除该检查，但不要改成新生产选择器。
   - `scripts/visual-qa/focus-paper-background-panel-qa.mjs` 已经是正确方向：正向检查「纸面光影」，负向检查「沙漏背景 / 植物温室」为 0；保留并确认。
3. 重点脚本：
   - `scripts/visual-qa/paper-ui-parity.mjs`
   - `scripts/visual-qa/focus-timer-paper-parity.mjs`
   - `scripts/visual-qa/focus-timer-paper-electron-check.mjs`
   - `scripts/visual-qa/task-manager-paper-parity.mjs`
   - `scripts/visual-qa/task-manager-paper-electron-check.mjs`
   - `scripts/visual-qa/calendar-paper-parity.mjs`
   - `scripts/visual-qa/settings-paper-parity.mjs`
   - `scripts/visual-qa/settings-paper-electron-check.mjs`
   - `scripts/visual-qa/health-paper-parity.mjs`
   - `scripts/visual-qa/health-paper-electron-check.mjs`
   - `scripts/visual-qa/paper-foundation-baseline.mjs`
4. 扫描：

```powershell
rg -n "greenhouse" src --glob '!**/*.test.*' --glob '!**/__tests__/**' --glob '!**/*.snapshot.txt'
rg -n "task-edit-greenhouse|task-info-greenhouse|progress-task-greenhouse|sleep-record-greenhouse|user-options-greenhouse|focus-greenhouse" src scripts docs/ai
```

期望：第一条为 0；第二条只剩负向守卫/历史台账，且都有注释或日期上下文。

### Step 6：文档收口

#### 6.1 `docs/ai/README.md` 重写

按“只保留真实存在的入口”重写，建议结构：

1. 标题、适用范围、最后更新时间 `2026-11-28`。
2. 纸面基线说明：
   - 温室系统已拆除，纸面是唯一视觉基线。
   - 2026-11-28 已完成旧温室类名/测试 id 到 paper 命名的迁移。
3. 推荐读取顺序：
   - 总入口：`../../AGENTS.md`
   - 代码定位：`LOCATIONS.md`、`FEATURE_MAP.md`
   - 架构：`PROJECT_OVERVIEW.md`、`ARCHITECTURE.md`
   - 数据：`DATA_MODEL.md`
   - 规则：`GUARDRAILS.md`
   - 流程：`WORKFLOWS.md`
   - 测试：`TESTING.md`
   - 产品：`../product/README.md`
   - 调研：`../pm/README.md`
4. 当前同步/服务端入口：
   - `LOCATIONS.md`、`FEATURE_MAP.md`、`ARCHITECTURE.md`
   - `src/services/syncManager.ts`、`syncRepository.ts`、`syncHttpTransport.ts`
   - `apps/server/src/modules/auth|devices|sync/*`
   - `apps/server/test/*.sync-spec.ts`
   - `src/types/sync.ts`
   - 明确写：历史 Beta v1 同步计划文档未随仓库保留，不要引用不存在的 `docs/architecture/sync-*beta-v1.md`。
5. 模块文档：
   - `MODULES/notes-and-journals.md`
   - `MODULES/daily-summary.md`
   - `MODULES/task-and-progress.md`
   - `MODULES/theme-and-settings.md`
   - `MODULES/ai-assistant.md`
6. 工具适配：`TOOLS/CLAUDE.md`、`TOOLS/CODEX.md`、`TOOLS/CURSOR.md`、`TOOLS/TRAE.md`
7. 历史资料：`LEGACY.md`；`docs/plans/*` 只用于追溯，不作为当前 TODO。
8. 维护规则：
   - 新增/删除文档时同步更新本文件。
   - 所有 Markdown 链接必须能解析。
   - 收尾最后跑一次 `npm run dev`。

要求：

- 保留有用的当前事实，不复制 230 行历史 AI/同步计划叙述。
- 不新增不存在的链接。
- 每个 `.md` 引用都要能 `Test-Path`。

#### 6.2 `docs/pm/README.md` 新建

当前 `docs/pm` 只有 `2026-10-10-personal-ai-user-research.md`，但 `AGENTS.md` 和 `docs/ai/README.md` 都引用 `docs/pm/README.md`。新建一个简短索引：

- 说明 `docs/pm` 是调研资料，不是产品现状权威。
- 链接 `2026-10-10-personal-ai-user-research.md`。
- 说明后续阶段文档按日期新增，不再使用不存在的 `phase-1-*` 文件。

#### 6.3 `docs/ai/GUARDRAILS.md` 定点修正

只改当前会误导执行的内容，历史台账保留：

1. 顶部阶段说明后新增：
   ```
   - 迁移收口更新（2026-11-28）：生产代码中的旧温室类名与测试 id 已全部改为 paper 命名；
     `FocusTimerGardenScene` 已改名 `FocusTimerPaperScene`，`gardenLayout.ts` 已删除。
     后续不得新增 `*-greenhouse-*` 类名/测试 id；历史台账中的 greenhouse 字样仅作记录，
     负向守卫只允许检查已删除的 `figma-greenhouse` 素材路径或已删除的装饰类名。
     历史台账中要求保留「植物温室」「沙漏背景」或清除背景回到植物图的条目全部失效；
     当前唯一内置预设为「纸面光影」，清除背景只回到该预设。
   ```
2. `gardenLayout.ts` 当前触发条件删除（约 L1000）。
3. FocusTimer 旧预设要求（约 L1126/L1128）改为：
   - 清除背景只回到「纸面光影」预设。
   - 不得恢复「植物温室」「沙漏背景」。
4. 删除的 `figma-greenhouse-parity.mjs` 引用改为当前 `focus-timer-paper-parity.mjs`，并注明旧脚本已删除（约 L1096）。
5. L1901 的 `docs/plans/2026-05-27-focus-timer-greenhouse-rebuild-from-clean-plan.md` 失效引用改为当前 `FocusTimerPaperScene` 测试与 `scripts/visual-qa/focus-timer-paper-parity.mjs`。
6. 全文把 `FocusTimerGardenScene` → `FocusTimerPaperScene`、`focus-greenhouse-scene` → `focus-paper-scene`；不改日期和历史叙述。
7. 其余历史 `greenhouse` 条目保留，由顶部说明覆盖。

#### 6.4 `docs/ai/FEATURE_MAP.md` / `LOCATIONS.md` / `TESTING.md`

- 把当前文件路径、类名、测试 id 改成新名。
- 把“旧类名仍被生产代码沿用”的说明改成“已在 2026-11-28 收口为 paper 命名”。
- 保留 `figma-greenhouse` 已删除素材的历史说明。
- `FEATURE_MAP` 重点：L140 `recycle-bin-greenhouse`、L203/L247 focus 文件、L264 `focus-greenhouse-scene`。
- `LOCATIONS` 重点：L114-120 任务域类名、L144-145 通用弹窗类名、L270 focus 文件、L295 focus testid、L413 `.notes-greenhouse` → `.notes-paper-scene`。
- `TESTING` 重点：L281 `sleep-record-greenhouse-modal`、L307/L319 focus 测试文件。

#### 6.5 模块文档

- `docs/ai/MODULES/daily-summary.md`：
  - 删除 `gardenLayout.ts` 作为布局补位规则的条目。
  - 删除 4.3 / 5 中的 `gardenLayout.ts` / `gardenLayout.test.ts` 引用。
  - 如果 `DailySummary.GardenLayout.test.tsx` 不存在，同时删除该引用。
- `docs/ai/MODULES/notes-and-journals.md`：
  - `.notes-greenhouse` → `.notes-paper-scene`。
  - 更新顶部“沿用旧名”的说明。
- `docs/ai/MODULES/theme-and-settings.md`：
  - `user-options-greenhouse__*` → `user-options-paper__*`。
  - 更新顶部“沿用旧名”的说明。

#### 6.6 根 `README.md` 与 `AGENTS.md`

根 `README.md` 文档入口：

- 把不存在的 `docs/plans/2026-03-25-beta-v1-sync-stage-handoff.md` 改为 `docs/ai/ARCHITECTURE.md`（同步流在 5.4 / 6.4）。
- 把不存在的 `docs/plans/2026-04-18-ai-assistant-v2-expansion-plan.md` 改为 `docs/ai/MODULES/ai-assistant.md`。
- 增加 `docs/pm/README.md` 入口（可选）。

`AGENTS.md`：

- 3.8 把“温室拟真场景页 / 花盆藤蔓水壶”等当前规则改成中性的“Figma 高拟真场景页 / 设计稿装饰贴图”，保留 full-bleed 和长图约束。
- 4.2 删除不存在的 `docs/pm/phase-1-competitor-analysis.md`、`phase-1-scorecard.md`，改为：
  - `docs/pm/README.md`
  - 当前调研资料 `docs/pm/2026-10-10-personal-ai-user-research.md`
- 4.3 删除 9 个不存在的同步 Beta v1 文档，改为：
  - `docs/ai/ARCHITECTURE.md`（同步流 / 同步边界）
  - `docs/ai/LOCATIONS.md`、`docs/ai/FEATURE_MAP.md`
  - `src/services/syncManager.ts`、`syncRepository.ts`、`syncHttpTransport.ts`
  - `apps/server/src/modules/auth|devices|sync/*`
  - `apps/server/test/*.sync-spec.ts`
  - `src/types/sync.ts`
  - 说明历史 Beta v1 计划未保留，不要引用不存在文件。

#### 6.7 文档链接检查

写一个一次性 Node/PowerShell 检查（不提交脚本）：

- 解析 `docs/ai/README.md`、`AGENTS.md`、根 `README.md` 中所有 `` `...md` `` 和 Markdown 链接。
- 以文件所在目录为基准解析相对路径。
- 输出所有不存在的路径，必须为 0。
- 对 `docs/ai/README.md` 额外检查锚点/纯文本引用是否指向现有文件。

### Step 7：全量验证

按顺序执行，失败先隔离复跑，不要直接改业务断言：

```powershell
npm run test:renderer
npm run test:electron
npm run lint
npx tsc -b
npm run build
```

补充扫描：

```powershell
# 生产零 greenhouse（不含测试、快照）
rg -n "greenhouse" src electron --glob '!**/*.test.*' --glob '!**/__tests__/**' --glob '!**/*.snapshot.txt'
# 旧 focus 名称零残留
rg -n "FocusTimerGardenScene|focus-greenhouse" src scripts docs/ai
# 孤儿零残留
rg -n "gardenLayout" src docs/ai
# 当前 CSS 零 greenhouse 选择器（快照除外）
rg -n "\.greenhouse|greenhouse-" src --glob '*.css'
```

期望：全部为 0，或只剩已注释的负向守卫/历史台账；逐条在报告中说明。

### Step 8：最终启动与视觉抽查

1. 启动 dev（隔离数据）：

```powershell
$env:LM_USER_DATA_DIR = 'E:\project\code\LifeManager-worktrees\migration-cleanup\.design\migration-cleanup-userdata'
$env:LM_JOURNAL_ROOT = 'E:\project\code\LifeManager-worktrees\migration-cleanup\.design\migration-cleanup-userdata\journals'
npm run dev
```

2. 确认：

- Vite dev server 正常启动。
- Electron 窗口打开，无启动报错。
- 数据库只落在 `.design/migration-cleanup-userdata`。
- 关闭窗口/进程后端口释放。

3. 视觉抽查（用已更新的脚本，`--base-url http://127.0.0.1:5180`）：

```powershell
node scripts/visual-qa/focus-timer-paper-parity.mjs --base-url http://127.0.0.1:5180
node scripts/visual-qa/task-manager-paper-parity.mjs --base-url http://127.0.0.1:5180
node scripts/visual-qa/calendar-paper-parity.mjs --base-url http://127.0.0.1:5180
node scripts/visual-qa/settings-paper-parity.mjs --base-url http://127.0.0.1:5180
node scripts/visual-qa/health-paper-parity.mjs --base-url http://127.0.0.1:5180
node scripts/visual-qa/paper-ui-parity.mjs --base-url http://127.0.0.1:5180
```

至少确认：

- 专注页：`.focus-paper-scene` 可见；无 `img` 背景、无 `backdrop-filter`；旧 `.focus-greenhouse-scene` 不存在。
- 任务：新建/编辑弹窗 `task-edit-paper-modal` 可见；PaperModal 外壳、固定底部、删除按钮样式正常。
- 日历：课程详情/编辑弹窗 `course-detail-paper-modal` / `course-edit-paper-modal` 可见。
- 设置：`user-options-paper-shell` 可见；分区导航、卡片、主题切换正常；无旧类名。
- 健康：睡眠弹窗 `sleep-record-paper-modal` 可见；表单分区和底部按钮正常。

如果某个脚本因日期/环境失败，先隔离复跑；仍失败时记录脚本名、错误、截图路径，不得用“脚本过时”直接跳过。

4. 清理：

```powershell
Get-NetTCPConnection -LocalPort 5180 -ErrorAction SilentlyContinue | Select-Object OwningProcess
# 结束本轮启动的 node/electron 进程；不要结束用户其他进程
```

确认 `.design/migration-cleanup-userdata` 之外没有新增数据库文件。

---

## 4. 验收清单

### 4.1 代码与命名

- [ ] `FocusTimerGardenScene.tsx/css/test.tsx` 已改名为 `FocusTimerPaperScene.*`。
- [ ] `FocusTimerGardenScene` / `focus-greenhouse-scene` 在 `src`、`scripts`、`docs/ai` 中零残留（历史台账除外且已标注）。
- [ ] `src/**` 生产 TS/TSX/CSS 中不再有 `greenhouse` 类名、测试 id、组件名、CSS 变量名。
- [ ] `scripts/visual-qa/**` 中当前生产选择器全部使用新名；负向守卫有注释。
- [ ] `ProgressTaskItem` 默认外观为 paper，编辑器类名为 `progress-task-inline-editor-paper`。
- [ ] `notes-greenhouse` / `journal-greenhouse` 已从生产 className 删除，`notes-paper-scene` / `journal-paper-scene` 保留。
- [ ] `calendar-paper.css` 的 `.greenhouse-action` 和温室装饰选择器已删除。
- [ ] `shell.css` token 已改名，颜色值/比例未变；相关测试断言已更新。

### 4.2 孤儿与文档

- [ ] `src/pages/daily-summary/gardenLayout.ts` 与 `gardenLayout.test.ts` 已删除。
- [ ] `notes.css.snapshot.txt` 保留，三个导入它的测试通过。
- [ ] `docs/ai/README.md` 重写完成，所有链接可解析。
- [ ] `docs/pm/README.md` 已创建，指向现有调研资料。
- [ ] `AGENTS.md` 4.2/4.3/3.8 不再引用不存在文件或温室当前规则。
- [ ] 根 `README.md` 文档入口不再指向不存在文件。
- [ ] `docs/ai/GUARDRAILS.md` 顶部有 2026-11-28 收口说明；FocusTimer 旧预设要求已改为纸面光影；`gardenLayout.ts` 当前引用已删除。
- [ ] `docs/ai/FEATURE_MAP.md` / `LOCATIONS.md` / `TESTING.md` / 模块文档中的当前路径与 class/testid 已同步。

### 4.3 测试与构建

- [ ] 所有定向测试通过。
- [ ] `npm run test:renderer` 通过（文件数因删除 `gardenLayout.test.ts` 减少 1，以实际输出为准）。
- [ ] `npm run test:electron` 通过。
- [ ] `npm run lint` 通过。
- [ ] `npx tsc -b` 通过。
- [ ] `npm run build` 通过（含 Electron 打包）。
- [ ] 最终 `npm run dev` 在隔离数据目录下启动通过。
- [ ] 五个关键界面视觉抽查通过，截图/报告落在 `artifacts/visual-qa/migration-cleanup/`。

### 4.4 工作树纪律

- [ ] 没有 commit / push / merge。
- [ ] 没有修改 `package.json` / lockfile / 依赖。
- [ ] 没有写真实 `%APPDATA%\lifemanager`。
- [ ] 没有删除旧工作树、旧远端分支。
- [ ] `git status` 只包含本轮收口改动；报告列出改动文件数。
- [ ] 注意：`.gitignore` 的 `docs/*` 会忽略新建文档。`docs/plans/2026-11-28-migration-cleanup-plan.md` 与 `docs/pm/README.md` 需要用 `git add -f` 才能进入版本库；执行对话不提交，验收时用 `Test-Path` 确认文件存在，最终由主对话 force-add。

---

## 5. 提交切片建议（执行对话不提交）

验收通过后，主对话可按以下切片提交：

1. `refactor: 专注场景改为纸面命名`
   - FocusTimerPaperScene 三文件、引用、测试、focus QA。
2. `refactor: 统一弹窗与设置纸面类名`
   - 通用 modal/form、任务/日历/健康/笔记/设置域类名与测试。
3. `chore: 清理孤儿布局与旧取色 token`
   - gardenLayout 删除、calendar 死选择器、shell token、App scenic 测试。
4. `docs: 修正迁移收口后的文档入口`
   - README、AGENTS、GUARDRAILS、FEATURE_MAP、LOCATIONS、TESTING、模块文档、pm README。

---

## 6. 风险与处理

| 风险 | 处理 |
| --- | --- |
| 全局替换误伤负向守卫 | 先替换生产代码，再逐测试判断；负向守卫保留并注释 |
| `paper-form-stack` 等新类名与现有类冲突 | 执行前 `rg` 检查；当前已确认无冲突 |
| `ProgressTaskItem` 默认值改变导致测试失败 | 这是纸面基线应有的修复；更新测试为 paper 断言，不改业务逻辑 |
| `shell.css` token 改名导致视觉变化 | 只改名，不改值；App scenic 测试 + 构建后抽查 |
| `calendar-paper.css` 删除死选择器导致按钮样式变化 | 保留通用 `.ant-btn` 和 `.calendar-paper-action`；日历 QA 覆盖 |
| `docs/ai/README.md` 重写丢失有用信息 | 只保留当前入口和稳定事实；历史细节留在 `docs/plans` / `LEGACY.md` |
| 全量测试 lazy 超时 | 先隔离复跑失败文件；确认非本轮改动导致后再记录，不改业务断言 |
| 视觉 QA 脚本依赖日期/环境 | 先按脚本自身参数运行；失败时隔离复跑并记录证据，不用“脚本过时”跳过 |

---

## 7. 交付报告模板

执行完成后按以下结构报告：

```markdown
# 迁移收口交付报告

## 结果
- 完成/未完成：
- 工作树：
- 分支：
- HEAD：
- 改动文件数：
- 是否 commit/push：否

## 改名与删除
- 重命名文件：
- 删除文件：
- 保留但未改的文件及原因：

## 验证
- 定向测试：
- 渲染全量：X 文件 / Y 项
- Electron：X 文件 / Y 项
- lint：
- tsc：
- build：
- npm run dev：
- 视觉抽查：

## 残留
- 仍含 greenhouse 的位置（逐条说明是负向守卫/历史台账）：
- 未完成项/阻塞项：

## 建议提交切片
1.
2.
3.
```

---

## 8. 执行纪律

- 使用目标模式：按本计划连续执行，不中途停下来征求确认；只有遇到无法自行解决的阻塞才停止并报告。
- 每完成一个 Step 跑该步定向验证；失败先修复再继续。
- 不 commit、不 push、不 merge。
- 不删除旧工作树、旧远端分支、旧版本目录。
- 不安装依赖。
- 不写真实用户数据目录。
- 所有路径使用绝对路径或从工作树根开始；命令在 `E:\project\code\LifeManager-worktrees\migration-cleanup` 下执行。
