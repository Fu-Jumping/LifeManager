# 智能体全功能操作层实施计划（AI 对各功能数据的读/建/改/删）

- 创建日期：2026-10-10
- 状态：已规划、**未实施**（本计划由 2026-10-10 调查会话产出，代码实施在新会话按本计划执行）
- 用户拍板（2026-10-10）：不等周反思信试用，优先完成「操作层面」——智能体能读取、修改、新建、删除 LifeManager 各功能的数据
- 上游：`docs/plans/2026-10-10-personal-ai-product-definition-and-data-classification.md`（数据分级与隐私契约不变，继续适用）
- 调查依据：2026-10-10 只读代理对动作链路 10 项精确调查（结论已并入 §1，行号以调查当日为准，实施时若有漂移以实际代码为准）

## 1. 现状基线（实施前必读）

**已有骨架**（动作框架四件套，全部保留并扩展，不推翻）：

- 注册表 `src/shared/ai/actionRegistry.ts`：10 项——可执行 4 项（`task.markStatus` L21、`task.updateFields` L31、`journal.appendDailySummary` L55、`weeklyReview.append` L66），blocked 占位 6 项（sync/account/apiKey/delete/bulk/settings，L77-130）。
- 提案生成 `src/services/aiActionProposalBuilder.ts`：唯一入口 `buildAIActionProposalsFromUserText`(L434)，纯正则解析聊天文本（改日期 L97 / 标完成 L83 / 今日总结追加 L443 / 周回顾追加 L448），与 AI parse 结果**完全解耦**。
- 执行器 `src/services/aiActionExecutor.ts`：`executeAIActionProposal`(L280) 校验→按 toolName 分发→经 commands 落库→`createExecution`(L199) 生成 undoPayload；`undoAIActionExecution`(L365) 仅支持 3 种 payload（task 字段回写 / journal upsert / weeklyReview 恢复或软删）。
- 风险策略 `src/services/aiActionRiskPolicy.ts`：本地裁决唯一真相（模型自报只升不降）；工具名含 delete/remove/bulk/sync/account/apikey/setting 关键词即 blocked（L159）；low+confidence≥0.85 自动执行，否则 confirm。
- 自动执行 `src/services/aiAssistantAutoActions.ts`：另一条平行链路，仅 3 类低风险（任务状态、今日总结追加、周回顾追加）。

**两个关键断点**（本计划要修的核心）：

1. **聊天确认链路断裂**：渲染链 ChatMessageList L101 → ActionProposalCards L79 → `useAIChatController.ts` L179 → `src/pages/AIAssistant/index.tsx` L1195-1197 的 `onConfirmProposal` / `onRejectProposal`（及撤销回调）**均为 `async () => undefined` 空实现**——用户在聊天里点「确认」什么都不会发生，不执行、不改 proposal.status、不持久化。
2. **两条落库路径不统一**：parse 候选卡（新建类主路径）确认后**直接调** `commands/aiAssistant.ts` 聚合命令（confirmTaskCandidate L1822、sleep L2059、diet L2165、water L2203、habit L2090/2126、focus L2019、dailySummary L1947、weeklyReview L1986、memoryDraft L2271），**绕过** executor 与风险策略——新建类目前没有统一 undo。

**commands 层删除能力盘点**：`softDeleteTask`(tasks.ts L444)、`softDeleteSleepRecord/DietRecord/DietFavorite/WaterIntake`(wellness.ts L243/326/361/455)、`softDeleteWeeklyReview`(L147)、`deleteFocusSession`(focus.ts L383) 已有；**habits 无删除（仅 archiveHabit）、journals 无按日删除命令**。

**新建类操作的真实现状（重要，避免重复建设）**：任务/专注/睡眠/饮食/饮水/习惯打卡/日记草稿/周回顾草稿的「新建」**已经通过 parse 候选卡链路可用**（用户确认后落库）。真正缺的是：**修改、删除、查询统一**与**聊天流里的完整操作闭环（提案→确认→执行→撤销）**。

## 2. 目标与范围

**目标**：LifeManager 智能体具备对各功能数据的完整操作能力，且**全部写操作收敛到统一动作框架**（注册表→提案→风险裁决→执行→撤销），聊天流确认/拒绝/撤销链路可用。

