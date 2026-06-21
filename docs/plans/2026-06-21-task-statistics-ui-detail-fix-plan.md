# 任务管理与数据统计 UI 细节修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` task-by-task 执行。步骤使用 checkbox (`- [ ]`) 语法跟踪；执行时必须先完成本计划文档和台账回填，再开始 UI 代码修改。

**Goal:** 修复数据统计和任务管理两个高拟真温室页面的尺度、图标、裁切、层级、动效、布局、空表格和文字可读性偏差，让现有实现回到“复刻设计稿并按 LifeManager 桌面端密度适配”的方向。

**Architecture:** 保留两个页面现有数据、弹窗、导出、任务操作和统计派生边界，只调整场景层级、组件结构和 CSS 视觉合同。装饰贴图统一按独立装饰层覆盖在卡片之上，内容卡内部仍负责裁切业务内容；横向分页、视图切换和甘特图空表格用 React 状态和现有组件处理，不引入新的 UI 组件体系。

**Tech Stack:** React 19、TypeScript 5.9、Ant Design 6、Recharts、现有 Figma greenhouse 资产清单、CSS、Vitest、Playwright 视觉 QA、`useTransientScrollbar`。

---

## 1. 背景与范围

### 本轮追加强制 Gate（2026-06-21 最新反馈）

- [ ] 任务管理主卡片左上 / 左侧藤蔓必须覆盖在主卡上层，不能被主卡或任何内层业务容器裁切。
- [ ] 任务管理视图切换必须有滑动过渡和 hover / active / focus-visible 反馈。
- [ ] 任务管理顶部视图切换边界必须使用设计稿外让位弧形接口，禁止“整块圆角 + 额外手写圆弧”的近似；底线必须和右侧今日进度区域连续。
- [ ] 任务管理主卡内部所有竖向滚动区域必须参考每日总结加上下羽化渐变，避免滚动内容硬裁切。
- [ ] 任务管理所有横向和竖向滚动条必须覆盖在内容上方，不占宽高、不显示轨道底色和 corner 底色，只允许 thumb 可见；禁止用 `.is-scrolling` 改变滚动容器几何宽高。
- [ ] 数据统计部分卡片文字、图标、数值和卡片 padding 需要继续压缩，尤其是总览页窄列指标卡。
- [ ] 数据统计顶部 summary band（4 个卡片、本周概览贴图、桌面贴图、背景底色）高度继续压缩；不得拉伸素材贴图，只调整容器和背景区域高度。
- [ ] 数据统计分类按钮图标不得再是下载图标；切换到任一视图后，“全部”等非当前按钮图标也不得消失。
- [ ] 数据统计左上时间段切换必须有滑动胶囊动画。
- [ ] 数据统计日期按钮宽度必须固定或稳定，切换日 / 周 / 月 / 自定义后不导致顶部胶囊区横向滚动或抖动。

### 二次追加强制 Gate（2026-06-21 截图反馈）

- [ ] 数据统计顶部胶囊按钮的下方阴影必须完整显示，不能被 `statistics-topbar`、range 容器或分类导航父层裁切。
- [ ] 任务管理主卡左上 / 左侧藤蔓必须在主卡边界上层完整显示；QA 不能只检查 DOM 层级，还要检查其可视范围没有越出会裁切的 workspace / stage 边界。
- [ ] 任务管理顶部视图切换按钮必须按 Figma 外让位弧形接口预留右侧安全区；6 个按钮等宽分布，“进度”不得与弧线重叠，图标和文字必须相对按钮垂直居中。
- [ ] 任务列表视图字段必须支持会话内拖拽调整列宽；表头和行必须共用同一 grid template，默认进度列比当前更窄。
- [ ] 任务管理筛选按钮箭头必须随 Dropdown 打开 / 关闭旋转，并通过 `aria-expanded` 暴露状态。

### 三次追加强制 Gate（2026-06-21 截图反馈）

- [ ] 任务管理顶部视图切换外边框下边缘必须和右侧标题栏底线同源对齐，误差不得超过 1px，且不允许视图切换底边偏上。
- [ ] 筛选按钮箭头默认朝右，展开筛选弹窗后必须朝下，不得旋转 180 度变成朝左。
- [ ] 甘特图默认显示范围必须是今日前 1 天到今日后 30 天，包含端点共 32 列；前进按钮文案和步长必须为“后10天”。
- [ ] 任务列表固定表头不得覆盖滚动内容；纵向羽化渐变必须从固定表头下方的 body 滚动区开始。
- [ ] 看板视图列头不得复用任务管理顶部视图切换的外弧轮廓 SVG，也不得带 `task-manager-material-header`。
- [ ] 甘特图前 30 天、今天、后 10 天控制按钮与卡片内层顶边之间必须保留至少 10px 安全间距。

