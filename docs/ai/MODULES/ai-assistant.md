# AI 助手模块

适用范围：修改 AI 解析、候选结构、候选确认动作、提示词、provider 适配、对话助手与自动执行策略

最后更新时间：2026-10-11

## 1. 模块边界

AI 助手当前已有四层，聊天 UI 已升级为正式版壳层（2026-10-11）：

- 渲染层：`src/pages/AIAssistant/*` + `src/components/AIAssistant/*`
- 共享解析层：`src/shared/ai/*`
- 主进程 provider 层：`electron/ai/*`
- 聊天编排与动作层：`AIChatOrchestrator / AIActionProposal / AIActionRiskPolicy / AIActionExecutor`

核心原则：

- parse 阶段只产出候选，不直接执行写库
- 真正落库走 commands / repositories 边界
- 结构化输出必须匹配 schema，再进入候选卡编辑和确认
- parse 结果现在会保留规范化报告警告，命令确认前会走共享候选校验，不再把字段级问题静默吞掉
- 聊天助手仍必须让模型只提出候选或动作 proposal，实际写入继续走 commands / repositories
- 低风险动作可以自动执行，但必须可撤销；中高风险动作必须确认；删除、批量、同步、账号、设备、API key 类动作默认阻断

## 2. 正式版壳层（2026-10-11 重绘）

聊天 UI 已从 AntD 功能原型升级为正式版壳层。只替换了壳层与卡片 renderer，消息合同、动作合同、风险策略、执行器未变：

- `ChatShell.tsx`：三段式工作台（信息条/对话流/输入区）+ 右侧详情栏；空会话为启动态（composer 居中 + 引导卡，首条消息后沉底）；详情栏宽度可拖拽（`useInspectorResize.ts`，会话内记忆）；启动态与对话态均提供「展开/收起详情」
- `ChatInfoBar.tsx`：顶部信息条（来源 | 日期 | 模式徽章）；无来源页显示「全局对话」；连接状态不做常驻显示（用户拍板，判定逻辑保留）
- `ChatMessageList.tsx`：气泡布局 + block 分发；assistant 消息头带运行模式徽章（如「标准 · 已完成」，只展示不可切换）；失败消息显示 errorMessage
- `chatCards.tsx` + `chatCardUtils.ts`：流内卡片 renderer——候选摘要组（`CandidateGroupCard`，组级「确认全部」仅对低风险新建类开放，含任务更新/睡眠修改时退化为「去确认」；可流内展开摘要行）、澄清卡（选项 + 自由补充输入）、执行状态卡（撤销/已撤销/失败）、复盘信轻摘要卡（标题+周期+数据充分度标注，全文在详情栏）
- `ActionProposalCards.tsx`：换皮为正式卡（确认/拒绝/撤销、只读 before/after diff、风险徽章）；`variant='reflection'` 用于周复盘行动提案（确认行动/婉拒）
- `InspectorPanel.tsx`：顶部横排五 tab（候选/动作/依据/工具/历史）+ slot props（candidatesContent/evidenceContent/toolsContent/historyContent 由页面注入）；`selection.citationId` 命中信件 id 时在依据页显示复盘信全文（ReflectionLetterBody）
- `ComposerBar.tsx`：两行结构（能力胶囊行 + 输入行）；胶囊=模型选择/联网增强/本地知识库与日志/清空上下文/本周复盘/学业陪跑；占位文案分场景（有来源页用上下文句式，无来源用通用指令句式）；MCP/翻译/清消息/展开输入/字数估算入口已移除（能力保留在代码层）
- 页面集成：`src/pages/AIAssistant/index.tsx`——旧功能区块（整理今日内容/执行记录/学业陪跑/记忆中心/回看）已从页面移除，能力迁入详情栏 slots（依据=记忆中心+回看；历史=执行记录；候选=完整编辑）；对话流澄清回答经 `onAnswerClarification` 转为追加对话消息；批量确认经 `handleConfirmAllCandidates` 逐条复用 `confirmTaskCandidate` 命令边界
- `App.tsx` 将 AI 助手页（key `'11'`）加入共享温室背景页面集合
- 样式：`src/pages/AIAssistant/index.css` 按 `docs/product/material-layering-spec.md` L1/L2/L3 分层实现，绿色胶囊主按钮基线沿用 `--lm-primary-action-*`

