# 反思信 × 操作层闭环实施计划（想清楚 + 做下去 + 可复盘）

- 创建日期：2026-10-11
- 状态：已自检，待实施（本文档即 AGENTS.md 要求的计划先行文档）
- 用户拍板（2026-10-11）：三件事全部启动——①行动建议一键落地走统一动作总线；②执行率进反思（对账素材）；③AI 操作周记小节
- 上游：
  - `docs/plans/2026-10-10-agent-full-operation-layer-implementation-plan.md`（动作总线四件套已全部落地，是本批地基，§9 有逐片记录）
  - `docs/plans/2026-10-10-weekly-reflection-letter-mvp-implementation-plan.md`（反思信 MVP 已落地）
  - `docs/plans/2026-10-10-personal-ai-product-definition-and-data-classification.md`（S1/S2 分级与隐私契约，不可违背）
- 调查依据：2026-10-11 实施前只读调查（行号以调查当日为准，实施时若有漂移以函数名/结构意图定位）

## 1. 现状基线（实施前必读）

### 1.1 反思信现有行动确认（要被升级的雏形）

- 页面 `src/pages/WeeklyReflection/index.tsx`：`handleConfirmAction` 直接构造 `Task` 对象调 `saveTask`（dueDate=信的 weekEnd+1 天），成功后 `updateReflectionLetterAction` 回写 `status/confirmedTaskId/rewrittenTitle`；`handleRejectAction` 只改状态。**完全绕过动作总线：无提案、无风险裁决、无执行记录、不可撤销。**
- 行动确认 UI：`GreenhouseModal`「确认本周行动」弹窗 + textarea 改写标题 + 「这周先不做 / 写入任务」两按钮（testid：`weekly-reflection-open-action-modal` / `weekly-reflection-action-title-input` / `weekly-reflection-confirm-action` / `weekly-reflection-reject-action`）。
- 视图 `src/pages/WeeklyReflection/components/ReflectionLetterView.tsx`：行动区按 `suggestedAction.status` 显示按钮/Tag，无撤销入口。
- 类型 `ReflectionLetterAction`（`src/types/index.ts`）：`{ title, note?, status, confirmedTaskId?, rewrittenTitle? }`；`ReflectionLetter` 含 `privacyLevel: 'S1-local'` 与 `derivedFrom`。
- 命令 `src/commands/reflectionLetters.ts`：`updateReflectionLetterAction(letterId, patch: Partial<Pick<..., 'status' | 'confirmedTaskId' | 'rewrittenTitle'>>)`；`saveReflectionLetter(input)` 按周 upsert（重新生成覆盖同周信）。已有测试 `src/commands/reflectionLetters.test.ts`。

### 1.2 动作总线（直接复用，不重建）

- 注册表 `src/shared/ai/actionRegistry.ts`：27 个可执行动作 + 6 个 blocked 占位。本批只用 **`task.create`**（low、`requiresUndoForAuto: true`、args 合同：`title` 必填，`description/planDate/estimatedMinutes/startTime/endTime/quadrant/scene` 可选，`validateArguments: hasNonEmptyString(args,'title')`）。
- 风险策略 `src/services/aiActionRiskPolicy.ts`：`decideAIActionExecutionMode(proposal, {undoAvailable, externalDataUsed})` 本地裁决；blocked 关键词（harddelete/permanently/clear/bulk/sync/account/apikey/setting(s)）+ 未注册工具 + 参数合同不符 + 批量目标均 blocked。
- 执行器 `src/services/aiActionExecutor.ts`：`executeAIActionProposal({proposal, activeDate, weekRange, executor, nowIso?})` → `{proposal(status='executed'), execution}`；`task.create` 分支走 `confirmTaskCandidate`（`defaultPlanDate=activeDate`），execution.undoPayload=`{kind:'create-rollback', domain:'task', recordId}`，resultSummary=`已创建任务「X」`；`undoAIActionExecution(execution)` 对 create-rollback/task 执行 `softDeleteTask(recordId)`（回收站语义）。
- 聊天确认链路参考实现：`src/pages/AIAssistant/index.tsx` `onConfirmProposal`（execute → `aiChatRepository.saveProposals([result.proposal])` + `saveExecution(result.execution)`）与 `onUndoExecution`（`undoAIActionExecution` → `saveExecution(undone)` + `updateProposalStatus('undone')`）。

