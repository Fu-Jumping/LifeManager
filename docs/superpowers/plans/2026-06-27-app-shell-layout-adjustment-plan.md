# App Shell Layout Adjustment Implementation Plan

> **For Codex:** REQUIRED SUB-SKILL: Use executing-plans to implement this plan task-by-task.

**Goal:** 将 LifeManager 桌面端 App Shell 调整为“左侧侧边栏 + 顶部标题栏同属框架层，右下内容画布独立贴边”的现代桌面应用布局。

**Architecture:** 采用适度结构重排：保留现有业务页面、共享温室背景、页面切换和专注全屏状态机，把 `src/App.tsx` 的标题栏从内容主区内提升到 shell chrome 区域，并新增可测试的 `lm-app-chrome / lm-content-surface` 合同。CSS 层面用 `daily-summary-garden/garden-ground.png` 边缘 240px 平均采样得到的浅黄绿 ambient chrome 统一侧栏和标题栏，不启用透桌面透明窗口或 acrylic；内容画布用边线、左上圆角和 overflow 边界承接 scenic 与普通页面。

**Tech Stack:** Electron 40, React 19, TypeScript 5.9, Vite 7, Ant Design 6, Vitest + Testing Library, renderer-only Vite visual QA.

---

## 目标与范围

### 目标

- 侧边栏和顶部自定义标题栏视觉上连成一整块应用框架层。
- 主内容区成为独立画布，与 shell chrome 通过上边线、左边线和左上圆角分隔。
- 主内容区右侧和下侧贴到软件窗口边缘，不额外留白。
- 侧栏和标题栏材质必须来自新版温室主背景图边缘颜色扩散：顶部偏白 / 浅黄，底部偏草地绿；不得手绘一套无来源的模拟色。
- scenic 页面继续 full-bleed 铺满主内容画布，不出现白边、二次外壳或普通页面 padding。
- 非 scenic 页面继续保留合理内容 padding 和滚动，不被新圆角裁切到不可用。
- 专注时钟全屏态继续隐藏 App shell，并保持系统全屏沉浸逻辑。
- Electron 自定义标题栏行为继续成立：标题栏和侧栏空白区域可拖动，按钮、菜单、侧边栏项、用户入口、窗口控制按钮必须可点击。
- Windows 主窗口必须保留原生圆角、阴影、贴靠和边缘缩放能力；不得启用 `transparent: true` 或 `backgroundMaterial: 'acrylic'`。

### 范围内

- 修改 `src/App.tsx` 的 App shell DOM 层级、class、少量 inline style。
- 修改 `src/index.css` 的主画布、共享温室背景、响应式和可拖动区域样式。
- 修改 `src/styles/greenhouse.css` 的 shell chrome 颜色、边界、侧栏/标题栏/内容画布基础样式。
- 更新 `src/App.scenicPageLayout.test.tsx` 和 `src/App.windowControls.test.tsx` 的布局契约测试。
- 运行指定定向测试、相关布局测试、`npm run lint`、`npm run build`。
- 使用 renderer-only Vite 对每日总结、周历、任务管理、笔记日记、专注时钟、数据统计做视觉检查。
- 使用真实 Electron 窗口截图和 Win32 style 位核验原生窗口能力。

### 范围外

- 不重写每日总结、周历、任务管理、笔记日记、专注时钟、数据统计等业务页面内部结构。
- 不改变 lowdb、同步、主进程窗口控制 IPC、Notes 文件系统、JournalLibrary 镜像边界。
- 不新增品牌风格，不照抄 Cherry Studio 或 Codex Desktop 的品牌视觉。
- 不引入系统 acrylic / mica / 透明窗口路线；用户后续明确要求改用主背景图边缘采样扩散，避免破坏 Windows 原生窗口能力。

---

## 当前 App Shell 结构分析

### 现有层级

- `src/App.tsx` 当前结构大致为：
  - `<Layout className="lm-app-shell">`
  - `<Sider className="lm-app-sidebar">`
  - `<Layout className="lm-app-main">`
  - `<Header className="lm-app-header">`
  - `<Content className="lm-app-content">`
  - `<div className="lm-page-viewport">`
  - `<div className="lm-page-transition-layer">`