「本周复盘」快捷指令（双入口合同的一半）与「学业陪跑」快捷指令保留在输入区；本周复盘另有启动态引导卡入口。

## 2. 关键文件

### 页面与候选卡

- `src/pages/AIAssistant/index.tsx`
- `src/components/AIAssistant/CandidateCards.tsx`
- `src/components/AIAssistant/candidateTargetSuggestions.ts`
- `src/components/AIAssistant/taskUpdateTargetSuggestions.ts`

### 解析与 schema

- `electron/ai/parseInput.ts`
- `src/shared/ai/schemas.ts`
- `src/shared/ai/prompts.ts`
- `src/shared/ai/taskDateResolution.ts`
- `src/shared/ai/candidateValidation.ts`
- `src/shared/ai/chatScenarioFixtures.ts`
- `src/shared/ai/modelRuntimeSettings.ts`
- `src/shared/ai/actionRegistry.ts`
- `src/shared/ai/entryContextSummary.ts`
- `src/shared/ai/entrySourceUi.ts`

### Provider 与验证

- `electron/ai/providerRegistry.ts`
- `electron/ai/providers/*`
- `electron/ai/providerValidation.ts`
- `src/services/aiConnectionValidation.ts`

### 自动动作

- `src/services/aiAssistantAutoActions.ts`
- `src/services/aiAssistantContextPack.ts`

### 对话助手与动作编排

- `src/types/ai.ts`
- `src/pages/AIAssistant/index.tsx`
- `src/components/AIAssistant/useAIChatController.ts`
- `src/components/AIAssistant/ChatShell.tsx`
- `src/components/AIAssistant/ChatMessageList.tsx`
- `src/components/AIAssistant/InspectorPanel.tsx`
- `src/components/AIAssistant/ComposerBar.tsx`
- `src/components/AIAssistant/ModelCapabilityBar.tsx`
- `src/components/AIAssistant/ActionProposalCards.tsx`
- `src/services/aiChatOrchestrator.ts`
- `src/services/aiActionProposalBuilder.ts`
- `src/services/aiActionRiskPolicy.ts`
- `src/services/aiActionExecutor.ts`
- `src/services/aiClarificationFlow.ts`
- `src/services/aiToolCapabilityState.ts`
- `src/services/aiWebSearch.ts`
- `src/services/aiKnowledgeBaseTool.ts`
- `src/services/aiMcpToolConfig.ts`
- `src/repositories/aiChatRepository.ts`
- `src/commands/aiChat.ts`
- `src/services/aiActionSafety.test.ts`

当前已落地的第一版基线：

- 会话、消息、动作 proposal、执行记录可以本地持久化，清消息和清上下文是两种不同语义。
- `useAIChatController` 统一持有消息、proposal、execution、composer、Inspector、模型和工具状态。
- `ChatShell / ChatMessageList / InspectorPanel / ComposerBar` 是功能原型壳层；`CandidateCards` 仍可作为候选详情的临时 renderer。
- `runAIChatTurn` 可以把解析候选、本地回看、建议、澄清、动作 proposal、工具状态组合成同一轮 assistant blocks。
- `AIActionRiskPolicy` 已覆盖未注册工具、敏感工具名、参数形状、批量目标、覆写意图、外部搜索参与写动作和缺少 undo 的确认/阻断。
- `DailySummary / TaskManager / Calendar / HealthRecord` 的页面入口会把 `activeDate / suggestedInput / contextSummary / sourceState` 注入对话助手。

计划文档仍是继续推进体验完整度和设计交接的权威入口：

- `docs/plans/2026-05-23-ai-chat-assistant-automation-design.md`
- `docs/plans/2026-05-23-ai-chat-assistant-automation-implementation-plan.md`

这两份文档聚焦聊天式全能助手的长期合同：