### 1.3 AI 执行记录数据结构（AI 操作周记的数据源）

- `AIActionExecution`（`src/types/ai.ts`）：`{id, proposalId, executedAt, executor: 'auto'|'user-confirmed', commandName, resultSummary, undoAvailable, undoPayload?, undoneAt?, failureMessage?, clearedAt?}`，存于 lowdb 集合 `aiActionExecutions`（`DBData.aiActionExecutions?`）。
- `aiChatRepository.readExecutions(sessionId)` 按 session+消息可见性过滤，**不适合**反思信场景（见 §3 决策 C）；全量读取走 `aiChatRepository` 内部私有 `readAllExecutions`（本批导出它）。
- 同步安全：`SYNC_DOMAINS`（`src/types/sync.ts`）15 域不含 `aiActionExecutions/aiActionProposals/reflectionLetters`，已有 privacy 回归测试锁死。

### 1.4 上周行动回顾现状（执行率进反思的改造点）

- 聚合 `src/services/weeklyReflectionPack.ts`：`resolveLastWeekReflection` 取上一封 active 信；`resolveLastWeekTaskStatus` 按任务 `status==='completed'` 与 `deletedAt` 判 `completed/open/missing`；输出 `lastWeek: AIReflectionLastWeek {letterId, actionTitle, actionStatus, confirmedTaskId?, taskStatus}`。**missing 混淆了「用户没确认」「任务被删」「AI 撤销写入」三种情形，无法对账。**
- 提示词 `src/shared/ai/prompts.ts`：`buildReflectionUserPrompt` 的 lastWeekLines 已输出 `行动确认状态/对应任务状态` 三行；system prompt 的 lastWeekReviewComment 规则只有一句。
- AI 结果 schema（`src/shared/ai/schemas.ts` `AI_REFLECTION_JSON_SCHEMA`）含 `lastWeekReviewComment`，本批**不改 schema**（对账由输入素材与既有 comment 承载）。

### 1.5 测试现状

- 页面测试 `src/pages/WeeklyReflection/index.test.tsx`：vi.mock 命令层（`saveReflectionLetter/listActiveReflectionLetters/updateReflectionLetterAction/saveTask`），testid 驱动；「confirms an action by creating a task...」与「rejects an action...」两例依赖**直连 saveTask** 的旧行为，切片 1 必须同步改造。
- 聚合测试 `src/services/weeklyReflectionPack.test.ts`（node 环境）：5 例，含 lastWeek 解析两例，切片 0 扩展。
- 命令测试 `src/commands/reflectionLetters.test.ts`：已覆盖 save/get/list/updateAction/softDelete，切片 0 扩展。
- 基线既有失败：`Statistics.exportPath.test.tsx` 2 例（干净基线可复现，与本批无关，不修不误判）。

## 2. 目标与范围

**目标**：周反思信从「想清楚」升级为「想清楚 + 做下去 + 可复盘」——

1. **行动建议一键落地**：反思信行动区出现动作提案卡（信笺语境的迷你卡），确认后经统一动作总线（提案 → 风险裁决 → 执行 → 持久化执行记录）创建任务，且可一键撤销；升级而非替换现有「可改写 / 可拒绝」交互。
2. **执行率进反思**：生成反思信时，把上周行动建议的对账结果（确认几条、完成几条、哪条没做、是否被 AI 撤销）作为结构化素材注入 prompt，让 lastWeekReviewComment 从「感觉」变成「对账」。
3. **AI 操作周记**：把本周 AI 执行/撤销过的操作汇总为信内一个本地小节（含摘要行与逐条列表），生成时快照存信，纯本地渲染，永不外发、永不进同步。

**非目标（硬边界）**：

