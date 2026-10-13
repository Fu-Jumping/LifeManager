# AI 助手工作过程显示优化：思考、摘要与查看内容可展开（实施计划）

日期：2026-10-14
状态：已批准（用户当轮指令「进一步优化 AI 助手工作过程的显示，使其思考、摘要以及查看内容的过程可展开」）

## 1. 目标与范围

在 2.1.12「工作过程内容可展开折叠」的基础上，把工作过程时间线补齐为四类真实过程步骤：

| 步骤 | 现状 | 本轮动作 |
| --- | --- | --- |
| 思考过程 | **零捕获**：主进程 4 个调用面（parse/coach/freeform/reflection × chat-completions/responses × 流式/非流式）把推理模型返回的思考内容全部丢弃；`autoCollapseThinking` 是无消费者的死字段 | 全链路新增思考内容捕获，时间线新增首个步骤「思考过程」，展开显示思考文本 |
| 分析摘要（摘要） | 已在时间线（coach 流程「建议摘要」），折叠预览单行省略 | 保持不变，回归覆盖 |
| 查看内容 | recall/advice/联网搜索流程有 citations 块（标签「引用依据」） | 标签改为「查看内容」（与用户语言一致），chips 点击进详情栏行为不变 |
| 调用工具 | `tool-call` 块与 `AIToolCallTrace` 类型存在但**编排器从不创建**（死代码）；详情栏工具页签 `toolsContent` 槽从未注入（空提示） | 联网搜索成功时创建真实 tool-call 块；详情栏工具页签渲染工具调用详情，形成点击闭环 |

明确不做（边界）：

- **不做流式逐字上屏**：当前对话轮次是整轮 await（进行时只有占位行），渲染端没有流事件通道；思考内容在轮次完成后作为可展开步骤出现。流式上屏需要 IPC 事件通道架构改动，留独立迭代。
- **不为 capture/recall 编造摘要步骤**：recall 的答案文本本身就是摘要；capture 无摘要语义。2.1.12 移除纯标签步骤的裁定继续有效。
- **不给知识库/本地记录检索伪造工具调用**：知识库检索尚未接入对话轮次（`toolState.knowledgeBase` 当前只影响进行时文案），不造假数据；只为真实发生的联网搜索建 trace。

## 2. 架构取舍（GUARDRAILS 2.4）

**局部补丁路线**：在渲染层用正则从 provider 原始响应里捞思考文本 —— 否决：渲染层拿不到原始响应，且会绕过 provider 边界。

**更大但更稳妥的路线（采纳）**：思考内容沿既有数据流走完整合同链——provider 提取 → `Provider*Success` 携带 → 共享结果类型 `reasoning` 字段 → 编排器转成 `thinking` 块随消息持久化 → 时间线渲染。与 `analysis-summary` / `citations` / `tool-call` 完全同构，无平行概念。

**刻意复用既有死合同而不是新造**：`AIToolCallTrace`（联网搜索激活）、`InspectorPanel` 的 `toolsContent` 槽与 `toolCallId` 选中态（补上渲染即可）、`SparkleIcon`（思考步骤图标）。

**折中裁定的权衡**：思考文本随消息持久化会增大 `db.json` 体积（推理模型单轮思考可达数千 token），编排器统一截断 8000 字符并加尾注，防止单会话 200 条消息上限下的存储膨胀；截断只影响超长尾巴，主流推理文本（< 4000 字符）完整保留。

## 3. Source of truth

- 思考文本唯一来源：provider 响应。chat-completions 面取 `choices[0].delta.reasoning_content`（流式累积）/ `choices[0].message.reasoning_content`（非流式），兼容 `reasoning` 字段别名（部分 OpenAI 兼容网关用后者）；responses 面取 `output[]` 中 `type === 'reasoning'` 项的 `summary[].text` 聚合（非流式），流式取 `response.reasoning_*` 前缀事件体的 `delta` 累积。
- 消息持久化：`AIChatBlock` 新增 `{ kind: 'thinking'; text: string }`，随 `aiChatRepository` 既有消息持久化，无新存储结构。
- `message.text` 派生只取 `kind: 'text'` 块（`createAssistantMessage`），思考文本天然不进复制内容——已确认，无需额外处理。

