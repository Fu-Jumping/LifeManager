import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ThemeContext, type ThemeContextType, type ThemeMode } from '../../context/ThemeContext';
import DailySummaryExport from '../../components/DailySummaryExport';
import WeeklySummaryExport from '../../components/WeeklySummaryExport';
import MonthlySummaryExport from '../../components/MonthlySummaryExport';
import RangeSummaryExport from '../../components/RangeSummaryExport';
import {
  getExportPalette,
  resolveExportColorMode,
  resolveExportTheme,
  type ExportColorMode,
} from '../../components/summary-export/exportThemeTokens';
import type {
  SummaryExportPayload,
  SummaryExportTemplate,
} from '../../shared/summaryAggregation';
import { releaseBootSplash } from '../../startup/bootSplashBridge';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import {
  buildExportHtml2CanvasOptions,
  captureElementToPngDataUrl,
  ExportTooLargeError,
} from '../../utils/exportCapture';

export interface SummaryExportRenderJob {
  jobId: string;
  template: SummaryExportTemplate;
  payload: SummaryExportPayload;
  theme: ThemeMode;
  colorMode: ExportColorMode;
  localOnly: boolean;
}

export interface SummaryExportInternalAPI {
  getJobPayload: (jobId: string) => Promise<SummaryExportRenderJob>;
  submitResult: (payload: {
    jobId: string;
    dataUrl: string;
    width: number;
    height: number;
    thumbnailDataUrl?: string;
  }) => void;
  submitError: (payload: {
    jobId: string;
    errorCode: string;
    errorMessage: string;
  }) => void;
}

type SummaryExportWindow = Window & {
  summaryExportInternal?: SummaryExportInternalAPI;
  __lmMarkRendererMounted?: () => void;
};

const MAX_THUMBNAIL_WIDTH = 320;
const MAX_THUMBNAIL_CROP_HEIGHT = 640;
const MAX_THUMBNAIL_BYTES = 48 * 1024;
const THUMBNAIL_DECODE_TIMEOUT_MS = 1_500;
const PNG_DATA_URL_PREFIX = /^data:image\/png;base64,/i;

const isRemoteHttpUrl = (value: string): boolean =>
  /^(?:https?:\/\/|\/\/)/i.test(value.trim());

/**
 * localOnly 模式下在渲染前剥离 Markdown 中的外链图片，避免触发任何外网加载。
 */
const stripRemoteImagesFromMarkdown = (markdown: string): string => {
  if (typeof markdown !== 'string' || !markdown) {
    return '';
  }
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  const sanitizeLine = (line: string): string => {
    let out = line.replace(
      /!\[([^\]]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+(?:\([^)\s]*\)[^)\s]*)*))([^)\n]*)\)/g,
      (full, alt: string, angleUrl: string | undefined, plainUrl: string | undefined) => {
        const rawUrl = (angleUrl ?? plainUrl ?? '').trim();
        if (!isRemoteHttpUrl(rawUrl)) return full;
        const label = alt.trim();
        return label ? `[已省略网络图片：${label}]` : '[已省略网络图片]';
      },
    );
    out = out.replace(
      /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi,
      (full, dUrl: string | undefined, sUrl: string | undefined, uUrl: string | undefined) => {
        const rawUrl = (dUrl ?? sUrl ?? uUrl ?? '').trim();
        if (!isRemoteHttpUrl(rawUrl)) return full;
        return '[已省略网络图片]';
      },
    );
    return out;
  };

  return lines
    .map((line) => {
      const trimmed = line.trimStart();
      if (fenceChar) {
        let run = 0;
        while (run < trimmed.length && trimmed[run] === fenceChar) {
          run += 1;
        }
        if (run >= fenceLen && trimmed.slice(run).trim().length === 0) {
          fenceChar = null;
          fenceLen = 0;
        }
        return line;
      }
      if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
        const ch = trimmed[0] as '`' | '~';
        let run = 0;
        while (run < trimmed.length && trimmed[run] === ch) {
          run += 1;
        }
        if (run >= 3) {
          fenceChar = ch;
          fenceLen = run;
          return line;
        }
      }
      return sanitizeLine(line);
    })
    .join('\n');
};

