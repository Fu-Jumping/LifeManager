import '@testing-library/jest-dom';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DailySummary from './DailySummary';
import { mergeSettings } from '../shared/settings';
import type { DBData } from '../types';

const buildMinimalDb = (): DBData => {
  const today = dayjs().format('YYYY-MM-DD');
  return {
    tasks: [],
    taskOccurrences: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    progressRecords: [],
    countdowns: [],
    journals: {
      [today]: {
        date: today,
        lifeLog: '',
        showInLibrary: true,
        updatedAt: `${today}T08:00:00+08:00`,
      },
    },
    dailyStats: [],
    courses: [],
    courseExceptions: [],
    semesters: [],
    weeklyReviews: [],
    sleepRecords: [],
    dietRecords: [],
    dietFavorites: [],
    waterRecords: [],
    aiChatSessions: [],
    aiChatMessages: [],
    aiActionProposals: [],
    aiActionExecutions: [],
    aiAssistantProfiles: [],
    aiExternalToolConfigs: [],
    settings: mergeSettings(),
  };
};

let currentDb = buildMinimalDb();

vi.mock('../components/TomorrowPlanningModal', () => ({
  default: ({ visible, onCancel }: { visible: boolean; onCancel: () => void }) => (
    visible ? (
      <div data-testid="tomorrow-planning-modal">
        <button
          type="button"
          data-testid="tomorrow-planning-modal-close"
          onClick={onCancel}
        >
          关闭明日计划
        </button>
      </div>
    ) : null
  ),
}));

vi.mock('../hooks/useAphorism', () => ({
  useDailyQuote: () => '记录今天',
}));

const renderDailySummary = () => render(
  <AntdApp>
    <DailySummary />
  </AntdApp>,
);

describe('DailySummary tomorrow plan entry', () => {
  beforeEach(() => {
    currentDb = buildMinimalDb();
    window.electronAPI = {
      dbRead: vi.fn(async () => currentDb),
      dbUpdate: vi.fn(async () => true),
    } as unknown as typeof window.electronAPI;
  });

  afterEach(() => {
    cleanup();
  });

  it('opens the existing planning modal from the home goals card', async () => {
    renderDailySummary();

    const entry = await screen.findByTestId('home-goals-tomorrow-plan');
    expect(entry).toHaveAttribute('aria-label', '打开明日计划');
    expect(screen.queryByTestId('tomorrow-planning-modal')).not.toBeInTheDocument();

    fireEvent.click(entry);

    expect(await screen.findByTestId('tomorrow-planning-modal')).toBeInTheDocument();
  });

  it('closes the planning modal and returns to the home goals card', async () => {
    renderDailySummary();

    fireEvent.click(await screen.findByTestId('home-goals-tomorrow-plan'));
    fireEvent.click(await screen.findByTestId('tomorrow-planning-modal-close'));

    await waitFor(() => {
      expect(screen.queryByTestId('tomorrow-planning-modal')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('home-goals-tomorrow-plan')).toBeInTheDocument();
  });
});
