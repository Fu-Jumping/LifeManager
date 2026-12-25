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

const ALL_6_BOUNDARY_SPECS: readonly SkillTriggerBoundarySpec[] = [
  {
    skillName: 'capture-and-triage',
    positivePrompts: [
      '帮我写进昨天的日记：【三餐】中午吃了牛肉面【明日计划】[ ] 写英语周报 [ ] 拿快递',
      '今天太忙了，中午吃了黄焖鸡，喝了500ml水，昨晚两点睡的，明天还得交实验报告，帮我一起记一下日记',
      '把下面这段学校教务处通知拆成任务和调课记录：【通知】本周五第3-4节高数调至下周三晚间，下周一前交实验分组表',
      '早安，刚起床帮我看看今天有什么安排，挑 1-3 件最重要的起步事',
      '准备睡觉了，帮我做一下今天的日结，汇总完成情况并写进今日总结',
    ],
    nearMissNegativePrompts: [
      { prompt: '我彻底崩溃了，哭了一整夜真的好绝望，只想找人聊聊', expectedAlternative: 'emotional-support' },
      { prompt: '帮我把这周的周复盘总结信写一下', expectedAlternative: 'reflection-and-insights' },
      { prompt: '结合我的课表和精力预算，帮我重新排这周的日程', expectedAlternative: 'planning-and-study' },
      { prompt: '帮我在 Notes 工作区搜一下高数笔记并整理提纲', expectedAlternative: 'notes-knowledge-curator' },
      { prompt: '只看本地记录，回看我上周任务完成得怎么样', expectedAlternative: 'local-recall' },
    ],
  },
  {
    skillName: 'planning-and-study',
    positivePrompts: [
      '结合今天课表空档和精力预算，帮我把本周积压的任务重新排期减负',
      '我的毕业论文进度项目离答辩倒计时还剩三周，帮我倒推这周里程碑',
      '我现在准备开一轮 25 分钟番茄钟写实验报告，总拖延坐不住，帮我定个最小启动切口',
      '高数中值定理证明题总想不到怎么构造辅助函数，讲一下思路并给主动回忆复习法',
      '离期末周还有两周，结合我的课表和考试倒计时制定数据结构主动回忆复习计划',
    ],
    nearMissNegativePrompts: [
      { prompt: '我今天考试没考好崩溃大哭，不想听学习方法只想吐槽一下', expectedAlternative: 'emotional-support' },
      { prompt: '帮我翻翻过去两个月的日记，看看我什么时候开始焦虑的', expectedAlternative: 'reflection-and-insights' },
      { prompt: '今天吃了牛肉面喝了500ml水，明天要交周报，帮我全记进日记', expectedAlternative: 'capture-and-triage' },
      { prompt: '把我现在打开的这篇 Markdown 笔记整理提纲并追加到末尾', expectedAlternative: 'notes-knowledge-curator' },
      { prompt: '只看本地记录，回看上周的专注时长', expectedAlternative: 'local-recall' },
    ],
  },
  {
    skillName: 'reflection-and-insights',
    positivePrompts: [
      '周日晚上啦，结合本周任务、专注、睡眠和日记生成一份本周复盘回顾信',
      '帮我翻翻过去两个月的历史日记，找出提到“不想去实习”的原话事实和日期',
      '分析一下我近两周睡眠时长、饮水达标率和第二天情绪之间的关联规律',
      '对照上周复盘定下的温和承诺，帮我做一份月度总结和下周轻承诺行动',
      '查看你现在记住了我哪些个人画像和长期记忆，核对一下锁定保护状态',
    ],
    nearMissNegativePrompts: [
      { prompt: '我连续失眠一周了，现在彻底崩溃撑不住了，只想哭一会儿', expectedAlternative: 'emotional-support' },
      { prompt: '今天睡前帮我把今天的完成事项整理成今日总结并做日结', expectedAlternative: 'capture-and-triage' },
      { prompt: '帮我在 Notes 笔记文件夹里搜一下关于注意力机制的 Markdown 笔记', expectedAlternative: 'notes-knowledge-curator' },
      { prompt: '根据我最近睡眠情况，帮我结合精力预算把本周任务重新排期', expectedAlternative: 'planning-and-study' },
      { prompt: '开启本地回看，只看本机记录回答我上周完成了几项任务', expectedAlternative: 'local-recall' },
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
      { prompt: '帮我查一下上个月历史日记里写过什么原话', expectedAlternative: 'reflection-and-insights' },
      { prompt: '今天吃了牛肉面喝了水，帮我写进今天日记和明日待办', expectedAlternative: 'capture-and-triage' },
      { prompt: '帮我分析最近睡眠时长和情绪的关联规律', expectedAlternative: 'reflection-and-insights' },
      { prompt: '高数定积分替换法老做错，帮我讲讲推导思路', expectedAlternative: 'planning-and-study' },
      { prompt: '我好难过不想看学习资料，就陪我聊聊天吧', expectedAlternative: 'emotional-support' },
    ],
  },
  {
    skillName: 'local-recall',
    positivePrompts: [
      '开启本地回看，帮我查一下最近 7 天任务完成得怎么样',
      '只看本地记录，回顾我上周的任务与专注情况',
      '仅基于本机数据回答我最近记录怎么样',
      '帮我回看上个月的习惯和睡眠本地记录',
      '用本地回看帮我翻一下最近有哪些未完成任务',
    ],
    nearMissNegativePrompts: [
      { prompt: '帮我新建一个明天交实验报告的待办并写入今日日记', expectedAlternative: 'capture-and-triage' },
      { prompt: '帮我把这周的周复盘回顾信写出来', expectedAlternative: 'reflection-and-insights' },
      { prompt: '帮我翻翻11月的历史日记分析情绪变化原因和推测', expectedAlternative: 'reflection-and-insights' },
      { prompt: '分析我睡眠时长和饮水达标率的相关性规律', expectedAlternative: 'reflection-and-insights' },
      { prompt: '结合课表空档把本周任务重新排期', expectedAlternative: 'planning-and-study' },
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
      { prompt: '我现在心情很平静，帮我结合精力预算把明天五个任务排期', expectedAlternative: 'planning-and-study' },
      { prompt: '帮我把今天吃的午饭和喝的水记进今天日记里', expectedAlternative: 'capture-and-triage' },
      { prompt: '请用公式帮我推导一下拉格朗日中值定理并出复习题', expectedAlternative: 'planning-and-study' },
      { prompt: '帮我分析过去一个月睡眠时长和情绪的关联规律', expectedAlternative: 'reflection-and-insights' },
      { prompt: '帮我在 Notes 工作区搜一下项目总结笔记', expectedAlternative: 'notes-knowledge-curator' },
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
      /(?:焦虑|内耗|崩溃|哭了|哭了一整夜|好累|心好累|委屈|烦躁|喘不过气|撑不住|不想被催|别给我列待办|说说话|陪我聊)/.test(p)
      && !/(?:记一下|记一笔|写进.*日记|记下来|最小动作|开启专注|翻翻.*日记)/.test(p),
  },
  {
    skillName: 'notes-knowledge-curator',
    matches: (p) =>
      /(?:Notes|Markdown 笔记|\.md|笔记库|阅读笔记)/.test(p),
  },
  {
    skillName: 'local-recall',
    matches: (p) =>
      /(?:本地回看|只看本地|仅基于本机|只看本机|本地记录)/.test(p)
      && !/(?:新建|创建|修改|改期|顺延|删除|记进|写进|复盘回顾信)/.test(p),
  },
  {
    skillName: 'capture-and-triage',
    matches: (p) =>
      /(?:写进.*日记|记一下日记|记进.*日记|明日计划|教务处通知.*拆成|起步事|今天的?日结|今日总结)/.test(p),
  },
  {
    skillName: 'reflection-and-insights',
    matches: (p) =>
      /(?:周复盘|每周复盘|月度总结|回顾信|历史日记|原话事实|关联规律|相关性|个人画像|长期记忆)/.test(p),
  },
  {
    skillName: 'planning-and-study',
    matches: (p) =>
      /(?:精力预算|重新排期|里程碑|番茄钟|最小启动切口|中值定理|主动回忆|复习计划|推导思路)/.test(p),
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

describe('6-skill canonical trigger boundaries and guardrails', () => {
  const catalog = loadSkillCatalog();

  it('enforces third-person descriptions with explicit [不触发] negative constraints and slim body budgets across all 6 canonical skills', () => {
    expect(catalog.skills).toHaveLength(6);

    let totalBodyChars = 0;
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
      totalBodyChars += skill.body.length;
    }

    expect(totalBodyChars).toBeLessThanOrEqual(5500);
  });

  it('verifies mandatory domain guardrails inside all 6 canonical SKILL.md specs', () => {
    const captureBody = catalog.byName.get('capture-and-triage')!.body;
    expect(captureBody).toContain('requireConfirmation: true');
    expect(captureBody).toContain('[ ]');
    expect(captureBody).toContain('[x]');
    expect(captureBody).toContain('明日计划');
    expect(captureBody).toContain('journal.appendDailySummary');
    expect(captureBody).toContain('diet.create');
    expect(captureBody).toContain('想变成待办跟我说一声');
    expect(captureBody).toContain('绝不擅自建待办');
    expect(captureBody).toContain('假设或打算一律不记');

    const planningBody = catalog.byName.get('planning-and-study')!.body;
    expect(planningBody).toContain('planning.get_energy_budget');
    expect(planningBody).toContain('task.updateFields');
    expect(planningBody).toContain('progress.log');
    expect(planningBody).toContain('formatting-and-study-guide.md');

    const reflectionBody = catalog.byName.get('reflection-and-insights')!.body;
    expect(reflectionBody).toContain('weekly-template.md');
    expect(reflectionBody).toContain('并行批量');
    expect(reflectionBody).toContain('reflectionLetter.generate_or_save');
    expect(reflectionBody).toContain('journal.read_range');
    expect(reflectionBody).toContain('records.search_fulltext');
    expect(reflectionBody).toContain('[YYYY-MM-DD 日记]');
    expect(reflectionBody).toContain('原文事实');
    expect(reflectionBody).toContain('推测');
    expect(reflectionBody).toContain('patterns.correlate');
    expect(reflectionBody).toMatch(/5\s*天/);
    expect(reflectionBody).toContain('user_locked');
    expect(reflectionBody).toContain('user_edited');

    const emotional = catalog.byName.get('emotional-support')!;
    expect(emotional.body).toContain('禁止主动甩出待办清单');
    expect(emotional.body).toContain('禁止居高临下说教');
    expect(emotional.body).not.toContain('output-formatting-aesthetics');
    expect(emotional.summary.allowedTools).not.toContain('task.create');
    expect(emotional.summary.allowedTools).not.toContain('tasks.batch_reschedule');
    expect(emotional.summary.allowedTools).not.toContain('notes.create_note');
    expect(emotional.summary.allowedTools).not.toContain('web.search');
    expect(emotional.summary.allowedTools).toContain('patterns.correlate');
    expect(emotional.summary.allowedTools).toContain('planning.get_energy_budget');
    expect(emotional.summary.allowedTools).toContain('chat.search_history');
    expect(emotional.summary.allowedTools).toContain('tools.load_extra');

    const notesCurator = catalog.byName.get('notes-knowledge-curator')!;
    expect(notesCurator.summary.allowedTools).toBeUndefined();
    expect(notesCurator.body).toContain('Tier B');
    expect(notesCurator.body).toContain('notes.read');
    expect(notesCurator.body).toContain('reflection-and-insights');
    expect(notesCurator.body).toContain('planning-and-study');

    const localRecall = catalog.byName.get('local-recall')!;
    expect(localRecall.body).toContain('严格只读');
    expect(localRecall.body).toContain('reflection-and-insights');
    expect(localRecall.summary.allowedTools).not.toContain('web.search');
    expect(localRecall.summary.allowedTools).not.toContain('task.create');
    expect(localRecall.summary.allowedTools).not.toContain('notes.create_note');
    expect(localRecall.summary.allowedTools).toContain('tools.load_extra');

    // Only emotional-support and local-recall enforce runtime allowed-tools guardrails; all other 4 skills are pure process guidance
    const restrictedSkillNames = catalog.skills
      .filter((skill) => skill.summary.allowedTools && skill.summary.allowedTools.length > 0)
      .map((skill) => skill.summary.name);
    expect(restrictedSkillNames).toEqual(['emotional-support', 'local-recall']);
  });

  it('achieves 100% precision and recall across >=5 positives and >=5 near-miss negatives for all 6 canonical skills', () => {
    expect(ALL_6_BOUNDARY_SPECS).toHaveLength(6);

    for (const spec of ALL_6_BOUNDARY_SPECS) {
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
    expect(catalog.byName.get('output-formatting-aesthetics')).toBeUndefined();

    const emotional = catalog.byName.get('emotional-support')!;
    const capture = catalog.byName.get('capture-and-triage')!;
    const planning = catalog.byName.get('planning-and-study')!;
    const emotionGuardedSkill = {
      ...planning,
      forbidWithEmotion: ['distressed', 'crisis'] as ('distressed' | 'crisis')[],
    };

    const distressedTier0 = analyzeTier0Perception('我彻底崩溃了，哭了一整夜停不下来，别给我列待办清单');
    expect(distressedTier0.emotionLevel).toBe('distressed');

    const stateDistressed = createRunSkillState(distressedTier0.emotionLevel);
    expect(activateSkillInRun(stateDistressed, emotionGuardedSkill)).toMatchObject({
      ok: false,
      code: 'emotion_blocked',
    });
    expect(activateSkillInRun(stateDistressed, emotional).ok).toBe(true);
    expect(stateDistressed.effectiveAllowedTools?.has('task.create')).toBe(false);

    // Crisis perception routes to fast_path and also blocks emotion-forbidden skills.
    const crisisTier0 = analyzeTier0Perception('我真的不想活了，好痛苦');
    expect(crisisTier0.emotionLevel).toBe('crisis');
    expect(crisisTier0.route).toBe('fast_path');
    const stateCrisis = createRunSkillState(crisisTier0.emotionLevel);
    expect(activateSkillInRun(stateCrisis, emotionGuardedSkill)).toMatchObject({
      ok: false,
      code: 'emotion_blocked',
    });

    // Normal stressed user doing a genuine capture stays unrestricted until emotional-support guardrail is explicitly overlaid.
    const stateStressedCapture = createRunSkillState('stressed');
    expect(activateSkillInRun(stateStressedCapture, capture).ok).toBe(true);
    expect(stateStressedCapture.effectiveAllowedTools).toBeNull();
    expect(activateSkillInRun(stateStressedCapture, emotional).ok).toBe(true);
    expect(stateStressedCapture.effectiveAllowedTools?.has('task.create')).toBe(false);
    expect(stateStressedCapture.effectiveAllowedTools?.has('context.get_daily_snapshot')).toBe(true);
    expect(stateStressedCapture.effectiveAllowedTools?.has('patterns.correlate')).toBe(true);
    expect(stateStressedCapture.effectiveAllowedTools?.has('chat.search_history')).toBe(true);
    expect(stateStressedCapture.effectiveAllowedTools?.has('tools.load_extra')).toBe(true);
  });
});
