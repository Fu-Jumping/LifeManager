# 强调色与设置模块

适用范围：修改强调色系统、固定浅色视觉基底、设置保存、用户选项分组与 AI 连接配置

最后更新时间：2026-12-28

> **Figma 组件库全面对齐（2026-12-04）**：当前已落地统一 Figma 设计系统（`src/styles/figma-tokens.css` + `src/assets/figma-icons/` + `src/components/design-system/` 共 18 个组件/子组件及 `<FigmaIcon />`）。Light + Emerald 1:1 匹配 Figma 变量真源，并与 4 档外观模式（`light`/`dark`/`schedule`/`system`，含深色暖炭）× 6 套主题强调色（含 `soil` 沃土）实时衔接。历史 `greenhouse.css` 等温室资产已整体拆除。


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

- `src/components/UserOptionsModalContent.tsx`（无顶栏定高 `PaperModal` 编排外壳、左侧 218px 全高搜索与分组导航、scroll-spy、`Ctrl + ,` / `/` / `Esc` 键盘流）
- `src/components/settings/settingsSearch.ts`（7 分区 3 分组元数据、`normalizeUserOptionsTab` 与实时多词检索索引）
- `src/components/settings/useSettingsAutosave.ts`（串行持久化队列、350ms 文本防抖、增量合并最新数据库快照防覆盖后台写入）
- `src/components/settings/SettingsControls.tsx`（`SettingsSection` / `SettingsGroup` / `SettingsRow` / `SettingsSegmentedRadio` / `SettingsStepper` / `AppearanceModePreviewSvg` / `DaylightThemeRail`）
- `src/components/settings/UserOptionsGeneralTab.tsx` / `UserOptionsDisplayTab.tsx` / `UserOptionsScheduleTab.tsx` / `UserOptionsFocusTab.tsx` / `UserOptionsAiTab.tsx` / `UserOptionsDataTab.tsx` / `UserOptionsAboutTab.tsx`
- `src/components/settings/ExternalAgentStatusPanel.tsx`（卡片外标题与纯文字在线状态 + 原生 `<details>` 折叠配置预览）
- `src/components/settings/settings-paper.css`（现代桌面设置中心纸面与深色暖炭样式）

### 数据与类型

- `src/types/index.ts`（`AppSettings`、`PomodoroSettings`）
- `src/types/backup.ts`（`BackupManifest`、`BackupInspectionResult`、`BackupExportResult`、`BackupRestoreResult`）
- `src/commands/settings.ts`
- `src/shared/settings.ts`
- `src/shared/pomodoroSettings.ts`
- `electron/backup/zipArchive.ts`、`electron/backup/backupService.ts`

## 3. 当前实现心智模型

### 3.1 用户选项分组与可见命名（2026-12-24 现代桌面设置中心重构）

当前采用参考 Antigravity 的全高分栏结构（无全局标题栏、无底部强制保存栏，左侧 `218px` 搜索框 + 3 组 7 项导航，右侧独立顶级标题 + 卡片外二级子分区标题）：

- 分组 1：`通用`（`profile`）、`外观`（`display`）、`时间与日程`（`schedule`）、`专注与提醒`（`focus`）
- 分组 2：`AI 助手`（`ai`）
- 分组 3：`数据与备份`（`data`）、`关于`（`about`）

说明：