**范围（做）**：任务、习惯、专注、睡眠、饮食、饮水、日记、周回顾、课程/学期、倒计时、项目进度的 create/update/softDelete 动作；查询类只读动作；聊天确认断点修复；风险策略从关键词阻断改为显式注册制；新建类 undo。

**非目标（不做，硬边界）**：

1. 硬删除（permanentlyDelete/ClearAll）、批量操作、同步、账号、API Key、设置类动作**永久 blocked**（保持现有占位与测试）。
2. 心理域数据（反思信、AI 记忆卡正文、聊天会话）**不提供 AI 删除/修改动作**（S1/S2 数据只归用户手动管理，见产品定义 §3.1）。
3. Notes 文件工作区（独立文件系统模型）不在本期。
4. 不改候选卡交互形态（用户已习惯）；统一两条落库路径是二期目标（见 §3 决策 D）。
5. 不动知宁仓库。

## 3. 架构决策

| # | 决策 | 理由 |
|---|---|---|
| A | **扩展而非重建**：沿用 actionRegistry/proposalBuilder/executor/riskPolicy 四件套 | 边界已稳定、测试齐全；推翻违背长期主义路线 |
| B | **风险策略改「显式注册制」**：删除类工具在注册表显式声明 `riskDefault:'high' + requiresConfirmation`，风险策略不再按 delete 关键词一刀切阻断；blocked 清单收敛为 §2 非目标五类 | 现关键词表（riskPolicy L159）会阻断本计划要开的软删动作；本地裁决、只升不降、安全测试结构全部保留 |
| C | **删除=软删+快照撤销**：所有 delete 动作执行前快照记录，undo=恢复原记录；新建类 undo=软删新建记录 | 与仓库回收站语义一致；undoAvailable 恒真不变 |
| D | **两期统一**：第一期（本计划）打通聊天 proposal 链路并把修改/删除/查询收进 executor；第二期（另行计划）把候选卡的确认落库也切到 executor（`executor:'user-confirmed'`），实现单一动作总线 | 一期内同时动两条路径风险过大；候选卡链路正在服务用户，不能断 |
| E | **提案生成分层**：修改/删除意图走正则+实体匹配（扩展现有 builder）；新建意图继续走 parse 候选卡（已有且体验好）；查询走 recall/contextPack 增强 | 不把 builder 正则扩成全域怪兽；parse 候选本来就是结构化最好的新建路径 |
| F | **执行底座复用聚合命令**：executor 各新分支调 `commands/aiAssistant.ts` 的 confirm*/领域命令与 wellness/focus/calendar 等命令，不绕过 commands 层 | 仓库铁律「写入收口到 commands/repositories」 |

## 4. 动作清单（目标注册表）

风险列：low=可自动（confidence 达标时）、high=必须确认、blocked=永久阻断。

