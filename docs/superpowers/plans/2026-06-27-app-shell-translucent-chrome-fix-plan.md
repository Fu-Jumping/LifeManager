# App Shell Background-Sampled Ambient Chrome Fix Plan

> **For Codex:** REQUIRED SUB-SKILL: Use executing-plans to implement this plan task-by-task.

**Goal:** 修正 App Shell 左上角拼接问题，并把侧边栏与标题栏从深绿色实心 chrome 改为浅黄绿色、连续、贴近主内容背景的扩散式 chrome。

**Architecture:** 采用“原生 Windows 窗口 + 单一 CSS ambient chrome 覆盖层”的组合方案。Electron 主窗口保持不透明原生窗口能力，确保 Windows 贴靠、阴影、圆角和边缘缩放不被破坏；React shell 继续保持当前布局合同，但侧栏和标题栏不再各自绘制不同背景，而是由 `lm-app-shell::before` 绘制一张覆盖整个侧栏 + 标题栏的统一浅黄绿色底板。该底板从 `daily-summary-garden/garden-ground.png` 在 1920x1080 cover 映射下的边缘采样窗口计算扩散色，不透出桌面。

---

## 目标与范围

### 目标

- 侧边栏与标题栏在视觉上完全连接成一整块 chrome，不出现分界线、色差或拼接直角。
- 左上角截图中，应用图标区域、侧栏菜单区域、标题栏区域来自同一套浅黄绿色背景扩散材质。
- 该材质不是手工另画一套渐变，而是从新版温室主背景图边缘取样后形成的浅黄绿 ambient chrome。
- 不使用透桌面的窗口方案，必须完整保留 Windows 原生窗口功能。
- 内容画布继续作为独立画布，保留克制的上边线、左边线和左上圆角。
- FocusTimer 全屏态继续隐藏 shell，不显示 App shell chrome。
- 标题栏/侧栏空白区域仍可拖动；窗口按钮、菜单、侧栏项、用户入口仍是 no-drag 可点击。

### 范围内

- 修改 Electron 主窗口 `BrowserWindow` 配置，撤回会影响原生窗口能力的透明/acrylic 路线。
- 修改 App shell CSS：`body/#root` 背景、`lm-app-shell`、`lm-app-sidebar`、`lm-app-header`、`lm-shell-titlebar`、`lm-content-surface`。
- 更新 App shell / window controls 相关测试，补背景图边缘取样和单一 chrome 合同。
- 更新 `electron/main.test.ts`，覆盖主窗口背景材质配置。
- 使用 renderer-only + Playwright 截图检查左上角。

### 范围外

- 不重写业务页面内部结构。
- 不改 DailySummary / Calendar / TaskManager / Notes / JournalLibrary / FocusTimer / Statistics 的页面布局逻辑。
- 不引入第三方 acrylic/mica native package。
- 不把业务卡片或弹窗材质迁移到 App shell。
- 不改变数据、同步、主进程 IPC、窗口控制行为。

---

## 当前问题分析

- 当前问题来源于 `lm-app-shell`、`lm-app-sidebar`、`lm-app-header` 分别绘制背景：
  - 侧栏使用 `--lm-shell-chrome-bg-strong`。
  - 标题栏使用 `--lm-shell-chrome-bg`。
  - 侧栏还有 `inset -1px 0` 高光。
- 这些背景虽然同属深绿，但色值、渐变和边缘线不同，所以左上角截图能看到明显分界。
- 内容画布从侧栏右侧、标题栏下方开始，并带左上圆角；当 chrome 层本身不连续时，内容圆角会进一步强化“直角拼接”感。
- 真实透桌面路线已经验证会放大 Windows 原生窗口能力风险，例如贴靠、阴影、圆角、边缘命中和可读性。用户最新偏好改为使用主界面背景临近颜色扩散，不使用透桌面材质。

---

## 资料调研结论

- Electron 官方类型中 `thickFrame` 用于保留 Windows 标准边框。移除标准边框会影响窗口阴影、窗口动画、边缘缩放和贴靠等原生行为。
- Electron 也提供 `backgroundMaterial` 等系统背景材质，但当前用户最新方向明确不再使用透桌面方案。
- Microsoft Acrylic 指南提醒不要把多个 acrylic 面板并排，否则会产生不想要的接缝；这条结论仍可转化为本轮 CSS 原则：侧边栏与标题栏必须只来自同一张 chrome 底板，不能各自绘制。
- 现代桌面软件常见做法不是让侧栏和标题栏各自绘制不同背景，而是让窗口 chrome 使用同一个系统材质底板，再用内容画布覆盖右下区域。

---

## 方案取舍

### 方案 A：系统透明 / acrylic 窗口

做法：

- Electron 主窗口启用透明或 acrylic 系统材质。
- 网页根层透明，chrome 叠加 tint。

优点：

- 有真实透桌面的可能。

缺点：

- 会增加 Windows 贴靠、阴影、圆角、边缘缩放等原生能力风险。
- 桌面背景不可控，文字/图标可读性不稳定。

