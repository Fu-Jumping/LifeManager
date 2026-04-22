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

    await expect(capturePromise).resolves.toBe('data:image/png;base64,captured');
    expect(html2canvasMock).toHaveBeenCalledWith(element, { backgroundColor: null });
  });

  it('moves marked hidden export hosts back into view inside the cloned document before capture', async () => {
    const host = document.createElement('div');
    host.setAttribute('data-export-capture-host', 'true');
    host.style.position = 'fixed';
    host.style.top = '0';
    host.style.left = '-9999px';
    host.style.zIndex = '-1';

    const element = document.createElement('div');
    element.textContent = 'hidden export';
    host.appendChild(element);
    document.body.appendChild(host);

    html2canvasMock.mockImplementation(async (_element: HTMLElement, options?: { onclone?: (doc: Document) => void | Promise<void> }) => {
      const clonedDocument = document.implementation.createHTMLDocument('clone');
      clonedDocument.body.innerHTML = host.outerHTML;

      await options?.onclone?.(clonedDocument);

      const clonedHost = clonedDocument.querySelector<HTMLElement>('[data-export-capture-host-active]');
      expect(clonedHost).not.toBeNull();
      expect(clonedHost?.style.position).toBe('fixed');
      expect(clonedHost?.style.top).toBe('0px');
      expect(clonedHost?.style.left).toBe('0px');
      expect(clonedHost?.style.zIndex).toBe('0');

      return {
        toDataURL: () => 'data:image/png;base64,cloned',
      };
    });

    await expect(captureElementToPngDataUrl(element)).resolves.toBe('data:image/png;base64,cloned');

    expect(element.hasAttribute('data-export-capture-target')).toBe(false);
    expect(host.hasAttribute('data-export-capture-host-active')).toBe(false);
  });
});
