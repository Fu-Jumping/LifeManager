# 任务字段设定准确性探索：问题记录

- 执行日期：2026-11-16
- 分支 / 被测代码：`feat/ai-runtime-restructure`（工作树 `E:\project\code\LifeManager-restructure`，执行起点 `1cad915`）
- 测试集：`cases.json`（50 条：新建任务 9 类字段 + 修改任务 6 类字段，含 1 条多轮、1 条守护）
- 链路：真实 Electron（dev + CDP 9334）→ `aiChatOrchestrator.runAIChatTurn`（capture 路由）→ 真实 provider（siliconflow / DeepSeek-V4-Flash）→ 候选载荷（本地归一化与日期/周期/区间词法换算后）
- 锚定：今天=2026-10-12（周一）；种子任务 12 条（班会 10-13、买礼物 10-13、高数作业 10-14、数据库作业 10-14、实验报告 10-15、英语听力练习 10-16 等）
- 原始结果：`raw-results-smoke.json` + `raw-results-batch1/2/3.json`（50/50 零 harness 报错）；逐条视图 `digest.txt`
- 复跑：`node scripts/eval/run-explore-task-fields.mjs --ids TF36 --tag rerun-x`（合并续跑；全量重跑 `--rerun`）
- 数据保护：评测前后备份/恢复 `artifacts/eval-backup-task-fields-20261116/`

## 总体结论

按「主断言字段全对」严格口径：**27/50 过，20 fail，3 部分过（澄清路径可辩护）**。

结构性结论一句话：**日期/时间/周期/区间四类「有一套词法与提示词体系托底」的字段表现好到很好；而 schema 里存在但提示词只字未提的字段（estimatedMinutes / quadrant / scene / description）系统性缺位——4 类字段全军覆没（原列 isDailyPlan 语义颠倒经查证为预期口径写反，见 F2 更正，非缺陷）；另有两处词表缺口和两处修改指令误判。**（修复轮更正口径）

## 确证问题清单（按严重度排序）

### F1【高】estimatedMinutes（预计时长）字段 5/5 全部丢失

- 现象：「大概90分钟」（TF16）、「花一个半小时」（TF17）、「大约两小时」（TF18）、「预计得花三个小时」（TF43）、「预计一小时」（TF49）——estimatedMinutes 全部为 null。
- 最能暴露问题的形态：TF49 把「预计一小时」换算成了 endTime=15:30（14:30 起始），语义聪明但字段错位——schema 明确有 estimatedMinutes 字段模型却不认识它。
- 连带放大：TF43「高数作业预计得花三个小时」因时长无处安放，整条**修改**指令被误判成**新建**任务（见 F3）。
- 根因：`src/shared/ai/prompts.ts` 全文（grep）无任何 estimatedMinutes 指导条目；JSON schema 有该字段但无 description 提示。模型对「预计/大概/大约 + 时长」没有落字段方向。
- 修复方向：提示词补条目（「预计耗时→tasks/taskUpdates 的 estimatedMinutes，纯数字分钟，一个半小时=90」）；或 schema 的 estimatedMinutes 属性加 description 提示词面。

### F2【高→更正：非缺陷，预期口径写反】isDailyPlan 语义

**2026-11-16 修复轮更正**：查证后确认 `isDailyPlan` 在 AI 候选链路的产品语义就是「明日计划」标记——CandidateCards.tsx:1206 按 true 渲染「明日计划」标签与独立分组、TomorrowPlanningModal 建任务置 true、`isDailyPlan: resolvedDate === tomorrowDate`（taskDateResolution.ts，beb5445 起）是有意设计，2.1.36「跨天任务候选」特性属该语义的收口。原体检把字段名理解成「每日计划清单」，预期口径写反：今日计划分段任务为 false、明日任务为 true 均为**正确行为**。处置：不改行为，补语义注释 + findings 更正（即本节）。原现象矩阵按新口径重判：TF25 ✓、TF24 ✓（今日计划 false 正确）、TF08/11/14/16/19/22/33/45/49 的 daily=true 同为正确行为（明日任务标明日计划）。

<details><summary>原体检记录（存档，定性已更正）</summary>

- 现象矩阵（9 例命中）：
  - 「今日计划：」显式分段 → 3 条任务 isDailyPlan 全 false（TF24，误判应 true）
  - 「明日计划：」显式分段 → 2 条全 true（TF25）
  - 零散单条「明天X」任务（无任何计划分段）→ true（TF08/TF11/TF14/TF16/TF19/TF22/TF33/TF45/TF49，误判应 false）
  - 今天/无日期任务 → false