const sanitizeRenderPayloadForLocalOnly = (
  payload: SummaryExportPayload,
): SummaryExportPayload => {
  if (payload.template === 'daily') {
    return {
      ...payload,
      payload: {
        ...payload.payload,
        journal: stripRemoteImagesFromMarkdown(payload.payload.journal),
        dietRecords: (payload.payload.dietRecords ?? []).map((record) => ({
          ...record,
          image: typeof record.image === 'string' && isRemoteHttpUrl(record.image)
            ? undefined
            : record.image,
        })),
      },
    };
  }

  if (payload.template === 'weekly') {
    return {
      ...payload,
      payload: {
        ...payload.payload,
        reviewContent: stripRemoteImagesFromMarkdown(payload.payload.reviewContent),
        nextWeekPlan: stripRemoteImagesFromMarkdown(payload.payload.nextWeekPlan),
      },
    };
  }

  return payload;
};

const readPngDimensionsFromDataUrl = (
  dataUrl: string,
): { width: number; height: number } | null => {
  if (!PNG_DATA_URL_PREFIX.test(dataUrl)) return null;
  const base64 = dataUrl.replace(PNG_DATA_URL_PREFIX, '').slice(0, 64);
  if (base64.length < 32) return null;
  try {
    const binary = window.atob(base64.slice(0, Math.floor(base64.length / 4) * 4));
    if (binary.length < 24) return null;
    if (
      binary.charCodeAt(12) !== 0x49
      || binary.charCodeAt(13) !== 0x48
      || binary.charCodeAt(14) !== 0x44
      || binary.charCodeAt(15) !== 0x52
    ) {
      return null;
    }
    const width =
      ((binary.charCodeAt(16) << 24)
        | (binary.charCodeAt(17) << 16)
        | (binary.charCodeAt(18) << 8)
        | binary.charCodeAt(19)) >>> 0;
    const height =
      ((binary.charCodeAt(20) << 24)
        | (binary.charCodeAt(21) << 16)
        | (binary.charCodeAt(22) << 8)
        | binary.charCodeAt(23)) >>> 0;
    if (width > 0 && height > 0) {
      return { width, height };
    }
  } catch {
    // ignore decode errors
  }
  return null;
};

