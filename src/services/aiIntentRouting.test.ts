import { describe, expect, it } from 'vitest';
import { AI_ROUTE_ORDER, isAdviceQuestion, isEmotionalSupportRequest, isRecallQuestion, isShortFollowupQuestion, isWeeklyReflectionRequest, isWritingRequest, matchesExternalSearch, mentionsLocalRecords, buildFollowupHonestAnswer, buildFollowupRewrittenQuery, extractFollowupTimeWord, inheritFollowupTopic, isFutureFollowupAnchor, shouldContinuePreviousIntent } from './aiIntentRouting';
import {
  ADVICE_INTENT_PATTERN,
  QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN,
  WRITING_GENRE_NOUN_PATTERN,
  WRITING_REQUEST_PATTERN,
} from './aiChat/intentVocabulary';

describe('意图路由表（阶段 3 R2）', () => {
  it('路由顺序显式声明：周复盘最先、capture 兜底最后、强外搜先于本地查询、泛外搜后于本地查询', () => {
    expect(AI_ROUTE_ORDER[0]).toBe('weekly-reflection');
    expect(AI_ROUTE_ORDER[AI_ROUTE_ORDER.length - 1]).toBe('capture');

    const strongSearchIndex = AI_ROUTE_ORDER.indexOf('external-search-strong');
    const localQueryIndex = AI_ROUTE_ORDER.indexOf('local-query');
    const weakSearchIndex = AI_ROUTE_ORDER.indexOf('external-search-weak');
    // M3 两段式：强词直通（跳过本地探测），泛词在本地探测落空后再判。
    expect(strongSearchIndex).toBeLessThan(localQueryIndex);
    expect(weakSearchIndex).toBeGreaterThan(localQueryIndex);

    // C19：倾诉在建议/回忆/录入之前承接。
    expect(AI_ROUTE_ORDER.indexOf('emotional-support'))
      .toBeLessThan(AI_ROUTE_ORDER.indexOf('advice'));
    expect(AI_ROUTE_ORDER.indexOf('emotional-support'))
      .toBeLessThan(AI_ROUTE_ORDER.indexOf('recall'));
  });

  it('路由门谓词语义锁定（关键正负例回归）', () => {
    // 周复盘：正例直通、H3 宾语守卫、MT04 追问。
    expect(isWeeklyReflectionRequest('反思信')).toBe(true);
    expect(isWeeklyReflectionRequest('这周表现很糟，写封信骂醒我')).toBe(true);
    expect(isWeeklyReflectionRequest('复盘一下我这周')).toBe(true);
    expect(isWeeklyReflectionRequest('帮我复盘一下这道数学题')).toBe(false);
    expect(isWeeklyReflectionRequest('重写一封请假条')).toBe(false);
    expect(isWeeklyReflectionRequest('语气再严厉一点，重写一封')).toBe(true);

    // 外搜两段式（M3）。
    expect(matchesExternalSearch('搜索最新喝水指南', 'strong')).toBe(true);
    expect(matchesExternalSearch('搜索最新喝水指南', 'weak')).toBe(false);
    expect(matchesExternalSearch('帮我查一下明天有什么课', 'weak')).toBe(true);
    expect(matchesExternalSearch('帮我查一下明天有什么课', 'strong')).toBe(false);

    // 写作（C16 任务名词守卫）与倾诉（C19 记录动词守卫）。
    expect(isWritingRequest('写一封请假条')).toBe(true);
    expect(isWritingRequest('写一条明天背单词的任务')).toBe(false);
    expect(isEmotionalSupportRequest('最近压力好大')).toBe(true);
    expect(isEmotionalSupportRequest('记一下，今天考砸了很难受')).toBe(false);

    // 回忆边界（裸问号不触发）与建议门。
    expect(isRecallQuestion('上上周我干了啥')).toBe(true);
    expect(isRecallQuestion('怎么调整？')).toBe(false);
    expect(isAdviceQuestion('怎么调整学习计划')).toBe(true);
    expect(isAdviceQuestion('明天该专注多久合适')).toBe(true);

    expect(mentionsLocalRecords('我的睡眠记录')).toBe(true);
  });

  it('词表单一拥有者：写作体裁词与写作请求双形态同源一致（原同文件两抄的收编锚点）', () => {
    // 体裁名词表是 MT04 追问守卫与写作请求第一形态的共享词——两者词集须一致。
    const genreWords = ['请假', '消息', '邮件', '短信', '文案', '申请', '通知', '说明', '回复'];
    for (const word of genreWords) {
      expect(WRITING_GENRE_NOUN_PATTERN.test(word), word).toBe(true);
      expect(WRITING_REQUEST_PATTERN.test(`帮我写一封${word}`), word).toBe(true);
    }
  });

  it('跨文件对账表（R1）：建议门与查询排除表按角色保持已判定的差异', () => {
    // 对账判定（见 intentVocabulary 文件头）：共用词双表命中；
    // 建议侧独有词不进排除表；回顾/趋势词不进建议门。
    const shared = ['建议', '怎么办', '如何', '规划', '分析'];
    for (const word of shared) {
      expect(ADVICE_INTENT_PATTERN.test(word), word).toBe(true);
      expect(QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN.test(word), word).toBe(true);
    }
    for (const word of ['优先级', '合适']) {
      expect(ADVICE_INTENT_PATTERN.test(word), word).toBe(true);
      expect(QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN.test(word), word).toBe(false);
    }
    // 2026-11-18 修改指令探索轮 FM-M1：裸「调整/改善」退出建议门（命令式
    // 「把X调整一下」是修改请求不是求建议），疑问语气组合形态保留（下方用例）。
    for (const word of ['调整', '改善']) {
      expect(ADVICE_INTENT_PATTERN.test(word), word).toBe(false);
      expect(QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN.test(word), word).toBe(false);
    }
    for (const word of ['拖延', '趋势', '历史', '上周']) {
      expect(ADVICE_INTENT_PATTERN.test(word), word).toBe(false);
      expect(QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN.test(word), word).toBe(true);
    }
  });
});

