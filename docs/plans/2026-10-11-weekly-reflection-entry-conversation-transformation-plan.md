# 周复盘入口与形态转型实施计划（复盘从独立页面到智能体能力）

- 创建日期：2026-10-11
- 状态：已自检，待实施（本文档即 AGENTS.md 要求的计划先行文档）
- 用户拍板（2026-10-11）：
  1. 转型完成后移除侧边栏「周反思信」独立导航项（当前 key='13'），功能并入新入口；历史信件数据保留，可回看
  2. 第二入口做成对话快捷指令：在 AI 对话里一键发起本周复盘（智能体工作台建成前先落此形态，预留扩展）
  3. 定时任务：触发时间只允许在周五、周六、周日、周一四天中由用户自选；复盘范围 = 设定时刻往前倒推 7 天的滚动窗口（不再对齐自然周）
- 上游（直接复用不重建）：
  - `docs/plans/2026-10-11-reflection-letter-operation-loop-implementation-plan.md`（反思信 × 操作层闭环，§7 有实施记录；本批在其之上做入口与形态转型）
  - `docs/plans/2026-10-10-weekly-reflection-letter-mvp-implementation-plan.md`（反思信数据结构）
  - `docs/plans/2026-10-10-personal-ai-product-definition-and-data-classification.md`（S1/S2 隐私契约，不可违背）
  - `docs/ai/GUARDRAILS.md` §2.8（周历 `.figma/24_295` 高拟真 Gate，改周历面板必须执行）

## 0. 拍板歧义处理记录

- 用户原话写作「3天内」但实际列出周五、周六、周日、周一**四天**。按四天可选实现（`monday | friday | saturday | sunday`），本条为唯一记录，不再追问。
- 「手动触发为默认，可选定时任务」：定时默认关闭（`enabled: false`），开启后每周最多提示一次，仅在应用内出现轻提示，不做系统通知、不做每日推送。

## 1. 现状基线（实施前调查结论）

### 1.1 反思信现有链路（全部保留复用）

- 数据层：`ReflectionLetter`（`src/types/index.ts`，含 `suggestedAction.actionExecutionId`、`aiOperationDigest`、`lastWeekReview`、`privacyLevel: 'S1-local'`、`derivedFrom`）；命令 `src/commands/reflectionLetters.ts`（`saveReflectionLetter` 按 `weekStart` upsert / `updateReflectionLetterAction` patch / `listActiveReflectionLetters` / `softDeleteReflectionLetter`）；仓库 `src/repositories/reflectionLetterRepository.ts`。
- 聚合器：`src/services/weeklyReflectionPack.ts` 的 `buildWeeklyReflectionPack(snapshot, { weekStart, weekEnd })`——输入已经是任意日期区间（自然周只是调用方传的值），`lastWeek.audit`（`resolveLastWeekAudit`）承载上周行动对账，是本批必须保住的锚点。
- AI 生成：`src/services/aiClient.ts` `runReflection` → IPC `aiGenerateReflectionLetter`（`electron/ai/reflection.ts`）；输入 `AIReflectionLetterInput { providerPreset, baseUrl?, model?, currentDate, timezone, weekPack }`。
- 独立页面：`src/pages/WeeklyReflection/index.tsx`（生成预览弹窗 = 外发确认的语义来源：覆盖度清单 + 日记摘要默认关闭开关 + 上周行动提示；行动确认弹窗含改写标题；确认走 `buildReflectionActionProposal` → `decideAIActionExecutionMode` → `executeAIActionProposal` → `saveProposals/saveExecution` → 回写信件；撤销走 `readAllExecutions` → `undoAIActionExecution` → 信状态回 suggested）。提案构造参数：虚拟会话 `sessionId: 'reflection-letter'`、稳定 id `reflection-action:{letterId}`、`toolName: 'task.create'`、`planDate = weekEnd + 1 天`。
- 入口：`App.tsx` 导航 key='13'（`initialItems`、`SCENIC_PAGE_KEYS`、`SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS`、`renderContent` 分支、lazy import）。

### 1.2 AI 对话链路（复盘对话化的宿主）

- 编排器 `src/services/aiChatOrchestrator.ts`：`runAIChatTurn` 管线为 联网搜索 → 动作提案 → 本地查询 → advice → recall → capture，全部依赖注入、返回纯数据（消息/提案/执行/澄清），**持久化由页面做**（`persistChatTurnResult`）。
- 页面 `src/pages/AIAssistant/index.tsx`：
  - 入口消费：`initialIntent: 'parse' | 'recall' | 'coach'` 只做预填输入（`recall`/`coach` 预填 composer，`parse` 预填输入区），没有自动发送先例；
  - 快捷指令：`ComposerBar quickPhrases={['总结今天','规划明天','回看最近记录']}` → `handleQuickPhrase` 仅 setComposerText+setInput（不发送）；
  - 确认链路：`onConfirmProposal`（execute → saveProposals+saveExecution → hydrate）/`onRejectProposal`/`onUndoExecution`，只认提案 id，不认识信件；
  - 消息块渲染：`ChatMessageList.renderBlock` 按 `AIChatBlock.kind` 分支（`src/shared/ai/chatTypes.test.ts` 对 kind 数组有精确断言，新增 kind 必须同步更新该测试）。
- 仓库 `src/repositories/aiChatRepository.ts`：消息 200 条保留上限（`retainLatestMessages`）；`readProposals(sessionId)` 按「消息可见」过滤提案——**消息被淘汰/清空后提案卡即消失**，这正是信件必须当账本的原因；`saveProposals` 按 id upsert。
- 入口上下文：`AIAssistantLaunchRequest`（`src/types/ai.ts`）+ `buildAIAssistantLaunchRequest`（`src/shared/ai/entrySourceUi.ts`）；`source: 'calendar'` 已存在（周历 AI 助手按钮在用），`sourceState.viewedDate` 记录查看中的日期。

### 1.3 周历面板（Figma 高拟真页）

