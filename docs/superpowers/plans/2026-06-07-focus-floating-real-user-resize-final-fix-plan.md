# 专注悬浮窗真实用户缩放最终修复计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:systematic-debugging`, `superpowers:test-driven-development`, `electron-development`, `build-web-apps:frontend-testing-debugging`, and `superpowers:verification-before-completion`. 本计划是继续修复同一连续回归，任何代码修改前必须先完成本计划自检。

## Goal

彻底修复用户真实操作中仍然存在的两类问题：

- 在专注时钟显示设置中减小悬浮窗宽度或高度时，真实悬浮窗必须同步变小，不能只更新设置值，也不能被旧尺寸事件回弹。
- 鼠标移动到悬浮窗真实可见边缘或四角时，必须进入可拖拽缩放状态，并且拖动后窗口宽高受限在宽 `220..420`、高 `72..220`，同时写回 `focusFloatingWindow.display`。

## Scope And Contract

- 当前产品合同保持“允许用户在悬浮窗边缘拖拽缩放”，覆盖早前“不可边缘缩放”的旧合同。
- `focusFloatingWindow.display.width/height` 是设备本地尺寸偏好 source of truth，不进入同步数据。
- `focusFloatingWindow.bounds` 只保存位置和辅助 bounds；移动窗口不得误改 display 宽高。
- 主进程 `electron/focusFloatingWindow.ts` 仍是唯一 bounds clamp、真实窗口 resize、持久化和广播入口。
- Renderer `src/focus-floating/FocusFloatingWindowApp.tsx` 只负责命中检测、cursor、手势采样和发送 `edge + delta`。
- 设置面板 `FocusTimerDisplayPanel` 必须通过真实 Slider/InputNumber 交互验证，而不是只验证 hook 函数调用。
- 验收不得只依赖 DOM `elementFromPoint()` 或 CSS 文本断言；必须补真实桌面鼠标坐标和 OS cursor 证据。

## Root Cause Hypotheses

- 假设 A：用户实际运行的并不是刚构建或刚复制的包；桌面快捷方式、开始菜单、安装目录或后台残留进程仍指向旧 `app.asar`。
- 假设 B：上一轮 QA 只验证 WebContents 内部 `elementFromPoint()` 和 CSS cursor，没有把鼠标放到真实屏幕坐标的窗口边缘，因此没有覆盖用户实际 hover 的 OS cursor 路径。
- 假设 C：无边框窗口的可见圆角和内容区域没有贴住真实窗口外沿；用户把鼠标放在窗口外框 1px 或圆角外侧时，既不触发系统 resize，也不触发 renderer 热区。
- 假设 D：renderer 贴边热区在真实环境下被关闭按钮、按钮层级、透明背景、DPI 舍入或事件目标过滤影响，导致真实鼠标 hover 无法进入 resize cursor。
- 假设 E：设置面板真实 Slider/InputNumber 在用户操作中触发的事件序列不同于测试，导致本地 draft、延迟提交、旧 IPC 广播或 preset 回写覆盖了减小后的宽高。
- 假设 F：主进程程序化缩小时仍可能被 `resize/resized` 旧大尺寸事件覆盖，或 `setContentBounds / setBounds / setContentSize` 在 packaged Windows 上没有让 `contentBounds` 变到目标尺寸。

## Files And Responsibilities

- Create: `docs/superpowers/plans/2026-06-07-focus-floating-real-user-resize-final-fix-plan.md`
  - 本计划，记录真实用户路径的最终排查、修复、测试和验收步骤。
- Create/Modify: `.codex-tmp/focus-floating-real-user-resize-os-qa.mjs`
  - 一次性 QA 脚本，不提交；启动用户实际入口，读取快捷方式/进程/app.asar 字段，打开悬浮窗，设置尺寸，采集 debug snapshot、DOM、真实屏幕坐标、OS cursor 和拖拽结果。