describe('2026-11-18 修改指令探索轮 FM-M1：建议门「调整/改善」语气限定', () => {
  it('命令式「调整一下」不进建议门（MU08/MU12，落 capture 澄清）', () => {
    expect(isAdviceQuestion('把明天的班会调整一下')).toBe(false);
    expect(isAdviceQuestion('调整一下统计导出那条')).toBe(false);
    expect(isAdviceQuestion('把明天的班会改善一下')).toBe(false);
  });

  it('疑问语气组合保留（C03「怎么调整」守护零回归）', () => {
    expect(isAdviceQuestion('最近总是熬夜，怎么调整？')).toBe(true);
    expect(isAdviceQuestion('怎么调整学习计划')).toBe(true);
    expect(isAdviceQuestion('怎样调整作息')).toBe(true);
    expect(isAdviceQuestion('如何改善睡眠')).toBe(true);
    expect(isAdviceQuestion('咋调整专注时间')).toBe(true);
    expect(isAdviceQuestion('要不要调整一下优先级')).toBe(true);
    expect(isAdviceQuestion('该不该调整复习节奏')).toBe(true);
  });
});

describe('2026-11-10 说法覆盖面 G1：建议门名词守卫与写作词表扩展', () => {
  it('E25/E29：任务/领域名词不触发建议路由，真建议问句仍命中', () => {
    expect(isAdviceQuestion('周五前要交职业规划书，记一下')).toBe(false);
    expect(isAdviceQuestion('帮我写封求职信，投那家数据分析实习')).toBe(false);
    expect(isAdviceQuestion('把规划书改到周五')).toBe(false);
    expect(isAdviceQuestion('帮我规划一下这周怎么安排')).toBe(true);
    expect(isAdviceQuestion('分析一下我的睡眠趋势')).toBe(true);
    expect(isAdviceQuestion('明天该专注多久合适')).toBe(true);
  });

  it('E28/E29/E31/E32：补词体裁与改写/翻译形态命中写作路由，非请求语境不误命中', () => {
    expect(isWritingRequest('帮我写个检讨，课上玩手机被逮到了')).toBe(true);
    expect(isWritingRequest('帮我写封求职信，投那家数据分析实习')).toBe(true);
    expect(isWritingRequest('这段帮我润色一下：今天在图书馆肝了四小时开题')).toBe(true);
    expect(isWritingRequest('把这句翻成英文：下周三之前交实习报告')).toBe(true);
    expect(isWritingRequest('帮我翻译一下这段话')).toBe(true);
    expect(isWritingRequest('刚连做了两个番茄钟的翻译练习')).toBe(false);
    expect(isWritingRequest('背了50个词，打卡')).toBe(false);
  });
});

