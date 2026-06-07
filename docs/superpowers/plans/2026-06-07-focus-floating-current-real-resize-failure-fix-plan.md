# 专注悬浮窗当前真实缩放失败彻底修复计划

## Summary

用户使用角度：彻底修复当前用户复测仍存在的两类问题：在显示设置里减小悬浮窗宽度或高度时，真实悬浮窗必须能同步缩小；鼠标移动到悬浮窗上下左右边缘和四角时，必须能进入可拖动缩放状态，并且拖动后真实窗口尺寸变化且持久化。

产品经理设计角度：本轮不再把 mock `BrowserWindow` 单元测试或 jsdom hover 测试当成最终证据。最终验收对象必须覆盖用户桌面快捷方式 `C:\Users\sky\Desktop\LifeManager.lnk` 指向的真实安装入口 `G:\software\LifeManager\LifeManager.exe`，并核对安装包、主进程 debug snapshot、renderer `innerWidth/innerHeight`、设置面板回流、真实边缘命中和实际拖拽结果。

## Current Evidence

- 当前工作树在开始本轮时干净。
- 桌面快捷方式目标：
  - `TargetPath`: `G:\software\LifeManager\LifeManager.exe`
  - `WorkingDirectory`: `G:\software\LifeManager`
- 当前安装目录 `G:\software\LifeManager\resources\app.asar` 与仓库 `release\2.3.0\win-unpacked\resources\app.asar` 哈希一致：
  - SHA256: `5027EE99DDDBFF9642BE3482E7D9C9C8D40AFCB2D5318018EDB13FE4D90A771F`
  - LastWriteTime: `2026-06-07 09:28:27`
- 但上一轮提交 `35bd81e fix: 修复专注悬浮窗边缘光标反馈` 发生在 `2026-06-07 09:35:33`，晚于当前 release/安装目录 app.asar，因此用户真实入口当前仍可能运行旧包。
- 现有定向测试通过：
  - `electron/focusFloatingWindow.test.ts`: 28 passed
  - `FocusTimerDisplayPanel.test.tsx` + `useFocusFloatingDisplaySettings.test.tsx`: 10 passed
- 现有测试不足：
  - Electron 测试使用 mock `BrowserWindow`，不能证明真实 Windows content bounds 与 outer bounds 的收缩效果。
  - Renderer 测试使用 jsdom，不能证明真实窗口边缘的 OS cursor、WebContents 内侧热区和拖拽后窗口尺寸变化。
  - 当前 release/安装目录尚未重建，不能证明桌面快捷方式入口包含最新源码修复。
- 本轮真实入口 QA 的新增结论：
  - 从开发终端启动打包版 Electron 时必须删除 `ELECTRON_RUN_AS_NODE`，否则远程调试入口会被错误环境污染。
  - 当前安装版对直接调用 `focusFloatingUpdateDisplaySettings({ width: 420, height: 220 })` 再回退到 `220x72` 的运行中路径可以正确增减，renderer 内侧 8 向热区和右下角拖拽也可用。
  - 真正复发点在首次创建/显示悬浮窗：保存的 display 已是 `220x72`，但 `loadWindowUrl` 后真实 `contentBounds` 和 renderer `innerWidth/innerHeight` 漂到约 `333x112`；再次写入同样尺寸才会恢复。

## Goals And Non-Goals

### Goals

- 设置面板宽度从 `420` 降到 `220` 时，真实悬浮窗内容宽度、主进程 `displaySettings.width`、debug snapshot `contentBounds.width`、renderer `window.innerWidth` 和设置面板数值必须一致。
- 设置面板高度从 `220` 降到 `72` 时，真实悬浮窗内容高度、主进程 `displaySettings.height`、debug snapshot `contentBounds.height`、renderer `window.innerHeight` 和设置面板数值必须一致。
- 鼠标位于上下左右边缘和四角的可缩放区域时，应显示对应 resize cursor；若 Windows 原生外缘存在高 DPI/圆角单点噪声，WebContents 内侧热区 cursor 和实际拖拽结果必须通过。
- 边缘或四角拖拽后，窗口尺寸应在宽 `220..420`、高 `72..220` 范围内变化，并写回 `focusFloatingWindow.display`。
- 将最新构建同步到用户真实安装入口后复测，避免用户继续运行旧包。