### 用户使用角度

- [ ] 数据统计页整体视觉密度要接近任务管理、每日总结、专注时钟等已完成页面，不能像放大后的展示稿。
- [ ] 数据统计分类切换不能再误用下载图标，选中分类图标必须清楚可见。
- [ ] 数据统计分类胶囊切换需要有滑动感，不是直接换背景。
- [ ] 数据统计和任务管理的藤蔓、植物、角落贴图不能被卡片边缘裁掉；它们应覆盖在卡片上层，即使超出卡片边界也完整显示。
- [ ] 数据统计顶部空间要让给内容区：时间段切换缩短，分类切换放到同一顶部控制带。
- [ ] 数据统计总览、专注、饮食等首屏上方的丰富贴图素材不能被顶部边界裁切。
- [ ] 横向分页左右按钮需要鼠标悬停、按下和键盘聚焦反馈。
- [ ] 任务管理进度视图要保持左项目卡、右记录流，左宽右窄。
- [ ] 任务管理看板和四象限任务卡要更像每日总结里的陶土质感任务条目。
- [ ] 甘特图切换到无任务日期范围时仍显示空表格，不直接变成空状态。
- [ ] 列表视图标签文字要有足够对比度。
- [ ] 任务管理顶部进度、按钮、左侧半包围边界和右侧底线要对齐；半包围必须有底边，右侧需要外圆角弧度。

### 产品经理设计角度

- [ ] 本轮是高拟真 UI 修复，不改变任务、统计、导出、同步、持久化和 AI 上下文的产品能力边界。
- [ ] 设计稿素材是视觉规格，不是“绿色风格参考”；任何装饰裁切、错层和尺度漂移都要转成可验证合同。
- [ ] 两个页面的 UI 密度要按 LifeManager 当前桌面端真实视口适配，覆盖 `1180x860`、`1920x1080`、`2048x1216`。
- [ ] 视觉 QA 需要覆盖数据统计和任务管理，metadata 要能检查顶部溢出、滚动白名单、装饰裁切、甘特空表格和关键控件状态。

## 2. 架构取舍

### 2.1 局部补丁路线

- [ ] 只调几个 CSS 值可以短期缩小字号和卡片，但无法系统解决装饰裁切、顶部控制带、滑动胶囊和任务管理半包围边界错位。
- [ ] 只在现有卡片上加 `overflow: visible` 会让图表内容、列表行和滚动区域也失去裁切边界，容易产生内容溢出。
- [ ] 只给甘特图无数据时改文案，会继续丢失时间轴和列网格。

### 2.2 采用路线

- [ ] 采用“结构小重排 + CSS 合同加严”的方式。
- [ ] 数据统计顶部改为同一控制带，时间段切换、日期显示、分类切换和导出按钮共用同一行或同一控制区。
- [ ] 数据统计分类切换用一个独立滑块层按选中索引平移，按钮内容层在滑块上方，选中图标改为浅色或加滤镜保证可见。
- [ ] 数据统计卡片采用外层 `overflow: visible`、内层 `overflow: hidden` 的双层结构，藤蔓和植物挂在外层装饰层。
- [ ] 任务管理左侧藤蔓从被内容内层裁切的区域移到主卡外层装饰层。
- [ ] 任务管理进度视图在常见桌面高度下仍保持两列，只在真正窄到无法横排时再降级。
- [ ] 任务管理看板和四象限任务卡复用每日总结三级陶土卡片的材质语言，但不直接引入每日总结 CSS。
- [ ] 甘特图 rows 为空时仍渲染 header、日期列、背景网格和空提示层。

## 3. 涉及文件与职责

### 3.1 计划与规则文档

- [ ] Modify: `docs/plans/2026-06-21-task-statistics-ui-detail-fix-plan.md`：本计划和执行勾选。
- [ ] Modify: `docs/ai/GUARDRAILS.md`：回填 2026-06-21 用户反馈、误改踩坑和关键对话。

### 3.2 数据统计页面

- [ ] Modify: `src/pages/Statistics/StatisticsScene.tsx`：顶部控制带结构、分类滑块语义、分类按钮图标状态、左右箭头状态。
- [ ] Modify: `src/pages/Statistics/StatisticsScene.css`：视觉密度、顶部布局、分类滑块动画、装饰层级、卡片裁切边界、首屏贴图安全区、箭头交互反馈。
- [ ] Modify if needed: `src/pages/Statistics/statisticsPageModel.ts`：只在图标语义需要修正时调整分类 icon key，不改分类短文案。
- [ ] Modify: `src/pages/Statistics/StatisticsScene.test.tsx`：补分类滑块、图标可见、装饰不裁切、箭头反馈类名或状态合同。
- [ ] Modify if needed: `src/pages/Statistics/Statistics.lazySections.test.tsx`：保持横向分页和滚动白名单合同。

