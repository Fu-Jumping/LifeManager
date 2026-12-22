# 强调色与设置模块

适用范围：修改强调色系统、固定浅色视觉基底、设置保存、用户选项分组与 AI 连接配置

最后更新时间：2026-12-22

> **Figma 组件库全面对齐（2026-12-04）**：当前已落地统一 Figma 设计系统（`src/styles/figma-tokens.css` + `src/assets/figma-icons/` + `src/components/design-system/` 共 18 个组件/子组件及 `<FigmaIcon />`）。Light + Emerald 1:1 匹配 Figma 变量真源，并与 4 档外观模式（`light`/`dark`/`schedule`/`system`，含深色暖炭）× 6 套主题强调色（含 `soil` 沃土）实时衔接。`src/styles/greenhouse.css` 等历史温室资产已整体拆除。


## 1. 模块角色

该模块负责：

- 固定浅色产品基底与强调色 CSS 变量
- tooltip / popover / 滚动条等全局样式基线
- 用户选项弹窗与设置写回
- AI provider 配置、连接验证和模型发现
- 数据设置中的本地完整备份包（`.zip`）与 JSON 快照导出 / 恢复
- 专注设置中的番茄钟循环配置与持久化规范化

## 2. 关键文件

### 强调色上下文

- `src/context/ThemeProvider.tsx`
- `src/context/ThemeContext.tsx`

### 全局样式与 Figma 设计系统

- `src/styles/themes.css`
- `src/styles/paper.css`（4×6 纸面与深色暖炭主题色板）
- `src/styles/figma-tokens.css`（Figma Design Library 尺度/圆角/10 阶语义色/阴影变量）
- `src/index.css`
- `src/hooks/useTransientScrollbar.ts`

### 设计系统组件与图标库

- `scripts/sync-figma-icons.mjs`（从 `.design/figma-refresh-v1/sources/` 同步并清洗 SVG 资产）
- `src/assets/figma-icons/svg/*` 与 `src/assets/figma-icons/iconRegistry.ts`
- `src/components/design-system/`（`<FigmaIcon />` 与全部 18 个 Figma 组件：`DSButton`、`DSGhostButton`、`DSSwitch`、`DSCheckbox`、`DSCheckmark`、`DSTodoCheck`、`DSInput`、`DSInputClearAll`、`DSTextarea`、`DSTextareaResizeHandle`、`DSSegmented`、`DSSegmentedItem`、`DSTag`、`DSAvatar`、`DSTimeDivider`、`DSCalendarWeek`、`DSFocusIndicator`、`DSWeeklySummaryCard`）
- `src/components/paper/*`（只保留 `PaperModal`、`PaperPage`、`PaperPopover` 与浮层类名；`PaperButton` / `PaperTag` / `PaperTabs` / `PaperSegmentedControl` 已淘汰）

### 设置入口

- `src/components/UserOptionsModalContent.tsx`
- `src/components/settings/UserOptions*.tsx`

### 数据与类型

- `src/types/index.ts`（`AppSettings`、`PomodoroSettings`）
- `src/types/backup.ts`（`BackupManifest`、`BackupInspectionResult`、`BackupExportResult`、`BackupRestoreResult`）
- `src/commands/settings.ts`
- `src/shared/settings.ts`
- `src/shared/pomodoroSettings.ts`
- `electron/backup/zipArchive.ts`、`electron/backup/backupService.ts`

## 3. 当前实现心智模型

### 3.1 用户选项分组与可见命名

当前 UI 分组已收口为：

- `基础设置`
- `显示设置`
- `时间设置`
- `专注设置`
- `AI 助手`
- `数据设置`
- `关于与版本`

说明：

- `focus` tab key 保持不变，仅显示名改为 `专注设置`
- 历史 `notifications` tab 会归并映射到 `schedule`

### 3.2 全局 tooltip / passive popover 纸面气泡基线（历史称温室绿色气泡，2026-11-27 温室拆除后为纸面气泡）

样式统一在 `src/index.css`：

- `.ant-tooltip`
- `.ant-popover:not(.ant-popconfirm)`

`Popconfirm` 仍保持独立样式，不并入 Tooltip / passive popover 温室绿色体系。

Tooltip 使用单一连续表面：主体取消独立阴影与描边，隐藏 AntD 独立箭头，由 Tooltip 根层生成同色延展箭头并统一投影；Popover 仍保留自己的主体/箭头结构。

### 3.3 transient scrollbar（滚动显隐）体系

- 滚动容器通过 `useTransientScrollbar` 控制 `is-scrolling`
- CSS 只显示 thumb，轨道/角落/箭头隐藏
- 适用于 DailySummary、FocusTimer、TaskManager、UserOptions 等主容器

