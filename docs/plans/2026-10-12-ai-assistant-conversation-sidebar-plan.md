# AI 助手会话侧边栏（对话列表 + 可折叠）实施计划

日期：2026-10-12
状态：已批准待执行
关联文档：

- `docs/ai/MODULES/ai-assistant.md`（当前生效形态 2.1.x）
- `docs/plans/2026-10-12-ai-assistant-mainstream-agent-ux-upgrade-plan.md`（主流智能体体验升级，本轮延续其方向）
- `docs/plans/2026-10-12-ai-assistant-cardless-workspace-proportion-plan.md`（去卡片化，本轮布局基线）

## 1. 目标与范围

给 AI 助手工作台（`surfaceMode === 'workbench'`，App 导航 key `'11'` 全屏页）新增一个左侧会话侧边栏，参照 ChatGPT / Claude 桌面版的形态：

1. **对话列表**：展示本地全部活跃 AI 会话（`AIChatSession`，非归档），按更新时间倒序；条目显示标题、相对时间、来源徽标（非全局来源时）。
2. **切换会话**：点击条目即切换到该会话——消息流、候选、动作 proposal、执行记录全部切换为该会话内容。
3. **新对话**：点击「新对话」进入空启动态（欢迎页 + 快捷卡）；发送首条消息后自动生成会话标题并出现在列表中。
4. **可折叠/展开**：侧边栏可整体收起（宽度过渡为 0）与展开；折叠状态跨页面访问记忆。
5. **预留扩展**：侧边栏在结构上预留底部区域（后续「定时任务」等功能的挂载点），本轮不渲染任何占位假入口。

明确不在本轮范围：

- 会话重命名、删除、归档等管理操作（列表暂只读 + 切换）。
- 抽屉模式（`surfaceMode === 'drawer'`，从每日总结/任务管理等页拉出的 AI 面板）不渲染侧边栏。
- 定时任务功能本身。
- 会话云端同步、跨设备。

## 2. 架构取舍与 source of truth

### 2.1 复用既有会话持久化，不新增实体

会话 = `AIChatSession`（`src/types/ai.ts`，lowdb `aiChatSessions` 集合）。对话列表就是 `aiChatRepository.readActiveSessions()` 的直接投影，不引入新的「列表实体」。理由：

- 会话、消息、候选、执行已有完整持久化与清理语义（含 200 条 / 20 个保留策略），列表功能应复用而不是旁路。
- `useAIChatController.hydrate()` 已支持整组替换 session/messages/proposals/executions，切换会话不需要新控制器 API。

### 2.2 列表范围：全局列表，而非按来源过滤

ChatGPT 心智是「一个全局对话列表」。LifeManager 的会话目前按 `topicKey`（来源 scope）组织，但列表展示跨来源的全部活跃会话；来源作为条目上的徽标（`getAIAssistantEntrySourceUi(session.source).sourceLabel`）。切换会话只切换历史内容，**上下文注入仍跟随当前页面**（`runAIChatTurn` 继续用当前 `activeEntryContext`），这是有意的产品取舍：上下文是「我现在站在哪个页面」，会话是「我在谈哪段历史」。

### 2.3 挂载时的会话选择（记忆「上次对话」）

现行逻辑：`selectActiveChatSession(sessions, topicKeys)` 取该 scope 最近更新的会话。本轮新增一层：

1. 先读 localStorage 记忆的「当前会话 id」（按 draft scope 一键一值），若该会话存在且未归档则直接选中；
2. 否则回退到现行「scope 内最近更新」逻辑；
3. 都没有则用瞬态新会话（现行逻辑）。

记忆采用独立 localStorage 键而不是扩 `aiAssistantDraftStorage` 快照：草稿存储会把「无内容」快照判空丢弃（`hasDraftContent`），且 `hasMeaningfulWorkingDraftContent` 同时承担「阻止新入口上下文覆盖」的职责，把会话指针混入会造成语义耦合。localStorage 存 UI 状态在本仓库有先例（App 主侧边栏 `sidebarCollapsed`、Notes `notesSidebarCollapsed`）。

### 2.4 会话写入目标统一为「当前活跃会话」

切换会话后，页面里所有按 `chatSession.id`（fallback 瞬态会话）写库的路径都必须改为按当前活跃会话写，否则会出现「切到 B 会话，消息却写进 A」的错账。本轮统一修复：

- `handleSendChatMessage` 里 `runAIChatTurn({ sessionId })` 与 `createFailedChatTurn`
- `onClearMessages` / `onClearContext`