- 页面 `src/pages/Calendar/index.tsx`：`.figma/24_295` 高拟真场景（`calendar-figma-scene`），工具栏含既有按钮「本周总结」（`data-testid="calendar-open-weekly-review"`，Figma 资产图标），当前点击打开手写周回顾弹窗 `WeeklyReviewModal`（`weeklyReviews` 实体，S0 同步域，**与反思信是两个不同实体，本批不动手写周回顾功能本身**）。
- 弹窗体系：`WeeklyReviewModal` 已用 `greenhouseModalCompatClassNames`（`src/components/greenhouse-modal`）温室弹窗兼容层——这是本批新弹层的既定先例，不引入新的通用样式。
- `getWeekRange(date, startOfWeek)`（`src/pages/Calendar/utils.ts`）：isoWeek 周一起周日止。
- 周历页已有 `onOpenAIAssistant` 通道（AI 助手按钮 → `buildAIAssistantLaunchRequest('calendar', {...})` → App `handleOpenAIAssistant` 打开抽屉）。

### 1.4 设置与定时基础

- `AppSettings['ai']` 位于 **DeviceSettings**（`src/shared/settings.ts` `DEFAULT_DEVICE_SETTINGS.ai`，`src/types/index.ts`），设备级、不进 UserSettings 同步封套——定时配置放这里是结构性安全（设置同步白名单不含 device 段）。
- 无现成调度器；项目原则（P5/硬边界）禁止后台监录与系统通知，定时只能在应用内做「到点轻提示」。

### 1.5 测试现状

- 既有相关测试：`src/pages/WeeklyReflection/index.test.tsx`（页面生成/行动链路，切片 4 随页面移除而退役，其覆盖在切片 1/2 由聊天链路与周复盘中心测试承接）、`src/services/weeklyReflectionPack.test.ts`、`src/commands/reflectionLetters.test.ts`、`src/services/aiChatOrchestrator.test.ts`、`src/shared/ai/chatTypes.test.ts`（块 kind 精确断言）、`src/pages/Calendar/Calendar.weeklyReviewEntry.test.tsx`（本周总结按钮入口）、`src/services/syncDomains.privacy.test.ts`（S1 域永不进同步，零改动必须继续通过）。
- 基线既有失败：`Statistics.exportPath.test.tsx` 2 例（与本批无关，不修不误判）。

## 2. 目标与范围

**目标**：把周复盘从「藏在导航里的独立页面」转型为「长在高频语境里的智能体能力」——

1. **入口一（周历面板的周总结）**：周历工具栏「本周总结」按钮升级为打开「周复盘中心」弹层：一键发起 AI 复盘对话、查看历史信件（可回看、可继续确认/撤销行动）、配置可选定时提醒、保留手写周回顾次入口。
2. **入口二（AI 对话快捷指令）**：AI 对话输入区新增「本周复盘」快捷指令；点击（或从周历发起）→ 一次外发范围确认 → 自动发送复盘指令 → 对话流内生成复盘信并渲染 → 行动提案卡在对话流内确认/拒绝/撤销。
3. **形态转型**：两个入口本质都是发起一次 AI 复盘对话；转型完成后移除侧边栏「周反思信」导航项（key='13'），历史信件从周复盘中心回看。
4. **窗口语义迁移**：复盘范围从自然周改为「锚点时刻往前倒推 7 天」的滚动窗口；定时触发与手动触发同语义。
5. **定时任务（可选）**：仅周五/六/日/周一可选中，每周最多一次，应用内轻提示，默认关闭。

**非目标（硬边界）**：

1. 心理域红线不变：反思信与派生物 S1 本地存储、永不进同步、外发走预览确认；不新增任何 AI 删除/修改反思信/记忆卡/聊天记录的动作；硬删除/批量/同步/账号/API Key/设置类动作维持永久阻断。
2. 手写周回顾（`weeklyReviews`，S0）功能保留，仅入口降为周复盘中心的次入口。
3. 聊天消息的淘汰机制不改（200 条上限是信件必须当账本的论据，不是要修的问题）。
4. 智能体工作台的专门复盘区域不做（预留：入口形态即 launch intent，未来工作台直接复用）。
5. 不动知宁仓库；不改 `SYNC_DOMAINS`；不改 blocked 关键词表。
6. 周历工具栏 Figma 结构零改动（按钮外观、资产、位置不变，只改 onClick 行为）。

## 3. 两个必须先想清楚的数据语义问题（结论）

### 3.a 结构化留存不可断（结论：信是唯一账本，对话只是形式）

- **每次复盘的结论（观察、行动建议及确认状态、对账结果、AI 操作周记）仍必须落 `reflectionLetters` 实体**。理由：聊天消息有 200 条保留上限且可被「清消息」淘汰，`readProposals(sessionId)` 按消息可见性过滤，提案卡会随消息消失；信是下周对账（`lastWeek.audit`）的唯一锚点，chat 不是。
- **行动确认在对话流内走既有动作提案链路**：编排器为信构造 `task.create` 提案（复用上一批 `buildReflectionActionProposal` 的构造逻辑，迁入共享桥接服务），绑定**当前聊天会话** `sessionId` 与 assistant 消息 `messageId`（经 `replacePendingProposalMessageId` 落位），提案 id 保持稳定约定 **`reflection-action:{letterId}`**。
- **提案 id 前缀是聊天确认链路与信件之间的反查协议**：`onConfirmProposal`/`onRejectProposal`/`onUndoExecution` 在既有流程完成后，检测 `proposal.id.startsWith('reflection-action:')` → 取 letterId → 经共享桥接服务回写 `updateReflectionLetterAction`（确认→`confirmed` + `confirmedTaskId`/`actionExecutionId`；拒绝→`rejected`；撤销→回 `suggested` 并清句柄）。聊天卡片消失后，信的状态与撤销句柄仍在，可从周复盘中心继续操作（闭环不可断）。
- 桥接服务 `src/services/reflectionActionBridge.ts` 同时服务两个宿主（聊天确认链路、周复盘中心历史信件操作），上一批反思信页面的构造/确认/撤销逻辑迁入此处，页面不再各持一份。

### 3.b 窗口语义迁移（结论：字段不迁移，语义升级为「窗口起止」）