### 方案 B：背景图边缘采样扩散式不透明 chrome

做法：

- 主窗口保持原生不透明窗口，不启用透明窗口。
- `body/#root/lm-app-shell` 使用稳定浅色底。
- `lm-app-shell::before` 统一绘制覆盖整个窗口 chrome 的浅黄绿色 ambient 底板。
- 底板色来自 `daily-summary-garden/garden-ground.png` 在 1920x1080 cover 映射下的 240px 采样窗口平均值：顶部偏白和浅黄，底部偏草地绿。
- 侧栏和标题栏自身背景改为透明，取消边界线。
- 内容画布继续独立绘制。

优点：

- 保留 Windows 原生窗口能力。
- 颜色来自内容画布附近的温室浅黄绿体系，和主界面搭配更紧密。
- 侧栏和标题栏共享同一张底板，从绘制源头消除分界线和色差。
- 可读性稳定，不受桌面壁纸影响。

缺点：

- 没有真实透桌面效果。

### 决策

采用方案 B。用户最新明确提出使用主界面背景临近颜色扩散，不使用透桌面材质，同时必须完整保留 Windows 原生窗口功能。

---

## 涉及文件

### 修改

- `electron/main.ts`
  - 保留原生 Windows 窗口能力。
  - 撤回 transparent / acrylic 路线。
- `electron/main.test.ts`
  - 覆盖主窗口原生能力合同，不允许启用破坏贴靠的透明窗口。
- `src/index.css`
  - 调整 `html/body/#root` 背景，允许主窗口 chrome 材质透出。
- `src/styles/greenhouse.css`
  - 重写 App shell chrome 变量为从主背景图边缘采样得到的浅黄绿色。
  - 使用 `lm-app-shell::before` 统一绘制侧栏 + 标题栏底板。
  - 让侧栏和标题栏背景透明，取消分界线。
  - 保留内容画布独立边界和圆角。
- `src/App.scenicPageLayout.test.tsx`
  - 补内容画布独立、shell chrome 连续的合同。
- `src/App.windowControls.test.tsx`
  - 补 shell chrome 取样材质、no-drag 合同。

### 只读参考

- `AGENTS.md`
- `docs/ai/README.md`
- `docs/ai/GUARDRAILS.md`
- `docs/ai/WORKFLOWS.md`
- `docs/ai/TESTING.md`
- 用户截图：`C:\Users\sky\.codex\attachments\22c75426-52f0-4105-9898-1c7f47ef255a\image-1.png`

---

## 原子步骤

### Task 1: 计划自检

运行：

```powershell
$planText = Get-Content -Raw docs/superpowers/plans/2026-06-27-app-shell-translucent-chrome-fix-plan.md
$blockedTerms = @(
  (-join [char[]](84, 66, 68)),
  (-join [char[]](84, 79, 68, 79)),
  (-join [char[]](20197, 21518, 34917)),
  (-join [char[]](24453, 23450))
)
$blockedPattern = ($blockedTerms | ForEach-Object { [regex]::Escape($_) }) -join '|'
$planText -match $blockedPattern
Test-Path electron/main.ts
Test-Path electron/main.test.ts
Test-Path src/index.css
Test-Path src/styles/greenhouse.css
Test-Path src/App.scenicPageLayout.test.tsx
Test-Path src/App.windowControls.test.tsx
```

预期：

- 占位匹配返回 `False`。
- 所有路径返回 `True`。

### Task 2: 先补测试合同

- `electron/main.test.ts`
  - 断言主窗口使用 `frame: false`、`titleBarStyle: hidden` 的同时保留 `hasShadow`、`roundedCorners`、`thickFrame`。
  - 断言主窗口不设置 `transparent: true`，不设置 `backgroundMaterial: 'acrylic'`。
- `src/App.scenicPageLayout.test.tsx`
  - 断言 shell chrome 由统一 wrapper 提供，而不是侧栏/标题栏各自独立材质。
  - 断言 shell chrome 颜色变量来自 `garden-ground.png` 的 240px 边缘采样平均值。
- `src/App.windowControls.test.tsx`
  - 断言窗口控制按钮、侧栏菜单项、用户入口均处于 no-drag 可点击区域。

### Task 3: Electron 主窗口原生能力

- 在 `createWindow` 的 `BrowserWindow` options 中保留：
  - `frame: false`
  - `titleBarStyle: 'hidden'`
  - `hasShadow: true`
  - `roundedCorners: true`
  - `thickFrame: true`
- 不设置 `transparent: true`。
- 不设置 `backgroundMaterial: 'acrylic'`。
- 保留最小尺寸、窗口控制 IPC。

### Task 4: 统一浅黄绿色 ambient shell chrome

- 在 `src/styles/greenhouse.css` 重写 shell 变量：
  - `--lm-shell-chrome-material` 改为由背景图边缘采样色组成的浅黄绿、米白、草地绿扩散背景。
  - 采样窗口固定为 240px 平均值，避免单像素噪声，也避免手工猜色。
  - `--lm-shell-chrome-text` 改为深绿文字。
  - 增加 `--lm-shell-chrome-scrim`、`--lm-shell-chrome-highlight` 等仅用于 shell 的变量。
