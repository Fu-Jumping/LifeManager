// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  formatExplicitSkillTailContext,
  formatSkillRoutingTailHint,
  suggestSkillsForTurn,
} from './skillHintRouter';
import { loadSkillCatalog } from './skillLoader';

describe('skillHintRouter', () => {
  const catalog = loadSkillCatalog();

  it('returns empty for crisis emotion and locks distressed emotion strictly to emotional-support', () => {
    expect(
      suggestSkillsForTurn({
        input: '我不想活了，顺便用表格列出今天任务',
        emotionLevel: 'crisis',
        catalog,
      }),
    ).toEqual([]);

    expect(
      suggestSkillsForTurn({
        input: '今天彻底崩溃了，用流程图帮我列计划吧',
        emotionLevel: 'distressed',
        catalog,
      }),
    ).toEqual(['emotional-support']);
  });

  it('routes all 12 primary skills and output-formatting-aesthetics overlay accurately', () => {
    const cases: Array<{ input: string; expected: string[] }> = [
      {
        input: '今天真是累坏了，中午吃了牛肉面，刚喝了400ml水，昨晚23:40睡，想起来明天交英语周报，补充进日记',
        expected: ['brain-dump-triage'],
      },
      {
        input: '准备睡觉了，帮我做一下今天的日结，顺延到明天并写个今日总结。',
        expected: ['daily-checkin-and-closing'],
      },
      {
        input: '把下面这段教务处长通知拆成标准任务和课程调整记录。',
        expected: ['quick-capture-organizer'],
      },
      {
        input: '结合今天课表空档和精力预算，帮我看看下午还能不能再排高数刷题，调期减负。',
        expected: ['task-and-energy-planning'],
      },
      {
        input: '我的毕业论文进度目前才45%，顺便看下每日背单词习惯打卡情况，帮我倒推这周里程碑。',
        expected: ['project-and-milestone-coaching'],
      },
      {
        input: '我现在要开一个25分钟番茄钟写高数错题，总想看手机拖延坐不住，定个最小启动切口。',
        expected: ['focus-session-coach'],
      },
      {
        input: '高等数学中值定理证明题总想不到怎么构造辅助函数，讲一下思路并给主动回忆复习法。',
        expected: ['academic-coaching'],
      },
      {
        input: '帮我翻翻11月以来的历史日记，看看什么时候定下毕业论文选题？',
        expected: ['diary-deep-analysis'],
      },
      {
        input: '查一下我所有历史日记和周复盘里提到「高数」或「组会」的真实记录，区分原话事实和推测。',
        expected: ['diary-deep-analysis'],
      },
      {
        input: '结合这周的任务、专注分钟数和日记，生成一份本周复盘总结和下周温和行动建议。',
        expected: ['periodic-reflection'],
      },
      {
        input: '帮我在 Notes 笔记工作区里搜一下讲分页与段式管理的笔记并梳理提纲。',
        expected: ['notes-knowledge-curator'],
      },
      {
        input: '分析一下我近6天睡眠时长和情绪之间的关联规律，看看喝水样本天数够不够下结论。',
        expected: ['health-and-rhythm-detective'],
      },
      {
        input: '你目前记住了我哪些可见的个人画像、长期记忆和进行中的温和承诺？',
        expected: ['memory-and-profile-steward'],
      },
      {
        input: '用一张精简表格列出今天两项任务，并画一个 Mermaid 流程图展示学习顺序，附上求根公式。',
        expected: ['output-formatting-aesthetics'],
      },
    ];

    for (const testCase of cases) {
      expect(
        suggestSkillsForTurn({ input: testCase.input, emotionLevel: 'neutral', catalog }),
        `Failed for input: ${testCase.input}`,
      ).toEqual(testCase.expected);
    }
  });

  it('routes save-to-note prompts strictly to notes-knowledge-curator even when quoted text mentions tasks or check-in keywords', () => {
    expect(
      suggestSkillsForTurn({
        input: '请将以下内容整理并存成一篇本地笔记，直接发起保存确认卡片：\n\n今天（12月12日）计划内待办、今日总结、睡前复盘和 Mermaid 流程图',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual(['notes-knowledge-curator']);
  });

  it('does not falsely trigger emotional-support or planning on neutral simple queries and greetings', () => {
    expect(
      suggestSkillsForTurn({
        input: '我现在心态很平和，帮我查一下今天计划做的两项学习任务分别预计多少分钟。',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual([]);

    expect(
      suggestSkillsForTurn({
        input: '把高数作业顺延两天。',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual([]);

    expect(
      suggestSkillsForTurn({
        input: '早上好！',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual([]);
  });

  it('formats concise routing tail hint only when skills are suggested', () => {
    expect(formatSkillRoutingTailHint([])).toBe('');
    const hint = formatSkillRoutingTailHint(['diary-deep-analysis']);
    expect(hint).toContain('[技能路由提示]');
    expect(hint).toContain('skills.load({ name: "diary-deep-analysis" })');
    expect(hint).toContain('遵守其中的工作流程与安全约束');
    expect(hint).not.toContain('工具白名单');
  });

  it('routes Save-to-Note payload cleanly to notes-knowledge-curator without output-formatting overlay', () => {
    expect(
      suggestSkillsForTurn({
        input: '请将以下内容整理为 Markdown 笔记，并直接调用 Notes 笔记库写入工具（notes.create_note 或 notes.append_to_note）发起待确认卡片，不要只输出文字草稿：\n\n复习顺序 Mermaid 流程图与二次方程求根公式',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual(['notes-knowledge-curator']);
  });

  it('ignores negated formatting requests and diverts distressed explicit capture away from read-only emotional lock (ISS-028, ISS-032)', () => {
    expect(
      suggestSkillsForTurn({
        input: '千万别画表格，也别画流程图，用几句纯文字告诉我今天周五有哪几门课？',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual([]);

    expect(
      suggestSkillsForTurn({
        input: '今天真是太绝望了快崩溃了，刚吃了一碗14元小馄饨，喝了300ml水，帮我一并记进日记里。',
        emotionLevel: 'distressed',
        catalog,
      }),
    ).toEqual(['brain-dump-triage']);

    expect(
      suggestSkillsForTurn({
        input: '今天又累又崩溃，先记一下晚饭吃了牛肉面、喝了400ml水、写进日记里。',
        emotionLevel: 'stressed',
        catalog,
      }),
    ).toEqual(['brain-dump-triage']);

    expect(
      suggestSkillsForTurn({
        input: '最近睡前也老抱着手机刷半天，越刷越困但又舍不得放下。',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual([]);
  });

  it('routes local-recall read-only queries and formats explicit skill tail context with supplement priority', () => {
    expect(
      suggestSkillsForTurn({
        input: '只看本地记录，回看我上周的任务完成得怎么样？',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual(['local-recall']);

    expect(
      suggestSkillsForTurn({
        input: '回看我上周记录，顺便新建一个明天复习的任务',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual([]);

    const defaultTail = formatExplicitSkillTailContext({
      skillName: 'periodic-reflection',
      skillTitle: '周期复盘',
      modeLabel: '本周复盘',
      body: '复盘正文规则',
      references: ['weekly-template.md'],
      hasUserSupplement: false,
      readOnlyMode: false,
    });
    expect(defaultTail).toContain('[用户显式选择的快捷模式]');
    expect(defaultTail).toContain('默认启动说明');
    expect(defaultTail).toContain('weekly-template.md');
    expect(defaultTail).toContain('复盘正文规则');

    const supplementReadOnlyTail = formatExplicitSkillTailContext({
      skillName: 'local-recall',
      skillTitle: '本地记录回看',
      modeLabel: '本地回看',
      body: '只读回看规则',
      references: [],
      hasUserSupplement: true,
      readOnlyMode: true,
    });
    expect(supplementReadOnlyTail).toContain('补充内容优先原则');
    expect(supplementReadOnlyTail).toContain('只读边界提示');
    expect(supplementReadOnlyTail).toContain('权限约束');
    expect(supplementReadOnlyTail).toContain('只读回看规则');
  });

  it('Wave 3: routes live focus control, public settings, diet favorites, and trash restore intents accurately', () => {
    expect(
      suggestSkillsForTurn({ input: '帮我开始专注 25 分钟并打开悬浮窗', emotionLevel: 'neutral', catalog }),
    ).toEqual(['focus-session-coach']);
    expect(
      suggestSkillsForTurn({ input: '帮我把陪伴风格改成温柔语气，顺便把应用设置里的深色模式打开', emotionLevel: 'neutral', catalog }),
    ).toEqual(['memory-and-profile-steward']);
    expect(
      suggestSkillsForTurn({ input: '帮我把常吃牛肉面加入饮食收藏', emotionLevel: 'neutral', catalog }),
    ).toEqual(['health-and-rhythm-detective']);
    expect(
      suggestSkillsForTurn({ input: '从回收站恢复我刚刚删除的任务', emotionLevel: 'neutral', catalog }),
    ).toEqual(['task-and-energy-planning']);
    expect(
      suggestSkillsForTurn({ input: '帮我恢复刚刚删除的笔记', emotionLevel: 'neutral', catalog }),
    ).toEqual(['notes-knowledge-curator']);
  });

  it('RC-2 regressions: prioritizes Save-to-Note over distressed, avoids read-only emotional lock on writes, fixes rule collisions and partial format negation', () => {
    // 1. Save-to-Note containing distressed words must still route to notes-knowledge-curator (not read-only emotional-support)
    expect(
      suggestSkillsForTurn({
        input: '请将以下内容整理为 Markdown 笔记：\n你昨晚哭了一整夜，真的撑不住了，感觉自己废了。',
        emotionLevel: 'distressed',
        catalog,
      }),
    ).toEqual(['notes-knowledge-curator']);

    // 2. Venting/complaining mixed with concrete logging or write actions must NEVER overlay read-only emotional-support
    expect(
      suggestSkillsForTurn({
        input: '真烦死我了，好累啊，刚喝了350ml温水、吃了番茄炒蛋、把高数任务删掉',
        emotionLevel: 'stressed',
        catalog,
      }),
    ).toEqual(['brain-dump-triage']);

    expect(
      suggestSkillsForTurn({
        input: '真烦死我了，好焦虑，刚喝了350ml温水，把明天高数任务删掉',
        emotionLevel: 'stressed',
        catalog,
      }),
    ).toEqual([]);

    expect(
      suggestSkillsForTurn({
        input: '好委屈，帮我把明天的高数作业顺延到后天',
        emotionLevel: 'stressed',
        catalog,
      }),
    ).toEqual([]);

    expect(
      suggestSkillsForTurn({
        input: '好焦虑，帮我把刚才那段总结整理后存入笔记',
        emotionLevel: 'stressed',
        catalog,
      }),
    ).toEqual(['notes-knowledge-curator']);

    // Pure emotional venting still routes to emotional-support
    expect(
      suggestSkillsForTurn({
        input: '好焦虑好内耗啊，感觉喘不过气了，就是想找人说说话',
        emotionLevel: 'stressed',
        catalog,
      }),
    ).toEqual(['emotional-support']);

    // 3. Rule collision fixes
    expect(
      suggestSkillsForTurn({
        input: '临睡前总结一下今天：午饭吃了牛肉面，喝了800ml水，昨晚11点睡的',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual(['daily-checkin-and-closing']);

    expect(
      suggestSkillsForTurn({
        input: '帮我把这周复盘存成一篇本地笔记',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual(['notes-knowledge-curator']);

    expect(
      suggestSkillsForTurn({
        input: '把周会会议纪要里的任务整理后存入笔记',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual(['notes-knowledge-curator']);

    expect(
      suggestSkillsForTurn({
        input: '帮我做本周复盘，顺便翻翻历史日记看看我上周为什么低落',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual(['periodic-reflection']);

    expect(
      suggestSkillsForTurn({
        input: '帮我做这周复盘',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual(['periodic-reflection']);

    // 4. Colloquial blind-spot triggers
    const colloquialCases: Array<{ input: string; expected: string[] }> = [
      { input: '最近总犯迷糊、睡不好、精神差，是不是和喝水少有关？', expected: ['health-and-rhythm-detective'] },
      { input: '我想建一个读完300页书的进度型任务', expected: ['project-and-milestone-coaching'] },
      { input: '明天事情好多，帮我重新安排一下日程', expected: ['task-and-energy-planning'] },
      { input: '帮我定一下期末高数和概率论的复习计划', expected: ['academic-coaching'] },
      { input: '你记得我有什么饮食忌口吗？', expected: ['memory-and-profile-steward'] },
      { input: '帮我把这周的任务和专注做个本月总结', expected: ['periodic-reflection'] },
      { input: '把下面这条教务公告记成待办：\n周五18:00前提交实验报告', expected: ['quick-capture-organizer'] },
      {
        input: '中午吃了黄焖鸡花了25，喝水400ml，把明天高数复习顺延到后天，再建一个每天背单词的习惯，顺便把这段存成笔记',
        expected: ['brain-dump-triage'],
      },
    ];
    for (const tc of colloquialCases) {
      expect(
        suggestSkillsForTurn({ input: tc.input, emotionLevel: 'neutral', catalog }),
        `Colloquial routing failed for: ${tc.input}`,
      ).toEqual(tc.expected);
    }

    // 5. Partial negation of one format still keeps explicitly requested rich format
    expect(
      suggestSkillsForTurn({
        input: '用Markdown表格对比一下本周和上周数据，千万别画流程图',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual(['output-formatting-aesthetics']);

    expect(
      suggestSkillsForTurn({
        input: '千万别用Markdown表格，请用Mermaid流程图展示学习顺序',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual(['output-formatting-aesthetics']);

    expect(
      suggestSkillsForTurn({
        input: '帮我梳理一下本周和上周数据对比，别再给我整那些花里胡哨的表格了',
        emotionLevel: 'neutral',
        catalog,
      }),
    ).toEqual([]);

    // 6. Unanchored calm query declaration suppresses soft emotional overlay
    expect(
      suggestSkillsForTurn({
        input: '我想心态很平和地查一下今天有几项任务，不要安慰我，只是好奇为什么总觉得焦虑',
        emotionLevel: 'stressed',
        catalog,
      }),
    ).toEqual([]);
  });
});