- Modify: `electron/focusFloatingWindow.ts`
  - 若主进程尺寸链路失败，修复程序化缩小、原生 resize 回写、bounds clamp、pending resize guard、setBounds fallback。
- Modify: `electron/main.ts` / `electron/preload.ts`
  - 若诊断字段不足，扩展安全 debug IPC；不得暴露通用 Node/Electron 能力。
- Modify: `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 若真实边缘 hover 失败，修复热区尺寸、全局 pointer fallback、交互过滤、cursor 状态和 resize 手势。
- Modify: `src/focus-floating/FocusFloatingWindowApp.css`
  - 若真实边缘 hover 失败，修复热区覆盖、z-index、cursor、可命中背景、圆角内边缘命中和视觉边缘贴合。
- Modify: `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
  - 若真实设置面板减小失败，修复 Slider/InputNumber 受控 draft、提交时机、反向拖动和显示值回退。
- Modify: `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - 若旧响应覆盖新小值，修复 optimistic sequence、stale broadcast guard 和主进程最终广播接收策略。
- Modify tests:
  - `electron/focusFloatingWindow.test.ts`
  - `electron/main.test.ts`
  - `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - `src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx`
  - `src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx`
  - `src/focus-floating/focusFloatingDisplaySettings.test.ts`
- Modify docs:
  - `docs/ai/GUARDRAILS.md`
  - `docs/ai/TESTING.md`
  - 如产品能力说明需要，更新 `docs/product/modules/focus-timer.md`。

## Task A: Plan Gate And Current-State Audit

- [ ] Step 1: 保存本计划文档。
- [ ] Step 2: 自检计划覆盖：设置减小失败、边缘无 resize cursor、边缘拖拽失败、真实用户入口不一致。
- [ ] Step 3: 自检计划覆盖证据链：快捷方式 TargetPath、进程 ExecutablePath、`app.asar` 关键字、debug snapshot、content bounds、renderer inner size、DOM hit-test、真实屏幕坐标、OS cursor、真实 drag 后 display。
- [ ] Step 4: 确认计划无占位词、无不存在路径、无模糊验证命令。

Run:

```powershell
$plan = 'docs/superpowers/plans/2026-06-07-focus-floating-real-user-resize-final-fix-plan.md'
$placeholderPatterns = @('T' + 'BD', 'T' + 'ODO', '待' + '补充', '以后' + '补', '后续' + '补充')
$placeholderPatterns | ForEach-Object { Select-String -Path $plan -Pattern $_ }
$requiredPatterns = @('TargetPath', 'ExecutablePath', 'app.asar', 'focusFloatingGetDebugSnapshot', 'contentBounds', 'window.innerWidth', 'elementFromPoint', 'OS cursor', 'focusFloatingResizeByDelta')
$requiredPatterns | ForEach-Object { Select-String -Path $plan -Pattern $_ | Select-Object -First 1 }
```

Expected: 第一组无匹配；第二组每个关键词至少出现一次。

## Task B: Reproduce The Real User Failure First

- [ ] Step 1: 列出所有可能入口：
  - 桌面 `LifeManager.lnk`
  - 公共桌面快捷方式
  - 开始菜单快捷方式
  - 正在运行的 `LifeManager.exe / electron.exe / node.exe`
  - `release/2.3.0/win-unpacked/LifeManager.exe`
  - `G:\software\LifeManager\LifeManager.exe`
- [ ] Step 2: 对每个入口记录 `TargetPath / WorkingDirectory / Arguments / ExecutablePath / CommandLine`。
- [ ] Step 3: 用 `@electron/asar` 或 `npx asar` 检查用户实际入口的 `resources/app.asar` 是否包含：
  - `focus-floating:get-debug-snapshot`
  - `focus-floating:resize-by-delta`
  - `focus-floating:move-by-delta`
  - `setContentBounds`
  - `thickFrame`
  - `.focus-floating-window__resize-layer`