统一取 `chatController.activeSession?.id ?? chatSession.id`。

### 2.5 竞态防护：忙碌期锁定切换

回合进行中（`chatBusy`）切换会话会让在途回合按「切换后的 state」落库（`persistChatSessionPatch` 读 `activeChatSession` state），产生错账。本轮在 `chatBusy` 时禁用列表点击与「新对话」（`aria-disabled` + 视觉降弱 + 事件守卫），不做乐观切换。

### 2.6 保留策略随多会话语义升级

现状两处保留策略在「多会话成为一等公民」后会产生用户可感的数据丢失：

- `retainLatestMessages` 全局只留最近 200 条：B 会话聊 60 条会把 A 会话的旧消息静默清掉。改为**按会话各留最近 200 条**（`MAX_CHAT_MESSAGES_PER_SESSION = 200`）。
- `MAX_ACTIVE_CHAT_SESSIONS = 20`：列表可见后用户会主动建会话，20 个就静默归档过少。提高到 **100**（会话实体本身很小，lowdb JSON 可承受；归档不删除的语义不变）。

### 2.7 标题生成

新会话默认标题「AI 助手」。首条用户消息落库时（`persistChatTurnResult`），若标题仍是默认值/空，则用首条用户消息文本截断生成标题（≤24 字符，超出加省略号，压缩连续空白）。旧会话保持原标题不动。

### 2.8 UI Gate 与视觉方向

- 本轮不触发 Figma 高拟真 Gate（无 `.figma` 输入、无 1:1 要求）。AI 页自 2026-10-12 起 Figma SCSS 已降级为基线参考，视觉对齐「主流智能体体验」方向。
- 侧边栏配色沿用 `ai-workbench-tokens.css` 的 `--awb-*` 令牌（浅色基底），底色用 `--awb-surface-soft` 与白色工作区形成层次（ChatGPT 式的浅色分区）。
- 折叠动画复用详情面板既有模式：宽度过渡 + `visibility` 延迟切换 + 内层固定宽度防挤压 + `prefers-reduced-motion` 降级。
- 命名：页面内统一叫「会话侧边栏 / 对话列表」，与 App 主壳的左侧导航栏（`lm-app-sidebar`）无关，避免概念混淆。

## 3. 涉及文件与职责

| 文件 | 职责 |
| --- | --- |
| `src/repositories/aiChatRepository.ts` | 消息保留改为按会话各 200 条；活跃会话上限 20→100 |
| `src/repositories/aiChatRepository.test.ts` | 更新保留策略回归 |
| `src/components/AIAssistant/aiWorkbenchIcons.tsx` | 新增 `PanelLeftIcon`（开合开关）、`PlusIcon`（新对话） |
| `src/components/AIAssistant/conversationSidebarUtils.ts`（新建） | 纯函数：`groupConversationsByRecency(sessions, nowIso)`（今天/昨天/最近 7 天/更早）、`formatConversationTime(iso, now)`、`deriveConversationTitle(text)` |
| `src/components/AIAssistant/conversationSidebarUtils.test.ts`（新建） | 分组 / 时间格式 / 标题截断回归 |
| `src/components/AIAssistant/ConversationSidebar.tsx`（新建） | 哑组件：新对话按钮 + 分组列表 + 条目；props 驱动 |
| `src/pages/AIAssistant/index.tsx` | 布局接线、会话列表状态、切换/新建/标题/写入目标修复、折叠记忆 |
| `src/pages/AIAssistant/index.css` | `.aiwb-root` 改行向布局、`.aiwb-sidebar*` 样式、折叠过渡、窄屏断点 |
| `src/pages/AIAssistant/index.test.tsx` | 侧边栏行为测试（见 §6） |
| `docs/ai/MODULES/ai-assistant.md` | 模块文档补 2.1.3 小节 |
| `docs/product/modules/ai-assistant.md` | 产品能力说明同步（新能力：多会话管理） |
| `docs/ai/README.md` | 第 6 节收口重点补一行入口 |

## 4. 原子步骤

### 步骤 1：仓库层保留策略（测试先行）

1. 先改 `src/repositories/aiChatRepository.test.ts`：
   - 「keeps only the latest two hundred visible messages」改为：会话 A 预置 200 条，向会话 B 追加 1 条后，A 的消息**一条不掉**、B 收到新消息（断言按会话各自保留）；
   - 追加一个会话 B 自身超 200 条时只裁剪 B 自己最旧消息的用例；
   - 「archives sessions beyond the latest twenty」用例改为 100 个上限的语义（构造 100 + 1）。
