import { describe, expect, it } from 'vitest';
import {
  applyCapturePhraseFallback,
  findAmountPhrase,
  findFirstRecurringPhrase,
  findQuantityPhrase,
  JOURNAL_VISIBILITY_INTENT_PATTERN,
  stripSpuriousEmptyJournalDraft,
} from './capturePhraseLexicon';

describe('capturePhraseLexicon', () => {
  it('findFirstRecurringPhrase 命中周期短语并换算（E17/E18 本地兜底）', () => {
    const matched = findFirstRecurringPhrase('以后每隔一天给工位的多肉浇一次水');
    expect(matched?.phrase).toBe('每隔一天');
    expect(matched?.value).toEqual({ frequency: 'daily', interval: 2 });
    expect(matched?.index).toBeGreaterThan(0);

    const biweekly = findFirstRecurringPhrase('每两周交一次阶段汇报，从这周五开始');
    expect(biweekly?.value).toEqual({ frequency: 'weekly', interval: 2 });

    const workday = findFirstRecurringPhrase('工作日每天早上背二十个单词');
    expect(workday?.value).toEqual({
      frequency: 'weekly',
      interval: 1,
      byDay: [1, 2, 3, 4, 5],
    });
  });

  it('非周期文本返回 null', () => {
    expect(findFirstRecurringPhrase('明天下午交作业')).toBeNull();
  });

  it('findQuantityPhrase 命中数量短语', () => {
    expect(findQuantityPhrase('中午干了两碗米饭')?.phrase).toBe('两碗');
    expect(findQuantityPhrase('灌了一大杯奶茶')?.phrase).toBe('一大杯');
    expect(findQuantityPhrase('吃了米饭')).toBeNull();
  });

  it('findAmountPhrase 换算中文数字金额（E14 本地兜底）', () => {
    expect(findAmountPhrase('午饭花了二十三块五')?.value).toBe(23.5);
    expect(findAmountPhrase('奶茶八块')?.value).toBe(8);
    expect(findAmountPhrase('午饭花了15元')?.value).toBe(15);
    expect(findAmountPhrase('没花钱')?.value).toBeUndefined();
  });

  it('applyCapturePhraseFallback 就近挂载且不覆盖模型已填字段', () => {
    const tasks = [
      { title: '交作业', planDate: '明天' },
      { title: '给工位的多肉浇水', planDate: '明天' },
    ];
    const dietCandidates = [
      { name: '米饭', quantityText: undefined, cost: undefined },
      { name: '奶茶', quantityText: undefined, cost: undefined },
    ];
    const userText = '明天交作业，以后每隔一天给工位的多肉浇一次水，午饭两碗米饭花了二十三块五';

    const result = applyCapturePhraseFallback(tasks, dietCandidates, userText);

    // 周期短语锚定到「多肉」候选（距离最近），交作业不受影响。
    expect(result.tasks[0].recurringPhrase).toBeUndefined();
    expect(result.tasks[1].recurringPhrase).toBe('每隔一天');
    expect(result.tasks[1].recurring).toEqual({ frequency: 'daily', interval: 2 });

    // 数量锚定到「米饭」候选，金额挂到无 cost 的候选（米饭已占数量但仍缺金额 → 挂到米饭）。
    expect(result.dietCandidates[0].quantityText).toBe('两碗');
    expect(result.dietCandidates[0].cost).toBe(23.5);
  });

  it('多候选且标题都定位不到时不误挂', () => {
    const tasks = [
      { title: '事情甲', planDate: undefined },
      { title: '事情乙', planDate: undefined },
    ];
    const result = applyCapturePhraseFallback(tasks, [], '以后每隔一天做点运动');
    expect(result.tasks.every((task) => task.recurringPhrase === undefined)).toBe(true);
  });

  it('单候选且模型未填时直接挂载', () => {
    const tasks = [{ title: '浇水', planDate: undefined }];
    const result = applyCapturePhraseFallback(tasks, [], '每隔一天浇水');
    expect(result.tasks[0].recurringPhrase).toBe('每隔一天');
    expect(result.tasks[0].recurring).toEqual({ frequency: 'daily', interval: 2 });
  });

  // 2026-11-11 R2：有限区间短语兜底——模型漏填 dateRangePhrase 时从原文确定性挂载。
  it('区间短语就近挂载并把 planDate 锚定到开始日', () => {
    const tasks = [{ title: '去杭州出差', planDate: undefined }];
    const result = applyCapturePhraseFallback(
      tasks,
      [],
      '11月12日到15日去杭州出差',
      { anchorDate: '2026-11-11' },
    );

    expect(result.tasks[0].dateRangePhrase).toBe('11月12日到15日');
    expect(result.tasks[0].dateRange).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });
    expect(result.tasks[0].planDate).toBe('2026-11-12');
  });

  it('缺锚点时不挂区间（向后兼容：无锚点无法换算）', () => {
    const tasks = [{ title: '去杭州出差', planDate: undefined }];
    const result = applyCapturePhraseFallback(tasks, [], '11月12日到15日去杭州出差');
    expect(result.tasks[0].dateRange).toBeUndefined();
    expect(result.tasks[0].dateRangePhrase).toBeUndefined();
  });

  it('周期语义优先：已被周期占用的候选不再挂区间', () => {
    const tasks = [{ title: '跑步', planDate: undefined }];
    const result = applyCapturePhraseFallback(
      tasks,
      [],
      '每周一到周五跑步',
      { anchorDate: '2026-11-11' },
    );

    expect(result.tasks[0].recurringPhrase).toBe('每周一到周五');
    expect(result.tasks[0].dateRange).toBeUndefined();
  });

  it('候选自带冲突 planDate 时视为另一件事，不误挂区间', () => {
    const tasks = [{ title: '写周报', planDate: '2026-11-11' }];
    const result = applyCapturePhraseFallback(
      tasks,
      [],
      '今天写周报',
      { anchorDate: '2026-11-11' },
    );
    expect(result.tasks[0].dateRange).toBeUndefined();
  });

  it('AI-06：纯时长短语与显式 planDate 共存时以 planDate 重算区间而非丢弃', () => {
    const tasks = [{ title: '赶毕设', planDate: '2026-11-12' }];
    const result = applyCapturePhraseFallback(
      tasks,
      [],
      '从明天起连续四天赶毕设',
      { anchorDate: '2026-11-11' },
    );
    expect(result.tasks[0].dateRangePhrase).toBe('连续四天');
    expect(result.tasks[0].dateRange).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });
  });
});

