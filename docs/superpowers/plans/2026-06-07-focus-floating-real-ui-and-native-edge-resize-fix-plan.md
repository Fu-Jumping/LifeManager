# 专注悬浮窗真实设置缩小与窗口边缘缩放复发修复计划

## Summary

用户使用角度：修复用户当前仍能复现的两类真实体验问题：在主界面“显示设置”里拖动悬浮窗宽度或高度到更小值时，真实悬浮窗不随之缩小；鼠标移动到悬浮窗窗口边缘时，不出现可拖拽缩放状态，也无法通过边缘调整尺寸。

产品经理设计角度：本轮不再把 preload API 直调、mock BrowserWindow、jsdom handle 测试或 WebContents 内侧单点命中当作完成证据。完成标准必须覆盖用户实际入口：桌面快捷方式指向的安装版、主窗口设置面板真实 UI 操作、主进程 `focusFloatingWindow.display` 持久化、悬浮窗 renderer 尺寸、Windows 物理窗口边缘 cursor 和真实拖拽结果。

## Current Baseline

- 当前 git 工作树在开始本轮时干净。
- 当前提交：`a3b8fca fix: 彻底修复专注悬浮窗初始尺寸漂移`。
- 桌面快捷方式目标：
  - `TargetPath`: `G:\software\LifeManager\LifeManager.exe`
  - `WorkingDirectory`: `G:\software\LifeManager`
- 当前 release 与安装目录 `resources\app.asar` 哈希一致：
  - `701C7F9AC51D9CC83C574E84835F628A14EE155EE8F5ACC584268CFEB20214E9`
- 上一轮证据不足点：
  - 直调 `focusFloatingUpdateDisplaySettings()` 能缩小，不等于主窗口设置面板 Slider/InputNumber 真实交互能缩小。
  - `document.elementFromPoint()` 命中 renderer 内侧 resize handle，不等于用户鼠标停在真实 Windows 窗口外边缘时会看到 resize cursor。
  - Playwright WebContents 内拖拽成功，不等于 Win32 物理窗口边缘 hit-test 成功。

## Goals And Non-Goals

### Goals

- 主窗口“显示设置”面板中，用户拖动宽度 Slider 从较大值到较小值，松手后真实悬浮窗宽度必须缩小，并且设置面板数值、`focusFloatingWindow.display.width`、debug `contentBounds.width`、renderer `innerWidth` 一致。
- 主窗口“显示设置”面板中，用户拖动高度 Slider 从较大值到较小值，松手后真实悬浮窗高度必须缩小，并且设置面板数值、`focusFloatingWindow.display.height`、debug `contentBounds.height`、renderer `innerHeight` 一致。
- 主窗口 InputNumber 增减宽高也必须能增能减，不得只增不减或回弹。
- 鼠标移动到真实悬浮窗窗口上下左右边缘与四角时，必须进入可缩放状态；若 Windows 原生无边框外边缘在当前 DPI/圆角下不可靠，必须提供用户可感知的贴边内侧 resize 热区，并保证鼠标反馈和拖拽都成立。
- 真实拖拽后尺寸必须限制在宽 `220..420`、高 `72..220` 并写回本地 `focusFloatingWindow.display`。

### Non-Goals

- 不扩大当前尺寸范围。
- 不新增悬浮窗内部设置按钮。
- 不改变专注会话 runtime、记录保存、完成音或退出保护逻辑。
- 不提交 `.codex-tmp/`、`dist/`、`dist-electron/`、`release/` 或安装目录文件。

## Root-Cause Hypotheses To Verify

- H1：设置面板真实 Slider 拖动没有触发最终提交事件，或者 AntD 的真实 DOM 交互没有走当前测试覆盖的 `onChangeComplete / onAfterChange / pointerup / blur / keyup` 路径。
- H2：设置面板 commit 发生了，但 `useFocusFloatingDisplaySettings` 被旧 initial load、旧广播或旧 IPC 返回覆盖，导致 UI 看似回退或主进程仍保持大尺寸。
- H3：主进程收到小尺寸 patch，但 `applyBounds / applyWindowBounds / persistResizedWindowState` 又被真实窗口 resize 事件覆盖为旧大尺寸。
- H4：悬浮窗 renderer 内侧 resize handle 存在，但真实用户把鼠标放在 Windows 外边缘时，坐标落在窗口外或圆角透明区域，导致看不到 resize cursor；需要在物理窗口矩形内侧边缘带做稳定可见的 hover/drag 反馈。
- H5：真实 OS cursor 自动化之前仍可能使用错误坐标系；必须用 Win32 `GetWindowRect / WindowFromPoint / GetCursorInfo` 或等价物验证采样点落在 LifeManager 悬浮窗上。
- H6：当前 installed app 与用户实际正在操作的进程不一致，或旧进程没有被关闭，导致用户仍在测试旧 renderer/main 代码。

