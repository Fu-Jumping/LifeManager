import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { SummaryExportPayload } from '../../shared/summaryAggregation';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../../shared/settings';

const captureMock = vi.fn<(...args: unknown[]) => Promise<string>>();
const buildOptionsMock = vi.fn<(...args: unknown[]) => Record<string, unknown>>(
  () => ({ scale: 2, backgroundColor: '#161513' }),
);

vi.mock('../../utils/exportCapture', async () => {
  const actual = await vi.importActual<typeof import('../../utils/exportCapture')>('../../utils/exportCapture');
  return {
    ...actual,
    captureElementToPngDataUrl: (...args: unknown[]) => captureMock(...args),
    buildExportHtml2CanvasOptions: (...args: unknown[]) => buildOptionsMock(...args),
  };
});

import SummaryExportApp, {
  type SummaryExportInternalAPI,
} from './SummaryExportApp';

const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const makeDailyPayload = (): SummaryExportPayload => ({
  template: 'daily',
  window: {
    allowed: true,
    template: 'daily',
    startDate: '2026-12-25',
    endDate: '2026-12-25',
    effectiveEndDate: '2026-12-25',
    fileNameToken: '2026-12-25',
  },
  payload: {
    date: '2026-12-25',
    stats: {
      focus: '1h',
      words: 20,
      completion: '1/1',
      tomorrow: 0,
    },
    focusLogs: [],
    tasks: [],
    habits: [],
    habitRecords: [],
    habitStreaks: {},
    journal: '测试内容 ![远程图](https://evil.example/a.png)',
    tomorrowTasks: [],
    username: '测试用户',
    dietRecords: [],
    sectionVisibility: DEFAULT_DAILY_SUMMARY_SECTIONS,
    dayStartHour: 0,
    dailyQuote: '稳步前行',
    mediaPaths: [],
  },
});

describe('SummaryExportApp', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    window.history.pushState({}, '', '/');
    delete (window as Window & { summaryExportInternal?: SummaryExportInternalAPI }).summaryExportInternal;
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-color-mode');
  });

  it('loads job payload, applies explicit theme/colorMode, strips remote images in localOnly mode, and submits captured PNG', async () => {
    window.history.pushState({}, '', '/?summary-export=1&jobId=job-123');
    captureMock.mockResolvedValueOnce(VALID_PNG_DATA_URL);

    // jsdom does not decode data URLs via HTMLImageElement; trigger onload deterministically
    class FakeImage {
      naturalWidth = 1080;
      naturalHeight = 1600;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);

    const submitResult = vi.fn();
    const submitError = vi.fn();
    const getJobPayload = vi.fn(async () => ({
      jobId: 'job-123',
      template: 'daily' as const,
      payload: makeDailyPayload(),
      theme: 'sunset' as const,
      colorMode: 'dark' as const,
      localOnly: true,
    }));

    (window as Window & { summaryExportInternal?: SummaryExportInternalAPI }).summaryExportInternal = {
      getJobPayload,
      submitResult,
      submitError,
    };

    render(<SummaryExportApp />);

    await waitFor(() => {
      expect(submitResult).toHaveBeenCalledTimes(1);
    });

    expect(getJobPayload).toHaveBeenCalledWith('job-123');
    expect(document.documentElement.getAttribute('data-theme')).toBe('sunset');
    expect(document.documentElement.getAttribute('data-color-mode')).toBe('dark');
    expect(screen.queryByText(/evil\.example/)).not.toBeInTheDocument();
    expect(screen.getByText(/已省略网络图片：远程图/)).toBeInTheDocument();
    expect(submitResult).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: 'job-123',
        dataUrl: VALID_PNG_DATA_URL,
      }),
    );
    expect(submitError).not.toHaveBeenCalled();
  });

  it('reports error via submitError when jobId is missing', async () => {
    window.history.pushState({}, '', '/?summary-export=1');
    const submitError = vi.fn();
    (window as Window & { summaryExportInternal?: SummaryExportInternalAPI }).summaryExportInternal = {
      getJobPayload: vi.fn(),
      submitResult: vi.fn(),
      submitError,
    };

    render(<SummaryExportApp />);

    await waitFor(() => {
      expect(submitError).toHaveBeenCalledTimes(1);
    });
    expect(submitError).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: 'RENDERER_CRASHED',
      }),
    );
  });

  it('clears thumbnail decode handlers and timer when unmounted mid-decode', async () => {
    window.history.pushState({}, '', '/?summary-export=1&jobId=job-abort');
    captureMock.mockResolvedValueOnce(VALID_PNG_DATA_URL);

    interface MockImageState {
      naturalWidth: number;
      naturalHeight: number;
      onload: (() => void) | null;
      onerror: (() => void) | null;
      src: string;
    }
    const createdImages: MockImageState[] = [];
    class HangingImage {
      private readonly state: MockImageState = {
        naturalWidth: 0,
        naturalHeight: 0,
        onload: null,
        onerror: null,
        src: '',
      };
      constructor() {
        createdImages.push(this.state);
      }
      get naturalWidth() {
        return this.state.naturalWidth;
      }
      set naturalWidth(value: number) {
        this.state.naturalWidth = value;
      }
      get naturalHeight() {
        return this.state.naturalHeight;
      }
      set naturalHeight(value: number) {
        this.state.naturalHeight = value;
      }
      get onload() {
        return this.state.onload;
      }
      set onload(handler: (() => void) | null) {
        this.state.onload = handler;
      }
      get onerror() {
        return this.state.onerror;
      }
      set onerror(handler: (() => void) | null) {
        this.state.onerror = handler;
      }
      get src() {
        return this.state.src;
      }
      set src(value: string) {
        this.state.src = value;
      }
    }
    vi.stubGlobal('Image', HangingImage);

    const submitResult = vi.fn();
    const submitError = vi.fn();
    (window as Window & { summaryExportInternal?: SummaryExportInternalAPI }).summaryExportInternal = {
      getJobPayload: vi.fn(async () => ({
        jobId: 'job-abort',
        template: 'daily' as const,
        payload: makeDailyPayload(),
        theme: 'emerald' as const,
        colorMode: 'light' as const,
        localOnly: true,
      })),
      submitResult,
      submitError,
    };

    const { unmount } = render(<SummaryExportApp />);
    await waitFor(() => {
      expect(createdImages).toHaveLength(1);
    });

    unmount();
    expect(createdImages[0].onload).toBeNull();
    expect(createdImages[0].onerror).toBeNull();
    expect(createdImages[0].src).toBe('');
    expect(submitResult).not.toHaveBeenCalled();
  });
});
