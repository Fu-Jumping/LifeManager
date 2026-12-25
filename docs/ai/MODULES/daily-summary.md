# DailySummary 模块

适用范围：修改每日总结、日记联动、明日计划、今日视图逻辑、日期切换与导出联动

最后更新时间：2026-11-28

> **温室拆除标注（2026-11-27）**：温室系统已整体拆除。`DailySummary` 的旧 garden 舞台分支（`layout='garden'`）与 `DailySummaryGardenScene`、`src/assets/daily-summary-garden/` 素材均已删除；App 挂载 `<DailySummary />` 不再传 layout，页面只保留纸面首页路径，首页 UI 由 `src/pages/home/*`（`HomeDailySummaryPage` 等）承载。下文第 3 节「数字花园舞台结构」为已拆除的历史结构，仅作历史记录；Hero 温室窗景、天气装饰、花盆等描述不再对应任何现存代码。

## 1. 模块角色

`DailySummary` 是聚合页，不是单一编辑器。常同时读取：

- tasks / taskOccurrences
- focusLogs
- habits / habitRecords
- journals
- sleep / diet / water
- aiMemoryCards（只做上下文摘要输入，不直接在该页编辑）

页面入口：

- `src/pages/DailySummary.tsx`

## 2. 当前关键职责

### 2.0 数字花园皮肤层

`DailySummary` 当前采用“数据容器 + 场景皮肤层”结构：

- 数据容器：仍在 `src/pages/DailySummary.tsx`
- 场景皮肤层：`src/pages/daily-summary/DailySummaryGardenScene.tsx`
- 视觉基线：固定拟真浅色材质，不再维护局部深色 tone 映射

关键约束：

- 只重构 `DailySummary` 内容区，不改 `App.tsx` 全局壳层
- 外部行为接口不变：日期切换、AI 入口、导出、日记保存、任务/习惯/专注命令边界不变
- `.figma/` 仅作设计参考，不允许运行时代码直接引用；上线素材需复制到 `src/assets/daily-summary-garden/*`
- Electron 当前 `BrowserWindow.minWidth = 1180`、`minHeight = 860`，DailySummary 按这个桌面下限锁定六卡四列舞台，不再在该宽度段切成两列或单列，也不再允许低高度把舞台压到失真区间

### 2.1 三态日期视图与逻辑日期

当前统一为三态：`today`、`yesterday`、`past`（UI 文案为 `今日 / 昨日 / 自选`）。

关键点：

- 三态胶囊滑块统一定位，不再使用 `Segmented + 额外按钮` 拼接
- `past` 选项内置日期选择能力
- 首屏后切日期不再触发整页 loading

高频关键词：

- `viewMode`
- `pastDate`
- `currentDate`
- `daily-summary-date-slider`

### 2.2 日记保存链路

仍通过 `journalLibrary` 命令边界保存，不直接整块覆写 `journals`：

- `src/services/journalLibrary.ts`
- `window.journalLibraryAPI.upsertEntry`

### 2.3 今日缺失日记的局部补建

当 `viewMode === 'today'` 且当日日记缺失时，仅做局部补建并异步持久化，不重置全页。

### 2.4 明日计划与任务联动

`tomorrowPlan` 已从主界面草稿输入里淡出，页面以任务计划为主。

相关入口：

- `src/pages/DailySummary.TomorrowPlanSync.test.tsx`
- `src/components/TomorrowPlanningModal.*.test.tsx`

### 2.5 页面滚动与导出联动

- 全站滚动条已统一收敛为 `src/components/GlobalOverlayScrollbars.tsx` + `src/styles/overlay-scrollbars.css` 的零宽度悬浮自动隐藏滑条（彻底消除非全屏宽度下背景叶影图右侧白缝）。
- 桌面端 2/3 列下锁定 `DailySummary` 视口高度（`isPageScrollPage = false`），不再随列表增多而整页加长；极窄单列（`data-column-count='1'`）或超矮视口（`max-height: 580px`）保留舞台级滚动保底。
- 易长内容区域启用内部滚动与平滑上下边缘羽化（`src/hooks/useScrollEdgeFade.ts` + `.lm-scroll-fade-y`）：
  - `journal` 编辑/预览区（移除旧硬编码 `min-height: 440px`）
  - `goals` 目标计划列表
  - `habits` 习惯打卡列表
