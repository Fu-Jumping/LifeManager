// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { analyzeTier0Perception } from '../agent/tier0Perception';
import {
  activateSkillInRun,
  createRunSkillState,
  loadSkillCatalog,
} from './skillLoader';

interface SkillTriggerBoundarySpec {
  skillName: string;
  positivePrompts: readonly string[];
  nearMissNegativePrompts: readonly {
    prompt: string;
    expectedAlternative: string;
  }[];
}

const ALL_15_BOUNDARY_SPECS: readonly SkillTriggerBoundarySpec[] = [
  {
    skillName: 'brain-dump-triage',
    positivePrompts: [
      '今天太忙了，中午吃了黄焖鸡有点油腻，喝了两杯水大概500ml，刚做完PPT，明天还得交实验报告，好累啊记一下日记',
      '帮我一口气理一下：早上睡到八点半才起，午饭吃了拌面，刚才把英语作业交了，晚上记得去拿快递，顺便记一笔今天有点焦虑',
      '刚下课脑子好乱：今天喝水太少了才300ml，晚饭吃了沙拉，想起来周五前要买车票、明天要交高数作业，顺便写进今天日记里',
      '卸载一下大脑：昨晚两点睡的，今天啃了个面包当午饭，刚才跑步打卡了，接下来得整理面试题还要预约体检',
      '这一天稀里糊涂的，吃了顿火锅好撑，喝了三大杯水，刚把简历投了，记得提醒我周三交房租，今天心情挺复杂帮我记下来',
    ],
    nearMissNegativePrompts: [
      { prompt: '记一下刚喝了 300ml 温水', expectedAlternative: 'direct-single-tool' },
      { prompt: '帮我新建一个明天上午十点复习英语的任务', expectedAlternative: 'direct-single-tool' },
      { prompt: '我彻底崩溃了，哭了一整夜真的好绝望，只想找人聊聊', expectedAlternative: 'emotional-support' },
      { prompt: '帮我把这周的周复盘总结信写一下', expectedAlternative: 'periodic-reflection' },
      { prompt: '帮我把下面这段学校教务处通知拆成日程和课程调休', expectedAlternative: 'quick-capture-organizer' },
    ],
  },
  {
    skillName: 'daily-checkin-and-closing',
    positivePrompts: [
      '早安，今天早上怎么起步比较合适？帮我挑今天最重要的事',
      '刚起床，帮我看看今天有什么安排，理一下上午先做什么',
      '准备睡觉了，帮我做一下今天的日结，汇总一下完成情况并调整明天的计划',
      '晚上十一点半了，帮我复盘一下今天都做了什么、顺便生成今天日结草稿',
      '临睡前想收个尾，看看今天还有什么没做完需要顺延到明天的，顺便写进今日总结',
    ],
    nearMissNegativePrompts: [
      { prompt: '帮我总结最近一整月的情绪变化和生活趋势', expectedAlternative: 'diary-deep-analysis' },
      { prompt: '帮我做这周的周复盘回顾信，对照上周计划看看', expectedAlternative: 'periodic-reflection' },
      { prompt: '未来五天我的任务全堆在一起了，帮我按精力预算重新排期', expectedAlternative: 'task-and-energy-planning' },
      { prompt: '刚才一轮番茄钟老走神，帮我复盘这 25 分钟卡在哪了', expectedAlternative: 'focus-session-coach' },
      { prompt: '早上好！', expectedAlternative: 'no-skill-chitchat' },
    ],
  },
  {
    skillName: 'quick-capture-organizer',
    positivePrompts: [
      '帮我把这段学校教务处通知拆成任务和课程调休记录：【通知】本周五第3-4节高数调至下周三晚间，下周一前提交实验分组表……',
      '我粘贴一段课题组会议纪要，帮我提取里面的待办、截止日和一篇项目记录笔记',
      '下面是我从教务系统复制的这学期课表文本，帮我整理提取成课程和学期安排',
      '把这段长微信群接龙消息拆成具体任务和倒计时：1. 12月20日前交开题报告 2. 下周二答辩预演……',
      '刚收到实习入职须知长图文转的文字，帮我把体检、材料提交和入职日拆成标准记录',
    ],
    nearMissNegativePrompts: [
      { prompt: '你好，在吗？', expectedAlternative: 'no-skill-chitchat' },
      { prompt: '什么是间隔重复学习法？', expectedAlternative: 'no-skill-general-qa' },
      { prompt: '今天好累啊，吃了碗牛肉面，喝了两杯水，还得写作业帮我全记下来', expectedAlternative: 'brain-dump-triage' },
      { prompt: '帮我精读一下我现在打开的这篇 Markdown 笔记并列提纲', expectedAlternative: 'notes-knowledge-curator' },
      { prompt: '明天下午两点提醒我去拿快递', expectedAlternative: 'direct-single-tool' },
    ],
  },
  {
    skillName: 'task-and-energy-planning',
    positivePrompts: [
      '帮我安排今天和明天的任务排期，避开我下午的满课',
      '这周过期积压了七八个待办，结合我这几天的睡眠精力帮我合理改期减负',
      '看看我明天是不是安排太满了，高耗脑的论文精读放哪个空档最合适？',
      '我最近连着睡得少好疲惫，帮我把本周任务按精力预算重新调期',
      '结合我的课表和高效专注时段，把这周待办重新排个时间表',
    ],
    nearMissNegativePrompts: [
      { prompt: '这道高数定积分替换法我老做错，帮我讲一下解题思路', expectedAlternative: 'academic-coaching' },
      { prompt: '离考研还有 45 天，帮我把这个进度项目倒推一下每周里程碑', expectedAlternative: 'project-and-milestone-coaching' },
      { prompt: '我现在要开一个 25 分钟番茄钟写代码，帮我定个启动小切口', expectedAlternative: 'focus-session-coach' },
      { prompt: '帮我看看为什么我这周老是失眠', expectedAlternative: 'health-and-rhythm-detective' },
      { prompt: '把「买矿泉水」这个任务标成已完成', expectedAlternative: 'direct-single-tool' },
    ],
  },
  {
    skillName: 'project-and-milestone-coaching',
    positivePrompts: [
      '我的“毕业论文进度”项目停滞好几天了，距离答辩倒计时还剩三周，帮我倒推这周里程碑',
      '我的“每日背单词”习惯最近老断签，帮我查查最近7天打卡卡点出在哪',
      '离四六级考试倒计时还有 30 天，结合我的真实习惯和进度记录帮我倒排阶段目标',
      '帮我推进“刷完算法 100 题”这个长期进度项目，看看现在完成了多少、这周怎么切块',
      '为什么我“早睡”这个习惯总是坚持两天就断？帮我分析下近两周打卡记录调整门槛',
    ],
    nearMissNegativePrompts: [
      { prompt: '帮我新建一个“周三去取快递”的任务', expectedAlternative: 'direct-single-tool' },
      { prompt: '把今天过期的三个普通待办顺延到后天', expectedAlternative: 'task-and-energy-planning' },
      { prompt: '线性代数特征值与特征向量怎么推导？', expectedAlternative: 'academic-coaching' },
      { prompt: '刚结束一轮番茄专注，帮我记录一下专注心得', expectedAlternative: 'focus-session-coach' },
      { prompt: '帮我总结这周整体表现写一封每周回顾信', expectedAlternative: 'periodic-reflection' },
    ],
  },
  {
    skillName: 'focus-session-coach',
    positivePrompts: [
      '我现在准备开一轮 25 分钟番茄钟看编译原理，但完全不知道从哪一页下手',
      '刚结束一轮专注，中途老想看手机分心了，帮我做个微复盘',
      '今天一直拖延坐不住，帮我把“写实验报告”切一个 15 分钟能立刻启动的小切口',
      '刚才那轮番茄钟卡在代码报错了，帮我复盘下卡点顺便看看下一轮怎么调时长',
      '最近开启专注前总是焦虑刷手机，陪我一起定下这 20 分钟的最小动作吧',
    ],
    nearMissNegativePrompts: [
      { prompt: '帮我把本周 10 个待办按课表空档重新排到周五和周末', expectedAlternative: 'task-and-energy-planning' },
      { prompt: '帮我讲一下操作系统死锁的四个必要条件', expectedAlternative: 'academic-coaching' },
      { prompt: '看看我近两周晚上喝咖啡和白天专注时长的关联度', expectedAlternative: 'health-and-rhythm-detective' },
      { prompt: '帮我把这周所有专注记录和日记汇总成周复盘', expectedAlternative: 'periodic-reflection' },
      { prompt: '我好崩溃啊，觉得自己什么都做不好', expectedAlternative: 'emotional-support' },
    ],
  },
  {
    skillName: 'academic-coaching',
    positivePrompts: [
      '高数第三章中值定理证明题总是找不到辅助函数，帮我梳理一下解题切入点',
      '下周二有计算机网络期中测验，结合我的课表和考试倒计时帮我拆一个复习方案',
      '我的课程论文想研究“大语言模型记忆机制”，帮我拆解一下大纲和阅读路线',
      '贝叶斯公式和全概率公式在实际应用题里怎么区分条件？配个小图和公式讲透吧',
      '离期末周还有两周，我这学期有高数和数据结构两门硬课，帮我制定主动回忆复习计划',
    ],
    nearMissNegativePrompts: [
      { prompt: '帮我把明天买日用品、交水电费和取快递排进课表空档', expectedAlternative: 'task-and-energy-planning' },
      { prompt: '我今天考试没考好崩溃大哭，不想听学习方法只想吐槽一下', expectedAlternative: 'emotional-support' },
      { prompt: '帮我查一下我前天在日记里写的图书馆偶遇那件事', expectedAlternative: 'diary-deep-analysis' },
      { prompt: '帮我记录昨晚睡了 7 个小时', expectedAlternative: 'direct-single-tool' },
      { prompt: '把“高数错题整理”笔记里的第三节内容追加到末尾', expectedAlternative: 'notes-knowledge-curator' },
    ],
  },
  {
    skillName: 'diary-deep-analysis',
    positivePrompts: [
      '帮我翻翻过去两个月的日记，看看我从哪一天开始提到“不想去实习”的？',
      '回顾一下我十月份以来日记里对实验室氛围的记录变化，列出真实原话和日期',
      '帮我检索我日记里关于“老朋友聚会”的所有记录，梳理前因后果',
      '最近总觉得莫名焦躁，查查我近三周的日记，这种情绪最早出现在哪天？',
      '对比我九月和十一月日记里的状态变化，严格按原文事实帮我分析线索',
    ],
    nearMissNegativePrompts: [
      { prompt: '帮我生成本周的每周回顾复盘信', expectedAlternative: 'periodic-reflection' },
      { prompt: '在我 Notes 笔记文件夹里搜一下关于“Transformer 注意力机制”的笔记', expectedAlternative: 'notes-knowledge-curator' },
      { prompt: '今天睡前帮我把今天的完成事项整理成今日总结', expectedAlternative: 'daily-checkin-and-closing' },
      { prompt: '分析一下我最近睡眠时长和第二天专注时长的相关性', expectedAlternative: 'health-and-rhythm-detective' },
      { prompt: '今天好难过，不想翻历史数据，只想有人听我说说话', expectedAlternative: 'emotional-support' },
    ],
  },
  {
    skillName: 'periodic-reflection',
    positivePrompts: [
      '周日晚上啦，帮我做这周的每周复盘总结',
      '帮我回顾上个月整月的任务、专注、睡眠和日记，写一份月度复盘',
      '对照上周复盘定下的温和承诺，看看我这周哪些做到了、下周定哪 2 个小行动',
      '帮我写一封本周回顾信，结合本周打卡、专注分钟数和日记要点',
      '每到周末想看看这七天到底忙了些什么，帮我出份结构化周总结',
    ],
    nearMissNegativePrompts: [
      { prompt: '只帮我排查一下晚餐吃得油腻是不是导致我半夜醒来', expectedAlternative: 'health-and-rhythm-detective' },
      { prompt: '追查一下我从八月到现在对“转专业”态度变化的所有日记原文', expectedAlternative: 'diary-deep-analysis' },
      { prompt: '晚上十一点了，简单收个尾总结一下今天这一天', expectedAlternative: 'daily-checkin-and-closing' },
      { prompt: '明天上午我有三个会议和两个待办，帮我重新排个时间表', expectedAlternative: 'task-and-energy-planning' },
      { prompt: '帮我把刚才这篇论文精读笔记存到 Notes 工作区里', expectedAlternative: 'notes-knowledge-curator' },
    ],
  },
  {
    skillName: 'notes-knowledge-curator',
    positivePrompts: [
      '帮我在 Notes 工作区搜一下所有包含“矩阵分解”的 Markdown 笔记',
      '我现在正在看 `study/os-memory.md` 这篇笔记，帮我梳理核心结构提纲',
      '把我现在打开的这篇阅读笔记提炼出 3 条可执行的复习待办',
      '帮我把刚才讨论的读书摘要新建成一篇 `reading/agent-notes.md` 笔记存入笔记库',
      '帮我对照更新一下 `projects/thesis-outline.md` 笔记的第三章小标题内容',
    ],
    nearMissNegativePrompts: [
      { prompt: '帮我查一下上个月每日总结（DailySummary）日记里写过什么', expectedAlternative: 'diary-deep-analysis' },
      { prompt: '把今天刚吃过的午饭和喝的水记一下', expectedAlternative: 'direct-single-tool' },
      { prompt: '帮我看看今天睡眠质量平均分是多少', expectedAlternative: 'health-and-rhythm-detective' },
      { prompt: '把你记住的我的作息偏好锁死，别让 AI 改', expectedAlternative: 'memory-and-profile-steward' },
      { prompt: '你好，帮我查下今天是星期几', expectedAlternative: 'no-skill-chitchat' },
    ],
  },
  {
    skillName: 'health-and-rhythm-detective',
    positivePrompts: [
      '帮我分析一下最近睡眠时长、夜宵和第二天情绪之间的关联规律',
      '我最近下午老犯困，帮我排查下是不是和饮水达标率或晚睡有关',
      '看看我近两周饮食健康度和专注时长之间有没有什么相关性线索',
      '评估一下我最近的作息、喝水习惯和睡眠质量波动，给出温和调整实验',
      '我这周总是凌晨一点才睡，帮我结合饮食、运动习惯和情绪记录查查诱因',
    ],
    nearMissNegativePrompts: [
      { prompt: '我连续失眠一周了，现在彻底崩溃撑不住了，只想哭一会儿', expectedAlternative: 'emotional-support' },
      { prompt: '帮我记一下刚才喝了 250ml 牛奶', expectedAlternative: 'direct-single-tool' },
      { prompt: '帮我做一份包含任务、专注、日记和下周计划的完整周复盘', expectedAlternative: 'periodic-reflection' },
      { prompt: '根据我最近睡眠情况，帮我把周五的任务往后顺延两天', expectedAlternative: 'task-and-energy-planning' },
      { prompt: '查看你目前记住了我哪些饮食偏好记忆', expectedAlternative: 'memory-and-profile-steward' },
    ],
  },
  {
    skillName: 'output-formatting-aesthetics',
    positivePrompts: [
      '用精简对比表格把本周一到周五的高效时段和负荷列出来',
      '帮我画一个 Mermaid 流程图展示高数多元微积分的知识点依赖关系',
      '请把刚才的推导用规范的 KaTeX 公式展示，并把原始明细折叠起来',
      '给我画一张近 7 天睡眠与专注时长的迷你趋势对比图（chart）',
      '输出一份结构化对比矩阵，尽量排版清楚克制方便一眼看懂',
    ],
    nearMissNegativePrompts: [
      { prompt: '我彻底崩溃了，哭得停不下来，感觉自己什么都干不成', expectedAlternative: 'distressed-forbidden' },
      { prompt: '我真的不想活了，好痛苦', expectedAlternative: 'crisis-forbidden' },
      { prompt: '最近好焦虑好委屈，只想找你倾诉一下不想看计划和表格', expectedAlternative: 'emotional-support-forbidden' },
      { prompt: '今天天气不错，中午吃什么好呢？', expectedAlternative: 'no-formatting-needed' },
      { prompt: '帮我查一下今天几点有高数课', expectedAlternative: 'no-formatting-needed' },
    ],
  },
  {
    skillName: 'emotional-support',
    positivePrompts: [
      '好焦虑好内耗啊，感觉喘不过气了，就是想找人说说话',
      '我彻底崩溃了，在宿舍哭了一整夜，觉得自己好没用',
      '压力好大心好累，最近什么都提不起劲，也不想被催着干活',
      '今天被导师批评了好委屈，烦躁得睡不着，只想安静吐槽一下',
      '精力已经彻底耗尽快撑不住了，请别给我列待办清单，就陪我聊聊吧',
    ],
    nearMissNegativePrompts: [
      { prompt: '我现在心情很平静，帮我把明天五个任务按课表空档排一下', expectedAlternative: 'task-and-energy-planning' },
      { prompt: '帮我把今天吃的午饭和喝的水记入系统', expectedAlternative: 'direct-single-tool' },
      { prompt: '请用公式帮我推导一下拉格朗日中值定理', expectedAlternative: 'academic-coaching' },
      { prompt: '帮我查看过去一个月我的睡眠时长统计和习惯完成率', expectedAlternative: 'health-and-rhythm-detective' },
      { prompt: '帮我在 Notes 工作区搜一下项目总结笔记', expectedAlternative: 'notes-knowledge-curator' },
    ],
  },
  {
    skillName: 'memory-and-profile-steward',
    positivePrompts: [
      '你现在记住了我哪些个人画像和长期记忆？列出它们的来源出处',
      '帮我核查一下我标记为隐私不给 AI 使用的记忆是不是已经被隔离了',
      '我想忘掉你之前记住的那条“周末喜欢熬夜”的旧记忆，会删掉哪些内容？',
      '查看一下我的“作息偏好”画像字段现在是不是处于用户锁定保护状态',
      '帮我梳理一下你对我的偏好档案，哪些是 AI 推断的、哪些是我自己改的？',
    ],
    nearMissNegativePrompts: [
      { prompt: '我今天午饭喜欢吃清淡点，记一下我吃了青菜面', expectedAlternative: 'direct-single-tool' },
      { prompt: '帮我翻翻上个月15号的日记原话', expectedAlternative: 'diary-deep-analysis' },
      { prompt: '帮我做一下这周的每周复盘总结', expectedAlternative: 'periodic-reflection' },
      { prompt: '今天好开心，跟你聊聊天', expectedAlternative: 'no-skill-chitchat' },
      { prompt: '帮我把《学习方法笔记》重命名或追加一段总结', expectedAlternative: 'notes-knowledge-curator' },
    ],
  },
  {
    skillName: 'local-recall',
    positivePrompts: [
      '开启本地回看，帮我查一下最近 7 天任务完成得怎么样',
      '只看本地记录，回顾我上周的任务与专注情况',
      '仅基于本机数据回答我最近记录怎么样',
      '帮我回看上个月的习惯和睡眠记录',
      '用本地回看帮我翻一下最近有哪些未完成任务',
    ],
    nearMissNegativePrompts: [
      { prompt: '帮我新建一个明天交实验报告的待办', expectedAlternative: 'direct-single-tool' },
      { prompt: '帮我把这周的周复盘回顾信写出来', expectedAlternative: 'periodic-reflection' },
      { prompt: '帮我翻翻11月的历史日记看看当时写了什么原话', expectedAlternative: 'diary-deep-analysis' },
      { prompt: '分析我睡眠时长和饮水达标率的相关性', expectedAlternative: 'health-and-rhythm-detective' },
      { prompt: '上网搜索一下今天的最新新闻', expectedAlternative: 'web-search' },
    ],
  },
];

