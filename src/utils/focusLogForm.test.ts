import { describe, expect, it } from 'vitest';
import dayjs from 'dayjs';
import { buildFocusLogDraftFromForm, findFocusLogConflicts, isFocusLogDraftInFuture } from './focusLogForm';

describe('focusLogForm', () => {
  it('treats the selected date as the end date when only endTime is provided', () => {
    const draft = buildFocusLogDraftFromForm({
      date: '2026-03-20',
      endTime: '00:10',
      duration: 20,
      tag: 'Late Focus',
    });

    expect(draft).toMatchObject({
      date: '2026-03-19',
      startTime: '23:50',
      endTime: '00:10',
      duration: 20,
      tag: 'Late Focus',
    });
  });

  it('detects conflicts on the next-day slice for a cross-midnight draft', () => {
    const draft = buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '23:50',
      endTime: '00:10',
      duration: 20,
      tag: 'Night Study',
    });

    const conflicts = findFocusLogConflicts(draft, [
      {
        id: 'existing-1',
        date: '2026-03-20',
        startTime: '00:05',
        endTime: '00:20',
        duration: 15,
        tag: 'After Midnight',
      },
    ]);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      id: 'existing-1',
      date: '2026-03-20',
      startTime: '00:05',
      endTime: '00:20',
    });
  });

  it('flags a cross-midnight draft as future when its true end datetime is after now', () => {
    const draft = buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '23:50',
      duration: 30,
      tag: 'Future Slice',
    });

    expect(isFocusLogDraftInFuture(draft, dayjs('2026-03-19T23:55:00'))).toBe(true);
    expect(isFocusLogDraftInFuture(draft, dayjs('2026-03-20T00:30:00'))).toBe(false);
  });
});