1. 心理域红线：反思信、AI 记忆卡正文、聊天会话不提供任何 AI 删除/修改动作；本批不向注册表/执行器/生成器新增任何此类条目。
2. AI 操作周记只读本地 `aiActionExecutions`，不进模型 prompt（外发最小化），不进 `SYNC_DOMAINS`。
3. 硬删除/批量/同步/账号/API Key/设置类动作维持永久阻断，不改 blocked 关键词表，不新增绕过。
4. 候选卡（新建类解析链路）交互路径不动；「候选卡落库切执行器」二期另行计划。
5. 信笺视觉（`WeeklyReflectionScene.css` 信纸质感）不重做，新小节沿用既有 section/list 样式类。
6. 一信一行动的单行动模型不变（`suggestedAction` 保持单数）；对账结构按可扩展形状设计，未来多行动平铺即可。
7. 不动知宁仓库。

## 3. 架构决策

| # | 决策 | 理由（含放弃项） |
|---|---|---|
| A | **行动落地复用 `task.create` 动作与执行器**，不新增注册表条目 | `task.create` 的参数合同（title/description/planDate）与 undo（create-rollback=软删回收站）恰好满足需求；新增 `reflection.confirmAction` 之类专用动作会复制同一分支且污染注册表 |
| B | **提案由反思信页面直接构造**（`sessionId: 'reflection-letter'`、`messageId: letter.id`、稳定 proposalId `reflection-action:{letterId}`），执行前仍过 `decideAIActionExecutionMode` 风险裁决 | 不走聊天 orchestrator（反思信无聊天消息流）；风险裁决不跳过——裁决结果为 blocked 时拒绝执行并提示。`executionMode` 固定 `'confirm'`（产品原则：反思信行动写入永不自动执行，即使 low+高置信度也不 auto） |
| C | **proposal/execution 照常持久化到 `aiActionProposals/aiActionExecutions`**；信上新增 `actionExecutionId` 关联；撤销经导出的 `aiChatRepository.readAllExecutions()` 全量读取后按 id 定位 | 执行记录进统一集合，AI 操作周记才能把反思信写入也算进「AI 动过什么」；不能用 `readExecutions(sessionId)`——它要求 messageId 出现在聊天可见消息中，反思信记录会被过滤（1.3 已确认） |
| D | **对账聚合放 `weeklyReflectionPack.ts`**，新增 `AIReflectionLastWeekAudit`（total/confirmedCount/completedCount/notDoneItems/aiUndoneItems） | pack 是模型输入的唯一定制点；「AI 撤销」检测必须查 executions 的 undone create-rollback 载荷，聚合层有 snapshot 全量数据；UI 沿用 `taskStatus` 标签不动 |
| E | **AI 操作周记 = 生成时本地快照**：新聚合 `src/services/aiOperationDigest.ts`，结果存信 `aiOperationDigest` 字段，UI 注明「截至生成时刻」 | 周记是信的持久部分，回看历史信应看到当时口径；执行记录后续变化（如生成后又撤销）不追溯改写历史信，语义诚实且实现最简 |
| F | **周记不进模型 prompt** | 产品定义 §3.2 外发最小化；周记是给用户看的信任建设位，本地拼装文本即可，无需模型加工 |
| G | **撤销后信状态回 `suggested`**（清 `confirmedTaskId/actionExecutionId`） | 与聊天撤销语义一致（proposal 回 undone、任务回收站）；用户可重新确认（可再改写标题），planDate 仍按信的周界计算，不额外造「重排日期」逻辑 |

## 4. 数据设计

### 4.1 `src/types/index.ts`（持久化信件类型）