describe('2026-11-17 历史材料读取轮：回看路由门扩展（FM1）', () => {
  it('本周/本月/上个月 + 追问动词触发回看（基线 RM04/05/06 落录入兜底的缺口）', () => {
    expect(isRecallQuestion('这周我做了什么')).toBe(true);
    expect(isRecallQuestion('上个月我干了什么')).toBe(true);
    expect(isRecallQuestion('这个月我做了什么')).toBe(true);
    expect(isRecallQuestion('本月吃得怎么样')).toBe(true);
  });

  it('动作词扩展：有没有/多久/了吗/安排/去（RM22/27/45）', () => {
    expect(isRecallQuestion('我上周专注了多久')).toBe(true);
    expect(isRecallQuestion('上上周有没有安排任务')).toBe(true);
    expect(isRecallQuestion('上周写周回顾了吗')).toBe(true);
    expect(isRecallQuestion('上个月去哪玩了')).toBe(true);
  });

  it('过去单日形态：相对偏移与显式日期 + 追问动词（RM11/12）', () => {
    expect(isRecallQuestion('三天前我做了什么')).toBe(true);
    expect(isRecallQuestion('9月12日发生了什么')).toBe(true);
    expect(isRecallQuestion('昨天吃了什么')).toBe(true);
    expect(isRecallQuestion('10月1日我做了什么')).toBe(true);
  });

  it('材料指称形态：笔记/清单/备忘（RM66-68）', () => {
    expect(isRecallQuestion('我笔记里有没有写过考研复习计划')).toBe(true);
    expect(isRecallQuestion('笔记里关于数字极简主义写了什么')).toBe(true);
    expect(isRecallQuestion('我的买菜清单里有什么')).toBe(true);
  });

  it('守护：未来录入句与记录动词不触发回看（RM70/防劫持）', () => {
    expect(isRecallQuestion('10月20日要开会')).toBe(false);
    expect(isRecallQuestion('15号交报告')).toBe(false);
    expect(isRecallQuestion('明天要交实习报告')).toBe(false);
    expect(isRecallQuestion('帮我写一条读书笔记的任务')).toBe(false);
    expect(isRecallQuestion('帮我记个任务明天交项目报告')).toBe(false);
    expect(isRecallQuestion('怎么调整？')).toBe(false);
    expect(isRecallQuestion('帮我复盘一下这道数学题')).toBe(false);
  });
});

describe('2026-11-17 回看门·录入句防线（三段式疑问边界）', () => {
  it('有动词无疑问词的录入/陈述句不触发回看', () => {
    expect(isRecallQuestion('今天中午吃了鸡胸肉沙拉。')).toBe(false);
    expect(isRecallQuestion('今天学了三个小时')).toBe(false);
    expect(isRecallQuestion('昨天去游泳了')).toBe(false);
    expect(isRecallQuestion('9月12日吃了火锅')).toBe(false);
  });
});