### 3.3 任务管理页面

- [ ] Modify: `src/pages/task-manager/TaskManagerScene.tsx`：主卡装饰层职责，左藤蔓覆盖层位置。
- [ ] Modify: `src/pages/task-manager/TaskManagerScene.css`：顶部半包围边界、右侧外圆角、进度视图两列、陶土任务卡、甘特空表格、标签对比、装饰不裁切。
- [ ] Modify: `src/pages/task-manager/components/TaskManagerViewSwitch.tsx`：如果 CSS 无法表达半包围弧度，补充必要的装饰节点。
- [ ] Modify: `src/pages/task-manager/components/TaskManagerTaskCard.tsx`：给看板任务卡补充陶土材质所需的结构类名或 data 属性。
- [ ] Modify: `src/pages/task-manager/components/TaskManagerQuadrantView.tsx`：让四象限任务条目使用同源陶土任务卡结构或同源 CSS 类。
- [ ] Modify: `src/pages/task-manager/components/TaskManagerGanttView.tsx`：rows 为空时仍渲染空表格结构。
- [ ] Modify: `src/pages/task-manager/components/TaskManagerProgressView.tsx`：如现有 AntD Card 默认样式影响左右布局和密度，补充类名或轻量结构。
- [ ] Modify: `src/pages/task-manager/__tests__/TaskManagerScene.test.tsx`：顶部半包围、陶土任务卡、左藤蔓装饰、标签对比合同。
- [ ] Modify: `src/pages/task-manager/__tests__/TaskManagerGanttVisualContract.test.tsx`：补无任务日期范围仍有表格合同。
- [ ] Modify: `src/pages/task-manager/__tests__/TaskManagerScrollContracts.test.tsx`：确认进度视图两列滚动白名单仍成立。

### 3.4 视觉 QA

- [ ] Modify: `scripts/visual-qa/figma-greenhouse-parity.mjs`：加严 statistics 和 task-manager 检查项。
- [ ] Generated: `artifacts/visual-qa/figma-greenhouse/*.png`、`metadata.json`：运行视觉 QA 产生，不纳入源码提交。

## 4. 数据统计实施步骤

### Task S1：收束整体视觉密度

- [ ] Step 1: 在 `StatisticsScene.css` 中降低统计页基础控制高度、gap、卡片 padding、指标字号和图标尺寸。
- [ ] Step 2: 指标卡文字建议范围：标题 `13-16px`，数值 `22-30px`，单位 `13-18px`，图标 `20-28px`。
- [ ] Step 3: 总览右侧窄列的“平均睡眠质量 / 日均饮水量”不再使用接近 38px 的大号数值。
- [ ] Step 4: 保持图表坐标、单位、图例可读，不通过 `transform: scale()` 缩放整个页面。
- [ ] Step 5: 运行 `npx vitest run src/pages/Statistics/StatisticsScene.test.tsx --reporter=verbose`。

### Task S2：重排顶部控制带

- [ ] Step 1: 在 `StatisticsScene.tsx` 中把 `statistics-category-nav` 移入 `statistics-topbar`，形成一个顶部控制带。
- [ ] Step 2: 缩短 `statistics-range-tabs` 宽度，减小按钮 padding 和 gap。
- [ ] Step 3: 让日期显示和导出按钮在同一控制带右侧保持稳定；窄屏时日期显示可收窄但不把导出按钮变成纯图标。
- [ ] Step 4: `statistics-workspace` 的 grid row 从 `auto auto 1fr auto` 改为 `auto 1fr auto`，把第二行空间还给内容区。
- [ ] Step 5: 检查 `1180x860` 下顶部控制带无横向溢出。

### Task S3：分类滑动胶囊与图标修正

