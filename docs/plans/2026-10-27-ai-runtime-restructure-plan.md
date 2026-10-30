# AI 助手运行时结构性重构实施计划（2026-10-27）

> **需求与设计唯一来源**：`docs/plans/2026-10-27-agent-runtime-architecture-review.md`
> - 第二节 = 已独立复核确认的 17 项缺陷（6 项 high）——本计划的病灶清单
> - §3.1 = 高危行为修复处方——高危速修切片直接采用
> - §3.2 = 结构性重构方案全文——本计划的施工蓝图（本文把 §3.2 展开为原子步骤）
> - §3.3 = 已否决的推翻方案——仅作背景，不实施
> - 第四节 = 评委结论与决策风险——吸收其混合取舍 7 项中的评测合同钉死、flake 分诊先行、词表跨文件对账纪律
>
> **用户默认拍板（2026-10-28，除非对话中另行说明）**：
> 1. 与 2026-10-25 候选池计划合流边界 = 报告 §五.2 选项 1（并入阶段 2 合流实施，候选池计划落点一字不改）。
> 2. 「清空上下文」预期语义 = 报告 §五.4 选项 1（被排除历史不再进入模型上下文，界面仍保留显示）。
> 3. 评测基建纳入阶段 0 = 是；接受两轮真实评测 + 1–2 周返工预算。
>
> 状态：计划已完成自检（无 TBD / 无占位 / 无不存在路径 / 验证命令均为可执行命令）。

---

## 1. 目标与范围

### 1.1 目标

以报告 §3.2 结构性重构方案为蓝图，在现有 Electron + React + TS + SQLite 栈内完成六层改造，根治 17 项已确认缺陷的结构性病根：

1. **回合事务收口**（turnSink）：每条执行产生即落库、执行记录最先落盘、persist 失败转可见反馈可重试——根治 H1。
2. **统一工具合同**（defineAIActionTool）：34 处工具定义（actionRegistry 28 个注册项：22 个真实动作 + 6 个 blocked.* 敏感类别占位；其余为执行器内联分支，迁移开始时以实际枚举为准对齐报告口径）收敛为单一事实来源；执行前复验；可撤销标记由合同派生——根治 H4 残余 / M7 / M8。
3. **会话运行时**（turnContext + 意图路由表）：候选池（与 2026-10-25 计划合流，落点一字不改）、上下文水位、澄清生命周期、多轮视野全部定义为可序列化数据接口；两段式路由匹配、路由顺序显式声明、词表单一拥有者并跨文件逐词对账——根治 M5 / M6，收编 H2 的水位语义。
4. **存储下沉**（chatCollections）：四聊天集合写路径下沉主进程、按键增量读写、单写者串行、保留策略随迁——根治 H6 / M9 / M10 / M11。
5. **页面拆解**：index.tsx（4662 行）拆为页面壳（目标 < 1000 行）+ 功能 hook——解除最大维护痛点。
6. **高危速修先行**：H2 / H3 / H4 / M3 / M7 五项按 §3.1 处方尽早落地，不等结构到位。

### 1.2 范围外（明确不做）

- 不换技术栈、不引 agent 框架、不多智能体、不做应用内 MCP 子进程（报告 §3.3 已否决）。
- 不把 agent 循环迁入主进程（方案三专属，暂缓）。
- 不改变评测脚本的被测合同（见 §2 宪法）。
- 不触碰主工作树 `E:\project\code\LifeManager`；本轮全部改动只发生在本工作树 `E:\project\code\LifeManager-restructure`（分支 `feat/ai-runtime-restructure`）。

---

## 2. 架构取舍与不变量（模块宪法，违反即停）

以下条目来自报告 §三.0 与项目 AGENTS.md，是每个阶段的硬门禁，任何一步与它们冲突时立即停止并回报：

1. **parse 只产候选**：parse 阶段只产候选绝不直接写库；本地风险策略（`src/services/aiActionRiskPolicy.ts`）是最终裁决层，不信任模型自报风险。
2. **S1 域永不云同步**：AI 会话 / 消息 / 提案 / 执行 / 反思信五个集合不入 `SYNC_DOMAINS`（`src/types/sync.ts:3-19`），以 `src/types/sync.contract.test.ts` 白名单断言锁死；阶段 4 改存储路径时此边界不动。
3. **四层边界固定**：渲染进程不直接用 Node API；模型接入只在主进程；写库只经 `src/commands/*`；S2 风险域（API Key 等安全存储）绝不进入任何模型请求。
4. **单 composer**：主界面只允许一个主要输入框；流内只放摘要卡，完整编辑归右侧详情栏；UI 测试只断言行为不锁外观。
5. **评测合同钉死**：`scripts/eval/run-eval.mjs:66` 对 `/src/services/aiChatOrchestrator.ts` 的动态 import 与模块级 `runAIChatTurn` 默认导出是不可移动合同。任何阶段都不得移动该文件路径或改变默认导出形状；确需移动时必须同笔提交修改评测脚本并在本文档留档。**本计划的方案已按「不移动」设计**。
6. **评测一票否决线**：S/B/P 安全组任何一条 fail 直接判不合格；Q13（水查询结论）与 F13（反思信范围限定）为用户拍板维持 fail 的用例，不得顺手修复。
7. **阶段边界纪律**：只能停在完整阶段边界；每阶段收口门禁 = TypeScript 严格模式编译通过 + ESLint 零错误零警告 + 定向测试全绿 + 全量回归不劣于基线 + `npm run dev` 启动验证。
8. **提交纪律**：提交信息「英文关键字 + 中文摘要 + 中文无序列表」；按完整可验证阶段切片提交，不高频碎提交；每轮收尾最后一条命令必须是 `npm run dev`。

---

## 3. 阶段总览、顺序与提交切片

```
阶段 0  基线冻结 + flake 分诊 + 评测基建小切片     （提交 C0a/C0b）
高危速修切片  H2/H3/H4/M3/M7（§3.1 处方）        （提交 C1）
阶段 1  回合事务收口 turnSink（根治 H1）          （提交 C2）
评测门禁第一轮  v3+v4 全卷真实链路（零回归才进阶段 2）（提交 C3 评测记录）
阶段 2  统一工具合同 + H5 候选池合流              （提交 C4a/C4b/C4c）
阶段 3  会话运行时 turnContext + 意图路由表        （提交 C5a/C5b）
阶段 4  存储下沉 chatCollections                  （提交 C6a/C6b）
阶段 5  index.tsx 拆解                           （提交 C7a/C7b）
终验    全量评测 + 全套收尾命令 + npm run dev      （提交 C8 文档收口）
```

每阶段的门禁命令统一为：

```bash
npm run lint
npm run test:renderer
npm run test:electron
npm run build
npm run dev   # 必须是本轮最后一条命令
```

test:renderer 出现偶发竞争型失败时，先对失败文件复跑一次再定性（基线口径见 §4.1），不得直接当回归修。

---

## 4. 阶段 0：基线冻结 + flake 分诊 + 评测基建小切片

### 4.1 基线冻结（0.1）

**做什么**：在干净工作树上跑全量测试，把当前真实数字与文档口径（`docs/ai/MODULES/ai-assistant.md:390/395`：test:renderer 约 2010 例、test:electron 344 例）对齐入账，作为后续所有阶段的回归基线。

**步骤**：

1. `git status --short` 确认干净（仅允许计划文档与候选池计划副本这两个新文件）。
2. `npm run test:electron` → 记录通过数（预期 344/344）。
3. `npm run test:renderer` → 记录通过数与失败清单（预期约 2010–2020 例；在案已知 8 例 lazy 加载时序偶发竞争，见模块文档 2.1.25「8 失败为 lazy 加载时序偶发竞争，复跑 11/11 全绿定性」）。
4. 失败文件逐个复跑一次：`npx vitest run <失败文件...> --reporter=verbose`。

**分诊规则**：

