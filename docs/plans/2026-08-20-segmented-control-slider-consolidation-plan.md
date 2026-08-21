# 统一滑动互斥按钮样式实施计划

日期：2026-08-20

## 目标与范围

把项目中适合使用“滑动 thumb + 玻璃胶囊”互斥按钮的位置统一到 `GreenhouseSegmentedControl` 风格，同时保留弹窗/表单原有的玻璃与水雾质感。

### 本次修改范围

- 任务管理日历月/年切换
- 专注页设置面板中的互斥选项
- 弹窗/表单中的互斥选项（任务、进度、习惯、设置、饮食、课程等）
- 若遇到带禁用态且共享组件尚不支持的位置，本轮不替换，记录到后续开发文档

### 明确不做

- 任务管理顶部视图切换 `TaskManagerViewSwitch`
- 专注页“今日目标”Tab `FocusGoalCard`
- 统计页进度统计筛选 `ProgressStatistics`
- 不建议强行套用的位置：
  - AI 候选卡纵向单选
  - 用户选项左侧纵向分区导航
  - 编辑器“编辑/预览”切换
  - Ant Design `Tabs` 内容页签

## 架构取舍

- 复用已有 `GreenhouseSegmentedControl` 作为视觉基准，不新造一套样式。
- 对弹窗内部场景，通过 `GreenhouseModal.css` 增加作用域样式，让控件继承弹窗玻璃、水雾、细颗粒和边缘高光变量。
- 不为本次需求给共享组件补 `disabled` 支持；该能力作为后续开发项记录在 `docs/plans/2026-08-20-segmented-control-followups.md`。

## 涉及文件与职责

### 组件与页面改动

- `src/pages/task-manager/components/TaskManagerCalendarView.tsx`：月/年切换改用 `GreenhouseSegmentedControl`
- `src/pages/focus-timer/FocusTimerAudioPanel.tsx`：播放模式切换
- `src/pages/focus-timer/FocusTimerBackgroundPanel.tsx`：背景切换模式
- `src/pages/focus-timer/FocusTimerDisplayPanel.tsx`：显示内容、时钟制式、时间字号、悬浮窗版式
- `src/components/TaskEditModal.tsx`：全天任务/指定时间
- `src/components/TaskDateConfigModal.tsx`：日期模式、进度单位
- `src/components/ProgressTaskItem.tsx`：补录绝对/增量
- `src/components/ProgressTaskInfoModal.tsx`：补录绝对/增量
- `src/components/HabitForm.tsx`：建议时段
- `src/components/settings/UserOptionsFocusTab.tsx`：默认专注时长
- `src/pages/DietRecord/components/DietEntryModal.tsx`：吃完感觉
- `src/pages/DietRecord/components/DietQuickEntryCard.tsx`：吃完感觉
- `src/pages/Calendar/components/CourseEditModal.tsx`：每周/单周/双周

### 样式改动

- `src/components/greenhouse-modal/GreenhouseModal.css`：增加弹窗内 `GreenhouseSegmentedControl` 的玻璃/水雾适配
- `src/pages/focus-timer/FocusTimerGardenScene.css`：增加专注设置面板内小尺寸适配
- `src/pages/task-manager/TaskManagerScene.css`：增加日历切换尺寸适配（如需）
- 各使用方如有专属类名，就近补充对应 CSS

### 测试改动

- 更新因 DOM 从 `radio` 变为 `tab` 而受影响的测试：
  - `src/components/ProgressTaskItem.test.tsx`
  - `src/components/TaskDatePicker.progressInput.test.tsx`
  - 其他查询 `radio` 的相关测试按实际失败情况更新

## 原子步骤

1. 先写本文档与 `docs/plans/2026-08-20-segmented-control-followups.md`。
2. 在 `GreenhouseModal.css` 增加弹窗内 segmented control 的玻璃/水雾作用域样式。
3. 依次替换上述文件中的 `Radio.Group / Radio.Button` 或自定义按钮组为 `GreenhouseSegmentedControl`。
4. 为每个使用场景补充/调整 CSS 尺寸类名，确保窄屏与弹窗内不溢出。
5. 运行相关定向测试，修正因 DOM 角色变化导致的断言。
6. 运行 `npm run lint`。
7. 运行 `npm run test:renderer`。
8. 运行 `npm run build`（若时间允许）。
9. 最后运行 `npm run dev` 做启动验证。

## 提交切片

- 建议一个完整提交：
  - `refactor: 统一滑动互斥按钮到温室分段控件样式`
  - 包含所有源码、样式、测试和计划文档改动

## 验收清单

- [ ] 任务管理日历月/年切换已变为滑动胶囊样式
- [ ] 专注设置面板内互斥选项已变为滑动胶囊样式
- [ ] 弹窗/表单内互斥选项已变为滑动胶囊样式，且仍保留弹窗玻璃与水雾质感
- [ ] 明确不做的位置未改动
- [ ] 带禁用态且暂未支持 disabled 的位置未强行替换
- [ ] 相关测试通过
- [ ] `npm run lint` 通过
- [ ] `npm run dev` 可启动
