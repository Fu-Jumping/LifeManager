import { describe, expect, it } from 'vitest';
import { AI_ROUTE_ORDER, isAdviceQuestion, isEmotionalSupportRequest, isRecallQuestion, isWeeklyReflectionRequest, isWritingRequest, matchesExternalSearch, mentionsLocalRecords } from './aiIntentRouting';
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
    for (const word of ['调整', '改善', '优先级', '合适']) {
      expect(ADVICE_INTENT_PATTERN.test(word), word).toBe(true);
      expect(QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN.test(word), word).toBe(false);
    }
    for (const word of ['拖延', '趋势', '历史', '上周']) {
      expect(ADVICE_INTENT_PATTERN.test(word), word).toBe(false);
      expect(QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN.test(word), word).toBe(true);
    }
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
