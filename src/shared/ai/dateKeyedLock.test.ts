import { describe, expect, it } from 'vitest';
import {
  COURSE_EXCEPTION_IDENTITY_ARG_KEYS,
  DATE_KEYED_ARG_KEYS,
  DATE_KEYED_ENTITY_COLLECTIONS,
  DATE_KEYED_TOOL_PREFIXES,
  EXTRA_PROTECTED_IDENTITY_ARG_KEYS,
  isDateKeyedArgLocked,
  isDateKeyedToolOrCollection,
} from './dateKeyedLock';

describe('dateKeyedLock (AI-118 / AI-054)', () => {
  it('locks all 7 date identity keys for date-keyed tool prefixes including reflectionLetter.*', () => {
    expect(DATE_KEYED_TOOL_PREFIXES).toContain('reflectionLetter.');
    expect(DATE_KEYED_ARG_KEYS.size).toBe(7);

    for (const prefix of ['journal.', 'sleep.', 'water.', 'weeklyReview.', 'reflectionLetter.']) {
      const tool = `${prefix}action`;
      expect(isDateKeyedToolOrCollection(tool)).toBe(true);
      for (const key of DATE_KEYED_ARG_KEYS) {
        expect(isDateKeyedArgLocked(tool, key), `${tool}.${key}`).toBe(true);
      }
      expect(isDateKeyedArgLocked(tool, 'title')).toBe(false);
    }
  });

  it('locks date identity keys via expectedVersions collection fallback', () => {
    for (const collection of DATE_KEYED_ENTITY_COLLECTIONS) {
      expect(isDateKeyedToolOrCollection('custom.tool', [{ collection }])).toBe(true);
      expect(isDateKeyedArgLocked('custom.tool', 'weekStart', [{ collection }])).toBe(true);
    }
    expect(isDateKeyedArgLocked('task.updateFields', 'planDate', [{ collection: 'tasks' }])).toBe(false);
    expect(isDateKeyedArgLocked('task.updateFields', 'date', [{ collection: 'tasks' }])).toBe(false);
  });

  it('locks original course slot keys on course.setException while keeping target reschedule fields editable', () => {
    expect(isDateKeyedToolOrCollection('course.setException')).toBe(true);
    for (const key of COURSE_EXCEPTION_IDENTITY_ARG_KEYS) {
      expect(isDateKeyedArgLocked('course.setException', key), key).toBe(true);
    }
    expect(isDateKeyedArgLocked('course.setException', 'newDate')).toBe(false);
    expect(isDateKeyedArgLocked('course.setException', 'newStartTime')).toBe(false);
    expect(isDateKeyedArgLocked('course.setException', 'newEndTime')).toBe(false);
    expect(isDateKeyedArgLocked('course.setException', 'newLocation')).toBe(false);
    expect(isDateKeyedArgLocked('course.upsert', 'name')).toBe(false);
  });

  it('locks occurrenceDate on taskOccurrence.upsert and exports extra identity keys', () => {
    expect(isDateKeyedArgLocked('taskOccurrence.upsert', 'date')).toBe(true);
    expect(isDateKeyedArgLocked('taskOccurrence.upsert', 'occurrenceDate')).toBe(true);
    for (const key of ['favoriteId', 'courseName', 'originalDate', 'occurrenceDate']) {
      expect(EXTRA_PROTECTED_IDENTITY_ARG_KEYS.has(key), key).toBe(true);
    }
  });

  it('TM-28: locks habitRecords collection, habitRecord.soft_delete, and habit.checkIn date args', () => {
    expect(DATE_KEYED_ENTITY_COLLECTIONS.has('habitRecords')).toBe(true);
    expect(isDateKeyedToolOrCollection('habitRecord.soft_delete')).toBe(true);
    expect(isDateKeyedToolOrCollection('habit.checkIn')).toBe(true);
    expect(isDateKeyedArgLocked('habitRecord.soft_delete', 'date')).toBe(true);
    expect(isDateKeyedArgLocked('habit.checkIn', 'date')).toBe(true);
    expect(isDateKeyedArgLocked('custom.habit_tool', 'date', [{ collection: 'habitRecords' }])).toBe(true);
    expect(isDateKeyedArgLocked('habitRecord.soft_delete', 'recordId')).toBe(false);
  });
});