- [ ] Step 1: 在 `StatisticsScene.tsx` 中为分类导航添加滑块元素，例如 `statistics-category-nav__thumb`，用 `--statistics-category-index` 和 `--statistics-category-count` 控制宽度与位移。
- [ ] Step 2: 按 `STATISTICS_CATEGORIES` 的当前索引设置 CSS 变量，切换分类时滑块平移。
- [ ] Step 3: 选中态按钮不再直接用绿色背景，改为滑块层提供绿色胶囊，按钮本身保持透明。
- [ ] Step 4: 选中态图标改为浅色可见状态，可以使用 `filter: brightness(0) invert(1)` 或 CSS mask；未选中态保持原图标颜色。
- [ ] Step 5: 确认分类按钮图标来自 `statisticsGroups.categoryNav`，不复用 `statisticsGroups.topBar.exportIcon`。
- [ ] Step 6: 在 `prefers-reduced-motion: reduce` 下关闭滑块 transition。

### Task S4：修复卡片装饰裁切

- [ ] Step 1: `.statistics-chart-card`、`.statistics-metric-card` 外层改为 `overflow: visible`。
- [ ] Step 2: 内容内层 `.statistics-chart-card__inner`、`.statistics-metric-card__inner` 保持 `overflow: hidden` 或按需裁切业务内容。
- [ ] Step 3: `.statistics-chart-card__decor` z-index 高于内层卡片，允许超出外层边界完整显示。
- [ ] Step 4: 卡片装饰不得挡住按钮、图表 tooltip 和滚动内容；需要时降低 pointer events 并调小覆盖面积。
- [ ] Step 5: 视觉 QA 中检查图表藤蔓和边角植物的 bounding box 没有被父卡裁掉。

### Task S5：修复首屏丰富贴图顶部裁切

- [ ] Step 1: 为 `.statistics-summary-band` 增加顶部安全区，保证挂牌、上沿 rail、左上植物不被父层裁切。
- [ ] Step 2: 调整 `.statistics-page-shell` 和 `.statistics-screen-grid` 顶部 padding，使总览、专注、饮食首屏上方贴图完整露出。
- [ ] Step 3: 保持舞台整体仍在视口内，不能为了展示顶部贴图导致底部内容被挤出。
- [ ] Step 4: 在 `1180x860` 下重点检查总览页顶部装饰完整。

### Task S6：增强横向箭头反馈

- [ ] Step 1: 为 `.statistics-stage__arrow` 增加 hover、active、focus-visible 状态。
- [ ] Step 2: hover 显示更明确的浅色底、绿色边框和阴影；active 轻微下压或缩放。
- [ ] Step 3: disabled 状态保持低对比且无 pointer hover 误导。
- [ ] Step 4: 保证键盘 focus-visible 有清晰 outline。

## 5. 任务管理实施步骤

### Task T1：修复左侧藤蔓装饰裁切

- [ ] Step 1: 确认 `task-manager-view-panel__decor--outer-left` 位于 `task-manager-view-panel` 外层装饰层，而不是 `task-manager-view-panel__inner` 内部。
- [ ] Step 2: 保持 `.task-manager-view-panel` 为 `overflow: visible`，`.task-manager-view-panel__inner` 负责裁切业务内容。
- [ ] Step 3: 提高左侧藤蔓 z-index，使其覆盖在主卡边界上方。
- [ ] Step 4: 通过视觉 QA 检查左侧藤蔓 visible rect 没有被主卡边界裁掉。

### Task T2：进度视图固定左右布局

- [ ] Step 1: 修改 `.task-manager-progress` 默认列宽为左侧 `minmax(0, 1fr)`，右侧 `minmax(240px, 320px)`。
- [ ] Step 2: 删除或改写 `(max-width:1320px),(max-height:900px)` 下把进度视图强制改成一列的规则。
- [ ] Step 3: 只在真正窄屏，例如 `max-width: 980px` 时降级为上下布局。
- [ ] Step 4: 左侧项目卡区域保留滚动，右侧记录流保留竖向滚动。

### Task T3：看板和四象限任务卡改为陶土材质

- [ ] Step 1: 参考 `DailySummaryGardenScene.css` 中三级陶土任务条目材质：暖色渐变、陶土边框、8px 圆角、内描边和轻阴影。
- [ ] Step 2: `.task-manager-task-card` 使用陶土材质，标题保持绿色，描述和标签保持灰绿可读。
- [ ] Step 3: `.task-manager-quadrant__task` 使用同源陶土材质，保留拖拽手感和操作按钮。
- [ ] Step 4: AntD `Tag` 在看板卡和进度卡中避免默认强色块，统一为浅黄绿或陶土系小标签。
- [ ] Step 5: 确认拖拽态、hover 态仍有反馈。

### Task T4：甘特图无任务时保留空表格