- 内部 key 保持 `profile` / `display` / `schedule` / `focus` / `ai` / `data` / `about`，兼容既有跳转入口
- 历史 `general` 映射到 `profile`；`notifications` 映射到 `focus`（提醒项现并入 `专注与提醒`）；`companion` / `appearance` / `daily-summary` / `sync` 映射到 `display`
- 全局按 `Ctrl + ,`（macOS `Cmd + ,`）打开设置中心；弹窗内按 `/` 聚焦搜索，搜索非空时按 `Esc` 优先清空搜索；搜索命中折叠区时自动展开原生 `<details>` 面板
- 常规设置即时自动保存（开关、单选、滑轨、下拉、步进器按钮、头像、导出目录立即落盘；文本输入防抖 350ms 并在关窗时冲刷），统一经 `useSettingsAutosave` 串行队列合并最新数据库快照，避免覆盖后台写入的 `uiZoomFactor`、`weeklyReflectionSchedule.lastPromptedDate` 等字段；同时已接入 `onBeforeQuitFlush`、`pagehide`、外部强制关闭（如专注锁定切 `visible=false`）与组件卸载后台刷盘（经 `trackInflightRendererFlush` 保活，失败弹窗主动选择「直接关闭」时明确取消并不再重刷）
- 零带色文字胶囊徽章、零左侧彩色引用竖条；深色暖炭模式下 OpenAI 单色图标自动反色提亮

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

- AI 设置通过 `UserOptionsAiTab`（`src/components/settings/UserOptionsAiTab.tsx`）：
  - provider/baseUrl/model/apiKey
  - 连接测试四态结果（成功/警告/失败/未验证）
  - 运行时能力判断依赖最近验证结果，不只看 preset
  - **显式清除 API Key 与草稿隔离（`T14-09`）**：清空输入框不会自动抹除本机安全存储密钥，必须点击「清除」触发基于 `PaperModal` 的显式确认弹窗（`dataTestId="ai-settings-clear-api-key-modal"`）确认后才清除；关闭设置弹窗时立即清空内存密钥草稿，顶部保存状态同步展示 API Key 保存/报错反馈（`T13-02`）；空模型名按当前服务商推荐填充或阻断无效回退。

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

### 3.7 界面缩放步进器与每日总结板块网格（2026-12-24 更新）

- `src/components/settings/UserOptionsDisplayTab.tsx` 提供 4 张独立内联 SVG 外观模式预览卡、单行 6 色「一日天色滑轨」（`DaylightThemeRail`，带 0px 偏移同心滑动环）以及左减右加界面缩放步进器（`50%–200%`，步进 `10%`，非 `110%` 时显示 `恢复默认`），与快捷键双向同步。
- 每日总结显示板块已从 2 列拖拽板改为紧凑的 2×4 全格可点开关网格（保留 `sectionOrder` 数据不变），标题行右侧显示纯文字 `已显示 X / 8` 与条件 `全部显示` 按钮。
- `专注与提醒` 内的 `每周复盘提醒` 直接接入 `settings.ai.weeklyReflectionSchedule`（周五/周六/周日/周一），切换时保留 `lastPromptedDate` 不丢失。

### 3.8 Batch 1–4 层级、自动保存与组件加固（2026-12-25 更新）

- **自动保存失败挽留与偏好清理（`T13-01`、`T13-02`、`T04-04`、`T04-07`）**：`useSettingsAutosave.ts` 的 `flushPendingSaves()` 在落盘未全部成功或处于 `error` 时真实返回 `false` 触发关窗挽留；音量滑块与其它控件在关窗前完成冲洗；备份导出先预检默认目录可写性并在不可用时回退另存为框，恢复携带偏好包时同步清理本机多余 `localStorage` 偏好，`<userData>/media` 随完整 `.zip` 备份打包恢复。
- **确定性 `z-index` 层级与浮层修复（`T13-03`、`T13-05`、`T13-09`、`T13-13`）**：`src/styles/overlay-scrollbars.css`、`src/styles/shell.css` 与 `src/index.css` 统一锁定 `950`（页面悬浮滚动条）< `960`（顶部标题栏）< `1000`（弹窗遮罩）< `1005`（弹窗内悬浮滚动条）< `1050+`（下拉/气泡浮层）；`GlobalOverlayScrollbars.tsx` 启用 `requestAnimationFrame` 节流、单轮双轴测量与断开节点即时清理，`.settings-nav` 标记 `data-overlay-scrollbar="none"`；`src/styles/paper-overlays.css` 补充 AntD 6 `.ant-modal-container` 匹配；`PaperModal.tsx` 通过 `PaperModalZIndexContext` 自动派生嵌套 `stackLevel` 并扩大子树内容监听。
- **图标、对比度与设置搜索补全（`T13-04`、`T13-06`、`T13-07`、`T13-10`、`T13-11`、`T13-12`）**：`scripts/sync-figma-icons.mjs` 补齐 `sidebar-left-filled` / `sidebar-right-filled`；`.lm-ds-icon` 设 `overflow: visible` 通过 `verify-icon-clipping.mjs` 校验；`startupTheme.ts` / `figma-tokens.css` 提升浅色强调按钮文字对比度；`settings-paper.css` 修复禁用危险按钮置灰态；`settingsSearch.ts` 与 `UserOptionsModalContent.tsx` 补全搜索词条与 `rovingTabKey` 对齐；`useTransientScrollbar.ts` 清理无用 `--lm-scrollbar-thumb-*` 内联写入（完整保留 `src/hooks/useScrollEdgeFade.ts`）。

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