## Files And Responsibilities

- Create `docs/superpowers/plans/2026-06-07-focus-floating-real-ui-and-native-edge-resize-fix-plan.md`
  - 本轮计划、根因假设、原子步骤、测试和验收清单。
- Create `.codex-tmp/focus-floating-real-ui-resize-qa.mjs`
  - 本地诊断脚本，不提交。
  - 启动安装版并连接 CDP，操作主窗口真实显示设置面板，采集设置面板值、主进程 debug、renderer inner size、Win32 窗口边缘 cursor 与拖拽结果。
- Modify only if evidence supports:
  - `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
  - `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - `src/focus-floating/FocusFloatingWindowApp.tsx`
  - `src/focus-floating/FocusFloatingWindowApp.css`
  - `electron/focusFloatingWindow.ts`
  - `electron/preload.ts`
  - Corresponding tests.
- Update docs if behavior changes:
  - `docs/ai/GUARDRAILS.md`
  - `docs/ai/TESTING.md`

## Atomic Steps

### Task 1: Plan Gate And Baseline

- [x] 读取 `AGENTS.md`、`docs/ai/WORKFLOWS.md`、`docs/ai/GUARDRAILS.md`、`docs/ai/TESTING.md` 的相关规则。
- [x] 读取 Superpowers `systematic-debugging` 与 `writing-plans`。
- [x] 确认当前工作树干净。
- [x] 确认桌面快捷方式目标与安装目录 app.asar 哈希。
- [x] 自检本计划文档无 `TBD`、无不存在路径、无模糊验证命令。

### Task 2: Build Real UI And Native Edge Reproduction

- [x] 用 `apply_patch` 创建 `.codex-tmp/focus-floating-real-ui-resize-qa.mjs`。
- [x] 脚本必须清理旧 LifeManager 进程，并从子进程环境删除 `ELECTRON_RUN_AS_NODE`。
- [x] 脚本必须记录：
  - 快捷方式 TargetPath / WorkingDirectory。
  - 运行进程 ExecutablePath / CommandLine。
  - release 与安装目录 app.asar 哈希。
  - 主窗口 URL、悬浮窗 URL、`app.isPackaged` 等可取信息。
  - 设置面板中宽高 Slider/InputNumber 的真实 DOM 值或 aria 状态。
  - `focusFloatingGetDisplaySettings()` 与 `focusFloatingGetDebugSnapshot()`。
  - 悬浮窗 renderer `window.innerWidth/window.innerHeight` 与根节点 bounding box。
  - Win32 物理窗口矩形、命中的 HWND/PID/title、边缘 cursor 采样。
- [x] 真实操作主窗口显示设置：
  - 先设置为 `420x220`。
  - 再通过设置面板真实 Slider 或 InputNumber 改为 `220x72`。
  - 采集每一步 display/debug/inner size/设置面板数值。
- [x] 真实操作边缘缩放：
  - 在真实物理窗口边缘和 WebContents 内侧 `2px`、`8px`、`16px`、`28px` 采样 cursor。
  - 至少执行一次从右下角增大和一次从左上/左边减小的拖拽。

### Task 3: Write Failing Tests For The Proven Layer

- [x] 如果 H1 成立，先补 `FocusTimerDisplayPanel.test.tsx`：
  - 用更接近真实 AntD DOM 的方式验证 Slider/InputNumber 从大值到小值会提交。
  - 覆盖鼠标拖轨道、键盘、blur、InputNumber 清空后回退。
- [x] 如果 H2 成立，先补 `useFocusFloatingDisplaySettings.test.tsx`：
  - 覆盖旧广播/旧 IPC 返回覆盖真实 UI 小值的场景。
