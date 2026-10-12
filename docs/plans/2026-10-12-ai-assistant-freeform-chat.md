# 实施计划：AI 助手对话兜底链路（freeform chat）

日期：2026-10-12
状态：待实施
触发问题：用户反馈「AI 助手对话完全不可用，无论发什么都是马上只回复一句『我已把这段内容整理成候选项，你可以继续确认或编辑。』+『0 条候选待确认』卡片」。

## 1. 问题诊断（已核实）

### 1.1 现象链路

1. `src/services/aiChatOrchestrator.ts` 的 `runAIChatTurn` 把每条消息按顺序路由：周复盘 → 联网搜索 → 动作提案 → 只读查询 → 建议（关键词）→ 回忆（关键词）→ **兜底 capture（结构化提取）**。
2. 闲聊类消息（「你好」「复盘一下」等）不命中任何关键词分支，落入 `handleCapture`。
3. `handleCapture` 调用主进程 `ai:parse-input`（Qwen/Qwen3-8B @ siliconflow，链路本身正常），系统提示词是纯录入提取（`src/shared/ai/prompts.ts` 的 `buildAIAssistantSystemPrompt`，明确要求「不要输出解释性正文」）。
4. 模型对无法提取的输入会返回空候选，并把自然语言回应放进 `payload.clarifications`（已在 db.json 会话数据中核实：如对「你好」返回「你好！请问今天有什么需要记录的吗？…」）。
5. 编排器丢弃该回应，无条件展示硬编码话术「我已把这段内容整理成候选项…」，并追加 `candidate-set` block；候选计数为 0，界面显示「0 条候选待确认」。
6. 时间戳毫秒级相同是因为 `createUserMessage` / `createAssistantMessage` 都在模型调用返回后同一同步段创建（`getNowIso(input)`），并非请求未发出。

### 1.2 根因

- 全代码库三条 AI 链路（parse / coach / reflection）都强制 JSON 结构化输出（`response_format: json_object` 或 `json_schema`），**不存在自然语言对话面**。
- 新版智能体工作台（7 个 UI 阶段打磨）呈现主流对话形态，但底层编排仍是「录入助手」语义：没有自由对话分支，空提取被伪装成成功。
- 次要问题：`isRecallQuestion` 关键词缺「上次」「哪天」，导致「上次有记录是哪天」这类本地可回答的问题也落入 capture（模型自己在 clarifications 里都说「需要查询历史记录」，但编排器忽略）。

## 2. 目标

1. 任何消息都得到诚实、有内容的回复：
   - 能提取出候选 → 维持现有 capture 流程（有候选时话术才成立）。
   - 提取不出候选 → 升级到新的自由对话链路（带最近会话历史，自然语言回复），不再显示「0 条候选」假成功卡。
2. 对话链路带会话历史（最近若干条），支持连续对话。
3. 复用既有 provider 适配器/注册表/密钥/超时/思考强度语义，不另起炉灶。
4. 补齐测试与文档，符合仓库 Guardrails。

## 3. 架构取舍

- 方案对比：
  - A（最小补丁）：空候选时直接把 `clarifications[0]` 当回复文本显示。零新增请求，但无会话历史、回复质量受提取提示词约束，仍无真正对话能力，留结构性死角。
  - B（本计划）：新增 provider 级 `runChat` 纯文本面对话链路 + 编排器空候选升级。多一次模型调用（仅闲聊场景），但边界清晰（provider 层「结构化」与「纯文本」两种面）、可测试、为后续流式/工具化对话留好位置。
- 选择 B；A 的「clarifications 作为降级文案」吸收为 B 中 freeform 失败时的兜底文案。
- 不改动既有 parse/coach/reflection 行为；不改候选卡 UI 结构；不动 db 数据模型（只读 `chatHistory` 由页面即时构造，不落库新字段）。

## 4. 涉及文件

新增：

- `electron/ai/freeformChat.ts` — 主进程自由对话模块 + IPC `ai:freeform-chat`
- `electron/ai/freeformChat.test.ts`
- `src/shared/ai/freeformChatPrompt.ts`（如放 prompts.ts 会进一步膨胀，独立小模块）+ 同名测试

修改：

