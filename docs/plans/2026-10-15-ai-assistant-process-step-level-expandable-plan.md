# AI 助手工作过程步骤级可展开（实施计划）

日期：2026-10-15
状态：已批准（用户当轮指令「进一步优化 AI 助手工作过程的显示，使其思考、摘要以及查看内容的过程可展开」）

## 1. 目标与范围

2.1.17（提交 0e67ef5）已把工作过程时间线补齐为四类真实过程步骤（思考过程 / 分析摘要 / 查看内容 / 调用工具），但开合只有**一层**：「工作过程 · N 步」整体开关。展开后四个步骤的内容体（思考全文、分析摘要卡、依据 chips、工具 chips）无条件全部铺开——推理模型思考可达 8000 字符，加上摘要卡与 chips 一次性倾泻，消息变得很长，且用户无法只看关心的那一步。

本轮把时间线升级为**两层开合**：

| 层级 | 现状 | 本轮动作 |
| --- | --- | --- |
| 时间线整体（「工作过程 · N 步」） | 一个开关控制步骤列表显隐 | 保持不变（默认收起、紧凑一行） |
| 单个步骤（思考过程/分析摘要/查看内容/调用工具） | 展开时间线后内容体无条件渲染 | 步骤标签行变可点按钮，内容体默认收起，点击该行单独展开/收起；折叠态保留一行弱化预览（思考首行 / 摘要文本 / 条数），展开态隐藏预览 |

明确不做（边界）：

- 不改默认收起的时间线形态（「工作过程 · N 步」一行仍然默认折叠）——2.1.x 已裁定的紧凑形态继续有效。
- 不做时间线展开时自动展开首个步骤之类的"聪明"默认——全部默认收起，行为可预测。
- 不做流式逐字上屏（2.1.17 已裁定留独立迭代）。
- 消息 / 动作 / 编排 / 持久化合同零变化，纯渲染层交互改动。

## 2. 架构取舍（GUARDRAILS 2.4）

**局部补丁路线**：展开时间线后仍全部铺开，只给步骤行加个"收起"按钮 → 否决：默认倾泻的问题没解决，且"先全开后逐个关"心智反直觉。

**改动更小的路线**：去掉时间线整体开关，步骤列表常显、每步各自开合 → 否决：每条 AI 消息下常驻四行步骤标签，破坏 2.1.x 建立的「默认一条弱化行」紧凑形态。

**采纳路线**：保持外层时间线开关不变，`ActivityTrace` 内部新增每步骤独立开合状态（组件内局部 `Set<string>`，不持久化，与既有展开状态同策略）。步骤内容体的收起过渡复用既有的 `grid-template-rows 0fr→1fr + visibility` 模式（2.1.1 / 2.1.12 已两次使用），收起态 `visibility: hidden` 保证 chips 按钮不可聚焦。无新概念、无平行机制，纯既有模式的第二次套用。

**Source of truth**：步骤内容唯一来源仍是消息 blocks（`buildProcessSteps` 派生，零变化）；本轮唯一新增状态是组件内的步骤开合集合，刷新/重挂载即重置，不进持久化。

## 3. 涉及文件与职责

| 文件 | 职责 |
| --- | --- |
| `src/components/AIAssistant/ChatMessageList.tsx` | `ActivityTrace` 重构：`openSteps` 局部状态；有内容的步骤行渲染为 `<button aria-expanded>`；内容体包进步骤级 reveal 容器；无内容的步骤行保持静态（防御） |
| `src/pages/AIAssistant/index.css` | `.aiwb-trace__steprow` 按钮化样式（去边框背景、hover 强调、chevron 旋转）；新增 `.aiwb-trace__stepreveal`（0fr→1fr + visibility 过渡）；`[data-open]` 下隐藏 `.aiwb-trace__detail`；reduced-motion 降级段补新容器 |
| `src/components/AIAssistant/ChatMessageList.test.tsx` | 重写时间线相关断言：展开时间线后内容不可达 → 点击步骤按钮后可达；步骤按钮 aria-expanded；区域角色名保持 |
| `src/pages/AIAssistant/index.test.tsx` | 2 用例补点步骤按钮（思考过程 / 调用工具） |
| `docs/ai/MODULES/ai-assistant.md` | 新增 §2.1.18 记录本轮；§2.2 `ChatMessageList` 描述同步 |
| `docs/product/modules/ai-assistant.md` | 工作过程区描述补充"逐条展开/收起"交互 |

## 4. 原子步骤

### A. 渲染层（测试先行口径：断言即本步骤验收）

1. A1 `ActivityTrace`：
   - `const [openSteps, setOpenSteps] = useState<ReadonlySet<string>>(() => new Set())`；`toggleStep(key)` 切换。
   - `steps.map`：`step.content` 存在时，`.aiwb-trace__steprow` 渲染为 `<button type="button" aria-expanded={open} aria-label={open ? `收起${label}` : `展开${label}`}>`（图标 + 标签 + detail + ChevronDownIcon，收起态旋转 180°，与外层开关同款）；`li` 挂 `data-open={open || undefined}`。
   - 内容体：`<div className="aiwb-trace__stepreveal" data-open={open || undefined}><div className="aiwb-trace__stepbody">{content}</div></div>`，收起时不渲染内容不可达由 CSS visibility 保证（与外层 reveal 同策略，jsdom 不适用）。
   - `step.content` 缺省时行保持静态 div（当前四类步骤均有内容，纯防御）。