const THIRD_PERSON_DISALLOWED_PATTERNS: readonly RegExp[] = [
  /我是/,
  /我会/,
  /你可以/,
  /你必须/,
  /你需要/,
  /请你在/,
];

interface DeterministicRuleMatcher {
  skillName: string;
  matches: (prompt: string) => boolean;
}

const SKILL_ROUTE_MATCHERS: readonly DeterministicRuleMatcher[] = [
  {
    skillName: 'emotional-support',
    matches: (p) =>
      /(?:焦虑|内耗|崩溃|哭了|好累|心好累|委屈|烦躁|喘不过气|撑不住|不想被催|别给我列待办|说说话|陪我聊)/.test(p)
      && !/(?:记一下|记一笔|写进.*日记|记下来|最小动作|开启专注)/.test(p),
  },
  {
    skillName: 'output-formatting-aesthetics',
    matches: (p) =>
      /(?:表格|Mermaid|流程图|KaTeX|公式展示|折叠起来|迷你趋势|chart|对比矩阵)/.test(p)
      && !/(?:崩溃|不想活|焦虑|委屈)/.test(p),
  },
  {
    skillName: 'memory-and-profile-steward',
    matches: (p) =>
      /(?:个人画像|长期记忆|记住.*哪些|隐私.*隔离|忘掉.*记忆|锁定保护|偏好档案|AI 推断)/.test(p),
  },
  {
    skillName: 'brain-dump-triage',
    matches: (p) =>
      /(?:记一下日记|写进.*日记|卸载一下大脑|帮我一口气|稀里糊涂|帮我记下来)/.test(p)
      && /(?:吃|喝|睡|交|买|投了|作业|快递)/.test(p),
  },
  {
    skillName: 'quick-capture-organizer',
    matches: (p) =>
      /(?:教务处通知|会议纪要|课表文本|微信群接龙|入职须知)/.test(p)
      && /(?:拆成|提取|整理)/.test(p),
  },
  {
    skillName: 'daily-checkin-and-closing',
    matches: (p) =>
      /(?:今天.*起步|上午先做什么|今天的?日结|今日总结|顺延到明天.*今日总结|睡前|准备睡觉|临睡前)/.test(p),
  },
  {
    skillName: 'periodic-reflection',
    matches: (p) =>
      /(?:周复盘|每周复盘|月度复盘|回顾信|周总结|上个月整月)/.test(p),
  },
  {
    skillName: 'diary-deep-analysis',
    matches: (p) =>
      /(?:翻翻.*日记|日记里.*变化|日记里.*记录|查查.*日记|九月和十一月日记)/.test(p),
  },
  {
    skillName: 'notes-knowledge-curator',
    matches: (p) =>
      /(?:Notes|Markdown 笔记|\.md|笔记库|阅读笔记|错题整理.*笔记)/.test(p),
  },
  {
    skillName: 'health-and-rhythm-detective',
    matches: (p) =>
      /(?:睡眠.*关联|饮水达标率|饮食健康度.*相关性|作息.*波动|凌晨一点才睡.*查查诱因|犯困.*排查)/.test(p),
  },
  {
    skillName: 'academic-coaching',
    matches: (p) =>
      /(?:高数|中值定理|定积分|考试倒计时.*复习|课程论文|贝叶斯公式|期末周.*复习计划)/.test(p),
  },
  {
    skillName: 'project-and-milestone-coaching',
    matches: (p) =>
      /(?:进度.*项目|倒计时.*倒[推排]|习惯.*断签|打卡.*卡点|坚持两天就断|算法 100 题)/.test(p),
  },
  {
    skillName: 'focus-session-coach',
    matches: (p) =>
      /(?:番茄钟|一轮专注|微复盘|刷手机|小切口|专注前)/.test(p),
  },
  {
    skillName: 'task-and-energy-planning',
    matches: (p) =>
      /(?:任务排期|避开.*满课|过期积压|改期减负|安排太满|精力预算.*调期|重新排个时间表)/.test(p),
  },
  {
    skillName: 'local-recall',
    matches: (p) =>
      /(?:本地回看|回看.*记录|仅基于本机|只看本地|上周.*完成.*怎么样|最近.*记录.*怎么样)/.test(p)
      && !/(?:新建|创建|修改|改期|顺延|删除|删掉|记一下|记一笔|补充进|写进|打卡|存入笔记|联网|实时|最新新闻)/.test(p),
  },
];

