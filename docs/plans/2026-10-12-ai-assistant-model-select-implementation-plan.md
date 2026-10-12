# AI 助手模型选择真实化实施计划

- 日期：2026-10-12
- 状态：已完成（同日实施；验收清单全项达成，基线既有失败见 §6 备注）
- 前置文档：`docs/ai/MODULES/ai-assistant.md`（壳层与控制器现状）、`docs/plans/2026-10-12-ai-assistant-mainstream-agent-ux-upgrade-plan.md`（输入区结构）

## 1. 目标

把 AI 助手输入区（ComposerBar）的模型选择从占位状态做成彻底可用：

1. 模型下拉展示**当前接入服务商的真实可选模型**（复用既有 `ai:list-models` 模型发现链路）。
2. 当前生效模型（设置里的 `settings.ai.model` 或会话 `runtimeSettings.model`）始终在列表中且默认选中。
3. 切换模型立即作用于当前会话（既有 `handleChatModelChange` → 会话 runtimeSettings → `runAIChatTurn.provider.model` 链路保持不变），下一轮对话即用新模型。
4. 移除假「深度模式」选项（其值 `<model>:deep` 会把无效模型名发给服务商，选中后请求必失败）。
5. 加载 / 失败 / 空列表 / 未配置 / 重试状态齐备；模型多（SiliconFlow 等 50+）时提供搜索过滤。
6. 按 `providerPreset + baseUrl + secretVersion` 做模块级内存缓存（带 TTL），避免每次进入页面重复请求，并支持手动刷新。

## 2. 现状与问题

- `src/pages/AIAssistant/index.tsx` 中 `chatModelOptions` 为硬编码两项：当前模型 + 假「深度模式」。
- 发送链路已真实消费所选模型：`handleSendChatMessage` 传 `provider.model = activeChatModel`，`aiChatOrchestrator` 用 `input.provider.model ?? input.runtimeSettings.model` 发起解析/陪跑请求。**缺的只是真实选项列表与选择器 UI**。
- 模型发现链路已完备：主进程 `electron/ai/modelDiscovery.ts`（IPC `ai:list-models`，自动从密钥库读 Key）+ 预加载 `aiListModels` + 渲染层 `src/services/aiModelDiscovery.ts`。设置页 AI 标签已在用。
- 既有测试 `index.test.tsx`（约 1181 行）把假选项 `gpt-4.1-mini:deep` 的落库流转当断言，需改为真实模型断言。

## 3. 架构取舍

- **复用既有发现服务，不新增 IPC / 主进程改动**：`aiModelDiscoveryService.listModels({ providerPreset, baseUrl })` 已返回 `AIModelDiscoveryResult`（含 `models: AIModelOption[]`），本轮零后端改动。
- **哑组件 + 纯函数 + hook 分层**（沿用会话侧边栏模式）：
  - `ModelSelect.tsx`：哑组件，只渲染触发 chip 与弹层，props 驱动。
  - `modelSelectUtils.ts`：纯函数（缓存 key、TTL 判断、选项合并/去重/置顶/排序），可独立测试。
  - `useAIChatModelOptions.ts`：状态 hook，管理发现请求、缓存与刷新。
- **会话级模型切换语义**（与 ChatGPT / Claude 桌面版一致）：在对话中切换模型只影响当前会话并随会话持久化；全局默认模型仍由设置页管理。已存在的 `handleChatModelChange` 落库逻辑不变。
- **弹层而非原生 select**：原生 select 无法承载搜索、加载/错误/重试与当前模型标注；主流智能体均为搜索式弹层。弹层向上弹出（composer 位于底部）。
- **运行模式（fast/standard/deep）选择明确不做**：编排器当前只消费 `model` 与 `streaming`，运行参数未接入请求；假「深度模式」直接移除，真实运行模式选择留待后续独立迭代（见 §8）。
- **不做跨进程/持久化合同变更**：消息 / 动作 / 编排 / 仓库合同零改动；`AIComposerModelOption` 形态升级为携带 `id/label` 的发现选项 + 状态字段。

## 4. 涉及文件

新增：

- `src/components/AIAssistant/ModelSelect.tsx`
- `src/components/AIAssistant/modelSelectUtils.ts`
- `src/components/AIAssistant/modelSelectUtils.test.ts`
- `src/components/AIAssistant/useAIChatModelOptions.ts`
- `src/components/AIAssistant/useAIChatModelOptions.test.ts`
- `src/components/AIAssistant/ModelSelect.test.tsx`

修改：

