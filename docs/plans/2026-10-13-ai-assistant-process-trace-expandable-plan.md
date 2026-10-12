# AI 助手工作过程内容可展开折叠 实施计划

日期：2026-10-13
范围：仅渲染层（`ChatMessageList` + 页面 CSS + 测试 + 文档）；消息 / 动作 / 编排 / 持久化合同不动。

## 1. 目标与范围

现状：AI 消息的「工作过程 · N 步」时间线（2.1 轮落地）展开后只显示步骤标签；而「分析摘要」卡、「依据」chips、「工具调用」chips 仍然作为独立元素永久平铺在消息流里——过程内容与正文混在一起，消息变长，且与时间线信息重复。

目标：

1. 「工作过程」区升级为过程内容的唯一展示位：分析摘要（思考/摘要）、引用依据、工具调用（查看内容）三类过程块默认收起，点击展开后显示每步的实际内容。
2. 分析摘要展开后显示完整分析卡（标题 + 摘要全文 + 指标列表）；引用依据、工具调用展开后显示可点击的 chips，原有「查看依据 / 查看工具调用」跳转右侧详情栏的行为保留。
3. 折叠态在步骤行保留一行弱化预览（分析步骤显示摘要文本单行截断），保证学业陪跑等场景的建议摘要在收起态仍可扫读。
4. 只含标签的旧步骤（整理候选 / 准备动作 / 自动执行 / 需要澄清 / 安全提示 / 生成复盘信）从工作过程时间线中移除——这些内容对应的卡片本来就在消息流里可见，列入时间线纯属重复。
5. 用户气泡、AI 正文、安全提示、候选卡、动作卡、执行卡、澄清卡、复盘信卡的流程内渲染全部保持不变。

非目标：

- 不改 `AIChatBlock` 类型、编排器产出、消息持久化。
- 不做流式逐块动画、不做"思考用时 X 秒"计时。
- 不动右侧详情栏与忙碌指示行。

## 2. 架构取舍与 source of truth

方案级比较：

- 方案 A（局部补丁）：流程渲染不动，仅在时间线步骤下加内容副本。否决——同一内容出现两份，违背"消息流去噪"初衷。
- 方案 B（采用）：工作过程区成为过程内容唯一展示位，分析摘要 / 引用依据 / 工具调用不再单独渲染在流程中；时间线只保留有实际内容的过程步骤。改动集中在 `ChatMessageList.tsx` 的块分发与 trace 渲染，块类型与编排器合同零变化，符合模块文档 headless UI contract（renderer 可整体替换）。

source of truth 不变：过程内容仍来自 `AIChatMessage.blocks`；时间线是从 blocks 派生的纯渲染投影，不新增状态、不新增持久化。各消息的展开状态保持组件内局部 state（与会话切换、持久化无关）。

## 3. 涉及文件与职责

| 文件 | 改动 |
| --- | --- |
| `src/components/AIAssistant/ChatMessageList.tsx` | 重构 `buildTraceSteps` → `buildProcessSteps`（仅三类内容步骤，携带渲染所需 block 引用）；`ActivityTrace` 支持步骤内容渲染；`renderBlock` 移除 `analysis-summary` / `citations` / `tool-call` 三个流程分支（逻辑迁入 trace 内）；trace 渲染条件从 `steps.length >= 2` 改为 `steps.length >= 1` |
| `src/pages/AIAssistant/index.css` | 新增 `.aiwb-trace__stepbody`（步骤内容容器，左缩进对齐图标列）等样式；复用既有 `.aiwb-card aiwb-fieldcard--info` / `.aiwb-cite` / `.aiwb-chip`；1080px 窄区断点与 `prefers-reduced-motion` 兼容检查 |
| `src/components/AIAssistant/ChatMessageList.test.tsx` | 更新受影响断言 + 新增折叠行为用例（见 §5） |
| `docs/ai/MODULES/ai-assistant.md` | 新增 §2.1.12 轮次记录 |
| `docs/product/modules/ai-assistant.md` | 更新「中部对话流」对过程内容的描述 |
| `docs/plans/2026-10-13-ai-assistant-process-trace-expandable-plan.md` | 本计划 |

## 4. 原子步骤

### Step 1：ChatMessageList 数据派生重构

1. 新增 `ProcessStep` 形状：`{ key, label, detail?, icon, tone?, content?: ReactNode }`；`buildProcessSteps(message, props)` 仅派生三类：
   - `analysis-summary` → 步骤「分析摘要」，`detail` = `block.summary`（折叠态单行预览），`content` = 完整分析卡 JSX（保留 `role="region"` + `aria-label={'分析摘要 ' + title}` 与 metrics 列表）；
   - `citations`（`citations.length > 0`）→ 步骤「引用依据」，`detail` = `${n} 条`，`content` = 既有 chips JSX（按钮 `aria-label='查看依据 {label}'`，点击 `onInspect({ tab: 'evidence', citationId })`）；
   - `tool-call`（`toolCalls.length > 0`）→ 步骤「调用工具」，`detail` = `${n} 次`，`content` = 既有工具 chips JSX（`aria-label='查看工具调用 {toolName}'`，点击 `onInspect({ tab: 'tools', toolCallId })`）。