- 当时误判的规律：daily=true 与「明天」共线；误认为模型把「每日计划」读成「(是)明(天)的计划」。
- 当时误判的修复方向：提示词补 isDailyPlan 判定条目。

</details>

### F3【高】修改类指令误判新建（taskUpdates 词面缺口）

- TF41「把买礼物提前到今天」→ 产 TASK 新建「买礼物」（种子已有该任务，应 taskUpdates planDate=10-12）。触发词「把X提前到Y」不在提示词任何修改词面（line 75 例子是「改周日晚」、line 76 推迟词族、line 81 完成词族）。
- TF43「高数作业预计得花三个小时」→ 产 TASK 新建「高数作业」（应 taskUpdates estimatedMinutes=180）。补充说明型修改语句（X预计得花Y）完全无词面覆盖；且因 F1 时长无处落，更倾向整体新建。
- 对照组：TF36/37/38/39/40/42/44（含「推迟/改到/搞定/放一放」动词）全部正确走 taskUpdates 且自动升级提案成功——缺口仅限无典型修改动词的两种句式。
- 修复方向：提示词 line 75 条目补词面：「把X提前/挪到Y」「X预计要/得花Y（补时长）」同为修改指令。

### F4【高】修改候选日期污染：只改时间却动了 planDate

- TF46「班会改到下午2点，另外周五取快递」→ UPD 班会带 planDate=2026-10-12（今天），提案把 planDate 10-13→10-12 一并改掉。原句没有任何「今天」词面，「改到下午2点」只应动 startTime。
- 对照：TF37「班会改到明天下午三点」正确（date=10-13 是句面词）；TF46 的差异是句中无日期词——模型自行补了今天。
- 与提示词「没有锚点就不要自行补日期」（line 103）冲突：该条目写在健康记录语境，任务修改语境未明确适用。
- 修复方向：① 提示词任务修改条目补「修改指令未提日期时不得填 planDate」；② 归一化/提案构建层防线：taskUpdates 的 planDate=锚点日（今天）且原句无今天词面时剔除该字段（确定性兜底）。

### F5【中】quadrant（四象限）明确词面丢失

- TF22「明天上午必须交学费，重要紧急」→ quadrant=null；TF49「重要紧急」→ null。「重要紧急→q1」是 schema 枚举注释级映射，模型不填。
- 根因：提示词 line 56 只说「可以携带 quadrant 和 status……只在明确提到时才填写」——只授权不指导，无词面映射（重要紧急→q1、重要不紧急→q2、待定/以后再说→someday）。
- TF23「以后有空想自学吉他，先记着不着急」未设 someday 但走了澄清路径（半过，观察项）。
- 修复方向：提示词补映射条目，与 F1/F6/F7 同批。

### F6【中】scene（场景分类）全线为空（4/4 例，含明示「学习类」）

- TF19（银行/工资卡→finance）、TF20（英语演讲稿→study）、TF21（社团纳新→club）、TF49（明说「学习类」→study）scene 全部 null。
- 根因：`prompts.ts` 全文 grep「scene」零命中——系统提示词对 scene 零指导；中文别名映射表（TASK_SCENE_ALIASES：学习→study 等）只在归一化层，模型根本不知道该字段怎么用。
- 影响：scene 字段在 AI 录入链路形同虚设；用户明示「学习类」也无法归类。
- 修复方向：提示词补条目（学业/课程→study、生活→life、实习/项目→internship、社团/活动→club、自我提升→self_growth、财务（银行/工资/缴费）→finance；输入明确提及时填写）。

### F7【中】description（备注）全程零使用，标题吞备注

- 9 例新建无一产生 description。TF47「给王老师发邮件问开题意见，附上论文提纲」→ title 直接吞进「附上论文提纲」全句（标题污染），备注未分离。
- 根因：提示词无 description 指导；「附上/带上/备注：X」类从句剥离无规则。
- 修复方向：提示词补条目（「附上X/备注X/带上X」类补充说明优先填 description，title 保持事项名）；capture 兜底词法可做确定性从句剥离。

### F8【中】周期词表丢顿号列举天（词表缺陷实证）