- [ ] Step 1: 移除 `rows.length === 0` 时直接返回 `Empty` 的早退。
- [ ] Step 2: `contentHeight` 在 rows 为空时至少包含 header 和一个空网格高度，例如 `headerHeight + 220`。
- [ ] Step 3: 背景日期列继续按 `allDates` 渲染，左侧 label 背景和时间轴 header 继续显示。
- [ ] Step 4: 在 rows 区域上方增加轻量空提示，例如“当前范围暂无任务”，但不替代表格。
- [ ] Step 5: 测试断言无任务时存在 `task-gantt-content`、`task-gantt-grid-background` 和 header label。

### Task T5：提高列表标签对比度

- [ ] Step 1: `.task-manager-table-row__pill` 背景降低与文字同色混合比例，或给文字使用更深的 `color-mix(... 72%, #174b2c)`。
- [ ] Step 2: 蓝色“学业课程”等标签使用深蓝绿文字，不再用浅蓝背景配浅蓝字。
- [ ] Step 3: 标签内 secondary 文本使用更深灰绿，避免和浅底混在一起。
- [ ] Step 4: 保留标签色彩语义，但优先保证可读性。

### Task T6：修复顶部半包围边界和对齐

- [ ] Step 1: `.task-manager-view-switch` 补回底边，不能再 `border-bottom: 0`。
- [ ] Step 2: 右侧边界改成外圆角弧度，可用 border-radius、伪元素或 mask 表达，不能是直上直下的断边。
- [ ] Step 3: `task-manager-figma-scene__top-line` 的 bottom 与 view switch 底边对齐，形成连续底线。
- [ ] Step 4: 今日任务进度、筛选按钮、回收站按钮、新建任务按钮的 top / center 与视图切换底线协调，不再各自漂移。
- [ ] Step 5: 在 `1180x860` 下检查顶部按钮不换行、不压线。

## 6. 视觉 QA 加严步骤

### Task Q1：统计页 QA 指标

- [ ] Step 1: 在 `scripts/visual-qa/figma-greenhouse-parity.mjs` 的 statistics 采集里增加顶部控制带高度、分类 nav 所在行、分类按钮图标资产、滑块存在性、箭头 hover 可样式化合同。
- [ ] Step 2: 采集 summary band 顶部装饰 bounding box，检查未被 workspace 或 page shell 裁切。
- [ ] Step 3: 采集 chart card 装饰 bounding box，检查允许超出卡片边界。
- [ ] Step 4: 采集指标卡字号和图标尺寸，阻断明显过大值。

### Task Q2：任务管理 QA 指标

- [ ] Step 1: 采集左侧藤蔓 bounding box，检查未被主卡裁切。
- [ ] Step 2: 采集进度视图 grid 列数，阻断桌面视口下变成一列。
- [ ] Step 3: 采集 view switch border bottom 和右侧圆角。
- [ ] Step 4: 采集甘特空范围时 header、grid 和空提示是否同时存在。
- [ ] Step 5: 采集列表 pill 对比相关 computed color，至少阻断同色浅底浅字。

## 7. 测试与验证命令

### 7.1 定向测试

```powershell
npx vitest run src/pages/Statistics/StatisticsScene.test.tsx src/pages/Statistics/Statistics.lazySections.test.tsx --reporter=verbose
npx vitest run src/pages/task-manager/__tests__/TaskManagerScene.test.tsx src/pages/task-manager/__tests__/TaskManagerGanttVisualContract.test.tsx src/pages/task-manager/__tests__/TaskManagerScrollContracts.test.tsx --reporter=verbose
npx vitest run src/pages/TaskManager.ColorAndRecycle.test.tsx src/pages/TaskManager.GanttGridRegression.test.tsx src/pages/TaskManager.progressDisplay.test.tsx --reporter=verbose
```

### 7.2 视觉验证

```powershell
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target statistics --skip-exports
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target task-manager --skip-exports
```

### 7.3 收尾验证

```powershell
npm run lint
npm run test:renderer
npm run build
npm run dev
```

`npm run dev` 必须是本轮所有验证结束后的最后一次启动验证。

## 8. 提交切片

### Commit 1：计划与台账

```bash
git add docs/plans/2026-06-21-task-statistics-ui-detail-fix-plan.md docs/ai/GUARDRAILS.md
git commit -m "docs: 补充任务统计 UI 细节修复计划" -m "- 记录数据统计和任务管理细节修复步骤
- 回填用户反馈与高拟真防复犯台账
- 明确验证命令、提交切片和验收清单"
```

### Commit 2：数据统计 UI 修复

```bash
git add src/pages/Statistics scripts/visual-qa/figma-greenhouse-parity.mjs
git commit -m "fix: 修复数据统计高拟真界面细节" -m "- 调整顶部控制带、分类滑块和指标卡密度
- 修复装饰贴图裁切与首屏贴图安全区
- 增强横向分页箭头反馈和视觉 QA 合同"
```

