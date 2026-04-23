import { describe, expect, it } from 'vitest';
import {
  buildAIAssistantLaunchRequest,
  getAIAssistantEntrySourceUi,
} from './entrySourceUi';

describe('AIAssistant entry source metadata', () => {
  it('exposes shared task-manager launch metadata and button copy', () => {
    const sourceUi = getAIAssistantEntrySourceUi('task-manager');

    expect(sourceUi.currentPage).toBe('task-manager');
    expect(sourceUi.sourceLabel).toBe('任务管理');
    expect(sourceUi.description).toBe('把零散想法整理成可执行任务');
    expect(sourceUi.entryButtonLabel).toBe('AI 整理任务想法');
    expect(sourceUi.defaultSuggestedInput).toBe('请帮我把下面这些想法整理成可执行任务：\n\n');
  });

  it('builds launch requests from shared source metadata and allows overrides', () => {
    expect(buildAIAssistantLaunchRequest('calendar', {
      contextSummary: '当前周：2026-04-13 至 2026-04-19',
    })).toEqual({
      source: 'calendar',
      currentPage: 'calendar',
      sourceLabel: '周历面板',
      description: '围绕本周安排、课程和周回顾整理内容',
      initialIntent: 'parse',
      suggestedInput: '请围绕这周的安排、课程和回顾想法，帮我整理成周回顾、任务或补充说明：\n\n',
      contextSummary: '当前周：2026-04-13 至 2026-04-19',
    });

    expect(buildAIAssistantLaunchRequest('weekly-review', {
      suggestedInput: '自定义周回顾输入',
    })).toMatchObject({
      source: 'weekly-review',
      currentPage: 'weekly-review',
      sourceLabel: '周回顾',
      description: '围绕当前这周的复盘、下周计划和记忆提炼整理内容',
      initialIntent: 'parse',
      suggestedInput: '自定义周回顾输入',
    });
  });

  it('supports the diet-record source and lets callers override the initial intent', () => {
    const sourceUi = getAIAssistantEntrySourceUi('diet-record');

    expect(sourceUi.currentPage).toBe('diet-record');
    expect(sourceUi.sourceLabel).toBe('饮食记录');
    expect(sourceUi.entryButtonLabel).toBe('AI 补记饮食 / 饮水');

    expect(buildAIAssistantLaunchRequest('diet-record', {
      suggestedInput: '我最近这几天饮水情况怎么样？',
      contextSummary: '近期健康回看',
      initialIntent: 'recall',
      activeDate: '2026-04-19',
    })).toEqual({
      source: 'diet-record',
      currentPage: 'diet-record',
      sourceLabel: '饮食记录',
      description: '围绕饮食、饮水和近期健康线索补记或回看',
      initialIntent: 'recall',
      suggestedInput: '我最近这几天饮水情况怎么样？',
      contextSummary: '近期健康回看',
      activeDate: '2026-04-19',
    });
  });
});