- chat contract：`AIChatSession / AIChatMessage / AIChatBlock`
- action contract：`AIActionProposal / AIActionExecution`
- orchestrator contract：统一调度 parse / recall / coach / action proposal
- risk policy contract：低风险自动执行 + undo，中高风险确认，阻断破坏性和设置类动作
- executor contract：所有写入继续通过 `src/commands/*`
- clarification contract：目标不唯一、字段缺失、风险过高或意图冲突时，优先追问或确认，不装懂乱改
- narrative contract：assistant 回复必须支持自然分析层 + 操作层，避免只吐卡片和状态造成机械感
- Cherry Studio style controls：模型选择、运行参数、联网、知识库、MCP、快捷短语、清消息、清上下文、token 估算
- privacy contract：本地任务、日记、健康等记录不默认发给外部搜索或 MCP；需要外发时必须展示脱敏预览并确认
- UI prototype contract：第一版是验证交互的功能原型，采用 `Chat Stream + Collapsible Inspector + Composer`，流内只放摘要卡，完整候选编辑、动作 diff、依据、工具记录放 Inspector
- headless UI contract：`useAIChatController` 或等价 controller 拥有状态，当前 `ChatShell / ChatMessageList / InspectorPanel / ComposerBar` 和未来 `ChatStream` 与 block renderer 都可被设计师替换
- block renderer contract：`InlineSummaryCard / CandidateSummaryGroup / ActionDiffCard / EvidenceSummaryCard / ClarificationCard` 只消费结构化 block/proposal/evidence 数据，不反向定义业务合同
- visual direction：继承 DailySummary 的浅色拟真“温室书房”方向，但玻璃、浅木、纸张、陶土和植物材质只能属于视觉层，不进入 orchestrator / risk / executor
- auto-development contract：如果让 AI 直接从头到尾开发，必须先执行 implementation plan 的 `Task 0` 建立 `src/shared/ai/chatScenarioFixtures.ts`，再按 `Package Map / Package Gates / Stop Conditions / Final Manual QA Script / Auto-Developer Completion Checklist` 推进

### 当前解析录入加固计划

- `docs/plans/2026-05-23-ai-parse-entry-hardening-design.md`
- `docs/plans/2026-05-23-ai-parse-entry-hardening-implementation-plan.md`

这两份文档聚焦自然语言解析录入闭环：

- parse contract：provider 输出、schema 规范化、日期解析、warnings
- candidate UI contract：候选展示、编辑、禁用原因、失败保留
- command confirm contract：确认写入、边界错误、post-write 状态

## 3. 当前实现心智模型

### 3.1 parseInput 主流程

`electron/ai/parseInput.ts`：

1. 预检参数（key/baseUrl/model/input）
2. 构建 prompt + schema
3. 调用 provider `parseInput`
4. 规范化 payload
5. 应用确定性日期解析
6. 显式分段补全（学习情况/今日生活/今日计划/明日计划）
7. 将 `dailySummaryDraft.appendText` 规范为 markdown（优先 `## 学习情况 / ## 今日生活`，否则 `## 今日记录`）
8. 产出 `AIAssistantParseResult`

关键词：

- `parseAIInput`
- `backfillExplicitSectionPayload`
- `formatDailySummaryAppendTextAsMarkdown`
- `applyDeterministicTaskDateResolution`
- `normalizeThrownError`

### 3.2 schema 与宽容规范化

`src/shared/ai/schemas.ts`：

- 定义 parse/coaching JSON schema
- 负责多种输入格式规范化（日期、时间、数字、枚举）
- 提供 empty payload/result

### 3.3 相对日期到绝对日期

`src/shared/ai/taskDateResolution.ts` 负责：

- 今天/明天/后天/大后天
- `N天后`
- `下周X` / `下下周X`
- `M月D日` / `M-D` / `D号`

并把任务候选、任务更新候选、sleep/diet/focus/habit/water 的日期字段做一致化。

### 3.4 候选确认与自动动作

- 候选编辑后确认：按类型分发到各命令边界
- 历史自动动作支持 undo：`undoAIAssistantAutoAction`
- 当前对话助手动作链路已经补上 `AIActionProposal -> AIActionRiskPolicy -> AIActionExecutor -> AIActionExecution`，但真实业务写入仍必须复用既有 commands / repositories

健康记录来源补充约束（`health-record`）：

- 全局 AI 入口进入健康记录场景时，`activeDate` 必须对齐健康页当前 `selectedDate`。
- `sourceState` 必须同时携带 `selectedDate` 与 `activeSection`，用于返回后恢复和草稿分域。
- 睡眠候选字段需覆盖重构后的增强模型：`sleepLatencyMinutes / nightAwakenings / wakeEnergy / naps`（午睡含 `startTime/endTime/duration/note`）。
- 睡眠候选确认时，如果候选未显式提供 `tags / naps`，不得用空数组覆盖本地既有记录。