// 2.1.34 观察处理③：空日记草稿噪音守卫。空文本 + 显式 showInLibrary:false 且
// 输入无日记/可见性意图词 → 置空；含意图词的 visibility-only（2.1.11 拍板）与
// 非空草稿原样保留。
describe('stripSpuriousEmptyJournalDraft（空日记草稿噪音守卫）', () => {
  const makePayload = (draft) => ({
    tasks: [],
    dailySummaryDraft: draft,
  });

  it('任务类输入的空 visibility-only 草稿置空（JT06/PB01 噪音形状）', () => {
    const payload = makePayload({ appendText: '', showInLibrary: false });
    const next = stripSpuriousEmptyJournalDraft(payload, '周五之前要把中期报告初稿发给导师，帮我记一下');
    expect(next.dailySummaryDraft).toBeNull();
  });

  it('含日记/可见性意图词时保留（visibility-only 语义不动）', () => {
    for (const text of ['把今天的日记隐藏掉', '今天日记先不显示在时间线里']) {
      const payload = makePayload({ appendText: '', showInLibrary: false });
      const next = stripSpuriousEmptyJournalDraft(payload, text);
      expect(next.dailySummaryDraft).toEqual({ appendText: '', showInLibrary: false });
    }
  });

  it('非空草稿与无标记空草稿不受影响', () => {
    const withText = makePayload({ appendText: '今天很累', showInLibrary: false });
    expect(stripSpuriousEmptyJournalDraft(withText, '记任务').dailySummaryDraft).toEqual({ appendText: '今天很累', showInLibrary: false });

    const unmarked = makePayload({ appendText: '' });
    expect(stripSpuriousEmptyJournalDraft(unmarked, '记任务').dailySummaryDraft).toEqual({ appendText: '' });

    const noDraft = makePayload(null);
    expect(stripSpuriousEmptyJournalDraft(noDraft, '记任务').dailySummaryDraft).toBeNull();
  });

  it('意图词表锁定（窄词面，避免「帮我记一下」误伤）', () => {
    expect(JOURNAL_VISIBILITY_INTENT_PATTERN.test('帮我记一下明天的事')).toBe(false);
    expect(JOURNAL_VISIBILITY_INTENT_PATTERN.test('日记里加一笔')).toBe(true);
    expect(JOURNAL_VISIBILITY_INTENT_PATTERN.test('那条记录隐藏了吧')).toBe(true);
  });
});