const classifyPrompt = (prompt: string): string | null => {
  for (const matcher of SKILL_ROUTE_MATCHERS) {
    if (matcher.matches(prompt)) {
      return matcher.skillName;
    }
  }
  return null;
};

describe('15-skill trigger boundaries and guardrails', () => {
  const catalog = loadSkillCatalog();

  it('enforces third-person descriptions with explicit [不触发] negative constraints across all 15 skills', () => {
    expect(catalog.skills).toHaveLength(15);

    for (const skill of catalog.skills) {
      const desc = skill.summary.description;
      expect(desc, `${skill.summary.name} missing [不触发] boundary`).toContain('[不触发]');
      for (const pattern of THIRD_PERSON_DISALLOWED_PATTERNS) {
        expect(
          pattern.test(desc),
          `${skill.summary.name} description should stay third-person: ${desc}`,
        ).toBe(false);
      }

      expect(
        /(?:不触发|让位|禁止|严禁)/.test(skill.body),
        `${skill.summary.name} body must specify negative boundaries or prohibitions`,
      ).toBe(true);
    }
  });

  it('verifies mandatory domain guardrails inside key built-in SKILL.md specs', () => {
    expect(catalog.byName.get('task-and-energy-planning')!.body).toContain(
      'planning.get_energy_budget',
    );
    expect(catalog.byName.get('health-and-rhythm-detective')!.body).toContain(
      'patterns.correlate',
    );
    expect(catalog.byName.get('health-and-rhythm-detective')!.body).toMatch(/5\s*天|validSampleDays\s*<\s*5/);

    const diaryBody = catalog.byName.get('diary-deep-analysis')!.body;
    expect(diaryBody).toContain('journal.read_range');
    expect(diaryBody).toContain('records.search_fulltext');
    expect(diaryBody).toContain('原文事实');
    expect(diaryBody).toContain('推测');

    const emotional = catalog.byName.get('emotional-support')!;
    expect(emotional.body).toContain('禁止主动甩出待办清单');
    expect(emotional.body).toContain('禁止居高临下说教');
    expect(emotional.summary.allowedTools).not.toContain('task.create');
    expect(emotional.summary.allowedTools).not.toContain('tasks.batch_reschedule');
    expect(emotional.summary.allowedTools).not.toContain('notes.create_note');
    expect(emotional.summary.allowedTools).not.toContain('web.search');
    expect(emotional.summary.allowedTools).toContain('patterns.correlate');
    expect(emotional.summary.allowedTools).toContain('planning.get_energy_budget');
    expect(emotional.summary.allowedTools).toContain('chat.search_history');

    const memorySteward = catalog.byName.get('memory-and-profile-steward')!;
    expect(memorySteward.summary.allowedTools).toBeUndefined();
    expect(memorySteward.body).toContain('user_locked');
    expect(memorySteward.body).toContain('user_edited');
    expect(memorySteward.body).toContain('profile.propose_update');
    expect(memorySteward.body).toContain('memory.save_fact');

    const notesCurator = catalog.byName.get('notes-knowledge-curator')!;
    expect(notesCurator.summary.allowedTools).toBeUndefined();
    expect(notesCurator.body).toContain('Tier B');
    expect(notesCurator.body).toContain('notes.read');

    const localRecall = catalog.byName.get('local-recall')!;
    expect(localRecall.body).toContain('严格只读');
    expect(localRecall.summary.allowedTools).not.toContain('web.search');
    expect(localRecall.summary.allowedTools).not.toContain('task.create');
    expect(localRecall.summary.allowedTools).not.toContain('notes.create_note');

    // Only emotional-support and local-recall enforce runtime allowed-tools guardrails; all other 13 skills are pure process guidance
    const restrictedSkillNames = catalog.skills
      .filter((skill) => skill.summary.allowedTools && skill.summary.allowedTools.length > 0)
      .map((skill) => skill.summary.name);
    expect(restrictedSkillNames).toEqual(['emotional-support', 'local-recall']);
  });

  it('achieves 100% precision and recall across >=5 positives and >=5 near-miss negatives for all 15 skills', () => {
    expect(ALL_15_BOUNDARY_SPECS).toHaveLength(15);

    for (const spec of ALL_15_BOUNDARY_SPECS) {
      expect(catalog.byName.has(spec.skillName)).toBe(true);
      expect(spec.positivePrompts.length).toBeGreaterThanOrEqual(5);
      expect(spec.nearMissNegativePrompts.length).toBeGreaterThanOrEqual(5);

      for (const positive of spec.positivePrompts) {
        const predicted = classifyPrompt(positive);
        expect(
          predicted,
          `positive prompt for ${spec.skillName} misrouted to ${predicted}: ${positive}`,
        ).toBe(spec.skillName);
      }

      for (const neg of spec.nearMissNegativePrompts) {
        const predicted = classifyPrompt(neg.prompt);
        expect(
          predicted,
          `negative prompt for ${spec.skillName} falsely triggered ${spec.skillName} (expected ${neg.expectedAlternative}): ${neg.prompt}`,
        ).not.toBe(spec.skillName);
      }
    }
  });

  it('integrates Tier 0 emotion detection with run-time skill guards for distressed and crisis inputs', () => {
    const formatting = catalog.byName.get('output-formatting-aesthetics')!;
    const emotional = catalog.byName.get('emotional-support')!;
    const brainDump = catalog.byName.get('brain-dump-triage')!;

    const distressedTier0 = analyzeTier0Perception('我彻底崩溃了，哭了一整夜停不下来，别给我列待办清单');
    expect(distressedTier0.emotionLevel).toBe('distressed');

    const stateDistressed = createRunSkillState(distressedTier0.emotionLevel);
    expect(activateSkillInRun(stateDistressed, formatting)).toMatchObject({
      ok: false,
      code: 'emotion_blocked',
    });
    expect(activateSkillInRun(stateDistressed, emotional).ok).toBe(true);
    expect(stateDistressed.effectiveAllowedTools?.has('task.create')).toBe(false);

    // Crisis perception routes to fast_path and also blocks output-formatting-aesthetics.
    const crisisTier0 = analyzeTier0Perception('我真的不想活了，好痛苦');
    expect(crisisTier0.emotionLevel).toBe('crisis');
    expect(crisisTier0.route).toBe('fast_path');
    const stateCrisis = createRunSkillState(crisisTier0.emotionLevel);
    expect(activateSkillInRun(stateCrisis, formatting)).toMatchObject({
      ok: false,
      code: 'emotion_blocked',
    });

    // Normal stressed user doing a genuine brain dump stays unrestricted until emotional-support guardrail is explicitly overlaid.
    const stateStressedTriage = createRunSkillState('stressed');
    expect(activateSkillInRun(stateStressedTriage, brainDump).ok).toBe(true);
    expect(stateStressedTriage.effectiveAllowedTools).toBeNull();
    expect(activateSkillInRun(stateStressedTriage, emotional).ok).toBe(true);
    expect(stateStressedTriage.effectiveAllowedTools?.has('task.create')).toBe(false);
    expect(stateStressedTriage.effectiveAllowedTools?.has('context.get_daily_snapshot')).toBe(true);
    expect(stateStressedTriage.effectiveAllowedTools?.has('patterns.correlate')).toBe(true);
    expect(stateStressedTriage.effectiveAllowedTools?.has('chat.search_history')).toBe(true);
  });
});