DailySummary 来源的 AI 上下文摘要当前也会主动补齐睡眠/饮食细节，供 parse prompt 使用：

- 睡眠摘要固定包含：
  - 主睡眠时间段
  - 时长
  - 质量标签
  - 睡眠标签摘要
  - `sleepLatencyMinutes`
  - `nightAwakenings`
  - `wakeEnergy`
  - 最多 2 段午睡时间摘要
- 饮食摘要固定包含：
  - 当日餐数
  - 最多 3 条重点餐次
  - 每条重点餐次用 `mealType + name` 作为主文本
  - 按需补 `feeling / tags / cost`
- 不把睡眠 `memo`、饮食图片、长自由文本重新塞回上下文摘要，避免噪声把模型拉回 `dailySummaryDraft`

### 3.5 饮食候选对齐基线

饮食相关 AI 候选当前必须与新版 `DietRecord` 快速录入卡保持一致：

- 主文本字段使用 `dietCandidates[].name`
- 不再把 `itemsText` 作为当前主字段；只允许在 schema 归一化里做历史兼容读取
- AI 主流程不再暴露 `healthScore`
- 饮食候选可携带：
  - `date`
  - `time`
  - `mealType`
  - `name`
  - `icons`
  - `tags`
  - `feeling`
  - `cost`
- `icons` 词表要与 `src/data/dietIcons.ts` 对齐
- `feeling` 只使用 6 个正式值：
  - `hungry`
  - `perfect`
  - `full`
  - `stuffed`
  - `greasy`
  - `light`
- 中文感受文案对应新版饮食模块：
  - `没饱 / 正好 / 饱了 / 吃撑 / 难吃 / 好吃`
- 当只明确餐次未明确时间时，默认时间与新版饮食卡一致：
  - `breakfast -> 08:00`
  - `lunch -> 12:00`
  - `dinner -> 17:00`

DailySummary / 健康记录类输入在提示词中也有额外拆分约束：

- 睡眠细节优先进入 `sleepCandidate`
- 饮食细节优先进入 `dietCandidates`
- 只有复盘型、残余型文字才继续进入 `dailySummaryDraft`

### 3.6 当前页面来源入口

页面内 AI 入口当前不再只是打开空白解析框，而是把来源状态带入同一个对话助手：

- `DailySummary`：传入当前日期、今日/明日任务、睡眠、饮食、饮水、专注、习惯、项目进度和今日记录摘要；默认输入鼓励记录、回看或调整。
- `TaskManager`：传入当前视图、可见任务、未完成/逾期任务、学习任务和重点任务；默认用于任务整理和改期。
- `Calendar`：传入当前周、学期、周次、课程、任务、学习提醒和周回顾状态；默认 `initialIntent` 偏 `coach`。
- `HealthRecord`：传入当前选中日期和睡眠/饮食板块；默认输入覆盖睡眠、饮食、饮水和健康线索。
- `sourceState` 用于返回来源页后恢复状态，不应被当成业务数据写入源。

### 3.7 当前动作安全策略

`src/services/aiActionRiskPolicy.ts` 是本地最终裁决层，不信任模型声明的风险等级。

当前硬规则：

- 未注册工具默认阻断。
- 工具名包含删除、移除、批量、同步、账号、API key、设置等敏感关键词时默认阻断。
- 注册工具参数必须符合本地合同；缺少 `taskId / status / changes / appendText` 等关键字段时阻断。
- `ids / taskIds / targetIds / targets` 等多目标数组超过 1 个时阻断。
- `overwrite: true` 或 `mode: 'overwrite'` 等覆写形状提升为高风险，需要确认。
- 外部搜索或模型原生联网结果参与写动作时，不能自动执行，必须确认。
- 自动执行只允许低风险、高置信度、单目标且可撤销动作。

## 4. 高频修改场景

### 4.1 加字段或改候选结构

先看：

- `src/types/ai.ts`
- `src/shared/ai/schemas.ts`
- `src/components/AIAssistant/CandidateCards.tsx`
- `electron/ai/parseInput.ts`

### 4.2 调整时间解析规则

先看：

- `src/shared/ai/taskDateResolution.ts`
- `src/shared/ai/taskDateResolution.test.ts`
- `electron/ai/parseInput.test.ts`

### 4.3 调整提示词策略

先看：

- `src/shared/ai/prompts.ts`
- `electron/ai/parseInput.ts`（系统/用户 prompt 的注入点）