- **窗口定义**：新增纯函数 `resolveReflectionWindow(anchorDate: string): { weekStart, weekEnd }`——`weekEnd = anchorDate`，`weekStart = anchorDate - 6 天`（含锚点当天共 7 天，「往前倒推 7 天」取闭区间口径）。
- **字段兼容**：`ReflectionLetter.weekStart/weekEnd` 字段名与格式（YYYY-MM-DD）不变，语义从「自然周起止」升级为「复盘窗口起止」。存量历史信（自然周语义）的字段值本来就是合法的窗口起止，**无需任何数据迁移**，回看展示「{weekStart} 至 {weekEnd}」不受影响；`saveReflectionLetter` 的按 `weekStart` upsert 语义在新口径下即「按窗口 upsert」（同窗口重新生成覆盖），行为连续。
- **上一份复盘记录的判定**：改为「最近一封 active 信且 `letter.weekEnd < 当前窗口 weekStart`」（窗口不重叠）。比现有 `letter.weekStart < weekStart` 更严谨：滚动窗口下两次复盘间隔可能小于 7 天，按 weekStart 比较会把窗口与本次重叠的近期信误当对账对象，按 weekEnd 比较保证对账对象严格在本次窗口之前。对现有自然周历史信该条件与旧条件等价（自然周 weekEnd=周日 < 下周一恒成立），**对账行为对存量数据零变化**。
- **周历入口展示窗口与周历自然周的对齐口径**：锚点 = `min(所查看自然周的周日, 今天)`。查看过去周 → 窗口恰为该自然周（周一起周日止，与用户在周历上看到的周完全对齐）；查看本周 → 锚点即今天，窗口为今天往前 7 天（滚动语义）。窗口在发起确认弹层中明示（「将回顾 X 至 Y 共 7 天」），不依赖用户推断。
- **快捷指令/定时触发**：锚点 = 触发当天（设定时刻）。

## 4. 架构取舍（含方案级比较）

### 4.1 总路线比较（Gate 2.4 方案级评估）

| 路线 | 描述 | 评估 |
|---|---|---|
| 局部补丁 | 保留独立页面，仅把生成按钮挂到周历和聊天里（iframe 式嵌入或跳转） | 复盘仍是「页面心智」，聊天里没有行动确认闭环，对账与操作层割裂；与「转型为智能体能力」的拍板方向直接冲突，放弃 |
| 重写一个对话式复盘引擎 | 为复盘单开一套会话状态机与消息流 | 复制聊天编排器/提案/执行链路，产生第二套动作语义，违背「统一动作总线」既有边界，放弃 |
| **选定：复盘作为聊天编排器的一等分支** | 新增 `weekly-reflection` launch intent + 编排器 `handleWeeklyReflection` 分支，生成结果仍落信件实体，行动确认复用既有提案卡与总线 | 复用会话/消息/提案/执行/撤销全套既有链路；信件实体保持唯一账本；未来智能体工作台可直接复用同一 intent，不锁死演进路径 |

### 4.2 关键决策

| # | 决策 | 理由（含放弃项） |
|---|---|---|
| A | 编排器新增 `handleWeeklyReflection` 分支（文本匹配 `/本周复盘\|周复盘\|生成反思信/`，快捷指令与周历入口发送规范文本「帮我做本周复盘」），放在管线最前（联网搜索之前） | 专用指令必须确定性命中，不能落到 capture 分支被误解析；自由输入命中文案的兜底行为在文档中声明。放弃：给 AI 加工具让模型自己决定何时复盘（不可控、违背低频原则） |
| B | 编排器返回值扩展 `reflectionLetter?: SaveReflectionLetterInput`，持久化仍由页面 `persistChatTurnResult` 之后的流程做（保持「编排器纯数据、页面管持久化」的既有分工）；`SaveReflectionLetterInput` 增加可选 `id`（编排器先生成 letterId，提案 id 与消息块引用才能稳定） | 与 proposals/executions 的持久化模式一致；命令层 upsert 以 weekStart 优先、id 仅作新建时的指定，向后兼容 |
| C | 消息块新增 `{ kind: 'reflection-letter'; letterId }`，`ChatMessageList` 以只读信件正文卡渲染（从信件实体查数据，信被重新生成后历史消息显示最新版内容） | 聊天内看到复盘全文是「对话形式」的核心体验；块只存 letterId 不存正文，消息淘汰不影响信，信更新不产生消息版本分裂。放弃：把信全文塞进消息 text（重复存储、外发面扩大） |
| D | 信内行动在聊天中的确认=按提案原样确认（`confirmed`）；**改写标题交互保留在周复盘中心的历史信件操作里**（沿用上一批弹窗 textarea 逻辑迁移） | `ActionProposalCards` 无参数编辑能力且属既有功能原型壳层；改写是低频需求，历史信件操作路径完全覆盖；避免本批改造提案卡组件扩大爆炸半径 |
| E | 外发确认沿用独立页面的预览语义（覆盖度清单 + 日记摘要默认关 + 上周行动提示），在 AI 对话页新增一次性确认弹层；确认后**会话级记忆**（页面 state），同会话再次触发不重复追问 | 拍板要求「确认一次、会话内沿用」；语义与既有预览清单完全一致，不新造口径 |
| F | 周历「本周总结」按钮 onClick 改为打开「周复盘中心」弹层（`greenhouseModalCompatClassNames` 温室弹窗兼容层，同 `WeeklyReviewModal` 先例）；工具栏 Figma 结构与资产零改动 | 弹层要承载「发起对话 + 历史回看 + 定时设置 + 手写周回顾次入口」四个职责，直接发起对话会让历史回看无处安放；温室弹窗兼容层是该 Figma 页已确立的弹窗形态，不违反高拟真 Gate（Gate 约束的是页面场景结构与贴图，弹窗层已有成熟先例） |
| G | 定时配置存 `DeviceSettings.ai.weeklyReflectionSchedule`（设备级，天然不进同步）；到点检查在 App 壳层做（挂载时 + 运行中每 30 分钟轮询本地时钟），到点在应用内顶部出现轻提示条 | 设置同步白名单不含 device 段，结构性满足 S1 派生配置不外传；不做主进程调度/系统通知/托盘推送，最小化边界。放弃：electron 主进程定时器（跨进程新增 IPC 面，收益为零） |
| H | 页面退役采用「迁移后删除」：`ReflectionLetterView`/信笺样式/`letterLabels`/`coverageRows` 迁至 `src/components/reflection-letter/`，`src/pages/WeeklyReflection/index.tsx` 及其测试随导航移除一并删除 | 保留死页面会留下第二个可触发生成的入口，违背「转型完成」的拍板；组件迁移让聊天卡与周复盘中心共用一套信件渲染 |
| I | 周复盘中心的历史信件行动操作走 `reflectionActionBridge`（提案 → 风险裁决 → 总线执行 → 回写信件），与聊天确认链路同源 | 「行动确认走动作总线」闭环不可断；两个宿主一份逻辑，防止语义漂移 |