```ts
export interface ReflectionLetterAction {
  title: string;
  note?: string;
  status: ReflectionLetterActionStatus;
  confirmedTaskId?: string;
  rewrittenTitle?: string;
  actionExecutionId?: string;   // 新增：指向 aiActionExecutions 的撤销句柄
}

export interface AIReflectionOperationDigestItem {   // 新增
  commandLabel: string;        // 注册表 label（未知 commandName 回退原名）
  resultSummary: string;       // 执行结果摘要（如「已创建任务「X」」）
  executedAt: string;
  executor: 'auto' | 'user-confirmed';
  undone: boolean;             // 该操作是否已被撤销
}

export interface AIReflectionOperationDigest {       // 新增
  weekStart: string;
  weekEnd: string;
  summary: string;             // 本地拼装摘要行（如「本周 AI 共执行 3 项操作（自动 1 / 确认 2），撤销 1 项」；无记录时为「本周 AI 没有执行过任何操作」）
  items: AIReflectionOperationDigestItem[];
}

export interface ReflectionLetter {
  // ...既有字段不变...
  aiOperationDigest?: AIReflectionOperationDigest;   // 新增：生成时快照，S1 派生（derivedFrom 含 aiActionExecutions 时）
}
```

### 4.2 `src/types/ai.ts`（聚合与 prompt 素材）

```ts
export interface AIReflectionLastWeekAudit {   // 新增
  total: number;             // 上周信建议的行动数（当前单行动模型恒 1）
  confirmedCount: number;    // 用户确认（含改写）的数量
  completedCount: number;    // 其中任务已完成的数量
  notDoneItems: string[];    // 没做的行动标题（未确认/拒绝/任务被删）
  aiUndoneItems: string[];   // 被 AI 撤销写入的行动标题
}

export interface AIReflectionLastWeek {
  // ...既有字段不变...
  audit: AIReflectionLastWeekAudit;   // 新增（必填，pack 构造方同步补）
}
```

### 4.3 命令层 `src/commands/reflectionLetters.ts`

- `SaveReflectionLetterInput` 增加可选 `aiOperationDigest?: AIReflectionOperationDigest`，`saveReflectionLetter` 透传到信（不传则字段缺省）。
- `updateReflectionLetterAction` 的 patch 类型扩展为 `Partial<Pick<ReflectionLetterAction, 'status' | 'confirmedTaskId' | 'rewrittenTitle' | 'actionExecutionId'>>`（spread 置 `undefined` 即清除字段，JSON 序列化后不落盘，无需改写实现）。

### 4.4 提案构造（页面内，切片 1）

```ts
const planDate = dayjs(letter.weekEnd).add(1, 'day').format('YYYY-MM-DD');
const proposal: AIActionProposal = {
  id: `reflection-action:${letter.id}`,      // 稳定 id：撤销后再确认 upsert 同一条
  sessionId: 'reflection-letter',
  messageId: letter.id,
  toolName: 'task.create',
  title: '把本周行动写入任务管理',
  summary: `创建任务「${finalTitle}」，计划日期 ${planDate}`,
  arguments: {
    title: finalTitle,                        // 用户改写后的标题（行为语义，来自既有弹窗）
    ...(letter.suggestedAction.note ? { description: letter.suggestedAction.note } : {}),
    planDate,
  },
  preview: {
    targetLabel: '任务管理',
    fieldChanges: [
      { field: 'title', label: '任务标题', before: null, after: finalTitle },
      { field: 'planDate', label: '计划日期', before: null, after: planDate },
    ],
    impactSummary: '写入后可在任务管理查看；撤销会把任务移入回收站',
  },
  riskLevel: 'low',
  executionMode: 'confirm',
  confidence: 1,
  targetRefs: [],
  createdAt: nowIso,
  status: 'pending',
};
```

确认流程：`decideAIActionExecutionMode(proposal, { undoAvailable: true })` 裁决——blocked 则提示不执行；否则 `executeAIActionProposal({ proposal, activeDate: planDate, weekRange: { start: letter.weekStart, end: letter.weekEnd }, executor: 'user-confirmed' })` → `aiChatRepository.saveProposals([result.proposal]) + saveExecution(result.execution)` → 从 `result.execution.undoPayload` 安全窄化读 `recordId` 作为 `confirmedTaskId` → `updateReflectionLetterAction(letterId, { status, confirmedTaskId, ...(改写时 rewrittenTitle), actionExecutionId: execution.id })`。

撤销流程：`aiChatRepository.readAllExecutions()` 按 `letter.suggestedAction.actionExecutionId` 定位 → `undoAIActionExecution(execution)` → `saveExecution(undone)` + `updateProposalStatus(execution.proposalId, { status: 'undone' })` → `updateReflectionLetterAction(letterId, { status: 'suggested', confirmedTaskId: undefined, actionExecutionId: undefined })`。

