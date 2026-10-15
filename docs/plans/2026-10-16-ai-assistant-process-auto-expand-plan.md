# AI 助手工作过程自动展开与思考内容渐进披露 实施计划

日期：2026-10-16
状态：待实施
前置：2.1.18（`docs/plans/2026-10-15-ai-assistant-process-step-level-expandable-plan.md`）已交付「外层开关 + 步骤级逐条开合」两层结构，全绿。

## 1. 目标与范围

用户诉求：进一步优化 AI 助手工作过程的显示，使思考、摘要、查看内容的过程可展开。

现状核实：三类内容步骤（思考过程 / 分析摘要 / 查看内容，含调用工具）在 2.1.17/2.1.18 已支持步骤级点击展开收起，代码与 16 个渲染层用例均绿。剩余的真实体验缺口是**可发现性**：所有过程内容默认全部折叠，看思考需要「展开工作过程 → 展开思考过程」两次点击；且思考全文最长 8000 字符，展开后是 320px 内部滚动框。

本轮目标（只动 renderer 层，消息 / 动作 / 编排 / 持久化合同零变化）：

1. **最新回复自动展开**：流内最新一条 AI 回复的工作过程时间线默认展开（步骤行仍保持各自的收起态，保留 2.1.18 的逐条控制）；出现更新的消息（用户追问 / 新回复）后，未被手动操作过的旧消息时间线自动收回。用户手动开合过的时间线永久尊重手动状态。
2. **思考步骤自动展开**：最新回复存在思考过程步骤时，该步骤默认展开（其余步骤仍收起）；同样尊重手动操作。
3. **思考内容渐进披露**：思考全文超过固定高度（200px）时默认收拢到底部渐隐，出现「展开全部思考内容」按钮；展开后 480px 限高内部滚动 + 「收起思考内容」。未超长的思考全文直接呈现，无按钮。

## 2. 架构取舍（Gate 2.4 方案级比较）

- **路线 A（局部补丁）**：仅调大思考内容 max-height。不解决「默认折叠看不见」的可发现性问题，不采纳。
- **路线 B（本轮采用）**：纯渲染层状态语义——`ActivityTrace` 增加 `autoExpand` prop（由「是否为流内最新一条 assistant 消息」派生），配合组件内 touched 标记实现「自动 + 尊重手动」；思考内容抽出 `ThinkingContent` 渐进披露子组件。合同零变化，回退即还原两个文件。
- **路线 C（流式实时思考上屏）**：需要主进程→渲染进程的流事件通道，跨进程边界改动，2.1.17 已明确列为独立迭代，本轮不做。

source of truth：自动展开只是**渲染层初始态语义**，不写入消息、会话或任何持久化数据；刷新/切会话后按同一规则重新计算（最后一条 AI 回复自动展开）。

## 3. 涉及文件与职责

| 文件 | 职责 |
| --- | --- |
| `src/components/AIAssistant/ChatMessageList.tsx` | `ActivityTrace` 增加 `autoExpand` 语义与 touched 标记；新增 `ThinkingContent` 渐进披露组件；`buildProcessSteps` 思考步骤内容体换用 `ThinkingContent`；消息流为最新 assistant 消息传 `autoExpand` |
| `src/pages/AIAssistant/index.css` | 思考内容收拢态（200px + 底部渐隐 `::after`）、展开态（480px 内部滚动）、`.aiwb-trace__more` 按钮样式 |
| `src/components/AIAssistant/ChatMessageList.test.tsx` | 单消息渲染现为「最新」→ 自动展开，初始态断言整体翻新；新增非最新收起 / 后续轮次收回 / 渐进披露用例 |
| `src/pages/AIAssistant/index.test.tsx` | 2 个工作过程用例适配自动展开口径 |
| `docs/ai/MODULES/ai-assistant.md` | 新增 §2.1.19；§2.2 `ChatMessageList` 行同步 |
| `docs/product/modules/ai-assistant.md` | 工作过程区描述补充自动展开与渐进披露 |