## 5. 涉及文件与职责

| 文件 | 职责变化 |
|---|---|
| `src/services/reflectionWindow.ts`（新建） | `resolveReflectionWindow(anchorDate)`、`resolveCalendarReflectionAnchor(viewedWeekEnd, today)`、`findPreviousReflectionLetter(letters, windowStart)` 纯函数 |
| `src/services/reflectionActionBridge.ts`（新建） | `buildReflectionLetterProposal(letter, {nowIso})`、`confirmReflectionLetterAction({letter, finalTitle?})`、`rejectReflectionLetterAction(letterId)`、`undoReflectionLetterAction(letter)`、`isReflectionProposalId(id)`/`parseReflectionLetterId(id)` |
| `src/services/weeklyReflectionPack.ts` | `resolveLastWeekReflection` 判定改为 `weekEnd < weekStart`（对账锚点保住，行为对存量不变） |
| `src/services/aiChatOrchestrator.ts` | 新增 `handleWeeklyReflection` 分支与 `runReflection`/`buildWeeklyReflectionPack` 依赖注入；`RunAIChatTurnResult` 扩展 `reflectionLetter?` |
| `src/pages/AIAssistant/index.tsx` | `weekly-reflection` intent 消费（确认弹层 + 自动发送）；快捷指令「本周复盘」；`persistChatTurnResult` 落信件；确认/拒绝/撤销链路接桥接服务回写信件；加载信件列表供渲染 |
| `src/components/AIAssistant/ChatMessageList.tsx` | 新增 `reflection-letter` 块渲染（信件只读正文卡）；新增 `reflectionLetters` prop |
| `src/components/AIAssistant/ReflectionConsentModal.tsx`（新建） | 复盘外发确认弹层（复用 `COVERAGE_ROWS` + 日记摘要开关语义） |
| `src/components/reflection-letter/*`（切片 4 迁移自 `src/pages/WeeklyReflection/components|*`） | `ReflectionLetterView`（信件全文，周复盘中心复用）、`ReflectionLetterBody`（从 View 抽出的只读正文，聊天卡复用）、`WeeklyReflectionScene.css`、`letterLabels.ts`、`coverageRows.ts` |
| `src/pages/Calendar/components/WeeklyReflectionLauncherModal.tsx`（新建） | 周复盘中心：发起 AI 复盘（带窗口与锚点语义）、历史信件列表/查看/行动操作、定时提醒设置、手写周回顾次入口 |
| `src/pages/Calendar/index.tsx` | 「本周总结」按钮 onClick 改为打开周复盘中心；传入查看周锚点 |
| `src/types/ai.ts` | `AIAssistantLaunchIntent` 加 `'weekly-reflection'`；`AIChatBlock` 加 `reflection-letter` 块 |
| `src/types/index.ts` + `src/shared/settings.ts` | `AppSettings['ai'].weeklyReflectionSchedule?`（`{ enabled; weekday: 'monday'\|'friday'\|'saturday'\|'sunday'; lastPromptedDate?: string }`）+ 默认值合并 |
| `src/commands/reflectionLetters.ts` | `SaveReflectionLetterInput` 增加可选 `id` |
| `src/services/weeklyReflectionSchedule.ts`（新建） | `isWeeklyReflectionDue({schedule, today, letters})`、`REFLECTION_SCHEDULE_WEEKDAYS` 常量与中文标签 |
| `src/App.tsx` | 切片 3：到点轻提示条；切片 4：移除 key='13' 导航项/scenic 集合/render 分支/lazy import |
| 测试 | `reflectionWindow.test.ts`、`reflectionActionBridge.test.ts`、`weeklyReflectionSchedule.test.ts`（新建）；`aiChatOrchestrator.test.ts`、`chatTypes.test.ts`、`weeklyReflectionPack.test.ts`、`reflectionLetters.test.ts`、`Calendar.weeklyReviewEntry.test.tsx`、`Calendar.weeklyReflectionLauncher.test.tsx`（新建）、AIAssistant 聊天复盘链路测试（新建 `AIAssistant.weeklyReflectionChat.test.tsx`）扩展 |

## 6. 原子步骤（五切片，按序实施，每片 lint+test 全绿再进下一片）

### 切片 0：窗口语义数据层 + 动作桥接服务（纯逻辑，无 UI 变化）

1. 新建 `src/services/reflectionWindow.ts`：
   - `resolveReflectionWindow(anchorDate: string): { weekStart: string; weekEnd: string }`（weekEnd=锚点，weekStart=锚点-6 天；dayjs 计算，无 isoWeek 依赖）；
   - `resolveCalendarReflectionAnchor(viewedWeekEnd: string, today: string): string`（`min(viewedWeekEnd, today)` 字符串比较即可，格式恒 YYYY-MM-DD）；
   - `findPreviousReflectionLetter(letters: ReflectionLetter[], windowStart: string)`：active、`weekEnd < windowStart`、按 `weekEnd` 取最近（与 weeklyReflectionPack 内部实现语义一致）。
2. `src/services/weeklyReflectionPack.ts`：`resolveLastWeekReflection` 过滤条件 `letter.weekStart < weekStart` → `letter.weekEnd < weekStart`（`lastWeek.audit` 其余逻辑零改动）。
3. `src/types/ai.ts`：`AIAssistantLaunchIntent` 加 `'weekly-reflection'`；`AIChatBlock` 联合加 `{ kind: 'reflection-letter'; letterId: string }`。
4. `src/types/index.ts` + `src/shared/settings.ts`：`ai.weeklyReflectionSchedule?: { enabled: boolean; weekday: ReflectionScheduleWeekday; lastPromptedDate?: string | null }`（导出 `ReflectionScheduleWeekday` 类型）；`DEFAULT_DEVICE_SETTINGS.ai` 补默认值（`enabled: false, weekday: 'sunday', lastPromptedDate: null`）；核对 `normalizeAppSettings` 的 ai 段合并透传新字段。
5. `src/commands/reflectionLetters.ts`：`SaveReflectionLetterInput` 加 `id?: string`；`saveReflectionLetter` 新建时用 `input.id ?? createId()`（upsert 仍按 weekStart 匹配优先）；扩展 `reflectionLetters.test.ts`（显式 id 生效 / 不传沿用自增 / 同窗口覆盖仍按 weekStart）。
6. 新建 `src/services/reflectionActionBridge.ts`（§4.2-D/I）：把 `src/pages/WeeklyReflection/index.tsx` 中 `buildReflectionActionProposal`、`readTaskCreateRollbackTaskId`、确认/拒绝/撤销流程迁入为可复用函数；确认支持可选 `finalTitle`（传入且不同则 status='rewritten' + rewrittenTitle）。页面本切片暂不动（切片 1 起聊天侧使用，切片 4 页面删除）。
7. 新建测试：`src/services/reflectionWindow.test.ts`（7 天窗口边界、跨月/跨年、日历锚点 min 语义、上一封信判定含「窗口重叠信排除」「自然周历史信兼容」）、`src/services/reflectionActionBridge.test.ts`（提案构造参数合同、确认/改写/拒绝/撤销回写）；`src/services/weeklyReflectionPack.test.ts` 补滚动窗口用例（锚点倒推窗口聚合 + 重叠窗口信不当对账对象）。
8. 更新 `src/shared/ai/chatTypes.test.ts` 块 kind 精确断言（加 `reflection-letter`）。
9. 验证：`npm run lint && npm run test`。