## 5. 原子步骤（四切片，按序实施，每片 lint+test 全绿再进下一片）

### 切片 0：类型、命令、聚合与提示词（纯数据层，无 UI 变化）

1. `src/types/index.ts`：§4.1 三处类型新增/扩展。
2. `src/types/ai.ts`：§4.2 `AIReflectionLastWeekAudit` 新增、`AIReflectionLastWeek.audit` 必填字段。
3. `src/commands/reflectionLetters.ts`：§4.3 两处扩展；同步扩展 `src/commands/reflectionLetters.test.ts`（digest 透传、patch 支持 actionExecutionId 与显式清除）。
4. 新建 `src/services/aiOperationDigest.ts`：`buildAIOperationDigest(snapshot: Pick<DBData,'aiActionExecutions'>, { weekStart, weekEnd })`：
   - 过滤 `!clearedAt && executedAt 的日期部分 ∈ [weekStart, weekEnd]`；
   - `commandLabel = AI_ACTION_REGISTRY[commandName]?.label ?? commandName`；
   - `undone = Boolean(undoneAt)`；按 executedAt 升序；
   - `summary`：无记录 → 「本周 AI 没有执行过任何操作」；有记录 → 「本周 AI 共执行 N 项操作（自动 x 项 / 需确认 y 项），其中 z 项已撤销」（z=0 时省略后半句）。
5. `src/services/weeklyReflectionPack.ts`：
   - `resolveLastWeekTaskStatus` 保持不变（UI 标签继续用）；
   - 新增 `resolveLastWeekAudit(snapshot, lastLetter)`：confirmed=（status 为 confirmed/rewritten 且有 confirmedTaskId）；任务存在且未删 → completed 计入（status==='completed'）；任务缺失或已删 → 查 `snapshot.aiActionExecutions` 是否存在 undone 且 undoPayload 为 `{kind:'create-rollback', domain:'task', recordId===confirmedTaskId}`（isRecord 安全窄化）→ 命中进 `aiUndoneItems`，否则进 `notDoneItems`；未确认/拒绝的行动标题进 `notDoneItems`；`total=1`（单行动模型）；
   - `buildWeeklyReflectionPack` 返回的 `lastWeek` 补 `audit`。
6. `src/shared/ai/prompts.ts`：
   - `buildReflectionUserPrompt` 的 lastWeekLines 追加对账行：`对账：上周 1 条行动建议，确认 x 条，完成 y 条`；notDoneItems 非空追加 `未完成：{标题}（{原因：未确认写入|任务已删除}）`；aiUndoneItems 非空追加 `已由用户撤销 AI 写入：{标题}`；
   - `buildReflectionSystemPrompt` 的 lastWeekReviewComment 规则行扩写：对账必须如实反映完成情况，未完成时用温和、不问责的措辞说明（如「还没有开始」），禁止归因人格或情绪。
7. 新建 `src/services/aiOperationDigest.test.ts`（node 环境）：周内执行/撤销区分、跨周排除、clearedAt 排除、未知 commandName 回退、空数据空态文案。
8. `src/services/weeklyReflectionPack.test.ts` 扩展：audit 四情形（completed / open 未完成 / AI 撤销 / 从未确认与拒绝）。
9. 新建 `src/shared/ai/prompts.reflection.test.ts`（node 环境）：对账行渲染、无上周行动时 lastWeekLines 行为不变、system prompt 含不问责措辞要求。
10. 验证：`npm run lint && npm run test`。

### 切片 1：行动一键落地切换统一动作总线（功能 1 主切片）

1. `src/pages/WeeklyReflection/index.tsx`：
   - `handleConfirmAction` 按 §4.4 重写（构造提案 → 风险裁决 → 执行 → 持久化 → 回写信件）；裁决 blocked 或执行失败时用既有 `generateError` 同位的操作反馈路径提示（新增 `actionError` state，弹窗内 Alert 展示），不落任务、不改信状态；
   - 新增 `handleUndoAction`（§4.4 撤销流程），新增 `actionBusy` 复用防抖；
   - 移除对 `saveTask` 的直接依赖（`commands/tasks` 导入删除）。