2. 删除旧 `buildTraceSteps` 及其六类标签步骤分支（candidate-set / action-proposal / execution-status / clarification / warning / reflection-letter 不再进 trace）。
3. `renderBlock` 删除 `analysis-summary`、`citations`、`tool-call` 三个流程渲染分支（warning / candidate-set / action-proposal / execution-status / clarification / reflection-letter / text 保留原样）。
4. trace 渲染条件：`steps.length >= 1` 即渲染；头部文案保持 `工作过程 · N 步`。

### Step 2：ActivityTrace 内容渲染

1. 步骤 `li` 结构变为：图标 + 标签行（label + detail）+ 可选 `content`（渲染在标签行下方，包 `.aiwb-trace__stepbody`）。
2. 展开过渡沿用既有 `.aiwb-trace__reveal`（grid-template-rows 0fr→1fr，收起态 `visibility: hidden` 不可聚焦）。
3. 空内容步骤（未来防御）只渲染标签行。

### Step 3：CSS

1. `.aiwb-trace__stepbody { margin: 6px 0 0 32px; display: flex; flex-direction: column; row-gap: 6px; min-width: 0; }`（32px = 24px 图标盒 + 8px 列间距，与时间线竖线对齐）。
2. trace 内分析卡复用 `.aiwb-card` 但收窄内边距变体（如 `.aiwb-trace__stepbody .aiwb-card { padding: 10px 12px; }` 作用域覆盖，不改全局卡样式）。
3. chips 容器在 stepbody 内允许 `flex-wrap: wrap`。
4. 检查 `index.css` 2156 行附近 1080px 断点与 `prefers-reduced-motion` 段落，确认无需新增特判（trace 过渡已有降级）。

### Step 4：测试更新（先改测试再实现，测试先行）

更新既有用例：

1. `renders narrative blocks before operation cards and exposes inspect actions`：改为先断言默认收起（查询不到「睡眠偏晚」全文卡），点击「展开工作过程」后断言分析卡、依据 chip、工具 chip 可见且三个 inspect 回调触发；流程内断言保留 warning / 候选 / 动作 / 执行 / 澄清。
2. `exposes accessible summary card names without depending on final visual shells`：展开 trace 后断言 `分析摘要 结论` region；其余角色断言不变。
3. `derives a collapsible working-process trace from message blocks`：步骤数断言改为 `工作过程 · 3 步`（分析 / 依据 / 工具），并断言不再出现「自动执行」「安全提示」步骤标签。

新增用例：

4. `keeps process content collapsed until the trace is expanded`：默认态查不到分析摘要正文与「查看依据」按钮，展开后可达。
5. `renders a one-step trace for citation-only recall replies`：blocks = text + citations（recall 形态）时也渲染 `工作过程 · 1 步`，展开后依据 chips 可见。
6. `does not render a trace for capture replies without process blocks`：blocks = text + clarification + candidate-set（capture 形态）时不渲染工作过程区。

### Step 5：文档

1. `docs/ai/MODULES/ai-assistant.md` 新增 §2.1.12：动机、设计、行为变化、测试清单。
2. `docs/product/modules/ai-assistant.md`「中部对话流」条目补一句过程内容折叠口径。

## 5. 验证与验收清单

定向与全量命令（均在仓库根执行）：

```bash
npx vitest run src/components/AIAssistant/ChatMessageList.test.tsx
npm run test:renderer   # 基线：仅 Statistics 2 个既有失败
npm run lint
npm run build
npm run dev             # 最终启动验证（本轮所有命令之后最后执行）
```

验收清单：

- [ ] 默认收起：含分析/依据/工具的消息正文上方只有「工作过程 · N 步」一行；分析摘要正文、依据 chips、工具 chips 均不可见、不可聚焦。
- [ ] 展开后：分析卡全文 + 指标、依据 chips、工具 chips 可见；「查看依据 X」「查看工具调用 X」点击仍触发右侧详情栏对应页签。
- [ ] 折叠态分析步骤行有单行摘要预览（ellipsis 截断）。
- [ ] recall 形态（仅 text + citations）有 1 步 trace；capture 形态（无过程块）无 trace；纯文本回复无 trace。
- [ ] 消息流内 warning / 候选卡 / 动作卡 / 执行卡 / 澄清卡 / 复盘信卡渲染与交互不变。
- [ ] 1080px 窄区下 chips 换行正常、无横向溢出；`prefers-reduced-motion` 下无展开动画。
- [ ] 中文文案渲染正常（无乱码）。
- [ ] `npm run lint` 零错误零警告；`npm run test:renderer` 除 Statistics 2 个基线既有失败外无新增失败；`npm run build` 通过；最后 `npm run dev` 启动正常。

## 6. 提交切片

单个提交（强相关改动组）：

`feat: AI 消息工作过程内容可展开折叠`

- 正文要点：过程内容收进可展开工作过程区 / 分析摘要与依据工具不再平铺 / 移除纯标签步骤 / 测试与文档同步。
- 包含：ChatMessageList.tsx、index.css、ChatMessageList.test.tsx、两份文档、本计划文档。
