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

  it('T10-02: preserves unsaved journal draft and aborts openFile when blocked by external write lease', async () => {
    vi.useRealTimers();
    readFileMock.mockImplementation(async (filePath: string) => ({
      success: true,
      content: filePath.endsWith('2026-03-17.md') ? '17日正文' : '18日正文',
    }));

    const { result } = renderHook(() => useJournalLibrary());

    await act(async () => {
      await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    act(() => {
      result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '18日未保存草稿');
    });

    writeFileMock.mockResolvedValueOnce({
      success: false,
      code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      error: 'EXTERNAL_WRITE_LEASE_ACTIVE',
    });
    readFileMock.mockClear();

    await act(async () => {
      const switched = await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
      expect(switched).toBe(false);
    });

    expect(readFileMock).not.toHaveBeenCalled();
    expect(result.current.activeFile).toBe('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    expect(result.current.draftContent).toBe('18日未保存草稿');
    expect(result.current.saveState).toBe('error');

    writeFileMock.mockResolvedValueOnce({ success: true, updatedAt: '2026-03-18T12:05:00.000Z' });
    await act(async () => {
      const switched = await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
      expect(switched).toBe(true);
    });

    expect(writeFileMock).toHaveBeenLastCalledWith(
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      '18日未保存草稿',
    );
    expect(result.current.activeFile).toBe('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
    expect(result.current.draftContent).toBe('17日正文');
  });

  it('T10-03: preserves keystrokes typed into current journal while openFile is flushing', async () => {
    vi.useRealTimers();
    readFileMock.mockImplementation(async (filePath: string) => ({
      success: true,
      content: filePath.endsWith('2026-03-17.md') ? '17日正文' : '18日初稿',
    }));

    let resolveFirstWrite!: (res: { success: boolean; updatedAt?: string; error?: string }) => void;
    writeFileMock
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveFirstWrite = resolve;
      }))
      .mockResolvedValueOnce({ success: true, updatedAt: '2026-03-18T12:06:00.000Z' });

    const { result } = renderHook(() => useJournalLibrary());

    await act(async () => {
      await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    act(() => {
      result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '18日v1');
    });

    let openNextPromise!: Promise<boolean>;
    act(() => {
      openNextPromise = result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
    });
    await act(async () => {
      await Promise.resolve();
    });

    // User types more while 18日v1 is flushing -> must NOT be discarded
    act(() => {
      result.current.updateDraft('C:\\Journals\\2026\\2026-03\\2026-03-18.md', '18日v2-冲洗期新增');
    });

    await act(async () => {
      resolveFirstWrite({ success: true, updatedAt: '2026-03-18T12:05:00.000Z' });
      const opened = await openNextPromise;
      expect(opened).toBe(true);
    });

    expect(writeFileMock).toHaveBeenNthCalledWith(
      1,
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      '18日v1',
    );
    expect(writeFileMock).toHaveBeenNthCalledWith(
      2,
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      '18日v2-冲洗期新增',
    );
    expect(result.current.activeFile).toBe('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
  });

  it('T10-04: tracks unrecognized and external-modified conflict metadata and supports dismissal', async () => {
    vi.useRealTimers();
    const unrecognizedConflict = {
      kind: 'unrecognized-file' as const,
      date: '2026-03-19',
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-19.md',
      detectedAt: '2026-03-18T12:00:00.000Z',
    };
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      todayDate: '2026-03-18',
      conflicts: [unrecognizedConflict],
      data: [
        {
          key: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
          title: '2026-03-18.md',
          isLeaf: true,
          type: 'file',
        },
      ],
    });
    const backupConflict = {
      kind: 'external-modified' as const,
      date: '2026-03-18',
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      backupPath: 'C:\\Journals\\.conflicts\\2026-03-18.conflict-123.md',
      detectedAt: '2026-03-18T12:01:00.000Z',
    };
    readFileMock.mockResolvedValue({
      success: true,
      content: 'DB 主库正文',
      conflict: backupConflict,
    });

    const { result } = renderHook(() => useJournalLibrary());

    await act(async () => {
      await result.current.loadTree();
    });
    expect(result.current.mirrorConflicts).toEqual([unrecognizedConflict]);

    await act(async () => {
      await result.current.openFile('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });
    expect(result.current.draftContent).toBe('DB 主库正文');
    expect(result.current.lastMirrorConflict).toEqual(backupConflict);

    act(() => {
      result.current.dismissMirrorConflict();
    });
    expect(result.current.lastMirrorConflict).toBeNull();
    expect(result.current.mirrorConflicts).toEqual([]);
  });
});