2. `src/pages/WeeklyReflection/components/ReflectionLetterView.tsx`：
   - `suggested` 状态：按钮上方新增迷你提案摘要行（data-testid `weekly-reflection-action-proposal-summary`，文案「将创建任务：{title} · 计划日期 {weekEnd+1} · 低风险 · 可撤销」），按钮文案改「确认写入任务（可改写）」；
   - `confirmed/rewritten` 状态：Tag 旁新增「撤销写入」按钮（data-testid `weekly-reflection-undo-action`）；props 增加 `onUndoAction` 回调。
3. 样式：`WeeklyReflectionScene.css` 仅新增提案摘要行的轻量样式（沿用信笺变量与现有 BEM 前缀 `weekly-reflection-*`），不重做信纸视觉。
4. 页面测试 `index.test.tsx` 改造与新增：
   - mock 从 `commands/tasks` 换为 `services/aiActionExecutor`（`executeAIActionProposal/undoAIActionExecution`）+ `repositories/aiChatRepository`（`saveProposals/saveExecution/readAllExecutions/updateProposalStatus`）+ `services/aiActionRiskPolicy`（不 mock，真实裁决）——裁决真实跑可顺带守护参数合同；
   - 原确认用例改断言：`executeAIActionProposal` 收到 `toolName='task.create'`、`arguments.title` 为改写后标题、`executor='user-confirmed'`；信回写含 `actionExecutionId`；
   - 新增撤销用例：确认后点「撤销写入」→ `undoAIActionExecution` 被调 → 信状态回 suggested；
   - 新增拒绝用例保持不产任务（原断言改 `executeAIActionProposal` 未被调用）；
   - 新增执行失败用例：executor 抛错 → 弹窗出现错误提示且信状态不变。
5. 验证：`npm run lint && npm run test`。

### 切片 2：AI 操作周记接线（功能 3 UI + 功能 2 生成接线）

1. `src/pages/WeeklyReflection/index.tsx` `handleGenerate`：生成成功后 `buildAIOperationDigest(snapshot, { weekStart: pack.weekStart, weekEnd: pack.weekEnd })`，`saveReflectionLetter` 传 `aiOperationDigest`；`derivedFrom` 在 `digest.items.length > 0` 时追加 `'aiActionExecutions'`。
2. `src/pages/WeeklyReflection/components/ReflectionLetterView.tsx`：`lastWeekReview` 小节后新增「AI 操作周记」小节（data-testid `weekly-reflection-operation-digest`）：摘要行 + items 列表（每条 `{commandLabel}——{resultSummary}`，undone 加「已撤销」标签）+ 次要说明「来自本机执行记录，截至生成时刻，不会上传或同步」；无 items 时显示「本周 AI 没有执行过任何操作」。
3. 页面测试新增：
   - 生成用例断言 `saveReflectionLetter` 收到 `aiOperationDigest`（含 summary）且 `derivedFrom` 含 `aiActionExecutions`（当 snapshot 有周内记录时）；
   - 渲染用例断言周记小节文案与「已撤销」标签、空态文案。
4. UI Gate 自检：新小节窄屏/宽屏布局、浅色基底对比度、中文无乱码。
5. 验证：`npm run lint && npm run test`。

### 切片 3：文档同步与收尾

1. `docs/ai/FEATURE_MAP.md`：周反思信条目补三件事（行动落总线、对账素材、AI 操作周记）与关键文件。
2. `docs/product/modules/weekly-reflection.md`：产品视角补三个能力（确认即建任务可撤销、信内回顾含对账、AI 操作周记小节及其本地属性）。
3. `docs/product/modules/ai-assistant.md`：动作总线一节补「反思信行动落地走 task.create 通道」。
4. 本计划验收清单勾选 + §7 实施记录逐片补全。
5. 收尾验证：`npm run lint && npm run test && npm run build && npm run dev`（dev 最后跑）。