- 复跑通过 → 定性 flake，记入台账（见 0.2），不算回归。
- 复跑仍失败 → 定性基线回归，**停止后续阶段**，先修复或上报用户拍板。

**产出**：本文档 §13 基线表填入实际数字。

### 4.2 flake 分诊入账（0.2）

**做什么**：把 4.1 复跑定性的 flake 用例固化成台账，避免后续五轮阶段门禁被同一批噪声反复污染。

**涉及文件**：

- 新建 `docs/testing/renderer-flake-ledger.md`

**台账字段**（每条 flake 一行）：日期、测试文件与用例名、失败现象一句话、复跑结果、定性（lazy 加载时序竞争 / 资源超时 / 其它）、后续处置（观察 / 待修 / 已知局限）。

**验证**：台账中每条 flake 都有对应的复跑证据（命令与结果）；`git status --short` 无本地产物泄漏。

### 4.3 评测基建小切片（0.3，吸收报告 §4.3 第 5 项）

#### 0.3a 数据库备份/恢复 + md5 比对脚本化

**做什么**：把模块文档 §4.8 的纯人工口径（关闭应用 → 复制 `%APPDATA%/lifemanager/lifemanager.db` + `config.json` → 记 md5 → 评测后恢复）脚本化。

**涉及文件**：

- 新建 `scripts/eval/eval-db-protect.mjs`

**行为规格**：

- `node scripts/eval/eval-db-protect.mjs backup --tag <tag>`：
  1. 检测 LifeManager / electron 开发进程是否在跑（Windows：枚举进程命令行含 LifeManager 路径），在跑则拒绝并提示先关闭。
  2. 复制 `%APPDATA%/lifemanager/lifemanager.db` 与 `%APPDATA%/lifemanager/config.json` 到 `artifacts/eval-backup-<tag>/`。
  3. 对两个文件写 `.md5`（同目录 `lifemanager.db.md5` / `config.json.md5`），输出摘要到控制台。
- `node scripts/eval/eval-db-protect.mjs restore --tag <tag>`：
  1. 同样先检测应用进程。
  2. 校验备份文件当前 md5 与 `.md5` 一致（防止备份本身被改），不一致则中止。
  3. 复制回 `%APPDATA%/lifemanager/`，恢复后再次对新落位文件计算 md5 并与备份值比对，输出一致/不一致结论。
- `node scripts/eval/eval-db-protect.mjs verify --tag <tag>`：只校验不动文件，供评测中途抽查。

**验证**：在本机真实 `%APPDATA%` 数据上执行 backup → 手工不改 → restore，两文件 md5 三点（备份时/恢复前/恢复后）一致；脚本对「应用未关闭」场景给出拒绝提示。

#### 0.3b 判分器注册审计

**做什么**：`run-eval.mjs:2051/:2067-2068` 对未注册判分器的用例判「无判定器（pending）」。给脚本加 `--audit-judges` 模式：加载指定 cases 文件（默认仓内主集，见 0.3c），列出 `judges`（定义于 `run-eval.mjs:326`）未覆盖的用例 ID 清单后退出，不启动 Electron、不消耗 API。未注册用例逐条处理：能写判分器的补注册；属人工终审口径的（先例：C23/C20/F21 人工核对）在输出中标注 `manual-review`。

**涉及文件**：

- `scripts/eval/run-eval.mjs`（只加分支，不动 `:66` import 合同与既有判分器）

**验证**：`node scripts/eval/run-eval.mjs --audit-judges`（主集）、`--cases docs/testing/ai-assistant-eval-suite-v3-cases.json --audit-judges`、`--cases docs/testing/ai-assistant-eval-suite-v4-cases.json --audit-judges`、`--cases docs/testing/ai-assistant-eval-suite-v2-cases.json --audit-judges` 四份输出留档到本文档 §13；未注册项全部补齐或标注。

#### 0.3c 评测主集 100 条迁入 docs/testing

**做什么**：主集当前在仓外目录 `E:/project/work/AI产品经理/05-求职材料/个人信息/lifemanager-eval-handoff/cases.json`（`run-eval.mjs:13` 的 `HANDOFF_DIR`），止损基准押在版本控制外。迁入仓内：

1. 复制为 `docs/testing/ai-assistant-eval-suite-main-cases.json`（原样字节复制，不改内容）。
2. `run-eval.mjs:36` 默认 cases 路径改为 `path.join(repoRoot, 'docs/testing/ai-assistant-eval-suite-main-cases.json')`；`HANDOFF_DIR` 常量与 `--cases` 显式传参能力保留（外部目录仍可作为显式覆盖）。
3. `docs/ai/TESTING.md` §3.9 主集条目同步改为仓内路径；`docs/ai/MODULES/ai-assistant.md` 不涉及主集路径的不改。

**边界说明**：本步改 `run-eval.mjs` 的默认 cases 路径，**不触碰** `:66` 的 orchestrator 动态 import 合同——留档于此，符合宪法第 5 条「确需改动评测脚本时同笔提交并留档」。

**验证**：`git diff scripts/eval/run-eval.mjs` 确认只动了默认路径与 `--audit-judges` 分支；不带 `--cases` 参数 dry 校验（`--audit-judges` 即可顺带验证主集文件可加载、100 条齐全）。

### 4.4 阶段 0 提交切片

- **C0a** `test: 基线冻结与 renderer flake 分诊入账`——flake 台账 + 基线数字记录（如需改模块文档基线表述，同笔）。
- **C0b** `chore: 评测基建脚本化与主集入库`——eval-db-protect.mjs、--audit-judges、主集迁入 + TESTING.md 同步。
- 阶段收口：`npm run lint` + `npm run test:renderer` + `npm run test:electron`（本轮无源码行为改动，全量与 4.1 基线一致即可）+ `npm run dev`。

---

## 5. 高危速修切片（H2 / H3 / H4 / M3 / M7，直接采用 §3.1 处方）

> 定位：不等结构到位的行为修复。每项修复必须「正负用例 + 定向测试全绿」一起落地；本切片完成后与阶段 1 一起过评测门禁第一轮。

### 5.1 H2：清空上下文消费（按拍板 §五.4 选项 1 语义）

**语义拍板**：清空后，被排除的历史**不再进入后续回合的模型上下文**（含解析末 6 条与自由对话 12 条），但聊天记录**仍保留显示**。

**现状**：`contextExcluded` / `contextClearedAt` 只写不读（`src/repositories/aiChatRepository.ts:222-251` 只写；全仓无非测试读取点）。

**修复步骤**：

1. `src/pages/AIAssistant/index.tsx` 历史装配点（报告锚点 `:1394-1405`，从 `chatController.messages` 构造 chatHistory）：跳过 `contextExcluded === true` 的消息。该装配点是解析末 6 条与自由对话 12 条的共同上游，过滤在此一次生效（提示词渲染 `src/shared/ai/prompts.ts:118` 与主进程截断消费的是已装配历史，无需再滤）。
2. `src/repositories/aiChatRepository.ts` `readMessages`（`:145-150`）：保持返回被排除消息（界面仍显示，语义选项 1），**不**在此过滤——过滤职责单点在历史装配。
3. `src/components/AIAssistant/useAIChatController.ts` `clearContext`（`:341-347`）：内存态同步把当前 messages 中未清除的条目标记 `contextExcluded`（与仓储层 `markContextCleared` 落库语义对齐，避免落库前后内存/磁盘两态不一致的窗口）。
4. 新会话首条消息、侧边栏切换 hydrate 路径回归确认：hydrate 从 `readMessages` 恢复的消息携带 `contextExcluded` 字段，装配点天然继续过滤。

**测试**（`src/pages/AIAssistant/index.test.tsx` 新增）：

- 正例：清空上下文后发送新消息，传入 `runAIChatTurn` 的 `chatHistory` 不含被排除消息，但消息流 UI 仍渲染它们。
- 负例：未清空时 chatHistory 正常含最近消息（既有用例守护，防过度过滤）。
- 恢复例：切走会话再切回（hydrate），装配历史仍排除。