- 侧边栏是 `Sider`，标题栏是右侧 `lm-app-main` 内的 `Header`，两者在 DOM 和视觉背景上不是同一个 shell chrome。
- `lm-app-header` 原来是浅色半透明背景，`lm-app-sidebar` 原来是深绿背景，二者之间存在硬分界；最终方案不沿用这两套独立材质，而是由 `lm-app-shell::before` 绘制一张统一的浅黄绿 ambient chrome 底板。
- `lm-app-content` 当前通过 inline `margin: isScenicPage ? 0 : '0 24px 24px'` 控制页面边距；scenic 页面清零，普通页面保留右/下外边距。
- `lm-page-viewport` 当前负责 scenic 页面 hidden overflow、普通页面 auto scroll、共享温室背景定位和页面淡入淡出。

### 现有关键保护点

- `SCENIC_PAGE_KEYS` 包含每日总结、任务管理、专注时钟、数据统计、周历、笔记日记等页面。
- `SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS` 保证每日总结、周历、任务管理、专注时钟、数据统计、笔记日记共用同一温室背景。
- `isFocusFullscreen` 会让 `isScenicPage` 和共享背景关闭，并隐藏 `Sider` 与 `Header`，内容区 margin/padding 清零。
- `src/App.scenicPageLayout.test.tsx` 已覆盖 scenic 页面清零普通 spacing、共享温室背景、慢速淡入淡出、专注全屏隐藏标题栏、普通页面 spacing。
- `src/App.windowControls.test.tsx` 当前只覆盖窗口控制颜色和侧栏头像颜色，需要补窗口控制与侧栏菜单 no-drag / 可点击合同。

---

## 方案取舍：局部 CSS 调整 vs App Shell 结构重排

### 方案 A：局部 CSS 调整

做法：

- 保持现有 DOM 不动，只把 `lm-app-header` 改成深绿背景。
- 通过 margin、border、box-shadow 模拟主内容画布独立。
- 继续让标题栏位于 `lm-app-main` 内。

优点：

- 改动文件少。
- 对现有测试影响小。

缺点：

- 标题栏仍不是 shell chrome 的同级职责，用户使用角度会继续读成“右侧内容区自己的标题条”。
- 主内容画布的左上圆角和上/左边线容易与标题栏尺寸、侧栏宽度、普通页面 margin 互相补丁化。
- 专注全屏、窄窗口、侧栏折叠时容易出现视觉拼接和点击区域回归。
- 产品经理设计角度缺少稳定布局合同，后续 App shell 继续演进时难以复用。

### 方案 B：App Shell 结构重排

做法：

- 在 `src/App.tsx` 中新增 `lm-app-chrome` / `lm-shell-titlebar` / `lm-content-surface` 等明确层级。
- 侧栏和标题栏同属 shell chrome：左侧 `Sider` 保持，右侧顶部标题栏放在同一外层框架中。
- 内容画布作为 shell chrome 内部右下区域，负责边线、左上角圆角、右/下贴边。
- scenic 和普通页面只在画布内部切换 padding/overflow，不再靠内容区外 margin 形成画布。

优点：

- 结构上符合“框架层”和“内容画布”分离，布局意图可测试。
- 主内容区右下贴边、上/左分界、左上圆角可由一个 surface 统一承担。
- 侧栏折叠、标题栏拖动和窗口控制 no-drag 更容易统一管理。
- 后续如果抽出 App Shell 组件，现有 class 合同可以平滑迁移。

缺点：

- 需要同步更新 DOM 测试和 CSS。
- 需要更仔细验证 scenic 页面和普通页面滚动边界。

### 决策

采用方案 B，并按用户后续反馈补充“背景图边缘采样 ambient chrome”约束。它改动面稍大，但更符合长期结构边界，避免把现代桌面 App shell 只做成颜色补丁。用户使用角度可以获得清晰、稳定的内容画布；产品经理设计角度可以把 shell chrome 和业务页面视觉责任分开。

