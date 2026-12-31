import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DB_UPDATED_EVENT } from '../../services/dbEvents';
import * as settingsSnapshotModule from '../../services/settingsSnapshot';
import type { AppSettings, ReflectionLetter } from '../../types';
import ReflectionLetterView from './ReflectionLetterView';

const createSampleLetter = (overrides: Partial<ReflectionLetter> = {}): ReflectionLetter => ({
  id: 'letter-1',
  weekStart: '2026-04-13',
  weekEnd: '2026-04-19',
  generatedAt: '2026-04-19T12:00:00.000Z',
  providerModel: 'gpt-4.1-mini',
  observations: [
    {
      dimension: 'task',
      text: '本周完成了大部分关键任务。',
      dataStatus: 'sufficient',
      evidence: ['完成 5/6 项任务'],
    },
    {
      dimension: 'sleep',
      text: '睡眠记录略少，仅供参考。',
      dataStatus: 'limited',
      evidence: [],
    },
  ],
  lastWeekReview: {
    lastLetterId: 'letter-0',
    actionTitle: '每天提前 15 分钟休息',
    taskStatus: 'partial',
    comment: '工作日执行较好，周末略有波动。',
  },
  aiOperationDigest: {
    weekStart: '2026-04-13',
    weekEnd: '2026-04-19',
    summary: '本周 AI 协助记录 2 次。',
    items: [
      {
        executedAt: '2026-04-15T09:00:00.000Z',
        commandLabel: '创建任务',
        resultSummary: '已创建「整理周报」',
        executor: 'auto',
        undone: true,
      },
    ],
  },
  suggestedAction: {
    title: '下周每天 23:30 前放下手机',
    note: '从 3 天开始尝试即可。',
    status: 'suggested',
  },
  encouragement: '稳步前进就很棒了。',
  privacyLevel: 'S1-local',
  derivedFrom: ['tasks', 'sleepRecords'],
  createdAt: '2026-04-19T12:00:00.000Z',
  updatedAt: '2026-04-19T12:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('ReflectionLetterView and WeeklyReflectionScene tokens', () => {
  it('renders body sections with DSTag and semantic HTML instead of AntD Tag/Typography', () => {
    const { container } = render(
      <ReflectionLetterView
        letter={createSampleLetter()}
        onOpenActionModal={vi.fn()}
        onUndoAction={vi.fn()}
      />,
    );

    expect(screen.getByText('本周观察')).toHaveClass('weekly-reflection-section-title');
    expect(screen.getByText('上周行动回顾')).toHaveClass('weekly-reflection-section-title');
    expect(screen.getByText('AI 操作周记')).toHaveClass('weekly-reflection-section-title');
    expect(screen.getByTestId('weekly-reflection-observation-0-status')).toHaveClass('lm-ds-tag', 'lm-ds-tag--blue');
    expect(screen.getByTestId('weekly-reflection-observation-1-status')).toHaveClass('lm-ds-tag', 'lm-ds-tag--yellow');
    expect(screen.getByTestId('weekly-reflection-digest-item-0-undone')).toHaveClass('lm-ds-tag', 'lm-ds-tag--grey');
    expect(screen.getByText(/来自本机 AI 执行记录/)).toHaveClass('weekly-reflection-footnote-copy');

    expect(container.querySelector('.ant-tag')).toBeNull();
    expect(container.querySelector('.ant-typography')).toBeNull();
  });

  it('migrates WeeklyReflectionScene.css to paper tokens and adds inspector/tabular-nums polish', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const weeklyReflectionCss = readFileSync('src/components/reflection-letter/WeeklyReflectionScene.css', 'utf8');
    expect(weeklyReflectionCss).toContain('var(--lm-paper-surface)');
    expect(weeklyReflectionCss).toContain('var(--lm-paper-surface-subtle)');
    expect(weeklyReflectionCss).toContain('var(--lm-paper-line)');
    expect(weeklyReflectionCss).toContain('var(--lm-paper-text)');
    expect(weeklyReflectionCss).toContain('var(--lm-paper-text-secondary)');
    expect(weeklyReflectionCss).toContain('var(--lm-paper-accent-strong)');
    expect(weeklyReflectionCss).toContain('var(--lm-paper-accent-soft)');
    expect(weeklyReflectionCss).toContain('var(--lm-paper-accent-line)');
    expect(weeklyReflectionCss).toContain('var(--lm-paper-shadow-card)');
    expect(weeklyReflectionCss).toMatch(/\.ai-inspector-letter[\s\S]*padding:\s*14px/);
    expect(weeklyReflectionCss).toMatch(/\.ai-inspector-letter[\s\S]*box-shadow:\s*none/);
    expect(weeklyReflectionCss).toMatch(/\.weekly-reflection-preview-list[\s\S]*font-variant-numeric:\s*tabular-nums/);

    expect(weeklyReflectionCss).not.toContain('#33422f');
    expect(weeklyReflectionCss).not.toContain('#206236');
    expect(weeklyReflectionCss).not.toContain('#55694c');
    expect(weeklyReflectionCss).not.toContain('rgba(255, 254, 249');
  });

  it('CAL-04: formats generatedAt in local date instead of slicing UTC ISO prefix', () => {
    const localMorningIso = new Date(2026, 2, 16, 7, 30, 0).toISOString();
    render(
      <ReflectionLetterView
        letter={createSampleLetter({ generatedAt: localMorningIso })}
        onOpenActionModal={vi.fn()}
        onUndoAction={vi.fn()}
      />,
    );

    expect(screen.getByText(/2026-03-16/)).toBeInTheDocument();
  });

  it('CAL-4: only renders rewrittenTitle when suggestedAction.status is rewritten', () => {
    const { rerender } = render(
      <ReflectionLetterView
        letter={createSampleLetter({
          suggestedAction: {
            title: '每天 23:00 前放下手机',
            rewrittenTitle: '已废弃的改写版本',
            status: 'confirmed',
            confirmedTaskId: 'task-1',
          },
        })}
        onOpenActionModal={vi.fn()}
        onUndoAction={vi.fn()}
      />,
    );

    expect(screen.getByText('每天 23:00 前放下手机')).toBeInTheDocument();
    expect(screen.queryByText('已废弃的改写版本')).not.toBeInTheDocument();

    rerender(
      <ReflectionLetterView
        letter={createSampleLetter({
          suggestedAction: {
            title: '每天 23:00 前放下手机',
            rewrittenTitle: '已废弃的改写版本',
            status: 'suggested',
          },
        })}
        onOpenActionModal={vi.fn()}
        onUndoAction={vi.fn()}
      />,
    );

    expect(screen.getByText('每天 23:00 前放下手机')).toBeInTheDocument();
    expect(screen.getByText('将创建任务：每天 23:00 前放下手机')).toBeInTheDocument();
    expect(screen.queryByText(/已废弃的改写版本/)).not.toBeInTheDocument();

    rerender(
      <ReflectionLetterView
        letter={createSampleLetter({
          suggestedAction: {
            title: '每天 23:00 前放下手机',
            rewrittenTitle: '每天 23:30 关电脑',
            status: 'rewritten',
            confirmedTaskId: 'task-2',
          },
        })}
        onOpenActionModal={vi.fn()}
        onUndoAction={vi.fn()}
      />,
    );

    expect(screen.getByText('每天 23:30 关电脑')).toBeInTheDocument();
  });

  describe('dayStartHour logical date boundary', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('T14-11: renders plan date label using configured dayStartHour across early-morning hours', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 3, 21, 1, 30, 0));

      render(
        <ReflectionLetterView
          letter={createSampleLetter({
            weekEnd: '',
            suggestedAction: {
              title: '每天提前 15 分钟休息',
              status: 'suggested',
            },
          })}
          dayStartHour={5}
          onOpenActionModal={vi.fn()}
          onUndoAction={vi.fn()}
        />,
      );

      expect(screen.getByText(/计划日期 2026-04-21/)).toBeInTheDocument();
    });

    it('ignores stale out-of-order readSettingsSnapshot responses when syncing dayStartHour', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 3, 21, 1, 30, 0));

      let resolveFirst!: (val: AppSettings) => void;
      let resolveSecond!: (val: AppSettings) => void;
      const readSpy = vi.spyOn(settingsSnapshotModule, 'readSettingsSnapshot')
        .mockImplementationOnce(() => new Promise<AppSettings>((resolve) => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise<AppSettings>((resolve) => { resolveSecond = resolve; }));

      try {
        render(
          <ReflectionLetterView
            letter={createSampleLetter({
              weekEnd: '',
              suggestedAction: {
                title: '每天提前 15 分钟休息',
                status: 'suggested',
              },
            })}
            onOpenActionModal={vi.fn()}
            onUndoAction={vi.fn()}
          />,
        );

        // Trigger a newer settings sync before the initial read resolves
        act(() => {
          window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'settings' } }));
        });

        await act(async () => {
          resolveSecond({ schedule: { dayStartHour: 5, startOfWeek: 1 } } as AppSettings);
          await Promise.resolve();
        });
        expect(screen.getByText(/计划日期 2026-04-21/)).toBeInTheDocument();

        // Now resolve the older first request with dayStartHour: 0 -> must be ignored!
        await act(async () => {
          resolveFirst({ schedule: { dayStartHour: 0, startOfWeek: 1 } } as AppSettings);
          await Promise.resolve();
        });
        expect(screen.getByText(/计划日期 2026-04-21/)).toBeInTheDocument();
      } finally {
        readSpy.mockRestore();
      }
    });
  });
});