### Commit 3：任务管理 UI 修复

```bash
git add src/pages/task-manager scripts/visual-qa/figma-greenhouse-parity.mjs
git commit -m "fix: 修复任务管理高拟真界面细节" -m "- 修复藤蔓裁切、进度左右布局和顶部半包围边界
- 统一看板与四象限陶土任务卡材质
- 保留甘特空范围表格并提升列表标签可读性"
```

### Commit 4：验证与文档收口

```bash
git add docs/ai/TESTING.md docs/ai/FEATURE_MAP.md docs/ai/LOCATIONS.md docs/product/modules/statistics.md docs/product/modules/task-manager.md
git commit -m "docs: 更新任务统计 UI 验证记录" -m "- 补充视觉 QA 和定向测试入口
- 记录任务管理与数据统计高拟真界面现状
- 标注剩余风险和验收结果"
```

如果工作树仍包含用户或其他代理的无关改动，提交前必须重新核对 `git status --short`，不要把无关改动混入提交。

## 9. 验收清单

### 数据统计

- [ ] `全部 / 专注 / 项目 / 睡眠 / 饮食` 分类切换使用滑动胶囊。
- [ ] 分类图标不再误用导出 / 下载图标；选中后仍清晰可见。
- [ ] 顶部时间段切换宽度收束，分类切换与其处于同一顶部控制带。
- [ ] 总览页指标卡字号、图标、卡片尺寸与 LifeManager 其它页面密度匹配。
- [ ] 总览、专注、饮食首屏顶部丰富贴图完整显示，不被上边界裁切。
- [ ] 图表卡和指标卡角落藤蔓 / 植物贴图完整覆盖在卡片上层，不被卡片边缘裁切。
- [ ] 横向分页左右箭头有 hover、active、focus-visible 反馈。
- [ ] 页面根、workspace、stage 仍无异常纵向滚动。

### 任务管理

- [ ] 左侧藤蔓贴图覆盖在主卡上层，不被主卡或内层业务容器裁切。
- [ ] 进度视图在桌面视口下为左宽右窄布局，项目卡在左，记录流在右。
- [ ] 看板和四象限任务卡呈现陶土质感，不再是普通透明白卡。
- [ ] 甘特图切到无任务范围时仍显示表头、日期列、网格和轻量空提示。
- [ ] 列表视图标签文字对比度足够，蓝色标签不再浅底浅字。
- [ ] 今日任务进度、筛选、回收站、新建任务和左侧视图切换半包围边界对齐。
- [ ] 视图切换半包围有底边，右侧边界有外圆角弧度，并与右侧标题栏底线连贯。

### 验证

- [ ] 数据统计定向测试通过。
- [ ] 任务管理定向测试通过。
- [ ] 数据统计视觉 QA 覆盖 `1180x860`、`1920x1080`、`2048x1216`。
- [ ] 任务管理视觉 QA 覆盖 `1180x860`、`1920x1080`、`2048x1216`。
- [ ] `npm run lint`、`npm run test:renderer`、`npm run build` 通过或失败原因明确。
- [ ] 最后运行 `npm run dev` 并记录结果。

## 10. 执行记录（2026-06-21）

### 10.1 已完成修复

- [x] 任务管理顶部视图切换改用真实 Figma 外让位弧形 SVG 背景，移除手写圆弧近似，并补齐滑动 indicator、hover、active、focus-visible 与 reduced motion 合同。
- [x] 任务管理主卡左侧藤蔓移动到外层装饰 overlay，外层允许 `overflow: visible`，内层继续裁切业务内容。
- [x] 任务管理业务滚动容器移除显式 `scrollbar-gutter` 占位，页面级改为原生 0 宽高滚动条 + overlay thumb；轨道和 corner 透明。
- [x] 任务管理竖向业务滚动容器补充上下羽化；看板横向容器和甘特双向容器不使用上下 mask，避免误伤横向内容。
- [x] 任务管理进度视图保持桌面左右布局，左项目卡更宽，右记录流更窄。
- [x] 任务管理看板和四象限任务卡改为陶土材质；列表标签对比度提高；甘特图空范围保留表格、表头、网格和轻量提示。
- [x] 数据统计分类图标替换为语义资产，并将旧下载 / 导出类图标写入禁止清单；active 图标使用浅色可见态。
- [x] 数据统计分类切换和时间段切换都改为独立滑动 thumb；日期按钮宽度固定，切换区间不再推动顶栏横向滚动。
- [x] 数据统计顶部控制收束为同一行；指标卡、图表卡和 summary band 尺度继续压缩，summary floor 保持 `object-fit: contain`。
- [x] 视觉 QA 脚本加严任务管理外弧 SVG、滚动条零占位、轨道透明、竖向羽化、统计图标非下载、日期宽度稳定和 summary band 高度检查。

