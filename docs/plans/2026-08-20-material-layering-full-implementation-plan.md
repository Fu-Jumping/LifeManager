# 界面材质分层全面实施计划

日期：2026-08-20

## 目标

按 `docs/product/material-layering-spec.md` 把主界面、控制带、浮层、按钮和剩余互斥控件全部统一到同一套材质语言，并保护用户已确认的滑动互斥按钮与主操作按钮基线。

## 范围

### 本次做

- 统一材质变量，建立 L0-L4 通用 token。
- 主界面内容面统一到 L1 浅纸感/轻玻璃。
- 顶部控制带、工具栏统一到 L2 中等玻璃。
- 弹窗、抽屉、浮层继续使用 L3 强玻璃，并接入统一 token。
- 瞬时反馈统一到 L4，水纹不常驻、不抢点击。
- 完成次操作、危险、图标、编辑器按钮统一。
- 给 `GreenhouseSegmentedControl` 增加 `disabled` 支持。
- 替换任务管理筛选、专注内容选择的旧 Radio.Button。
- 统计页手写滑动胶囊收敛到 `GreenhouseSegmentedControl`。

### 本次不做

- 不重绘页面信息架构。
- 不改数据流、命令、同步边界。
- 不把主内容面改成弹窗式强玻璃。
- 不把弹窗退化成普通白卡。
- 不改变已确认的滑动互斥按钮与主操作按钮观感基线。

## 架构取舍

- 材质以 CSS 变量统一，不新增运行时组件依赖。
- 按钮继续优先使用 AntD Button，通过统一 class 和 token 覆盖，不新造一套组件。
- 分段控件统一使用 `GreenhouseSegmentedControl`，统计页手写实现删除重复 CSS。
- 特殊场景保留独立材质，只统一圆角、反馈和禁用态。

## 涉及文件

### 核心 token

- `src/styles/greenhouse.css`
- `src/index.css`

### 主界面材质

- `src/pages/daily-summary/DailySummaryGardenScene.css`
- `src/pages/task-manager/TaskManagerScene.css`
- `src/pages/focus-timer/FocusTimerGardenScene.css`
- `src/pages/Statistics/StatisticsScene.css`
- `src/styles/greenhouse.css`（日历）
- `src/pages/Notes/notes.css`
- `src/pages/HealthRecord/HealthRecordScene.css`
- `src/pages/ProjectCompanion/ProjectCompanion.css`
- `src/pages/HabitTracker/HabitTrackerScene.css`
- `src/pages/CountdownTimer/CountdownTimerScene.css`

### 浮层

- `src/components/greenhouse-modal/GreenhouseModal.css`

### 按钮

- 上述页面 CSS
- `src/components/ProgressTaskItem.css`
- `src/index.css`

### 分段控件

- `src/components/GreenhouseSegmentedControl.tsx`
- `src/components/GreenhouseSegmentedControl.css`
- `src/pages/task-manager/components/TaskManagerFilterPanel.tsx`
- `src/pages/focus-timer/FocusContentPicker.tsx`
- `src/pages/Statistics/StatisticsScene.tsx`
- `src/pages/Statistics/StatisticsScene.css`

### 测试

- `src/components/GreenhouseSegmentedControl.test.tsx`（新增 disabled 测试）
- 受角色变化影响的既有测试
- 视觉合同相关测试

## 原子步骤

1. 写本文档并确认保护项。
2. 在 `greenhouse.css` 建立 `--lm-material-*` token。
3. 在 `index.css` 建立按钮和反馈 token。
4. 给 `GreenhouseSegmentedControl` 增加 `disabled` 支持与测试。
5. 统一 L2 控制带/工具栏：先改任务管理、统计、日历、健康、笔记、每日总结。
6. 统一 L1 主内容面：逐页移除过量凝露，保持轻玻璃/纸感。
7. 统一 L3 浮层：让 GreenhouseModal 和 floating panels 使用同一组 token。
8. 统一次操作按钮、危险按钮、图标按钮、编辑器工具栏按钮。
9. 替换任务管理筛选和专注内容选择为 `GreenhouseSegmentedControl`。
10. 统计页手写胶囊收敛到 `GreenhouseSegmentedControl`。
11. 运行定向测试，修正 DOM 角色与视觉合同断言。
12. 运行 `npm run lint`、`npx tsc -b`、`npx vite build`。
13. 最后运行 `npm run dev`。

## 验收清单

- [ ] L0-L4 token 已建立且被主要页面引用。
- [ ] 主内容面没有过量水雾和凝露。
- [ ] 顶部控制带和工具栏是中等玻璃且文字可读。
- [ ] 浮层停稳后仍可轻微透出后方内容。
- [ ] 水纹只在交互反馈时出现，装饰层不抢点击。
- [ ] 次操作、危险、图标、编辑器按钮统一。
- [ ] GreenhouseSegmentedControl 支持 disabled。
- [ ] 任务筛选和专注内容选择不再使用旧 Radio.Button。
- [ ] 统计页不再保留手写滑动胶囊 CSS。
- [ ] 已确认的滑动互斥按钮和主操作按钮观感不回退。
- [ ] lint、tsc、vite build、dev 通过。

## 实施完成记录

- [x] 已建立 `--lm-material-*`、`--lm-primary-action-*`、`--lm-action-*` 统一 token。
- [x] 已为 GreenhouseSegmentedControl 增加 disabled 支持并补充测试。
- [x] 已替换任务管理筛选和专注内容选择的旧 Radio.Button。
- [x] 已把统计页手写滑动胶囊收敛到 GreenhouseSegmentedControl。
- [x] 已统一主操作、次操作、危险、纯图标按钮的全局基线样式。
- [x] 主要页面玻璃变量已接入统一材质 token。
- [x] 已保护用户确认的滑动互斥按钮与主操作按钮基线。
- [x] 已完成 lint、tsc、vite build 和 npm run dev 验证。

## 遗留项补充

本轮实际完成的是 L0-L4 基础设施、L2 控制带/工具栏、按钮体系和分段控件统一；L1 主内容卡片的逐卡重绘尚未完成。

仍未迁移到统一 token 的典型卡片：

- Statistics：指标卡、图表卡、明细卡、进度 KPI
- TaskManager：任务卡、看板/四象限单元、日历任务块、甘特条、进度卡
- DailySummary：睡眠/饮食/专注/日记/目标/明日计划六卡的内层材质
- HealthRecord：睡眠/饮食主卡、饮水卡
- HabitTracker / CountdownTimer：习惯卡、倒计时记录卡
- Notes / JournalLibrary：文件行、编辑器内容块
- ProjectCompanion：项目进度卡与记录流
- UserOptions / AI：设置分区卡与候选卡

后续应按页面逐个完成 L1 卡片迁移，再宣称全量完成。
