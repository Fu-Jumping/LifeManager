# 桌面端产品说明

最后更新时间：2026-12-28

## 定位

`docs/product/` 是「青竹」（原名 LifeManager）桌面端的产品说明目录，记录两类内容：

- 当前实现已经呈现给用户的真实界面与真实交互
- 这些界面为什么这样组织、它们分别服务什么使用场景

这套文档不是 AI 规则入口，也不替代 `AGENTS.md` 与 `docs/ai/*`。  
如果需要开发规则、代码定位、测试流程，请回到 `docs/ai/README.md`。  
如果需要理解桌面端页面、卡片、按钮、弹层和用户心智，请从这里开始。

## 覆盖范围

- 只覆盖桌面端
- 以 `src/App.tsx` 组织的当前页面为准
- 以当前真实中文界面名称为准
- 以“当前实现 + 设计意图”为写作基线

不展开的范围：

- 服务端实现细节
- 同步协议细节
- 历史计划稿
- 已废弃原型

## 当前界面标准（2026-12-10 收口）

- 全站基础控件与场景原语只来自 `src/components/design-system/`：18 个 `DS*` 组件（`DSButton`、`DSGhostButton`、`DSSwitch`、`DSCheckbox`、`DSCheckmark`、`DSTodoCheck`、`DSInput`、`DSInputClearAll`、`DSTextarea`、`DSTextareaResizeHandle`、`DSSegmented`、`DSSegmentedItem`、`DSTag`、`DSAvatar`、`DSTimeDivider`、`DSCalendarWeek`、`DSFocusIndicator`、`DSWeeklySummaryCard`）与 `FigmaIcon`。
- 桌面容器只保留 `PaperModal`、`PaperPage`、`PaperPopover` 与浮层类名；旧的 `PaperButton`、`PaperTag`、`PaperTabs`、`PaperSegmentedControl` 已淘汰。
- 4 个轻量场景零件的真实落点：`DSTimeDivider` 在周历详情与首页日程/睡眠卡；`DSCalendarWeek` 在周历顶栏与首页周览入口；`DSFocusIndicator` 在专注页画布/全屏与首页专注卡；`DSWeeklySummaryCard` 在周历详情与首页周回顾入口。
- AI 助手 960px 窄窗：左右两栏同时展开时主栏保留 `min-width: min(340px, 40vw)`，发送按钮不得被右栏遮挡；回归在 `src/pages/AIAssistant/index.test.tsx`。
- AI 设置检查已从单文件拆成 6 份 / 32 条（`UserOptionsModal.aiSettings.core/layout/validation/apiKey/models/providers.test.tsx`），共享夹具在 `src/test/userOptionsAiSettings*`；整组约 1 分钟跑完，便于日常回归。
- 品牌展示与图标统一（2026-12-28）：对外品牌名统一为「青竹」（官网 `https://qingzhuapp.cn`），左上角标题栏图标及导出长图页脚印章与任务栏正式图标（`logo-128.webp`）保持完全一致；设置 →「关于」页并列展示「官方网站」与「GitHub 仓库」入口。

## 阅读顺序

1. 先读 [UI 入口索引](./ui-entry-index.md)
2. 再读 [技术架构](./technical-architecture.md)
3. 然后根据模块跳到对应分册
4. 若想理解产品原则，再读 [设计理念](./design-philosophy.md) 与 [用户体验](./user-experience.md)
5. 若需要统一主界面、弹窗、浮层与按钮的视觉材质，先读 [界面材质分层规范](./material-layering-spec.md)

## 文档地图

```mermaid
graph TD
    A[docs/product/README.md]
    A --> B[ui-entry-index.md]
    A --> C[technical-architecture.md]
    A --> D[design-philosophy.md]
    A --> E[user-experience.md]
    A --> E2[material-layering-spec.md]
    A --> F[modules/app-shell-and-global-entry.md]
    A --> G[modules/daily-summary.md]
    A --> H[modules/task-manager.md]
    A --> I[modules/focus-timer.md]
    A --> J[modules/calendar-and-weekly-review.md]
    A --> K[modules/notes-and-journal-library.md]
    A --> L[modules/ai-assistant.md]
    A --> M[modules/statistics.md]
    A --> N[modules/health-records.md]
    A --> O[modules/habit-tracker-and-countdown.md]
    A --> P[modules/settings-and-theme.md]
```

## 模块目录

- [界面材质分层规范](./material-layering-spec.md)
- [应用外壳与全局入口](./modules/app-shell-and-global-entry.md)
- [每日总结](./modules/daily-summary.md)
- [任务管理](./modules/task-manager.md)
- [专注时钟](./modules/focus-timer.md)
- [周历与周回顾](./modules/calendar-and-weekly-review.md)
- [笔记与日记库](./modules/notes-and-journal-library.md)
- [AI 助手](./modules/ai-assistant.md)
- [周反思信](./modules/weekly-reflection.md)
- [数据统计](./modules/statistics.md)
- [健康记录](./modules/health-records.md)
- [习惯打卡与未来倒计时](./modules/habit-tracker-and-countdown.md)
- [用户选项与主题](./modules/settings-and-theme.md)

## 维护规则

- 只要发生明显功能修改，就要同步更新对应产品文档。
- 明显功能修改包括：新增功能、逻辑调整、主要交互变化、命名变化、信息结构变化。
- 纯 UI 修复、样式修补、纯 bug 修复如果不改变产品能力边界或用户理解方式，可以不更新这套文档。
- 历史计划文档与当前实现冲突时，以当前界面、当前 JSX 和当前测试反映的真实行为为准。
- 新增中文文案时，要检查无乱码、无旧称、无中英混杂误写。

## 使用方式

### 想按页面找东西

先看 [UI 入口索引](./ui-entry-index.md)。

### 想理解界面为什么这样设计

先看 [设计理念](./design-philosophy.md) 与 [用户体验](./user-experience.md)。

### 想从产品层回到代码

每份分册末尾都有“当前实现映射”，可以直接回到对应页面或组件入口。

## 当前实现映射

- 应用导航真相：`src/App.tsx`
- 页面主体：`src/pages/*`
- 全局组件：`src/components/*`
- AI 文档入口：`docs/ai/README.md`
