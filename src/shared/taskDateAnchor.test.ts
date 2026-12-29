import { describe, expect, it } from 'vitest';
import { resolveTaskDateBounds } from './taskDateAnchor';

describe('resolveTaskDateBounds', () => {
  it('strictly ignores residual endDate when dateMode is single', () => {
    expect(
      resolveTaskDateBounds({
        dateMode: 'single',
        planDate: '2026-04-10',
        startDate: '2026-04-08',
        endDate: '2026-04-20',
      }),
    ).toEqual({
      mode: 'single',
      singleDate: '2026-04-08',
      startDate: '2026-04-08',
    });

    expect(
      resolveTaskDateBounds({
        dateMode: 'single',
        planDate: '2026-04-10',
        endDate: '2026-04-20',
      }),
    ).toEqual({
      mode: 'single',
      singleDate: '2026-04-10',
      startDate: '2026-04-10',
    });

    expect(
      resolveTaskDateBounds({
        dateMode: 'single',
        startDate: '2026-04-11',
        endDate: '2026-04-25',
      }),
    ).toEqual({
      mode: 'single',
      singleDate: '2026-04-11',
      startDate: '2026-04-11',
    });

    expect(
      resolveTaskDateBounds({
        dateMode: 'single',
        endDate: '2026-04-15',
      }),
    ).toEqual({
      mode: 'single',
      singleDate: '2026-04-15',
      startDate: '2026-04-15',
    });
  });

  it('sorts [min, max] bounds for range tasks and implicit dual-endpoint tasks', () => {
    expect(
      resolveTaskDateBounds({
        dateMode: 'range',
        startDate: '2026-04-20',
        endDate: '2026-04-10',
      }),
    ).toEqual({
      mode: 'range',
      startDate: '2026-04-10',
      endDate: '2026-04-20',
    });

    expect(
      resolveTaskDateBounds({
        startDate: '2026-05-05',
        endDate: '2026-05-01',
      }),
    ).toEqual({
      mode: 'range',
      startDate: '2026-05-01',
      endDate: '2026-05-05',
    });

    expect(
      resolveTaskDateBounds({
        startDate: '2026-05-05',
        endDate: '2026-05-05',
      }),
    ).toEqual({
      mode: 'single',
      singleDate: '2026-05-05',
      startDate: '2026-05-05',
    });
  });

  it('handles progress, recurring, and empty/invalid date inputs cleanly', () => {
    expect(
      resolveTaskDateBounds({
        dateMode: 'progress',
        startDate: '2026-04-01',
      }),
    ).toEqual({
      mode: 'progress',
      startDate: '2026-04-01',
    });

    expect(
      resolveTaskDateBounds({
        dateMode: 'recurring',
        startDate: '2026-04-01',
        recurringRule: { frequency: 'daily', interval: 1, until: '2026-04-30' },
      }),
    ).toEqual({
      mode: 'recurring',
      startDate: '2026-04-01',
      endDate: '2026-04-30',
    });

    expect(
      resolveTaskDateBounds({
        dateMode: 'single',
        planDate: '2026-02-30',
        endDate: 'invalid',
      }),
    ).toEqual({
      mode: 'none',
    });
  });
});