- `src/components/AIAssistant/ComposerBar.tsx`（原生 select → ModelSelect；props 变更）
- `src/components/AIAssistant/ComposerBar.test.tsx`（适配新 props）
- `src/components/AIAssistant/aiWorkbenchIcons.tsx`（新增 SearchIcon / RefreshIcon）
- `src/pages/AIAssistant/index.tsx`（删假选项、接 hook、传新 props）
- `src/pages/AIAssistant/index.css`（chip 改按钮、弹层样式）
- `src/pages/AIAssistant/index.test.tsx`（mock 发现服务、真实模型断言替换 `:deep` 断言）
- `docs/ai/MODULES/ai-assistant.md`（模块文档同步）

## 5. 实施步骤（原子）

### Step 1 纯函数层 `modelSelectUtils.ts`

- `AI_MODEL_OPTIONS_CACHE_TTL_MS = 5 * 60 * 1000`。
- `buildAIModelOptionsCacheKey(providerPreset, baseUrl, secretVersion): string` —— `preset|normalizedBaseUrl|secretVersion`。
- `isAIModelOptionsCacheFresh(cachedAt: number, now: number): boolean`。
- `mergeAIModelOptions(discovered: AIModelOption[], currentModel: string): AIModelOption[]` —— 当前模型置顶（即使不在发现列表中也补入，标记 `isCurrent` 供 UI 标注「当前」），其余去重后按 label 字典序。
- 类型：`ResolvedAIModelOption = AIModelOption & { isCurrent: boolean }`。

### Step 2 hook `useAIChatModelOptions.ts`

- 输入：`{ providerPreset, baseUrl, secretVersion?, enabled }`；`enabled = hasKey && baseUrl 非空` 由页面计算。
- 行为：
  - enabled 或输入 key 变化时查模块级缓存（`Map<string, { cachedAt, result }>`），命中且新鲜则直接用；否则发请求。
  - 请求期间 `loading`；成功存缓存并输出 `models`；失败输出 `error`（含 message），保留缓存中旧列表（若有）。
  - `refresh()`：强制跳过缓存重拉。
  - 未配置（`enabled === false`）时不请求，输出 `notConfigured` 状态。
  - 请求带代际守卫（requestId 递增），避免快速切换 provider 时旧响应覆盖新状态。
- 返回：`{ models, loading, error, notConfigured, refresh }`。
- 依赖注入 `deps.service` 便于测试。

### Step 3 图标 `aiWorkbenchIcons.tsx`

- 新增 `SearchIcon`（放大镜）与 `RefreshIcon`（环形箭头，与 RetryIcon 区分语义）。

### Step 4 组件 `ModelSelect.tsx`

- Props：`model`（当前值）、`options: ResolvedAIModelOption[]`、`loading`、`error: string | null`、`notConfigured: boolean`、`onChange(model)`、`onRefresh()`。
- 触发器：沿用 `.aiwb-chip-model` 外观（Sparkle 图标 + 模型名 ellipsis + ChevronDown），`button[aria-haspopup="listbox"][aria-expanded]`，`aria-label="模型"`。
- 弹层（`.aiwb-model-menu`，绝对定位在 chip 上方，`z-index` 高于消息流）：
  - 搜索框（autofocus，输入即过滤，大小写不敏感包含匹配）。
  - 列表：`role="listbox"`，选项 `role="option"` + `aria-selected`；当前模型项尾部 Check 图标；非发现列表补入的当前模型显示「当前」徽标。
  - 状态区：loading（「正在获取模型列表…」）；error（错误信息 + 重试按钮）；notConfigured（「请先在设置中完成 AI 接入配置」）；空过滤结果（「无匹配模型」）。
  - footer：模型数与刷新按钮（非 loading 时可点）。
- 交互：点击外部 / Esc 关闭；↑↓ 在过滤结果中移动高亮，Enter 选中高亮项；选中后关闭并回传。`prefers-reduced-motion` 不加动画（保持简单，直接显隐）。
- testid：`ai-chat-model-trigger`、`ai-chat-model-menu`、`ai-chat-model-option`（`data-model-id`）、`ai-chat-model-refresh`。

### Step 5 ComposerBar 接入

- 删除原生 `<select>` 与 `AIComposerModelOption` 导出。
- Props：`models` → `modelOptions: ResolvedAIModelOption[]`、新增 `modelOptionsLoading: boolean`、`modelOptionsError: string | null`、`modelOptionsNotConfigured: boolean`、`onModelOptionsRefresh: () => void`；`model` / `onModelChange` 不变。

### Step 6 页面接线 `index.tsx`

