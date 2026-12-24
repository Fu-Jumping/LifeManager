import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useJournalLibrary } from './hooks/useJournalLibrary';
import * as settingsSnapshot from '../../services/settingsSnapshot';
import { DEFAULT_SETTINGS } from '../../shared/settings';

const readDirMock = vi.fn();
const readFileMock = vi.fn();
const writeFileMock = vi.fn();
const searchMock = vi.fn();
const upsertEntryMock = vi.fn();
const getMetaMock = vi.fn();
const updateMetaMock = vi.fn();

vi.mock('../../services/journalLibrary', () => ({
  getJournalLibraryAPI: () => ({
    readDir: readDirMock,
    readFile: readFileMock,
    writeFile: writeFileMock,
    search: searchMock,
    getRoot: vi.fn(async () => 'C:\\Journals'),
    openRoot: vi.fn(async () => ({ success: true })),
    openPath: vi.fn(async () => ({ success: true })),
    reveal: vi.fn(async () => ({ success: true })),
    upsertEntry: upsertEntryMock,
    getMeta: getMetaMock,
    updateMeta: updateMetaMock,
  }),
}));

describe('useJournalLibrary NOTES-2 before-quit flush', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    readDirMock.mockReset();
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      todayDate: '2026-03-18',
      data: [
        {
          key: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
          title: '2026-03-18.md',
          isLeaf: true,
          type: 'file',
        },
      ],
    });
    readFileMock.mockReset();
    readFileMock.mockResolvedValue({ success: true, content: '初始日记内容' });
    writeFileMock.mockReset();
    writeFileMock.mockResolvedValue({ success: true, updatedAt: '2026-03-18T12:00:00.000Z' });
    getMetaMock.mockReset();
    getMetaMock.mockResolvedValue({ success: true, meta: {} });
    updateMetaMock.mockReset();
    updateMetaMock.mockResolvedValue({ success: true, updatedAt: '2026-03-18T12:00:00.000Z' });
    vi.spyOn(settingsSnapshot, 'readSettingsSnapshot').mockResolvedValue(DEFAULT_SETTINGS);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('NOTES-2: flushes pending debounced journal edits immediately on before-quit flush handshake', async () => {
    let capturedQuitFlush: (() => Promise<void> | void) | null = null;
    const prevElectronAPI = (window as { electronAPI?: unknown }).electronAPI;
    (window as { electronAPI?: unknown }).electronAPI = {
      onBeforeQuitFlush: vi.fn((cb: () => Promise<void> | void) => {
        capturedQuitFlush = cb;
        return () => {
          if (capturedQuitFlush === cb) capturedQuitFlush = null;
        };
      }),
    };

    try {
      const { result, unmount } = renderHook(() => useJournalLibrary());

      await act(async () => {
        await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
      });

      act(() => {
        result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '退出前最后 100ms 写的日记');
      });

      // Debounce timer (320ms) has not elapsed yet
      expect(writeFileMock).not.toHaveBeenCalled();
      expect(capturedQuitFlush).toBeTypeOf('function');

      await act(async () => {
        await capturedQuitFlush!();
      });

      expect(writeFileMock).toHaveBeenCalledTimes(1);
      expect(writeFileMock).toHaveBeenCalledWith(
        'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
        '退出前最后 100ms 写的日记',
      );

      unmount();
      expect(capturedQuitFlush).toBeNull();
    } finally {
      (window as { electronAPI?: unknown }).electronAPI = prevElectronAPI;
    }
  });
});