### 3.9 2026-12-28 审计第三批第三组（Group 3C）外框与设置加固

- **缩放持久化排队（`LM-121`）**：`getPersistedUiZoomFactor` 优先读取未落盘/落盘中的缩放比例（`pendingUiZoomFactor` / `activeZoomFlushFactor` / `pendingZoomFallbackOverride`）；`persistUiZoomFactor` 在外部写锁生效、备份进行中或写库返回空时不再静默丢弃，而是在 `onLeaseChanged` 释放及 `runExclusiveBackupOp` 结束后自动补刷写库。
- **多屏窗口边界（`LM-122`）**：非最大化窗口顶部判定容许 `8px` 粗边框误差（`y = -30` 仍判不可见）；`computeConstrainedMainWindowMinSize` 防御非正数最小宽高；`reconcileMainWindowDisplayBounds` 优先按窗口所在屏幕计算最小尺寸。
- **恢复默认设置明确告知（`LM-124` / Q4）**：`settings-reset-defaults-modal` 确认弹窗明确逐项列出会被还原的全部设置（头像、昵称、签名、自定义问候语、开机启动与关闭行为、伴侣设定、日程规则、饮食与饮水目标、番茄钟与专注应用锁定黑白名单/解锁规则、提醒、外观与 110% 缩放、每日总结栏目开关及 AI 偏好）及保留项（任务/习惯/日记/笔记、总结模板、默认导出目录、已保存 API 密钥）。

### 3.10 2026-12-28 审计第四批（`LM-140`, `LM-160`, `LM-167`–`LM-171`）加固

- **遮罩窗单向主题同步（`LM-140`）**：新增最小权限只读广播通道 `focus-lock-overlay:theme-changed` 及 `subscribeStartupThemeSnapshot`，运行期切换主题或深浅色时同步更新遮罩窗背景色与主题属性。
- **下线联网搜索密钥明文 IPC（`LM-160`）**：保留主进程 `AISecretStore` 读取方法，移除 IPC `ai-search-secret:read` 与渲染端桥接，设置页改用 `aiSearchSecretReadStatus` 判断是否存在密钥。
- **提醒空闲态清洗与 IPC 发件人校验（`LM-167`, `LM-168`）**：`syncFocusReminderState` 改用清洗后的 `safeElapsed === 0 && safeStartedAt === null` 判断空闲态；`app:get-version` 与 `app:get-zoom-factor` 补齐 `assertMainWindowSender`。
- **导出图片路径保护（`LM-169`）**：`normalizeImageExportDir` 拦截 `\0` 与 UNC 网络路径（保留 `'D:' -> 'D:\\'` 契约），`saveImageToDefaultPath` 同时对逻辑路径和 `realpath` 校验 `isSensitiveMediaPath`。
- **设置变更联动与结构校验（`LM-170`, `LM-171`）**：`CountdownTimer.tsx` 在 `dayStartHour` 变更后立即重排倒数日；`FocusTimer.tsx` 与 `CountdownTimer.tsx` 均对 `settings` 对象做非空普通对象校验。
