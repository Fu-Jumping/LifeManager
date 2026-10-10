# AI 周反思信 MVP 实施计划（前三件事第 2 件 · 阶段一切片 1）

- 创建日期：2026-10-10
- 状态：已自检，待实施（本文档即 AGENTS.md 要求的计划先行文档）
- 上游：`docs/plans/2026-10-10-personal-ai-product-definition-and-data-classification.md`（产品定义 §5 规格、§3 隐私契约）
- 用户拍板（2026-10-10）：现在启动；知宁 bug 不修、仅作能力仓库

## 1. 目标

在 LifeManager 内实现「AI 周反思信」最小闭环：手动生成 → 本地保存 → 信内确认一个行动写回任务域 → 下次生成时自动回顾上周行动。同时落地数据分类的第一批硬约束测试。

## 2. 范围与非目标

**做**：周聚合器、AI 生成服务（主进程）、反思信页面与导航入口、外发预览确认（日记正文默认不外发）、行动确认写回任务、上周行动回顾、S1 隐私标记与回归测试。

**不做（本切片）**：定时提醒（手动触发）、证据跳转到源页面（先展示证据文本摘要）、记忆卡治理（阶段二）、会话延续（阶段三）、心理支持能力（阶段四）、多周对比图表、导出。

## 3. 架构取舍

| 决策 | 选择 | 理由（含放弃项） |
|---|---|---|
| 反思信存哪 | 新实体 `reflectionLetters`（lowdb） | weeklyReviews 是手写周回顾，混入 AI 长信会污染语义；独立实体可独立定级 S1 |
| 同步 | 不加 `SYNC_DOMAINS` 白名单 | 同步为白名单制（`src/types/sync.ts:3-19`，apply 端 switch 显式 case），不加即永不上云——这正是硬约束的实现方式 |
| AI 调用 | 仿 `electron/ai/coach.ts` 新建 `electron/ai/reflection.ts` + IPC `ai:generate-reflection-letter` | 与既有 parse/coach 同构，走 `AIProviderAdapter.parseInput`；不新建 provider 机制 |
| 聚合器位置 | `src/services/weeklyReflectionPack.ts`（渲染层共享） | contextPack 同在 src/services；主进程只做模型调用，聚合数据由渲染层组装后传入（与 coach 的 contextPack 流向一致） |
| 行动写回 | 直接 `saveTask` 创建任务 + 信内记录 `confirmedTaskId` | aiActionProposals 链路面向"修改既有任务"，创建新任务走命令层更简单直接；不重开 proposal 断链 |
| 日记正文外发 | 默认不外发；确认弹窗中显式开关 | 产品定义 §3.3 闸口；隐私默认最小化 |
| 入口 | 新一级页 key='13'「周反思信」，加入共享温室背景页 | 独立入口承载"每周一封信"叙事；书房专属主题后续再加 |

## 4. 数据设计

### 4.1 新类型（src/types/index.ts）

```ts
export type ReflectionLetterDimension = 'task' | 'focus' | 'sleep' | 'diet' | 'water' | 'habit' | 'journal' | 'overall';
export type ReflectionDataStatus = 'sufficient' | 'limited';

export interface ReflectionLetterObservation {
  dimension: ReflectionLetterDimension;
  text: string;                    // 结论文本（措辞需与 dataStatus 匹配）
  dataStatus: ReflectionDataStatus;
  evidence: string[];              // 人类可读证据摘要（如「睡眠 10/06–10/12：7 天中 6 天有记录」）
}

export interface ReflectionLetterAction {
  title: string;                   // 仅行为语义，禁止心理归因
  note?: string;
  status: 'suggested' | 'confirmed' | 'rejected' | 'rewritten';
  confirmedTaskId?: string;
  rewrittenTitle?: string;
}

export interface ReflectionLetter {
  id: string;
  weekStart: string;               // YYYY-MM-DD（周一）
  weekEnd: string;                 // YYYY-MM-DD（周日）
  generatedAt: string;
  providerModel?: string;          // 生成时模型名（不存 baseUrl 完整串、绝不存密钥）
  observations: ReflectionLetterObservation[];
  suggestedAction: ReflectionLetterAction;
  lastWeekReview?: { lastLetterId: string; actionTitle: string; taskStatus: 'completed' | 'partial' | 'open' | 'missing'; comment: string };
  encouragement: string;
  privacyLevel: 'S1-local';        // 硬约束标记（§3.6-3 测试断言）
  derivedFrom: string[];           // 参与生成的数据域名（§3.4 派生标记）
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}
```

