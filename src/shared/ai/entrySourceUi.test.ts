import { describe, expect, it } from 'vitest';
import {
  buildAIAssistantLaunchRequest,
  getAIAssistantEntrySourceUi,
} from './entrySourceUi';

describe('AIAssistant entry source metadata', () => {
  it('exposes shared task-manager launch metadata', () => {
    const sourceUi = getAIAssistantEntrySourceUi('task-manager');

    expect(sourceUi.currentPage).toBe('task-manager');
    expect(sourceUi.entryButtonLabel.length).toBeGreaterThan(0);
    expect(sourceUi.defaultSuggestedInput.length).toBeGreaterThan(0);
  });

  it('keeps the new-chat composer empty for the daily-summary entry', () => {
    expect(getAIAssistantEntrySourceUi('daily-summary').defaultSuggestedInput).toBe('');
    expect(getAIAssistantEntrySourceUi('calendar').defaultSuggestedInput)
      .toContain('本周课程、任务和周回顾');
    expect(getAIAssistantEntrySourceUi('health-record').defaultSuggestedInput)
      .toContain('睡眠、饮食、饮水');
  });

  it('builds launch requests from shared source metadata and preserves sourceState', () => {
    expect(buildAIAssistantLaunchRequest('calendar', {
      contextSummary: 'week context',
      sourceState: {
        viewedDate: '2026-04-13',
      },
    })).toEqual(expect.objectContaining({
      source: 'calendar',
      currentPage: 'calendar',
      initialIntent: 'parse',
      contextSummary: 'week context',
      sourceState: {
        viewedDate: '2026-04-13',
      },
    }));

    expect(buildAIAssistantLaunchRequest('weekly-review', {
      suggestedInput: 'custom weekly review input',
      sourceState: {
        weekStartDate: '2026-04-13',
      },
    })).toEqual(expect.objectContaining({
      source: 'weekly-review',
      currentPage: 'weekly-review',
      initialIntent: 'parse',
      suggestedInput: 'custom weekly review input',
      sourceState: {
        weekStartDate: '2026-04-13',
      },
    }));
  });

  it('supports the health-record source and lets callers override the initial intent', () => {
    const sourceUi = getAIAssistantEntrySourceUi('health-record');

    expect(sourceUi.currentPage).toBe('health-record');
    expect(sourceUi.entryButtonLabel.length).toBeGreaterThan(0);

    expect(buildAIAssistantLaunchRequest('health-record', {
      suggestedInput: 'recall prompt',
      contextSummary: 'health recall',
      initialIntent: 'recall',
      activeDate: '2026-04-19',
      sourceState: {
        selectedDate: '2026-04-19',
        activeSection: 'sleep',
      },
    })).toEqual(expect.objectContaining({
      source: 'health-record',
      currentPage: 'health-record',
      initialIntent: 'recall',
      suggestedInput: 'recall prompt',
      contextSummary: 'health recall',
      activeDate: '2026-04-19',
      sourceState: {
        selectedDate: '2026-04-19',
        activeSection: 'sleep',
      },
    }));
  });

  it('keeps diet-record source metadata with clean user-facing entry label', () => {
    const sourceUi = getAIAssistantEntrySourceUi('diet-record');
    expect(sourceUi.currentPage).toBe('diet-record');
    expect(sourceUi.entryButtonLabel).toBe('AI 补记饮食 / 饮水');
    expect(sourceUi.entryButtonLabel).not.toContain('兼容');
  });
});