### 最终材质取舍修订

用户后续明确否定透桌面半透明路线，要求侧边栏和标题栏使用“主界面背景临近颜色扩散”的方法，且颜色必须根据当前新版温室背景图边缘采样计算出来。最终实现因此采用：

- Electron 主窗口保持原生不透明窗口能力：`hasShadow: true`、`roundedCorners: true`、`thickFrame: true`。
- 不设置 `transparent: true`，不设置 `backgroundMaterial: 'acrylic'`。
- `src/styles/greenhouse.css` 中记录 `garden-ground.png` 在 1920x1080 cover 映射下的 240px 平均采样色：
  - 标题栏左侧 / 中部：`#e9e9e1`、`#e3e4d9`
  - 侧栏顶部 / 上部 / 中部 / 下部 / 底部：`#eeede8`、`#cbcbb6`、`#c5c1a6`、`#a8ad8e`、`#a9b86a`
- 侧栏和标题栏自身背景透明，由 `.lm-app-shell::before` 的单一 chrome 底板绘制。
- 侧栏展开 / 折叠由 `lm-app-shell--sidebar-expanded/collapsed` 显式状态类只切换 `--lm-sidebar-width`，侧栏、内容画布、标题栏和 chrome 背景都读取同一个可动画宽度变量，避免任何一层先跳到终点。

---

## 涉及文件

### 修改

- `src/App.tsx`
  - 调整 App shell DOM 层级。
  - 新增 shell chrome 和内容画布 class / data-testid。
  - 保护专注全屏隐藏 shell。
  - 标记标题栏、窗口控制、侧栏菜单、用户入口的拖动/非拖动区域。
- `src/index.css`
  - 增加 `lm-content-surface`、普通/场景 page viewport 的画布内边距和 overflow 规则。
  - 调整共享温室背景仍锚定在 `lm-page-viewport` 内。
  - 增加窄窗口布局防重叠规则。
- `src/styles/greenhouse.css`
  - 抽出 shell chrome 变量。
  - 统一侧栏和标题栏为 `garden-ground.png` 边缘采样得到的浅黄绿 ambient chrome 背景。
  - 设置内容画布上/左边线、左上角圆角、右/下贴边。
  - 保持 LifeManager 黄白 / 浅绿 / 深绿体系。
- `electron/main.ts`
  - 保留 Windows 原生窗口能力，明确 `hasShadow / roundedCorners / thickFrame`。
  - 不启用 transparent / acrylic。
- `electron/main.test.ts`
  - 覆盖原生窗口能力合同。
- `src/App.scenicPageLayout.test.tsx`
  - 新增 App shell 布局合同测试。
  - 更新 scenic / 普通 spacing 断言。
  - 保留共享温室背景和专注全屏断言。
- `src/App.windowControls.test.tsx`
  - 新增窗口控制、标题栏、侧栏菜单和用户入口 no-drag / drag 合同。

### 只读参考

- `docs/ai/GUARDRAILS.md`
- `docs/ai/WORKFLOWS.md`
- `docs/ai/TESTING.md`
- `src/pages/DailySummary.GardenLayout.test.tsx`
- `src/pages/Calendar/Calendar.figmaScene.test.tsx`
- `src/pages/task-manager/__tests__/TaskManagerScene.test.tsx`
- `src/pages/Notes/__tests__/notesFigmaScene.test.tsx`
- `src/pages/JournalLibrary/JournalLibrary.figmaScene.test.tsx`
- `src/pages/focus-timer/FocusTimerGardenScene.test.tsx`
- `src/pages/Statistics/StatisticsScene.test.tsx`

---

## 原子步骤

### Task 1: 计划文档与自检

**Files:**
- Create: `docs/superpowers/plans/2026-06-27-app-shell-layout-adjustment-plan.md`

**Step 1: 写计划文档**

- 写明目标、范围、现状结构、方案取舍、涉及文件、原子步骤、测试命令、提交切片、验收清单。