| 域 | 动作 | 风险 | 撤销方式 |
|---|---|---|---|
| 任务 | task.markStatus（已有）/ task.updateFields（已有） | low | 回写 previousFields（已有） |
| 任务 | **task.create** | low | 软删新建任务 |
| 任务 | **task.softDelete** | high | 恢复快照（restoreDeletedTask 语义） |
| 专注 | **focusLog.create**（补录） | low | deleteFocusSession |
| 专注 | **focusLog.delete** | high | 恢复快照 |
| 习惯 | **habit.checkIn** | low | 软删该条 habitRecord |
| 习惯 | **habit.create** | low | 归档新建（archiveHabit） |
| 习惯 | **habit.archive** | high | 恢复 archived 标记 |
| 睡眠 | **sleep.upsert**（新建/修改） | low | 快照恢复或软删新建 |
| 睡眠 | **sleep.softDelete** | high | 恢复快照 |
| 饮食 | **diet.create / diet.softDelete** | low / high | 软删新建 / 恢复快照 |
| 饮水 | **water.setAmount / water.softDeleteDay** | low / high | 快照恢复 |
| 日记 | journal.appendDailySummary（已有）/**journal.replaceDay** | low / high | 快照恢复（journals 按日 map） |
| 周回顾 | weeklyReview.append（已有）/**weeklyReview.replace / weeklyReview.softDelete** | low / high / high | 已有 / 快照 / 快照 |
| 课程 | **course.upsert / course.softDelete** | low / high | 快照 |
| 学期 | **semester.upsert / semester.softDelete** | high / high | 快照 |
| 倒计时 | **countdown.upsert / countdown.softDelete** | low / high | 快照 |
| 项目进度 | **progress.log**（记进度增量） | low | 软删该条 progressRecord |
| 查询 | **query.list**（今日任务/指定日睡眠饮食等只读） | low（免写） | 不需要 |
| 阻断 | sync / account / apiKey / settings / bulk / hardDelete（保持占位） | blocked | — |

## 5. 原子步骤（七切片，按序实施，每片独立可验证）

### 切片 0：断点修复与框架改造（最高优先，其他切片依赖它）

1. 补全 `src/pages/AIAssistant/index.tsx` L1195-1197 空回调：`onConfirmProposal` → `executeAIActionProposal({executor:'user-confirmed'})` + `updateActionProposalStatus('confirmed')` + 持久化 `saveActionProposals`；`onRejectProposal` → 状态 rejected + 持久化；撤销回调 → `undoAIActionExecution` + 状态回退。经 `useAIChatController` options 注入。
2. riskPolicy 关键词表改造：`delete/remove` 从阻断关键词表移除，改为「注册表 `riskDefault:'blocked'` 或未注册才 blocked」；`bulk/sync/account/apikey/setting/hardDelete/permanently/clear` 保留阻断。同步更新 `aiActionSafety.test.ts` 的破坏性清单（软删动作必须**不再**出现在阻断断言里，硬删仍必须阻断）。
3. executor 泛化：新增通用快照型 undoPayload（`{kind:'snapshot-restore', domain, record}`）与新建回滚型（`{kind:'create-rollback', domain, recordId, softDeleteCommand}`）；deps 注入各域命令。
4. 测试：聊天确认链路（页面级，mock executor+commands）；riskPolicy 新断言；executor 快照 undo 单测。
5. 验证：`npm run test:renderer && npm run test:electron`。

### 切片 1：任务域补全

task.create / task.softDelete：注册表+风险合同+builder 正则（「新建一个任务…」「把…删了/移到回收站」）+executor 分支+undo+测试。

### 切片 2：健康域（睡眠/饮食/饮水）

sleep.upsert / sleep.softDelete / diet.create / diet.softDelete / water.setAmount / water.softDeleteDay。实体匹配按日期（今天/昨天/MM-DD）定位记录。

### 切片 3：习惯与专注

habit.checkIn / habit.create / habit.archive / focusLog.create / focusLog.delete。

### 切片 4：日记与周回顾

journal.replaceDay / weeklyReview.replace / weeklyReview.softDelete（append 已有）。

### 切片 5：课程、学期、倒计时、项目进度

course/semester/countdown 的 upsert/softDelete + progress.log。学期涉及学期内周课表联动，风险全部 high。

### 切片 6：查询与文档

query.list（只读，返回结构化结果进聊天回复）；更新 `docs/ai/FEATURE_MAP.md` §11、`docs/product/modules/ai-assistant.md`、本计划验收清单打勾；合并策略文档 zcode 区补实施记录。

**每片通用收尾**：`npm run lint && npm run test`（该片新测试全绿 + 既有不回归）。

## 6. 验证与提交

- 每切片：lint + 相关测试；全部完成：`npm run build` + `npm run dev` 启动验证（收尾必跑）。
- 提交切片：0+1 一个提交（框架+任务域）、2+3 一个（健康与习惯专注）、4+5 一个（日记周回顾与课程杂项）、6 一个（查询与文档）。标题 `feat: 智能体动作框架打通聊天确认与任务域操作` 等，正文中文无序列表。
- 新文档入库沿用 `git add -f`（docs/* 默认被忽略，见 .gitignore L59）。

## 7. 验收清单

- [x] 聊天里说「把昨天的睡眠记录删了」→ 出现 high 风险提案卡 → 点确认 → 记录进回收站语义（软删）→ 点撤销 → 恢复（生成器/执行器测试 + 页面确认→撤销链路测试覆盖）
- [x] 聊天里说「把 XX 任务改到周五」→ low 提案自动执行或一键确认 → 任务日期变更 → 可撤销（已有行为不回归；本轮补齐「改到周几」=最近该星期几的解析并有测试）
- [x] 各域新建走候选卡不变；修改/删除走 proposal 确认（候选卡链路与页面测试全部未改动且通过）
- [x] 硬删/批量/同步/账号/Key/设置 任何措辞都仍被阻断（安全测试）
- [x] 心理域（反思信/记忆卡/聊天记录）无任何 AI 删除修改动作（注册表/执行器/生成器零相关条目，已 grep 审计；反思信/记忆/聊天命令文件本轮零改动）
- [x] undo 全覆盖：每个新动作执行后可撤销并还原（五类 undoPayload、14 个域的分发分支均有单测覆盖）
- [x] lint / test / build / dev 全绿；docs 同步更新（lint 干净；全量测试仅剩基线既有统计页 2 失败（干净基线复现，与本次无关）；build 通过 tsc+vite+electron-builder；dev 启动验证见 §9 末条；docs 已同步 FEATURE_MAP/产品文档/合并策略文档）

## 8. 冲突处理原则（给实施会话）

- 行号若与现状漂移：以本计划的**结构意图**为准（函数名/职责），自行定位。
- 若发现 builder 正则路线在某域不可行（歧义过大），允许为该域改走「parse 候选→proposal 转换」轻通道，但必须在计划本文档追加「修正记录」小节说明，不得静默变更架构。
- 每完成一切片，在本文档验收清单勾选对应项并在 §9 记录。

## 9. 实施记录（实施会话逐片追加）

- 2026-10-10：计划创建（调查会话），未实施。
- 2026-10-10：合并策略文档 zcode 区 §12 记录本次拍板；决策链完整。
- 2026-10-10：切片 0 完成。聊天确认断点已修复：`AIAssistant/index.tsx` 的 `onConfirmProposal / onRejectProposal / onUndoExecution` 已接入 `executeAIActionProposal / undoAIActionExecution` 并持久化 proposal 状态与 execution（页面测试覆盖确认→撤销、拒绝两条链路）。riskPolicy 改为显式注册制：关键词表只保留 harddelete/permanently/clear/bulk/sync/account/apikey/setting(s)，参数合同校验器从 riskPolicy 迁入注册表 `validateArguments` 字段。executor 新增 `snapshot-restore` / `create-rollback` 两类通用 undoPayload，task/weeklyReview 域的快照恢复已接通。验证：lint 全绿；全量测试除 `Statistics.exportPath.test.tsx` 的 2 个既有失败（已用 git stash 在干净基线 a93a6fa 复现，与本次改动无关）外全部通过。
- 2026-10-10：切片 1 完成。注册表新增 `task.create`（low，undo=软删新建任务）、`task.softDelete`（high，undo=restoreDeletedTask 快照恢复）。executor 新增两分支：create 走 `confirmTaskCandidate` 聚合命令、softDelete 执行前快照；`create-rollback` 任务域分发已接通。builder 新增「新建/添加/创建任务：…」「把…删了/删除掉/移到回收站」「删除任务：…」解析；软删目标要求唯一且评分 ≥220（防止评分器 15 分保底分误配），无法唯一确认时回落 blocked.delete 兜底卡。验证：相关测试 97 例全绿。
- 2026-10-10：切片 2 完成。注册表新增 `sleep.upsert`（low）、`sleep.softDelete`（high）、`diet.create`（low）、`diet.softDelete`（high）、`water.setAmount`（low）、`water.softDeleteIntake`（high）。执行分支全部走 commands 层（`confirmSleepCandidate / confirmDietCandidate / save* / softDelete*`）。新增 commands：`wellness.restoreWaterIntake`（配合 waterModel.restoreWaterIntakeToRecords，撤销饮水删除时按 intakeId 原样恢复并重算日总量）。builder 输入扩展 sleepRecords/dietRecords/waterRecords（orchestrator 从快照注入），支持「记录睡眠：23:30-07:00」「把昨天的睡眠记录删了」「记录饮食：午餐 X」「把今天的饮食/饮水记录删了（目标不唯一时回落阻断）」「记录饮水 300ml」「喝了500ml水」。计划中的 `water.softDeleteDay` 按单条 intake 精确删除实现并更名 `water.softDeleteIntake`，避免整日批量删除触碰批量动作红线。验证：相关测试全绿。
- 2026-10-10：切片 3 完成。注册表新增 `habit.checkIn`（low）、`habit.create`（low）、`habit.archive`（high）、`focusLog.create`（low）、`focusLog.delete`（high）。新增 commands：`habits.softDeleteHabitRecord`（打卡新建的撤销回滚）、`focus.restoreFocusSessions`（专注删除的快照恢复并重算统计）。focusLog.create 的 recordId 通过执行前后 focusLogs 差集确认（addFocusSession 会重新分配 id）。builder 输入扩展 habits/focusLogs，支持「新建习惯：每天X」「打卡：X」「把X习惯停用/归档」「补记专注 昨天 14:00到15:30 写周报」「把今天的专注记录删了（当天多条时回落阻断）」。验证：lint 全绿；全量测试仅剩基线既有的统计页 2 个失败（机器高负载下曾出现 2 个偶发失败，单独复跑全部通过）。
- 2026-10-10：切片 4 完成。注册表新增 `journal.replaceDay`（high）、`weeklyReview.replace`（high）、`weeklyReview.softDelete`（high）。`weeklyReview.replace` 在本周无回顾时创建新回顾，撤销走 create-rollback 软删；有回顾时走快照恢复（saveWeeklyReview 本身会清 deletedAt）。builder 支持「把今天的今日总结替换为 X」「把本周周回顾替换为 X（可附“下周计划：Y”）」「把本周的周回顾删了」。
- 2026-10-10：切片 5 完成。注册表新增 `course.upsert`（low）、`course.softDelete`（high）、`semester.upsert`（high）、`semester.softDelete`（high）、`countdown.upsert`（low）、`progress.log`（low）。新增 commands：`calendar.softDeleteSemester`、`taskProgress.softDeleteProgressRecord`。修正记录（§8 授权的两处偏差）：①`normalizeCourseForSave` 与 `saveSemesterConfig` 的 deletedAt 归一化改为 wellness 同款“显式传入（含 null）即清写”，供快照恢复清除软删标记，正常编辑路径行为不变；②计划中的 `countdown.softDelete` **本期不提供**——Countdown 类型无 deletedAt 字段，软删不可表达，唯一删除命令是硬删除，为守住“AI 永不做硬删除”红线改为不注册删除动作（countdown.upsert 的撤销仍可移除 AI 刚创建的记录）。semester.upsert 创建回滚时会恢复被降级的原当前学期。progress.log 撤销=软删进度记录+saveTask 恢复任务快照。验证：lint 全绿；全量测试仅剩基线既有的统计页 2 个失败；页面测试因 executor 新增 saveTask 依赖已同步补 mock。
- 2026-10-10：切片 6 完成，全部七切片收口。新增只读查询层 `src/services/aiAssistantQuery.ts`（`resolveAIAssistantQuery`：任务/睡眠/饮食/饮水的事实型问句，锚定具体日期，advice/recall 措辞主动让路；orchestrator 在动作提案之后、advice/recall 之前拦截，只回文本不写库）+ `query.list` 注册表条目（免写、不产 execution）。补齐「改到周五」周几解析（最近该星期几含当天）。文档同步：`docs/ai/FEATURE_MAP.md` §11.2、`docs/product/modules/ai-assistant.md` 全功能操作层小节、合并策略文档 zcode 区 §13 实施记录。验收清单除 build/dev 收尾项外全部勾选；心理域红线经 grep 审计确认（注册表/执行器/生成器零相关条目，反思信/记忆/聊天命令文件本轮零改动）。
- 2026-10-10：收尾验证与补丁。`npm run build` 首跑暴露三处纯类型问题（vitest 不做类型检查，运行时测试未覆盖）：①`AIMemoryEvidenceSourceType` 扩展 wellness/habit/focus/semester/countdown 五个新域并同步页面证据来源标签表；②wellness 命令工厂 return 对象漏挂 `restoreWaterIntake`（接口已声明）；③builder 习惯意图提取的正则 match 空值收窄修正 + executor 补 Semester 类型导入。修复后 lint 全绿、全量测试仅剩基线既有统计页 2 失败、`npm run build`（tsc+vite+electron-builder）与 `npm run dev` 启动验证通过，验收清单全项勾选，本轮收口。