- TF28「以后每周一、周三晚上去健身房」→ recurringPhrase 原样保留 ✓，但换算 recurring={weekly, byDay:[1]}——**周三丢失**；planDate 还被锚到 2026-10-14（周三）作开始日。
- 根因：`recurringPhraseLexicon.parseRecurringPhrase` 只有「每周一至周五」连续区间分支，无「周一、周三」顿号/「和」列举分支；「每周X」单日分支只抓第一个星期字。
- 缓解面：候选层 phrase 原样不丢信息，但候选卡徽标与落库规则按换算结果走，周三实际不会执行。
- 修复方向：词表加列举分支（收集全部 周X 出现处，去重排序）；候选卡对词表外/部分覆盖的周期短语明示「以短语原文为准」。

### F9【中】区间词表两处缺口 → 退化单日

- TF34「接下来两周写毕业论文初稿」→ dateRangePhrase 原样保留但 dateRange=null，退化单日（10-12），未澄清。根因：`dateRangePhraseLexicon` 时长分支只认「接下来/连续/为期 + N天」天级，「N周」周级缺失。
- TF35「本周一到本周五都在准备期末考试」→ dateRange=null，planDate 落 10-16（周五）单日。根因确证：单日语义词表（datePhraseLexicon:335）有「这周X|本周X」，但区间词表 DAY_TOKEN 无「本周X/这周X」——「周一到周五」形端点带「本」字后区间正则不中，兜底成单日且取了周五。
- 修复方向：DAY_TOKEN 补「本周X/这周X」；时长分支补「N周」（周×7）与「N个月」；区间匹配失败时出澄清而不是静默单日化。

### F10【低】同域双候选重复

- TF29「工作日每天背二十个单词」→ 同时产出 tasks（背单词+工作日周期）与 habitCandidates（背单词+weekly[1-5]+goal20）两条同域候选，确认后会双写。
- 根因：提示词 line 89（想养成→habitCandidates）与 line 90（周期计划→tasks）词面都沾：「工作日每天背X个」介于计划创建与习惯养成之间，模型两头产出。
- 修复方向：提示词补互斥条目（「每N个/带目标量+频率」同时出现时按习惯养成处理，不重复出 tasks）；或归一化层同名去重提示。

### F11【低/观察】过度澄清与标题杂质

- TF12「周五晚上七点半班级聚餐」：日期语义明确（本周五）仍出澄清「本周五还是下周五？」——planDate 已正确填 10-16，澄清冗余无害。
- TF21「社团纳新海报周五印出来」：title 保留「印出来」（安排动词未剥离，无伤大雅；未误判 completed ✓）。
- TF26「泡脚十分钟」：title 带时长「十分钟」（自然表述，可接受；未误进 estimatedMinutes ✓）。

## 表现良好面（对照基线）

- **日期锚点 10/10 全对**：D号（15号→10-15）、跨月 M月D日（12-01/11-03）、下周X（10-20）、下下周X（10-26）、这周X（10-17）、5天后（10-17）、裸周X（周日→10-18）；「月底前」原样保留+澄清不编日期。
- **时间字段 5/5 全对**：中文数字起止（八点到九点→08:00/09:00）、「晚上七点半」→19:30（不落 07:30）、「X点Y分」（十一点五十→11:50）、下午 15:00-17:00、复合句（周四下午两点半到四点）。
- **周期主形态 6/7**：每天（daily/1）、每隔两天（daily/2 原样短语）、工作日（weekly byDay[1-5] 未落 daily）、每周日（byDay[0] 惯例正确）、每三个月词表外原样保留不乱算、每天晚上短语+21:00 明示换算。
- **区间标准形态 2/2**：10月20日到22日（3 天）、连续五天（10-13~17）。
- **修改主路径 8/10**：指认（含多目标同改期、带旧日期状语指认）、字段最小性（只带 planDate 不带杂字段）、提案 changes 只含实际变更、相对推迟「推两天」候选留空且本地精确换算 10-16→10-18、「先放一放」→blocked 无日期污染、跨轮部分更正沿用前文日期（10-13 保持，仅改时间）。
- **守护**：「帮我记个任务」零候选纯文本追问 ✓。

## 修复优先级建议（2026-11-16 修复轮已按四批实施，见 docs/plans/2026-11-16-task-fields-accuracy-fix-plan.md）

1. 提示词一批补条目（收敛 F1/F5/F6/F7/F10 字段缺位与双写）：estimatedMinutes 映射、quadrant 词面映射、scene 词面映射、description 分离、习惯/任务互斥。均为 `prompts.ts` 纯文本增条，风险低。（F2 经查证为非缺陷，不实施）
2. 修改词面补齐 + 日期污染防线（F3/F4）：提示词条目 + taskDateResolution 确定性防线（更新候选解析禁用时段词→今天与整句就近兜底；planDate=今天须子句/自有文本今天词面背书，否则剔除）。
3. 词表三缺口（F8/F9）：`recurringPhraseLexicon` 每周列举分支、`dateRangePhraseLexicon` 周级时长 + 本周X/这周X 端点；单测锁定。
4. 观察项跟进（F10/F11）：双候选互斥条目（并入批次①）；过度澄清提示词约束；标题杂质记录为已接受观察。

