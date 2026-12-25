import { describe, expect, it } from 'vitest';

import {
  getDefaultTaskColorFromSettings,
  inferTaskSceneFromText,
  normalizeAIAssistantTaskScene,
} from './taskDefaults';
import taskDefaultsSource from './taskDefaults.ts?raw';

describe('task defaults scene inference', () => {
  it('does not retain the legacy soil task color branch', () => {
    expect(taskDefaultsSource).not.toContain("case 'soil'");
  });

  it('normalizes legacy dark settings to the default accent task color', () => {
    expect(getDefaultTaskColorFromSettings({ general: { username: '测试用户', theme: 'dark' } })).toBe('#10b981');
  });

  it('maps the AI-only habit scene onto self growth for write-time usage', () => {
    expect(normalizeAIAssistantTaskScene('habit')).toBe('self_growth');
    expect(normalizeAIAssistantTaskScene('study')).toBe('study');
  });

  it.each([
    {
      title: '上午看完所有形式化方法笔记',
      description: '白天整理完所有数据库笔记',
      expected: 'study',
    },
    {
      title: '整理需求评审纪要并修复提测 bug',
      description: '补一下本周版本联调说明',
      expected: 'internship',
    },
    {
      title: '社团招新海报改完并准备例会彩排',
      description: '顺手整理活动物料',
      expected: 'club',
    },
    {
      title: '晚间跑步后做拉伸和冥想打卡',
      description: '睡前再做一次复盘',
      expected: 'self_growth',
    },
    {
      title: '记账并处理信用卡账单还款',
      description: '顺手把上个月预算补齐',
      expected: 'finance',
    },
  ] as const)('infers $expected tasks from title/description keywords', ({
    title,
    description,
    expected,
  }) => {
    expect(inferTaskSceneFromText(title, description)).toBe(expected);
  });

  it.each([
    {
      title: '白天整理完所有数据库资料并上传网盘备份',
      description: '',
      expected: 'study',
    },
    {
      title: '把代码学习示例重新敲一遍',
      description: '顺手整理学习资料',
      expected: 'study',
    },
    {
      title: '梳理埋点方案并跟进发布回归',
      description: '顺手排查线上告警',
      expected: 'internship',
    },
    {
      title: '准备破冰环节串词并安排摊位值守',
      description: '同步活动签到分工',
      expected: 'club',
    },
    {
      title: '整理本月房租和水电分摊',
      description: '',
      expected: 'finance',
    },
    {
      title: '晨跑后补十分钟核心训练',
      description: '晚上做情绪觉察记录',
      expected: 'self_growth',
    },
  ] as const)('covers additional natural language for $expected tasks', ({
    title,
    description,
    expected,
  }) => {
    expect(inferTaskSceneFromText(title, description)).toBe(expected);
  });

  it('returns undefined when no stronger scene keyword is found', () => {
    expect(inferTaskSceneFromText('把阳台花盆整理一下', '顺便倒垃圾')).toBeUndefined();
  });
});
