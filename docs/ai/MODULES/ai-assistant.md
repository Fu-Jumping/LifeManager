# AI 助手模块

适用范围：修改 AI 解析、候选结构、候选确认动作、提示词与 provider 适配

最后更新时间：2026-05-09

## 1. 模块边界

AI 助手当前分三层：

- 渲染层：`src/pages/AIAssistant/*` + `src/components/AIAssistant/*`
- 共享解析层：`src/shared/ai/*`
- 主进程 provider 层：`electron/ai/*`

核心原则：

- parse 阶段只产出候选，不直接执行写库
- 真正落库走 commands / repositories 边界
- 结构化输出必须匹配 schema，再进入候选卡编辑和确认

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

### Provider 与验证

- `electron/ai/providerRegistry.ts`
- `electron/ai/providers/*`
- `electron/ai/providerValidation.ts`
- `src/services/aiConnectionValidation.ts`

### 自动动作

- `src/services/aiAssistantAutoActions.ts`
- `src/services/aiAssistantContextPack.ts`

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
- 自动动作支持 undo：`undoAIAssistantAutoAction`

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
