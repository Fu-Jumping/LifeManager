# 健康记录浮层卡片与用户选项连续滚动修复计划

## 目标与范围

- 用户使用角度：健康记录睡眠/饮食两个子页面不再像被一张大底板包住，子卡片直接浮在共享温室背景上，并且卡片底边仍与石墙区域对齐；饮食常吃列表标题栏稳定、输入框材质不重复；用户选项弹窗可以从基础设置连续滚动到关于与版本，同时侧栏高亮随滚动同步。
- 产品经理设计角度：本轮只调整健康页视觉结构、范围切换控件样式、饮食局部卡片细节和用户选项弹窗信息浏览方式；不修改 lowdb schema、同步合同、`commands/wellness`、`commands/settings`、AI 页面能力或设置字段含义。

## 架构取舍与 Source of Truth

- 健康页外层 `HealthRecordScene` 继续作为 full-bleed scenic 页面与 App 共享温室背景的合同源，保留 `data-background-source="app-shared-greenhouse"`、`data-background-asset="daily-summary-garden/garden-ground.png"` 与健康局部材质资产字段。
- 去除“大卡片”的方式选择 CSS 结构收口：`health-record-figma-scene__workspace` 保留尺寸、对齐和网格职责，但取消可见玻璃底板、内描边、阴影和局部整面材质；子卡片继续使用 `health-record-glass-panel` 自身材质。
- 健康页双选滑动按钮不改状态来源，复用 `HealthRecordRangeSwitch`，视觉参数对齐数据统计页 `statistics-range-tabs` 的绿色滑块、玻璃轨道、hover/active/focus 和 reduced-motion 合同。
- 用户选项弹窗从 AntD `Tabs` 的互斥内容改为自维护“侧栏导航 + 单一内容滚动容器”。`activeTab` 仍是侧栏当前分区 source of truth，点击侧栏滚动到对应分区；滚动时根据右侧分区位置更新 `activeTab`。保存仍由同一个外层 `Form` 和 `handleSave` 处理。
- 懒加载设置分区不再依赖 `destroyOnHidden` 页签隐藏，而是随弹窗打开渲染在连续流中；显示、专注、AI、数据、关于分区继续通过现有 lazy 组件和 `Suspense` 保持模块边界。

## 涉及文件

- `src/pages/HealthRecord/components/HealthRecordScene.tsx`：给 workspace 增加无大底板合同属性；必要时保留局部材质数据，不改变 props。
- `src/pages/HealthRecord/HealthRecordScene.css`：取消 workspace 可见底板；调整 stage 高度、子卡片底部贴石墙；对齐滑动按钮样式；修正常吃标题栏、输入框材质、CSV 导入贴图层级。
- `src/pages/HealthRecord/components/HealthRecordRangeSwitch.tsx`：必要时补充键盘和 data 合同，不改变对外使用方式。
- `src/pages/DietRecord/components/DietQuickEntryCard.tsx`：给“这顿吃了什么”输入框增加局部 class 或取消会造成双层材质的包裹样式。
- `src/pages/DietRecord/components/DietFavoritesPanel.tsx`：给常吃标题和列表稳定布局增加 class 或 data-testid。
- `src/components/UserOptionsModalContent.tsx`：将互斥 Tabs 改为连续滚动结构、侧栏按钮、分区锚点、滚动同步和点击跳转。
- `src/index.css`：更新用户选项连续滚动布局、固定侧栏样式、右侧滚动区和移动端降级样式。
- `src/pages/HealthRecord/*.test.tsx`、`src/pages/DietRecord/components/*.test.tsx`、`src/components/UserOptionsModal*.test.tsx`：补充结构和交互回归。
- `scripts/visual-qa/figma-greenhouse-parity.mjs`：更新健康页视觉合同，必要时增加 workspace 透明、卡片底边、范围切换样式和用户选项不纳入本脚本的说明。
- `docs/ai/GUARDRAILS.md`：回填用户关于健康页去底板、设置弹窗连续滚动的关键偏好与防复犯记录。

## 原子步骤

