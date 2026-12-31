import React from 'react';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import dayjs from 'dayjs';
import type { FocusLog } from '../../types';
import { buildFocusTodayStats, useFocusTodayStats } from './useFocusTodayStats';

const buildLog = (overrides: Partial<FocusLog> = {}): FocusLog => ({
  id: `log-${Math.random().toString(36).slice(2)}`,
  date: '2026-12-06',
  startTime: '09:00',
  endTime: '09:25',
  duration: 25,
  tag: '专注',
  ...overrides,
});

describe('buildFocusTodayStats', () => {
  it('从 focusLogs 派生今日分钟、今日次数与累计次数', () => {
    const stats = buildFocusTodayStats(
      [
        buildLog({ duration: 40 }),
        buildLog({ duration: 35, tag: '晨读' }),
        buildLog({ date: '2026-12-05', duration: 90 }),
      ],
      '2026-12-06',
    );
    expect(stats).toEqual({ totalCount: 3, todayCount: 2, todayMinutes: 75 });
  });

  it('忽略已删除、非有限值或时长为 0 的记录', () => {
    const stats = buildFocusTodayStats(
      [
        buildLog({ deletedAt: '2026-12-06T10:00:00.000Z', duration: 30 }),
        buildLog({ duration: 0 }),
        buildLog({ duration: Number.POSITIVE_INFINITY }),
        buildLog({ duration: Number.NaN }),
        buildLog({ duration: 20 }),
      ],
      '2026-12-06',
    );
    expect(stats).toEqual({ totalCount: 1, todayCount: 1, todayMinutes: 20 });
  });
});

describe('useFocusTodayStats', () => {
  it('hook 派生结果与纯函数一致', () => {
    const today = dayjs().format('YYYY-MM-DD');

    const Probe: React.FC = () => {
      const stats = useFocusTodayStats([buildLog({ date: today, duration: 55 })]);
      return (
        <div>
          <span data-testid="total">{stats.totalCount}</span>
          <span data-testid="count">{stats.todayCount}</span>
          <span data-testid="minutes">{stats.todayMinutes}</span>
        </div>
      );
    };

    const { getByTestId } = render(<Probe />);

    expect(getByTestId('total')).toHaveTextContent('1');
    expect(getByTestId('count')).toHaveTextContent('1');
    expect(getByTestId('minutes')).toHaveTextContent('55');
  });
});