const createThumbnailFromPngDataUrl = async (
  pngDataUrl: string,
  signal?: AbortSignal,
): Promise<{ width: number; height: number; thumbnailDataUrl?: string }> => {
  const ihdrDims = readPngDimensionsFromDataUrl(pngDataUrl);

  if (signal?.aborted || typeof Image === 'undefined' || typeof document === 'undefined') {
    return {
      width: ihdrDims?.width ?? 0,
      height: ihdrDims?.height ?? 0,
    };
  }

  return new Promise((resolve) => {
    const img = new Image();
    let done = false;
    let timer: number | null = null;
    const onAbort = () => {
      finish(ihdrDims?.width ?? 0, ihdrDims?.height ?? 0, undefined);
    };
    const finish = (width: number, height: number, thumbnailDataUrl?: string) => {
      if (done) return;
      done = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      signal?.removeEventListener('abort', onAbort);
      img.onload = null;
      img.onerror = null;
      try {
        img.src = '';
      } catch {
        // ignore read-only test stubs
      }
      resolve({ width, height, thumbnailDataUrl });
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    timer = window.setTimeout(() => {
      finish(ihdrDims?.width ?? 0, ihdrDims?.height ?? 0, undefined);
    }, THUMBNAIL_DECODE_TIMEOUT_MS);

    img.onload = () => {
      if (done) return;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      const naturalWidth = img.naturalWidth || ihdrDims?.width || 0;
      const naturalHeight = img.naturalHeight || ihdrDims?.height || 0;
      if (naturalWidth <= 0 || naturalHeight <= 0) {
        finish(naturalWidth, naturalHeight, undefined);
        return;
      }

      try {
        const targetWidth = Math.min(MAX_THUMBNAIL_WIDTH, naturalWidth);
        const scaledHeight = Math.max(1, Math.round((naturalHeight * targetWidth) / naturalWidth));
        const cropHeight = Math.min(MAX_THUMBNAIL_CROP_HEIGHT, scaledHeight);
        const sourceCropHeight = Math.min(
          naturalHeight,
          Math.max(1, Math.round((cropHeight * naturalWidth) / targetWidth)),
        );

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = cropHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(naturalWidth, naturalHeight, undefined);
          return;
        }
        ctx.drawImage(
          img,
          0,
          0,
          naturalWidth,
          sourceCropHeight,
          0,
          0,
          targetWidth,
          cropHeight,
        );

        let thumbnailDataUrl: string | undefined;
        for (const quality of [0.78, 0.62, 0.46, 0.32]) {
          const candidate = canvas.toDataURL('image/jpeg', quality);
          if (candidate.startsWith('data:image/jpeg;base64,') && candidate.length <= MAX_THUMBNAIL_BYTES) {
            thumbnailDataUrl = candidate;
            break;
          }
        }
        canvas.width = 0;
        canvas.height = 0;
        finish(naturalWidth, naturalHeight, thumbnailDataUrl);
      } catch {
        finish(naturalWidth, naturalHeight, undefined);
      }
    };

    img.onerror = () => {
      finish(ihdrDims?.width ?? 0, ihdrDims?.height ?? 0, undefined);
    };

    img.src = pngDataUrl;
  });
};

const waitForLayoutPaint = async (): Promise<void> => {
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
};

const noopAsync = async () => undefined;