- [ ] Step 4: 启动用户实际入口，打开主窗口和悬浮窗。
- [ ] Step 5: 通过真实显示设置面板把宽高改为：
  - `420x220 -> 220x72`
  - `420x220 -> 220x160`
  - `320x180 -> 260x128`
- [ ] Step 6: 每次采集：
  - 设置面板显示值
  - `focusFloatingGetDisplaySettings()`
  - `focusFloatingGetDebugSnapshot()`
  - `contentBounds`
  - `window.innerWidth / window.innerHeight`
  - `.focus-floating-window` bounding box
- [ ] Step 7: 用真实桌面鼠标坐标测试悬浮窗外沿内侧和外沿 1px：
  - 上、下、左、右、左上、右上、左下、右下
  - 记录 Windows OS cursor 是否为对应 resize cursor
  - 同时记录 renderer 内部 `elementFromPoint()` 命中元素和 computed cursor
- [ ] Step 8: 用真实鼠标拖拽右下角增大、左上角减小，采集拖拽前后 debug snapshot。

Expected:

```text
actualTargetPath = 用户正在打开的真实 exe
asarHasRequiredKeywords = true
afterPanelShrink.displaySettings.width/height = target
afterPanelShrink.contentBounds.width/height = target
afterPanelShrink.rendererInnerWidth/Height = target
osCursorAtVisibleEdges = resize cursor
afterRealMouseDrag.displaySettings.width/height changes and stays within limits
```

## Task C: Add Failing Tests For The Confirmed Break

- [ ] Step 1: 如果真实设置面板事件序列失败，补 `FocusTimerDisplayPanel.test.tsx`：模拟只触发 `onChange`、快速反向拖动、InputNumber 直接输入小值，期望最终提交小值。
- [ ] Step 2: 如果 hook 旧响应覆盖小值，补 `useFocusFloatingDisplaySettings.test.tsx`：先大后小、旧 Promise 和旧广播乱序返回，不得覆盖最新小值。
- [ ] Step 3: 如果主进程程序化缩小失败，补 `electron/focusFloatingWindow.test.ts`：`setContentBounds` 后 content bounds 仍是旧大尺寸时，必须重放目标尺寸且不得写回旧 display。
- [ ] Step 4: 如果真实 resize hover 失败，补 `FocusFloatingWindowApp.test.tsx`：窗口边缘坐标、resize handle、本体子元素边缘、window/document pointermove 都能进入对应 edge cursor。
- [ ] Step 5: 如果 CSS 命中区域不足，补 CSS 合同测试：热区覆盖到可见边缘，边热区和角热区不小于真实用户可命中面积，按钮层级不吞边缘。
- [ ] Step 6: 运行新增测试，确认先失败，失败原因和 Task B 根因一致。

Run:

```powershell
npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx src/focus-floating/FocusFloatingWindowApp.test.tsx src/focus-floating/focusFloatingDisplaySettings.test.ts --reporter=verbose
npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose
```

Expected: 新增测试在实现前失败，且不是测试拼写、环境或 mock 错误。

## Task D: Implement The Root-Cause Fix

- [ ] Step 1: 仅修复 Task B / Task C 证明确认的断点，不做无关重构。
- [ ] Step 2: 若是安装入口不一致，修复打包/安装/快捷方式同步流程，并让真实 QA 明确输出已验证 exe 路径。
- [ ] Step 3: 若是设置面板失败，修复 draft、提交、IPC 响应顺序和旧广播过滤。
- [ ] Step 4: 若是主进程尺寸失败，统一 `setContentBounds / setBounds / setContentSize` fallback，保证程序化缩小读取到目标 `contentBounds`。
- [ ] Step 5: 若是边缘 hover 失败，扩大或重构 renderer 热区，并确保真实鼠标放在可见边缘时 cursor 改变；必要时增加边缘可见安全区或用主进程 hit-test fallback。
- [ ] Step 6: 若 Electron frameless 原生边缘仍不可靠，保留 renderer 热区为主路径，不再把系统原生边缘命中当唯一验收方式。
- [ ] Step 7: 修复后跑定向测试，新增失败测试必须转绿。