## 6. 验证与提交

- 每切片：`npm run lint && npm run test` 全绿（基线既有统计页 2 失败除外，见 §1.5）。
- 提交切片（英文关键字 + 中文摘要 + 中文无序列表；docs 新文档 `git add -f` 入库）：
  1. `feat: 反思信新增上周行动对账与 AI 操作周记数据层`（切片 0）
  2. `feat: 反思信行动落地切换统一动作总线并支持撤销`（切片 1）
  3. `feat: 反思信生成接入行动对账与 AI 操作周记小节`（切片 2）
  4. `docs: 同步反思信与操作层闭环文档`（切片 3，可并入切片 2 提交正文若改动很小）
- 全部完成后 `npm run build` + `npm run dev` 最终启动验证。

## 7. 实施记录（实施会话逐片追加）

- 2026-10-11：计划创建（实施前调查），未实施。
- 2026-10-11：切片 0 完成。类型扩展（`ReflectionLetterAction.actionExecutionId`、`ReflectionLetter.aiOperationDigest`、`AIReflectionLastWeekAudit`）；命令层 digest 透传与 patch 扩展；新建 `src/services/aiOperationDigest.ts`（按周过滤 + clearedAt 过滤 + 注册表 label 回退 + 中文摘要）；`weeklyReflectionPack` 新增 `resolveLastWeekAudit`（AI 撤销归因按 undone create-rollback 载荷精确匹配 recordId）；prompts 注入对账行并要求不问责措辞。新增/扩展 4 个测试文件共 10 个用例。验证：lint 全绿；全量测试仅剩基线既有统计页 2 失败。一次编辑事故（追加命令层测试时误吞上一用例结尾括号导致解析错误）已当场修复。
- 2026-10-11：切片 1 完成。`handleConfirmAction` 重写为：构造 `task.create` 提案（稳定 id `reflection-action:{letterId}`、虚拟会话 `reflection-letter`）→ `decideAIActionExecutionMode` 本地裁决（blocked 即弹窗内报错不落库）→ `executeAIActionProposal(executor:'user-confirmed')` → `saveProposals + saveExecution` 持久化 → 从 undoPayload 窄化读 recordId 回写 `confirmedTaskId/actionExecutionId`。新增 `handleUndoAction`（`readAllExecutions` 按 id 定位 → undo → proposal 置 undone → 信状态回 suggested 并清除句柄）。`ReflectionLetterView` suggested 态新增提案摘要行（计划日期/低风险/可撤销标注），confirmed/rewritten 态新增「撤销写入」按钮；弹窗文案升级并新增错误 Alert（弹窗内 `weekly-reflection-action-error`，非弹窗场景 `weekly-reflection-action-error-inline`）。页面测试从 mock `saveTask` 改为 mock `executeAIActionProposal/undoAIActionExecution/aiChatRepository`（风险裁决不 mock 真实跑，顺带守护参数合同），确认/撤销/失败/拒绝 4 条链路全覆盖。验证：lint 全绿；全量测试仅剩基线既有统计页 2 失败。
- 2026-10-11：切片 2 完成。`handleGenerate` 生成成功后调 `buildAIOperationDigest` 快照存信（`aiOperationDigest`），当周有执行记录时 `derivedFrom` 追加 `aiActionExecutions`；`ReflectionLetterView` 在上周回顾后新增「AI 操作周记」小节（摘要行 + 逐条列表 + 已撤销标签 + 本地口径说明「来自本机 AI 执行记录，截至生成时刻；只在本机展示，不会上传或同步」），无记录显示空态文案。页面测试新增 3 例（生成快照与派生标记、周记渲染含撤销标注、空态），生成用例补空 digest 断言（外发 prompt 素材不含周记，guard 由聚合器测试与 pack 构造保证）。UI Gate 自检：新小节沿用既有信笺 section/evidence-list 样式与全局变量，窄屏 flex 纵排自适应，浅色基底文字对比沿用现有 ink 色系，中文文案无乱码。验证：lint 全绿；全量测试仅剩基线既有统计页 2 失败。
- 2026-10-11：切片 3 完成。心理域红线 grep 审计通过（注册表/执行器/生成器零反思信相关条目；SYNC_DOMAINS 零变化；反思信命令文件改动仅为数据层扩展）。文档同步：`docs/ai/FEATURE_MAP.md` §11.1 补操作层闭环三能力与新测试入口、`docs/product/modules/weekly-reflection.md` 全文更新（能力清单升级为 7 项含对账与周记、隐私边界补周记口径）、`docs/product/modules/ai-assistant.md` 新增「反思信行动落地与 AI 操作周记」小节。提示词测试补「周记不进外发 prompt」结构断言。build 首跑暴露一处纯类型缺口（vitest 不做类型检查）：`AIChatRepository` 接口补导出 `readAllExecutions()`（过滤 clearedAt 的全量执行记录读取，页面撤销定位用）。修复后收尾验证全部通过：lint 全绿；全量测试仅剩基线既有统计页 2 失败（其中一轮曾出现第 3 个偶发失败，复跑消失，与操作层既有记录的高负载偶发一致）；`npm run build`（tsc + vite + electron-builder 打包）通过；`npm run dev` 启动验证通过（Vite ready、preload/main 构建成功、主进程输出数据库路径）。验收清单全项勾选，本轮收口。