1. 健康页外层去底板：保留 workspace 的布局、宽度、石墙 bottom offset 与外层 overflow 边界，移除可见背景、边框、阴影、内层伪元素；给测试增加 `data-workspace-surface="transparent-layout"` 或等价合同。
2. 卡片贴石墙：调整 `health-record-figma-scene__workspace`、`stage`、睡眠/饮食布局高度与 gap，让子卡片所在列高度填满到 workspace 底边；保留页面根、scene、hero、stage 不成为业务滚动容器。
3. 健康滑动按钮样式：将 `health-record-section-switch` 和 `health-record-range-switch` 的轨道/滑块改为统计页同源绿色玻璃样式，保留 aria、tab/radio 语义和 reduced-motion。
4. 睡眠 CSV 贴图层级：调整导入卡右下/左下装饰的 z-index、bottom 和 button margin，使装饰压在“确认导入”按钮上边但不遮挡文字和点击区域。
5. 常吃列表标题栏：给 `DietFavoritesPanel` 头部设固定高度、紧凑 padding、稳定 title/extra 区，列表高度只由 body 滚动区变化，不推动标题栏。
6. 饮食输入框双层材质：定位“这顿吃了什么”输入框的 AntD 外层与局部覆盖，取消重复背景或给该项 class 做单层透明输入材质。
7. 用户选项连续滚动：抽出设置分区元数据，渲染固定侧栏按钮和单一 `user-options-greenhouse__page-scroll`；每个分区使用 `data-user-options-section` 和 ref。
8. 侧栏同步：点击侧栏时平滑滚动到分区，并在滚动时根据容器内 section 的 top 位置更新 active；加 `scrollLock` 或短延迟避免点击跳转途中被滚动监听抖动；reduced-motion 下使用即时滚动。
9. 测试更新：先补结构合同，再补交互测试；保留既有保存、AI key、导出路径、清数据等行为测试。
10. 视觉 QA 与收尾：跑健康定向测试、用户选项定向测试、TypeScript、lint、build、健康视觉 QA，最后运行 `npm run dev`。

## 测试与验证命令

```powershell
npx vitest run src/pages/HealthRecord/HealthRecordScene.test.tsx src/pages/HealthRecord/components/SleepHealthSection.layout.test.tsx src/pages/HealthRecord/components/DietHealthSection.layout.test.tsx src/pages/DietRecord/components/DietQuickEntryCard.test.tsx src/pages/DietRecord/components/DietFavoritesPanel.test.tsx src/components/UserOptionsModal.aiSettings.test.tsx src/components/UserOptionsModal.closeAction.test.tsx src/components/UserOptionsModal.dailySummarySections.test.tsx --reporter=verbose
npx tsc --noEmit --project tsconfig.app.json
npm run lint
npm run build
$env:LM_RENDERER_ONLY='1'
npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-sleep --skip-exports
node scripts/visual-qa/figma-greenhouse-parity.mjs --base-url http://127.0.0.1:5180 --target health-diet --skip-exports
npm run dev
```

## 提交切片

- 一个完整提交：`fix: 优化健康记录卡片布局与设置滚动`。
- 提交正文使用中文无序列表记录健康页去底板与卡片对齐、饮食局部细节、用户选项连续滚动、验证结果和剩余风险。

## 验收清单

- 健康页睡眠/饮食没有包住所有子卡片的大玻璃底板，子卡片直接位于共享温室背景上。
- 睡眠/饮食子卡片底边与石墙区域对齐，外层不出现业务滚动。
- 常吃列表标题栏高度紧凑且固定，列表增长只滚动内容区。
- “这顿吃了什么”输入框只有一层温室材质，没有内外两层白底或玻璃底叠套。
- 健康页两个滑动按钮体系视觉接近数据统计页顶部滑动按钮，滑块移动动画正常，reduced-motion 可关闭动画。
- 睡眠 CSV 导入卡左右下贴图位于导入按钮上边，不盖住按钮文字和点击区域。
- 用户选项弹窗支持连续滚动浏览全部功能分区，侧栏高亮随滚动同步，点击侧栏仍可跳转。
- 中文文案无乱码；设置保存、健康记录写入、AI 设置和数据设置行为不回退。