## Task E: Real Runtime QA

- [ ] Step 1: 跑真实用户入口 QA 脚本，必须覆盖设置面板真实交互和真实桌面鼠标坐标。
- [ ] Step 2: 覆盖尺寸组合：
  - `220x72`
  - `220x136`
  - `220x160`
  - `260x128`
  - `320x72`
  - `320x180`
  - `420x220`
- [ ] Step 3: 覆盖边缘：
  - `n / s / e / w / ne / nw / se / sw`
- [ ] Step 4: 覆盖真实拖拽：
  - 右下角增大
  - 左上角减小
  - 中心移动不改宽高
- [ ] Step 5: 覆盖视觉：
  - 无外层白底
  - 圆角正常
  - 窄高不裁切按钮
  - 大尺寸元素明显放大
  - 横条按钮在文字右侧
  - 中文无乱码

## Task F: Documentation And Guardrail Backfill

- [ ] Step 1: 在 `docs/ai/GUARDRAILS.md` 新增本轮连续回归记录，明确上一轮 QA 的盲区和新防复犯项。
- [ ] Step 2: 在 `docs/ai/TESTING.md` 补充真实 OS cursor / 真实鼠标坐标 / 设置面板真实交互验证要求。
- [ ] Step 3: 若行为合同或用户理解发生变化，更新 `docs/product/modules/focus-timer.md`；若只是修复合同未变，可以不更新产品文档。

## Task G: Verification And Commit

- [ ] Step 1: 定向 renderer 测试通过。
- [ ] Step 2: 定向 electron 测试通过。
- [ ] Step 3: 真实用户入口 QA 通过。
- [ ] Step 4: `npm run lint` 通过。
- [ ] Step 5: `npm run test` 通过。
- [ ] Step 6: `npm run build` 通过。
- [ ] Step 7: 如 build 重新生成 `release/2.3.0/win-unpacked`，同步用户实际安装目录并复跑真实用户入口 QA。
- [ ] Step 8: 提交，格式为英文关键字 + 中文摘要 + 中文无序列表正文；本轮降低提交频次，修复闭环后提交一次。
- [ ] Step 9: 最后额外运行 `npm run dev`，并确认 Vite ready + Electron main startup。

## Commit Strategy

本轮不按小原子步骤高频提交。默认一个完整 bug 修复闭环提交，包含：

- 计划文档
- 失败测试
- 根因修复
- 文档防复犯更新
- 真实 QA 脚本不提交，证据写入最终说明

提交格式示例：

```text
fix: 修复悬浮窗真实边缘缩放回归

- 修复设置面板减小宽高不生效的真实链路
- 修复悬浮窗真实边缘 hover 和拖拽缩放
- 补充真实用户入口 QA 与防复犯规则
```

## Final Acceptance Checklist

- [ ] 用户实际打开的 exe 已确认并记录。
- [ ] 用户实际入口 `app.asar` 包含当前修复关键字。
- [ ] 设置面板真实交互可把宽高从大值减小到小值。
- [ ] 悬浮窗 `displaySettings/contentBounds/window.innerWidth/rootBox` 在减小后保持一致。
- [ ] 鼠标放到真实可见边缘和四角会出现对应 resize cursor。
- [ ] 真实拖拽边缘后宽高变化并写回本地 display 设置。
- [ ] 宽高限制仍是 `220..420 / 72..220`。
- [ ] 窄高不裁切按钮，大尺寸元素明显放大。
- [ ] 无白底、圆角正常、中文无乱码。
- [ ] 定向测试、lint、test、build、最终 dev 验证通过。