- `electron/ai/providerRegistry.ts` — `AIProviderAdapter` 增 `runChat`；`ProviderChatRequest/Success` 类型
- `electron/ai/providers/openaiCompatible.ts` — 实现 `runChat`（chat/responses 双面，无 response_format）
- `electron/ai/providers/azureOpenAI.ts` — 实现 `runChat`（responses 面）
- `electron/ai/providers/structuredOutput.ts` — 新增纯文本提取：非 SSE 取全文、SSE 累积 delta
- `electron/ai/providers/openaiCompatible.test.ts`、`azureOpenAI.test.ts` — runChat 用例
- `electron/main.ts` — 挂载 `setupAIFreeformChat()`
- `electron/preload.ts` — 暴露 `aiFreeformChat`
- `src/global.d.ts` — `aiFreeformChat` 类型
- `src/types/ai.ts` — `AIFreeformChatInput/Response/Error/HistoryEntry` 类型
- `src/services/aiClient.ts` — `runFreeformChat`
- `src/services/aiChatOrchestrator.ts` — 输入加 `chatHistory`；新依赖 `freeformChat`；`handleCapture` 空候选升级；`isRecallQuestion` 补关键词；失败/空态不再追加假 candidate-set
- `src/services/aiChatOrchestrator.test.ts` — 新用例 + 旧用例适配
- `src/pages/AIAssistant/index.tsx` — 组装 `chatHistory` 传入 `runAIChatTurn`
- `src/pages/AIAssistant/index.test.tsx` — mock `aiFreeformChat`，更新空提取场景断言
- `docs/ai/MODULES/ai-assistant.md`、`docs/ai/FEATURE_MAP.md`（如涉及）、`docs/product/*`（如存在 AI 助手产品文档）

## 5. 原子步骤

### 步骤 1：类型与提示词（纯新增，无行为变化）

1. `src/types/ai.ts`：
   - `AIFreeformChatHistoryEntry = { role: 'user' | 'assistant'; content: string }`
   - `AIFreeformChatInput = { providerPreset; baseUrl; model; enableStreaming?; reasoningEffort?; input; history: AIFreeformChatHistoryEntry[]; context: { currentDate; timezone; currentPage?; sourceLabel?; contextSummary? } }`
   - `AIFreeformChatError = { code; retryable; message; statusCode? }`（code 复用 parse 的错误码枚举 `AIAssistantParseErrorCode`）
   - `AIFreeformChatResponse = { ok; providerPreset; providerKind; normalizedBaseUrl; normalizedModel; surface; readiness; repliedAt; latencyMs; message; replyText; error }`
2. `src/shared/ai/freeformChatPrompt.ts`：`buildAIFreeformChatSystemPrompt(context)` — 人设（LifeManager 内置 AI 助手、自然简洁中文）、当前日期/时区/来源场景、能力边界（不编造本地数据；用户像在记录任务/健康数据时提示发全内容即可整理成候选）、输出纯文本不输出 JSON。

验证：`npx tsc --noEmit`（或 lint）。

### 步骤 2：provider 层 runChat

1. `electron/ai/providerRegistry.ts`：
   - `ProviderChatRequest extends ProviderValidationRequest { enableStreaming?; reasoningEffort?; systemPrompt; messages: { role: 'user' | 'assistant'; content: string }[]; temperature?; maxTokens? }`
   - `ProviderChatSuccess = { surface; message; text: string }`
   - `AIProviderAdapter` 增 `runChat`。
2. `electron/ai/providers/structuredOutput.ts`：
   - 新增 `extractChatPlainText(text): string`（SSE 则累积 `content` delta，非 SSE 则 `extractChatCompletionText`）、`extractResponsesPlainText(text): string`（同构 responses 面）。空文本抛既有 `ProviderValidationHttpError(200, 'Provider returned an empty response', surface)`。
3. `electron/ai/providers/openaiCompatible.ts`：`runChat` 实现——
   - 主面为 chat-completions 时：`/chat/completions`，body = messages（system + history + 本轮 user）、`stream?`、思考强度/禁思考参数与 `buildParseBody` 同规则（抽公共 `buildChatExtras(request)` 供两处复用）、`temperature: 0.6`、`max_tokens: 1200`，**无 response_format**。
   - 主面为 responses 时：`/responses` input 数组 + `reasoning.effort`，无 `text.format`。
   - 主面失败按既有 `[400,404,405,422,501]` 回退规则切到备面（与 parseInput 一致）。
4. `electron/ai/providers/azureOpenAI.ts`：`runChat` — responses 面、`api-key` 头、无 `text.format`、`max_output_tokens: 1200`。

验证：`npm run test:electron -- openaiCompatible azureOpenAI`（vitest 过滤）+ lint。

### 步骤 3：主进程 freeformChat 模块

1. `electron/ai/freeformChat.ts`：
   - `freeformChatWithAI(input, deps)`：preflight（preset/apiKey/baseUrl/model/input 与 parse 一致的中文报错文案）；history 截断最近 12 条、过滤空 content；超时规则复用 coach 的 `getCoachTimeoutMs` 同款逻辑；调 `registry.get(kind).runChat`；成功 → `ok:true, replyText`；异常 → 错误映射（与 coach 的 `normalizeThrownError` 同构，中文文案「对话生成失败/超时」等）。
2. `setupAIFreeformChat()`：IPC `ai:freeform-chat`，读 `getAiSecretStore().readApiKey()`。
3. `electron/main.ts`：`setupAIFreeformChat();`（紧跟 `setupAICoach()` 之后）。

验证：`npm run test:electron -- freeformChat`。

### 步骤 4：preload / 全局类型 / 渲染层服务

