# DailySummary 模块

适用范围：修改每日总结、日记联动、明日计划、今日视图逻辑、日期切换与导出联动

最后更新时间：2026-05-13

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
- 布局补位规则：`src/pages/daily-summary/gardenLayout.ts`
- 浅深两态映射：`src/pages/daily-summary/gardenTheme.ts`

关键约束：

- 只重构 `DailySummary` 内容区，不改 `App.tsx` 全局壳层
- 外部行为接口不变：日期切换、AI 入口、导出、日记保存、任务/习惯/专注命令边界不变
- `.figma/` 仅作设计参考，不允许运行时代码直接引用；上线素材需复制到 `src/assets/daily-summary-garden/*`
- Electron 当前 `BrowserWindow.minWidth = 1180`、`minHeight = 860`，DailySummary 按这个桌面下限锁定四主卡始终横向一排，不再在该宽度段切成两列或单列，也不再允许低高度把舞台压到失真区间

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

- 页面主滚动区接入 transient scrollbar
- 当前桌面皮肤优先保证整页不继续向下滚；Hero 和四主卡在内容区内一次排完
- 允许内部滚动的区域主要是：
  - `journal` 编辑区
  - `goals` 长列表
  - `tomorrow` 长列表
  - `focus` 记录列表
- 导出图数据由 `buildDailySummaryExportData` 统一组织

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

## 3. 数字花园舞台结构

### 3.1 Hero 区

Hero 区承担顶部信息与操作总入口，包含：

- 问候语主标题
- 问候语副标题
- 每日金句
- 日期与统计条
- `今日 / 昨日 / 自选` 三态胶囊
- AI 助手入口
- 日记库入口
- 导出图片按钮
- 温室窗景与天气装饰素材
- `sleep` 开关对应的睡眠摘要胶囊

当前 Hero 已压缩为更低的横幅比例，但不能压到窗景主体失真；职责是总览和入口，不再占用过多首屏高度。

当前实现细节：

- 顶部窗景不再整张图塞满 Hero，而是作为右锚 `scenic block`
- 右侧花盆、木架、玻璃罩可见性优先，避免低高度下被算法性吞掉
- Hero 下半区继续承载金句与日期统计条，避免文字压到窗景主体上
- 金句保持水平阅读，不再额外做旋转/斜体拟物处理
- 四主卡与 Hero 之间只保留小间距，首屏关系是“横幅之下紧接主舞台”，而不是把卡片整块压到页底

### 3.2 主舞台卡槽

首屏主舞台固定使用四个语义卡槽：

- `focus`
- `journal`
- `goals`
- `tomorrow`

其中：

- `goals` 持续承载 `待办清单 + 项目进度 + 习惯打卡`
- `diet / water` 的舞台内嵌摘要当前已临时下线，不在该页显示独立微模块
- `journal` 必须以素材外框作为真正板块边界，不能只是把外框图塞进普通卡片内部

当前评审版材质分工：

- `focus`：木框纸衬
- `goals`：外层木框 + 玻璃温室感，内层 section / 任务条目 / 习惯条目继续走陶土内容块，是当前三材质混合实验卡；其中木头只负责外圈框体，中间窗面必须保持透明/玻璃感，不能再做成木质内衬
- `tomorrow`：玻璃温室
- `journal`：继续保留 Figma 外框对照组

### 3.3 补位规则

显示开关继续读取 `settings.dailySummary.sections.*`。

布局补位规则见 `buildDailySummaryGardenLayout`，当前约定：

- 主舞台只保留四个语义卡：`focus`、`journal`、`goals`、`tomorrow`
- `sleep` 不再落成第二排卡，而是以内嵌 Hero 睡眠胶囊保留
- `diet / water` 当前临时不在该页展示，但数据和 AI 上下文摘要仍保留

### 3.4 响应式规则

- 当前桌面端按 `minWidth = 1180`、`minHeight = 860` 的软件窗口约束设计，四主卡在该宽度段保持固定横向一排
- 响应式调整主要体现在 Hero 高度、间距、素材缩放和卡内内容密度，不再把四主卡改成竖向堆叠
- 若高度不足，优先压缩 Hero 并让局部长列表内部滚动，而不是让整页继续向下拉长
- 舞台底图必须横向优先铺满；不能再使用会在低高度下两侧露白的 `contain` 式策略
- 舞台底部当前拆成“石墙层 + 草地前景层”的视觉分工，石墙和草地都要稳定锚定在主界面底部

### 3.5 局部主题规则

DailySummary 页面不再跟随全局多配色体系做完整映射，只保留局部两态：

- `soil` => `dark`
- 其余已解析主题 => `light`

说明：

- 这是 DailySummary 局部视觉变量策略，不影响其它页面继续沿用原主题体系
- 深浅态变量定义放在 `DailySummaryGardenScene.css`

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
- `src/pages/daily-summary/gardenLayout.ts`
- `src/pages/daily-summary/gardenTheme.ts`

### 4.4 改 AI 上下文入口与来源状态恢复

先看：

- `src/pages/DailySummary.tsx`
- `src/shared/ai/entryContextSummary.ts`
- `src/shared/ai/entrySourceUi.ts`

### 4.5 改导出图字段映射

先看：

- `src/components/DailySummaryExport.tsx`
- `src/utils/dailySummaryExport.ts`
- `src/utils/exportRender.ts`

## 5. 高频测试入口

- `src/pages/DailySummary.PastButton.test.tsx`
- `src/pages/DailySummary.JournalLibrary.test.tsx`
- `src/pages/DailySummary.GardenLayout.test.tsx`
- `src/pages/DailySummary.TomorrowPlanSync.test.tsx`
- `src/pages/DailySummary.SupplementaryButton.test.tsx`
- `src/pages/DailySummary.DayStartDefaultView.test.tsx`
- `src/pages/daily-summary/gardenLayout.test.ts`
- `src/pages/daily-summary/gardenTheme.test.ts`

## 6. 搜索关键词

- `daily-summary-date-slider`
- `viewMode`
- `pastDate`
- `journalLibraryAPI.upsertEntry`
- `useTransientScrollbar`
- `buildDailySummaryAIContextSummary`
- `DailySummaryGardenScene`
- `buildDailySummaryGardenLayout`
- `resolveDailySummaryGardenTone`
