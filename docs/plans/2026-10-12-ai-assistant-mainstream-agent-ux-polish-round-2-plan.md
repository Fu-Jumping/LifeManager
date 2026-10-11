# AI 助手工作台「主流智能体体验」第二轮打磨实施计划

- 日期：2026-10-12
- 状态：已完成（定向组件/页面测试、`npm run lint`、`npm run test`、`npm run build` 全部通过；`npm run dev` 最终启动验证完成）
- 上游基线：`docs/plans/2026-10-12-ai-assistant-mainstream-agent-ux-upgrade-plan.md`（第一轮主流智能体体验升级，已完成）

## 1. 目标

继续 91c81ac 之后的主流智能体体验演进，本轮聚焦四个仍与主流形态有差距的点：

1. 对话流更清晰流畅（最优先）：当前发送后用户消息要等整轮完成才上屏、输入框在整轮期间仍保留原文——与主流「点发送立即出气泡」心智相悖。本轮改为乐观上屏：发送瞬间用户气泡进流、输入框立即清空，进行时指示紧跟其下，完成后用编排器返回的正式消息替换乐观消息。
2. 正文更接近智能体阅读体验：AI 正文当前按纯文本 `pre-wrap` 渲染，模型输出里的加粗、列表、标题会显示为原始符号。本轮补一个无依赖的 Markdown-lite 渲染器（标题/有序无序列表/加粗/行内代码/链接/代码块），纯文本输入行为不变。
3. 交互更完整：用户消息补「复制 / 引用回填输入框」操作；快捷入口预填与引用回填后自动聚焦输入框；进行时状态文案按已开启工具（联网 / 本地知识库）轮换。
4. 界面比例与动效：修复详情栏关闭时右栏仍占 430px 留白的真实缺陷，改为 56px 收窄 + 宽度过渡动画；操作按钮改为悬停/聚焦浮现；工作过程时间线展开加过渡；消息间距与气泡圆角微调。

## 2. 架构取舍

- 路线 A（纯 CSS 补丁）：只修详情栏宽度与悬停浮现。
- 路线 B（本轮采用）：renderer 层 + headless controller 层联合打磨——controller 只改「乐观上屏」这一 UI 状态编排（仍属 headless UI contract 范围），消息 / 动作 / 编排 / 持久化合同全部不动；Markdown 渲染器为独立纯函数组件 + 测试，不引第三方依赖。
- 不做与明确理由：
  - 不做「停止生成」：需要给编排器 / provider 加 AbortSignal，跨出 renderer 边界，单独立项。
  - 不做假流式打字机：后端非流式，人为延时反而拖慢阅读。
  - 不动 Figma 复刻基线结构（GUARDRAILS 7.3 台账裁定继续有效）。

## 3. 涉及文件

| 文件 | 改动 |
| --- | --- |
| `src/components/AIAssistant/useAIChatController.ts` | sendMessage 乐观上屏 / 立即清空 / 失败回滚还原 |
| `src/components/AIAssistant/chatMarkdown.tsx`（新增） | Markdown-lite 纯函数渲染器 |
| `src/components/AIAssistant/chatMarkdown.test.tsx`（新增） | 渲染器单测 |
| `src/components/AIAssistant/ChatMessageList.tsx` | text 块走 Markdown 渲染；pendingPhases 可定制；用户消息操作；操作按钮分组；轨迹展开动画包装 |
| `src/components/AIAssistant/ChatMessageList.test.tsx` | 新增 Markdown / 用户操作 / pendingPhases 断言 |
| `src/components/AIAssistant/useAIChatController.test.tsx` | 新增乐观上屏 / 失败回滚断言 |
| `src/components/AIAssistant/ComposerBar.tsx` | 新增 focusSignal 聚焦信号 |
| `src/components/AIAssistant/ComposerBar.test.tsx` | 新增聚焦断言 |
| `src/pages/AIAssistant/index.tsx` | 接线：pendingPhases / onEditUserMessage / focusSignal / 发送时清 legacy input |
| `src/pages/AIAssistant/index.css` | Markdown 样式 / 悬停浮现 / 详情栏宽度过渡 / 比例微调 |
| `docs/ai/MODULES/ai-assistant.md` | 2.1 节回填第二轮记录 |

## 4. 设计明细

### 4.1 乐观上屏（useAIChatController.sendMessage）