**Step 2: 自检计划完整性**

运行：

```powershell
$planText = Get-Content -Raw docs/superpowers/plans/2026-06-27-app-shell-layout-adjustment-plan.md
$blockedTerms = @(
  (-join [char[]](84, 66, 68)),
  (-join [char[]](84, 79, 68, 79)),
  (-join [char[]](20197, 21518, 34917)),
  (-join [char[]](24453, 23450))
)
$blockedPattern = ($blockedTerms | ForEach-Object { [regex]::Escape($_) }) -join '|'
$planText -match $blockedPattern
Test-Path src/App.tsx
Test-Path src/index.css
Test-Path src/styles/greenhouse.css
Test-Path src/App.scenicPageLayout.test.tsx
Test-Path src/App.windowControls.test.tsx
```

预期：

- 第一条匹配命令返回 `False`。
- 所有 `Test-Path` 返回 `True`。

### Task 2: 写 App shell 布局红灯测试

**Files:**
- Modify: `src/App.scenicPageLayout.test.tsx`
- Modify: `src/App.windowControls.test.tsx`

**Step 1: 在 `src/App.scenicPageLayout.test.tsx` 添加布局合同测试**

新增测试覆盖：

- `lm-app-shell` 包含 `lm-app-chrome`。
- `lm-app-chrome` 同时包含 `lm-app-sidebar` 与 `lm-shell-titlebar`。
- `lm-content-surface` 独立存在，并包含 `lm-app-content`。
- scenic 页面时 `lm-content-surface` 带 `lm-content-surface--scenic`，`lm-page-viewport` 仍带 `lm-page-viewport--shared-greenhouse`。
- FocusTimer 全屏后 `lm-app-chrome` 不存在或被隐藏，内容区仍 margin/padding 为 0。

**Step 2: 在 `src/App.windowControls.test.tsx` 添加拖动/可点击合同测试**

新增源码合同断言：

- 标题栏有 `WebkitAppRegion: 'drag'`。
- `.window-controls` 或窗口按钮容器有 `WebkitAppRegion: 'no-drag'`。
- 侧栏菜单滚动区 / 侧栏用户入口有 `WebkitAppRegion: 'no-drag'`。
- `SidebarMenuStatic` / `SidebarMenuDnd` 侧栏项仍可点击。

**Step 3: 跑红灯测试**

运行：

```powershell
npx vitest run src/App.scenicPageLayout.test.tsx src/App.windowControls.test.tsx --reporter=verbose
```

预期：

- 新增测试失败，失败原因是缺少 `lm-app-chrome`、`lm-shell-titlebar`、`lm-content-surface` 或 no-drag 合同，而不是测试语法错误。

### Task 3: 重排 `src/App.tsx` 的 shell 层级

**Files:**
- Modify: `src/App.tsx`

**Step 1: 新增明确的 shell chrome 层**

- 在根 `Layout.lm-app-shell` 内保留 `Sider`。
- 将右侧区域调整为 `Layout.lm-app-frame`。
- 在非专注全屏时渲染 `Header`，并把 class 从 `lm-app-header` 扩展为 `lm-shell-titlebar lm-app-header`。
- 在右侧区域内部用 `lm-content-surface` 包裹 `Content`。

**Step 2: 保留专注全屏隐藏 shell**

- `isFocusFullscreen` 时不渲染或隐藏 `Sider` 与 `Header`。
- `lm-content-surface` 添加 `lm-content-surface--fullscreen`。
- `Content` 和 `lm-page-viewport` 继续使用 0 margin / 0 padding / hidden overflow。

**Step 3: 标记拖动和非拖动区域**

- 标题栏根继续 `WebkitAppRegion: 'drag'`。
- 窗口控制按钮容器和按钮保持 `WebkitAppRegion: 'no-drag'`。
- 侧栏菜单滚动区、用户入口、侧栏项所在区域添加 `WebkitAppRegion: 'no-drag'`，避免被侧栏空白拖动区域吃掉。
- 侧栏 logo / 顶部空白区域保持可拖动。

