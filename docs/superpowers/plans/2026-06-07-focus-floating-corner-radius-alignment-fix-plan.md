# 专注悬浮窗内外圆角一致性修复计划

## Summary

用户使用角度：修复“悬浮窗内容绘制圆角”和“真实 Windows 悬浮窗口最外层圆角”数值不一致的问题，避免边缘看起来像两层不同圆角叠在一起。

产品经理设计角度：保持当前已确认的真实边缘缩放合同：`BrowserWindow` 继续使用 `resizable:true`、`thickFrame:true`、`roundedCorners:true`。本轮只统一悬浮窗 chrome 半径、底色和测试合同，不为了视觉圆角回退到会破坏真实边缘缩放的 `thickFrame:false`。

## Root Cause

- 2026-06-07 恢复 `thickFrame:true` 后，Windows 原生外层窗口重新拥有自己的 rounded chrome。
- 曾尝试把 `src/focus-floating/FocusFloatingWindowApp.css` 中 `--floating-native-corner-radius` 改为 `8px`，但这会在 Windows 原生外层圆角内再绘制一套 renderer 渐变内容圆角。
- `thickFrame:true` 时真实窗口最外层圆角和 content rect 并不是同一条边；Electron 只提供 `roundedCorners:boolean`，不能直接设置 Windows 原生圆角具体数值。
- 因此继续调整 `8px / 10px` 这类 CSS 半径不可控，正确修复是让 Windows 原生窗口成为唯一外轮廓，renderer 只铺满内容和同源底色，避免白边与第二套圆角。

## Architecture Decision

### Option A：继续保持 renderer 半径为 `0px`

- 优点：不会新增第二套明显卡片外框。
- 缺点：内容层直角和 Windows 外层圆角视觉不一致，正是用户当前反馈的问题。
- 结论：不采用。

### Option B：禁用原生圆角，只让 renderer 自绘圆角

- 优点：理论上可以完全掌控 CSS 半径。
- 缺点：会和当前“真实窗口边缘可缩放”的合同冲突，容易回到 `thickFrame:false` 禁用 Windows 边缘 resize 的旧坑。
- 结论：不采用。

### Option C：保留原生圆角和真实边缘缩放，引入统一 chrome 半径常量

- 做法：
  - 曾尝试新增/使用悬浮窗 chrome 常量，例如 `FOCUS_FLOATING_WINDOW_CORNER_RADIUS = 8`。
  - Electron 窗口继续 `roundedCorners:true`、`thickFrame:true`。
  - renderer 的 `html / body / #root / main / .focus-floating-window` 使用同一个 CSS 变量半径。
  - 窗口底色和 renderer 暴露底色统一为非白色温室绿，避免 radius 裁切处露白。
  - 不增加常驻描边、box-shadow 外框或第二套白色边界。
- 结论：不采用。用户复测后指出绘制出的 renderer 圆角与真实最外层圆角仍不一致，本质上仍是两套圆角。

### Option D：保留原生圆角和真实边缘缩放，renderer 不再自绘外层圆角

- 做法：
  - Electron 窗口继续 `roundedCorners:true`、`thickFrame:true`、`backgroundColor` 使用非白色温室绿。
  - renderer 的 `html / body / #root / main` 填满 `100vw / 100vh`，并使用同源非白色底色防止圆角处露白。
  - renderer 外层 `border-radius` 回到 `0px`，不再自绘第二套渐变内容圆角。
  - 保留 `box-shadow:none` 与 resize handle 静止透明，避免白边、描边和贴边外框。
- 结论：采用。它让 Windows 原生窗口成为唯一外轮廓，同时保留真实边缘 resize。

## Files And Responsibilities

- `src/focus-floating/focusFloatingWindowChrome.ts`
  - 新增悬浮窗 chrome 常量：窗口背景色、renderer 外层圆角半径 `0`。
- `electron/focusFloatingWindow.ts`
  - 使用统一背景色常量。
  - 保持 `thickFrame:true` 与边缘缩放合同。
- `electron/focusFloatingWindow.test.ts`
  - 断言窗口背景色来自统一常量，窗口仍为原生可缩放圆角窗。
- `src/focus-floating/FocusFloatingWindowApp.css`
  - 保持 `--floating-native-corner-radius: 0px`，不自绘第二套外层圆角。
  - 让入口根层使用同系非白色底色，避免真实外层圆角处露白。
  - 保持无常驻描边、无硬白边、无外层 box-shadow。
- `src/focus-floating/FocusFloatingWindowApp.test.tsx`
  - 更新 CSS 合同测试：要求 renderer 外层半径为 `0px`、非白色根背景、无 `8px / 10px` 外层圆角硬编码、无描边和白底。
- `docs/ai/GUARDRAILS.md`
  - 回填本次用户反馈：不能把“无第二套圆角”误写成 renderer 必须 `0px`；正确做法是同源半径且无描边/白边。
- `docs/ai/TESTING.md`
  - 补充视觉 QA：同时检查外层窗口圆角、内容背景圆角、底色是否贴合。

## Atomic Steps

- [x] 1. 新增悬浮窗 chrome 常量文件，定义 `FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR` 与 renderer 外层圆角 `0`。
- [x] 2. 主进程悬浮窗创建参数改用背景色常量，不修改 `thickFrame:true`。
- [x] 3. CSS 根链路使用同系非白色底色、renderer 外层 `0px` 半径和 `overflow:hidden`，让原生窗口圆角成为唯一外轮廓。
- [x] 4. 更新 Electron 与 renderer 合同测试，先跑定向测试确认失败点，再完成实现。
- [x] 5. 更新 Guardrails / Testing 文档，记录本轮圆角一致性约束。
- [x] 6. 运行定向测试、lint、test、build、构建产物参数检查和最终 `npm run dev`。
- [ ] 7. 按较大完整修复闭环提交一次，提交格式使用 `<type>: 中文摘要`，正文为中文无序列表。

## Test Plan

- `npx vitest run --config vitest.electron.config.ts electron/focusFloatingWindow.test.ts --reporter=verbose`
- `npx vitest run src/focus-floating/FocusFloatingWindowApp.test.tsx --reporter=verbose`
- `npm run lint`
- `npm run test`
- `npm run build`
- 构建产物检查：
  - 确认 `dist-electron/main.js` 中悬浮窗仍为 `roundedCorners:true` 与 `thickFrame:true`。
  - 确认构建后的悬浮窗 CSS 不恢复 `8px / 10px` 自绘外层圆角。
  - 真实安装版肉眼 QA 仍建议覆盖无白色外圈、无明显双层圆角和边缘/四角 resize。
- 最后额外运行 `npm run dev`。

## Acceptance Checklist

- [x] 悬浮窗外层仍保留 Windows 原生边缘/四角 resize 所需的 `thickFrame:true` 与全局 min/max。
- [x] renderer 使用 `0px` 外层半径，不恢复 `8px / 10px` 这类自绘外圆角硬编码。
- [x] 入口根层和内容层使用同一个 chrome 背景变量，真实外轮廓只由 Windows 原生窗口裁切。
- [x] 圆角裁切处不露白、不出现常驻描边或外框。
- [x] 定向测试和完整验证通过。