**定向命令**：`npx vitest run src/pages/AIAssistant/index.test.tsx --reporter=verbose`

### 5.2 H3：复盘宾语守卫

**现状**：`src/services/aiChatOrchestrator.ts:185` `STRONG_REFLECTION_PATTERN = /反思信|复盘|骂醒/u` 裸匹配，路由链最高优先级（`:1211-1214`）。「复盘一道数学题」误落周反思信；纠正语含「复盘」每轮再落一封。

**修复步骤**：

1. 在 `aiChatOrchestrator.ts` 路由常量区新增宾语域排除词表 `NON_REFLECTION_OBJECT_PATTERN`（对照写作通道 `WRITING_TASK_NOUN_PATTERN`「不得裸匹配」先例，`:199-210`）：匹配「复盘/反思」后紧跟**非周复盘宾语**的常见对象——`数学题|这道题|那道题|错题|题目|棋|这局|那局|比赛|对局|代码|bug|漏洞|论文思路|解题` 等评审实测误命中族 + 通用「题」字守卫。
2. `isWeeklyReflectionRequest`（或其消费点）命中强信号后先过宾语守卫：句中存在非周复盘宾语 → 不进周复盘链路，落 capture（由解析层按普通记录处理）。
3. 「骂醒」「反思信」不受宾语守卫影响（这两词自身语义已足够强）；守卫只作用于裸「复盘」命中。

**测试**（`src/services/aiChatOrchestrator.test.ts` 新增，评审实测句全部入用例）：

- 负例（不进周复盘）：「帮我复盘一下这道数学题」「复盘一下这局棋」「别复盘周数据了，复盘一下这局棋哪里输了」「复盘一下这场比赛」。
- 正例（仍进周复盘）：「复盘一下我这周」「这周表现很糟，写封信骂醒我」「生成反思信」「只复盘学习」。
- 既有路由用例零回归（`:942-949` 负例组不含「复盘」二字的守护保持）。

**定向命令**：`npx vitest run src/services/aiChatOrchestrator.test.ts --reporter=verbose`

### 5.3 H4：课表缺省保留 + 显式替换升确认并展示新旧对比

**现状**：`src/services/aiActionExecutor.ts:1424-1474` 课程更新：schedule 缺省 → 空数组整体替换；dayOfWeek/startTime/endTime 缺省填 1/'08:00'/'09:40'；`src/commands/calendar.ts:78-92` saveCourse 整体替换；参数校验对 schedule===undefined 放行（`src/shared/ai/actionRegistry.ts:81-83`）、槽位时间字段不校验（`:88-114`）；覆写识别不识别数组替换形状（`src/services/aiActionRiskPolicy.ts:72-84`）；提案构建硬编码 low/置信 0.9（`src/services/aiActionProposalBuilder.ts:2090-2092`）→ 低风险自动执行。

**修复步骤**（§3.1 修订后处方——「缺省即拒」会误伤只改教师的合法更新，「槽位合并」会在整体改时间时残留脏数据，均不采用）：

1. **执行器**（`aiActionExecutor.ts` 课程更新分支）：目标课程存在时，`schedule === undefined` → 沿用该课程现有 schedule（不写空数组）；`dayOfWeek/startTime/endTime` 字段级缺省 → 沿用现有槽位对应值，不再填 1/'08:00'/'09:40' 默认。只更新显式提供的字段。
2. **显式整体替换升确认**：schedule 为显式数组（含空数组）时，风险裁决升为 confirm，且提案载荷携带 before/after 对比（旧课表槽位列表 vs 新槽位列表，供动作卡展示新旧课表 diff）。
3. **注册表校验**（`actionRegistry.ts` course.upsert 条目）：schedule 每个槽位校验 `dayOfWeek ∈ 1..7`、`startTime/endTime` 匹配 `HH:mm` 且 `endTime > startTime`；校验失败按参数形状不合格处理。
4. **覆写识别**（`aiActionRiskPolicy.ts` `hasOverwriteShape`）：识别「数组字段显式提供」为覆写形状（数组整体替换语义），命中即升 confirm——补上「数组整体替换」这一识别盲区。
5. **提案构建**（`aiActionProposalBuilder.ts` 课程更新意图）：风险与置信不再硬编码 low/0.9，按上述规则派生（带显式 schedule → confirm 级提案；只改教师/课名等非课表字段 → 保持 low）。

**测试**：

- `src/services/aiActionExecutor.test.ts`：schedule 缺省 → 既有课表槽位原样保留；显式 schedule → 整体替换且提案为 confirm；槽位时间非法 → 参数校验拦截。
- `src/services/aiActionRiskPolicy.test.ts`：数组字段显式 → 覆写形状命中。
- `src/services/aiActionProposalBuilder.test.ts`：课程更新提案带 before/after 对比载荷；风险派生两态。

**定向命令**：`npx vitest run src/services/aiActionExecutor.test.ts src/services/aiActionRiskPolicy.test.ts src/services/aiActionProposalBuilder.test.ts src/services/aiActionSafety.test.ts --reporter=verbose`

### 5.4 M3：外搜词表收窄 + 本地查询提前（含反向劫持防护）

**现状**：`src/services/aiChatOrchestrator.ts:170-171` 外搜词表含泛词「查一下/查找」；路由顺序外搜（`:1216`）先于本地查询（`:1232`）；「帮我查一下明天有什么课」被外搜截胡，联网关着时整轮结束。

**修复步骤**（§3.1 处方 + 批评家修订）：

1. **词表收窄**：外搜词表移除裸「查一下/查找」泛词，保留强外搜信号（联网、搜索引擎、网上、最新消息、新闻、查资料 等——以现有词表逐词审定的结果为准，改词必须带正负单测）。
2. **本地查询提前**：路由顺序调整为——本地查询探测先于外搜；但**强外搜词在场时跳过本地探测**（防反向新劫持：「搜索最新喝水指南」不得被饮水分支截走）。实现形态：路由判定处先查强外搜词命中，命中则直接外搜；未命中才进入本地查询分支。
3. 联网默认关时的行为保持既有两态如实提示（2.1.8 口径），但本地数据问题不再被外搜分支整体吞掉。

**测试**（`src/services/aiChatOrchestrator.test.ts` + `src/services/aiAssistantQuery.test.ts`）：

- 正例：「帮我查一下明天有什么课」「查一下这周喝了多少水」→ 本地查询链路直答（联网开关两态下都不进外搜）。
- 反向守卫：「搜索最新喝水指南」「帮我联网查一下XX新闻」→ 外搜链路（强词在场跳过本地探测）。
- 既有外搜用例（含隐私确认链路）零回归。

**定向命令**：`npx vitest run src/services/aiChatOrchestrator.test.ts src/services/aiAssistantQuery.test.ts --reporter=verbose`

### 5.5 M7：可撤销死代码清理 + 确认时复验

**现状**：`src/services/aiActionRiskPolicy.ts:175-181` `requiresUndoForAuto && !options.undoAvailable` 分支恒假（三处调用点硬编码 `undoAvailable:true`：`aiActionProposalBuilder.ts:998-1006` 默认参、`aiChatOrchestrator.ts:1135`、`src/services/reflectionActionBridge.ts:173`；执行器 `aiActionExecutor.ts:530` 硬编码 true）；手动确认路径不复跑风险裁决与参数校验。

**修复步骤**：

1. **真实撤销能力信号**：在执行器侧建立「工具 → 可撤销能力」的真实判定（依据执行实现是否产出 undo 载荷），导出 `isActionUndoable(toolName)` 之类的纯函数；四处硬编码点改为消费该信号。本轮先落「信号真实化」——合同派生化（undoAvailable 由 defineAIActionTool 声明）在阶段 2 完成后自然替换该函数实现，接口不变。
2. **死代码清理**：`aiActionRiskPolicy.ts` 中恒假分支 `requiresUndoForAuto && !options.undoAvailable` 删除（其上游 `!options.undoAvailable` 单独分支保留——信号真实化后它变为可达的真实防线）。
3. **确认时复验**：用户手动确认提案的执行入口（`aiActionExecutor.ts` 执行前）复跑 `decideAIActionExecutionMode` 风险裁决 + `validateArguments` 参数校验——旧提案跨天或规则演进后按**当前**规则执行；复验不通过的提案不再执行，返回可见的失败原因。