2. 再改 `aiChatRepository.ts`：
   - `retainLatestMessages` → `retainLatestMessagesPerSession(messages)`：按 `sessionId` 分组，各组保留 `createdAt` 最近 200 条；
   - `MAX_ACTIVE_CHAT_SESSIONS` 20 → 100；
   - 导出常量供测试引用（如 `MAX_CHAT_MESSAGES_PER_SESSION`、`MAX_ACTIVE_CHAT_SESSIONS`）。

验证：`npx vitest run src/repositories/aiChatRepository.test.ts --reporter=verbose`

### 步骤 2：图标 + 纯函数工具 + 侧边栏组件

1. `aiWorkbenchIcons.tsx` 按既有内联 SVG 模式新增 `PanelLeftIcon`、`PlusIcon`。
2. 新建 `conversationSidebarUtils.ts`：
   - `formatConversationTime(iso: string, now: Date): string`：今天→`HH:mm`；昨天→`昨天`；今年其他→`M月D日`；跨年→`YYYY年M月D日`；非法输入回退空串。
   - `groupConversationsByRecency(sessions, nowIso)`：按会话 `updatedAt` 倒序后分组成 `今天 / 昨天 / 最近 7 天 / 更早`，空组不出现；入参不做排序假设（内部先排序）。
   - `deriveConversationTitle(text: string): string`：压缩空白、单行、截断 24 字符 + `…`；空串回退 `'新对话'`。
3. 新建 `ConversationSidebar.tsx`：

```tsx
export interface ConversationSidebarProps {
  open: boolean;
  sessions: AIChatSession[];
  activeSessionId?: string | null;
  busy?: boolean;
  onSelectSession: (session: AIChatSession) => void;
  onNewConversation: () => void;
}
```

结构：`<aside className="aiwb-sidebar" data-testid="ai-chat-sidebar" data-open={open} aria-label="会话侧边栏">` → 内层 `aiwb-sidebar__inner`（固定宽度防挤压）→ 头部「新对话」按钮（`data-testid="ai-chat-sidebar-new"`，`aria-label="新对话"`）→ 列表 `role="list"`，分组标题 + 条目按钮（`role="listitem"` 内 `data-testid="ai-chat-sidebar-item"` + `data-session-id`；当前会话 `data-active="true"`；`busy` 时条目与新对话按钮 `aria-disabled="true"`）→ 底部预留 `<div className="aiwb-sidebar__footer" />`（本轮空）。

验证：`npx vitest run src/components/AIAssistant/conversationSidebarUtils.test.ts --reporter=verbose`

### 步骤 3：页面接线（`src/pages/AIAssistant/index.tsx`）

1. **列表状态**：新增 `const [chatSessions, setChatSessions] = useState<AIChatSession[]>([])`；`refreshChatSessions = () => aiChatRepository.readActiveSessions()` 后 `setChatSessions`。挂载时、每次 `chatBusy` 由 true→false 后（回合落库完成，含失败回合）、切换/新建后各刷新一次。
2. **挂载选择**：hydration effect（现有 `hydrateChatState`）中，`selectActiveChatSession` 前先读 localStorage 指针（scope = `chatTopicKey` 对应 draft scope key，即 `getLocalAIAssistantDraftScopeKey(activeEntryContext)`；工作台为 `source:ai-assistant`）：指针命中活跃会话则选它，否则走现行逻辑。
3. **切换**：`handleSelectConversation(session)`：
   - 守卫：`chatBusy` / 同一会话 → no-op；
   - `Promise.all` 读该会话 messages/proposals/executions；
   - `setActiveChatSession(session)`；`chatController.hydrate({ session, messages, proposals, executions, inspectorSelection: null })`（composer 文本保留，减少误伤用户输入）；
   - 按既有 hydrate 逻辑同步模型与工具状态（`normalizeChatRuntimeSettings(session.runtimeSettings, chatRuntimeSettings)` / `normalizeChatToolState(session.toolState)` → `setChatModel` / `setChatToolState`）；
   - `setParseResult(null)`、`setCandidateUiMeta(EMPTY_CANDIDATE_UI_META)`（候选编辑态不跨会话残留）；
   - 写 localStorage 指针。
