import { describe, expect, it } from 'vitest';
import {
  applyCapturePhraseFallback,
  findAmountPhrase,
  findFirstRecurringPhrase,
  findQuantityPhrase,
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
});
