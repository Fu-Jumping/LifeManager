import { describe, expect, it } from 'vitest';
import {
  AI_QUICK_TASK_MODES,
  COMPOSER_TOOLS_QUICK_MODES,
  WELCOME_QUICK_TASK_MODES,
  filterQuickTaskModes,
  getQuickTaskModeById,
  getQuickTaskModeByLabel,
  toChatMessageQuickMode,
} from './quickTaskModes';

describe('quickTaskModes', () => {
  it('defines 8 unique modes with 4 welcome/tools core modes and valid empty-send flags', () => {
    expect(AI_QUICK_TASK_MODES).toHaveLength(8);
    expect(new Set(AI_QUICK_TASK_MODES.map((m) => m.id)).size).toBe(8);
    expect(WELCOME_QUICK_TASK_MODES.map((m) => m.id)).toEqual([
      'weekly-reflection',
      'academic-coaching',
      'quick-capture',
      'local-recall',
    ]);
    expect(COMPOSER_TOOLS_QUICK_MODES).toBe(WELCOME_QUICK_TASK_MODES);

    for (const mode of AI_QUICK_TASK_MODES) {
      if (mode.allowEmptySend) {
        expect(mode.defaultPrompt?.trim().length).toBeGreaterThan(0);
      }
      expect(mode.placeholder.trim().length).toBeGreaterThan(0);
      expect(mode.skillName.trim().length).toBeGreaterThan(0);
    }
  });

  it('supports id/label lookup, slash filtering, and snapshot serialization', () => {
    const weekly = getQuickTaskModeById('weekly-reflection');
    expect(weekly).not.toBeNull();
    expect(getQuickTaskModeByLabel('本周复盘')).toBe(weekly);
    expect(getQuickTaskModeById('unknown-mode')).toBeNull();
    expect(getQuickTaskModeByLabel('')).toBeNull();

    expect(filterQuickTaskModes('/').length).toBe(8);
    expect(filterQuickTaskModes('/排期').map((m) => m.id)).toEqual(['energy-planning']);
    expect(filterQuickTaskModes('/日结').map((m) => m.id)).toEqual(['daily-checkin']);
    expect(filterQuickTaskModes('/不存在').length).toBe(0);

    expect(toChatMessageQuickMode(weekly!)).toEqual({
      id: 'weekly-reflection',
      label: '本周复盘',
      skillName: 'periodic-reflection',
    });
  });
});