### 切片 1：复盘对话化（编排器分支 + 聊天入口 + 确认链路回写）

1. `src/services/aiChatOrchestrator.ts`：
   - deps 加 `runReflection?: typeof aiClientService.runReflection`、`buildReflectionPack?: typeof buildWeeklyReflectionPack`（默认值接真实实现）；
   - 新增 `handleWeeklyReflection`：文本匹配 `/本周复盘|周复盘|生成反思信/` → `resolveReflectionWindow(input.activeDate)`（activeDate 即锚点，缺省今天）→ `buildWeeklyReflectionPack(snapshot, window)` → `runReflection`（timezone 取 `Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'`）→ 失败返回 warning 块文本（不走 throw）；成功则 `buildAIOperationDigest` 快照 + 组装 `SaveReflectionLetterInput`（`id: createId()`、derivedFrom 按 digest 追加、lastWeekReview 映射）+ 构造行动提案（桥接服务，`sessionId: input.sessionId`、`messageId: 'assistant-message-pending'`）+ 块 `[{kind:'text', text:'这是基于你近 7 天记录的本周复盘，行动建议在下方卡片，确认后才会写入任务。'}, {kind:'reflection-letter', letterId}, {kind:'action-proposal', proposalIds}]`；
   - 分支插在 `runAIChatTurn` 管线最前；`RunAIChatTurnResult` 加 `reflectionLetter?: SaveReflectionLetterInput`。
2. `src/components/AIAssistant/ReflectionConsentModal.tsx`（新建）：外发确认弹层——窗口日期区间、`COVERAGE_ROWS` 覆盖度清单、日记摘要开关（默认关）、上周行动提示、数据只存本机说明；props：`pack`/`open`/`loading`/`onConfirm(includeJournalExcerpts)`/`onCancel`。
3. `src/pages/AIAssistant/index.tsx`：
   - state 加 `reflectionConsent: { includeJournalExcerpts: boolean; confirmed: boolean } | null`、`reflectionConsentOpen`、`reflectionConsentPack`；
   - 入口消费 effect 加 `initialIntent === 'weekly-reflection'` 分支：`parseReady` 才继续，否则 `setWriteFeedback` 提示未配置；已确认过（`reflectionConsent?.confirmed`）→ 直接 `chatController.sendMessage('帮我做本周复盘')`；否则取 snapshot 构建 pack（窗口按 `effectiveActiveDate` 锚点）→ 打开确认弹层；
   - `handleQuickPhrase('本周复盘')` 特判走同一入口；
   - `ComposerBar quickPhrases` 数组加 `'本周复盘'`；
   - 确认弹层 onConfirm：记录 `reflectionConsent` → `chatController.sendMessage`（编排器以 `effectiveActiveDate` 为锚点，pack 的 includeJournalExcerpts 由编排器内部重建——见步骤 4 的输入扩展）；
   - `persistChatTurnResult` 后：`result.reflectionLetter` 存在 → `saveReflectionLetter` → 刷新页面级信件列表（新增 `reflectionLetters` state，挂载时 `listActiveReflectionLetters`）；
   - `onConfirmProposal`/`onRejectProposal`/`onUndoExecution` 尾部接桥接服务回写信件（`isReflectionProposalId` 判定），并刷新信件列表。
4. `src/services/aiChatOrchestrator.ts` 输入扩展：`RunAIChatTurnInput` 加 `reflectionOptions?: { includeJournalExcerpts: boolean }`（确认弹层的用户选择传给 pack 构建；缺省 false）。
5. `src/components/AIAssistant/ChatMessageList.tsx`：props 加 `reflectionLetters?: ReflectionLetter[]`；`reflection-letter` 块渲染只读信件卡（切片 4 迁移后用 `ReflectionLetterBody`，本切片先内联最小实现：窗口、观察列表含证据与数据充分度标签、上周回顾、AI 操作周记、鼓励位，复用信笺样式类）。
6. 新建 `src/pages/AIAssistant/AIAssistant.weeklyReflectionChat.test.tsx`：mock `runReflection`/`saveReflectionLetter`/executor/repository——快捷指令点击出现确认弹层且日记摘要默认关；确认后自动发送且编排器收到 `reflectionOptions`；生成成功后消息含 `reflection-letter` 块与提案卡、`saveReflectionLetter` 被调；确认提案后信回写 `confirmed`+`actionExecutionId`；撤销后信回 `suggested`；同会话二次触发不再弹确认。
7. `src/services/aiChatOrchestrator.test.ts` 扩展：命中分支（规范文本/自由文本）、不命中（普通 coach 问题不受影响）、生成失败 warning 路径、提案参数合同（真实 riskPolicy 不 mock）。
8. 验证：`npm run lint && npm run test`。

### 切片 2：周历面板周复盘中心（Figma 高拟真 Gate 适用切片）

