// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createFocusDeferralTray } from './external/focusDeferralTray';
import { createFocusLockCoordinator } from './focusLockdown/coordinator';
import { createOverlayWindowManager } from './focusLockdown/overlayWindowManager';
import { createFocusSessionRuntime } from './focusSessionRuntime';
import { DEFAULT_FOCUS_LOCK_SETTINGS } from '../src/shared/focusLockTypes';
import type { FocusSessionSnapshot } from '../src/shared/focusSessionTypes';
import { createBackupService } from './backup/backupService';
import type { DBData } from '../src/types';

const makeEmptyDbData = (): DBData => ({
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
  waterRecords: [],
});

const makeFocusSnap = (overrides: Partial<FocusSessionSnapshot> = {}): FocusSessionSnapshot => ({
  status: 'running',
  mode: 'pomodoro',
  customMinutes: 25,
  selection: { type: 'custom', label: '测试专注' },
  hasStarted: true,
  isActive: true,
  timeSeconds: 1400,
  initialTimeSeconds: 1500,
  elapsedMs: 100_000,
  startedAtMs: 1_000_000,
  startedDate: '2026-12-27',
  startedTime: '17:00',
  displayTime: '23:20',
  statusLabel: '专注中',
  modeStatusLabel: '番茄钟 · 专注中',
  progressPercent: 7,
  completedAtMs: null,
  lastEvent: 'started',
  ...overrides,
});