### 3.4 AI 配置与连接结果

AI 设置通过 `UserOptionsAiTab`：

- provider/baseUrl/model/apiKey
- 连接测试四态结果（成功/警告/失败/未验证）
- 运行时能力判断依赖最近验证结果，不只看 preset

### 3.5 外观策略

当前外观策略已升级为 **4 档外观模式 × 6 套主题强调色**：

- 外观模式：`light`（浅色纸面）/ `dark`（深色暖炭 `#161513`）/ `schedule`（07:00–19:00 昼夜自动）/ `system`（跟随系统）
- 6 套主题强调色：`mist`（晨雾）、`sunrise`（朝阳）、`sky`（晴空）、`emerald`（翠叶，Light 1:1 匹配 Figma Leaf）、`sunset`（暮光）、`soil`（沃土），支持「随一天时间流转」开关按时段切换
- `settings.general.theme` 仍是兼容字段名，与 `colorMode`、`themeTimeAuto` 共同通过 `src/context/ThemeProvider.tsx` 同步 AntD `ConfigProvider`、DOM `data-theme`/`data-color-mode` 与 `--lm-paper-*`/`--lm-ds-*` CSS 变量
- 2026-12-05 窗口外壳与底色同步升级为「L 型一体外壳 + 四角圆角独立主画布」（方案 21）：`--lm-sidebar-bg` 在浅色下为 `color-mix(in srgb, var(--lm-paper-accent) 4%, var(--lm-paper-surface-subtle))`、深色暖炭下为 `color-mix(in srgb, var(--lm-paper-accent) 2.5%, #121110)`，统一作为 `body`、`.lm-app-shell`、顶部 `38px` `.lm-shell-titlebar` 与左侧栏底色，主画布 `.lm-content-surface` 呈现 `top: 38px; right: 8px; bottom: 8px;` 的 `12px` 四角圆角卡片，页面顶栏右侧不再额外避让窗口按钮（`--lm-win-controls-inset: 20px`）

### 3.6 番茄钟循环设置（2026-11-04；2026-12-11 移除云同步链路）

「专注设置」新增子分组 `番茄钟循环`，6 个控件：

| 控件 | 表单字段 | 设置字段 | 范围 / 语义 |
| --- | --- | --- | --- |
| `启用间隔休息与多轮循环` | `pomodoroEnabled` | `enabled` | 关闭后番茄钟完全等价旧单次倒计时 |
| `每组专注轮数` | `pomodoroRounds` | `rounds` | 1..12，默认 4 |
| `重复组数（0 为持续循环）` | `pomodoroSets` | `sets` | 0..12，默认 1；0 表示只能手动结束 |
| `间隔休息（分钟）` | `pomodoroShortBreak` | `shortBreakMinutes` | 1..60，默认 5 |
| `组末长休息（分钟，0 为跳过）` | `pomodoroLongBreak` | `longBreakMinutes` | 0..60，默认 15；0 跳过 |
| `自动进入下一段` | `pomodoroAutoStartNext` | `autoStartNext` | 默认开启；关闭时每段结束停在暂停态 |

关键边界：

- `settings.focus.pomodoro` 整组持久化在 `DBData.settings.focus.pomodoro`，不进入页面 localStorage。
- `src/shared/pomodoroSettings.ts` 的 `normalizePomodoroSettings` 是设置合并、表单回填与主进程 runtime 入参共用的规范化入口，对越界值逐字段 clamp。
- 关闭循环开关时，4 个数字控件与「自动进入下一段」禁用，由 `Form.useWatch('pomodoroEnabled', form)` 驱动。
- 表单带说明 `运行中修改在下次开始时生效`：配置在 `start` 时以快照形式传入主进程，运行中途修改不会让状态机变轨。
- 番茄钟专注时长复用 `settings.focus.defaultDuration`，不新增重复字段。

### 3.5 全站默认 110% 缩放与显示设置控制

- `electron/zoom.ts` 与 `src/shared/settings.ts` 分别定义 `DEFAULT_ZOOM_FACTOR = 1.1` / `DEFAULT_UI_ZOOM_FACTOR = 1.1`（范围 `0.5–2.0`）；`Ctrl+0` 重置回 `110%`（`1.1`）。
- `AppSettings['interface'].uiZoomFactor` 保留为设备本地字段（不加入 `USER_SETTINGS_PATHS`），由 `electron/main.ts` 在启动、`did-finish-load`、`did-navigate`、`did-navigate-in-page` 自动应用，并在快捷键（`Ctrl++/-/0`）及 IPC（`app:get-zoom-factor` / `app:set-zoom-factor`）变更时调用 `updateMainDBUiZoomFactor` 写回数据库且广播 `lifemanager:zoom-changed`。
- `src/components/settings/UserOptionsDisplayTab.tsx` 在「主题与外观」卡片下提供「界面缩放」预设档位（`90%`、`100%`、`110%（默认）`、`120%`），与快捷键双向同步；快捷键调出非预设比例时展示当前百分比及一键「恢复 110%」按钮。