4. **新建**：`handleNewConversation()`：
   - 守卫：`chatBusy`，或当前 `chatController.messages.length === 0`（已是空会话）→ no-op；
   - 生成唯一 id 瞬态会话（复用 `createTransientAIChatSession`，但 id 改为 `ai-chat-session:<sanitized-topicKey>:<Date.now()>:<rand>`，避免与已持久化的同名确定性 id 冲突——原确定性 id 仅保留给 fallback 路径）；
   - `setActiveChatSession(next)` + `chatController.hydrate({ session: next, messages: [], proposals: [], executions: [], inspectorSelection: null })`；清 `parseResult` / `candidateUiMeta`；
   - 写 localStorage 指针；刷新列表（瞬态会话未持久化，不会出现，符合预期）。
5. **标题生成**：`persistChatTurnResult` 中，若 `session.title` 为空或 `'AI 助手'` 且 `result.userMessage.text` 非空 → `title: deriveConversationTitle(result.userMessage.text)`；随后 `refreshChatSessions()`。
6. **写入目标修复**：`handleSendChatMessage`（`runAIChatTurn.sessionId`、`createFailedChatTurn`）、`onClearMessages`、`onClearContext` 全部改用 `const activeChatId = chatController.activeSession?.id ?? chatSession.id`。
7. **布局接线**：`renderPage` 返回结构改为：

```tsx
<div className="aiwb-root" data-sidebar-open={!isDrawerSurface && sidebarOpen}>
  {!isDrawerSurface && (
    <ConversationSidebar open={sidebarOpen} sessions={chatSessions}
      activeSessionId={chatController.activeSession?.id ?? null} busy={chatController.chatBusy}
      onSelectSession={handleSelectConversation} onNewConversation={handleNewConversation} />
  )}
  <div className="aiwb-body">
    {/* 既有 3 个 notice 区块原样移入 */}
    <ChatShell header={(<>
      {!isDrawerSurface && (
        <button type="button" className="aiwb-sidebar-toggle" data-testid="ai-chat-sidebar-toggle"
          aria-label={sidebarOpen ? '收起会话侧边栏' : '展开会话侧边栏'}
          aria-expanded={!isDrawerSurface ? sidebarOpen : undefined}
          onClick={() => { setSidebarOpen(!sidebarOpen); }}>
          <PanelLeftIcon size={16} strokeWidth={2} />
        </button>
      )}
      <ChatInfoBar ... />
    </>)} ... />
  </div>
</div>
```

8. **折叠记忆**：`const [sidebarOpen, setSidebarOpen] = useState(() => readAIChatSidebarCollapsed() === false)`；开关时 `writeAIChatSidebarCollapsed(!nextOpen)`。持久化辅助函数直接落在 `conversationSidebarUtils.ts`（键：`lifemanager:ai-chat-sidebar-collapsed`，`'true'` 收起；缺省展开）与会话指针读写（键：`lifemanager:ai-chat-active-session:<scopeKey>`），并补单测（jsdom localStorage）。

### 步骤 4：CSS（`src/pages/AIAssistant/index.css` + tokens）

1. `.aiwb-root`：`flex-direction: column` → `row`；新增 `.aiwb-body { display:flex; flex-direction:column; flex:1 1 auto; min-width:0; min-height:0; }`（notices + workspace 移入，workspace `flex:1` 语义不变）。
2. `.aiwb-sidebar`：`width: 264px; flex: 0 0 auto; background: var(--awb-surface-soft); border-right: 1px solid var(--awb-divider); overflow: hidden; transition: width var(--awb-motion-enter) ease, visibility 0s linear 0s;`；`[data-open="false"]`：`width: 0; border-right-color: transparent; visibility: hidden; transition: width var(--awb-motion-enter) ease, visibility 0s linear var(--awb-motion-enter);`（复用详情栏面板的过渡思路）。
3. `.aiwb-sidebar__inner`：`width: 264px; height: 100%; display: flex; flex-direction: column;`（防内容挤压）。
4. 条目：13px、单行省略标题、8px 圆角、hover `--awb-field`、`data-active="true"` 底色 `--awb-field` + 左缘/描边主题绿 `--awb-primary`；`aria-disabled` 降透明度 + `cursor: default`。
5. `.aiwb-sidebar-toggle`：40×32 图标按钮，弱描边、hover 浅绿底，位于信息胶囊行左缘（`.aiwb-header` 需改为 flex 行并留 8px 间距，确认不破坏 ChatInfoBar 现有布局）。
6. 断点：`@media (max-width: 1080px)` 侧边栏默认宽度降到 220px；`prefers-reduced-motion: reduce` 下取消宽度过渡。