不触碰：`electron/*`、`src/services/*`、`src/types/*`、消息 / 候选 / 动作合同、用户未提交修改（`docs/ai/TESTING.md`、`scripts/eval/run-eval.mjs`、`.design/`）。

## 4. 原子步骤

### A. 渲染层（`ChatMessageList.tsx`）

1. A1 常量与组件：
   - `const THINKING_CLAMP_HEIGHT = 200;`（收拢高度，约 10 行）。
   - 新增 `ThinkingContent({ text })`：`useRef` + `useLayoutEffect` 测量 `scrollHeight > THINKING_CLAMP_HEIGHT + 8` 得 `overflowing`；组件内 `expanded` 状态；结构为 `.aiwb-trace__thinkingbox`（`--clamped` 修饰）包裹既有 `.aiwb-trace__thinking`（保留 `role="region"` + `aria-label="思考过程内容"`），`overflowing` 时渲染 `.aiwb-trace__more` 按钮（`aria-expanded`，文案「展开全部思考内容」/「收起思考内容」）。
   - `buildProcessSteps` 思考步骤 `content` 改为 `<ThinkingContent text={block.text} />`，步骤派生逻辑零变化。
2. A2 `ActivityTrace` 升级：
   - props 增加 `autoExpand?: boolean`（缺省 false）。
   - 状态：`open` 初始 `autoExpand`；`openSteps` 初始「`autoExpand` 且存在思考步骤时含思考 key 的 Set」；`traceTouched` / `stepsTouched` 两个手动操作标记。
   - `useEffect`：`!traceTouched` 时 `open` 跟随 `autoExpand`；`!stepsTouched` 时 `openSteps` 重置为「`autoExpand` ? 仅思考步骤 : 空」。手动点击外层开关置 `traceTouched`，手动点击任意步骤行置 `stepsTouched`。
   - 思考步骤 key 派生：`steps.find((step) => step.label === '思考过程')?.key`。
3. A3 消息流接线：assistant 分支渲染 `<ActivityTrace steps={processSteps} autoExpand={index === props.messages.length - 1} />`（该分支内消息必为 assistant；`busy` 占位行不占用 messages 数组，用户新消息入列即让旧回复失去「最新」身份并自动收回）。

### B. 样式（`index.css`）

1. B1 `.aiwb-trace__thinking` 基类去掉固定 `max-height: 320px; overflow-y: auto; overscroll-behavior: contain;`（限高改由修饰类承担），保留宽度 / pre-wrap / 字号配色。
2. B2 `.aiwb-trace__thinkingbox`（`position: relative; width: 100%`）；`--clamped` 下内层 `max-height: 200px; overflow: hidden`，`::after` 底部 40px 白色渐隐（`--awb-surface` → 透明，`pointer-events: none`）。
3. B3 `.aiwb-trace__thinking--expanded`：`max-height: 480px; overflow-y: auto; overscroll-behavior: contain;`。
4. B4 `.aiwb-trace__more`：与外层开关同款 ghost 胶囊样式（透明底 + hover 描边浅底），绿色文字 `#4f7047`。
5. B5 无新增过渡动画，`prefers-reduced-motion` 无需新增条目。

### C. 测试