## 8. 验收清单

- [x] 反思信行动区显示动作提案摘要（将创建的任务、计划日期、低风险可撤销标注）
- [x] 确认行动（含改写标题）→ 经动作总线创建任务（统一执行记录落 `aiActionExecutions`）→ 信内状态与 `actionExecutionId` 回写正确
- [x] 「撤销写入」→ 任务移入回收站 → 信状态回 suggested → 可再次确认
- [x] 拒绝路径不产生任何任务与执行记录（原行为保持）
- [x] 执行失败或风险裁决 blocked 时弹窗内明确提示，不落库不改信
- [x] 生成反思信时 lastWeek 素材含对账行（确认数/完成数/未完成清单/AI 撤销清单），system prompt 要求温和不问责措辞
- [x] 信内出现「AI 操作周记」小节：摘要行 + 逐条列表 + 已撤销标注 + 本地口径说明；无操作时显示空态
- [x] `aiOperationDigest` 为生成时快照存信；当周有记录时 `derivedFrom` 含 `aiActionExecutions`
- [x] 心理域红线：注册表/执行器/生成器零新增删除或修改反思信/记忆卡/聊天记录的条目（grep 审计通过）；`SYNC_DOMAINS` 零变化（既有 privacy 测试继续通过）
- [x] 周记与对账素材不进模型 prompt（`buildReflectionUserPrompt` 入参结构不含 digest，prompt 断言不含 `AI 操作周记`/`aiActionExecutions`）
- [x] 硬删/批量/同步/账号/Key/设置阻断不变（既有安全测试零改动通过）
- [x] 信笺视觉不重做；新 UI 中文无乱码；lint / test / build / dev 全绿（build/dev 见切片 3 记录）
- [x] docs/ai 与 docs/product 同步更新

## 9. 自检记录（2026-10-11）

- 涉及文件与行为均来自对当前代码的直接阅读（§1 行号为调查当日实测）；无 `TBD`、无占位路径、验证命令均为仓库既有脚本。
- 类型新增全部向后兼容（可选字段），`electron/db.ts` 无需改动（新字段随 JSON 快照存取，`normalizeSnapshot` 不做逐字段校验）。
- 单行动模型下 `audit.total` 恒为 1，是有意收缩（§2 非目标 6），不是缺陷。
- 风险边界复核：`decideAIActionExecutionMode` 对 `reflection-action:{id}` 提案照常生效（未注册工具、参数缺 title、bulk args 均会 blocked）；本批不触碰 blocked 关键词表。
- 与聊天链路共用 `aiActionProposals/aiActionExecutions` 集合的影响面：聊天按 sessionId 过滤，`reflection-letter` 虚拟会话不进任何聊天会话列表；`clearSessionMessages` 按 sessionId 清理，不会误清反思信记录。
