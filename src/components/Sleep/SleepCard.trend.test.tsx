import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import SleepCard from './SleepCard';

describe('SleepCard trend hint', () => {
  it('shows local 7-day trend hint when enough active records exist', () => {
    render(
      <SleepCard
        currentDate="2026-04-19"
        onDataChange={vi.fn()}
        sleepData={[
          {
            id: 'sleep-1',
            date: '2026-04-19',
            bedTime: '01:40',
            wakeTime: '07:40',
            duration: 360,
            quality: 2,
            tags: [],
            createdAt: '2026-04-19T00:00:00.000Z',
            updatedAt: '2026-04-19T00:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'sleep-2',
            date: '2026-04-18',
            bedTime: '00:20',
            wakeTime: '07:50',
            duration: 450,
            quality: 4,
            tags: [],
            createdAt: '2026-04-18T00:00:00.000Z',
            updatedAt: '2026-04-18T00:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'sleep-3',
            date: '2026-04-17',
            bedTime: '01:00',
            wakeTime: '07:20',
            duration: 370,
            quality: 3,
            tags: [],
            createdAt: '2026-04-17T00:00:00.000Z',
            updatedAt: '2026-04-17T00:00:00.000Z',
            deletedAt: null,
          },
        ]}
      />,
    );

    expect(screen.getByTestId('sleep-trend-hint')).toBeInTheDocument();
    expect(screen.getByText('近 7 天趋势')).toBeInTheDocument();
    expect(screen.getByText(/记录天数 3 天/)).toBeInTheDocument();
    expect(screen.getByText(/平均睡眠时长/)).toBeInTheDocument();
    expect(screen.getByText(/平均质量/)).toBeInTheDocument();
    // 晚睡谓词已统一为「凌晨 0 点后入睡」（00:00–04:59）：01:40/00:20/01:00 三条全部计入。
    expect(screen.getByText(/凌晨 0 点后入睡 3 天/)).toBeInTheDocument();
    expect(screen.getByText(/少于 7 小时 2 天/)).toBeInTheDocument();
  });

  it('does not show trend hint when records are insufficient', () => {
    render(
      <SleepCard
        currentDate="2026-04-19"
        onDataChange={vi.fn()}
        sleepData={[
          {
            id: 'sleep-1',
            date: '2026-04-19',
            bedTime: '01:40',
            wakeTime: '07:40',
            duration: 360,
            quality: 2,
            tags: [],
            createdAt: '2026-04-19T00:00:00.000Z',
            updatedAt: '2026-04-19T00:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'sleep-2',
            date: '2026-04-18',
            bedTime: '00:20',
            wakeTime: '07:50',
            duration: 450,
            quality: 4,
            tags: [],
            createdAt: '2026-04-18T00:00:00.000Z',
            updatedAt: '2026-04-18T00:00:00.000Z',
            deletedAt: null,
          },
        ]}
      />,
    );

    expect(screen.queryByTestId('sleep-trend-hint')).not.toBeInTheDocument();
  });

  it('ignores deleted records when calculating trend hint', () => {
    render(
      <SleepCard
        currentDate="2026-04-19"
        onDataChange={vi.fn()}
        sleepData={[
          {
            id: 'sleep-1',
            date: '2026-04-19',
            bedTime: '00:30',
            wakeTime: '07:30',
            duration: 420,
            quality: 4,
            tags: [],
            createdAt: '2026-04-19T00:00:00.000Z',
            updatedAt: '2026-04-19T00:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'sleep-2',
            date: '2026-04-18',
            bedTime: '00:40',
            wakeTime: '07:40',
            duration: 420,
            quality: 4,
            tags: [],
            createdAt: '2026-04-18T00:00:00.000Z',
            updatedAt: '2026-04-18T00:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'sleep-3',
            date: '2026-04-17',
            bedTime: '00:50',
            wakeTime: '07:50',
            duration: 420,
            quality: 4,
            tags: [],
            createdAt: '2026-04-17T00:00:00.000Z',
            updatedAt: '2026-04-17T00:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'sleep-deleted',
            date: '2026-04-16',
            bedTime: '02:30',
            wakeTime: '05:10',
            duration: 160,
            quality: 1,
            tags: [],
            createdAt: '2026-04-16T00:00:00.000Z',
            updatedAt: '2026-04-16T00:00:00.000Z',
            deletedAt: '2026-04-16T01:00:00.000Z',
          },
        ]}
      />,
    );

    expect(screen.getByTestId('sleep-trend-hint')).toBeInTheDocument();
    expect(screen.getByText(/少于 7 小时 0 天/)).toBeInTheDocument();
    // 活跃的 00:30/00:40/00:50 均计入「凌晨 0 点后入睡」；已删除的 02:30 不得计入。
    expect(screen.getByText(/凌晨 0 点后入睡 3 天/)).toBeInTheDocument();
  });

  it('renders a placeholder instead of 0h 0m when the trend has no valid duration average', () => {
    render(
      <SleepCard
        currentDate="2026-04-19"
        onDataChange={vi.fn()}
        sleepData={[
          {
            id: 'sleep-1',
            date: '2026-04-19',
            bedTime: '01:20',
            wakeTime: '07:20',
            duration: Number.NaN,
            quality: 3,
            tags: [],
            createdAt: '2026-04-19T00:00:00.000Z',
            updatedAt: '2026-04-19T00:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'sleep-2',
            date: '2026-04-18',
            bedTime: '01:10',
            wakeTime: '07:10',
            duration: Number.NaN,
            quality: 4,
            tags: [],
            createdAt: '2026-04-18T00:00:00.000Z',
            updatedAt: '2026-04-18T00:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'sleep-3',
            date: '2026-04-17',
            bedTime: '00:50',
            wakeTime: '07:00',
            duration: Number.NaN,
            quality: 2,
            tags: [],
            createdAt: '2026-04-17T00:00:00.000Z',
            updatedAt: '2026-04-17T00:00:00.000Z',
            deletedAt: null,
          },
        ]}
      />,
    );

    expect(screen.getByTestId('sleep-trend-hint')).toBeInTheDocument();
    expect(screen.getByText(/平均睡眠时长 -/)).toBeInTheDocument();
  });
});