- 顶栏已移除与周历入口重复的「本周总结」，新增「导出总结图」按钮（`home-export-summary-image`，复用现有导出流程，日记卡隐藏时同样可导出）；日记卡内「更多 → 导出图片」保留兼容。
- 导出图数据由 `buildDailySummaryExportData` 统一组织
- 当前导出图采用 `.figma/35_508` 的独立 botanical long poster：运行时根宽固定 `1600px`，高度必须由内容撑开，截图时读取 `scrollHeight/windowHeight`
- 该导出长图只影响 `DailySummaryExport` 与导出捕获宿主，不得反向改应用内 `DailySummaryGardenScene` 六卡舞台
- `DailySummaryExport` 当前信息结构：
  - 睡眠 / 饮食作为独立健康行，不参与主内容列平衡。
  - 专注区在主内容之前：`时段分布` 左侧宽卡，`专注分布` 右侧窄卡；`专注记录` 不再渲染单独图例 chips，只保留带时段和时长的记录列表，并以两列排版承载。
  - 主内容列初始规则固定为左列 `待办清单 / 习惯打卡 / 项目进度 / 明日计划`，右列 `今日记录`；当右列较短时，只从左列底部开始按估算高度移动卡片到右列。
  - `今日记录` 导出使用静态 Markdown 渲染，不能复用可交互编辑器，也不能退回纯文本输出。
  - 导出页脚显示 `LifeManager` 和中文 `导出时间 YYYY-MM-DD HH:mm`，不显示英文 `Generated on`。

### 2.6 DailySummary 到 AI 的上下文摘要

页面顶部 AI 入口仍然只传一个 `contextSummary` 字符串，但当前会在 `src/pages/DailySummary.tsx` 内先把多模块信息压成稳定摘要，重点包括：

- 睡眠：
  - `bedTime / wakeTime / duration / quality`
  - 睡眠标签
  - 入睡耗时
  - 夜醒次数
  - 起床精力
  - 最多 2 段午睡摘要
- 饮食：
  - 餐数
  - 最多 3 条重点餐次
  - 每条重点餐次用 `餐次 + 名称` 表达
  - 按需补 `feeling / tags / cost`

当前设计目标：

- 让 AI 更容易把睡眠和饮食细节拆进 `sleepCandidate / dietCandidates`
- 不把长 memo、图片信息、自由文本噪声重新灌回 prompt

## 3. 数字花园舞台结构（历史记录，2026-11-27 已拆除）

> **已拆除标注**：本节描述的 garden 舞台（含 Hero 温室窗景、天气装饰、六卡花园舞台）已随温室拆除整体删除；当前每日总结首页为纸面布局，入口在 `src/pages/home/HomeDailySummaryPage.tsx` 与 `src/pages/home/*`。以下内容仅作历史结构记录，不得据此恢复。

### 3.1 Hero 区（历史结构，已拆除）

历史 Hero 区承担顶部信息与操作总入口，包含：

- 问候语主标题
- 问候语副标题
- 每日金句
- 日期与统计条
- `今日 / 昨日 / 自选` 三态胶囊
- AI 助手入口
- 日记库入口
- 导出图片按钮
- 温室窗景与天气装饰素材（已拆除）

历史实现细节（已拆除）：

- 顶部窗景作为右锚 `scenic block`
- 右侧花盆、木架、玻璃罩可见性优先
- Hero 下半区承载金句与日期统计条
- 金句保持水平阅读
- 六卡舞台与 Hero 之间只保留小间距

### 3.2 主舞台卡槽

首屏主舞台固定使用四个语义列、六个业务卡：

- 第 1 列：`sleep` 小卡 + `focus` 主卡
- 第 2 列：`diet` 小卡 + `journal` 主卡
- 第 3 列：`goals` 高卡
- 第 4 列：`tomorrow` 高卡

其中：

- `sleep` 显示昨夜睡眠时长、质量、入睡/起床时间和最多 2 个标签；无记录时给出 `记录睡眠` 入口
- `diet` 显示今日饮食与饮水摘要；饮水无记录时显示 `暂无记录`
- `goals` 持续承载 `待办清单 + 项目进度 + 习惯打卡`
- `journal` 必须以素材外框作为真正板块边界，不能只是把外框图塞进普通卡片内部

当前评审版材质分工：

- 六张一级业务卡统一遵循 `.figma/14_122` 的浅色半透明双层细边框外壳：外层约 `16px` 圆角、内层约 `12px` 圆角、`#fdfcf7cc` 背景、`#d9dfc8` 细边框、轻微 `blur(2px)`
- 一级外壳不再使用旧“木框 + 玻璃窗框”体系，也不使用 AntD `Card` 替代；AntD 只用于按钮、Tooltip、Tag、Progress 等标准交互控件
- `sleep / diet`：轻量摘要小卡，默认不挂外置藤蔓，避免遮挡信息
- `goals`：保留当前内部层级，二级 `section` 继续是玻璃托盘，具体任务 / 习惯等三级条目继续是陶土内容块
- `tomorrow`：具体计划条目继续按三级陶土内容块处理
- `journal`：编辑器内部玻璃承载层继续保留，不被一级卡片外壳重刷