describe('Batch 4A electron regression checks', () => {
  it('LM-127: backupService.inspectBackupFile rejects standalone JSON larger than 128 MiB cap', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-b4a-backup-'));
    const bigJsonPath = path.join(tmpDir, 'oversized.json');
    try {
      const fh = await fs.open(bigJsonPath, 'w');
      try {
        await fh.truncate(129 * 1024 * 1024);
      } finally {
        await fh.close();
      }
      const service = createBackupService({
        getUserDataDir: () => tmpDir,
        getNotesRoot: () => tmpDir,
        getAppVersion: () => '1.0.0',
        getSqliteDatabase: () => null,
        getLegacySnapshot: () => makeEmptyDbData(),
        normalizeSnapshot: (raw) => (raw as DBData) ?? makeEmptyDbData(),
        swapMainSqliteFile: async () => undefined,
        replaceAllLegacySnapshot: async () => undefined,
        reconcileJournalMirror: async () => undefined,
        syncFtsAfterRestore: async () => undefined,
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => undefined,
      });
      const result = await service.inspectBackupFile(bigJsonPath);
      expect(result.valid).toBe(false);
      expect(result.error).toContain('安全上限');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('LM-135: stopwatch 10s-119s clock jump records pendingClockJumpGapMs via pauseForClockJumpOrSleep', async () => {
    vi.useFakeTimers();
    let wallMs = 1_000_000;
    let monoMs = 10_000;
    const runtime = createFocusSessionRuntime({
      addFocusSession: async () => undefined,
      now: () => wallMs,
      monotonicNow: () => monoMs,
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    });
    try {
      await runtime.start({
        mode: 'stopwatch',
        customMinutes: 25,
        initialTimeSeconds: 0,
        selection: { type: 'custom', label: '正计时跳变' },
        soundsEnabled: false,
      });
      await vi.advanceTimersByTimeAsync(1_000);
      wallMs += 30_000;
      monoMs += 1_000;
      await vi.advanceTimersByTimeAsync(1_000);
      const snap = runtime.getSnapshot();
      expect(snap.status).toBe('paused');
      expect(snap.pendingClockJumpGapMs).toBeGreaterThanOrEqual(10_000);
      expect(snap.pendingClockJumpGapMs).toBeLessThan(120_000);
    } finally {
      runtime.dispose();
      vi.useRealTimers();
    }
  });

  it('LM-138: emergency unlock counts Unicode codepoints and truncates without lone surrogates', async () => {
    let nowMs = 1_000_000;
    let monoMs = 1_000;
    let logs: Array<{ reason: string }> = [];
    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({
        ...DEFAULT_FOCUS_LOCK_SETTINGS,
        gracePeriodSeconds: 60,
        emergencyUnlockMode: 'cooldown_reason',
        cooldownSeconds: 60,
        minReasonLength: 12,
      }),
      getFocusSnapshot: () => makeFocusSnap(),
      earlyExitStore: {
        read: () => logs as never[],
        write: (entries) => {
          logs = entries;
        },
      },
      now: () => nowMs,
      monotonicNow: () => monoMs,
    });
    coordinator.armLock('work-focus');
    // 跳过 60 秒无责缓冲期进入锁定态
    monoMs += 70_000;
    nowMs += 70_000;
    const challenge = coordinator.beginUnlockChallenge('cooldown_reason');
    expect(challenge).not.toBeNull();
    monoMs += 61_000;
    nowMs += 61_000;

    // 6 emojis = 12 UTF-16 code units, only 6 codepoints -> must reject
    const rejected = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      challengeId: challenge!.challengeId,
      reason: '😀'.repeat(6),
    });
    expect(rejected.ok).toBe(false);

    const accepted = await coordinator.requestEmergencyUnlock({
      method: 'cooldown_reason',
      challengeId: challenge!.challengeId,
      reason: '😀'.repeat(305),
    });
    expect(accepted.ok).toBe(true);
    expect(Array.from(logs[0]!.reason).length).toBe(300);
    expect(logs[0]!.reason.endsWith('😀')).toBe(true);
  });

  it('LM-139: focusDeferralTray.waitForPersistence awaits atomic write and removeDeferredItem removes entry', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-b4a-defer-'));
    const persistPath = path.join(tmpDir, 'tray.json');
    try {
      const tray = createFocusDeferralTray({
        persistPath,
        persistFocusSession: async () => undefined,
      });
      const item = tray.enqueueFocusCompletion({
        date: '2026-12-28',
        startTime: '09:00',
        endTime: '09:25',
        duration: 25,
        tag: '专注',
      });
      const ok = await tray.waitForPersistence?.();
      expect(ok).toBe(true);
      const raw = JSON.parse(await fs.readFile(persistPath, 'utf8')) as Array<{ id: string }>;
      expect(raw.map((entry) => entry.id)).toEqual([item.id]);

      tray.removeDeferredItem?.(item.id);
      expect(tray.getPendingCount()).toBe(0);
      expect(await tray.waitForPersistence?.()).toBe(true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('LM-140: overlayWindowManager.syncThemeSnapshot updates background color and emits theme-changed', async () => {
    const sent: Array<{ channel: string; payload: unknown }> = [];
    const bgColors: string[] = [];
    const fakeWin = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (channel: string, payload: unknown) => sent.push({ channel, payload }),
      },
      setBackgroundColor: (bg: string) => bgColors.push(bg),
      setAlwaysOnTop: () => undefined,
      setVisibleOnAllWorkspaces: () => undefined,
      setBounds: () => undefined,
      show: () => undefined,
      showInactive: () => undefined,
      hide: () => undefined,
      close: () => undefined,
      destroy: () => undefined,
      on: () => undefined,
      once: () => undefined,
      loadURL: async () => undefined,
      loadFile: async () => undefined,
    };
    const manager = createOverlayWindowManager({
      BrowserWindowCtor: function FakeBW() {
        return fakeWin;
      } as unknown as Parameters<typeof createOverlayWindowManager>[0]['BrowserWindowCtor'],
      screen: {
        getPrimaryDisplay: () => ({ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }) as never,
        getAllDisplays: () => [
          { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } } as never,
          { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } } as never,
        ],
        on: () => undefined,
        off: () => undefined,
      },
      getMainWindow: () => null,
      loadWindowUrl: async () => undefined,
      iconPath: '',
      preloadPath: '',
    });
    await manager.syncSecondaryOffscreenOverlays(true);
    manager.syncThemeSnapshot?.({
      colorMode: 'dark',
      colorScheme: 'dark',
      theme: 'claude',
      backgroundColor: '#111111',
    });
    expect(bgColors).toContain('#111111');
    expect(sent.some((item) => item.channel === 'focus-lock-overlay:theme-changed')).toBe(true);
    manager.dispose();
  });
});