**Step 4: 降低 inline layout 对最终外观的影响**

- `lm-app-content` inline margin 改为 0，由 `lm-content-surface` 与 `lm-page-viewport` class 控制画布边界。
- `lm-page-viewport` 保留普通 / scenic padding 与 overflow 的 inline 合同，必要时减少为 class 控制，但测试要保持可读。

### Task 4: 更新 shell 与内容画布样式

**Files:**
- Modify: `src/index.css`
- Modify: `src/styles/greenhouse.css`

**Step 1: 新增 shell chrome 变量**

在 `src/styles/greenhouse.css` 中增加：

- `garden-ground.png` 边缘 240px 平均采样色变量。
- 浅黄绿 / 米白 / 草地绿 ambient chrome 背景变量。
- chrome 边缘高光 / 阴影变量。
- 内容画布边线 / 圆角变量。

**Step 2: 统一侧栏和标题栏视觉**

- `.lm-app-shell::before` 使用采样色组成的单一 ambient chrome 底板。
- `.lm-app-sidebar.ant-layout-sider` 与 `.lm-app-header.ant-layout-header` 背景透明，不再各自绘制材质。
- 去掉侧栏与标题栏之间明显硬线，保留微弱高光或内阴影。
- 侧栏文字、图标、用户入口、窗口按钮使用深绿可读色和克制浅绿 hover / active 状态。
- 窗口按钮 hover 使用克制浅绿或暖黄反馈。

**Step 2.1: 修正侧栏折叠动画**

- App Shell 根节点添加 `lm-app-shell--sidebar-expanded/collapsed` 状态类。
- 侧栏、标题栏、内容画布不再分别声明 `260px / 80px` 过渡端点；它们只读取 `.lm-app-shell` 上的 `--lm-sidebar-width`。
- `--lm-sidebar-width` 必须注册为可动画长度属性，并由 `.lm-app-shell` 自身过渡，保证 shell chrome 背景层里依赖该变量的侧栏右边界与内容画布左边界同步移动。
- 过渡统一为 `300ms cubic-bezier(0.4, 0, 0.2, 1)`，保持同步且避免拖沓。
- 用 Playwright 采样 `lm-content-surface.getBoundingClientRect().left`，确认从 260 到 80 之间存在连续中间值。

**Step 2.2: 修正菜单项文字与图标微动效**

- `SidebarMenuStatic` 和 `SidebarMenuDnd` 的菜单文字常驻渲染为 `.sidebar-item__label`，折叠时只通过 `opacity / max-width / margin / transform` 隐藏，不在 React 状态切换瞬间卸载。
- 菜单图标常驻渲染为 `.sidebar-item__icon`，菜单项根节点始终 `justify-content: flex-start`，折叠居中位置由 `padding` 与侧栏宽度共同过渡得到，避免图标先跳到中心再移动。
- 侧栏顶部品牌文字和底部用户入口常驻 DOM；折叠 / 展开只通过 CSS 状态类收缩和淡入淡出，用户入口展开到位后仍保持胶囊圆角。
- 菜单项根节点添加 `.sidebar-item--expanded / .sidebar-item--collapsed` 状态类，由 CSS 统一控制文字淡出、图标位移、拖拽手柄显隐和点击区域。
- `SidebarMenuDnd` 的拖拽手柄常驻渲染为 `.sidebar-item__drag-handle`，仅在展开且拖动时通过 `.sidebar-item__drag-handle--visible` 显示，避免手柄条件挂载影响布局宽度。
- 测试补充源码合同与 CSS 合同：文字 span 不再受 `!collapsed` 条件渲染控制；折叠态 label opacity 为 0、max-width 为 0；菜单项 transition 使用 `--lm-shell-sidebar-transition`。

**Step 3: 建立独立内容画布**

