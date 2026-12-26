import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, FocusLog } from '../../../types';
import FocusRecordDetailModal from '../../../components/FocusRecordDetailModal';
import SupplementaryFocusModal from '../../../components/SupplementaryFocusModal';
import { FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR } from '../../../focus-floating/focusFloatingWindowChrome';
import {
  notifyFocusPhaseChanged,
  notifyFocusSessionCompleted,
} from '../../../services/focusCompletionReminder';
import { createFocusSessionElectronApiMock, createFocusSessionSnapshot } from '../../../test/focusSession.test-utils';
import { buildFocusLogDraftFromForm } from '../../../utils/focusLogForm';
import FocusTimer from '../../FocusTimer';
import { useFocusTimerMedia } from '../useFocusTimerMedia';

const ANCHOR_DATE = '2026-12-02';
const ANCHOR_NOW_ISO = '2026-12-02T10:00:00.000Z';

const { mockDbState, getDBMock } = vi.hoisted(() => {
  const createEmptyDb = (): DBData => ({
    tasks: [],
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
    settings: {
      general: {},
      schedule: { dayStartHour: 0, startOfWeek: 1 },
      focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 60 } },
      notifications: {},
      interface: {},
      diet: { dailyWaterGoal: 2000 },
    } as unknown as DBData['settings'],
  });
  const state: { current: DBData } = { current: createEmptyDb() };
  return {
    mockDbState: state,
    getDBMock: vi.fn(async () => state.current),
  };
});

vi.mock('../../../services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/db')>();
  return {
    ...actual,
    getDB: getDBMock,
  };
});

const makeFocusLog = (overrides: Partial<FocusLog> = {}): FocusLog => ({
  id: 'focus-1',
  date: ANCHOR_DATE,
  startTime: '08:00',
  endTime: '09:00',
  duration: 60,
  tag: '深度学习',
  createdAt: ANCHOR_NOW_ISO,
  updatedAt: ANCHOR_NOW_ISO,
  ...overrides,
});