// 2026-11-17 2.1.41 修复 B：短追问继承路由门。
describe('2026-11-17 短追问继承：路由门与构造函数', () => {
  it('短句 + 时间锚词触发；泛指代与非短句不触发', () => {
    expect(isShortFollowupQuestion('明天呢')).toBe(true);
    expect(isShortFollowupQuestion('那昨天呢')).toBe(true);
    expect(isShortFollowupQuestion('下周三呢？')).toBe(true);
    expect(isShortFollowupQuestion('上个月呢')).toBe(true);
    expect(isShortFollowupQuestion('后天怎么样')).toBe(true);
    expect(isShortFollowupQuestion('它呢')).toBe(false);
    expect(isShortFollowupQuestion('那个呢')).toBe(false);
    expect(isShortFollowupQuestion('明天我该专注多久合适？')).toBe(false);
    expect(isShortFollowupQuestion('上周我干了什么')).toBe(false);
    expect(isShortFollowupQuestion('')).toBe(false);
  });

  it('时间锚词提取长词优先', () => {
    expect(extractFollowupTimeWord('大前天呢')).toBe('大前天');
    expect(extractFollowupTimeWord('上上周呢')).toBe('上上周');
    expect(extractFollowupTimeWord('下周三呢')).toBe('下周三');
    expect(extractFollowupTimeWord('三天后呢')).toBe('三天后');
  });

  it('主题继承按特异性排序（花销先于饮食）', () => {
    expect(inheritFollowupTopic('上月（2026-09-01 至 2026-09-30）饮食花费共 891 元，共 45 条：')).toBe('spend');
    expect(inheritFollowupTopic('周一（2026-05-18）共 1 门课：\n1. 高等数学 08:00-09:35 · 张老师')).toBe('course');
    expect(inheritFollowupTopic('2026-10-11 没有饮食记录。')).toBe('diet');
    expect(inheritFollowupTopic('2026-10-12 共 5 个任务（待办 4 个）：')).toBe('tasks');
    expect(inheritFollowupTopic('这是很好的建议，注意休息。')).toBeNull();
    expect(inheritFollowupTopic('')).toBeNull();
    // 回看模型组织回答的区间头形态（RM61 补强）：区间头+「你/记录里」是最强
    // 形态，优先于「打卡」等普通特征——继承为区间回看而非单主题直答。
    expect(inheritFollowupTopic('上周（2026-10-05 至 2026-10-11）你完成了英语听力打卡五次。')).toBe('recall');
    expect(inheritFollowupTopic('上上周（2026-09-28 至 2026-10-04）记录里主要是假期安排。')).toBe('recall');
    // 直答的花销区间文本（区间头后跟名词）仍是 spend。
    expect(inheritFollowupTopic('上月（2026-09-01 至 2026-09-30）饮食花费共 891 元，共 45 条：')).toBe('spend');
  });

  it('重写问句与诚实回答', () => {
    expect(buildFollowupRewrittenQuery('明天', 'course')).toBe('明天有什么课');
    expect(buildFollowupRewrittenQuery('昨天', 'spend')).toBe('昨天花了多少钱');
    expect(buildFollowupHonestAnswer('明天', 'sleep')).toBe('明天还没有睡眠记录。');
    expect(isFutureFollowupAnchor('明天')).toBe(true);
    expect(isFutureFollowupAnchor('昨天')).toBe(false);
  });
});

// 2026-11-17 口语化探索轮（CV01/CV03/CV29）：建议门「咋」系与情绪网络用语。
describe('2026-11-17 口语化探索轮：建议门咋系词与情绪网络用语', () => {
  it('CV01/CV02/CV19：「咋办/咋样/咋整/咋弄」进建议门（与「怎么样」同归属）', () => {
    expect(isAdviceQuestion('最近总是熬夜，咋整？')).toBe(true);
    expect(isAdviceQuestion('我这周专注时间咋样啊？')).toBe(true);
    expect(isAdviceQuestion('睡得咋样')).toBe(true);
    expect(isAdviceQuestion('这题不会做咋办')).toBe(true);
    expect(isAdviceQuestion('论文开题咋弄啊')).toBe(true);
  });

  it('CV03/CV04：「emo/破防/绷不住/崩了」进情绪门；记录动词守卫不变', () => {
    expect(isEmotionalSupportRequest('今天心态崩了，学不进去')).toBe(true);
    expect(isEmotionalSupportRequest('又emo了，啥也不想干')).toBe(true);
    expect(isEmotionalSupportRequest('看到成绩直接破防了')).toBe(true);
    expect(isEmotionalSupportRequest('这周太累了，快绷不住')).toBe(true);
    // 记录意图在场时仍是录入不是倾诉（既有守卫回归）。
    expect(isEmotionalSupportRequest('记一下，今天心态崩了')).toBe(false);
    expect(isEmotionalSupportRequest('今天补卡了，练崩了两次')).toBe(false);
  });

  it('CV29：「明早」进短追问时间锚（未来侧）', () => {
    expect(isShortFollowupQuestion('明早呢')).toBe(true);
    expect(extractFollowupTimeWord('明早呢')).toBe('明早');
    expect(isFutureFollowupAnchor('明早')).toBe(true);
  });
});