1. C1 `ChatMessageList.test.tsx`（单消息渲染即「最新」，初始态整体翻新）：
   - 主用例：初始外层 `收起工作过程` `aria-expanded=true`；步骤（无思考）仍逐条收起；手动收起 → 再展开 → 逐条开合与 inspect 回调断言保留。
   - 可访问角色名用例：去掉外层点击（已自动展开），保留步骤点击。
   - citation-only 用例：外层已自动展开，直接点 `展开查看内容`。
   - 思考 3 用例翻新：初始思考步骤 `aria-expanded=true`、全文 region 可达、预览行隐藏；点 `收起思考过程` 后预览行出现、`aria-expanded=false`；全文唯一性断言保留。
   - 新增：非最新消息（`[assistant, user]` 渲染）时间线保持收起，手动可展开。
   - 新增：后续轮次自动收回（rerender 追加 user 消息后旧回复时间线收回；再追加新 assistant 回复后新回复自动展开）。
   - 新增：渐进披露（stub `HTMLElement.prototype.scrollHeight` 返回 900）→ `展开全部思考内容` 按钮出现、点击后 `--expanded` 修饰生效且 `aria-expanded=true`、`收起思考内容` 可收回。
   - 新增：无思考步骤时不自动展开任何步骤（外层展开但步骤全收起）——并入主用例断言。
2. C2 `index.test.tsx`：
   - 自由对话思考用例：回复到达后直接断言 `收起工作过程` / `收起思考过程` `aria-expanded=true` 与 region 内容，去掉两次展开点击。
   - 工具页签用例：去掉外层展开点击（已自动展开），保留 `展开调用工具` → chip → 详情断言。

### D. 文档

1. D1 `docs/ai/MODULES/ai-assistant.md`：新增 §2.1.19（本轮记录）；§2.2 `ChatMessageList` 行补「最新回复自动展开 + 思考渐进披露」。
2. D2 `docs/product/modules/ai-assistant.md`：工作过程区两处描述同步。

### E. 验证与提交

1. E1 定向：`npx vitest run src/components/AIAssistant/ChatMessageList.test.tsx src/pages/AIAssistant/index.test.tsx`。
2. E2 `npm run lint` 零警告。
3. E3 `npm run test:renderer`（仅允许 Statistics 2 例基线既有失败）。
4. E4 `npm run build`。
5. E5 `npm run dev` 最终启动验证（本轮全部命令之后最后跑）。
6. 单次提交：`feat: AI 工作过程最新回复自动展开与思考渐进披露`，正文中文无序列表；仅暂存本轮文件，不碰用户未提交修改。

## 5. 风险与回退

- **行为面**：纯渲染层初始态与展示密度，消息合同 / 持久化零触碰；回退还原 `ChatMessageList.tsx` + `index.css`。
- **UI Gate**：收拢高度 / 渐隐 / 按钮均沿用既有令牌与浅色基底（渐隐底色 `--awb-surface` 与消息区一致）；步骤行按钮化与键盘可达沿用 2.1.18 模式，新增按钮原生可聚焦 + `aria-expanded`；窄屏（1080px 断点）下思考内容宽度跟随 `.aiwb-trace__stepbody`（已有 `min-width: 0`），渐隐与收拢不受断点影响。
- **中文渲染 Gate**：新增文案「展开全部思考内容 / 收起思考内容」为纯中文，交付前检查无乱码。
- **测试口径**：jsdom 无布局，渐进披露依赖 `scrollHeight` stub（仅该用例内生效，用后恢复原型描述符）；折叠态视觉隐藏仍由 CSS visibility 保证，测试以 `aria-expanded` 为准（沿用 2.1.18 口径）。

## 6. 最终验收清单

- [ ] 最新一条 AI 回复的时间线自动展开；思考步骤（存在时）自动展开且全文前几行直接可读。
- [ ] 用户新消息入列后，未被手动操作过的旧回复时间线自动收回；手动开合过的时间线保持手动状态。
- [ ] 超长思考默认收拢 + 底部渐隐 + 「展开全部思考内容」；展开后 480px 内部滚动 + 「收起思考内容」；未超长无按钮。
- [ ] 分析摘要 / 查看内容 / 调用工具步骤仍逐条收起、点击展开，inspect 回调不变。
- [ ] C1/C2 全绿；lint 零警告；test:renderer 仅 Statistics 2 例基线既有失败；build 通过；`npm run dev` 启动正常。
- [ ] 中文文案渲染正常，无乱码。