`DBData` 增加 `reflectionLetters?: ReflectionLetter[]`；`electron/db.ts` 的 `createEmptyData` 与 `normalizeSnapshot` 各加一行兜底。

### 4.2 AI 结果类型（src/types/ai.ts）

`AIReflectionInput`（IPC 入参：weekPack + includeJournalExcerpts）与 `AIReflectionResult`（observations/suggestedAction/lastWeekReview.comment/encouragement），schema 与 normalize 放 `src/shared/ai/schemas.ts`（`AI_REFLECTION_SCHEMA_NAME` + `AI_REFLECTION_JSON_SCHEMA` + `normalizeAIReflectionResult` + `createEmptyAIReflectionResult`，仿 coach 模式）。

### 4.3 周聚合器（src/services/weeklyReflectionPack.ts）

输入 `(snapshot: DBData, {weekStart, weekEnd})`，输出：

- `coverage`: 各维度记录覆盖天数/7（sleep/diet/water/journal/habit/focus/task）；
- `taskSummary`：复用 `getTaskDateRangeViews`（周区间）统计完成/未完成/新增；
- `sleepSummary/dietSummary/waterSummary`：复用 `wellnessTrends.ts` 的 `summarizeSleepTrend/summarizeDietTrend/summarizeWaterTrend`（既有 7 天窗逻辑，改为显式周区间）；
- `focusSummary`：focusLogs 周内总时长与天数（新聚合，contextPack 原未覆盖）；
- `habitSummary`：habitRecords 周内打卡情况；
- `journalMeta`：周内日记的日期与字数（**不含正文**）；`includeJournalExcerpts=true` 时附每篇前 120 字摘要；
- `memoryCardTitles`: active 记忆卡标题（仅标题）；
- `lastWeek`: 上一封信 suggestedAction + 该任务当前状态（completed/open，按任务 status 与 deletedAt 判定）。

周界计算复用 `src/pages/Calendar/utils.ts` 的 `getWeekRange`（isoWeek）。

## 5. 原子步骤（四切片）

### 切片 1：类型与数据层

1. `src/types/index.ts`：新增 §4.1 类型；`DBData` 加可选字段。
2. `electron/db.ts`：`createEmptyData` 加 `reflectionLetters: []`；`normalizeSnapshot` 加数组兜底。
3. 新建 `src/repositories/reflectionLetterRepository.ts`：仿 `weeklyReviewRepository`（readCollection/writeCollection + soft delete 过滤）。
4. 新建 `src/commands/reflectionLetters.ts`：仿 `commands/weeklyReviews.ts`（save/get-by-week/list-all）。
5. 新建 `src/services/syncDomains.privacy.test.ts`：断言 `SYNC_DOMAINS` 不含 `reflectionLetters`、`aiChatSessions`、`aiMemoryCards` 等本地域（硬约束 §3.6-1）。
6. 测试：repository/commands 单测（保存、按周读取、软删除）；`npm run test:renderer`。

### 切片 2：聚合器与 AI 生成服务

1. `src/services/weeklyReflectionPack.ts`：§4.3 聚合器；导出纯函数便于测试。
2. `src/shared/ai/prompts.ts`：`buildReflectionSystemPrompt()`（温和教练人设、证据必引、dataStatus 语义、禁问责/禁连击话术、行动只写行为语义）与 `buildReflectionUserPrompt(pack, includeJournalExcerpts)`。
3. `src/shared/ai/schemas.ts`：schema + normalize（含**强制降级**：coverage<0.6 的维度，AI 返回 sufficient 一律改写为 limited）。
4. `src/types/ai.ts`：Input/Result 类型。
5. `electron/ai/reflection.ts`：`setupAIReflection(ipcMain, deps)`，handler 读密钥、组 prompt、`providerRegistry.parseInput`、normalize、返回 `AIReflectionResult`；仿 `coach.ts` 的错误路径。
6. `electron/main.ts` 注册；`electron/preload.ts` 暴露 `aiGenerateReflectionLetter`。
7. `src/services/aiClient.ts`：`runReflection(input)` 封装。
8. 测试：`weeklyReflectionPack.test.ts`（聚合数值、coverage、日记正文默认不在输出中）；`electron/ai/reflection.test.ts`（仿 `coach.test.ts`：schema 名、normalize 降级、无密钥错误）；`npm run test:renderer && npm run test:electron`。