- `.lm-app-frame` 为右侧垂直布局。
- `.lm-content-surface` 占满剩余空间，右/下贴窗口边缘。
- `.lm-content-surface` 设置上边线、左边线、左上角圆角、浅色画布背景、`overflow: hidden`。
- `.lm-content-surface--scenic` 不添加内部 padding，不改变 scenic 页面 full-bleed。
- `.lm-content-surface--standard` 允许 `lm-page-viewport` 内部保留普通页面 padding 与滚动。

**Step 4: 保护共享温室背景**

- `.lm-page-viewport--shared-greenhouse` 仍 `position: relative`、`isolation: isolate`。
- `.lm-shared-greenhouse-background` 仍 `inset: 0`、`background-position: center bottom`。
- 不新增会包住 scenic 页面的二次卡壳。

**Step 5: 窄窗口防重叠**

- 使用媒体查询降低标题栏左右 padding、压缩标题栏 gap。
- 标题区域 `min-width: 0`，标题文字省略。
- 日期区域允许隐藏次要装饰但不压住窗口控制按钮。
- 窗口控制按钮保持固定宽度和 no-drag。

### Task 5: 绿灯测试与相邻布局测试

**Files:**
- Modify as needed from Task 2-4.

**Step 1: 跑 App shell 定向测试**

运行：

```powershell
npx vitest run src/App.scenicPageLayout.test.tsx src/App.windowControls.test.tsx --reporter=verbose
```

预期：

- 全部通过。

**Step 2: 跑相关被保护页面布局测试**

运行：

```powershell
npx vitest run src/pages/DailySummary.GardenLayout.test.tsx src/pages/Calendar/Calendar.figmaScene.test.tsx src/pages/task-manager/__tests__/TaskManagerScene.test.tsx src/pages/Notes/__tests__/notesFigmaScene.test.tsx src/pages/JournalLibrary/JournalLibrary.figmaScene.test.tsx src/pages/focus-timer/FocusTimerGardenScene.test.tsx src/pages/Statistics/StatisticsScene.test.tsx --reporter=verbose
```

预期：

- 全部通过。
- 如果存在与本轮无关的既有失败，记录具体失败并用最小范围复核，不直接归因于本轮。

### Task 6: lint、build 与 renderer-only 视觉验证

**Files:**
- No direct file edits unless verification exposes bug.

**Step 1: 跑 lint**

运行：

```powershell
npm run lint
```

预期：

- 无错误无警告。

**Step 2: 跑 build**

运行：

```powershell
npm run build
```

预期：

- TypeScript 与 Vite 构建通过。

**Step 3: 启动 renderer-only**

运行：

```powershell
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
```

预期：

- Vite server 成功监听 `http://127.0.0.1:5180/`。

**Step 4: 视觉检查页面**

在 renderer-only 下检查：

- 每日总结：`http://127.0.0.1:5180/?lmVisualPage=daily-summary`
- 周历：`http://127.0.0.1:5180/?lmVisualPage=calendar`
- 任务管理：`http://127.0.0.1:5180/?lmVisualPage=task-manager`
- 笔记：`http://127.0.0.1:5180/?lmVisualPage=notes`
- 日记：`http://127.0.0.1:5180/?lmVisualPage=journals`
- 专注时钟：`http://127.0.0.1:5180/?lmVisualPage=focus`
- 数据统计：`http://127.0.0.1:5180/?lmVisualPage=statistics`

检查点：

- shell chrome 连成一体。
- 内容画布右/下贴边。
- 内容画布左/上边线和左上角圆角清晰但克制。
- scenic 页面无白边、无二次外壳。
- 普通页面仍可滚动。
- 标题栏标题、日期、窗口按钮在窄窗口不重叠。
- 中文显示无乱码。

**Step 5: 真实 Electron 窗口截图和原生能力核验**

- 启动 `npm run dev`。
- 用 Win32 `EnumWindows + GetWindowThreadProcessId + GetWindowRect` 定位 LifeManager Electron 顶层窗口，避免截到其他应用。
- 使用窗口句柄和像素区域截图保存真实窗口整图与左上角局部。
- 读取 `GetWindowLongPtr` style 位，确认：
  - `WS_THICKFRAME=true`
  - `WS_MINIMIZEBOX=true`
  - `WS_MAXIMIZEBOX=true`
  - `WS_EX_LAYERED=false`