- 删除 `chatModelOptions` 假数组（含 `:deep`）。
- `const chatModelOptionsState = useAIChatModelOptions({ providerPreset: providerPresetId, baseUrl: normalizedBaseUrl, secretVersion: secretStatus?.secretVersion, enabled: Boolean(secretStatus?.hasKey && normalizedBaseUrl) })`。
- `const chatModelOptions = mergeAIModelOptions(chatModelOptionsState.models, activeChatModel)`。
- ComposerBar 传新 props；`handleChatModelChange` 保持原语义（切模型落会话）。

### Step 7 样式 `index.css`

- `.aiwb-chip-model` 由 label 包 select 改为 button（保持 132×32 外观与图标位）。
- 新增 `.aiwb-model-menu`（宽 288px、max-height 360px、白底、1px 边框 `--awb-border`、圆角 `--awb-radius-card`、阴影 `--awb-shadow-2`）、`__search`、`__list`（滚动）、`__item`（hover/`[aria-selected]` 高亮、`data-current` 加粗）、`__meta`（footer）、`__badge`（「当前」徽标）、错误行样式。1080px 断点不需要特殊处理（宽度固定）。

### Step 8 测试

- `modelSelectUtils.test.ts`：merge 去重 / 置顶 / 补入缺失当前模型 / 排序；TTL 新鲜与过期；cache key 归一（尾斜杠 baseUrl）。
- `useAIChatModelOptions.test.ts`（renderHook + fake timers）：未配置不请求；成功缓存命中（第二次挂载不再调 service）；失败输出 error 且保留旧列表；refresh 强制重拉；代际守卫（旧响应迟到不覆盖）。
- `ModelSelect.test.tsx`：打开弹层展示选项；搜索过滤；选择回调；错误 + 重试；未配置提示。
- `ComposerBar.test.tsx`：适配新 props（存在 ModelSelect 即冒烟 + 模型切换回调）。
- `index.test.tsx`：
  - mock `../../services/aiModelDiscovery`（`listModels` 返回固定模型集）。
  - 既有「模型切换落会话」用例：改为选择真实模型（如 `Qwen/Qwen3-8B`）断言 `dbUpdateMock` 收到 `runtimeSettings.model === 'Qwen/Qwen3-8B'`；删除 `:deep` 相关断言。
  - 新增：页面挂载后模型下拉包含发现返回的模型。

### Step 9 文档

- `docs/ai/MODULES/ai-assistant.md`：在 2.1.x 增补「模型选择真实化」小节（链路、缓存、语义：会话级切换 + 全局默认在设置页），关键文件清单同步。

## 6. 验证与收尾

- `npm run lint`
- `npm run test:renderer`（新增与回归全绿；既有 2 个统计页失败为基线既有问题，不在本轮范围）
- `npm run build`
- `npm run dev` 最终启动验证（人工确认：模型下拉可开、有真实列表、切换后发送正常）

## 7. 提交切片

单一切片：`feat: AI 助手模型选择接入真实模型列表`（正文中文无序列表：发现链路复用、假深度模式移除、会话级切换语义、缓存与刷新、测试与文档）。

## 8. 验收清单

- [ ] 未配置 AI 接入：chip 显示当前模型占位（默认 gpt-4.1-mini），弹层提示先去设置，不发请求。
- [ ] 已配置：打开弹层即见真实模型（SiliconFlow 应返回全部可用模型），当前模型置顶且有「当前」标注。
- [ ] 搜索过滤可用；键盘 ↑↓ + Enter 可选；Esc / 点击外部关闭。
- [ ] 选择模型后：chip 立即更新；`aiChatSessions` 落库 `runtimeSettings.model`；下一轮发送使用新模型（`provider.model`）。
- [ ] 切换会话：模型跟随目标会话恢复（既有 hydrate 逻辑不回归）。
- [ ] 断网 / Key 失效：弹层显示错误与重试；旧列表（如有缓存）仍可选用；不阻塞发送（发送链路自有失败处理）。
- [ ] 5 分钟内重复进入页面不再重复请求（缓存命中）。
- [ ] 假「深度模式」选项彻底移除，全仓无 `:deep` 残留。
- [ ] lint / renderer 测试 / build / dev 启动全部通过。

## 9. 风险与回滚

- 风险低：全部 renderer 层改动，消息/动作/编排/持久化合同零变更；发现失败时选择器退化为「仅当前模型」，不影响发送。
- 回滚方式：revert 单个提交即可恢复原占位实现（但不建议，占位态含必失败的假选项）。