### 4.4 调整 provider 行为或 fallback

先看：

- `electron/ai/providers/*`
- `electron/ai/providerRegistry.ts`
- `electron/ai/providerValidation.ts`
- `src/shared/ai/surfacePolicy.ts`

### 4.5 调整对话助手、动作卡或自动执行策略

先看：

- `docs/plans/2026-05-23-ai-chat-assistant-automation-design.md`
- `docs/plans/2026-05-23-ai-chat-assistant-automation-implementation-plan.md`
- `src/types/ai.ts`
- `src/pages/AIAssistant/index.tsx`
- `src/services/aiAssistantContextPack.ts`
- `src/services/aiAssistantAutoActions.ts`
- `src/commands/aiAssistant.ts`

当前第一版再看：

- `src/shared/ai/chatScenarioFixtures.ts`
- `src/shared/ai/modelRuntimeSettings.ts`
- `src/shared/ai/actionRegistry.ts`
- `src/shared/ai/entryContextSummary.ts`
- `src/shared/ai/entrySourceUi.ts`
- `src/components/AIAssistant/useAIChatController.ts`
- `src/components/AIAssistant/ChatShell.tsx`
- `src/components/AIAssistant/ChatInfoBar.tsx`
- `src/components/AIAssistant/chatCards.tsx`
- `src/components/AIAssistant/chatCardUtils.ts`
- `src/components/AIAssistant/useInspectorResize.ts`
- `src/components/AIAssistant/InspectorPanel.tsx`
- `src/components/AIAssistant/ComposerBar.tsx`
- `src/components/AIAssistant/ChatMessageList.tsx`
- `src/components/AIAssistant/ActionProposalCards.tsx`
- `src/services/aiChatOrchestrator.ts`
- `src/services/aiActionProposalBuilder.ts`
- `src/services/aiActionRiskPolicy.ts`
- `src/services/aiActionExecutor.ts`
- `src/services/aiClarificationFlow.ts`
- `src/services/aiToolCapabilityState.ts`
- `src/services/aiWebSearch.ts`
- `src/services/aiKnowledgeBaseTool.ts`
- `src/services/aiMcpToolConfig.ts`
- `src/repositories/aiChatRepository.ts`
- `src/commands/aiChat.ts`
- `src/services/aiActionSafety.test.ts`

设计文档中的 `ChatStream / InlineSummaryCard / CandidateSummaryGroup / ActionDiffCard / EvidenceSummaryCard / ClarificationCard` renderer 拆分方向已在正式版壳层落地（`ChatMessageList` + `chatCards.tsx` + `ActionProposalCards`）；`CandidateCards` 仍是详情栏候选页签的完整编辑 renderer。

UI 实现注意：

- 不要把 parse / recall / coach / action 做成多个主模式入口；页面只能有一个主要 composer。
- `CandidateCards` 可先复用在 Inspector 候选详情内，但不要让它成为 `candidate-set` 的长期唯一合同。
- 流内卡片用于摘要和快速确认；大表单、完整字段编辑、完整 before/after、工具 trace 和历史放右侧 Inspector。
- UI 测试只断言行为、状态和信息可达，不锁 DOM 结构、最终材质、tab 宽度或设计师将来会重画的视觉壳。
- 从头到尾自动开发时，不允许跳过共享 fixtures、阶段门禁和停止条件；不得直接从 UI 壳层开始做。

## 5. 高频测试入口

- `electron/ai/parseInput.test.ts`
- `src/shared/ai/schemas.test.ts`
- `src/shared/ai/taskDateResolution.test.ts`
- `src/pages/AIAssistant/index.test.tsx`
- `src/services/aiAssistantAutoActions.test.ts`

## 6. 搜索关键词

- `ai:parse-input`
- `AI_ASSISTANT_PARSE_JSON_SCHEMA`
- `parseExplicitSections`
- `applyAIAssistantTaskPlanDateResolution`
- `applyAIAssistantCandidateDateResolution`
- `undoAIAssistantAutoAction`
- `AIChatSession`
- `AIActionProposal`
- `AIModelRuntimeSettings`
- `AIExternalToolConfig`
- `AIClarificationState`
- `chatScenarioFixtures`
- `AIActionPreview`
- `decideAIActionExecutionMode`
- `executeAIActionProposal`
- `runAIChatTurn`
- `runAIWebSearch`
