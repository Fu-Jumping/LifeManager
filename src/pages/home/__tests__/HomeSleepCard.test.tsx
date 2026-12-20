import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import HomeSleepCard from '../HomeSleepCard';
import { buildHomeDuration } from '../homeModel';
import type { HomeSleepView } from '../homeModel';

const buildSleepView = (overrides: Partial<HomeSleepView> = {}): HomeSleepView => ({
  record: {
    id: 'sleep-1',
    date: '2026-03-18',
    bedTime: '23:30',
    wakeTime: '07:00',
    duration: 450,
    quality: 4,
    tags: [],
    createdAt: '2026-03-18T07:00:00.000Z',
    updatedAt: '2026-03-18T07:00:00.000Z',
  },
  duration: buildHomeDuration(450),
  rangeLabel: '23:30-07:00',
  bedTime: '23:30',
  wakeTime: '07:00',
  qualityLabel: '较好',
  qualityTone: 'good',
  showQualitySmiley: false,
  yesterdayDeltaMinutes: null,
  weekAverageMinutes: 450,
  weekAverageDuration: buildHomeDuration(450),
  warning: null,
  ...overrides,
});

describe('HomeSleepCard', () => {
  it('hides trend arrow and shows "昨天无记录" when yesterdayDeltaMinutes is null', () => {
    const { container } = render(
      <HomeSleepCard view={buildSleepView({ yesterdayDeltaMinutes: null })} onOpenHealth={vi.fn()} />,
    );

    expect(container.querySelector('.lm-home-sleep__trend')).toBeNull();
    expect(screen.getByText('昨天无记录')).toBeInTheDocument();
    expect(screen.queryByText(/比昨天多睡/)).not.toBeInTheDocument();
  });

  it('hides trend arrow and shows "与昨天持平" when yesterdayDeltaMinutes is 0', () => {
    const { container } = render(
      <HomeSleepCard view={buildSleepView({ yesterdayDeltaMinutes: 0 })} onOpenHealth={vi.fn()} />,
    );

    expect(container.querySelector('.lm-home-sleep__trend')).toBeNull();
    expect(screen.getByText('与昨天持平')).toBeInTheDocument();
  });

  it('shows trend arrow and sleep delta when yesterdayDeltaMinutes is non-zero', () => {
    const { container } = render(
      <HomeSleepCard view={buildSleepView({ yesterdayDeltaMinutes: -30 })} onOpenHealth={vi.fn()} />,
    );

    expect(container.querySelector('.lm-home-sleep__trend')).not.toBeNull();
    const firstCompareCell = container.querySelector('.lm-home-sleep__compare-cell') as HTMLElement;
    expect(within(firstCompareCell).getByText('比昨天少睡')).toBeInTheDocument();
    expect(within(firstCompareCell).getByText('30')).toBeInTheDocument();
  });

  it('compares sleep duration against weekAverageMinutes for the week trend icon', () => {
    const baseRecord = buildSleepView().record!;
    const { container, rerender } = render(
      <HomeSleepCard
        view={buildSleepView({
          record: { ...baseRecord, duration: 480 },
          duration: buildHomeDuration(480),
          weekAverageMinutes: 450,
          weekAverageDuration: buildHomeDuration(450),
        })}
        onOpenHealth={vi.fn()}
      />,
    );
    expect(container.querySelector('.lm-home-sleep__week-trend')).not.toBeNull();

    rerender(
      <HomeSleepCard
        view={buildSleepView({
          record: { ...baseRecord, duration: 450 },
          duration: buildHomeDuration(450),
          weekAverageMinutes: 450,
          weekAverageDuration: buildHomeDuration(450),
        })}
        onOpenHealth={vi.fn()}
      />,
    );
    expect(container.querySelector('.lm-home-sleep__week-trend')).toBeNull();
  });

  it('D-02: labels the rolling 7-day sleep average as 近 7 天平均', () => {
    render(<HomeSleepCard view={buildSleepView()} onOpenHealth={vi.fn()} />);

    expect(screen.getByText('近 7 天平均')).toBeInTheDocument();
    expect(screen.queryByText('本周平均')).not.toBeInTheDocument();
  });
});
