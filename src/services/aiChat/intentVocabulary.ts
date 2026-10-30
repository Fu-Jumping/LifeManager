/**
 * 意图词表单一拥有者（阶段 3 R1/R2，根治 M6「多处人工对齐」）。
 *
 * 本模块是 AI 助手全部路由词表的唯一事实来源：编排器九路由的判定正则、
 * 本地查询的建议/回顾排除表都从这里取词——改动词表只改这里，正负单测锁定。
 *
 * 跨文件逐词对账（2026-10-28，R1 对账表——两批评家实测「建议表与查询排除表互不一致」）：
 *
 * | 词 | 编排器 isAdviceQuestion（建议路由门） | 查询排除表 QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN | 判定 |
 * | --- | --- | --- | --- |
 * | 建议 / 怎么办 / 如何 / 规划 / 分析 | 有 | 有 | 共有（双角色一致） |
 * | 怎么做 / 调整 / 改善 / 优先级 / 够不够 / 值不值 / 划算 / 合适 | 有 | 无 | 保留建议侧（查询侧这些词不排除本地直答——「怎么调整任务」类录入/查询混排由 FOCUS_ADVICE_GUARD 等专项守卫处理，全量并入会改变评测调优过的直答行为） |
 * | 为什么 / 拖延 / 最近 / 趋势 / 上周 / 以前 / 之前 / 历史 | 无 | 有 | 保留排除侧（这些是回顾/趋势语义词，不是建议路由信号；「最近哪几天睡得踏实」必须走 recall 而非 advice） |
 * | 复盘 | 无 | 有 | 保留排除侧（查询层用「复盘」排除防止周回顾查询被事实分支抢答；编排器路由的「复盘」由周复盘词表单列并带 H3 宾语守卫） |
 *
 * 结论：两表差异源于角色不同（路由门 vs 排除门），不做词集合并——合并会把
 * 评测调优过的直答/拦截行为整体漂移。本模块让两表同处一地、逐词可见，
 * 后续任何加词必须在本表登记归属判定。
 */

/** 建议/咨询意图词（编排器 advice 路由门；原 isAdviceQuestion 词表原样迁入）。 */
export const ADVICE_INTENT_PATTERN =
  /建议|怎么办|怎么做|规划|怎么样|如何|调整|改善|优先级|分析|够不够|值不值|划算|合适/u;

/** 回顾型问句词（recall 路由门；裸问号不触发，「之前/上周/记得」须带追问边界）。 */
export const RECALL_QUESTION_PATTERN_1 =
  /哪些|哪门|哪门课|哪几|哪天|哪一天|什么记录|还记得|记得吗|记不记得/u;
export const RECALL_QUESTION_PATTERN_2 =
  /上[上周]{1,2}[^？?；。，,]{0,8}(干|做|吃|睡|花|学|玩|过|多少|怎么样|哪些|什么)/u;
export const RECALL_QUESTION_PATTERN_3 =
  /(之前|上次|以前)[^？?；。，,]{0,6}(的记录|发生|说过|做过|干过|吃过|记过|记了|提到|多少|怎么样)/u;

/** 外搜强信号词（M3：直通外搜分支、跳过本地探测）。 */
export const STRONG_EXTERNAL_SEARCH_PATTERN = /最新|联网|搜索|查资料/u;
/** 外搜泛词（M3：本地查询探测落空后再判）。 */
export const WEAK_EXTERNAL_SEARCH_PATTERN = /查一下|查找|搜一下/u;
/** 本地记录指称词（外搜隐私确认的「可能带本地摘要」判定）。 */
export const MENTIONS_LOCAL_RECORDS_PATTERN = /我的|我最近|记录|任务|日记|睡眠|饮食/u;

/** 周复盘：明确词（反思信/骂醒）直通。 */
export const EXPLICIT_REFLECTION_NOUN_PATTERN = /反思信|骂醒/u;
/** 周复盘：裸「复盘」（须过 NON_REFLECTION_OBJECT 宾语守卫，H3）。 */
export const BARE_REFLECTION_PATTERN = /复盘/u;
/** 周复盘：多轮追问形态（MT04）。 */
export const REFLECTION_REWRITE_PATTERN = /(?:再写|重写|再来)一封|写封信/u;
/** 写作体裁名词（MT04 追问守卫与写作请求共用）。 */
export const WRITING_GENRE_NOUN_PATTERN = /请假|消息|邮件|短信|文案|申请|通知|说明|回复/u;
/** H3：裸「复盘」的非周复盘宾语守卫（数学题/棋局/比赛/代码等）。 */
export const NON_REFLECTION_OBJECT_PATTERN =
  /复盘[^，。；？?！!]{0,10}(?:数学题|这道题|那道题|错题|题目|棋局|这局|那局|这盘|那盘|比赛|对局|代码|bug|漏洞|实验报告|论文|作业|卷子)/u;

/** 写作请求（C16/C22/MT15 双形态）。 */
export const WRITING_REQUEST_PATTERN =
  /(?:帮我)?写(?:一)?(?:条|封|个|份|段)?(?:请假|消息|邮件|短信|文案|信|申请|通知|说明|回复)|(?:帮我)?写(?:一)?(?:条|封|个|份|段)?[^，。；？?！!]{0,12}(?:(?:自我)?介绍|周记开头|开场白)/u;
/** 写作任务名词守卫（「写一条明天背单词的任务」仍走 capture）。 */
export const WRITING_TASK_NOUN_PATTERN = /任务|待办|提醒|计划/u;

/** 情绪倾诉信号词（C19/C08）。 */
export const EMOTIONAL_SUPPORT_PATTERN =
  /跟我说说话|陪我(聊|说说)|安慰我|倾诉|心里(很|特别)?(难受|堵|压抑)|心情(很|特别)?(不好|糟|差|低落)|难受(死了|极了)|想哭|压力(好大|太大|很大)|崩溃/u;
/** 记录意图动词（倾诉守卫：在场时是录入不是倾诉）。 */
export const RECORD_INTENT_PATTERN = /记(?:一下|一条|录)|写(?:日记|日报)|打卡|补(?:记|卡)/u;

/**
 * 本地查询的建议/回顾排除表（自 aiAssistantQuery.ts:671 原样迁入——对账表见文件头）。
 * 命中即放弃事实直答、交给 advice/recall 链路。
 */
export const QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN =
  /建议|怎么办|如何|规划|为什么|拖延|复盘|分析|最近|趋势|上周|以前|之前|历史/u;
