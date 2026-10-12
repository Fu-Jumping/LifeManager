# AI 助手工作台去卡片化与整体比例放大实施计划

日期：2026-10-12
类型：renderer 层 UI 改版（视觉比例 + 容器结构），不动消息 / 动作 / 编排 / 持久化合同

## 1. 背景与目标

用户当轮反馈两个问题：

1. **整体比例不对**：文字和图标都太小，与主流智能体（ChatGPT / Claude 桌面端）的阅读尺度差距明显。
2. **仍然存在一张和内容区差不多大的大卡片**：当前 `.aiwb-workspace` 是"四周留 14px 绿灰底色（#eef4eb）+ 白色面层 + 24px 圆角 + 1px 边框 + 阴影"的浮动面板形态。用户要求放弃卡片，直接用整个界面的内容区（即除侧边栏与自定义标题栏之外的全部区域），白色直接铺满、不再有外圈底色与圆角边界。

权限依据：`docs/ai/GUARDRAILS.md` 7.3 已将本页 Figma SCSS 降级为「视觉与结构基线参考」，比例 / 字号 / 交互形态以主流智能体体验为准；本页不再受 2026-10-11 复刻规格（AREA 数值 / R1~R11）数值锁定。台账 2065 中"不得恢复固定高度悬浮大卡片"继续有效——本轮恰恰是彻底移除残余的卡片化容器。

## 2. 方案取舍

- **选择"容器扁化"而不是"缩小卡片边距"**：彻底去掉 workspace 的 margin / border / radius / shadow，`.aiwb-root` 底色从 `--awb-bg`（绿灰）改为 `--awb-surface`（白），对话区与详情栏之间用 1px 分隔线区分。这是主流智能体的标准形态（整页白底、区域间用细分隔线），也顺带消除 notice 条为贴合圆角而做的特殊圆角处理。
- **比例放大走"逐类显式数值"而不是全局 zoom / rem 缩放**：项目其余页面不受影响；同时把常用尺度在 CSS 内对齐为一套层级（正文 15 / 次要 13 / 弱化 12 / 控件 13 / 标题 14 / 问候 28），避免散乱。
- **不改任何 testid、aria-label、role、消息合同与测试断言**：测试只断言行为与信息可达（已验证无样式断言），本轮零测试逻辑变更。

## 3. 涉及文件

| 文件 | 改动 |
| --- | --- |
| `src/styles/ai-workbench-tokens.css` | `--awb-column-max` 672→760；`--awb-rail-width` 56→64 |
| `src/pages/AIAssistant/index.css` | 去卡片 + 全量比例放大（见第 4 节逐区清单） |
| `src/components/AIAssistant/ChatMessageList.tsx` | 头像 / 卡片 / trace / 操作按钮图标放大 |
| `src/components/AIAssistant/ComposerBar.tsx` | 控件图标放大；`COMPOSER_INPUT_MAX_HEIGHT` 160→200 |
| `src/components/AIAssistant/ChatInfoBar.tsx` | 胶囊行图标 11→13 |
| `src/components/AIAssistant/InspectorPanel.tsx` | 页签图标 13→16；关闭钮图标 10→12 |
| `src/components/AIAssistant/chatCards.tsx` | 卡片图标 13→15、徽章勾 11→12 |
| `src/components/AIAssistant/ActionProposalCards.tsx` | 图标 13→15、箭头 11→12 |
| `src/components/AIAssistant/ChatShell.tsx` | 回到底部按钮图标 11→13 |
| `src/pages/AIAssistant/index.tsx` | 启动卡图标 16→20 |
| `docs/ai/MODULES/ai-assistant.md` | 回填本轮形态记录 |
| `docs/ai/GUARDRAILS.md` | 台账回填 |

不改动：`useAIChatController` / orchestrator / risk policy / executor / repository / 命令边界 / 测试文件。

## 4. 逐区数值清单（index.css）

### 4.1 去卡片

- `.aiwb-root`：background `--awb-bg` → `--awb-surface`；基准 font-size 13→14。
- `.aiwb-workspace`：删除 `margin: 14px`、`border`、`border-radius`、`box-shadow`；`overflow: hidden` 保留。
- `.aiwb-workspace__main`：补 `border-right: 1px solid var(--awb-divider)`（与详情栏分隔）。
- `.aiwb-notice`：`margin: 0 14px` → `0`；`border-top: 0` → `border-top: 1px solid`（通栏化，圆角归零）。
- `.aiwb-rail__tab[data-active]` 背景继续用 `--awb-bg`（白底下仍为浅绿灰对比，语义不变）。

### 4.2 字号 / 行高（新层级）

