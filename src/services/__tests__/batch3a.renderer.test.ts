import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeWaterRecords, normalizeDailyWaterRecord } from '../../commands/waterModel';
import type { DBData } from '../../types';
import { copyTextSafely } from '../../utils/clipboard';
import {
  filePathToCanonicalLifeManagerUrl,
  filePathToLifeManagerFileUrl,
  isSafeImageSrc,
} from '../../utils/urlUtils';
import { readRawDbSnapshot, resetRawDbSnapshotForTests } from '../dbSnapshot';
import { ensureLocalMediaAuthorized, useAuthorizedLocalMediaUrl } from '../mediaAuthorization';
import { saveManagedMealImage } from '../mediaStorage';
import { buildWeeklyReflectionPack } from '../weeklyReflectionPack';
import { isWeeklyReflectionDue } from '../weeklyReflectionSchedule';

const createMinimalSnapshot = (overrides: Partial<DBData> = {}): DBData => ({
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
  reflectionLetters: [],
  aiMemoryCards: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  ...overrides,
});

describe('Wave 3 Batch 3A — Renderer Services & Utilities', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetRawDbSnapshotForTests();
    delete (window as { electronAPI?: unknown }).electronAPI;
  });

  describe('AUD-208: weeklyReflectionPack defensiveness & waterModel timestamp merge', () => {
    it('ignores null/non-object journals, non-string lifeLog, and malformed dates without throwing', () => {
      const dirtyJournals = {
        '2026-06-10': { lifeLog: '正常日记内容', showInLibrary: true },
        '2026-06-11': null,
        '2026-06-12': ['unexpected-array'],
        '2026-06-13': { lifeLog: 12345 },
        '2026-02-30': { lifeLog: '无效日期的日记' },
        'invalid-date': { lifeLog: '非日期键日记' },
      } as unknown as DBData['journals'];

      const snapshot = createMinimalSnapshot({
        journals: dirtyJournals,
        sleepRecords: [
          {
            id: 's-valid',
            date: '2026-06-10',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 480,
            quality: 4,
            tags: [],
            createdAt: '2026-06-10T07:00:00.000Z',
            updatedAt: '2026-06-10T07:00:00.000Z',
          },
          {
            id: 's-bad-date',
            date: '2026-99-99',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 480,
            quality: 4,
            tags: [],
            createdAt: '2026-06-10T07:00:00.000Z',
            updatedAt: '2026-06-10T07:00:00.000Z',
          },
        ],
      });

      const pack = buildWeeklyReflectionPack(snapshot, {
        weekStart: '2026-06-08',
        weekEnd: '2026-06-14',
      });

      expect(pack.journalMeta.count).toBe(1);
      expect(pack.journalMeta.entries.map((e) => e.date)).toEqual(['2026-06-10']);
      expect(pack.coverage.journal).toBe(Math.round((1 / 7) * 100) / 100);
      expect(pack.coverage.sleep).toBe(Math.round((1 / 7) * 100) / 100);
    });

    it('uses numeric timestamp parsing so dirty non-ISO strings never beat valid ISO timestamps in waterModel', () => {
      const normalized = normalizeDailyWaterRecord({
        date: '2026-06-14',
        goal: 2000,
        createdAt: '2026-06-14T00:00:00.000Z',
        updatedAt: 'invalid-date',
        goalUpdatedAt: 'manual',
        intakes: [
          {
            intakeId: 'i1',
            time: '09:00',
            amount: 250,
            createdAt: '2026-06-14T09:00:00.000Z',
            updatedAt: '2026-06-14T09:00:00.000Z',
            deletedAt: null,
          },
        ],
      });
      expect(normalized.updatedAt).toBe('2026-06-14T09:00:00.000Z');

      const merged = mergeWaterRecords(
        {
          id: 'water:2026-06-14',
          date: '2026-06-14',
          goal: 1500,
          goalUpdatedAt: 'manual',
          createdAt: 'invalid-date',
          updatedAt: '2026-06-14T08:00:00.000Z',
          deletedAt: 'invalid-date',
          intakes: [
            {
              intakeId: 'i1',
              time: '08:00',
              amount: 200,
              createdAt: '2026-06-14T08:00:00.000Z',
              updatedAt: '2026-06-14T08:00:00.000Z',
              deletedAt: 'invalid-date',
            },
          ],
        },
        {
          id: 'water:2026-06-14',
          date: '2026-06-14',
          goal: 2500,
          goalUpdatedAt: '2026-06-14T10:00:00.000Z',
          createdAt: '2026-06-14T07:00:00.000Z',
          updatedAt: '2026-06-14T10:00:00.000Z',
          deletedAt: null,
          intakes: [
            {
              intakeId: 'i1',
              time: '08:00',
              amount: 300,
              createdAt: '2026-06-14T08:00:00.000Z',
              updatedAt: '2026-06-14T10:00:00.000Z',
              deletedAt: null,
            },
          ],
        },
      );

      expect(merged.goal).toBe(2500);
      expect(merged.goalUpdatedAt).toBe('2026-06-14T10:00:00.000Z');
      expect(merged.deletedAt).toBeNull();
      expect(merged.amount).toBe(300);
      expect(merged.intakes[0]?.deletedAt).toBeNull();
      expect(merged.createdAt).toBe('2026-06-14T07:00:00.000Z');
    });
  });

  describe('AUD-214: filePathToCanonicalLifeManagerUrl & saveManagedMealImage', () => {
    it('emits lifemanager-file:// URLs accepted by isSafeImageSrc while keeping deprecated file:// helper', async () => {
      const winCanonical = filePathToCanonicalLifeManagerUrl('C:\\Users\\demo\\meal (1).png');
      const uncCanonical = filePathToCanonicalLifeManagerUrl('\\\\server\\share\\meal.png');
      const posixCanonical = filePathToCanonicalLifeManagerUrl('/tmp/meal.png');

      expect(winCanonical.startsWith('lifemanager-file://')).toBe(true);
      expect(isSafeImageSrc(winCanonical)).toBe(true);
      // G3-04: UNC paths are intentionally rejected by isSafeImageSrc for security (no remote SMB access)
      expect(isSafeImageSrc(uncCanonical)).toBe(false);
      expect(isSafeImageSrc(posixCanonical)).toBe(true);

      const legacyFileUrl = filePathToLifeManagerFileUrl('C:\\Users\\demo\\meal.png');
      expect(legacyFileUrl.startsWith('file:///')).toBe(true);

      (window as { electronAPI?: unknown }).electronAPI = {
        saveManagedMediaFile: vi.fn().mockResolvedValue({
          filePath: 'C:\\Users\\demo\\managed\\meal.jpg',
        }),
      };
      const savedUrl = await saveManagedMealImage('C:\\Users\\demo\\source.jpg');
      expect(savedUrl.startsWith('lifemanager-file://')).toBe(true);
      expect(isSafeImageSrc(savedUrl)).toBe(true);
    });
  });

  describe('AUD-217: clipboard fallback focus restoration & cleanup', () => {
    it('restores document.activeElement and removes textarea when execCommand succeeds or throws', async () => {
      const button = document.createElement('button');
      document.body.appendChild(button);
      button.focus();
      expect(document.activeElement).toBe(button);

      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: vi.fn().mockRejectedValue(new Error('Clipboard blocked')),
        },
      });

      const originalExecCommand = document.execCommand;
      document.execCommand = vi.fn().mockReturnValue(true);

      try {
        await copyTextSafely('hello-world');
        expect(document.activeElement).toBe(button);
        expect(document.querySelectorAll('textarea')).toHaveLength(0);

        document.execCommand = vi.fn(() => {
          throw new Error('execCommand exploded');
        });

        await expect(copyTextSafely('hello-again')).rejects.toThrow('Clipboard blocked');
        expect(document.activeElement).toBe(button);
        expect(document.querySelectorAll('textarea')).toHaveLength(0);
      } finally {
        document.execCommand = originalExecCommand;
        button.remove();
      }
    });
  });

  describe('AUD-220: dbSnapshot lazy/replaced IPC subscription binding', () => {
    it('binds dbSubscribeUpdated when electronAPI is attached late or swapped and invalidates cache', async () => {
      let listenerA: (() => void) | undefined;
      const unsubscribeA = vi.fn();
      const dbReadA = vi.fn().mockResolvedValue(createMinimalSnapshot({ tasks: [] }));
      const dbSubscribeUpdatedA = vi.fn((cb: () => void) => {
        listenerA = cb;
        return unsubscribeA;
      });

      (window as { electronAPI?: unknown }).electronAPI = {
        dbRead: dbReadA,
        dbSubscribeUpdated: dbSubscribeUpdatedA,
      };

      await readRawDbSnapshot();
      expect(dbSubscribeUpdatedA).toHaveBeenCalledTimes(1);
      expect(dbReadA).toHaveBeenCalledTimes(1);

      // Cached read within TTL does not re-read
      await readRawDbSnapshot();
      expect(dbReadA).toHaveBeenCalledTimes(1);

      // Event invalidates cache
      const triggerA = listenerA as (() => void) | undefined;
      triggerA?.();
      await readRawDbSnapshot();
      expect(dbReadA).toHaveBeenCalledTimes(2);

      // Swap electronAPI subscription handler
      const dbReadB = vi.fn().mockResolvedValue(createMinimalSnapshot({ tasks: [] }));
      const dbSubscribeUpdatedB = vi.fn(() => vi.fn());
      (window as { electronAPI?: unknown }).electronAPI = {
        dbRead: dbReadB,
        dbSubscribeUpdated: dbSubscribeUpdatedB,
      };

      await readRawDbSnapshot();
      expect(unsubscribeA).toHaveBeenCalledTimes(1);
      expect(dbSubscribeUpdatedB).toHaveBeenCalledTimes(1);
    });
  });

  describe('AUD-246: weeklyReflectionSchedule clock-rollback guard', () => {
    it('ignores lastPromptedDate > 7 days in the future while respecting normal 7-day throttle', () => {
      // 2026-06-14 is a Sunday
      const baseSchedule = {
        enabled: true,
        weekday: 'sunday' as const,
      };

      expect(
        isWeeklyReflectionDue(
          { ...baseSchedule, lastPromptedDate: '2026-06-25' },
          '2026-06-14',
          [],
        ),
      ).toBe(true);

      expect(
        isWeeklyReflectionDue(
          { ...baseSchedule, lastPromptedDate: '2026-06-14' },
          '2026-06-14',
          [],
        ),
      ).toBe(false);

      expect(
        isWeeklyReflectionDue(
          { ...baseSchedule, lastPromptedDate: '2026-06-10' },
          '2026-06-14',
          [],
        ),
      ).toBe(false);

      expect(
        isWeeklyReflectionDue(
          { ...baseSchedule, lastPromptedDate: '2026-06-18' },
          '2026-06-14',
          [],
        ),
      ).toBe(false);
    });
  });

  describe('AUD-248: mediaAuthorization subset caching & hook error handling', () => {
    it('caches only the authorized subset returned by authorizeMediaPaths and retries rejected paths', async () => {
      const okPath = 'C:/aud248-unique-ok/photo.png';
      const deniedPath = 'C:/aud248-unique-denied/secret.png';
      const authorizeMediaPaths = vi
        .fn()
        .mockResolvedValueOnce([okPath])
        .mockResolvedValueOnce([deniedPath]);

      (window as { electronAPI?: unknown }).electronAPI = {
        authorizeMediaPaths,
      };

      await ensureLocalMediaAuthorized([okPath, deniedPath]);
      expect(authorizeMediaPaths).toHaveBeenCalledTimes(1);
      expect(authorizeMediaPaths).toHaveBeenCalledWith([okPath, deniedPath]);

      // Calling again should not re-request okPath, but MUST retry deniedPath
      await ensureLocalMediaAuthorized([okPath, deniedPath]);
      expect(authorizeMediaPaths).toHaveBeenCalledTimes(2);
      expect(authorizeMediaPaths).toHaveBeenLastCalledWith([deniedPath]);
    });

    it('keeps hook URL empty when authorization returns empty subset or rejects', async () => {
      const deniedHookPath = 'C:/aud248-hook-denied/image.png';
      const failingHookPath = 'C:/aud248-hook-error/image.png';

      const authorizeMediaPaths = vi.fn(async (paths: string[]) => {
        if (paths.includes(failingHookPath)) {
          throw new Error('IPC denied');
        }
        return [];
      });

      (window as { electronAPI?: unknown }).electronAPI = {
        authorizeMediaPaths,
      };

      const { result: deniedResult } = renderHook(() =>
        useAuthorizedLocalMediaUrl(deniedHookPath),
      );
      await waitFor(() => {
        expect(authorizeMediaPaths).toHaveBeenCalledWith([deniedHookPath]);
      });
      expect(deniedResult.current).toBe('');

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const { result: errorResult } = renderHook(() =>
          useAuthorizedLocalMediaUrl(failingHookPath),
        );
        await waitFor(() => {
          expect(authorizeMediaPaths).toHaveBeenCalledWith([failingHookPath]);
        });
        expect(errorResult.current).toBe('');
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });
  });
});