### 10.2 验证结果

- [x] `git diff --check` 通过，仅有 CRLF 换行提示。
- [x] `npx vitest run src/assets/figma-greenhouse/figmaAssetManifest.test.ts src/pages/Statistics/StatisticsScene.test.tsx src/pages/task-manager/__tests__/TaskManagerScene.test.tsx src/pages/task-manager/__tests__/TaskManagerScrollContracts.test.tsx --reporter=verbose` 通过。
- [x] `node --check scripts/visual-qa/figma-greenhouse-parity.mjs` 通过。
- [x] `node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target task-manager --skip-exports` 通过，覆盖 `1180x860`、`1920x1080`、`2048x1216`。
- [x] `node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target statistics --skip-exports` 通过，覆盖 `1180x860`、`1920x1080`、`2048x1216`。
- [x] `npm run lint` 通过。
- [x] `npm run test` 通过。
- [x] `npm run build` 通过。
- [x] `npm run dev` 通过，确认 Vite 可服务 `http://127.0.0.1:5173`；提交后仍需再跑一次作为本轮最后启动验证。

### 10.3 本轮二次修复执行项

- [x] 修复数据统计顶部胶囊按钮阴影裁切，保持顶栏无横向滚动。
- [x] 修复任务管理左侧藤蔓可视层级和 workspace 内安全区，避免再次被左边界裁切。
- [x] 修复任务管理顶部视图切换按钮安全网格、右侧弧线让位、底线对齐和按钮垂直居中。
- [x] 为任务列表表头增加列宽拖拽 handle，补默认列宽、最小宽和最大宽合同。
- [x] 将筛选 Dropdown 改为受控 open 状态，补箭头旋转动效。
- [x] 扩展组件测试和视觉 QA，覆盖阴影未裁、藤蔓未裁、按钮不重叠、列宽拖拽和筛选箭头。

### 10.4 本轮三次修复执行项

- [ ] 顶部视图切换底线和右侧 top-line 改为同源 CSS 变量定位，视觉 QA 记录 signed delta 并阻断底线偏上。
- [ ] 筛选箭头 open 态从 `rotate(180deg)` 改为 `rotate(90deg)`，测试命名和断言同步改为“展开朝下”。
- [ ] 甘特图抽出默认范围和前后步长常量，默认范围改为昨天到今天后 30 天，新增 range 测试属性和 32 列合同。
- [ ] 列表表头移出 body 滚动容器，表头 viewport 只同步横向滚动，body 继续承担纵向滚动和羽化。
- [ ] 看板列头移除 `mq4ok10i-z94853y.svg`、`task-manager-material-header` 和相关 asset 标记，改为普通温室列头样式。
- [ ] 甘特容器和控制区补顶部安全距，视觉 QA 检查 controls top gap 不小于 10px。

### 10.5 本轮四次微调执行项

- [ ] 当前进度列默认宽度从过窄状态小幅加宽，仍保持比场景、优先级、状态等字段更紧凑。
- [ ] 顶部视图切换底边不再只与自绘 `.task-manager-figma-scene__top-line` 对齐，还必须与顶部控制带右侧视觉底线同一 y 坐标。
- [ ] 视觉 QA 增加 active 绿色底线到 view switch 外框底边的距离检查，阻断“外框对齐但选中下划线肉眼偏高”的偏差。

### 10.6 本轮五次重画执行项

- [x] 记录根因：旧实现把左侧 Figma SVG 背景描边和右侧 `.task-manager-figma-scene__top-line` 分离绘制，导致 DOM bottom 对齐但视觉描边仍错层。
- [x] 在任务管理 top-band 新增 `task-manager-top-boundary` 统一 SVG 边界层，由同一层绘制左侧切换槽外框、右侧外让位弧线和右侧标题栏长线。
- [x] 删除旧 `.task-manager-figma-scene__top-line` 运行结构，禁止再用独立横线和左侧背景 SVG 拼接。
- [x] 旧 `mq4ok10i-z94853y.svg` 只作为边界几何来源记录在统一边界层，不再作为可见描边 source of truth。
- [x] 更新组件测试和视觉 QA：检查统一边界层存在、旧 top-line 不存在，并用 SVG baseline 几何检查左侧底边与右侧长线误差不超过 1px。

### 10.7 顶部视图切换反复修复失败复盘