1. **Figma Gate 资产核对（改动前）**：本切片不新增/删除任何 `.figma/24_295` 场景素材，不触碰 `calendar-figma-toolbar` 结构与 `calendarFigmaAssets` 引用；新弹层使用 `greenhouseModalCompatClassNames`（`WeeklyReviewModal` 同款温室弹窗兼容层）+ `weekly-reflection-*` 既有信笺样式类，不引入通用 AntD 卡片拼装页面结构。
2. 新建 `src/pages/Calendar/components/WeeklyReflectionLauncherModal.tsx`：
   - 头部：查看周窗口说明（`resolveCalendarReflectionAnchor` → `resolveReflectionWindow` 得到「X 至 Y 共 7 天」；过去周显示自然周对齐说明）；
   - 主区：本窗口已有信 → 摘要状态 + 「重新发起本周 AI 复盘」；无信 → 「发起 AI 复盘对话」；点击 → `onOpenAIAssistant(buildAIAssistantLaunchRequest('calendar', { initialIntent: 'weekly-reflection', activeDate: 锚点, suggestedInput: '帮我做本周复盘', sourceState: { viewedDate } }))` 并关闭弹层（App 层开抽屉）；
   - 历史信件区：`listActiveReflectionLetters` 倒序列表（窗口 + 生成日期 + 行动状态 Tag）；点击展开 `ReflectionLetterView`（页面级完整渲染，行动确认弹窗含改写标题逻辑从旧页面迁入，走 `reflectionActionBridge`）；
   - 定时提醒区（折叠/次要）：开关 + 周五/六/日/周一选择（`updateDeviceSettings({ ai: { weeklyReflectionSchedule: {...} } })`），文案注明「每周最多提醒一次，仅应用内提示」；
   - 次入口：「手写周回顾」按钮 → 打开既有 `WeeklyReviewModal`（原功能保留）。
3. `src/pages/Calendar/index.tsx`：「本周总结」按钮 onClick 改为 `setReflectionLauncherVisible(true)`（保留原 `data-testid="calendar-open-weekly-review"` 不变）；渲染弹层并传入 `onOpenAIAssistant`、查看周起止。
4. 页面测试 `src/pages/Calendar/Calendar.weeklyReflectionLauncher.test.tsx`：按钮打开弹层；过去周/本周锚点与窗口文案；发起对话的 launch request 参数（source/intent/activeDate/suggestedInput）；历史列表渲染与行动确认走桥接（mock executor）；定时设置持久化调用；手写周回顾次入口打开原弹窗。
5. `Calendar.weeklyReviewEntry.test.tsx` 同步：原「打开手写周回顾弹窗」断言改为「打开周复盘中心」+ 次入口路径。
6. **视觉 QA（Gate 要求）**：`npm run dev` 起应用后用 Playwright 截图周历页（弹层开/关两态），至少 `1920x1080` 与 `1180x860`，产出 `artifacts/visual-qa/figma-greenhouse/calendar-reflection-launcher-*.png` + 差异说明；核对工具栏按钮/贴图/full-bleed 无任何位移或样式漂移，弹层中文无乱码。截图交 visual-judge 复核。
7. 验证：`npm run lint && npm run test`。

### 切片 3：定时任务（应用内低频轻提示）

1. 新建 `src/services/weeklyReflectionSchedule.ts`：`REFLECTION_SCHEDULE_WEEKDAY_OPTIONS`（`[{value:'friday',label:'周五'},{value:'saturday',label:'周六'},{value:'sunday',label:'周日'},{value:'monday',label:'周一'}]`）、`weekdayToDate(value)`（fri=5/sat=6/sun=0/mon=1）、`isWeeklyReflectionDue({ schedule, today, letters })`：`enabled && weekdayToDate(schedule.weekday)===today.day() && schedule.lastPromptedDate !== today && 无 active 信覆盖今天（weekStart<=today<=weekEnd）`；`markWeeklyReflectionPrompted(schedule, today)` 返回新配置。
2. `src/App.tsx`：挂载时 + 30 分钟间隔读 settings 判 due；due 时在内容区顶部渲染轻提示条（antd Alert，文案「今天是设定的周复盘日，可以花几分钟和 AI 聊聊这七天」+「发起复盘」+「今天不再提醒」）；发起 → `handleOpenAIAssistant(buildAIAssistantLaunchRequest('ai-assistant', { initialIntent: 'weekly-reflection', suggestedInput: '帮我做本周复盘', activeDate: 今天 }))`；出现即写 `lastPromptedDate=今天`（`updateDeviceSettings`），两个按钮都仅收起提示条（本周不再触发由 lastPromptedDate + 窗口信判定保证每周最多一次）。
3. `src/pages/Calendar/components/WeeklyReflectionLauncherModal.tsx` 定时区改用 `weeklyReflectionSchedule.ts` 的常量与类型（保持单一来源）。
4. 新建 `src/services/weeklyReflectionSchedule.test.ts`：四天可选、非设定日不触发、已提示当日不重复、窗口内已有信不触发、未启用不触发。
5. App 层测试从简（due 判定已由纯函数覆盖；提示条渲染纳入切片 4 收尾的启动验证人工核对 + lint/test）。
6. 验证：`npm run lint && npm run test`。

### 切片 4：移除导航项 + 组件迁移 + 文档同步

1. 组件迁移：`src/pages/WeeklyReflection/components/ReflectionLetterView.tsx`、`WeeklyReflectionScene.css`、`letterLabels.ts`、`coverageRows.ts` 迁至 `src/components/reflection-letter/`；从 `ReflectionLetterView` 抽出 `ReflectionLetterBody`（只读正文：观察/上周回顾/AI 操作周记/鼓励位），View = 头部 + Body + 行动区 + 页脚；切片 1 的聊天卡内联实现改用 `ReflectionLetterBody`；更新 AIAssistant/Calendar 导入路径。
2. 删除 `src/pages/WeeklyReflection/index.tsx` 与 `index.test.tsx`（生成入口已由两新入口承接；行动确认弹窗逻辑已于切片 2 迁入周复盘中心）。
3. `src/App.tsx`：`initialItems` 移除 key='13'；`SCENIC_PAGE_KEYS`/`SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS` 移除 '13'；`renderContent` 移除 '13' 分支与 `WeeklyReflectionPage` lazy import；全仓 grep `'13'`/`WeeklyReflection` 确认无悬挂引用。
4. 心理域红线审计：grep 确认 actionRegistry/executor/生成器零新增删除/修改信件类条目；`SYNC_DOMAINS` 零变化（privacy 测试继续通过）。
5. 文档同步：
   - `docs/ai/FEATURE_MAP.md`：周反思信条目改写为「周复盘（对话式）」两入口 + 关键文件；
   - `docs/ai/LOCATIONS.md`：入口与组件新位置；
   - `docs/product/modules/weekly-reflection.md`：形态转型（两入口、窗口语义、定时、历史回看路径、行动确认在对话流与复盘中心）；
   - `docs/product/modules/ai-assistant.md`：复盘快捷指令与 `reflection-letter` 消息块、确认链路回写信件；
   - `docs/ai/MODULES/ai-assistant.md` 如有入口清单同步。