describe('Batch 3D M4: Focus Runtime UI, Modals, Media & Audio regressions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(ANCHOR_NOW_ISO));
    window.localStorage.clear();
    mockDbState.current = {
      tasks: [],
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
      settings: {
        general: {},
        schedule: { dayStartHour: 0, startOfWeek: 1 },
        focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 60 } },
        notifications: {},
        interface: {},
        diet: { dailyWaterGoal: 2000 },
      } as unknown as DBData['settings'],
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete (window as { electronAPI?: unknown }).electronAPI;
  });

  describe('AUD-252: integer focus duration validation in form & modals', () => {
    it('rejects non-integer and non-positive durations in buildFocusLogDraftFromForm', () => {
      expect(() =>
        buildFocusLogDraftFromForm({
          date: ANCHOR_DATE,
          startTime: '08:00',
          endTime: '09:00',
          duration: 12.5,
          tag: '学习',
        }),
      ).toThrow(/1 到 1439/);

      expect(() =>
        buildFocusLogDraftFromForm({
          date: ANCHOR_DATE,
          startTime: '08:00',
          duration: 0,
          tag: '学习',
        }),
      ).toThrow(/1 到 1439/);
    });

    it('enforces precision={0} and integer-only validation in SupplementaryFocusModal and FocusRecordDetailModal', async () => {
      const { unmount: unmountSupp } = render(
        <AntdApp>
          <SupplementaryFocusModal visible onCancel={vi.fn()} onSuccess={vi.fn()} defaultDate={ANCHOR_DATE} />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByLabelText('时长(分钟)')).toBeInTheDocument();
      });

      const suppDurationInput = screen.getByLabelText('时长(分钟)') as HTMLInputElement;
      fireEvent.change(suppDurationInput, { target: { value: '12.5' } });
      fireEvent.blur(suppDurationInput);
      // AntD InputNumber with precision={0} rounds or validator rejects fractional value
      if (suppDurationInput.value === '12.5') {
        fireEvent.click(screen.getByRole('button', { name: /确认补录|保\s*存|添\s*加/ }));
        await waitFor(() => {
          expect(screen.getByText('专注时长必须为正整数')).toBeInTheDocument();
        });
      } else {
        expect(Number.isInteger(Number(suppDurationInput.value))).toBe(true);
      }
      unmountSupp();

      const record = makeFocusLog();
      render(
        <AntdApp>
          <FocusRecordDetailModal visible onCancel={vi.fn()} onSuccess={vi.fn()} record={record} />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByLabelText('时长(分钟)')).toBeInTheDocument();
      });

      const detailDurationInput = screen.getByLabelText('时长(分钟)') as HTMLInputElement;
      fireEvent.change(detailDurationInput, { target: { value: '15.5' } });
      fireEvent.blur(detailDurationInput);
      if (detailDurationInput.value === '15.5') {
        fireEvent.click(screen.getByRole('button', { name: /保存修改|保\s*存/ }));
        await waitFor(() => {
          expect(screen.getByText('专注时长必须为正整数')).toBeInTheDocument();
        });
      } else {
        expect(Number.isInteger(Number(detailDurationInput.value))).toBe(true);
      }
    });
  });

  describe('AUD-265: focus floating window chrome background color', () => {
    it('matches #FBF9F6 light paper background', () => {
      expect(FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR).toBe('#FBF9F6');
    });
  });

  describe('AUD-276: background retry resets notification tracking and audio import does not clear brokenBgUrls', () => {
    it('notifies again when user retries a broken background via selectCurrentBg, and keeps broken state across addNoisesFromPaths', async () => {
      const createdProbes: Array<{ src: string; onerror: (() => void) | null; onload: (() => void) | null }> = [];
      class MockImage {
        private _src = '';
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        get src() {
          return this._src;
        }
        set src(value: string) {
          this._src = value;
          createdProbes.push(this as unknown as { src: string; onerror: (() => void) | null; onload: (() => void) | null });
        }
      }
      vi.stubGlobal('Image', MockImage);

      const customBgPath = 'E:\\media\\broken-bg.png';
      const selectMediaMock = vi.fn(async ({ kind }: { kind: string }) => {
        if (kind === 'background') {
          return { canceled: false, filePaths: [customBgPath], baseDir: 'E:\\media' };
        }
        return { canceled: false, filePaths: ['E:\\media\\rain.mp3'], baseDir: 'E:\\media' };
      });
      (window as { electronAPI?: unknown }).electronAPI = { selectMedia: selectMediaMock };

      const onError = vi.fn();
      const onImportFeedback = vi.fn();

      const { result } = renderHook(() =>
        useFocusTimerMedia({ initialVolume: 50, onError, onImportFeedback }),
      );

      await act(async () => {
        await result.current.importMedia('background', 'files');
      });

      const customBg = result.current.backgrounds.find((b) => b.isCustom);
      expect(customBg).toBeDefined();

      const brokenProbes = () => createdProbes.filter((p) => p.src.includes('broken-bg.png'));

      // 1st selection -> probe triggers onerror -> notified once
      act(() => {
        result.current.setCurrentBg(customBg!.id);
      });
      expect(brokenProbes()).toHaveLength(1);
      act(() => {
        brokenProbes()[0]?.onerror?.();
      });
      expect(onError).toHaveBeenCalledTimes(1);

      // Import audio: must NOT clear broken background tracking
      await act(async () => {
        await result.current.importMedia('audio', 'files');
      });
      expect(result.current.noises).toHaveLength(1);
      act(() => {
        result.current.randomBackground();
      });
      expect(result.current.currentBg).not.toBe(customBg!.id);

      // 2nd explicit selection via setCurrentBg -> resets notifiedBrokenBgUrlsRef -> notifies again on error
      act(() => {
        result.current.setCurrentBg(customBg!.id);
      });
      expect(brokenProbes()).toHaveLength(2);
      act(() => {
        brokenProbes()[1]?.onerror?.();
      });
      expect(onError).toHaveBeenCalledTimes(2);
    });
  });

  describe('AUD-277: reuse HTMLAudioElement instances for focus SFX', () => {
    it('reuses cached Audio instances and resets currentTime=0 in focusCompletionReminder', async () => {
      const createdAudios: Array<{
        src: string;
        volume: number;
        currentTime: number;
        play: ReturnType<typeof vi.fn>;
        pause: ReturnType<typeof vi.fn>;
        removeAttribute: ReturnType<typeof vi.fn>;
        load: ReturnType<typeof vi.fn>;
      }> = [];
      const AudioCtor = vi.fn(function (this: Record<string, unknown>, src: string) {
        const instance = {
          src,
          volume: 1,
          currentTime: 9,
          play: vi.fn(async () => undefined),
          pause: vi.fn(),
          removeAttribute: vi.fn(),
          load: vi.fn(),
          addEventListener: vi.fn(),
        };
        createdAudios.push(instance);
        return instance;
      });
      vi.stubGlobal('Audio', AudioCtor);

      const snapshot = createFocusSessionSnapshot({
        status: 'completed',
        lastEvent: 'completed',
      });
      const readSettings = vi.fn(async () => mockDbState.current.settings!);
      const showToast = vi.fn();

      await notifyFocusSessionCompleted(snapshot, { readSettings, showToast });
      createdAudios[0]!.currentTime = 4.2;
      await notifyFocusSessionCompleted(snapshot, { readSettings, showToast });

      expect(AudioCtor).toHaveBeenCalledTimes(1);
      expect(createdAudios[0]?.play).toHaveBeenCalledTimes(2);
      expect(createdAudios[0]?.currentTime).toBe(0);

      const phaseSnapshot = createFocusSessionSnapshot({
        status: 'running',
        lastEvent: 'phase-changed',
      });
      await notifyFocusPhaseChanged(phaseSnapshot, { readSettings });
      expect(AudioCtor).toHaveBeenCalledTimes(2);
    });

    it('reuses cached start SFX Audio element in FocusTimer and releases it on unmount', async () => {
      const createdAudios: Array<{
        src: string;
        volume: number;
        currentTime: number;
        play: ReturnType<typeof vi.fn>;
        pause: ReturnType<typeof vi.fn>;
        removeAttribute: ReturnType<typeof vi.fn>;
        load: ReturnType<typeof vi.fn>;
      }> = [];
      const AudioCtor = vi.fn(function (this: Record<string, unknown>, src: string) {
        const instance = {
          src,
          volume: 1,
          currentTime: 3,
          play: vi.fn(async () => undefined),
          pause: vi.fn(),
          removeAttribute: vi.fn(),
          load: vi.fn(),
        };
        createdAudios.push(instance);
        return instance;
      });
      vi.stubGlobal('Audio', AudioCtor);

      const sessionMock = createFocusSessionElectronApiMock();
      (window as { electronAPI?: unknown }).electronAPI = sessionMock.api;

      const { unmount } = render(
        <AntdApp>
          <FocusTimer />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('focus-quick-input')).toBeInTheDocument();
        expect(screen.getByTestId('focus-primary-btn')).toBeInTheDocument();
      });

      // Select a free-focus topic via Shift+Enter so canStartFocus(selection) is true
      const quickInput = screen.getByTestId('focus-quick-input');
      fireEvent.change(quickInput, { target: { value: '缓存音效测试' } });
      fireEvent.keyDown(quickInput, { key: 'Enter', shiftKey: true });

      await waitFor(() => {
        expect(screen.getByTestId('focus-task-pill')).toHaveTextContent('缓存音效测试');
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('focus-primary-btn'));
      });
      await waitFor(() => {
        expect(sessionMock.api.focusSessionStart).toHaveBeenCalledTimes(1);
      });

      // Reset to idle and start again -> same cached Audio instance reused with currentTime reset to 0
      act(() => {
        sessionMock.emit(createFocusSessionSnapshot({ status: 'idle', lastEvent: 'stopped' }));
      });
      const firstStartAudio = createdAudios.find((a) => a.src.includes('start.ogg'));
      expect(firstStartAudio).toBeDefined();
      firstStartAudio!.currentTime = 5;

      await act(async () => {
        fireEvent.click(screen.getByTestId('focus-primary-btn'));
      });
      await waitFor(() => {
        expect(sessionMock.api.focusSessionStart).toHaveBeenCalledTimes(2);
      });

      const startAudios = createdAudios.filter((a) => a.src.includes('start.ogg'));
      expect(startAudios).toHaveLength(1);
      expect(startAudios[0]?.play).toHaveBeenCalledTimes(2);
      expect(startAudios[0]?.currentTime).toBe(0);

      unmount();
      expect(startAudios[0]?.pause).toHaveBeenCalled();
      expect(startAudios[0]?.removeAttribute).toHaveBeenCalledWith('src');
    });
  });
});
