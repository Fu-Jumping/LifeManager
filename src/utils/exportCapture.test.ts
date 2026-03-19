import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { html2canvasMock } = vi.hoisted(() => ({
  html2canvasMock: vi.fn(),
}));

vi.mock('html2canvas', () => ({
  default: html2canvasMock,
}));

import { captureElementToPngDataUrl } from './exportCapture';

const createDeferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const flushMicrotasks = async (count = 3) => {
  for (let index = 0; index < count; index += 1) {
    await Promise.resolve();
  }
};

describe('captureElementToPngDataUrl', () => {
  const originalRequestAnimationFrame = window.requestAnimationFrame;
  const originalFonts = (document as Document & { fonts?: FontFaceSet }).fonts;

  beforeEach(() => {
    html2canvasMock.mockReset();
    html2canvasMock.mockResolvedValue({
      toDataURL: () => 'data:image/png;base64,captured',
    });
  });

  afterEach(() => {
    window.requestAnimationFrame = originalRequestAnimationFrame;

    if (originalFonts === undefined) {
      delete (document as Document & { fonts?: FontFaceSet }).fonts;
    } else {
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: originalFonts,
      });
    }
  });

  it('waits for fonts, images, and layout frames before capturing', async () => {
    const fontReady = createDeferred<void>();
    const imageReady = createDeferred<void>();
    const frameCallbacks: FrameRequestCallback[] = [];

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: fontReady.promise },
    });

    window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      frameCallbacks.push(callback);
      return frameCallbacks.length;
    });

    const element = document.createElement('div');
    const image = document.createElement('img');
    image.src = 'https://example.com/chart.png';
    Object.defineProperty(image, 'complete', {
      configurable: true,
      get: () => false,
    });
    (image as HTMLImageElement & { decode: () => Promise<void> }).decode = vi.fn(() => imageReady.promise);
    element.appendChild(image);

    const capturePromise = captureElementToPngDataUrl(element, {
      frameCount: 2,
      html2canvas: { backgroundColor: null },
    });

    await flushMicrotasks();
    expect(html2canvasMock).not.toHaveBeenCalled();

    fontReady.resolve();
    await flushMicrotasks();
    expect((image as HTMLImageElement & { decode: ReturnType<typeof vi.fn> }).decode).toHaveBeenCalledTimes(1);
    expect(html2canvasMock).not.toHaveBeenCalled();

    imageReady.resolve();
    await flushMicrotasks();
    expect(frameCallbacks).toHaveLength(1);
    expect(html2canvasMock).not.toHaveBeenCalled();

    const firstFrame = frameCallbacks.shift();
    expect(firstFrame).toBeTypeOf('function');
    firstFrame?.(16);
    await flushMicrotasks();
    expect(frameCallbacks).toHaveLength(1);
    expect(html2canvasMock).not.toHaveBeenCalled();

    const secondFrame = frameCallbacks.shift();
    expect(secondFrame).toBeTypeOf('function');
    secondFrame?.(32);
    await flushMicrotasks();

    expect(html2canvasMock).toHaveBeenCalledWith(element, { backgroundColor: null });
    await expect(capturePromise).resolves.toBe('data:image/png;base64,captured');
  });
});