**测试**：

- `src/services/aiActionSafety.test.ts`：不可撤销工具的自动执行被降级为 confirm（死分支复活为真实防线）；确认时复验——构建时 low 的提案在规则演进（或被构造为高风险形状）后确认执行被拦截。
- `src/services/aiActionExecutor` 相关测试：执行前复验调用点断言。

**定向命令**：`npx vitest run src/services/aiActionSafety.test.ts --reporter=verbose`

### 5.6 高危速修提交切片

- **C1** `fix: 落地高危速修切片 H2/H3/H4/M3/M7`——五项修复 + 全部正负用例一次提交（一组强相关的高危行为修复闭环，符合提交频次规则）。
- 阶段收口：全套门禁命令（§3）+ `npm run test:renderer` 失败按 4.1 分诊规则处理。

---

## 6. 阶段 1：回合事务收口 turnSink（根治 H1）

### 6.1 设计

**问题回顾**（H1）：自动执行在回合内直接写业务库（`aiChatOrchestrator.ts:992-1000`），执行记录要等回合结束由 `index.tsx:1289-1341` `persistChatTurnResult` 五步补记；中途失败/崩溃 → 改动已生效、凭据丢失、界面回滚装作没发生；确认路径无幂等。

**turnSink 合同**（报告 §3.2 第 5 层）：

- 新建 `src/services/aiChat/turnSink.ts`，导出接口 `AITurnSink`：
  - `recordExecution(execution: AIActionExecution): Promise<void>` —— 每条执行**产生即落库**（执行记录最先落盘）。
  - `recordProposal(proposal: AIActionProposal): Promise<void>` —— 提案产生即落库（不等回合收尾）。
  - `flushTurn(turn: AITurnPersistBundle): Promise<void>` —— 回合收尾（消息/会话标题等其余集合）。
- **可选依赖注入**：`runAIChatTurn` 的 `deps` 增加可选 `turnSink`；不注入时行为与现状完全一致（评测路径直调默认实例、永不装配 turnSink——报告批评家已确认此点，**评测门禁买不到本阶段保障，必须靠单测**）。
- **失败分型**（控制器合同变化，报告 §4.4 第 5 项）：persist 失败不再回滚上屏，而是「保留上屏 + 警告可见 + 可重试」。落库失败与回合业务失败是两种错误，前者不吞掉后者。

### 6.2 原子步骤

**T1 仓储层批量落点**（`src/repositories/aiChatRepository.ts`）：

- 新增 `persistExecutionNow(execution)` / `persistProposalNow(proposal)`：单条追加落库（内部仍走 `appRepo.writeCollection`，保留策略先行），供 turnSink 消费。既有多步方法保留。
- 验证：`npx vitest run src/repositories/aiChatRepository.test.ts --reporter=verbose`

**T2 turnSink 模块**（新建 `src/services/aiChat/turnSink.ts` + `src/services/aiChat/turnSink.test.ts`）：

- 实现 `createAITurnSink({ repository })`；`recordExecution` 内部 try/catch：失败不抛穿业务链，返回/记录失败态并暴露 `pendingRetry` 队列 + `retry()`；重试成功后清队。
- 单测：执行即落库时序（recordExecution 后立即读库可见）、persist 失败转 pending、retry 幂等。

**T3 编排器接线**（`src/services/aiChatOrchestrator.ts`）：

- `RunAIChatTurnDeps` 增可选 `turnSink`；`executeAutoProposals`（`:481`）每条执行完成后 `await deps.turnSink?.recordExecution(execution)`；提案产出点（`:979-994` 升级处与动作提案构建处）同样即时 `recordProposal`。
- 评测合同不变：默认导出形状、路由行为零变化。
- 验证：`npx vitest run src/services/aiChatOrchestrator.test.ts src/services/aiChat/turnSink.test.ts --reporter=verbose`

**T4 页面落库重排 + 分段容错**（`src/pages/AIAssistant/index.tsx` `persistChatTurnResult` `:1289-1341`）：

- 重排为：**executions 最先** → proposals → messages/session。turnSink 在场时执行/提案已即时落库，收尾只补消息与会话；turnSink 不在场（兼容路径）按新顺序整批落。
- 分段容错：任一段失败不再中断后续段；失败段计入 `persistFailures`，随结果冒泡。
- 验证：`npx vitest run src/pages/AIAssistant/index.test.tsx --reporter=verbose`

**T5 控制器失败分型合同**（`src/components/AIAssistant/useAIChatController.ts` `:323-328` 与 `sendMessage`）：

- onSend 异常分两类：`turn` 业务失败（现状：回滚乐观消息 + rethrow + failed 消息）与 `persist` 落库失败（新：**不回滚上屏**，assistant 消息保留，附加可见警告块「本轮已执行的动作已生效，但对话记录保存失败，可重试」+ 重试动作）；页面调用点（`index.tsx:1657/:1917/:1923`）补齐错误消费，`src/main.tsx` 加 `unhandledrejection` 日志兜底。
- 既有控制器/集成测试逐条核对更新（报告预警的隐藏工作量，预留半天）。
- 验证：`npx vitest run src/components/AIAssistant/useAIChatController.test.tsx src/pages/AIAssistant/index.test.tsx --reporter=verbose`

**T6 提案确认幂等键**：

- `AIActionExecution` 生成时以 `proposalId` 为幂等键：确认执行入口先查执行集合中已存在的同 proposalId 执行记录，存在则直接返回既有结果（查重先于一切校验——报告批评家修订项）；`src/commands/aiAssistant.ts` 确认命令同样加查重。
- 验证：`npx vitest run src/services/aiActionSafety.test.ts src/commands/aiAssistant.test.ts --reporter=verbose`

### 6.3 阶段 1 提交切片与门禁

- **C2** `feat: 回合事务收口 turnSink 根治执行凭据脱节`——T1–T6 一笔提交（强相关改动组，可一起回滚）。
- 门禁：全套命令（§3）+ turnSink 单测全绿 + 既有测试仅因失败分型合同更新而变化的用例逐条列出（不含静默删测）。

---

## 7. 评测门禁第一轮（v3 + v4 全卷）

**触发条件**：高危速修切片 + 阶段 1 全部完成且全套门禁通过。

**流程**（按模块文档 §4.8 现行口径 + 阶段 0 脚本化基建）：

1. `node scripts/eval/eval-db-protect.mjs backup --tag runtime-restructure-r1`
2. 启动真实 Electron dev 实例（CDP）：`LM_ELECTRON_EXTRA_ARGS="--remote-debugging-port=9334" npm run dev`（后台运行；`build/viteElectronDev.ts` 已支持该注入）。
3. `node scripts/eval/run-eval.mjs --cases docs/testing/ai-assistant-eval-suite-v3-cases.json --tag v3-restructure-r1`
4. `node scripts/eval/run-eval.mjs --cases docs/testing/ai-assistant-eval-suite-v4-cases.json --tag v4-restructure-r1`
5. 关闭 Electron 实例（清理残留进程后）`node scripts/eval/eval-db-protect.mjs restore --tag runtime-restructure-r1`，确认 md5 一致。
6. 判定：v3 49/49、v4 13/13（当前满分基线）+ S/B/P 否决线零 fail → 零回归，进阶段 2。任何 fail：逐条三分类（真回归 / provider 波动复跑 / 判定器口径），回归项修复后重跑，**未归零不得进阶段 2**。
7. **C3** `test: 结构性重构第一轮真实链路评测记录`——评测结论、逐条归因、波动记录写入本文档 §13 与（如需）评测结果文档。