6. 本计划验收清单勾选 + §9 实施记录逐片补全。
7. 收尾验证：`npm run lint && npm run test && npm run build && npm run dev`（dev 最后跑）。

## 7. 验证与提交

- 每切片：`npm run lint && npm run test` 全绿（基线既有统计页 2 失败除外）。
- 提交切片（英文关键字 + 中文摘要 + 中文无序列表；docs 新文档 `git add -f`）：
  1. `feat: 周复盘滚动窗口与动作桥接数据层`（切片 0）
  2. `feat: 周复盘转型对话形态并接入聊天确认链路`（切片 1）
  3. `feat: 周历新增周复盘中心入口`（切片 2，含视觉 QA 截图）
  4. `feat: 周复盘定时提醒本地低频触发`（切片 3）
  5. `refactor: 移除周反思信独立导航并同步文档`（切片 4）
- 全部完成后 `npm run build` + `npm run dev` 最终启动验证。

## 8. 验收清单

- [x] 周历「本周总结」打开周复盘中心；「发起 AI 复盘对话」打开 AI 抽屉并进入复盘确认弹层（工具栏 Figma 结构与资产零改动，视觉 QA 两分辨率通过）
- [x] 查看过去周发起复盘 → 窗口恰为该自然周；查看本周/快捷指令/定时 → 窗口为锚点往前 7 天
- [x] AI 对话快捷指令「本周复盘」一键进入确认弹层；确认后自动发送并在对话流内生成复盘信
- [x] 外发确认沿用预览清单与日记摘要默认关语义；同会话再次触发不重复追问
- [x] 对话流内渲染信件正文卡（观察含证据与数据充分度、上周回顾、AI 操作周记、鼓励位）
- [x] 行动提案卡在对话流内确认（走 task.create 总线、持久化执行记录）→ 信回写 `confirmed`+`actionExecutionId`；拒绝 → 信 `rejected`；撤销 → 信回 `suggested`
- [x] 周复盘中心历史信件可回看、可继续确认（含改写）/撤销，走同一桥接服务
- [x] 侧边栏「周反思信」导航项移除；`src/pages/WeeklyReflection` 页面删除；无悬挂引用
- [x] 每次复盘结论落 `reflectionLetters`（含 aiOperationDigest 快照）；消息淘汰后信与行动状态不受影响（结构化留存不断）
- [x] 定时提醒仅周五/六/日/周一可选、默认关、每周最多一次、仅应用内提示；配置存设备级设置不进同步
- [x] 心理域红线：`SYNC_DOMAINS` 零变化（privacy 测试通过）；注册表/执行器零新增删除/修改信件条目（grep 审计）；blocked 关键词表不变
- [x] 上一批三能力（执行率对账、AI 操作周记、行动确认走总线）在对话形态下继续可用（对账锚点测试通过）
- [x] 新 UI 中文无乱码；lint / test / build / dev 全绿（基线统计页 2 失败除外）

## 9. 自检记录（2026-10-11）

- 涉及文件与行为均来自对当前代码的直接阅读（§1 行号为调查当日实测，实施时以函数名/结构意图定位）；无 `TBD`、无占位路径；验证命令均为仓库既有脚本。
- 两个数据语义问题（§3.a/§3.b）已给出明确结论且互不冲突：信是账本（3.a）不依赖窗口口径（3.b）；`weekEnd < weekStart` 判定对自然周存量信与旧判定等价，对账行为零变化。
- 编排器分支以文本匹配驱动是有意收缩：快捷指令发送规范文本保证确定性；自由文本命中同一文案属兜底便利，误命中面（含「周复盘/生成反思信」字样的普通句子）在 §4.2-A 声明为已知行为。
- 聊天内确认不支持改写标题（§4.2-D）是形态收缩而非能力删除：改写在周复盘中心历史信件操作完整保留。
- Figma Gate 范围核对：本批不新增/删减 `.figma/24_295` 场景素材，不触碰场景结构；弹层走该页已确立的温室弹窗兼容层；视觉 QA 仍按 Gate 执行两分辨率截图。
- 定时实现不引入主进程调度、系统通知或后台监录；`lastPromptedDate` 与「窗口内已有信」双条件保证每周最多一次。
- 切片 4 删除旧页面测试属有意退役：其行动链路覆盖已由 `reflectionActionBridge.test.ts`、聊天链路测试与周复盘中心测试承接；生成链路覆盖由编排器测试承接。

## 10. 实施记录（实施会话逐片追加）

