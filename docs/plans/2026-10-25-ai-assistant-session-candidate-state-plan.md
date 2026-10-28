# AI 助手会话级候选状态记忆(跨轮字段沿用根治)实施计划

> 立项背景:第四卷多轮专项评测(2026-10-25)MT08/MT12 观察项——跨轮修改只提及部分字段时(「组会改到十点半了」),日期沿用依赖 capture 提示词条目软约束,模型两跑间在「planDate 留空 / 沿用 10-13」之间波动,未根治。用户 2026-10-25 拍板立项,下一轮执行。

状态:已立项待实施(本文档自检完成后即可作为唯一执行依据,无 TBD/占位)。

## 1. 目标与范围

- **目标**:同一会话内,用户对上一轮未确认候选做部分字段修改时(只改时间/标题等),应用自动沿用未提及字段,消除对模型提示词软约束的依赖,使 MT08/MT12 类行为 100% 确定。
- **范围**:capture 产出的未确认候选(tasks / taskUpdates / dietCandidates / sleepCandidate / habitCandidates 等)的会话内状态记录、parse 上下文注入、本地字段补全、生命周期管理。
- **明确不做**:已确认落库候选的跟踪(写入后由库与 undo 链路负责);跨会话候选继承;候选自动确认。

## 2. 架构取舍与 source of truth

- **方案 A(会话实体持久化候选池)**:候选池存 `AIChatSession` 新字段,刷新/切会话可恢复。持久化合同变更 + 保留策略 + 迁移考虑,改动最大。
- **方案 B(编排器内存态候选池)**:每轮 capture 结果由页面/controller 维护在会话内存中,随会话 hydrate 重建。不碰持久化合同;刷新丢失(未确认候选本就是易失交互态,可接受)。
- **方案 C(仅注入 prompt 软约束)**:最小改动但仍依赖模型,不解决问题本身。
- **拍板口径(2026-10-25「立项,根治」)**:采用 **B 为核心 + A 轻量附加**——内存态池负责确定性补全(核心),同时把最近一轮候选摘要持久化到会话实体(可选字段,旧数据视为空)以支持刷新后「沿用上一轮」的第一跳;不引入必须迁移的破坏性模型变更。
- source of truth:**候选池以 controller 内存态为准**;会话实体上的持久化字段只是恢复快照,不做双写仲裁(恢复时若内存态存在则覆盖快照)。

## 3. 涉及文件与职责

| 文件 | 改动 |
| --- | --- |
| `src/types/ai.ts` | 新增 `AIChatPendingCandidateRef`(候选池条目:候选类型/载荷摘要/来源轮次/createdAt);`AIChatSession` 增可选 `lastPendingCandidates?: AIChatPendingCandidateRef[]`;`AIAssistantParseInput` 增可选 `recentCandidates` |
| `src/services/aiChatOrchestrator.ts` | `RunAIChatTurnInput` 增可选 `recentCandidates`;`handleCapture` 收尾把本轮候选摘要经返回值/回调交回页面;新增本地字段补全入口 |
| `src/shared/ai/prompts.ts` | `buildAIAssistantUserPrompt` 渲染「未确认候选」块(带候选编号/类型/字段);近期对话块补「修改上表候选时未提及字段沿用候选值」指令 |
| `electron/ai/parseInput.ts` | 透传 `recentCandidates` 到 user prompt 构建 |
| `src/components/AIAssistant/useAIChatController.ts` | 维护 `pendingCandidates` 内存态:每轮 capture 后写入;候选确认/清上下文/新会话/切会话时增删 |
| `src/pages/AIAssistant/index.tsx` | `handleSendChatMessage` 把候选池注入 `runAIChatTurn`;候选确认链路(confirm 成功后)从池中移除对应条目 |
| `src/repositories/aiChatRepository.ts` | 会话 upsert 携带 `lastPendingCandidates`(旧会话数据缺省视为空,无迁移动作) |
| 测试 | `aiChatOrchestrator.test.ts` / `prompts.system.test.ts` / `useAIChatController` 相关 / `aiAssistantQuery` 不涉及 |

## 4. 原子步骤

1. **S1 类型与会话字段**:定义 `AIChatPendingCandidateRef`;`AIChatSession.lastPendingCandidates` 可选字段;`normalizeChatSession`/repository 读写路径缺省空数组,旧数据零迁移。验证:`npm run test -- --runTestsByPath src/repositories/aiChatRepository.test.ts`。
2. **S2 候选池内存态(controller)**:controller 增 `pendingCandidates` state;每轮 `runAIChatTurn` 返回的候选载荷摘要化入池(同类型同实体去重、保留最近 10 条);`clearContext`/新会话/切换会话时重置为该会话快照。验证:controller 新增单测(入池/去重/清空/恢复)。
3. **S3 parse 上下文注入**:编排器与主进程透传 `recentCandidates`;`buildAIAssistantUserPrompt` 渲染候选块(每条 ≤200 字,最多 8 条)与沿用指令。验证:`prompts.system.test.ts` 断言(有候选渲染/无候选不渲染/条数截断)。
4. **S4 本地确定性补全(核心)**:`handleCapture` 内对 taskUpdates/tasks 候选执行「同实体匹配 + 空字段沿用」——匹配规则复用 `resolveUniqueTaskUpdateTarget` 的评分(候选池条目的标题/类型相关性);仅补空字段(planDate/startTime 等),不覆盖模型显式给出的字段;与既有 `applyRelativeDateShiftToTaskUpdateCandidates` 串联(先相对偏移、后字段沿用)。验证:`aiChatOrchestrator.test.ts` 新增用例——MT08 形状(T2 只改时间,池中候选带日期 → 候选 planDate=沿用值)、MT12 形状、显式日期不覆盖、池为空不补。
5. **S5 生命周期接线(页面)**:候选确认成功(按候选 id/类型定位)后从池移除;`lastPendingCandidates` 随会话保存。验证:`index.test.tsx` 确认后移除/切会话恢复快照两用例。
6. **S6 评测与稳定性**:dev + CDP 跑 `MT08,MT12`(3 轮各,日期应全稳定)+ 守护组 `MT05,MT07,MT10,MT13,MT15,MT16` + v3 `MT01-MT04`。命令:`node scripts/eval/run-eval.mjs --cases docs/testing/ai-assistant-eval-suite-v4-cases.json --ids MT08,MT12 --tag cand-s1 --rerun 1` 等。数据备份/恢复口径同第四卷(`artifacts/eval-backup-*` 惯例)。

## 5. 提交切片

- 提交 1:S1+S2+S3(类型/候选池/注入通道,可独立回滚)
- 提交 2:S4+S5(确定性补全 + 页面生命周期,功能闭环)
- 每笔提交前:lint 零警告 + 相关定向测试全绿;最后 `npm run dev`。

## 6. 验收清单

- [ ] MT08/MT12 各 3 跑,跨轮字段(日期)100% 沿用,判分 pass 且无波动
- [ ] 守护组(v4 其余 6 条)与 v3 MT01-04 零回归
- [ ] 候选确认后池中移除,重复确认无双写;清上下文/新会话候选池清空
- [ ] 旧会话数据(无 `lastPendingCandidates`)加载零异常
- [ ] `npm run lint` / `npm run test` / `npm run build` 全绿;最终 `npm run dev` 启动验证通过
- [ ] `MODULES/ai-assistant.md` 新增实施结果小节;观察项关闭