### 切片 3：页面与入口

1. 新建 `src/pages/WeeklyReflection/`：`index.tsx` 薄壳 + `components/WeeklyReflectionScene.tsx`（外壳+状态：未配置 AI / 无信 / 有信）+ `components/ReflectionLetterView.tsx`（观察卡含证据与数据充分度标签、行动区、上周回顾、鼓励位）+ `components/GenerateReflectionLetterModal.tsx`（**外发预览**：列出将发送的数据清单，日记摘要默认不勾选）+ `WeeklyReflectionScene.css`（信笺纸质感，BEM 前缀 `weekly-reflection-*`，仅引用全局变量）。
2. `src/App.tsx`：`initialItems` 加 `{key:'13', icon: MailOutlined, label:'周反思信'}`；`renderContent` 加分支；加入共享温室背景页清单。
3. 未配置 AI 时渲染 ProviderStatusBanner 同款 Alert + 「打开 AI 设置」（复用 `openUserOptions('ai')` 通道）。
4. 测试：页面测试（未配置降级、生成弹窗默认不含日记正文勾选、信件渲染含 dataStatus 标签与 privacyLevel）。

### 切片 4：行动确认写回与上周回顾

1. `components/ActionConfirmModal.tsx`：确认（可改写标题）/拒绝；确认时 `saveTask`（dueDate=下周一，title=行为语义），回写信件 `suggestedAction.status/confirmedTaskId/rewrittenTitle`。
2. 写回净化：确认弹窗仅提交 `action.title/action.note` 独立字段；测试断言任务 title/note 不含 observations 文本（§3.6-4 简化实现）。
3. 聚合器 `lastWeek` 注入生成流程（生成弹窗预览中显示"将回顾上周行动：xxx"）。
4. 测试：写回链路（mock taskCommands）、状态回写、拒绝路径。

## 6. 验证命令（每切片后跑，全部完成后整套重跑）

```bash
npm run lint
npm run test:renderer
npm run test:electron
npm run build
npm run dev   # 最终启动验证（收尾必跑）
```

## 7. 提交切片

按「一个完整可验证阶段一次提交」：切片 1+2（数据层与 AI 服务，可独立验证）为一个提交；切片 3+4（页面闭环）为一个提交。标题拟为 `feat: 新增 AI 周反思信数据层与生成服务`、`feat: 新增周反思信页面与行动确认闭环`，正文中文无序列表。

## 8. 验收清单

- [ ] 手动生成当周反思信成功；AI 未配置时页面给出明确降级提示与设置入口
- [ ] 每条观察带 ≥1 条证据文本与 dataStatus 标签；coverage<0.6 维度永不显示"结论级"
- [ ] 生成前预览外发清单；日记正文默认不外发，勾选后才包含
- [ ] 确认行动后任务列表出现该任务（仅行为语义）；拒绝/改写路径可用；信内状态同步更新
- [ ] 下次生成时 lastWeekReview 自动出现且任务状态正确
- [ ] reflectionLetters 永不出现于 SYNC_DOMAINS（回归测试通过）
- [ ] 所有新 UI 文案为中文，无乱码；lint/test/build/dev 全绿
- [ ] docs/ai/FEATURE_MAP.md 与 docs/product/ 相应更新（阶段收尾时）

## 9. 自检记录（2026-10-10）

- 涉及文件清单来自两轮只读代码调查（AI 服务/数据层、渲染层/测试模式），路径与行号已核对到调查报告；实现时若发现偏差，先修计划再写码。
- 隐私硬约束 §3.6-1/3/4 在本切片落地；§3.6-2（S2 外发拦截）因 S2 数据尚未存在，顺延至阶段四前实现，已在产品定义 §3.6 标注。
- 与产品定义 §5 的两处有意收缩：证据先文本摘要后跳转、提醒后置——均记录于 §2 非目标。