---

## 测试与视觉验证命令

必跑：

```powershell
npx vitest run src/App.scenicPageLayout.test.tsx src/App.windowControls.test.tsx --reporter=verbose
npx vitest run src/pages/DailySummary.GardenLayout.test.tsx src/pages/Calendar/Calendar.figmaScene.test.tsx src/pages/task-manager/__tests__/TaskManagerScene.test.tsx src/pages/Notes/__tests__/notesFigmaScene.test.tsx src/pages/JournalLibrary/JournalLibrary.figmaScene.test.tsx src/pages/focus-timer/FocusTimerGardenScene.test.tsx src/pages/Statistics/StatisticsScene.test.tsx --reporter=verbose
npm run lint
npm run build
```

renderer-only：

```powershell
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
```

真实 Electron 截图：

```powershell
npm run dev
```

随后使用 Win32 句柄截图和 style 位脚本核验窗口圆角 / 阴影 / thick frame / 非 layered 透明窗口。

---

## 提交切片

默认不在每个原子步骤后提交，完成一个可验证闭环后再提交。

建议切片：

1. `docs: 记录 App Shell 布局重构计划`
   - 只包含计划文档。
2. `refactor: 调整 App Shell 框架与内容画布`
   - 包含 `src/App.tsx`、`src/index.css`、`src/styles/greenhouse.css`、相关测试。
   - 正文用中文无序列表记录结构调整、测试与视觉验证结果。

如果用户要求本轮不提交，则只保留工作树改动并在最终说明中列出。

---

## 验收清单

- [ ] 计划文档已创建并通过无占位自检。
- [ ] 侧边栏和标题栏同属 shell chrome，视觉使用同一套由 `garden-ground.png` 边缘采样得到的浅黄绿 ambient chrome 背景。
- [ ] 未启用透桌面透明窗口、acrylic 或 `backgroundMaterial`。
- [ ] Electron 主窗口保留 `hasShadow / roundedCorners / thickFrame`，真实 Win32 style 位包含 `WS_THICKFRAME` 且不包含 `WS_EX_LAYERED`。
- [ ] 主内容区是独立内容画布，拥有上边线、左边线和左上角圆角。
- [ ] 主内容区右侧和下侧贴窗口边缘，无额外外边距。
- [ ] 每日总结、周历、任务管理、笔记、日记、专注时钟、数据统计仍使用共享温室背景。
- [ ] scenic 页面仍 full-bleed 铺满主内容画布，无白边和二次外壳。
- [ ] 普通页面仍保留合理 padding 和滚动。
- [ ] 共享温室背景组、慢速淡入淡出切换、石墙下端对齐逻辑未被破坏。
- [ ] FocusTimer 全屏态继续隐藏 shell，内容 margin/padding 为 0。
- [ ] 标题栏和侧栏空白区域可拖动。
- [ ] 窗口控制按钮、侧栏菜单项、用户入口、设置入口为 no-drag / 可点击区域。
- [ ] 窄窗口下侧边栏折叠、标题栏窗口按钮、页面标题和日期不重叠。
- [ ] 侧栏展开 / 折叠过程中内容画布左边缘有连续中间值，不出现瞬间跳变。
- [ ] 侧栏 chrome 背景的右边界与主内容区左边界同步移动，折叠过程中不出现深色空白地带。
- [ ] 侧栏菜单项折叠 / 展开时文字逐步淡出或淡入，图标不因 `justify-content` 切换产生瞬间居中跳变。
- [ ] `npx vitest run src/App.scenicPageLayout.test.tsx src/App.windowControls.test.tsx --reporter=verbose` 通过。
- [ ] 相关页面布局测试通过。
- [ ] `npm run lint` 通过。
- [ ] `npm run build` 通过。
- [ ] renderer-only 视觉检查完成。
- [ ] 真实 Electron 窗口截图和窗口 style 位核验完成。