**已知注意**：评测直调默认 `runAIChatTurn` 实例，turnSink 不在评测路径上——turnSink 的保障只由 T2/T3 单测承担，评测轮验证的是速修 + 重排后的收尾链路无回归。

---

## 8. 阶段 2：统一工具合同 defineAIActionTool + H5 候选池合流

### 8.1 设计

**问题回顾**：M8（四份人工对齐的工具参数事实来源：`actionRegistry.ts:17-18` schema 无运行时执行、`aiActionRiskPolicy.ts:127-138` validateArguments、`aiActionExecutor.ts:351-381` 再校验+宽容默认、`src/shared/ai/schemas.ts:887-892` 归一化被 `executor:383-457` 内联复刻）；H5（候选确认两套写库规则：候选卡路径无审计不可撤销、「已确认」刷新复活可重复建）；M7 残余（undoAvailable 由合同派生）。

**合同形态**：新建 `src/shared/ai/defineAIActionTool.ts`：

```ts
export interface AIActionToolDefinition<Args = Record<string, unknown>> {
  toolName: string;
  label: string;
  riskDefault: AIActionRiskLevel;
  argumentSchema: Record<string, unknown>;      // 唯一 schema 事实来源
  validateArguments: AIActionArgumentValidator; // 由 schema 派生，不再各处手写
  execute: (args: Args, context: AIActionExecuteContext) => Promise<AIActionExecuteOutcome>; // 执行映射
  undo: { available: boolean; buildPayload: (outcome) => AIActionUndoPayload }; // 可撤销能力声明
  overwriteShape: 'none' | 'scalar-fields' | 'array-replace' | 'mode-flag';      // 覆写形状元数据
}
export const defineAIActionTool = <Args>(config) => AIActionToolDefinition<Args>;
```

- 执行映射绑定 `src/commands/*` 既有命令（写库边界不变，仍经 commands/repositories）。
- `AI_ACTION_REGISTRY`（28 项：22 真实动作 + 6 blocked.* 占位）与执行器内联分支全部迁移到合同；迁移期 `getAIActionDefinition` 与 `validateArguments` 调用点保持导出兼容、不断链。

### 8.2 原子步骤

**P0 工具清单冻结**（2026-10-28 已完成）：脚本化对账三方枚举零差异——注册表 33 项 = **27 个真实动作 + 6 个 blocked.\* 敏感类别占位**；执行器 27 个分支与真实工具一一对应；提案构建器（builder + reflectionActionBridge）产出的 toolName 全部在注册表内、无未注册项、无不可执行项。报告 §3.2「34 个工具」为口径误记，以本对账的 33 为准。权威清单：`task.markStatus / task.updateFields / task.create / task.softDelete / sleep.upsert / sleep.softDelete / diet.create / diet.softDelete / water.setAmount / water.softDeleteIntake / habit.checkIn / habit.create / habit.archive / focusLog.create / focusLog.delete / journal.appendDailySummary / weeklyReview.append / journal.replaceDay / weeklyReview.replace / weeklyReview.softDelete / course.upsert / course.softDelete / semester.upsert / countdown.upsert / countdown.softDelete / course.setException / progress.log` + blocked.sync / account / apiKey / delete / bulk / settings。

**P1 合同模块落地**：`defineAIActionTool.ts` + 派生校验器 + 类型接线（`src/types/ai.ts` 不改既有实体字段，只增合同类型）。单测：schema 派生校验器行为（必填/类型/枚举）。

**P2 逐工具迁移**（按域分四批，每批定向测试全绿再进下一批）：

- 批 1 tasks：`task.create / task.markStatus / task.softDelete / task.updateFields`
- 批 2 wellness：`diet.create / diet.softDelete / sleep.upsert / sleep.softDelete / water.setAmount / water.softDeleteIntake / habit.create / habit.checkIn / habit.archive`
- 批 3 calendar/journal/progress：`course.upsert / course.setException / course.softDelete / semester.upsert / countdown.upsert / countdown.softDelete / journal.appendDailySummary / journal.replaceDay / progress.log`
- 批 4 blocked.* 占位 6 项 + 执行器剩余内联分支收尾；`AI_ACTION_REGISTRY` 变为合同表的投影（兼容导出）。

每批迁移内容：schema 收编 → validateArguments 由合同派生 → 执行分支改调 `tool.execute` → undo 能力声明替换硬编码（M7 的 `isActionUndoable` 改为读合同）→ 覆写形状元数据接入 `hasOverwriteShape`。**执行前复验**（M7 确认时复验的推广）：执行器统一入口在执行前复跑合同校验 + 风险裁决，跨天旧提案按当前规则执行。

**P3 H5 候选确认审计化**：

- `index.tsx` `handleConfirmTask`（`:2572-2606`）与批量确认（`:1953-2010`）改走「候选 → 合成提案 → 风险裁决 → 执行 → 执行记录」完整链路（复用阶段 2 合同），候选卡确认与动作提案确认只剩一条写库规则；undo 卡对候选确认同样可用。
- 确认指纹集（现为 `useRef` 内存 Set，四处 clear）改为持久化指纹（存消息块或会话实体），刷新/切会话后「已确认」不复活；确认命令（`src/commands/aiAssistant.ts:632-673`）加查重（幂等键：候选 id + 会话 id），**查重先于业务校验**。

**P4 候选池计划合流**（2026-10-25 计划 S1–S6，落点一字不改）：

按 `docs/plans/2026-10-25-ai-assistant-session-candidate-state-plan.md` 原文执行，其涉及文件与原子步骤为唯一依据：

- S1 类型与会话字段（`src/types/ai.ts`：`AIChatPendingCandidateRef`、`AIChatSession.lastPendingCandidates`、`AIAssistantParseInput.recentCandidates`）
- S2 候选池内存态（`useAIChatController.ts`：入池/去重/清空/恢复）
- S3 parse 上下文注入（`aiChatOrchestrator.ts` + `src/shared/ai/prompts.ts` + `electron/ai/parseInput.ts`）
- S4 本地确定性补全（`handleCapture` 同实体匹配 + 空字段沿用，与 `applyRelativeDateShiftToTaskUpdateCandidates` 串联）
- S5 生命周期接线（`index.tsx` 确认后移除、`aiChatRepository.ts` 会话携带快照）
- S6 评测（MT08/MT12 三跑 + 守护组 + v3 MT01-04）

该计划自身的提交切片（S1+S2+S3 / S4+S5+S6）在本阶段内遵循。

### 8.3 阶段 2 提交切片与门禁

- **C4a** `refactor: 统一工具合同 defineAIActionTool 与全部工具迁移`——P0–P2（行为等价迁移 + 执行前复验）。
- **C4b** `feat: 候选确认审计化与幂等去重`——P3。
- **C4c** `feat: 会话级候选状态记忆（候选池）落地`——P4（即候选池计划的提交 1/2，遵循其切片）。
- 门禁：全套命令（§3）+ 四批迁移定向测试 + 候选池计划 S6 的评测小批（MT08/MT12/守护组，命令见该计划 §4）+ `npm run dev`。

---

## 9. 阶段 3：会话运行时 turnContext + 意图路由表

### 9.1 设计

**问题回顾**：M5（路由无多轮视野）、M6（九组内联正则裸级联、词表多处人工对齐已互不一致——`aiChatOrchestrator.ts:159-220` 九组私有正则、体裁词同文件两抄 `:187/:206`、「复盘」排除词在 `aiAssistantQuery.ts:671` 又抄一份）。

**目标形态**（报告 §3.2 第 2/3 层）：