const SummaryExportApp: React.FC = () => {
  const searchParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const jobId = useMemo(() => (searchParams.get('jobId') || '').trim(), [searchParams]);

  const [job, setJob] = useState<SummaryExportRenderJob | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const posterHostRef = useRef<HTMLDivElement | null>(null);
  const submittedJobIdRef = useRef<string | null>(null);

  useEffect(() => {
    const win = window as SummaryExportWindow;
    win.__lmMarkRendererMounted?.();
    releaseBootSplash();

    let cancelled = false;
    const bridge = win.summaryExportInternal;

    if (!jobId || !bridge?.getJobPayload) {
      const msg = '缺少总结导出任务标识或导出桥接接口不可用';
      setErrorMessage(msg);
      if (submittedJobIdRef.current !== (jobId || '__missing__')) {
        submittedJobIdRef.current = jobId || '__missing__';
        bridge?.submitError?.({
          jobId,
          errorCode: 'RENDERER_CRASHED',
          errorMessage: msg,
        });
      }
      return undefined;
    }

    void bridge
      .getJobPayload(jobId)
      .then((loadedJob) => {
        if (cancelled) return;
        const resolvedTheme = resolveExportTheme(loadedJob.theme);
        const resolvedColorMode = resolveExportColorMode(loadedJob.colorMode);
        const preparedPayload = loadedJob.localOnly
          ? sanitizeRenderPayloadForLocalOnly(loadedJob.payload)
          : loadedJob.payload;
        setJob({
          ...loadedJob,
          theme: resolvedTheme,
          colorMode: resolvedColorMode,
          payload: preparedPayload,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = toAppUserFriendlyError(err, '获取总结导出任务失败');
        setErrorMessage(msg);
        if (submittedJobIdRef.current !== jobId) {
          submittedJobIdRef.current = jobId;
          bridge.submitError({
            jobId,
            errorCode: 'RENDERER_CRASHED',
            errorMessage: msg,
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [jobId]);

  const palette = useMemo(
    () => (job ? getExportPalette(job.theme, job.colorMode) : getExportPalette('emerald', 'light')),
    [job],
  );

  const explicitThemeContext = useMemo<ThemeContextType>(() => {
    const resolvedTheme: ThemeMode = job?.theme ?? 'emerald';
    const resolvedColorMode: ExportColorMode = job?.colorMode ?? 'light';
    return {
      currentTheme: resolvedTheme,
      resolvedTheme,
      isDarkMode: resolvedColorMode === 'dark',
      userTheme: resolvedTheme,
      colorModePref: resolvedColorMode,
      resolvedColorMode,
      themeAccent: resolvedTheme,
      themeTimeAuto: false,
      tempColorOverride: null,
      setAppearanceMode: noopAsync,
      setThemeAccent: noopAsync,
      setThemeTimeAuto: noopAsync,
      toggleTempColorMode: async () => ({
        mode: resolvedColorMode,
        message: '',
        isTempOverride: false,
      }),
    };
  }, [job]);

  useEffect(() => {
    if (!job) return undefined;
    const docEl = document.documentElement;
    const bodyEl = document.body;
    const rootEl = document.getElementById('root');

    docEl.setAttribute('data-theme', job.theme);
    docEl.setAttribute('data-color-mode', job.colorMode);
    docEl.style.colorScheme = job.colorMode;
    docEl.style.backgroundColor = palette.bg;
    docEl.style.height = 'auto';
    docEl.style.overflow = 'visible';

    if (bodyEl) {
      bodyEl.setAttribute('data-theme', job.theme);
      bodyEl.setAttribute('data-color-mode', job.colorMode);
      bodyEl.style.colorScheme = job.colorMode;
      bodyEl.style.backgroundColor = palette.bg;
      bodyEl.style.margin = '0';
      bodyEl.style.padding = '0';
      bodyEl.style.height = 'auto';
      bodyEl.style.overflow = 'visible';
    }
    if (rootEl) {
      rootEl.style.height = 'auto';
      rootEl.style.overflow = 'visible';
    }

    return undefined;
  }, [job, palette.bg]);

  useEffect(() => {
    if (!job) return undefined;
    if (submittedJobIdRef.current === job.jobId) return undefined;

    let cancelled = false;
    const abortController = new AbortController();
    const win = window as SummaryExportWindow;
    const bridge = win.summaryExportInternal;

    const runCapture = async () => {
      const hostEl = posterHostRef.current;
      if (!hostEl) {
        throw new Error('总结导出容器未就绪');
      }

      await waitForLayoutPaint();
      if (cancelled) return;

      const posterEl = hostEl.querySelector<HTMLElement>('.lm-export-poster') ?? hostEl;
      const html2canvasOptions = buildExportHtml2CanvasOptions(posterEl, {
        scale: 2,
        backgroundColor: palette.bg,
      });

      const dataUrl = await captureElementToPngDataUrl(posterEl, {
        frameCount: 2,
        html2canvas: html2canvasOptions,
      });
      if (cancelled) return;

      const measured = await createThumbnailFromPngDataUrl(dataUrl, abortController.signal);
      if (cancelled) return;

      if (submittedJobIdRef.current !== job.jobId) {
        submittedJobIdRef.current = job.jobId;
        bridge?.submitResult({
          jobId: job.jobId,
          dataUrl,
          width: measured.width || Math.ceil(posterEl.getBoundingClientRect().width) * 2,
          height: measured.height || Math.ceil(posterEl.scrollHeight || posterEl.getBoundingClientRect().height) * 2,
          ...(measured.thumbnailDataUrl ? { thumbnailDataUrl: measured.thumbnailDataUrl } : {}),
        });
      }
    };

    void runCapture().catch((err) => {
      if (cancelled) return;
      const errorCode = err instanceof ExportTooLargeError ? 'EXPORT_TOO_LARGE' : 'RENDERER_CRASHED';
      const msg = err instanceof ExportTooLargeError
        ? err.message
        : toAppUserFriendlyError(err, '总结图渲染与捕获失败');
      setErrorMessage(msg);
      if (submittedJobIdRef.current !== job.jobId) {
        submittedJobIdRef.current = job.jobId;
        bridge?.submitError({
          jobId: job.jobId,
          errorCode,
          errorMessage: msg,
        });
      }
    });

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [job, palette.bg]);

  const renderPoster = () => {
    if (!job) return null;
    const data = job.payload;

    if (data.template === 'daily') {
      const p = data.payload;
      return (
        <DailySummaryExport
          date={p.date}
          stats={p.stats}
          focusLogs={p.focusLogs}
          tasks={p.tasks}
          habits={p.habits}
          habitRecords={p.habitRecords}
          habitStreaks={p.habitStreaks}
          journal={p.journal}
          tomorrowTasks={p.tomorrowTasks}
          theme={job.theme}
          colorMode={job.colorMode}
          username={p.username}
          sleep={p.sleep}
          previousSleep={p.previousSleep}
          dietRecords={p.dietRecords}
          waterRecord={p.waterRecord}
          sectionVisibility={p.sectionVisibility}
          dayStartHour={p.dayStartHour}
          dailyQuote={p.dailyQuote}
        />
      );
    }

    if (data.template === 'weekly') {
      const p = data.payload;
      return (
        <WeeklySummaryExport
          startDate={p.startDate}
          endDate={p.endDate}
          stats={p.stats}
          dailyFocus={p.dailyFocus}
          tagDistribution={p.tagDistribution}
          habits={p.habits}
          sleepStats={p.sleepStats}
          dietStats={p.dietStats}
          reviewContent={p.reviewContent}
          nextWeekPlan={p.nextWeekPlan}
          progressTasks={p.progressTasks}
          aiReflection={p.aiReflection}
          usedSnapshotFallback={p.usedSnapshotFallback}
          theme={job.theme}
          colorMode={job.colorMode}
          username={p.username}
          dayStartHour={p.dayStartHour}
          startOfWeek={p.startOfWeek}
          logicalToday={p.logicalToday}
        />
      );
    }

    if (data.template === 'monthly') {
      const p = data.payload;
      return (
        <MonthlySummaryExport
          startDate={p.startDate}
          endDate={p.endDate}
          stats={p.stats}
          dailyFocus={p.dailyFocus}
          tagDistribution={p.tagDistribution}
          habits={p.habits}
          sleepStats={p.sleepStats}
          dietStats={p.dietStats}
          progressTasks={p.progressTasks}
          theme={job.theme}
          colorMode={job.colorMode}
          username={p.username}
          dayStartHour={p.dayStartHour}
          startOfWeek={p.startOfWeek}
          logicalToday={p.logicalToday}
        />
      );
    }

    const p = data.payload;
    return (
      <RangeSummaryExport
        startDate={p.startDate}
        endDate={p.endDate}
        stats={p.stats}
        dailyFocus={p.dailyFocus}
        tagDistribution={p.tagDistribution}
        habits={p.habits}
        sleepStats={p.sleepStats}
        dietStats={p.dietStats}
        progressTasks={p.progressTasks}
        theme={job.theme}
        colorMode={job.colorMode}
        username={p.username}
        dayStartHour={p.dayStartHour}
        startOfWeek={p.startOfWeek}
        logicalToday={p.logicalToday}
      />
    );
  };

  return (
    <ThemeContext.Provider value={explicitThemeContext}>
      <div
        data-testid="summary-export-app"
        style={{
          minHeight: '100vh',
          width: 1080,
          margin: 0,
          padding: 0,
          backgroundColor: palette.bg,
          overflow: 'visible',
        }}
      >
        {errorMessage ? (
          <div
            role="alert"
            data-testid="summary-export-error"
            style={{ padding: 32, color: palette.danger, fontSize: 14 }}
          >
            {errorMessage}
          </div>
        ) : null}

        {job ? (
          <div
            ref={posterHostRef}
            data-export-capture-host="true"
            data-testid="summary-export-poster-host"
            style={{ width: 1080, overflow: 'visible' }}
          >
            {renderPoster()}
          </div>
        ) : null}
      </div>
    </ThemeContext.Provider>
  );
};

export default SummaryExportApp;