- [x] 如果 H3 成立，先补 `electron/focusFloatingWindow.test.ts`：
  - 覆盖真实窗口 resize 事件在程序化 shrink 后回报旧大 bounds 时不得覆盖小 display。
- [x] 如果 H4/H5 成立，先补 `FocusFloatingWindowApp.test.tsx` 或 CSS 合同测试：
  - 边缘内侧热区要扩大或稳定覆盖，按钮/内容不得覆盖 cursor。
  - 如需要可增加可见 resize affordance 或 body/window 级 cursor 持久化。

### Task 4: Implement The Minimal Root-Cause Fix

- [x] 只修复被 Task 2/3 证明确认的层，不做无证据的 UI 重构。
- [x] 如果设置面板提交失败，修复受控 draft、提交结束事件或可测试 DOM 选择器。
- [x] 如果 IPC 回流覆盖小值，修复 pending/stale guard。
- [x] 如果主进程旧 resize 事件覆盖小值，修复 programmatic guard 或真实 content bounds 校准。
- [x] 如果窗口边缘 cursor 失败，优先保证用户可感知的内侧边缘带：
  - 边缘带必须在真实最小尺寸下可命中。
  - 鼠标 hover 必须显示对应 cursor。
  - pointerdown 必须开始 resize，不被拖动窗口或按钮吞掉。

### Task 5: Verify, Build, Sync Installed App

- [x] 跑与修改层对应的定向测试。
- [x] 跑 `npm run lint`。
- [x] 跑 `npm run test`。
- [x] 跑 `npm run build`。
- [x] 同步 `release\2.3.0\win-unpacked` 到 `G:\software\LifeManager`。
- [x] 重新计算 release 与安装目录 app.asar 哈希，必须一致。

### Task 6: Real Acceptance QA

- [x] 运行 `.codex-tmp/focus-floating-real-ui-resize-qa.mjs`。
- [x] 通过真实设置面板把悬浮窗从大尺寸缩小到 `220x72`。
- [x] 验证设置面板、display settings、debug contentBounds、renderer inner size 一致。
- [x] 验证真实鼠标边缘/内侧热区 cursor 和拖拽 resize。
- [x] 验证拖拽后持久化并广播给主窗口和悬浮窗。
- [x] 最后额外运行 `npm run dev`。

### Task 7: Documentation And Commit

- [x] 更新 `docs/ai/GUARDRAILS.md` 和 `docs/ai/TESTING.md` 的本轮复发防线。
- [x] 清理 `.codex-tmp/`。
- [x] 提交一次完整闭环，格式为 `fix: 中文摘要`，正文使用中文无序列表。

## Test Plan

- 定向测试按实际根因选择：
  - `npx vitest run src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose`
  - `npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose`
  - `npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose`
- 全量：
  - `npm run lint`
  - `npm run test`
  - `npm run build`
  - `npm run dev`
- 真实安装入口：
  - `node .codex-tmp/focus-floating-real-ui-resize-qa.mjs`

## Acceptance Checklist

- [x] 用户真实安装入口包含最新构建。
- [x] 主窗口设置面板真实 UI 能把宽度从大值减到小值，真实窗口同步缩小。
- [x] 主窗口设置面板真实 UI 能把高度从大值减到小值，真实窗口同步缩小。
- [x] InputNumber 宽高也能增能减。
- [x] `focusFloatingWindow.display`、debug `contentBounds`、renderer inner size、设置面板数值一致。
- [x] 鼠标放在悬浮窗可感知边缘时显示 resize cursor。
- [x] 从边缘拖拽能改变尺寸并受 `220..420 / 72..220` 限制。
- [x] 相关单元测试、真实 QA、lint、test、build 和最终 dev 启动验证通过。
- [x] 本轮计划文档、GUARDRAILS、TESTING 已同步，提交格式符合项目规则。

## Self-Check

- 本计划覆盖用户本轮两个明确反馈：设置缩小仍失败、鼠标边缘不进入拖动状态。
- 本计划明确要求真实设置面板 UI 操作，不再只使用 preload API 直调。
- 本计划明确要求真实 Windows 物理窗口边缘和 WebContents 内侧热区双路径证据。
- 本计划没有 `TBD`、`TODO` 或“以后补”式占位。