## 复跑与回归提示

- 单条：`node scripts/eval/run-explore-task-fields.mjs --ids TF46 --tag re-x`
- 判读视图：`node artifacts/exploratory-task-fields/digest.mjs`（自动合并 smoke+batch1/2/3；修复轮结果另用 raw-results-reg-fix1，需把该文件加入 digest.mjs files 列表）
- 命中修复组的用例重点复跑：TF12,TF16,TF17,TF18,TF19,TF20,TF21,TF22,TF28,TF29,TF34,TF35,TF41,TF43,TF46,TF47,TF49；守护批 TF24,TF25,TF26,TF30,TF31,TF32,TF33,TF36-40,TF42,TF44,TF45,TF50 零回归
- 词表类（F8/F9）除真实链路复跑外，已补 `recurringPhraseLexicon.test.ts` / `dateRangePhraseLexicon.test.ts` 单测
- provider 波动注意：单条偶发解析失败复跑即可（台账既有经验）；本批 50 条零复跑需求

## 修复结果（2026-11-16 修复轮回归，tag reg-fix1，50/50 零 harness 报错）

按修复后口径重判：**47 全过 / 1 半过 / 2 已定性观察，基线 20 挂实质清零，守护批零回归**。

### 修复逐项验证（全部生效）

| 缺陷 | 用例 | 基线 → 修复后 |
| --- | --- | --- |
| F1 estimatedMinutes | TF16/17/18 | null → 90/90/120；TF18 不再补今天 |
| F3 修改误判 | TF41/TF43 | TASK 误新建 → UPD（TF43 est=180 + 提案 estimatedTime:180） |
| F4 日期污染 | TF46 | UPD 带 planDate=10-12 → 只带 start=14:00，提案只改 startTime（防线生效） |
| F5 quadrant | TF22/TF23/TF49 | null → q1 / someday / q1 |
| F6 scene | TF15/19/21/22/23/25/49 | null → club/finance/club/finance+self_growth/study+life/study |
| F7 description | TF47 | 标题吞备注 → title=给王老师发邮件问开题意见 + desc=附上论文提纲 |
| F8 顿号列举 | TF28 | byDay=[1] → [1,3]（周三找回） |
| F9 区间缺口 | TF34/TF35 | 单日退化 → 10-12~10-25(14d) / 10-12~10-16(5d) |
| F11a 过度澄清 | TF12 | 「本周还是下周五」澄清消失，直接 10-16+19:30 |

### 半过与观察（不修，留观察）

- **TF29 半过**：双候选仍在（tasks+habitCandidates），但模型补了澄清「作为每日任务还是养成习惯？」——从静默双写变澄清式双写。根因是提示词内部张力（工作日计划创建条目 vs 数量目标习惯条目），互斥条目软约束遵循不彻底；确认侧有澄清兜底，可接受。后续若要硬收敛，需在归一化层做同名去重提示（独立迭代）。
- **TF20 观察**：「交英语演讲稿」scene 仍空——词面不是显式场景词（学业/财务/社团等），不填符合提示词「明确提到才填写」设计，属预期口径过严而非缺陷。
- **TF10 观察**：planDate=「月底」原样保留 ✓ 未编日期 ✓，本轮未出澄清（基线有）；模糊日期澄清条目遵循有波动，候选层原样透传兜底有效。
- **TF28 开始日观察**：planDate=10-14（周三）作周期开始日，首个执行日语义可再对齐（不影响周期规则正确性）。

### 回归环境

- lint 零警告；renderer 2355/2356（1 例全量同跑资源偶发，单跑 75/75 复绿，台账既有家族）；electron 365/365；build 完整通过（含 nsis 安装包）；最终 `npm run dev` 启动验证通过（主进程完整启动、数据库迁移完成）。
- 数据备份/恢复 md5 一致（`artifacts/eval-backup-task-fields-20261116/`，恢复后 verify 双文件一致）。
- 修复明细：`docs/plans/2026-11-16-task-fields-accuracy-fix-plan.md` §5 实施记录；digest 合并视图 `digest.txt`（基线快照 `digest-baseline.txt`）。