## 4. 涉及文件与职责

| 文件 | 职责 |
| --- | --- |
| `src/types/ai.ts` | `AIChatBlock` += thinking；`AIAssistantParseResultBase` / `AIAssistantCoachResultBase` / `AIFreeformChatResultBase` / `AIReflectionLetterResultBase` += `reasoning?: string` |
| `src/shared/ai/chatScenarioFixtures.ts` | `AIChatScenarioBlockKind` += `'thinking'`（纯类型扩展，既有场景期望不变） |
| `electron/ai/providers/structuredOutput.ts` | 思考提取 helper + 4 个 `*WithMeta` 变体（返回 `{ data/text, reasoning? }`）；旧导出委托新变体（零行为变化） |
| `electron/ai/providerRegistry.ts` | `ProviderParseSuccess` / `ProviderChatSuccess` += `reasoning?: string` |
| `electron/ai/providers/openaiCompatible.ts` | `parseInput` / `runChat` 改用 WithMeta，成功结果带 reasoning |
| `electron/ai/providers/azureOpenAI.ts` | 同上（responses 面） |
| `electron/ai/parseInput.ts` / `coach.ts` / `reflection.ts` / `freeformChat.ts` | 把 provider 成功结果中的 reasoning 透传到共享结果类型（trim 后非空才带） |
| `src/services/aiChatOrchestrator.ts` | `toThinkingBlock`（8000 字符截断）+ capture / advice / reflection / freeform 升级四路前置 thinking 块；`runFreeformChatTurn` 返回 `{ text, reasoning? } \| null`；外部搜索成功路径创建 tool-call 块 |
| `src/components/AIAssistant/ChatMessageList.tsx` | `buildProcessSteps` += thinking 步骤（首个，SparkleIcon，detail 为首行预览，content 为 pre-wrap 文本）；citations 标签「引用依据」→「查看内容」；`renderBlock` 对 thinking 保持无分支（过程内容唯一展示位是时间线） |
| `src/pages/AIAssistant/index.css` | `.aiwb-trace__thinking`（pre-wrap、弱化色、max-height 320 + 纵向滚动） |
| `src/pages/AIAssistant/index.tsx` | `toolsContent` 槽注入：从消息收集 tool-call 块，`selection.toolCallId` 命中时渲染该次调用详情，否则列出全部 |

## 5. 原子步骤

### A. 类型合同（先行，编译锚点）

1. A1 `src/types/ai.ts`：`AIChatBlock` 联合新增 `| { kind: 'thinking'; text: string }`；四个 ResultBase 新增 `/** 推理模型返回的思考文本（provider 捕获，可能缺省）。 */ reasoning?: string`。
2. A2 `chatScenarioFixtures.ts`：`AIChatScenarioBlockKind` 新增 `'thinking'`。

### B. 主进程提取层

1. B1 `structuredOutput.ts`：
   - 内部 helper：`getChatDeltaReasoning`（`choices[0].delta.reasoning_content ?? delta.reasoning`）、`getChatMessageReasoning`（`choices[0].message.reasoning_content ?? message.reasoning`）、`getResponsesOutputReasoning`（`output[]` 中 `type === 'reasoning'` 项的 `summary[].text` 拼接）、`isResponsesReasoningEventName`（`response.reasoning` 前缀）。
   - 新导出：`parseResponsesStructuredBodyWithMeta(text): { data: unknown; reasoning?: string }`、`parseChatCompletionsStructuredBodyWithMeta(text)`、`extractResponsesPlainTextWithMeta(text): { text: string; reasoning?: string }`、`extractChatPlainTextWithMeta(text)`。
   - responses SSE 累积器：`response.reasoning` 前缀事件的 `payload.delta` 进 reasoning 累积器、不再进正文累积器（顺带修掉 reasoning 摘要 delta 污染正文解析的潜在缺陷）；`response.completed` 兜底从完成 payload 取 `getResponsesOutputReasoning`。
   - chat SSE 累积器：`getChatDeltaReasoning` 并行累积；非 SSE 从 `getChatMessageReasoning` 取。
   - 旧导出 `parseResponsesStructuredBody` / `parseChatCompletionsStructuredBody` / `extractResponsesPlainText` / `extractChatPlainText` 改为委托对应 WithMeta 的 `.data` / `.text`（签名与行为零变化）。