### Non-Goals

- 不扩大当前尺寸范围。
- 不新增悬浮窗设置按钮。
- 不改变专注会话 runtime、专注记录保存或完成判定。
- 不提交 `.codex-tmp/` 本地诊断脚本、日志、release 构建产物或安装目录内容。

## Architecture And Source Of Truth

- Electron 主进程 `electron/focusFloatingWindow.ts` 仍是窗口 bounds、content size、clamp、持久化和广播的唯一 source of truth。
- `focusFloatingWindow.display.width/height` 是设备本地偏好，不进入同步数据。
- `focusFloatingWindow.bounds` 只用于保存/恢复位置和辅助 clamp，不作为 UI 宽高 source of truth。
- Renderer 悬浮窗 `src/focus-floating/FocusFloatingWindowApp.tsx` 只负责：
  - 显示主进程广播的 `displaySettings`。
  - 根据真实 `width/height` 生成响应式 metrics。
  - 提供 WebContents 内侧 8 向 resize 热区兜底，并只发送 `edge + delta`。
- 显示设置面板 `FocusTimerDisplayPanel` 和 hook `useFocusFloatingDisplaySettings` 只负责用户输入、乐观状态和过期响应防护，不直接决定真实窗口 bounds。

## Root-Cause Hypotheses To Verify

- H1：用户真实入口运行的是旧 app.asar，未包含上一轮源码提交和可能的后续修复。结论：成立为交付变量，必须重建并同步到 `G:\software\LifeManager` 后复测。
- H2：真实 Electron `setContentBounds` 在当前 Windows frameless/thickFrame 工具窗上不能可靠缩小 content area，现有 mock 测试误判成功，需要改成更稳的 `setContentSize + setPosition` 或二阶段 bounds/content 校准。结论：运行中直接更新尺寸路径未复现该问题，当前不扩大修复。
- H3：当前 `resize` 事件在程序化缩小过程中回报旧大尺寸或外框尺寸，并重新覆盖 `focusFloatingWindow.display`，导致设置值看似只增不减。结论：运行中路径未复现，继续依赖已有 programmatic resize guard 测试。
- H4：真实窗口 OS 边缘没有可见 resize cursor，且 renderer 内侧热区被按钮、z-index、native draggable 区域、窗口圆角或坐标换算遮挡，导致用户无法从边缘开始拖动。结论：renderer 内侧热区和 Playwright 拖拽已通过，当前不扩大 renderer 修复。
- H5：如果真实安装入口和最新 dev 入口表现不同，说明构建同步/安装路径是关键变量；如果都失败，说明生产代码仍有真实窗口层缺陷。结论：本轮必须同步真实安装目录。
- H6：首次创建悬浮窗并加载 URL 后，真实 content bounds 会漂大，没有在显示前重新应用保存的 `focusFloatingWindow.display` 尺寸。结论：成立，是本轮生产代码修复点。

## Files And Responsibilities

- Create/modify `docs/superpowers/plans/2026-06-07-focus-floating-current-real-resize-failure-fix-plan.md`
  - 记录本轮复发根因、原子步骤、测试与验收。
- Create `.codex-tmp/focus-floating-current-real-resize-qa.mjs`
  - 本地诊断脚本，不提交。
  - 启动真实安装入口或最新 release/dev 入口，打开主窗口和悬浮窗，验证设置缩小、debug snapshot、renderer inner size、edge hit-test 和实际拖拽。
- Modify `electron/focusFloatingWindow.ts`
  - 如 H2/H3 成立，修复真实程序化缩小链路和 resize event guard。
  - 重点检查 `applyWindowBounds`、`persistResizedWindowState`、`applyBounds`、`updateDisplaySettings`。
- Modify `electron/focusFloatingWindow.test.ts`
  - 补覆盖真实 Electron 可能出现的 content/outer bounds 不一致、程序化 shrink 后旧事件覆盖、`setContentBounds` 无效时 fallback 的单元测试。
