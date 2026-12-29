import { describe, expect, it } from 'vitest';
import {
  AI_QUICK_TASK_MODES,
  COMPOSER_TOOLS_QUICK_MODES,
  WELCOME_QUICK_TASK_MODES,
  filterQuickTaskModes,
  getQuickTaskModeById,
  getQuickTaskModeByLabel,
  getTimeAwareWelcomeConfig,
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

    const canonicalSkills = new Set([
      'capture-and-triage',
      'planning-and-study',
      'reflection-and-insights',
      'notes-knowledge-curator',
      'local-recall',
      'emotional-support',
    ]);

    for (const mode of AI_QUICK_TASK_MODES) {
      if (mode.allowEmptySend) {
        expect(mode.defaultPrompt?.trim().length).toBeGreaterThan(0);
      }
      expect(mode.placeholder.trim().length).toBeGreaterThan(0);
      expect(canonicalSkills.has(mode.skillName)).toBe(true);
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
      skillName: 'reflection-and-insights',
    });
    expect(getQuickTaskModeById('academic-coaching')?.skillName).toBe('planning-and-study');
    expect(getQuickTaskModeById('quick-capture')?.skillName).toBe('capture-and-triage');
    expect(getQuickTaskModeById('local-recall')?.skillName).toBe('local-recall');
    expect(getQuickTaskModeById('energy-planning')?.skillName).toBe('planning-and-study');
    expect(getQuickTaskModeById('daily-checkin')?.skillName).toBe('capture-and-triage');
    expect(getQuickTaskModeById('notes-curator')?.skillName).toBe('notes-knowledge-curator');
    expect(getQuickTaskModeById('long-text-capture')?.skillName).toBe('capture-and-triage');
  });

  it('TM-84: computes weekend welcome modes using logical day (dayStartHour)', () => {
    // 2026-12-26 是周六凌晨 02:00：按 dayStartHour=4 仍属周五（工作日），按默认 0 则为周六（周末）
    const satEarlyMorning = new Date(2026, 11, 26, 2, 0, 0);
    expect(getTimeAwareWelcomeConfig(satEarlyMorning, 0).modes.map((m) => m.id)).toEqual([
      'weekly-reflection',
      'daily-checkin',
      'quick-capture',
      'local-recall',
    ]);
    expect(getTimeAwareWelcomeConfig(satEarlyMorning, 4).modes.map((m) => m.id)).toEqual([
      'daily-checkin',
      'weekly-reflection',
      'local-recall',
      'quick-capture',
    ]);

    // 2026-12-28 是周一凌晨 02:00：按 dayStartHour=4 仍属周日（周末）
    const monEarlyMorning = new Date(2026, 11, 28, 2, 0, 0);
    expect(getTimeAwareWelcomeConfig(monEarlyMorning, 4).modes.map((m) => m.id)).toEqual([
      'weekly-reflection',
      'daily-checkin',
      'quick-capture',
      'local-recall',
    ]);
    expect(getTimeAwareWelcomeConfig(monEarlyMorning).modes.map((m) => m.id)).toEqual([
      'daily-checkin',
      'weekly-reflection',
      'local-recall',
      'quick-capture',
    ]);
  });
});