2. A2 `buildProcessSteps` 零变化（步骤派生逻辑不动）。

### B. 样式

1. B1 `.aiwb-trace__steprow` 按钮化：`border: 0; background: transparent; padding: 0; font-family: inherit; font-size: 12px; text-align: left; cursor: pointer;` 保留既有配色（#6d8a65），hover 变 #4f7047（对齐外层开关 hover 色）。
2. B2 `.aiwb-trace__stepchevron`：旋转过渡；`[data-open]` 下回到默认朝向（展开=向下）。
3. B3 `[data-open] .aiwb-trace__detail { display: none }`——展开态隐藏预览行，避免与全文重复。
4. B4 `.aiwb-trace__stepreveal`：`display: grid; grid-template-rows: 0fr; visibility: hidden;` 过渡与外层 reveal 完全同款（`--awb-motion-enter`）；`[data-open]` → `1fr / visible`；子级 `.aiwb-trace__stepbody` 补 `min-height: 0; overflow: hidden`。
5. B5 `prefers-reduced-motion` 段把 `.aiwb-trace__stepreveal` 加进 `transition: none` 列表。

### C. 测试

1. C1 `ChatMessageList.test.tsx`：
   - 主用例重写：展开时间线后断言内容区不可达（`queryByRole('region', { name: '分析摘要 结论' })` 为 null）；依次点 `展开分析摘要` / `展开查看内容` / `展开调用工具` 后各自内容可达、inspect 回调照旧；再点 `收起分析摘要` 后 region 消失（收起态 role 不可达——visibility 由 CSS 保证，jsdom 下收起即卸载与否由实现定：本实现收起后内容仍挂载但 visibility hidden，jsdom 不适用 visibility，因此断言以 `aria-expanded=false` 为准，内容可达性断言只在展开态做）。
   - 思考过程 3 用例：折叠态预览行可见；点 `展开思考过程` 后全文 region 可达；`aria-expanded` 断言。
   - citation-only 用例补点 `展开查看内容`。
   - 步骤构成用例（3 步、无安全提示/自动执行标签）不变。
2. C2 `index.test.tsx` 2 用例：展开时间线后各补一次 `clickWithAct(展开思考过程 / 展开调用工具)`，再断言原有内容。

### D. 文档

1. D1 `docs/ai/MODULES/ai-assistant.md`：新增 §2.1.18（本轮记录）；§2.2 `ChatMessageList` 行更新为"步骤级可展开"。
2. D2 `docs/product/modules/ai-assistant.md`：工作过程区两处描述补"逐条点击展开/收起"。

### E. 验证与提交

1. E1 定向 vitest：`npx vitest run src/components/AIAssistant/ChatMessageList.test.tsx src/pages/AIAssistant/index.test.tsx`。
2. E2 `npm run lint` 零警告。
3. E3 `npm run test:renderer`（仅允许 Statistics 2 个基线既有失败）。
4. E4 `npm run build`。
5. E5 `npm run dev` 最终启动验证（本轮所有命令之后最后跑）。
6. 单次提交：`feat: AI 工作过程步骤支持逐条展开收起`，正文中文无序列表。

## 5. 风险与回退

- **行为面**：纯渲染层；消息合同、编排器、持久化零触碰，回退即还原两个文件。
- **可达性**：收起态 chips `visibility: hidden` 不可聚焦（外层 reveal 同款已验证的模式）；步骤按钮原生可聚焦，aria-expanded 状态真实。
- **UI Gate**：无新增宽度依赖布局（步骤体沿用既有 min-width: 0 与左对齐缩进）；配色沿用既有令牌，浅色基底对比不变；1080px 窄区无特殊处理需求（时间线在窄区已验证）。
- **中文渲染 Gate**：新增 aria-label 为「展开思考过程 / 收起分析摘要」等纯中文文案，验证无乱码。

## 6. 最终验收清单

- [ ] 展开「工作过程 · N 步」后只看到步骤标签行与预览，内容默认全部收起。
- [ ] 点「思考过程」行单独展开/收起思考全文；「分析摘要」「查看内容」「调用工具」同理。
- [ ] 步骤展开态隐藏预览行、chevron 朝向正确；收起态保留预览行。
- [ ] 依据 / 工具 chips 在步骤展开后可点，点击仍进详情栏对应页签。
- [ ] 键盘可达：步骤行可 Tab 聚焦、Enter/Space 开合；收起态内容不可聚焦。
- [ ] C1/C2 测试全绿；lint 零警告；test:renderer 仅 Statistics 2 例基线既有失败；build 通过；`npm run dev` 启动正常。