2. B2 `providerRegistry.ts`：两个 Success 接口新增 `reasoning?: string`。

### C. provider 适配器

1. C1 `openaiCompatible.ts`：`parseStructuredResult` 改调 `parseChatCompletionsStructuredBodyWithMeta` / `parseResponsesStructuredBodyWithMeta` 并返回 `{ rawResult, reasoning }`；`extractChatSurfaceText` 改调 `extractChatPlainTextWithMeta` / `extractResponsesPlainTextWithMeta`；`parseInput` 与 `runChat` 成功对象带 `reasoning`（trim 后非空才带）。
2. C2 `azureOpenAI.ts`：`parseInput` / `runChat` 同样改调 WithMeta 并带 reasoning。

### D. 主进程模块透传

1. D1 `parseInput.ts`：成功结果（含失败 result base，如字段可得）附加 `reasoning`。
2. D2 `coach.ts`：`ProviderParseSuccess.reasoning` → 结果 `reasoning`。
3. D3 `reflection.ts`：同 D2。
4. D4 `freeformChat.ts`：`ProviderChatSuccess.reasoning` → 结果 `reasoning`。

### E. 编排器

1. E1 新增 `MAX_THINKING_BLOCK_CHARS = 8000` 与 `toThinkingBlock(reasoning?: string): AIChatBlock | null`（trim 空 → null；超长截断 + 「\n\n……（思考内容过长，已截断）」尾注）。
2. E2 接线（thinking 块一律放 blocks 首位，保证时间线顺序为 思考过程 → 分析摘要 → 查看内容 → 调用工具）：
   - `handleCapture`：parse 成功且有候选 → 前置 `toThinkingBlock(result.reasoning)`；无候选 freeform 升级成功 → 前置 `toThinkingBlock(freeform.reasoning)`。
   - `handleAdvice`：前置 `toThinkingBlock(coachResult.reasoning)`。
   - `handleWeeklyReflection`：成功路径前置 `toThinkingBlock(result.reasoning)`。
   - `runFreeformChatTurn` 返回值改为 `{ text: string; reasoning?: string } | null`。
3. E3 `handleExternalSearch` 搜索成功路径：搜索调用前后取 ISO 时间，创建 `{ kind: 'tool-call', toolCalls: [{ id: createId(), toolName: '联网搜索', status: 'succeeded', startedAt, finishedAt, argumentSummary: input.text, resultSummary: 'N 条来源', externalDataUsed: true }] }` 块，置于 citations 之前。

### F. 渲染层

1. F1 `ChatMessageList.tsx`：
   - `buildProcessSteps`：`thinking` → `{ label: '思考过程', detail: 首个非空行, icon: SparkleIcon, content: <div className="aiwb-trace__thinking">{text}</div> }`，排在首位（块序已保证）。
   - citations 步骤 label「引用依据」→「查看内容」；chips 与 `onInspect({ tab: 'evidence' })` 不变。
   - `renderBlock` 不加 thinking 分支（时间线唯一展示位）。
2. F2 `index.css`：`.aiwb-trace__thinking { white-space: pre-wrap; width: 100%; font-size: 13px; line-height: 20px; color: var(--awb-text-secondary, muted 兜底); max-height: 320px; overflow-y: auto; }`（实际令牌以文件内既有变量为准）。

### G. Inspector 工具页签闭环

1. G1 `index.tsx`：新增 `toolsInspectorContent`（镜像 `evidenceInspectorContent` 模式）：从 `chatController.messages` 收集所有 `tool-call` 块的 traces；`chatController.inspectorSelection?.toolCallId` 命中时高亮/仅渲染该次调用（toolName、状态、起止时间、参数摘要、结果摘要、是否用了外部数据），未命中时列出全部；空列表回退 InspectorPanel 既有空提示。传入 `<InspectorPanel toolsContent={...}>`。