1. `electron/preload.ts`：`aiFreeformChat: (input) => ipcRenderer.invoke('ai:freeform-chat', input)`。
2. `src/global.d.ts`：对应可选方法签名。
3. `src/services/aiClient.ts`：接口与实现加 `runFreeformChat`（缺失 electronAPI 时 throw 'aiFreeformChat is unavailable'，模式同既有三个方法）。

### 步骤 5：编排器升级逻辑

1. `RunAIChatTurnInput` 增 `chatHistory?: AIFreeformChatHistoryEntry[]`；`AIChatOrchestratorDeps` 增 `freeformChat?`。
2. 新增 `hasMeaningfulCandidates(payload)`：tasks / taskUpdates / projectProgressCandidates / focusCandidates / dietCandidates / habitRecordCandidates / habitCandidates / memoryDrafts 任一非空，或 sleepCandidate / waterCandidate / dailySummaryDraft / weeklyReviewDraft 任一非空。
3. `handleCapture` 重构：
   - `result.ok === false` → 文本 block 用 `result.message`，**不再追加 candidate-set**（修掉失败也挂 0 候选卡的小 bug）。
   - `result.ok && hasMeaningfulCandidates` → 现行为不变（话术 + clarification + candidate-set）。
   - `result.ok && !hasMeaningfulCandidates` → 升级：
     1. 调 `freeformChat`（provider 参数、reasoningEffort 与 parseInput 同源；带 `input.chatHistory ?? []`）。成功 → 文本 block 用 `replyText`，无候选卡。
     2. freeform 失败 → 若 `clarifications` 非空用其拼接文本；否则用「这轮没有整理出可确认的内容，模型对话也没有成功返回，请稍后再试。（原因：…）」。
4. `isRecallQuestion` 正则补 `上次|哪天|哪一天`（本地快照可回答的问法不再漏进 capture）。

### 步骤 6：页面接线

`src/pages/AIAssistant/index.tsx` 的 `handleSendChatMessage`：从 `chatController.messages` 构造 `chatHistory`（过滤 `status === 'complete'` 且有文本的 user/assistant 消息，取最近 12 条，assistant 取首个 text block），传入 `runAIChatTurn`。

### 步骤 7：测试

1. `electron/ai/freeformChat.test.ts`：preflight 四类失败、成功路径（mock registry.runChat）、HTTP/timeout/网络错误映射、history 截断。
2. `openaiCompatible.test.ts`：runChat 请求体断言（无 response_format、含 history、reasoning_effort 显式注入、默认时 Qwen 类不误加禁思考）、SSE 与非 SSE 文本提取、回退面切换。
3. `azureOpenAI.test.ts`：runChat 请求体与纯文本提取。
4. `aiChatOrchestrator.test.ts`：
   - 空候选 → freeformChat 被调用且回复文本上屏、无 candidate-set；
   - 空候选 + freeform 失败 → clarifications 兜底文案；
   - 空候选 + 双失败 → 诚实失败文案；
   - 有候选 → 行为与旧断言一致；
   - parse 失败 → 无 candidate-set；
   - 「上次有记录是哪天」命中 recall。
5. `index.test.tsx`：`aiParseInput` 返回空候选的既有场景改为同时 mock `aiFreeformChat`，断言展示模型对话文本；有候选场景断言不变。

### 步骤 8：文档

1. `docs/ai/MODULES/ai-assistant.md`：新增「2.1.7 对话兜底链路（freeform chat）」：触发条件、IPC 通道、与 capture 的关系、失败降级顺序。
2. `docs/ai/FEATURE_MAP.md`：AI 助手条目补「自由对话兜底」。
3. 检查 `docs/product/` 是否有 AI 助手产品文档，有则同步「对话能力」描述。

## 6. 验证命令（收尾顺序）

```bash
npm run lint
npm run test:renderer
npm run test:electron
npm run build
npm run dev   # 最终启动验证（应用内人工验证：你好/闲聊有真实回复；录入类消息候选卡正常）
```

已知基线失败（非本轮引入，验收时排除）：统计页 2 例、electron main 17 例。

## 7. 提交切片

单次提交（一个完整 bug 修复 + 能力闭环）：

- `fix: AI 助手空提取时升级自由对话链路，修复对话假成功`

正文中文无序列表列关键改动、验证结果、风险（多一次模型调用的延迟与费用）。

## 8. 验收清单

- [ ] 发送「你好」等闲聊消息：回复为模型自然语言，无「0 条候选待确认」卡。
- [ ] 连续两条闲聊，第二条回复体现上下文（history 生效）。
- [ ] 发送「明天下午3点 开会」类录入消息：仍出候选卡，行为与修复前一致。
- [ ] 断网或密钥失效时：展示明确错误文本，不出现假成功。
- [ ] 「上次有记录是哪天」走本地 recall 回答，不再落入 capture。
- [ ] lint / renderer / electron 测试通过（排除基线既有失败）；build 通过；`npm run dev` 启动正常。
- [ ] docs/ai 与 docs/product 同步更新。