- Modify `src/focus-floating/FocusFloatingWindowApp.tsx`
  - 如 H4 成立，修复 hover edge 计算、pointer target 过滤、window-level pointermove、边缘按钮覆盖和 resize delta 发起逻辑。
- Modify `src/focus-floating/FocusFloatingWindowApp.css`
  - 如 H4 成立，修复 resize layer/handle 的 z-index、pointer-events、cursor、可命中范围。
- Modify `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 补边缘热区与按钮重叠、root/window pointermove、内侧热区 pointerdown 的回归测试。
- Modify `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`
  - 如设置控件真实缩小失败，修复 Slider/InputNumber 的受控 draft 与提交时机。
- Modify `src/pages/focus-timer/useFocusFloatingDisplaySettings.ts`
  - 如广播回流覆盖缩小意图，修复 pending/stale guard。
- Modify `docs/ai/GUARDRAILS.md`
  - 回填本轮复发踩坑：真实安装入口必须重建同步；真实 resize 验收不能只看 mock/jsdom。
- Modify `docs/ai/TESTING.md`
  - 更新 FocusFloating 真实 QA 标准和必采证据。

## Atomic Steps

### Task 1: 计划 Gate 与基线确认

- [x] 读取 `AGENTS.md`、`docs/ai/README.md`、`docs/ai/GUARDRAILS.md`、`docs/ai/TESTING.md` 的相关规则。
- [x] 确认当前工作树状态。
- [x] 确认桌面快捷方式目标与安装目录。
- [x] 对比安装目录 app.asar 与 release app.asar 的哈希和时间。
- [x] 运行当前定向单元测试，确认现有测试不能复现用户真实失败。
- [x] 自检本计划文档无 `TBD`、无不存在路径、无模糊验证。

### Task 2: 写真实入口诊断脚本

- [x] 用 `apply_patch` 创建 `.codex-tmp/focus-floating-current-real-resize-qa.mjs`。
- [x] 脚本必须记录：
  - 桌面快捷方式 TargetPath/WorkingDirectory。
  - 运行进程 ExecutablePath/CommandLine。
  - `app.isPackaged`、主窗口 URL、悬浮窗 URL。
  - `focusFloatingGetDisplaySettings()`。
  - `focusFloatingGetDebugSnapshot()`。
  - 悬浮窗 renderer `window.innerWidth/window.innerHeight`。
  - `.focus-floating-window` bounding box。
  - 8 向 `elementFromPoint()` 命中元素和 CSS cursor。
  - 程序化 `420x220 -> 220x72` 前后 snapshot。
  - 至少一次边缘或右下角拖拽前后 snapshot。
- [x] 先对当前安装入口运行脚本，记录真实失败点。

### Task 3: 测试先行定位生产缺陷

- [x] 针对真实失败点在 `electron/focusFloatingWindow.test.ts` 写失败测试：
  - 模拟 `loadWindowUrl` 后真实 bounds/contentBounds 从保存的 `220x72` 漂大到约 `333x112`。
  - 期望 manager 在创建后首次显示前重新调用 `setContentBounds({ width: 220, height: 72 })`。
  - 期望 debug `contentBounds` 回到 `220x72`，且 store bounds 也保持目标尺寸。
- [x] 设置面板值回弹和 renderer 边缘无命中在本轮真实 QA 中未复现，不扩大测试范围。

### Task 4: 实现最小但完整修复

- [x] 修复 `electron/focusFloatingWindow.ts` 的首次创建尺寸漂移路径：
  - `loadWindowUrl(floatingWindow, { focusFloating: '1' })` 完成后，立即按当前 `focusFloatingWindow.display` 再应用一次真实 content bounds。
  - 这次创建后校正不启动 programmatic resize guard，避免挡住用户随后立即进行的真实边缘拖拽。
- [x] 运行中程序化缩小、renderer 边缘命中和设置面板回退路径在本轮证据中未复现新缺陷，不做无证据的额外 UI 重构。

### Task 5: 重建并同步真实安装入口

- [x] 运行必要定向测试。
- [x] 运行 `npm run build` 生成最新 `release\2.3.0\win-unpacked`。
- [x] 停止所有 LifeManager / electron / node 相关残留进程。
- [x] 将最新 release 内容同步到 `G:\software\LifeManager`。
- [x] 重新计算安装目录 app.asar SHA256，确认已更新到本轮构建。
  - `release\2.3.0\win-unpacked\resources\app.asar` 与 `G:\software\LifeManager\resources\app.asar` 哈希均为 `701C7F9AC51D9CC83C574E84835F628A14EE155EE8F5ACC584268CFEB20214E9`。

### Task 6: 真实入口 QA

- [x] 运行 `.codex-tmp/focus-floating-current-real-resize-qa.mjs` 验证安装入口。
- [x] 验证首次打开悬浮窗：
  - 保存的 display 为 `268x120` 时，真实 `contentBounds`、renderer `innerWidth/innerHeight` 和根节点尺寸同步为 `268x120`，没有再次漂到旧的大尺寸。
- [x] 验证程序化 `420x220 -> 220x72`：
  - display settings 为 `220x72`。
  - debug `contentBounds` 为 `220x72`，renderer inner size 为 `220x72`。
  - renderer `.focus-floating-window` bounding box 与 inner size 一致。
- [x] 验证边缘状态：
  - 上下左右和四角内侧热区 cursor 为对应 resize cursor。
  - 至少一次真实拖拽后尺寸变化并持久化。
- [x] 若 OS 外边缘单点 cursor 与内侧热区不同，必须记录 Win32/Playwright 证据并以真实拖拽结果作为最终判定。
  - 本轮 Playwright WebContents 内侧热区 `elementFromPoint()` 与实际右下角拖拽通过，拖拽后 display/content/inner size 均为 `268x120`。

### Task 7: 文档、全量验证与提交

- [x] 更新 `docs/ai/GUARDRAILS.md` 和 `docs/ai/TESTING.md`。
- [x] 运行：
  - `npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose`
  - `npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose`
  - `npm run lint`
  - `npm run test`
  - `npm run build`
  - 最后 `npm run dev`
- [x] 清理 `.codex-tmp/` 本地脚本和日志，不提交。
- [x] 提交一次完整修复闭环，标题示例：`fix: 彻底修复专注悬浮窗真实缩放失效`，正文使用中文无序列表。

## Test Plan

- 定向 renderer：
  - `npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx src/pages/focus-timer/FocusTimerDisplayPanel.test.tsx src/pages/focus-timer/useFocusFloatingDisplaySettings.test.tsx --reporter=verbose`
- 定向 electron：
  - `npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts electron/main.test.ts --reporter=verbose`
- 真实入口 QA：
  - `node .codex-tmp/focus-floating-current-real-resize-qa.mjs`
- 收尾：
  - `npm run lint`
  - `npm run test`
  - `npm run build`
  - `npm run dev`

## Acceptance Checklist

- [x] 用户真实安装入口包含本轮最新构建。
- [x] 设置面板宽度能从 `420` 减小到 `220`，真实窗口同步缩小。
- [x] 设置面板高度能从 `220` 减小到 `72`，真实窗口同步缩小。
- [x] 主进程 `displaySettings`、debug `contentBounds`、renderer `innerWidth/innerHeight`、设置面板数值一致。
- [x] 鼠标在上下左右边缘和四角进入 resize 状态，至少 WebContents 内侧热区必须显示对应 resize cursor。
- [x] 从边缘或四角拖拽能改变真实窗口尺寸，并写回 `focusFloatingWindow.display`。
- [x] 相关单元测试、真实入口 QA、lint、test、build 和最终 dev 启动验证通过。
- [x] 本轮计划文档、GUARDRAILS、TESTING 已同步，提交格式符合项目规则。

## Self-Check

- 本计划覆盖用户本轮两个明确反馈：宽高不能减小、边缘不能变为拖动缩放状态。
- 本计划覆盖真实桌面入口，而不是只覆盖 dev 或 mock。
- 本计划明确区分旧安装包、真实 Electron content bounds 缺陷、renderer 热区缺陷和设置回流缺陷。
- 本计划没有 `TBD`、`TODO` 或“以后补”式占位。
- 本计划的测试命令均为当前仓库存在的命令或本轮将创建的本地诊断脚本。
