import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import DailySummary from './DailySummary';
import { addFocusSession } from '../commands/focus';
import { getDB } from '../services/db';

vi.mock('../commands/focus', () => ({
  addFocusSession: vi.fn(),
}));

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

const renderDailySummary = () =>
  render(
    <AntdApp>
      <DailySummary />
    </AntdApp>,
  );

describe('DailySummary Supplementary Button', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getDB as any).mockResolvedValue({
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
    });
  });

  it('renders the supplementary record button', async () => {
    renderDailySummary();
    const button = await screen.findByRole('button', { name: /\u8865\u5f55/ });
    expect(button).toBeInTheDocument();
  });

  it('shows both task and habit association selectors in the supplementary modal', async () => {
    renderDailySummary();
    fireEvent.click(await screen.findByRole('button', { name: /\u8865\u5f55/ }));

    const modal = await screen.findByRole('dialog', undefined, { timeout: 5000 });
    expect(within(modal).getByTestId('supplementary-task-select')).toBeInTheDocument();
    expect(within(modal).getByTestId('supplementary-habit-select')).toBeInTheDocument();
  });

  it('validates that at least one time field is required', async () => {
    renderDailySummary();

    fireEvent.click(await screen.findByRole('button', { name: /\u8865\u5f55/ }));

    const modal = await screen.findByRole('dialog', undefined, { timeout: 5000 });
    const submitButton = within(modal).getByRole('button', { name: /\u786e\u5b9a|ok/i });

    fireEvent.click(submitButton);

    await waitFor(
      () => {
        const errors = screen.getAllByText(
          '\u5f00\u59cb\u65f6\u95f4\u548c\u7ed3\u675f\u65f6\u95f4\u81f3\u5c11\u586b\u5199\u4e00\u4e2a',
        );
        expect(errors.length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );

    expect(addFocusSession).not.toHaveBeenCalled();
  });
});
