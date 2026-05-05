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

  it('supports the diet-record source and lets callers override the initial intent', () => {
    const sourceUi = getAIAssistantEntrySourceUi('diet-record');

    expect(sourceUi.currentPage).toBe('diet-record');
    expect(sourceUi.entryButtonLabel.length).toBeGreaterThan(0);

    expect(buildAIAssistantLaunchRequest('diet-record', {
      suggestedInput: 'recall prompt',
      contextSummary: 'health recall',
      initialIntent: 'recall',
      activeDate: '2026-04-19',
      sourceState: {
        selectedDate: '2026-04-19',
      },
    })).toEqual(expect.objectContaining({
      source: 'diet-record',
      currentPage: 'diet-record',
      initialIntent: 'recall',
      suggestedInput: 'recall prompt',
      contextSummary: 'health recall',
      activeDate: '2026-04-19',
      sourceState: {
        selectedDate: '2026-04-19',
      },
    }));
  });
});