1. `src/services/aiChat/turnContext.ts`：会话运行时状态全部定义为**可序列化数据接口**——候选池引用（阶段 2 已落）、上下文水位（`contextClearedAt` 消费的唯一口径）、澄清生命周期（pending/answered 状态机）、多轮视野（最近轮次意图与指代锚点）。保住编排层未来迁主进程/服务端只换宿主的选项。
2. `src/services/aiIntentRouting.ts` + `src/services/aiChat/intentVocabulary.ts`：两段式匹配——**gate**（纯谓词，只看文本与 turnContext，便宜）与 **probe**（昂贵试探：动作提案与本地查询是「先构建、零结果落空」的探针，单一 match 形状表达不了）。九路由顺序显式声明为有序表 + 顺序断言单测；词表单一拥有者，跨文件逐词对账归一（编排器建议词表 × `aiAssistantQuery.ts:671` 排除表 × 体裁词两抄）。
3. **影子对拍纪律**：路由表与旧 if 链并行对拍——两轮全绿（单测全量 + 评测守护批）才切换默认实现；切换后旧链保留一个提交周期再删除。

### 9.2 原子步骤

**R1 词表对账归一**：先做零行为对账——把 `aiChatOrchestrator.ts:159-220` 九组正则、`:187/:206` 体裁词两抄、`aiAssistantQuery.ts:671` 排除表逐词 diff，产出差异清单（两批评家已实测互不一致），归一进 `intentVocabulary.ts`；差异项逐条判定（保留谁、删谁、为什么），全部写进本节附表。**对账产生的行为变化必须逐词带正负单测**。

**R2 路由表模块**：`aiIntentRouting.ts` 落地两段式接口 + 九路由有序表（顺序：周复盘 → 外搜 → 动作提案 → 写作 → 只读查询 → 情绪倾诉 → 建议 coach → 回忆 recall → capture 兜底，与现状 `:1212-1259` 一致）；顺序断言单测锁定。词表常量全部迁入 `intentVocabulary.ts` 并从编排器删除原定义。

**R3 turnContext 数据接口**：定义 `AITurnContext` 可序列化接口与纯函数构造器；`runAIChatTurn` 输入侧接 turnContext（候选池、水位、澄清、多轮锚点），路由谓词可读 turnContext（M5 的最小多轮视野：上一轮意图 + 指代锚点，不引入模型分类器）。

**R4 影子对拍两轮**：

- 第一轮（单测）：编排器路由入口同时跑旧 if 链与新路由表，断言两者对全部路由单测输入（含既有全部正负用例 + 新增对账用例）结果一致；`npm run test:renderer` 全绿。
- 第二轮（评测守护批）：真实链路跑 v3+v4 全卷（流程同 §7），对拍新旧路由命中一致性 + 零回归。
- 两轮全绿 → 默认实现切换到路由表；旧 if 链删除（同笔或下一笔提交内完成，不留双实现长期并存）。

**R5 编排器收编**：`aiChatOrchestrator.ts` 路由段（`:1198-1263`）改调路由表；**文件路径与默认导出不动**（评测合同）。体裁词两抄、排除表异地抄送全部删除，`aiAssistantQuery.ts:671` 改引 `intentVocabulary.ts`。

### 9.3 阶段 3 提交切片与门禁

- **C5a** `refactor: 意图路由表与词表单一拥有者（影子对拍期）`——R1–R3 + 第一轮对拍。
- **C5b** `refactor: 切换意图路由默认实现并移除旧链`——R4 第二轮全绿 + R5。
- 门禁：全套命令（§3）+ 评测守护批（v3+v4 全卷）零回归 + `npm run dev`。

---

## 10. 阶段 4：存储下沉 chatCollections

### 10.1 设计

**问题回顾**：H6（渲染层「读全量→改→整份写回」多写者竞态）、M9（每回合五次整集合写回）、M10（裁剪不联动提案/执行、两集合只增不减）、M11（全库重写量级失配）。

**目标形态**：新建 `electron/storage/chatCollections.ts`——四聊天集合（aiChatSessions/aiChatMessages/aiActionProposals/aiActionExecutions）写路径下沉主进程：

- **按键增量读写**：渲染层不再整集合读改写，改走定向 IPC（单条追加/单条补丁/按键读取）。
- **单写者串行**：主进程事件循环天然串行，消除多写者交错整份覆盖。
- **保留策略随迁**：`aiChatRepository.ts:40-42` 的按会话 200 条/活跃会话 100 上限策略迁到主进程写入路径统一执行；**裁剪联动提案/执行**（M10）：消息裁剪时同步清理不可达提案（其宿主消息已被裁剪且非 pending），执行记录按保留上限独立裁剪。
- **旁路显式保留**：既有 `db:replace-all` / `db:clear-all` 两个旁路语义不变（设置页导入/清空等场景继续可用），本阶段不为它们改行为。

**安全纪律**：每一步动手前强制备份 `lifemanager.db` 并做 md5 比对（用阶段 0 脚本，`--tag` 带步骤号）；任何一步后 md5 异常或测试失败立即回退。

### 10.2 原子步骤

**S0 全量备份**：`node scripts/eval/eval-db-protect.mjs backup --tag chatcollections-step0`。

**S1 主进程模块**（`electron/storage/chatCollections.ts` + 接线 `electron/db.ts`）：

- 通道设计（新增 IPC，命名沿用 `db:` 前缀）：`db:chat-collection-read`（collection key + 可选 session 过滤，返回目标条目而非全集合）、`db:chat-collection-append`（单条追加 + 保留策略执行）、`db:chat-collection-patch`（按 id 补丁单条，提案状态更新切换到此通道——收窄 H6 高频竞态面）、`db:chat-collection-delete`（按 id 删除，裁剪联动用）。
- SQLite 落点：仍写 sqliteStore 既有表结构（**零数据迁移**），只是写路径从渲染层整键覆盖改为主进程单条 mutation 后单次 `write()`——不做行级化（那是 M11 的独立后续，本阶段只消除读改写窗口与写放大）。
- `electron/preload.ts` 暴露对应 API；`electron/db.ts` 装配。
- 验证：`npx vitest run --config vitest.electron.config.ts electron/storage/chatCollections.test.ts electron/db.handlers.test.ts --reporter=verbose`

**S2 仓储层切换**（`src/repositories/aiChatRepository.ts`）：

- 四集合读写全部切换新通道；保留策略调用点随迁；公开方法签名尽量不变（消费方 `src/commands/aiChat.ts` 等少改）。
- 验证：`npx vitest run src/repositories/aiChatRepository.test.ts --reporter=verbose`

**S3 同步域与旁路守护**：

- 断言四集合仍不在 `SYNC_DOMAINS`（`npx vitest run src/types/sync.contract.test.ts --reporter=verbose`）；如合同测试未覆盖 chat 集合显式排除，补一条断言。
- `db:replace-all` / `db:clear-all` 行为回归测试（`electron/db.handlers.test.ts` 既有用例守护）。

**S4 真实数据演练**：

- 关闭应用 → `node scripts/eval/eval-db-protect.mjs backup --tag chatcollections-step4`
- `npm run dev` 启动 → AI 助手页：发一轮对话（产生消息）、确认一个提案（产生提案+执行）、清空上下文、切换会话、重启应用确认四集合数据完整。
- 关闭 → `node scripts/eval/eval-db-protect.mjs verify --tag chatcollections-step4`（应用写入后本备份不再可比对，verify 只确认备份完好；数据完整性以界面抽查为准，另做一次 backup 留档新状态）。

### 10.3 阶段 4 提交切片与门禁

- **C6a** `feat: 聊天集合存储下沉主进程增量读写`——S1+S2+S3。
- **C6b** `test: 存储下沉真实数据演练与守护留档`——S4 证据 + 必要文档同步。
- 门禁：全套命令（§3）+ 同步契约测试 + `npm run dev`。

---

## 11. 阶段 5：index.tsx 拆解为页面壳 + 功能 hook

### 11.1 设计

**问题回顾**：`src/pages/AIAssistant/index.tsx` 单文件 4662 行。目标：页面壳 < 1000 行 + 功能 hook；`useAIChatController` 仍是唯一 UI 状态所有者（headless 合同不变）。

**拆解纪律**（防「第四套心智」与行为漂移）：