- 发送开始：构造乐观 user 消息（`ai-chat-optimistic:*` 临时 id、`blocks: [{kind:'text', text}]`）追加到消息流；无 override 时立即 `setComposerText('')`。
- 完成：`onSendMessage` 返回结果后，把乐观消息替换为正式 `result.userMessage + result.assistantMessage`（正式消息已由页面持久化，无双重写入）。
- 抛错：移除乐观消息、还原输入框文本后 rethrow（保持旧失败语义）。
- 带 overrideText（重试 / 澄清选项 / 引用）时不动输入框。
- `chatBusy` 防重复提交语义不变；scrollSignal 因消息数即时变化而自动跟随。

### 4.2 Markdown-lite 渲染器（chatMarkdown.tsx）

- 纯函数 `renderChatMarkdown(source: string): ReactNode[]`，构建 React 元素（不使用 dangerouslySetInnerHTML，天然防注入）。
- 块级：`#{1,4}` 标题、`-/*/*` 与 `数字./、/)` 列表、``` 代码块、空行分段；段内单换行渲染为换行。
- 行内：`**加粗**`、`` `代码` ``、`[文字](url)`（新窗口打开）。
- 纯文本输入输出与现状等价（单段落 <p>）；仅 assistant 的 text 块启用，用户气泡维持 pre-wrap 纯文本。

### 4.3 进行时指示（pendingPhases）

- `ChatMessageList` 新增可选 prop `pendingPhases?: string[]`；缺省仍为既有三段文案。
- 页面按 `chatToolState` 计算：基础「理解请求 → 检索本地记录」，开启知识库追加「检索本地知识库」，开启联网追加「联网检索」，收尾「整理结果」。

### 4.4 用户消息操作 + 悬停浮现

- 用户气泡下新增操作组：复制（aria-label「复制消息」，复用 CopyButton，参数化 label）+ 引用（`onEditUserMessage(text)` 回填输入框并聚焦；未传 prop 不渲染）。
- assistant 底部复制/重试、用户操作组默认透明，`.aiwb-msg:hover` / `:focus-within` 浮现（DOM 常驻，jsdom 测试不受影响）。

### 4.5 详情栏宽度过渡与关闭态修复

- 现状缺陷：`.aiwb-panel` 固定 430px，关闭仅 `display:none` 内容，右栏留 374px 空白。
- 改为：panel 宽度 56px ⇄ 430px（`data-open` 驱动）+ 200ms 过渡；detail 固定 374px 内容宽防动画挤压；关闭态 `visibility: hidden`（延迟到动画结束）保证不可聚焦；`prefers-reduced-motion` 与 1080px 媒体查询同步适配。

### 4.6 比例与动效微调

- assistant 内容列块间距 16 → 12；用户气泡右下角 6px 小圆角（气泡方向感）；工作过程时间线展开用 `grid-template-rows 0fr→1fr` 过渡 + 收起态 `visibility:hidden`。

## 5. 原子步骤

1. 新增 chatMarkdown.tsx + 单测。
2. useAIChatController 乐观上屏 + 单测。
3. ChatMessageList（Markdown 渲染 / pendingPhases / 用户操作 / 操作分组 / 轨迹动画包装）+ 单测。
4. ComposerBar focusSignal + 单测。
5. 页面接线（pendingPhases / onEditUserMessage / focusSignal / onSend 清 input）。
6. index.css 全面样式升级。
7. 文档回填（MODULES 2.1 / 本计划状态）。
8. 验证与收尾（见第 6 节）。

## 6. 测试与验证命令

```bash
npx vitest run src/components/AIAssistant/chatMarkdown.test.tsx
npx vitest run src/components/AIAssistant/useAIChatController.test.tsx
npx vitest run src/components/AIAssistant/ChatMessageList.test.tsx
npx vitest run src/components/AIAssistant/ComposerBar.test.tsx
npx vitest run src/pages/AIAssistant/index.test.tsx
npm run test
npm run lint
npm run build
npm run dev   # 最终启动验证（规则要求最后额外跑一次）
```

## 7. 提交切片与验收清单

- 单次提交：`feat: AI 助手对话流乐观上屏与主流体验第二轮打磨`（controller + renderer + 样式 + 测试 + 文档，强相关改动组）。
- 验收：
  - [ ] 既有组件 / 页面 / 控制器测试全绿（锚点角色、aria-label、testid、关键文案未破坏）。
  - [ ] `npm run lint` 无错误无警告；`npm run build` 通过。
  - [ ] `npm run dev` 启动后：点发送用户气泡立即出现、输入框立即清空；忙碌指示文案随工具开关变化；AI 回复中的列表/加粗正常排版；用户消息悬停出现复制/引用；详情栏关闭后右栏收窄为页签轨、开合有平滑过渡；快捷入口预填后输入框自动聚焦。
  - [ ] 中文文案渲染无乱码。
  - [ ] `docs/ai/*` 已回填。