| 类别 | 旧 | 新 |
| --- | --- | --- |
| 消息正文（用户气泡 + AI 文本） | 13/21 | 15/24 |
| Markdown h1/h2/h3+h4 | 15/14/13（行高 22） | 17/16/15（行高 26） |
| 行内代码 / 代码块 | 12（块 18 行高） | 13（块 20 行高） |
| 时间 / 状态 meta | 10/15 | 12/17 |
| 消息操作按钮 | 10/14 | 12/17 |
| pending 文案 | 12/16 | 13/18 |
| trace toggle / step | 11 | 12 |
| 卡片标题 | 12/16 | 14/20 |
| 卡片副标题 / badge | 11 / 10 | 13 / 11 |
| diff / summary-row / question | 12 | 13 |
| impact / cite / warning / summary-row__group | 11 | 12 |
| chip / freeform input | 12 | 13 |
| 按钮 `.aiwb-btn`（含 soft/outline/undo/state/tag） | 12/16 | 13/18 |
| 通知条 | 12 系 | 正文 13 / desc 12 |
| header 胶囊 item | 12/16 | 13/18 |
| header status | 11 | 12 |
| rail 页签文字 | 11 | 12 |
| panel 标题 | 14/20 | 15/21 |
| fieldcard / empty / antd 覆盖 | 12 | 13 |
| 启动问候 / hint | 20/28、13 | 28/38、15/22 |
| 启动卡 title / desc | 13、12 | 15、14/21 |
| composer 输入框 | 13/21 | 15/23 |

### 4.3 尺寸 / 间距

| 项 | 旧 | 新 |
| --- | --- | --- |
| 头像 | 32 | 36 |
| 卡片图标盒 | 28 | 32 |
| trace 图标盒 | 20 | 24 |
| 消息间距 `.aiwb-thread` row-gap | 28 | 32 |
| 用户气泡 max-width / padding | 480、10/16 | 560、12/18 |
| 气泡圆角 | 16/16/6/16 | 18/18/8/18 |
| 卡片 padding | 16 | 18 |
| chip padding | 3/11 | 5/13 |
| chip-model | 112×27、字 11 | 132×32、字 13 |
| chip-toggle / clear | padding 4/8、图标 11 | padding 6/10、图标 14 |
| 发送钮 | 32（图标 12） | 38（图标 16） |
| composer 输入 min/max-height | 44 / 160 | 56 / 200 |
| composer 卡 padding | 10/12/9 | 14/16/12 |
| composer-zone padding | 14/16/16 | 18/28/20 |
| header padding | 12/24/11 | 14/24/12 |
| stream padding | 26/32/20 | 28/40/24 |
| rail 宽 / tab 宽 / tab 图标 | 56、44、13 | 64、48、16 |
| 启动卡 | minmax(240,300)、图标盒 36、图标 16 | minmax(280,360)、图标盒 44、图标 20 |
| 回到底部按钮 | 32 | 36 |
| panel 宽 | 430 | 460 |
| panel close | 28（图标 10） | 30（图标 12） |
| icon-btn | 20 | 24 |
| jump 按钮 bottom | 132 | 150（随输入区增高） |

### 4.4 图标尺寸（组件内联 props）

| 位置 | 旧 | 新 |
| --- | --- | --- |
| 头像 assistant Leaf / user User | 15 / 13 | 18 / 16 |
| analysis / 卡片图标（chatCards、ActionProposalCards） | 13 | 16 |
| trace toggle 扳手 / chevron / step 图标 | 10 / 9 / 10 | 12 / 11 / 12 |
| 复制 / 引用 / 重试按钮图标 | 11 | 13 |
| header Sparkle / Calendar | 11 | 13 |
| chip-model Sparkle / chevron | 10 / 8 | 12 / 10 |
| chip-toggle Globe / Book、clear Broom | 11 | 14 |
| 发送 Send | 12 | 16 |
| rail 页签图标 | 13 | 16 |
| panel close | 10 | 12 |
| 启动卡图标（index.tsx） | 16 | 20 |
| jump ArrowDown | 11 | 13 |
| proposal 卡 ChevronRight（ActionProposalCards） | 11 | 12 |
| chatCards 勾选 Check | 11 | 12 |

### 4.5 响应式同步

- 1080px 断点：panel 展开宽 372→400；stream / startup padding 16/20→20/24；启动卡单列 minmax(280,360)。

## 5. 实施步骤

1. 改 `ai-workbench-tokens.css`（column-max、rail-width、panel-width）。
2. 改 `index.css`：去卡片（4.1）→ 字号（4.2）→ 尺寸（4.3）→ 响应式（4.5）。
3. 改组件内联图标（4.4）：ChatMessageList → ComposerBar（含常量 200）→ ChatInfoBar → InspectorPanel → chatCards → ActionProposalCards → ChatShell → index.tsx 启动卡。
4. `npm run lint` → `npm run test:renderer` → `npm run build`。
5. 回填 `docs/ai/MODULES/ai-assistant.md` 与 `docs/ai/GUARDRAILS.md` 台账。
6. 最终 `npm run dev` 启动验证。

## 6. 验收清单

- [ ] AI 页白色直接铺满内容区：无外圈绿灰底、无圆角大卡片边界、无阴影；对话区与详情栏之间为 1px 分隔线。
- [ ] 正文 / 控件 / 图标整体升档：正文 15px 级、图标最小 12px 级、发送钮 38px、头像 36px。
- [ ] 启动态：问候 28px，四张快捷卡明显变大。
- [ ] 空态 / 对话态 / 详情栏开合三条路径布局无破版；1080px 窄区不挤压。
- [ ] lint 无错误无警告；test:renderer 通过；build 通过。
- [ ] `npm run dev` 最终启动正常，AI 页可打开、可发送消息。
- [ ] 中文文案渲染正常无乱码。

## 7. 提交切片

单提交：`feat: AI 助手工作台去卡片化并整体放大比例`（含样式、组件图标、文档回填；一组强相关改动，不拆分）。