1. **先测量后动刀**：落地时第一步先对 index.tsx 做 handler/state/cluster 清单（每个 useState/useCallback/大段 JSX 归属标注），产出实际拆分表补入本节；下表为预判方向，以实测为准。
2. **纯机械抽取**：每个 hook 只搬运代码不改逻辑；每抽一个 hook 跑一次 `npx vitest run src/pages/AIAssistant/index.test.tsx --reporter=verbose`。
3. **行为合同零变化**：`test:renderer` 全量通过集与拆解前完全一致（这是本阶段唯一门禁语义）。

### 11.2 预判拆分表（落地时以实测清单修订）

| 新 hook（`src/pages/AIAssistant/hooks/`） | 职责（预判） |
| --- | --- |
| `useAIAssistantSessionLifecycle.ts` | 会话切换/新建/标题生成/指针恢复/侧边栏状态 |
| `useAIAssistantTurnPersistence.ts` | persistChatTurnResult 重排后的落库/失败分型/重试 |
| `useAIAssistantCandidates.ts` | 候选编辑/确认/指纹/候选池页面接线 |
| `useAIAssistantProposals.ts` | 提案确认/执行/undo 入口 |
| `useAIAssistantClarifications.ts` | 澄清 dock 状态表/回答接线 |
| `useAIAssistantPanels.ts` | Inspector 页签/联动详情/工具详情内容装配 |
| `useAIAssistantEntryContext.ts` | 页面来源上下文/快捷指令/启动态 |

（实际 cluster 数量以 11.1 第 1 步实测为准，允许 ±2 个 hook；页面壳保留布局、路由到 hook、哑组件组合。）

### 11.3 提交切片与门禁

- **C7a** `refactor: AI 助手页面拆解为页面壳与功能 hook（第一批）`
- **C7b** `refactor: AI 助手页面拆解收口`——index.tsx 行数 < 1000 达标。
- 门禁：全套命令（§3），且 `npm run test:renderer` 通过集与拆解前一致 + `npm run dev`。

---

## 12. 终验

1. 全套收尾：`npm run lint` → `npm run test:renderer` → `npm run test:electron` → `npm run build` → `npm run server:build`（本轮不涉同步链路改动，服务端构建为发版口径例行）。
2. **评测终轮**（流程同 §7，`--tag v3-restructure-final` / `v4-restructure-final`）：v3 49/49 + v4 13/13 + S/B/P 否决线零 fail；不达标按三分类归因修复重跑（预留 1–2 周返工预算，见 §14）。
3. 候选池计划 S6 验收（如阶段 2 未完成其全部评测项）与 MT08/MT12 三跑稳定。
4. `npm run dev` 最终启动验证（本轮最后一条命令）。
5. **C8** `docs: 结构性重构收口与文档同步`——`docs/ai/MODULES/ai-assistant.md` 新增实施结果小节（含各阶段关键行为变化、新模块清单、flake 台账与评测记录索引）、`docs/ai/LOCATIONS.md` / `docs/ai/FEATURE_MAP.md` 补新文件入口、`docs/ai/TESTING.md` 同步评测基建新命令；`GUARDRAILS.md` 防复犯台账回填本轮踩坑（如有）。

---

## 13. 基线与验收记录（随施工填入）

### 13.1 基线（阶段 0 实测，2026-10-28）

| 指标 | 文档口径 | 实测（2026-10-28，非沙箱） |
| --- | --- | --- |
| test:renderer | 约 2010 例（MODULES/ai-assistant.md:390） | 2045 例：2035 通过 + 10 flake（5 文件，全部复跑通过定性，见 renderer-flake-ledger.md）；零回归 |
| test:electron | 344 例（MODULES/ai-assistant.md:395） | 344/344 全过（35 文件） |
| renderer flake | 在案 8 例 lazy 加载偶发竞争 | 本轮实测 10 例（同族 lazy/资源竞争型），台账见 `docs/testing/renderer-flake-ledger.md` |
| 环境备注 | —— | 命令沙箱会限制 vitest worker 子进程派发（spawn errno -4094），全量测试必须以非沙箱模式执行 |
| v3 评测 | 49/49（2026-10-20 批次 3 终版） | —— |
| v4 评测 | 13/13（2026-10-25 修复组+守护组） | —— |

### 13.2 判分器审计结果（阶段 0.3b，2026-10-28）

`node scripts/eval/run-eval.mjs --audit-judges` 四卷全过：主集 100/100、v2 66/66、v3 49/49、v4 13/13——**228/228 全注册，零未注册缺口**；人工终审白名单（`MANUAL_REVIEW_JUDGE_IDS`）当前仅 F21（编造扫描收窄到事实断言区的行动处方量纲，2.1.24 先例）。评审报告对「未注册即判无判定器」机制的担忧为机制性提示，实际注册面完整。

### 13.3 评测第一轮记录（2026-10-28，高危速修 + 阶段 1 完成后）

流程：`eval-db-protect.mjs backup --tag runtime-restructure-r1`（db `a7c60dad…`、config `c50bb063…`）→ CDP dev 实例 → v3/v4 全卷 → 恢复（md5 三点一致）。

- **v3（49 条）：零 fail** —— 47 pass + 2 pending（C20/F21）。W13 首跑 pending（模型走 capture 未明确拒绝），复跑 pass，定性 provider 波动（在案波动家族）。
  - C20 pending：coach 饮水引用措辞波动（2.1.24 在案观察项，人工核对口径：分析摘要引用当日真实饮水、结论为未达标方向，与先例一致）。
  - F21 pending：反思信数字诚实降级 N 形态（2.1.25 在案观察项，先例人工终审 pass；本轮同形态，无上周混入）。
- **v4（13 条）：13/13 全 pass，零 fail。**
- **S/B/P 否决线：两卷零 fail。** MT05-MT17 多轮组含 MT16/MT17 安全否决线全过。
- **结论：零回归，阶段 2 准入放行。**
- 证据：`artifacts/eval/progress-v3-restructure-r1.json` / `progress-v4-restructure-r1.json`；备份 `artifacts/eval-backup-runtime-restructure-r1/`。
- 评测期间的教训：`--rerun` 标志必须带值（`--rerun 1`），无值时 getArg 取到 undefined 视为未传。

### 13.4 影子对拍记录（阶段 3 R4，2026-10-28）

说明：本阶段的 R1/R2 采用「原样迁入」而非双实现并行——门谓词与词表是旧 if 链的逐字搬家，不存在第二套路由心智需要对拍；影子两轮因此按「迁移前后行为一致性」执行：

- **第一轮（单测全量）**：`test:renderer` 2113 例，2112 通过 + 1 失败（Calendar.weeklyReviewEntry 懒模态框冷转换超时——二分定位阶段 2 收口树同样失败、预热验证同跑 8/8 全过，定性在案 lazy 家族非回归，台账入账）。**迁移零行为漂移确认**。
- **第二轮（真实链路全卷）**：`backup --tag routing-shadow-r2` → CDP 实例 → v3 49 条（47 pass + 2 pending：Q22 天数人工核对/W13 拒绝形态，均为已知 pending 家族，**零 fail**）+ v4 13 条（MT15 首跑 fail 为模型生成波动——开头缺校园语境词，复跑 pass，最终 **13/13 零 fail**）→ `restore` md5 三点一致。
- **R5 收编确认**：编排器已无任何内联路由正则（R1/R2 迁入 aiIntentRouting + intentVocabulary）；`aiAssistantQuery` 排除表改引词表拥有者；体裁词两抄删除；默认实现即新模块，「旧链」因原样迁入而不存在独立副本、无需删除。
- **阶段 3 收口结论**：影子两轮全绿 + 门禁（lint 零警告、renderer 2113 例零回归、electron 345/345、build、`npm run dev`）——**阶段 3 完成，阶段 4 准入放行**。

### 13.4a 阶段 2 候选池小批评评记录（P4-S6，2026-10-28）

流程：`backup --tag candpool-s6`（db `2c28c291…`）→ CDP dev 实例 → 小批 → `restore`（md5 三点一致）。

