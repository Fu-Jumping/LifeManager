import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { html2canvasMock } = vi.hoisted(() => ({
  html2canvasMock: vi.fn(),
}));

vi.mock('html2canvas', () => ({
  default: html2canvasMock,
}));

import { buildExportHtml2CanvasOptions, captureElementToPngDataUrl, ExportCancelledError } from './exportCapture';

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
    document.body.innerHTML = '';
    window.requestAnimationFrame = originalRequestAnimationFrame;

    if (originalFonts === undefined) {
      delete (document as unknown as { fonts?: FontFaceSet }).fonts;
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
    document.body.appendChild(element);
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
    host.style.width = '1600px';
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
      expect(clonedHost?.style.width).toBe('1600px');
      expect(clonedHost?.style.overflow).toBe('visible');
      expect(clonedHost?.style.zIndex).toBe('0');

      return {
        toDataURL: () => 'data:image/png;base64,cloned',
      };
    });

    await expect(captureElementToPngDataUrl(element)).resolves.toBe('data:image/png;base64,cloned');

    expect(element.hasAttribute('data-export-capture-target')).toBe(false);
    expect(host.hasAttribute('data-export-capture-host-active')).toBe(false);
  });

  it('uses the explicit html2canvas width for cloned hidden hosts even when scrollWidth is inflated', async () => {
    const host = document.createElement('div');
    host.setAttribute('data-export-capture-host', 'true');
    host.style.position = 'fixed';
    host.style.top = '0';
    host.style.left = '-9999px';
    host.style.width = '1600px';

    const element = document.createElement('div');
    host.appendChild(element);
    document.body.appendChild(host);

    Object.defineProperty(element, 'scrollWidth', {
      configurable: true,
      value: 1761,
    });
    element.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1600,
      bottom: 3200,
      width: 1600,
      height: 3200,
      toJSON: () => ({}),
    });

    html2canvasMock.mockImplementation(async (_element: HTMLElement, options?: { onclone?: (doc: Document) => void | Promise<void> }) => {
      const clonedDocument = document.implementation.createHTMLDocument('clone');
      clonedDocument.body.innerHTML = host.outerHTML;

      await options?.onclone?.(clonedDocument);

      const clonedHost = clonedDocument.querySelector<HTMLElement>('[data-export-capture-host-active]');
      expect(clonedHost?.style.width).toBe('1600px');

      return {
        toDataURL: () => 'data:image/png;base64,cloned-width',
      };
    });

    await expect(
      captureElementToPngDataUrl(element, {
        html2canvas: {
          width: 1600,
          windowWidth: 1600,
          height: 3200,
          windowHeight: 3200,
        },
      }),
    ).resolves.toBe('data:image/png;base64,cloned-width');
  });

  it('downscales when the requested capture area exceeds the pixel budget', async () => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    element.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1600,
      bottom: 12000,
      width: 1600,
      height: 12000,
      toJSON: () => ({}),
    });

    html2canvasMock.mockResolvedValue({ toDataURL: () => 'data:image/png;base64,downscaled' });

    await expect(
      captureElementToPngDataUrl(element, {
        html2canvas: { width: 1600, height: 12000, scale: 2 },
      }),
    ).resolves.toBe('data:image/png;base64,downscaled');

    expect(html2canvasMock).toHaveBeenCalledWith(element, expect.objectContaining({ scale: 1 }));
  });

  it('throws ExportTooLargeError when even scale 1 exceeds the pixel budget', async () => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    element.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1600,
      bottom: 50000,
      width: 1600,
      height: 50000,
      toJSON: () => ({}),
    });

    await expect(
      captureElementToPngDataUrl(element, {
        html2canvas: { width: 1600, height: 50000, scale: 2 },
      }),
    ).rejects.toThrow('导出内容过长');

    expect(html2canvasMock).not.toHaveBeenCalled();
  });

  it('buildExportHtml2CanvasOptions uses the element rect width, not an inflated scrollWidth', () => {
    const element = document.createElement('div');
    Object.defineProperty(element, 'scrollWidth', {
      configurable: true,
      value: 1761,
    });
    element.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1600,
      bottom: 3200,
      width: 1600,
      height: 3200,
      toJSON: () => ({}),
    });

    const options = buildExportHtml2CanvasOptions(element);
    expect(options.width).toBe(1600);
    expect(options.windowWidth).toBe(1600);
    expect(options.height).toBe(3200);
    expect(options.useCORS).toBe(true);
    expect(options.scale).toBe(2);
    expect(options.backgroundColor).toBe('#ffffff');
  });

  it('buildExportHtml2CanvasOptions resolves computed dark backgroundColor and defaults fallback width to 1080', () => {
    const element = document.createElement('div');
    const getComputedStyleSpy = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      backgroundColor: 'color(srgb 0.086275 0.082353 0.07451 / 1)',
    } as CSSStyleDeclaration);

    const options = buildExportHtml2CanvasOptions(element);
    expect(options.width).toBe(1080);
    expect(options.windowWidth).toBe(1080);
    expect(options.backgroundColor).toBe('rgba(22, 21, 19, 1)');

    getComputedStyleSpy.mockRestore();
  });

  it('inlines computed RGB colors onto SVG attributes and styles inside onclone', async () => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    element.innerHTML = `
      <svg stroke="currentColor" style="color: var(--lm-paper-accent)">
        <path d="M0 0 L10 10" stroke="var(--lm-paper-accent)" fill="var(--lm-paper-accent-soft)" />
        <line x1="0" y1="0" x2="10" y2="0" style="stroke: currentColor" />
      </svg>
    `;

    html2canvasMock.mockImplementation(async (_el: HTMLElement, options?: { onclone?: (doc: Document, clonedEl?: HTMLElement) => void | Promise<void> }) => {
      const clonedDocument = document.implementation.createHTMLDocument('clone');
      clonedDocument.body.innerHTML = element.outerHTML;
      const clonedEl = clonedDocument.body.firstElementChild as HTMLElement;

      Object.defineProperty(clonedDocument, 'defaultView', {
        configurable: true,
        value: {
          getComputedStyle: (node: Element) => {
            if (node.tagName.toLowerCase() === 'svg') {
              return {
                color: 'rgb(42, 136, 81)',
                fill: '',
                stroke: 'rgb(42, 136, 81)',
                getPropertyValue: (prop: string) => (prop === 'color' || prop === 'stroke' ? 'rgb(42, 136, 81)' : ''),
              } as unknown as CSSStyleDeclaration;
            }
            if (node.tagName.toLowerCase() === 'path') {
              return {
                color: 'rgb(42, 136, 81)',
                fill: 'color(srgb 0.917647 0.964706 0.933333 / 1)',
                stroke: 'rgb(42, 136, 81)',
                getPropertyValue: (prop: string) => {
                  if (prop === 'stroke') return 'rgb(42, 136, 81)';
                  if (prop === 'fill') return 'color(srgb 0.917647 0.964706 0.933333 / 1)';
                  return '';
                },
              } as unknown as CSSStyleDeclaration;
            }
            return {
              color: 'rgb(42, 136, 81)',
              fill: '',
              stroke: 'rgb(42, 136, 81)',
              getPropertyValue: (prop: string) => (prop === 'stroke' || prop === 'color' ? 'rgb(42, 136, 81)' : ''),
            } as unknown as CSSStyleDeclaration;
          },
        },
      });

      await options?.onclone?.(clonedDocument, clonedEl);

      const svg = clonedEl.querySelector('svg')!;
      const path = clonedEl.querySelector('path')!;
      const line = clonedEl.querySelector('line') as SVGLineElement;

      expect(svg.getAttribute('stroke')).toBe('rgb(42, 136, 81)');
      expect(svg.style.color).toBe('rgb(42, 136, 81)');
      expect(path.getAttribute('stroke')).toBe('rgb(42, 136, 81)');
      expect(path.getAttribute('fill')).toBe('rgba(234, 246, 238, 1)');
      expect(line.style.stroke).toBe('rgb(42, 136, 81)');

      return { toDataURL: () => 'data:image/png;base64,svg-inlined' };
    });

    await expect(captureElementToPngDataUrl(element)).resolves.toBe('data:image/png;base64,svg-inlined');
  });

  it('T04-01: gracefully handles failed image decode/error without throwing and strips failed image in clone', async () => {
    window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      callback(16);
      return 1;
    });

    const element = document.createElement('div');
    document.body.appendChild(element);
    const brokenImg = document.createElement('img');
    brokenImg.src = 'lifemanager-file://C/missing.png';
    Object.defineProperty(brokenImg, 'complete', {
      configurable: true,
      get: () => false,
    });
    (brokenImg as HTMLImageElement & { decode: () => Promise<void> }).decode = vi.fn(
      () => Promise.reject(new Error('EncodingError: cannot decode')),
    );
    element.appendChild(brokenImg);

    setTimeout(() => {
      brokenImg.dispatchEvent(new Event('error'));
    }, 0);

    html2canvasMock.mockImplementation(async (_el: HTMLElement, opts?: { onclone?: (doc: Document, clonedEl?: HTMLElement) => void | Promise<void> }) => {
      const clonedDocument = document.implementation.createHTMLDocument('clone');
      clonedDocument.body.innerHTML = element.outerHTML;
      const clonedEl = clonedDocument.body.firstElementChild as HTMLElement;

      await opts?.onclone?.(clonedDocument, clonedEl);

      const clonedImg = clonedEl.querySelector('img')!;
      expect(clonedImg.hasAttribute('src')).toBe(false);
      expect(clonedImg.style.visibility).toBe('hidden');

      return { toDataURL: () => 'data:image/png;base64,ok-without-broken-img' };
    });

    await expect(captureElementToPngDataUrl(element, { frameCount: 1 })).resolves.toBe('data:image/png;base64,ok-without-broken-img');
    expect(brokenImg.hasAttribute('data-export-image-failed')).toBe(false);
  });

  it('T04-01: retries without non-data images when html2canvas/toDataURL hits a CORS SecurityError', async () => {
    window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      callback(16);
      return 1;
    });

    const element = document.createElement('div');
    document.body.appendChild(element);
    const img = document.createElement('img');
    img.src = 'https://example.com/no-cors.png';
    Object.defineProperty(img, 'complete', { configurable: true, get: () => true });
    Object.defineProperty(img, 'naturalWidth', { configurable: true, get: () => 100 });
    (img as HTMLImageElement & { decode: () => Promise<void> }).decode = vi.fn(() => Promise.resolve());
    element.appendChild(img);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    html2canvasMock
      .mockImplementationOnce(async () => ({
        toDataURL: () => {
          const err = new Error('Tainted canvases may not be exported.');
          err.name = 'SecurityError';
          throw err;
        },
      }))
      .mockImplementationOnce(async (_el: HTMLElement, opts?: { onclone?: (doc: Document, clonedEl?: HTMLElement) => void | Promise<void> }) => {
        const clonedDocument = document.implementation.createHTMLDocument('clone');
        clonedDocument.body.innerHTML = element.outerHTML;
        const clonedEl = clonedDocument.body.firstElementChild as HTMLElement;
        await opts?.onclone?.(clonedDocument, clonedEl);
        expect(clonedEl.querySelector('img')?.hasAttribute('src')).toBe(false);
        return { toDataURL: () => 'data:image/png;base64,fallback-clean' };
      });

    await expect(captureElementToPngDataUrl(element, { frameCount: 1 })).resolves.toBe('data:image/png;base64,fallback-clean');
    expect(html2canvasMock).toHaveBeenCalledTimes(2);

    warnSpy.mockRestore();
  });

  it('AUD-029: strips only external remote http(s) images on first taint retry while keeping bundled /assets/ and lifemanager-file: images, and emits Chinese skip toast', async () => {
    window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      callback(16);
      return 1;
    });

    const { registerGlobalToastHandler } = await import('../services/globalToast');
    const toastSpy = vi.fn();
    const unregisterToast = registerGlobalToastHandler(toastSpy);

    const element = document.createElement('div');
    document.body.appendChild(element);
    const makeReadyImg = (src: string) => {
      const img = document.createElement('img');
      img.setAttribute('src', src);
      Object.defineProperty(img, 'complete', { configurable: true, get: () => true });
      Object.defineProperty(img, 'naturalWidth', { configurable: true, get: () => 100 });
      (img as HTMLImageElement & { decode: () => Promise<void> }).decode = vi.fn(() => Promise.resolve());
      return img;
    };

    const remoteImg = makeReadyImg('https://cdn.example.com/remote.png');
    const localUserImg = makeReadyImg('lifemanager-file:///C:/Exports/photo.png');
    const bundledImg = makeReadyImg('/assets/palm-shadow.webp');
    element.append(remoteImg, localUserImg, bundledImg);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      html2canvasMock
        .mockImplementationOnce(async () => ({
          toDataURL: () => {
            const err = new Error('Tainted canvases may not be exported.');
            err.name = 'SecurityError';
            throw err;
          },
        }))
        .mockImplementationOnce(async (_el: HTMLElement, opts?: { onclone?: (doc: Document, clonedEl?: HTMLElement) => void | Promise<void> }) => {
          const clonedDocument = document.implementation.createHTMLDocument('clone');
          clonedDocument.body.innerHTML = element.outerHTML;
          const clonedEl = clonedDocument.body.firstElementChild as HTMLElement;
          await opts?.onclone?.(clonedDocument, clonedEl);

          const clonedImgs = Array.from(clonedEl.querySelectorAll('img'));
          expect(clonedImgs[0].hasAttribute('src')).toBe(false);
          expect(clonedImgs[1].getAttribute('src')).toBe('lifemanager-file:///C:/Exports/photo.png');
          expect(clonedImgs[2].getAttribute('src')).toBe('/assets/palm-shadow.webp');
          return { toDataURL: () => 'data:image/png;base64,pass1-ok' };
        });

      await expect(captureElementToPngDataUrl(element, { frameCount: 1 })).resolves.toBe('data:image/png;base64,pass1-ok');
      expect(toastSpy).toHaveBeenCalledWith({
        type: 'warning',
        content: '已跳过 1 张无法读取的网络图片',
      });
    } finally {
      warnSpy.mockRestore();
      unregisterToast();
    }
  });

  it('AUD-052: steps down 1080x10000 to scale=1, throws ExportTooLargeError for 1080x17000 (>16384px), and steps down oversized base64 payloads', async () => {
    const makeSizedElement = (width: number, height: number) => {
      const el = document.createElement('div');
      document.body.appendChild(el);
      el.getBoundingClientRect = () => ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON: () => ({}),
      });
      return el;
    };

    html2canvasMock.mockResolvedValue({ toDataURL: () => 'data:image/png;base64,scaled-1' });
    await expect(
      captureElementToPngDataUrl(makeSizedElement(1080, 10000), {
        html2canvas: { width: 1080, height: 10000, scale: 2 },
      }),
    ).resolves.toBe('data:image/png;base64,scaled-1');
    expect(html2canvasMock).toHaveBeenLastCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ scale: 1 }),
    );

    html2canvasMock.mockReset();
    await expect(
      captureElementToPngDataUrl(makeSizedElement(1080, 17000), {
        html2canvas: { width: 1080, height: 17000, scale: 2 },
      }),
    ).rejects.toThrow('导出内容过长（超过 16384px 画布上限）');
    expect(html2canvasMock).not.toHaveBeenCalled();

    // Oversized base64 (> 70 MiB) at scale=2 automatically retries at scale=1
    const hugeDataUrl = `data:image/png;base64,${'A'.repeat(70 * 1024 * 1024 + 16)}`;
    html2canvasMock
      .mockResolvedValueOnce({ toDataURL: () => hugeDataUrl })
      .mockResolvedValueOnce({ toDataURL: () => 'data:image/png;base64,compact' });

    await expect(
      captureElementToPngDataUrl(makeSizedElement(1080, 2000), {
        html2canvas: { width: 1080, height: 2000, scale: 2 },
      }),
    ).resolves.toBe('data:image/png;base64,compact');
    expect(html2canvasMock).toHaveBeenCalledTimes(2);
    expect(html2canvasMock).toHaveBeenLastCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ scale: 1 }),
    );
  });

  it('AUD-174: rejects disconnected elements with ExportCancelledError before calling html2canvas', async () => {
    const detached = document.createElement('div');
    await expect(captureElementToPngDataUrl(detached)).rejects.toBeInstanceOf(ExportCancelledError);
    expect(html2canvasMock).not.toHaveBeenCalled();
  });

  it('rejects with ExportCancelledError and skips warning toast when element disconnects mid-capture', async () => {
    const { registerGlobalToastHandler } = await import('../services/globalToast');
    const toastSpy = vi.fn();
    const unregisterToast = registerGlobalToastHandler(toastSpy);
    const element = document.createElement('div');
    document.body.appendChild(element);

    try {
      html2canvasMock.mockImplementationOnce(async () => {
        element.remove();
        return { width: 0, height: 0, toDataURL: () => '' };
      });

      await expect(captureElementToPngDataUrl(element, { frameCount: 1 })).rejects.toBeInstanceOf(
        ExportCancelledError,
      );
      expect(toastSpy).not.toHaveBeenCalled();
    } finally {
      element.remove();
      unregisterToast();
    }
  });

  it('RC-01: does not lock pre-strip height when failed images are hidden in auto-height mode and re-validates limits in onclone', async () => {
    window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      callback(16);
      return 1;
    });

    const element = document.createElement('div');
    Object.defineProperty(element, 'scrollHeight', { configurable: true, value: 1500 });
    element.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1080,
      bottom: 1500,
      width: 1080,
      height: 1500,
      toJSON: () => ({}),
    });
    const figure = document.createElement('figure');
    figure.className = 'lm-export-md__image';
    const brokenImg = document.createElement('img');
    brokenImg.src = 'lifemanager-file://C/broken.png';
    Object.defineProperty(brokenImg, 'complete', { configurable: true, get: () => false });
    (brokenImg as HTMLImageElement & { decode: () => Promise<void> }).decode = vi.fn(
      () => Promise.reject(new Error('decode failed')),
    );
    figure.appendChild(brokenImg);
    element.appendChild(figure);
    document.body.appendChild(element);

    setTimeout(() => brokenImg.dispatchEvent(new Event('error')), 0);

    const autoOpts = buildExportHtml2CanvasOptions(element);
    expect(autoOpts.height).toBe(1500);

    let receivedOpts: Record<string, unknown> | undefined;
    html2canvasMock.mockImplementation(async (_el: HTMLElement, opts?: Record<string, unknown>) => {
      receivedOpts = opts;
      const clonedDocument = document.implementation.createHTMLDocument('clone');
      clonedDocument.body.innerHTML = element.outerHTML;
      const clonedEl = clonedDocument.body.firstElementChild as HTMLElement;
      Object.defineProperty(clonedEl, 'scrollHeight', { configurable: true, value: 900 });
      await (opts?.onclone as ((doc: Document, el: HTMLElement) => Promise<void>) | undefined)?.(clonedDocument, clonedEl);
      expect((clonedEl.querySelector('.lm-export-md__image') as HTMLElement).style.display).toBe('none');
      return { width: 2160, height: 1800, toDataURL: () => 'data:image/png;base64,shrunk-ok' };
    });

    await expect(captureElementToPngDataUrl(element, { frameCount: 1, html2canvas: autoOpts })).resolves.toBe(
      'data:image/png;base64,shrunk-ok',
    );
    expect(receivedOpts?.height).toBeUndefined();
    expect(receivedOpts?.windowHeight).toBeUndefined();
    expect(receivedOpts?.scale).toBe(2);
  });

  it('RC-01: drops pre-strip height on strip-remote retry and enforces 16384px limit on post-strip clone height', async () => {
    window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      callback(16);
      return 1;
    });

    const element = document.createElement('div');
    Object.defineProperty(element, 'scrollHeight', { configurable: true, value: 1800 });
    element.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1080,
      bottom: 1800,
      width: 1080,
      height: 1800,
      toJSON: () => ({}),
    });
    const remoteImg = document.createElement('img');
    remoteImg.setAttribute('src', 'https://cdn.example.com/no-cors.png');
    Object.defineProperty(remoteImg, 'complete', { configurable: true, get: () => true });
    Object.defineProperty(remoteImg, 'naturalWidth', { configurable: true, get: () => 500 });
    (remoteImg as HTMLImageElement & { decode: () => Promise<void> }).decode = vi.fn(() => Promise.resolve());
    element.appendChild(remoteImg);
    document.body.appendChild(element);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const autoOpts = buildExportHtml2CanvasOptions(element);
      const passedHeights: Array<unknown> = [];
      html2canvasMock
        .mockImplementationOnce(async (_el: HTMLElement, opts?: Record<string, unknown>) => {
          passedHeights.push(opts?.height);
          return {
            width: 2160,
            height: 3600,
            toDataURL: () => {
              const err = new Error('Tainted canvases may not be exported.');
              err.name = 'SecurityError';
              throw err;
            },
          };
        })
        .mockImplementationOnce(async (_el: HTMLElement, opts?: Record<string, unknown>) => {
          passedHeights.push(opts?.height);
          const clonedDocument = document.implementation.createHTMLDocument('clone');
          clonedDocument.body.innerHTML = element.outerHTML;
          const clonedEl = clonedDocument.body.firstElementChild as HTMLElement;
          Object.defineProperty(clonedEl, 'scrollHeight', { configurable: true, value: 10000 });
          await (opts?.onclone as ((doc: Document, el: HTMLElement) => Promise<void>) | undefined)?.(clonedDocument, clonedEl);
          // Re-measured clone height 10000px at width 1080px must step scale down to 1
          expect(opts?.scale).toBe(1);
          return { width: 1080, height: 10000, toDataURL: () => 'data:image/png;base64,remote-stripped' };
        });

      await expect(captureElementToPngDataUrl(element, { frameCount: 1, html2canvas: autoOpts })).resolves.toBe(
        'data:image/png;base64,remote-stripped',
      );
      expect(passedHeights).toEqual([1800, undefined]);

      // Post-strip height > 16384px in onclone rejects with ExportTooLargeError
      html2canvasMock
        .mockImplementationOnce(async () => ({
          width: 2160,
          height: 3600,
          toDataURL: () => {
            const err = new Error('Tainted canvases may not be exported.');
            err.name = 'SecurityError';
            throw err;
          },
        }))
        .mockImplementationOnce(async (_el: HTMLElement, opts?: Record<string, unknown>) => {
          const clonedDocument = document.implementation.createHTMLDocument('clone');
          clonedDocument.body.innerHTML = element.outerHTML;
          const clonedEl = clonedDocument.body.firstElementChild as HTMLElement;
          Object.defineProperty(clonedEl, 'scrollHeight', { configurable: true, value: 17000 });
          await (opts?.onclone as ((doc: Document, el: HTMLElement) => Promise<void>) | undefined)?.(clonedDocument, clonedEl);
          return { width: 1080, height: 17000, toDataURL: () => 'data:image/png;base64,too-tall' };
        });

      await expect(
        captureElementToPngDataUrl(element, { frameCount: 1, html2canvas: buildExportHtml2CanvasOptions(element) }),
      ).rejects.toThrow('导出内容过长');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('G3-01: does not upscale back to scale=2 in onclone after forced scale=1 retry when preStripExceededLimit is true', async () => {
    window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      callback(16);
      return 1;
    });

    const element = document.createElement('div');
    // Pre-strip height must exceed MAX_EXPORT_DIMENSION (16384px) so resolveExportScale throws
    // and captureElementToPngDataUrl actually sets preStripExceededLimit = true.
    Object.defineProperty(element, 'scrollHeight', { configurable: true, value: 17000 });
    element.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1080,
      bottom: 17000,
      width: 1080,
      height: 17000,
      toJSON: () => ({}),
    });

    const brokenImg = document.createElement('img');
    brokenImg.src = 'lifemanager-file://C/broken-large.png';
    Object.defineProperty(brokenImg, 'complete', { configurable: true, get: () => false });
    (brokenImg as HTMLImageElement & { decode: () => Promise<void> }).decode = vi.fn(
      () => Promise.reject(new Error('decode failed')),
    );
    element.appendChild(brokenImg);
    document.body.appendChild(element);

    setTimeout(() => brokenImg.dispatchEvent(new Event('error')), 0);

    const attemptedScales: number[] = [];
    html2canvasMock.mockImplementation(async (_el: HTMLElement, opts?: Record<string, unknown>) => {
      const clonedDocument = document.implementation.createHTMLDocument('clone');
      clonedDocument.body.innerHTML = element.outerHTML;
      const clonedEl = clonedDocument.body.firstElementChild as HTMLElement;
      // After hiding failed image, height drops to 2000 so scale=2 fits budget on attempt 1
      Object.defineProperty(clonedEl, 'scrollHeight', { configurable: true, value: 2000 });
      await (opts?.onclone as ((doc: Document, el: HTMLElement) => Promise<void>) | undefined)?.(clonedDocument, clonedEl);
      const effectiveScale = Number(opts?.scale) || 1;
      attemptedScales.push(effectiveScale);
      // Simulate oversized canvas output at scale=2 to force retry at scale=1
      if (effectiveScale > 1) {
        return { width: 20000, height: 4000, toDataURL: () => 'data:image/png;base64,unused' };
      }
      return { width: 1080, height: 2000, toDataURL: () => 'data:image/png;base64,retry-scale-1-ok' };
    });

    const autoOpts = buildExportHtml2CanvasOptions(element);
    await expect(
      captureElementToPngDataUrl(element, { frameCount: 1, html2canvas: autoOpts }),
    ).resolves.toBe('data:image/png;base64,retry-scale-1-ok');

    expect(attemptedScales).toEqual([2, 1]);
    expect(html2canvasMock).toHaveBeenCalledTimes(2);
  });
});