#### 根因结论

- 根因不是 `.task-manager-view-switch` 或 `.task-manager-figma-scene__top-line` 的 `top/bottom` 偏移值不准，而是绘制 source of truth 错误。
- 旧实现把左侧切换槽外框交给 `mq4ok10i-z94853y.svg` 背景图绘制，把右侧标题栏长线交给独立 `.task-manager-figma-scene__top-line` 绘制。
- 这会导致 DOM 矩形、CSS 变量、top-line 几何都可以“对齐”，但左侧 SVG 内部真实描边和右侧独立横线仍然不是同一条视觉基准线。
- 用户截图反复指出的“底边偏高”本质上是视觉描边错层，不是盒模型错位。

#### 前几次没有改对的失败链路

- 第一次方向错误：补视图切换底边、改右侧弧度、调 `top-line` 位置，只是在拼接两个独立绘制层，仍然没有统一边界。
- 第二次方向错误：给按钮网格增加右侧外弧安全区、修按钮等宽和垂直居中，解决了按钮压弧线问题，但没有解决底边同源问题。
- 第三次方向错误：引入 `--task-manager-top-boundary-y`，让 view switch DOM bottom 与 top-line top 对齐；这证明的是外层盒子对齐，不证明 SVG 内部 path 对齐。
- 第四次方向错误：继续调整 active 绿色下划线和进度列宽，把用户看到的外框错层误判成 indicator 偏高；active 下划线不是外框底边。
- 直到第五次才停止偏移量微调，改为统一 `task-manager-top-boundary` SVG/path 同时绘制左侧槽底边、右侧外让位弧线和右侧长线，问题才真正闭环。

#### 错误假设

- 错误假设 1：只要 `.task-manager-view-switch` 的 DOM bottom 与 `.task-manager-figma-scene__top-line` 的 top 相等，视觉边界就会连续。
- 错误假设 2：Figma SVG 背景图的外层矩形可以代表其内部真实描边位置。
- 错误假设 3：截图里的底边偏高可能来自 active indicator、按钮 padding 或局部 magic number。
- 错误假设 4：视觉 QA 检查元素存在、按钮不压弧线、signed delta 为 0，就足以证明边界还原正确。

#### 验证盲区

- QA 当时检查的是 DOM rect、CSS 变量和独立横线坐标，没有采集可见描边的真实 baseline。
- QA 没有区分“同 y 坐标的两个元素”与“同一个绘制源绘制出来的一条连续线”。
- QA 允许旧 `.task-manager-figma-scene__top-line` 作为拼接线继续存在，因此结构问题被几何数值掩盖。
- QA 没有把“连续边界必须统一绘制”作为硬性结构断言，只把它当成可通过偏移量修复的样式问题。

#### 最终有效修法

- 使用 `task-manager-top-boundary` 统一 SVG 边界层作为唯一可见边界 source of truth。
- 由同一个 SVG/path 绘制左侧切换槽外框、右侧外让位弧线和右侧标题栏长线。
- 旧 `mq4ok10i-z94853y.svg` 只保留为几何来源和 asset metadata，不再承担运行时最终可见底边。
- 删除旧 `.task-manager-figma-scene__top-line` 运行结构，避免以后再次退回独立横线拼接。
- 视觉 QA 改为检查统一边界层存在、旧 top-line 不存在、统一 SVG 内部 baseline delta 不超过 1px。

#### 后续强制 Gate

- 同一 UI 错层问题如果连续两次 CSS 偏移微调仍被用户截图指出，第三次前必须停止 magic number 路线，改查绘制层级、source of truth、父级裁切和真实像素基准。
- Figma SVG 内部描边不得用外层 DOM rect 代替验收；涉及描边对齐时，必须检查 path / stroke / screenshot 像素或统一绘制层。
- 设计稿中的连续边界、连体槽、外让位弧线不得拆成多个独立可见元素后靠 `top/bottom` 拼接。
- 任务管理顶部后续不得恢复 `.task-manager-figma-scene__top-line` 独立拼接线；如需调整 top-band，只能调整统一 `task-manager-top-boundary` 层和按钮安全网格。

## 11. 自检清单

- [x] 本计划没有占位项、模糊命令或不存在路径。
- [x] 每个用户编号问题都能对应到至少一个实施 Task。
- [x] 本计划没有要求改统计导出、任务数据、同步、lowdb 或正式弹窗内部视觉。
- [x] 所有 UI 改动都保留 Figma 运行时资产路径和现有业务边界。
- [x] 执行过程中如发现新的高拟真偏差，必须同步回填 Guardrails 台账。