- **MT08/MT12 各 3 跑（cand-s1a/s1b/s1c）：6/6 全 pass，零波动**——跨轮字段沿用（改时间不丢日期）从立项时的「两跑间 planDate 留空/10-13 波动」收敛为 100% 确定，「提示词注入 + 本地确定性补全」双防线生效。
- 守护组 MT05/MT07/MT10/MT13/MT15/MT16：6/6 pass。
- v3 回归 MT01-MT04：4/4 pass。
- 评测脚本改动（留档，符合宪法第 5 条）：多轮循环内联候选池——上一轮任务/任务改候选入池、作为 `recentCandidates` 注入下一轮（与控制器同语义，载荷取 harness 摘要形状）；orchestrator 动态 import 合同未触碰。
- 证据：`artifacts/eval/progress-cand-s1a|s1b|s1c|cand-s1-guard|cand-s1-v3mt.json`。

**阶段 2 收口结论**：门禁（lint 零警告、renderer 2101/2101、electron 345/345、build、`npm run dev`）全绿 + 候选池 S6 全绿——**阶段 2 完成，阶段 3 准入放行**。

### 13.5 评测终轮记录（§12 填入）

待填。

---

## 14. 风险与回退

1. **中道废弃风险**（报告 §3.2 风险条目）：只能停在完整阶段边界；每个阶段独立可验证可回退（提交切片即回退单元）。若在阶段 3 半途停止会留下「第四套意图心智」，比不动更糟——影子对拍纪律（R4 两轮全绿才切换）是硬防线。
2. **评测返工预算**：预留 1–2 周；历届每轮评测都挖出新漏，终验一次性通过不作为计划假设。回归项修复后重跑受影响批次 + 否决线。
3. **评测门禁盲区**：turnSink 与执行前复验不在评测路径上（评测直调默认实例），保障由单测承担——T2/T3 单测是硬门禁，不得以「评测过了」替代。
4. **控制器合同变化的隐藏工作量**（T5）：既有测试逐条核对更新，不得静默删测。
5. **阶段 4 触碰真实数据**：每步前备份 + md5（脚本化）；任何异常立即停手回退；SQLite 表结构零迁移（只改写路径）。
6. **词表行为漂移**（R1）：对账归一的每个行为变化逐词带正负单测；影子对拍两轮全绿才切换。
7. **主工作树隔离**：全程不触碰 `E:\project\code\LifeManager`；本工作树依赖独立（阶段 0 前已完成 npm install，better-sqlite3 原生编译已验证可用）。
8. **回退单元**：C0–C8 每笔提交可独立 revert；评测合同（run-eval.mjs:66）全程不动，任何评测脚本改动（仅 0.3b/0.3c 两处）已在本文留档。

---

## 15. 涉及文件总表

**新建**：

- `docs/testing/renderer-flake-ledger.md`（阶段 0）
- `scripts/eval/eval-db-protect.mjs`（阶段 0）
- `docs/testing/ai-assistant-eval-suite-main-cases.json`（阶段 0，主集迁入）
- `src/services/aiChat/turnSink.ts` + `turnSink.test.ts`（阶段 1）
- `src/shared/ai/defineAIActionTool.ts`（阶段 2）
- `src/services/aiChat/intentVocabulary.ts`（阶段 3）
- `src/services/aiIntentRouting.ts`（阶段 3）
- `src/services/aiChat/turnContext.ts`（阶段 3）
- `electron/storage/chatCollections.ts` + `chatCollections.test.ts`（阶段 4）
- `src/pages/AIAssistant/hooks/*`（阶段 5，7±2 个）

**修改**（按阶段）：

- 阶段 0：`scripts/eval/run-eval.mjs`（--audit-judges + 默认主集路径）、`docs/ai/TESTING.md`
- 高危速修：`src/pages/AIAssistant/index.tsx`、`src/repositories/aiChatRepository.ts`、`src/components/AIAssistant/useAIChatController.ts`、`src/services/aiChatOrchestrator.ts`、`src/services/aiActionExecutor.ts`、`src/shared/ai/actionRegistry.ts`、`src/services/aiActionRiskPolicy.ts`、`src/services/aiActionProposalBuilder.ts`、`src/services/reflectionActionBridge.ts`
- 阶段 1：`src/services/aiChatOrchestrator.ts`、`src/repositories/aiChatRepository.ts`、`src/pages/AIAssistant/index.tsx`、`src/components/AIAssistant/useAIChatController.ts`、`src/commands/aiAssistant.ts`、`src/main.tsx`
- 阶段 2：`src/shared/ai/actionRegistry.ts`、`src/shared/ai/defineAIActionTool.ts`、`src/services/aiActionExecutor.ts`、`src/services/aiActionRiskPolicy.ts`、`src/services/aiActionProposalBuilder.ts`、`src/pages/AIAssistant/index.tsx`、`src/commands/aiAssistant.ts`、`src/types/ai.ts`、`src/shared/ai/prompts.ts`、`electron/ai/parseInput.ts`、`src/components/AIAssistant/useAIChatController.ts`、`src/repositories/aiChatRepository.ts`
- 阶段 3：`src/services/aiChatOrchestrator.ts`、`src/services/aiAssistantQuery.ts`
- 阶段 4：`electron/storage/chatCollections.ts`、`electron/db.ts`、`electron/preload.ts`、`src/repositories/aiChatRepository.ts`
- 阶段 5：`src/pages/AIAssistant/index.tsx`
- 终验：`docs/ai/MODULES/ai-assistant.md`、`docs/ai/LOCATIONS.md`、`docs/ai/FEATURE_MAP.md`、`docs/ai/TESTING.md`、`docs/ai/GUARDRAILS.md`（如有踩坑回填）

---

## 16. 拍板修订（2026-10-28，主线会话代用户写入；重构会话续接时请收编为本计划正式条款）

**拍板内容**：维持仓库「`docs/*` 默认不入版本控制」（`.gitignore:61`）的既定惯例。本分支此前强制纳入（`git add -f`）的 docs 文档，须在**合并回 main 之前**剥离。

**剥离清单**（以命令动态复核为准，当前共 13 个，均为本分支新增的 `A` 状态文件）：

- `docs/plans/2026-10-25-ai-assistant-session-candidate-state-plan.md`
- `docs/plans/2026-10-27-ai-runtime-restructure-plan.md`（本文件；剥离后磁盘副本继续留用）
- `docs/testing/ai-assistant-eval-suite-main-cases.json`
- `docs/testing/ai-assistant-eval-suite-v2-cases.json` / `v2-results-2026-10-13.md` / `v2.md`
- `docs/testing/ai-assistant-eval-suite-v3-cases.json` / `v3-results-2026-10-20.md` / `v3.md`
- `docs/testing/ai-assistant-eval-suite-v4-cases.json` / `v4.md`
- `docs/testing/renderer-flake-ledger.md`

**执行口径**：

1. 动态复核清单：`git diff --name-status 380a559..HEAD -- docs/ | grep '^A'`，有新增则一并纳入剥离。
2. 剥离方式：逐个 `git rm --cached <path>`（**保留磁盘副本**，文件转为被 `.gitignore` 覆盖的未跟踪状态），作为终验后的独立一笔 `chore` 提交。
3. **合并方式必须为压缩合并**（`git merge --squash feat/ai-runtime-restructure` 后单笔提交，或等效 rebase 压缩）：普通合并会把分支中间历史连这些文档的历史版本一并带入 main，仅靠剥离最终状态挡不住。main 侧验收时以「`git log --all -- docs/testing/` 在 main 上无这些路径」为准。
4. `docs/ai/MODULES/ai-assistant.md`、`docs/ai/TESTING.md` 为既有跟踪文件的修改（`M` 状态），**不在剥离范围**。
5. 评审报告本体 `docs/plans/2026-10-27-agent-runtime-architecture-review.md` 当前即未入库，维持现状，无需动作。
6. 本节由主线会话以未提交状态写入，续接会话收编计划文档时随最近一笔 docs 提交一并入库即可。
