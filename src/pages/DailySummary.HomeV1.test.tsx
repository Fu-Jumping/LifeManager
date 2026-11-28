import '@testing-library/jest-dom';
import type React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';

import DailySummary from './DailySummary';
import { buildHomeV1FixtureDb } from '../test/homeV1Fixture';

const upsertEntryMock = vi.fn();
const updateDbMock = vi.fn();
const RealDate = Date;
let currentDb = buildHomeV1FixtureDb();

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(async () => currentDb),
  updateDB: (...args: unknown[]) => updateDbMock(...args),
}));

vi.mock('../services/journalLibrary', () => ({
  getJournalLibraryAPI: () => ({
    readDir: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    search: vi.fn(),
    getRoot: vi.fn(),
    openRoot: vi.fn(),
    openPath: vi.fn(),
    reveal: vi.fn(),
    upsertEntry: upsertEntryMock,
  }),
}));

vi.mock('../hooks/useAphorism', () => ({
  useDailyQuote: () => '你的汗水，是成功的阶梯。',
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
    placeholder,
  }: {
    value: string;
    onChange: (value?: string) => void;
    placeholder?: string;
  }) => (
    <textarea
      aria-label="今日记录编辑器"
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

vi.mock('../components/greenhouse-modal', () => ({
  GreenhouseModal: ({
    open,
    children,
    footer,
    onClose,
    dataTestId,
    title,
  }: {
    open?: boolean;
    children?: React.ReactNode;
    footer?: React.ReactNode;
    onClose?: () => void;
    dataTestId?: string;
    title?: React.ReactNode;
  }) => (
    open ? (
      <div data-testid={dataTestId || 'mock-greenhouse-modal'}>
        <div>{title}</div>
        <button type="button" aria-label="关闭弹窗" onClick={onClose}>关闭</button>
        {children}
        <div>{footer}</div>
      </div>
    ) : null
  ),
  greenhouseModalFloatingPanelClassNames: { tooltip: '' },
}));

vi.mock('../components/DailySummaryExport', () => ({
  default: () => <div data-testid="daily-summary-export" />,
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

const today = () => dayjs().format('YYYY-MM-DD');
const yesterday = () => dayjs().subtract(1, 'day').format('YYYY-MM-DD');

const renderHome = () => render(
  <AntdApp>
    <DailySummary layout="home" />
  </AntdApp>,
);

const getEditor = async () => screen.findByRole('textbox', { name: '今日记录编辑器' });

const openDatePicker = async () => {
  fireEvent.click(screen.getByTestId('home-summary-date-button'));
  await screen.findByTestId('home-summary-date-popover');
};

describe('DailySummary home v1 layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('sidebarCollapsed', 'false');

    const fixed = new RealDate(2026, 2, 18, 12, 0, 0);
    class MockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) {
          return fixed;
        }
        return new RealDate(...args);
      }

      static now() {
        return fixed.getTime();
      }
    }
    globalThis.Date = MockDate as unknown as DateConstructor;
    currentDb = buildHomeV1FixtureDb();

    upsertEntryMock.mockImplementation(async ({ date, lifeLog }: { date: string; lifeLog: string }) => {
      currentDb.journals[date] = {
        ...(currentDb.journals[date] ?? { date }),
        date,
        lifeLog,
        updatedAt: `${date}T13:00:00+08:00`,
      };
      return {
        success: true,
        journal: currentDb.journals[date],
        journals: currentDb.journals,
        filePath: '',
      };
    });
  });

  afterEach(() => {
    cleanup();
    globalThis.Date = RealDate;
  });

  it('renders the hero and all six cards', async () => {
    renderHome();
    await screen.findByTestId('home-summary-page');

    expect(screen.getByTestId('home-sleep-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-goals-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-diet-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-habits-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-focus-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-journal-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-summary-page')).toHaveAttribute('data-column-count', '3');
    expect(screen.getByTestId('home-summary-metrics')).toHaveTextContent('专注时长');
    expect(screen.getByTestId('home-summary-metrics')).toHaveTextContent('完成计划');
  });

  it('edits the journal inline, debounces the save and keeps content across date switches', async () => {
    renderHome();
    await screen.findByTestId('home-summary-page');
    const editor = await getEditor();
    expect(editor).toHaveValue(currentDb.journals[today()].lifeLog);

    fireEvent.change(editor, { target: { value: '卡片里写的新内容' } });
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith({ date: today(), lifeLog: '卡片里写的新内容' });
    }, { timeout: 2500 });

    await openDatePicker();
    fireEvent.click(screen.getByTestId('home-summary-view-yesterday'));
    await waitFor(() => {
      expect(screen.getByTestId('home-summary-date-button')).toHaveTextContent(
        dayjs().subtract(1, 'day').format('YYYY 年 M 月 D 日'),
      );
    });
    expect(await getEditor()).toHaveValue(currentDb.journals[yesterday()].lifeLog);

    await openDatePicker();
    fireEvent.click(screen.getByTestId('home-summary-view-today'));
    expect(await getEditor()).toHaveValue('卡片里写的新内容');
  });

  it('shares the journal state with the wide modal and keeps the card in sync after save', async () => {
    renderHome();
    await screen.findByTestId('home-summary-page');
    const editor = await getEditor();
    fireEvent.change(editor, { target: { value: '卡片内编辑的内容' } });

    fireEvent.click(screen.getByTestId('home-journal-expand'));
    const modalEditor = await getEditor();
    expect(modalEditor).toHaveValue('卡片内编辑的内容');
    expect(screen.getByTestId('home-journal-preview')).toBeInTheDocument();

    fireEvent.change(modalEditor, { target: { value: '宽弹窗里保存的最终内容' } });
    fireEvent.click(screen.getByTestId('home-journal-save'));

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith({
        date: today(),
        lifeLog: '宽弹窗里保存的最终内容',
      });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('home-journal-preview')).not.toBeInTheDocument();
    });
    expect(await getEditor()).toHaveValue('宽弹窗里保存的最终内容');

    fireEvent.click(screen.getByTestId('home-journal-expand'));
    expect(await getEditor()).toHaveValue('宽弹窗里保存的最终内容');
  });

  it('keeps the saved journal when the page is re-entered', async () => {
    const first = renderHome();
    await screen.findByTestId('home-summary-page');
    const editor = await getEditor();
    fireEvent.change(editor, { target: { value: '重新进入仍然存在' } });
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalled();
    }, { timeout: 2500 });
    first.unmount();

    renderHome();
    await screen.findByTestId('home-summary-page');
    expect(await getEditor()).toHaveValue('重新进入仍然存在');
  });
});