### 3.3 补位规则

显示开关继续读取 `settings.dailySummary.sections.*`。

布局补位规则见 `buildDailySummaryGardenLayout`，当前约定：

- 主舞台按 `columns` 输出，而不是旧 `primary/secondary` 数组
- 全量可见时固定为 `sleep/focus`、`diet/journal`、`goals`、`tomorrow` 四列
- `sleep` 读取 `settings.dailySummary.sections.sleep`
- `diet` 读取 `settings.dailySummary.sections.diet`，并同时承载饮食与饮水摘要，不新增独立 `water` 设置项
- `goals` 由 `tasks || projectProgress || habits` 决定是否显示
- 隐藏任意卡片后过滤空列并自动补位；同列只剩一张卡时使用 `fill`，避免小卡悬空

### 3.4 响应式规则

- 当前桌面端按 `minWidth = 1180`、`minHeight = 860` 的软件窗口约束设计，四个语义列在该宽度段保持固定横向一排
- 响应式调整主要体现在 Hero 高度、间距、素材缩放和卡内内容密度，不再把四主卡改成竖向堆叠
- 若高度不足，优先压缩 Hero 并让局部长列表内部滚动，而不是让整页继续向下拉长
- 舞台底图必须横向优先铺满；不能再使用会在低高度下两侧露白的 `contain` 式策略
- 舞台底部当前拆成“石墙层 + 草地前景层”的视觉分工，石墙和草地都要稳定锚定在主界面底部
- 每个可见纵向列的最下方卡片底边需响应式贴近背景石墙上沿；当前实现继续保留运行时 `garden-ground.png`，不直接使用 Figma 横向背景

### 3.5 局部视觉规则

DailySummary 页面固定使用拟真浅色材质，不参与全局强调色背景切换或暗色外观切换。

说明：

- 背景贴图、木框、玻璃、陶土等材质以固定浅色场景为基线
- 少量交互强调态可以继续读取 `--color-primary`
- 不再通过专用 DOM tone 属性或局部 resolver 输出深色变量分支

## 4. 高频修改入口

### 4.1 改日期切换、默认视图、无闪屏切换

先看：

- `src/pages/DailySummary.tsx`
- `src/pages/DailySummary.PastButton.test.tsx`

### 4.2 改日记保存、模板、显示到日记库

先看：

- `src/pages/DailySummary.tsx`
- `src/services/journalLibrary.ts`
- `electron/journalLibrary.ts`

### 4.3 改花园舞台结构、装饰素材、补位逻辑

先看：

- `src/pages/DailySummary.tsx`
- `src/pages/daily-summary/DailySummaryGardenScene.tsx`
- `src/pages/daily-summary/DailySummaryGardenScene.css`

### 4.4 改 AI 上下文入口与来源状态恢复

先看：

- `src/pages/DailySummary.tsx`
- `src/shared/ai/entryContextSummary.ts`
- `src/shared/ai/entrySourceUi.ts`

### 4.5 改导出图字段映射

先看：

- `src/components/DailySummaryExport.tsx`
- `src/components/DailySummaryExport.css`
- `src/utils/dailySummaryExport.ts`
- `src/utils/exportRender.ts`

注意：

- `DailySummary.tsx` 与 `Statistics/index.tsx` 的 daily hidden export host 宽度应保持 `1600`
- daily export 捕获必须继续使用内容驱动高度，不要恢复 `800px` 旧图或固定高度
- 修改 `DailySummaryExport` 时必须同步检查原竖图背景 `ExportedImageBackground.png`、顶端贴图 `mpjtpwxv-l35etev.svg`、底端贴图 `mpjtpwxv-y0abchs.png`、专注区一行两卡、两列专注记录、Markdown 今日记录、页脚 `LifeManager + 导出时间` 这些合同。

## 5. 高频测试入口

- `src/pages/DailySummary.PastButton.test.tsx`
- `src/pages/DailySummary.JournalLibrary.test.tsx`
- `src/pages/DailySummary.TomorrowPlanSync.test.tsx`
- `src/pages/DailySummary.SupplementaryButton.test.tsx`
- `src/pages/DailySummary.DayStartDefaultView.test.tsx`

## 6. 搜索关键词

- `daily-summary-date-slider`
- `viewMode`
- `pastDate`
- `journalLibraryAPI.upsertEntry`
- `useTransientScrollbar`
- `buildDailySummaryAIContextSummary`
- `DailySummaryGardenScene`
- `buildDailySummaryGardenLayout`