### 3.7 设置弹窗未保存修改检查基线化（2026-12-22，RC-7）

- `src/components/UserOptionsModalContent.tsx` 不再使用 AntD 表单 `form.isFieldsTouched()` 判断是否有未保存修改（初始化异步回填即会触发 touched 导致无改动关窗误弹提醒），改为基于 `hydratedBaselineRef` 比较保存型表单字段语义差值。
- 即时生效显示项（主题强调色、深浅模式、随时间流转、界面缩放、`aiLastValidatedAt`）在变更并立即生效后同步推进基线，不触发保存确认；AI 验证异步回填在 `aiSecretHydrated` 就绪前锁定，避免竞态标脏。

## 4. 高频修改场景

### 4.1 改强调色变量、Figma Tokens 或设计系统组件

先看：

- `src/styles/figma-tokens.css`
- `src/styles/paper.css`
- `src/styles/themes.css`
- `src/context/ThemeProvider.tsx`
- `src/components/design-system/*`
- `scripts/sync-figma-icons.mjs`（更新/扩充图标资产后运行 `node scripts/sync-figma-icons.mjs`）

### 4.2 改 tooltip / popover / 滚动条视觉

先看：

- `src/index.css`
- `src/hooks/useTransientScrollbar.ts`

### 4.3 改用户选项布局、分组和字段

先看：

- `src/components/UserOptionsModalContent.tsx`
- `src/components/settings/UserOptionsDisplayTab.tsx`
- `src/components/settings/UserOptionsFocusTab.tsx`
- `src/components/settings/UserOptionsDataTab.tsx`

### 4.4 改 AI 设置、连接测试和模型发现

先看：

- `src/components/settings/UserOptionsAiTab.tsx`
- `src/services/aiConnectionValidation.ts`
- `src/services/aiModelDiscovery.ts`
- `src/shared/ai/providerPresets.ts`

### 4.5 改番茄钟循环设置或本地备份导入导出

先看：

- `src/shared/pomodoroSettings.ts`
- `src/shared/settings.ts`
- `src/components/settings/UserOptionsDataTab.tsx`
- `electron/backup/backupService.ts`、`electron/backup/zipArchive.ts`、`src/types/backup.ts`
- `docs/plans/2026-11-04-pomodoro-interval-break-and-repeat-implementation-plan.md`

## 5. 高频测试入口

- `src/components/UserOptionsModal.*.test.tsx`
- `src/components/UserOptionsModal.pomodoro.test.tsx`
- `src/components/settings/UserOptionsFocusTab.test.tsx`
- `src/components/settings/__tests__/UserOptionsDisplayTab.zoom.test.tsx`
- `src/components/UserOptionsModal.aiSettings.core.test.tsx`
- `src/components/UserOptionsModal.aiSettings.layout.test.tsx`
- `src/components/UserOptionsModal.aiSettings.validation.test.tsx`
- `src/components/UserOptionsModal.aiSettings.apiKey.test.tsx`
- `src/components/UserOptionsModal.aiSettings.models.test.tsx`
- `src/components/UserOptionsModal.aiSettings.providers.test.tsx`
- 共享夹具：`src/test/userOptionsAiSettingsMocks.ts`、`src/test/userOptionsAiSettingsHarness.tsx`（2026-12-10 拆分，共 6 份 / 32 条；整组命令 `npx vitest run --maxWorkers=8 UserOptionsModal.aiSettings`）
- `src/components/UserOptionsModal.lazyTabs.test.tsx`
- `src/shared/pomodoroSettings.test.ts`
- `electron/backup/backupService.test.ts`
- `electron/backup/zipArchive.test.ts`
- `src/App.aiAssistantSurface.test.tsx`

## 6. 搜索关键词

- `normalizeUserOptionsTab`
- `normalizeThemeAccent`
- `general.theme`
- `aiValidationResult`
- `notifyFocusReminderInterval`
- `transient-scrollbars`
- `ant-popover:not(.ant-popconfirm)`
- `focus.pomodoro`
- `pomodoroEnabled`
- `normalizePomodoroSettings`
- `backup:export-package`
- `backup:restore-package`