### 步骤 5：页面测试（`src/pages/AIAssistant/index.test.tsx`）

沿用现有约定（DB snapshot 种子、`renderPage`、`findBy*`），新增用例：

1. workbench 渲染侧边栏：预置 2 个会话（不同 updatedAt / 标题 / 来源）→「新对话」按钮可见；两条标题按最近更新在前显示；来源徽标为对应 `sourceLabel`。
2. 切换会话：预置 A（含已恢复消息）与 B（含另一条消息）→ 点击 B 的条目 → 消息流显示 B 的消息、A 的消息不可见；B 条目 `data-active="true"`。
3. 新对话 + 标题生成：初始有 1 个旧会话 → 点「新对话」→ 启动问候可见、流为空 → 发送「帮我记录一个任务」→ 等待回合完成 → DB 快照出现新会话且 `title` 为 `帮我记录一个任务`，列表可见该标题。
4. 折叠记忆：点开关 → `ai-chat-sidebar` `data-open="false"` 且 localStorage 键为 `'true'`；卸载重渲染后仍收起。
5. 抽屉模式：`renderPage({ surfaceMode: 'drawer' })` → `queryByTestId('ai-chat-sidebar')` 为 null，开关按钮不渲染。
6. 忙碌锁定：`parseInputMock` 返回手动 resolve 的 promise → 发送后（回合挂起）点另一会话条目 → 不切换（流仍是原会话内容），resolve 后回合正常落库。
7. 指针恢复：预置 localStorage 指针指向较旧会话 → 渲染后选中旧会话（其消息可见），而不是最近更新的会话。

### 步骤 6：定向与全量验证

```bash
npx vitest run src/repositories/aiChatRepository.test.ts src/components/AIAssistant/conversationSidebarUtils.test.ts --reporter=verbose
npx vitest run src/pages/AIAssistant/index.test.tsx --reporter=verbose
npm run lint
npm run test
npm run build
# 最后一步
npm run dev
```

`npm run dev` 前按 `TESTING.md` 4.5 检查残留 `node.exe / electron.exe` 进程。

### 步骤 7：文档与提交

1. `docs/ai/MODULES/ai-assistant.md`：新增「2.1.3 会话侧边栏（2026-10-12）」小节：组件清单、行为合同（全局列表 / 切换语义 / 忙碌锁定 / 标题生成 / 折叠记忆 / 保留策略变更）、testid 清单。
2. `docs/product/modules/ai-assistant.md`：产品能力补「多会话与对话列表」。
3. `docs/ai/README.md` 第 6 节补一行。
4. 提交：单个提交，标题 `feat: AI 助手新增可折叠会话侧边栏`，正文中文无序列表（改动、保留策略变更、验证）。

## 5. 提交切片

只切 1 个提交（强相关改动组：仓库层 + UI + 测试 + 文档），符合「较大功能阶段」粒度要求。

## 6. 最终验收清单

- [ ] 工作台左侧出现侧边栏：新对话按钮 + 分组（今天/昨天/最近 7 天/更早）对话列表（标题 + 相对时间 + 来源徽标）
- [ ] 点击条目切换会话：消息流 / 候选 / 动作 / 执行全部切换，当前条目高亮；切换后发消息、清空上下文、清消息都落在该会话
- [ ] 新对话进入空启动态；首条消息落库后标题自动生成并进入列表
- [ ] 侧边栏可折叠/展开，动画平滑（reduced-motion 降级），状态跨访问记忆
- [ ] 抽屉模式无侧边栏、无开关按钮
- [ ] 忙碌期切换/新建被禁用，无错账
- [ ] 消息保留为按会话各 200 条；活跃会话上限 100；旧测试全部更新且通过
- [ ] `npm run lint` / `npm run test` / `npm run build` 全绿；最后 `npm run dev` 启动成功
- [ ] 中文文案无乱码；1080px 窄区不断行不溢出；浅色基底对比度正常
- [ ] 模块文档 / 产品文档 / README 索引同步更新

## 7. 风险与回退

- lowdb JSON 体积上升：按会话 200 条 × 100 会话为理论上限，实际单用户远达不到；若后续实测超标，再引入按会话数上限或冷归档，本轮不做。
- 指针指向已归档会话：读取时校验 `!archivedAt`，未命中走现行回退，无死指针风险。
- 回滚：单提交整体 revert 即可恢复原布局与保留策略。