describe('第4批 M5：shouldContinuePreviousIntent 保守多轮意图续接与负面守卫', () => {
  it('仅对 advice / writing / emotional-support 的保守短追问返回续接路由', () => {
    expect(shouldContinuePreviousIntent('展开说说', { lastIntent: 'advice' })).toBe('advice');
    expect(shouldContinuePreviousIntent('展开讲讲', { lastIntent: 'advice' })).toBe('advice');
    expect(shouldContinuePreviousIntent('具体怎么做', { lastIntent: 'advice' })).toBe('advice');
    expect(shouldContinuePreviousIntent('再细一点', { lastIntent: 'advice' })).toBe('advice');
    expect(shouldContinuePreviousIntent('怎么落地', { lastIntent: 'advice' })).toBe('advice');
    expect(shouldContinuePreviousIntent('那每天时间怎么排？', { lastIntent: 'advice' })).toBe('advice');

    expect(shouldContinuePreviousIntent('再短一点，30 字以内', { lastIntent: 'writing' })).toBe('writing');
    expect(shouldContinuePreviousIntent('改短一点', { lastIntent: 'writing' })).toBe('writing');
    expect(shouldContinuePreviousIntent('太长了', { lastIntent: 'writing' })).toBe('writing');
    expect(shouldContinuePreviousIntent('短一点', { lastIntent: 'writing' })).toBe('writing');
    expect(shouldContinuePreviousIntent('换个正式点的语气', { lastIntent: 'writing' })).toBe('writing');
    expect(shouldContinuePreviousIntent('加上原因', { lastIntent: 'writing' })).toBe('writing');

    expect(shouldContinuePreviousIntent('还有点烦', { lastIntent: 'emotional-support' })).toBe('emotional-support');
    expect(shouldContinuePreviousIntent('还是很焦虑', { lastIntent: 'emotional-support' })).toBe('emotional-support');
    expect(shouldContinuePreviousIntent('心里还是有点难受', { lastIntent: 'emotional-support' })).toBe('emotional-support');
    expect(shouldContinuePreviousIntent('还是好累', { lastIntent: 'emotional-support' })).toBe('emotional-support');
  });

  it('非白名单路由、空上下文或超长输入一律不续接', () => {
    expect(shouldContinuePreviousIntent('展开说说', undefined)).toBeNull();
    expect(shouldContinuePreviousIntent('展开说说', {})).toBeNull();
    expect(shouldContinuePreviousIntent('展开说说', { lastIntent: 'capture' })).toBeNull();
    expect(shouldContinuePreviousIntent('展开说说', { lastIntent: 'local-query' })).toBeNull();
    expect(shouldContinuePreviousIntent('展开说说', { lastIntent: 'recall' })).toBeNull();
    expect(shouldContinuePreviousIntent('展开说说', { lastIntent: 'weekly-reflection' })).toBeNull();
    expect(shouldContinuePreviousIntent('谢谢，知道了', { lastIntent: 'advice' })).toBeNull();
    expect(shouldContinuePreviousIntent('   ', { lastIntent: 'advice' })).toBeNull();
    expect(
      shouldContinuePreviousIntent(
        '展开说说顺便我想再多聊几句关于今天整个下午发生的一大堆零零碎碎的感想与打算',
        { lastIntent: 'advice' },
      ),
    ).toBeNull();
  });

  it('硬性守卫：出现明确记录、任务、饮食、睡眠、习惯、饮水、反思或动作词时一律退回 null', () => {
    const intents: Array<'advice' | 'writing' | 'emotional-support'> = [
      'advice',
      'writing',
      'emotional-support',
    ];
    const guardedInputs = [
      '帮我记一下，明天跑步',
      '新建一个任务：复习线代',
      '今天中午吃了鸡胸肉沙拉',
      '昨晚睡了7小时',
      '背单词打卡',
      '今天喝了500ml水',
      '生成本周反思信',
      '帮我做一下周复盘',
      '把高数作业改到明天',
      '删除高数作业',
      '展开说说顺便记一下喝了500ml水',
      '太长了，记个任务明天交报告',
      '还有点烦，今晚吃了碗牛肉面',
      '写一条明天背单词的任务',
    ];

    for (const lastIntent of intents) {
      for (const text of guardedInputs) {
        expect(
          shouldContinuePreviousIntent(text, { lastIntent }),
          `${lastIntent} <- ${text}`,
        ).toBeNull();
      }
    }
  });

  it('跨显式意图切换时返回 null（显式意图优先）', () => {
    expect(shouldContinuePreviousIntent('帮我写一封请假条', { lastIntent: 'advice' })).toBeNull();
    expect(shouldContinuePreviousIntent('怎么调整学习计划', { lastIntent: 'writing' })).toBeNull();
    expect(shouldContinuePreviousIntent('搜索最新学习法', { lastIntent: 'advice' })).toBeNull();
    expect(shouldContinuePreviousIntent('上周我干了啥', { lastIntent: 'emotional-support' })).toBeNull();
  });
});
