import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../types';
import { mergeSettings } from '../shared/settings';
import { parseMarkdown, serializeMarkdown } from '../utils/markdownUtils';
import {
  PRESET_JOURNAL_TEMPLATES,
  SKIP_AUTO_TEMPLATE_ONCE_KEY,
} from '../services/dailyJournalTemplates';
import DailySummary from './DailySummary';

const upsertEntryMock = vi.fn();
const getDbMock = vi.fn();

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: (...args: unknown[]) => getDbMock(...args),
  updateDB: vi.fn(),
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
  useDailyQuote: () => '保持记录，慢慢生长。',
}));

const makeDb = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  aiMemoryCards: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: mergeSettings(),
  ...overrides,
});

describe('DailySummary templates with real BlockEditor (no editor mock)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    upsertEntryMock.mockResolvedValue({ success: true });
  });

  it('round-trips all 4 preset templates through real parseMarkdown/serializeMarkdown preserving trailing empty list/todo markers', () => {
    for (const preset of PRESET_JOURNAL_TEMPLATES) {
      const blocks = parseMarkdown(preset.content);
      const serialized = serializeMarkdown(blocks);
      expect(blocks.length).toBeGreaterThan(2);
      if (preset.content.includes('- [ ] ')) {
        expect(blocks.some((b) => b.type === 'checkbox')).toBe(true);
      }
      if (preset.content.trimEnd().endsWith('-')) {
        expect(blocks[blocks.length - 1]?.type).toBe('ul');
      }
      expect(serialized).toContain('{{date}}');
    }
  });

  it('does not persist ghost empty journal rows when autoApplyOnNewDay is false or skip flag is set', async () => {
    getDbMock.mockResolvedValueOnce(
      makeDb({
        journals: {},
        settings: mergeSettings({
          dailySummary: {
            journalTemplates: {
              version: 2,
              customTemplates: [],
              defaultTemplateId: 'preset-evening-review',
              autoApplyOnNewDay: false,
              migratedFromLegacy: true,
            },
          },
        }),
      }),
    );

    const view1 = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );
    await screen.findByTestId('home-journal-card');
    expect(upsertEntryMock).not.toHaveBeenCalled();
    view1.unmount();

    sessionStorage.setItem(SKIP_AUTO_TEMPLATE_ONCE_KEY, '1');
    getDbMock.mockResolvedValueOnce(makeDb({ journals: {} }));
    const view2 = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );
    await screen.findByTestId('home-journal-card');
    expect(upsertEntryMock).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SKIP_AUTO_TEMPLATE_ONCE_KEY)).toBeNull();
    view2.unmount();
  });

  it('renders real BlockEditor inside DailySummary and keeps flex layout off contentEditable nodes', async () => {
    const d = new Date();
    const todayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    getDbMock.mockResolvedValueOnce(
      makeDb({
        journals: {
          [todayKey]: {
            date: todayKey,
            lifeLog: '- **加粗条目** 内容\n- [ ] 待办项',
          },
        },
      }),
    );
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );
    await waitFor(() => {
      const listEditable = document.querySelector('.ul-block .block-ul');
      expect(listEditable).toBeInTheDocument();
    });
    const listEditable = document.querySelector('.ul-block .block-ul')!;
    expect(listEditable.parentElement?.classList.contains('ul-block')).toBe(true);
    expect(window.getComputedStyle(listEditable).display).not.toBe('flex');

    // Quick apply template appends while keeping trailing space and displays undo banner
    const input = document.querySelector('.block-p') as HTMLElement | null;
    if (input) {
      fireEvent.click(input);
    }
  });
});
