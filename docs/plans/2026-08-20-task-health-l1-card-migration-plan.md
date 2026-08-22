# 任务管理 / 健康记录 L1 卡片迁移计划

日期：2026-08-20

## 一、前序工作记录：每日总结六卡

已完成并提交：

- `7109422 style: 每日总结六卡迁移到 L1 轻玻璃材质`
- `9c390aa style: 校准每日总结六卡玻璃强度`
- `ec378ce style: 对齐专注记录明日计划与今日目标的玻璃质感`
- `ee5feca style: 增强专注记录明日计划的可见玻璃纹理`

最终确认：

- 六卡外层统一使用 L1 轻玻璃/纸感变量。
- 今日目标、今日专注、今日记录、明日计划均有可见的轻玻璃内托盘。
- 任务行和明日事项保持陶土内容条，允许玻璃纹理从后方轻微透出。
- 用户已确认当前效果可用。

## 二、本轮目标

把任务管理页面和健康记录页面中仍保持旧样式的主要卡片迁移到 L1：

- 内容卡统一使用 `--lm-material-surface` / `--lm-material-surface-strong`。
- 卡片壳保留轻玻璃边缘高光，弱化水雾、水珠和强模糊。
- 具体任务条目、记录行仍保持内容可读材质，不使用整面强玻璃。
- 不改变滚动白名单、数据流、按钮和已确认的分段控件。

## 三、任务管理范围

涉及文件：

- `src/pages/task-manager/TaskManagerScene.css`

需要迁移的卡片/容器：

- 任务列表行 `task-manager-table-row`
- 看板任务卡 `task-manager-task-card` / `task-manager-draggable-task-card`
- 四象限格 `task-manager-quadrant__cell`
- 日历任务块 `task-manager-calendar__task`
- 甘特任务条 `task-manager-gantt__segment`
- 进度项目卡 `task-manager-progress__project-card`
- 进度记录流条目

保持：

- 任务卡使用陶土内容材质，但降低过强的不透明实底。
- 玻璃只做卡壳和托盘，不覆盖任务文字。
- 顶部工具栏和视图切换保持现状。

## 四、健康记录范围

涉及文件：

- `src/pages/HealthRecord/HealthRecordScene.css`

需要迁移的卡片/容器：

- 睡眠主卡 `health-sleep-main-card`
- 睡眠导入面板
- 饮食/饮水卡
- 健康记录历史条目
- 卡片外壳和内容托盘

保持：

- 饮水按钮使用蓝色语义色。
- 健康记录表单和录入控件继续使用温室弹窗/浮层体系。
- 删除、保存等按钮按已统一按钮体系执行。

## 五、验收

- [ ] 任务管理和健康记录主要卡片外壳使用统一 L1 材质变量。
- [ ] 内容条目仍保持可读，玻璃不覆盖正文。
- [ ] 任务管理滚动白名单测试通过。
- [ ] 健康记录视觉合同测试通过。
- [ ] lint、tsc、vite build、npm run dev 通过。
