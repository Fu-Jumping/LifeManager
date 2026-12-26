import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runExportWithDefaultPath } from '../defaultExportPathFlow';
import {
  buildExportHtml2CanvasOptions,
  captureElementToPngDataUrl,
  waitForExportCaptureReady,
} from '../exportCapture';

const { html2canvasMock } = vi.hoisted(() => ({
  html2canvasMock: vi.fn(),
}));

vi.mock('html2canvas', () => ({
  default: html2canvasMock,
}));

const ANCHOR_NOW_ISO = '2026-12-02T10:00:00.000Z';

describe('Batch 3D M3: Export flow & capture regressions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(ANCHOR_NOW_ISO));
    html2canvasMock.mockReset();
    html2canvasMock.mockImplementation(async () => ({
      width: 1080,
      height: 1100,
      toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  describe('AUD-231: error-code-gated default path reset & single 6s image timeout budget', () => {
    it('does not prompt to reset default path on non-directory SAVE_IMAGE_FAILED errors, but prompts on ENOENT/EACCES', async () => {
      const confirm = vi.fn(() => ({ destroy: vi.fn() }));
      const notify = vi.fn();

      await runExportWithDefaultPath({
        exportPath: 'E:/exports',
        confirm,
        selectFolder: vi.fn(),
        persistExportPath: vi.fn(async () => undefined),
        saveImage: vi.fn(async () => ({
          canceled: false,
          success: false,
          errorCode: 'SAVE_IMAGE_FAILED',
          error: '图片编码异常，无法保存',
        })),
        notify,
        dataUrl: 'data:image/png;base64,abc',
        fileName: 'summary.png',
      });

      expect(notify).toHaveBeenCalledWith('error', '图片编码异常，无法保存');
      expect(confirm).not.toHaveBeenCalled();

      confirm.mockClear();
      notify.mockClear();

      await runExportWithDefaultPath({
        exportPath: 'E:/exports',
        confirm,
        selectFolder: vi.fn(),
        persistExportPath: vi.fn(async () => undefined),
        saveImage: vi.fn(async () => ({
          canceled: false,
          success: false,
          errorCode: 'ENOENT',
          error: '默认导出目录不存在',
        })),
        notify,
        dataUrl: 'data:image/png;base64,abc',
        fileName: 'summary.png',
      });

      expect(notify).toHaveBeenCalledWith('error', '默认导出目录不存在');
      expect(confirm).toHaveBeenCalledTimes(1);
    });

    it('enforces a single shared 6s timeout budget across decode() and load/error fallback', async () => {
      const container = document.createElement('div');
      const img = document.createElement('img');
      Object.defineProperty(img, 'src', { configurable: true, value: 'lifemanager-file://slow.png' });
      Object.defineProperty(img, 'complete', { configurable: true, value: false });
      Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 0 });
      img.decode = vi.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            setTimeout(() => reject(new Error('decode stalled')), 4_500);
          }),
      );
      container.appendChild(img);
      document.body.appendChild(container);

      let settled = false;
      const readyPromise = waitForExportCaptureReady(container, 1).then(() => {
        settled = true;
      });

      await vi.advanceTimersByTimeAsync(5_900);
      expect(settled).toBe(false);

      // Total elapsed 6,100 ms (well below 4,500 + 6,000 = 10,500 ms or 12,000 ms)
      await vi.advanceTimersByTimeAsync(200);
      expect(settled).toBe(true);
      await readyPromise;
    });
  });

  describe('AUD-299: post-load dynamic height for auto-measured buildExportHtml2CanvasOptions', () => {
    it('uses post-load shrunk dynamicHeight instead of locking pre-load measured height', async () => {
      const el = document.createElement('div');
      let currentHeight = 1500;
      Object.defineProperty(el, 'scrollHeight', {
        configurable: true,
        get: () => currentHeight,
      });
      el.getBoundingClientRect = () =>
        ({
          width: 1080,
          height: currentHeight,
          top: 0,
          left: 0,
          right: 1080,
          bottom: currentHeight,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect;
      document.body.appendChild(el);

      const autoOpts = buildExportHtml2CanvasOptions(el);
      expect(autoOpts.height).toBe(1500);

      currentHeight = 1100;
      const capturePromise = captureElementToPngDataUrl(el, {
        frameCount: 1,
        html2canvas: autoOpts,
      });
      await vi.advanceTimersByTimeAsync(100);
      await capturePromise;

      expect(html2canvasMock).toHaveBeenCalledTimes(1);
      const passedOpts = html2canvasMock.mock.calls[0]?.[1];
      expect(passedOpts?.height).toBe(1100);
      expect(passedOpts?.windowHeight).toBe(1100);

      // Explicit caller-provided height still acts as a floor via Math.max
      html2canvasMock.mockClear();
      const explicitPromise = captureElementToPngDataUrl(el, {
        frameCount: 1,
        html2canvas: { width: 1080, height: 1600 },
      });
      await vi.advanceTimersByTimeAsync(100);
      await explicitPromise;

      expect(html2canvasMock.mock.calls[0]?.[1]?.height).toBe(1600);
    });
  });
});