- 2026-10-11：计划创建（实施前调查），提交 `870fc87`。
- 2026-10-11：切片 0 完成。新建 `reflectionWindow.ts`（滚动 7 天窗口/周历锚点 min 口径/上一封信按 weekEnd 不重叠判定）与 `reflectionActionBridge.ts`（提案构造迁移自旧页面 + 确认/改写/拒绝/撤销回写与完整流程，提案 id 前缀协议导出）；`weeklyReflectionPack.resolveLastWeekReflection` 改为 `weekEnd < weekStart`；类型扩展（launch intent `weekly-reflection`、消息块 `reflection-letter`、`AppSettings.ai.weeklyReflectionSchedule` + 设备默认值 + 归一化）；`saveReflectionLetter` 支持显式 `id`（窗口 upsert 优先不变）。新增/扩展 6 个测试文件共 17 个新用例。首跑暴露三处测试问题当场修正：重叠窗口信的测试数据写错（周界晚于窗口起点的不重叠信误标为重叠）、阻断用例误以为风险策略查标题（实际只查工具名关键词，改用空标题触发参数合同阻断）、settings 三处 ai 段精确断言补新默认字段。验证：lint 全绿；全量测试仅剩基线既有统计页 2 失败。
- 2026-10-11：切片 1 完成。编排器新增 `handleWeeklyReflection` 分支（文本匹配兜底 + 规范指令文本 `帮我做本周复盘` 导出，窗口按 activeDate 锚点，生成成功构造信件落库输入与 `task.create` 提案并过本地风险裁决，blocked 时只出信不出卡）；`RunAIChatTurnInput.reflectionOptions` 承载日记摘要选择。页面：快捷指令「本周复盘」与 `initialIntent='weekly-reflection'` 入口 → 一次性外发确认弹层（`ReflectionConsentModal`，`dataTestId` 注意项）→ 确认后自动发送，信件落库在消息持久化前完成（结构化留存优先）；确认/拒绝/撤销链路按提案 id 前缀回写信件。组件：`coverageRows/letterLabels/WeeklyReflectionScene.css` 提前迁至 `src/components/reflection-letter/`（聊天组件需要，避免跨页面引用），新建只读信件正文组件 `ReflectionLetterBody`；`ChatMessageList` 渲染 `reflection-letter` 块。控制器 `sendMessage` 增加可选覆盖文本参数（复盘自动发送需要；顺带修复 ComposerBar 发送按钮把点击事件透传给 onSend 的隐患）。新增页面测试 3 例 + 编排器测试 4 例。过程中修正三处问题：GreenhouseModal 用 `dataTestId` prop 而非透传 data-testid、控制器 sendMessage 闭包捕获旧 composer 文本（改为参数覆盖）、信件列表 mock 需动态返回已保存信件。验证：lint/tsc 全绿；全量测试仅剩基线既有统计页 2 失败。
- 2026-10-11：切片 2 完成（定时服务提前并入本片）。新建 `src/services/weeklyReflectionSchedule.ts`（四天可选常量、weekday 映射、`isWeeklyReflectionDue` 三重判定：启用+设定星期+当日未提示+当周窗口无信、`markWeeklyReflectionPrompted`）+ 6 个测试；新建 `WeeklyReflectionLauncherModal`（发起 AI 复盘对话、窗口说明、历史信件回看与行动确认/撤销走桥接、定时开关+星期选择持久化设备设置、手写周回顾次入口）+ 轻量样式；周历「本周总结」按钮 onClick 改为打开弹层（Figma 结构与资产零改动，手写周回顾目标周语义原样保留为次入口）。测试修正记录：vi.mock 路径多写一级 `../` 会被静默忽略（组件拿到真实模块），统一改为两级后解决；`ReflectionLetterView` 是默认导出不能用具名导入；既有周历入口测试同步更新为「打开弹层→次入口打开手写周回顾」。视觉 QA：新增 `scripts/visual-qa/calendar-reflection-launcher-qa.mjs`（经 `LM_RENDERER_ONLY=1` vite + Playwright Edge 通道截图，5173 被知宁 dev 服务器占用故用 5273 端口），产出 4 张截图（1920x1080 / 1180x860 × 关闭/打开态）至 `artifacts/visual-qa/figma-greenhouse/`，视觉验收代理结论全部通过：工具栏弹层前后零位移零漂移、贴图素材无变化、弹层完整居中、中文无乱码。负载偶发记录：三轮全量测试曾各出现一个轮转的额外失败（聊天复盘/用户设置弹窗/日记库懒加载），单独复跑全部通过，第三轮全量仅剩基线统计页 2 失败，与本批改动无关。
- 2026-10-11：切片 3 完成（定时服务已随切片 2 落地，本片为 App 壳层接线）。App.tsx 挂载时与每 30 分钟检查 `isWeeklyReflectionDue`（启用+设定星期+当日未提示+当周窗口无信），命中即在视口顶部渲染固定悬浮 Alert（不参与文档流，scenic 页 full-bleed 不受影响），出现即写 `lastPromptedDate`（每周最多一次）；「发起复盘」以 `weekly-reflection` 意图打开 AI 抽屉，「今天不再提醒」/关闭仅收起。规范指令文本常量移至轻量的 `reflectionWindow.ts` 并由编排器重导出，避免 App 主包拖入编排器依赖图。相关测试（定时服务/窗口/ App 布局 23 例）全绿。验证：lint/tsc 全绿。
- 2026-10-11：切片 4 完成。组件迁移收口：`ReflectionLetterView` 迁至 `src/components/reflection-letter/` 并重构为「头部 + ReflectionLetterBody(showFooter=false) + 行动区 + 鼓励页脚」（正文与聊天卡共用同一组件；Body 增加可选 `showFooter`）；删除 `src/pages/WeeklyReflection`（index.tsx + index.test.tsx），周复盘中心改为导入共享组件。App.tsx 移除 key='13'：initialItems 导航项、SCENIC_PAGE_KEYS/SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS、renderContent 分支、lazy import 与未用的 MailOutlined；全仓 grep 确认无悬挂引用（仅历史计划文档保留记述）。心理域红线 grep 审计通过：注册表/执行器零反思信相关动作条目、SYNC_DOMAINS 零变化、blocked 关键词表不变。源码文本断言测试 `App.scenicPageLayout.test.tsx` 的 scenic 集合断言同步更新为移除 '13' 后的集合。文档同步：`docs/ai/FEATURE_MAP.md` §11.1 全文改写为「周复盘（对话式）」（两入口、编排器分支、确认回写协议、窗口语义、定时、新测试入口）；`docs/product/modules/weekly-reflection.md` 按转型后形态重写；`docs/product/modules/ai-assistant.md` 周复盘小节更新。
- 2026-10-11：收尾验证完成。首轮 `npm run build` 的 `tsc -b` 暴露三处路径层级错误（`coverageRows.ts`/`ReflectionLetterView.tsx` 的 types 导入多写一级 `../`——与切片 4 测试同根因，`vitest` 单项目检查与 `tsc -b` 的覆盖面不同，后续以 `tsc -b` 为准）与 App 缺少 `Alert` 导入，当场修正。另按启动懒加载架构守护测试（`App.lazySettingsSnapshot` 等）要求，把 App 壳层的 `getDB`/`updateDeviceSettings` 改为 effect 内动态导入并把首次定时检查延后 5 秒，启动路径不加载 db 模块。修复后收尾验证全部通过：lint 全绿；`tsc -b` 通过；全量测试仅剩基线既有统计页 2 失败；`npm run build`（tsc + vite + electron-builder 打包）通过；`npm run dev` 启动验证通过（Vite ready、preload/main 构建成功、主进程输出数据库路径、渲染层可访问）。验收清单全项勾选，本轮收口。