### H. 测试

1. H1 新建 `electron/ai/providers/structuredOutput.test.ts`：chat SSE reasoning_content 累积且不污染正文；chat 非流式 message.reasoning_content（含 reasoning 别名）；responses 非 SSE reasoning summary 聚合；responses SSE reasoning 事件隔离进 reasoning（正文解析不受污染）；completed payload 兜底；无思考 → reasoning 缺省。
2. H2 `openaiCompatible.test.ts` / `azureOpenAI.test.ts`：parseInput / runChat 成功结果携带 reasoning 各 1 例。
3. H3 `parseInput.test.ts` / `coach.test.ts` / `reflection.test.ts` / `freeformChat.test.ts`：reasoning 透传断言各 1 例。
4. H4 `aiChatOrchestrator.test.ts`：capture 前置 thinking 块；freeform 升级带 thinking；advice / reflection thinking；外部搜索 tool-call 块字段；8000 截断；空 reasoning 无块。
5. H5 `ChatMessageList.test.tsx`：thinking 步骤渲染（标签、展开后文本可达、折叠预览为首行）；无 thinking 块无该步骤；「查看内容」标签；thinking 块不出现在消息流正文区。
6. H6 `index.test.tsx`：工具页签内容 1 例（有 tool-call 块时 toolsContent 渲染详情）。

### I. 文档

1. I1 `docs/ai/MODULES/ai-assistant.md`：新增 §2.1.17（本轮记录），更新 §2.2 `ChatMessageList` 描述。
2. I2 `docs/product/modules/ai-assistant.md`：对话流一节补充工作过程四步骤说明。

### J. 验证与提交

1. J1 定向 vitest：`npx vitest run electron/ai/providers/structuredOutput.test.ts electron/ai/providers/openaiCompatible.test.ts electron/ai/providers/azureOpenAI.test.ts electron/ai/parseInput.test.ts electron/ai/coach.test.ts electron/ai/reflection.test.ts electron/ai/freeformChat.test.ts src/services/aiChatOrchestrator.test.ts src/components/AIAssistant/ChatMessageList.test.tsx src/pages/AIAssistant/index.test.tsx`（以实际文件存在为准增删）。
2. J2 `npm run lint` 零警告。
3. J3 `npm run test:renderer`（仅允许 Statistics 2 个基线既有失败）。
4. J4 `npm run build`。
5. J5 `npm run dev` 最终启动验证（本轮所有命令之后最后跑）。
6. 单次提交：`feat: AI 工作过程新增思考与查看内容可展开`，正文中文无序列表。

## 6. 风险与回退

- **provider 字段差异**：`reasoning_content` vs `reasoning` 双字段兼容；无思考内容时一切行为与现状一致（块缺省 → 步骤不出现），天然回退安全。
- **存储膨胀**：8000 字符截断封顶；既有按会话 200 条保留策略不变。
- **正文污染（顺带修复）**：responses 面 reasoning 摘要 delta 此前可能混入正文累积器，本轮显式隔离，属行为修正而非回归。
- **评测基建**：`scripts/eval/run-eval.mjs`（工作树已有未提交修改，本轮不触碰）按块种类白名单取数，新增块种类不影响既有口径。

## 7. 验收清单

- [ ] 推理模型（返回 reasoning_content 的链路）回答后，工作过程时间线出现「思考过程」步骤，展开可读全文，折叠仅一行预览。
- [ ] 建议流程时间线顺序：思考过程（如有）→ 分析摘要 → 查看内容。
- [ ] 联网搜索流程出现「查看内容」与「调用工具」两步；工具 chip 点击后详情栏工具页签显示该次调用详情。
- [ ] 非推理模型 / 无思考返回时，界面与现状一致（无空步骤）。
- [ ] 复制 AI 消息不包含思考文本。
- [ ] H1~H6 测试全绿；lint 零警告；test:renderer 仅 Statistics 2 例基线既有失败；build 通过；`npm run dev` 启动正常。
