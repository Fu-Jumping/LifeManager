# 滑动互斥按钮后续开发记录

日期：2026-08-20

本文档记录本轮排查后暂不实现、留作后续开发的两条优化事项，避免后续重复评估。

## 1. 统一统计页手写胶囊与共享组件

- 现状：
  - 数据统计页顶部 `statistics-range-tabs` 与 `statistics-category-nav` 是手写的“滑动 thumb + 玻璃胶囊”样式。
  - 项目已有共享组件 `src/components/GreenhouseSegmentedControl.tsx`，样式几乎相同。
- 后续目标：
  - 将统计页两处手写实现收敛到 `GreenhouseSegmentedControl`，减少重复 CSS 和后续维护成本。
- 涉及文件（预估）：
  - `src/pages/Statistics/StatisticsScene.tsx`
  - `src/pages/Statistics/StatisticsScene.css`
  - `src/components/GreenhouseSegmentedControl.tsx` / `.css`
- 约束：
  - 统计页是 Figma 高拟真页面，替换时不能破坏 `statistics-figma-scene` 的视觉合同。
  - 分类导航带图标，需确认共享组件能完整承载图标与 Tooltip 语义。
  - 保持统计页现有测试与视觉 QA 通过。

## 2. 为 GreenhouseSegmentedControl 补充 disabled 支持

- 现状：
  - `GreenhouseSegmentedControl` 目前没有 `disabled` 能力。
  - 任务管理筛选面板、专注内容选择器等带禁用态的互斥按钮暂时无法直接替换。
- 后续目标：
  - 为共享组件增加 `disabled` 支持，至少支持整体禁用；如需要可再支持单选项禁用。
  - 替换 `src/pages/task-manager/components/TaskManagerFilterPanel.tsx` 与 `src/pages/focus-timer/FocusContentPicker.tsx` 时使用该能力。
- 涉及文件（预估）：
  - `src/components/GreenhouseSegmentedControl.tsx`
  - `src/components/GreenhouseSegmentedControl.css`
  - 上述两个使用方
- 约束：
  - 禁用态需要保留可访问性语义（`disabled` / `aria-disabled`），不能只靠 CSS 屏蔽点击。
  - 需同步补充组件测试。