- `.lm-app-shell` 设置稳定浅色背景，并通过 `::before` 覆盖整个 shell。
- `.lm-app-sidebar`、`.lm-app-header`、`.lm-shell-titlebar` 均透明，不再绘制各自背景。
- 移除侧栏右侧内阴影和标题栏底部内阴影，避免出现分界。
- 菜单 active 态从深绿底改为浅黄绿 chrome 上可读的绿色高亮。
- 侧栏展开 / 折叠过渡使用 `640ms cubic-bezier(0.4, 0, 0.2, 1)`；App Shell 根节点使用 `lm-app-shell--sidebar-expanded/collapsed` 显式状态类，侧栏、标题栏、内容画布分别用明确的 `260px / 80px` 宽度和 `left` 作为动画端点，并用 Playwright 采样 `lm-content-surface` 左边缘，避免右侧内容画布在前 100ms 内近似跳到终点。

### Task 5: 内容画布边界微调

- 内容画布保留上/左边线和左上角圆角。
- 减弱内容画布左上角阴影，避免在 shell 交界处制造黑色 L 形。
- 确认内容画布右/下贴窗口边缘不变。

### Task 6: 定向测试

运行：

```powershell
npx vitest run electron/main.test.ts src/App.scenicPageLayout.test.tsx src/App.windowControls.test.tsx --reporter=verbose
npx vitest run src/pages/DailySummary.GardenLayout.test.tsx src/pages/Calendar/Calendar.figmaScene.test.tsx src/pages/task-manager/__tests__/TaskManagerScene.test.tsx src/pages/Notes/__tests__/notesFigmaScene.test.tsx src/pages/JournalLibrary/JournalLibrary.figmaScene.test.tsx src/pages/focus-timer/FocusTimerGardenScene.test.tsx src/pages/Statistics/StatisticsScene.test.tsx --reporter=verbose
```

### Task 7: 视觉验证

启动 renderer-only：

```powershell
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
```

检查：

- `http://127.0.0.1:5180/?lmVisualPage=daily-summary`
- `http://127.0.0.1:5180/?lmVisualPage=calendar`
- `http://127.0.0.1:5180/?lmVisualPage=task-manager`
- `http://127.0.0.1:5180/?lmVisualPage=notes`
- `http://127.0.0.1:5180/?lmVisualPage=journals`
- `http://127.0.0.1:5180/?lmVisualPage=focus`
- `http://127.0.0.1:5180/?lmVisualPage=statistics`

专项检查：

- 截取 `0,0,420,180` 左上角。
- 侧栏与标题栏接缝处左右/上下颜色差异应非常小。
- 侧栏右边界没有可见竖线。
- 标题栏下边界在侧栏区域不出现横线。
- 内容画布圆角只属于内容画布，不再被深色 chrome 拼接放大成硬直角。
- 视觉 QA metadata 必须记录 shell 结构、主背景图取样值、CSS 变量值和差值。
- Windows 原生圆角、阴影、边缘缩放和贴靠行为不应因本轮修改丢失。

### Task 8: 收尾命令

运行：

```powershell
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --skip-exports
npm run lint
npm run build
```

完成 renderer-only 视觉批量验证后，按用户最新要求再运行真实 Electron 窗口做截图和窗口能力核验；不再沿用“不运行 `npm run dev`”例外。

---

## 提交切片

默认不提交，除非用户明确要求。

建议切片：

1. `docs: 记录 App Shell 背景取样 chrome 修正计划`
2. `refactor: 修正 App Shell 背景取样框架材质`

提交信息正文必须使用中文无序列表记录关键改动、验证和风险。

---

## 验收清单

- [ ] 计划文档已创建并通过占位和路径自检。
- [ ] 主窗口保留 Windows 原生窗口能力。
- [ ] 未启用破坏贴靠的透明窗口路线。
- [ ] 侧栏和标题栏由同一张浅黄绿色背景取样 chrome 底板承载。
- [ ] chrome 色值可由 `garden-ground.png` 边缘 240px 采样窗口复算。
- [ ] 侧栏和标题栏之间没有可见分界线、色差或接缝直角。
- [ ] 内容画布仍独立，有克制上/左边线和左上角圆角。
- [ ] 内容画布右/下仍贴窗口边缘。
- [ ] scenic 页面仍 full-bleed，无白边或二次外壳。
- [ ] FocusTimer 全屏态继续隐藏 shell。
- [ ] 拖动/可点击区域合同不变。
- [ ] 定向 Vitest 通过。
- [ ] 被保护页面布局测试通过。
- [ ] renderer-only 左上角截图检查通过。
- [ ] 视觉 QA 通过。
- [ ] `npm run lint` 通过。
- [ ] `npm run build` 通过。
- [ ] 真实 Electron 窗口截图已覆盖左上角 chrome、窗口圆角和阴影。
