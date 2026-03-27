type Html2CanvasFunction = typeof import('html2canvas')['default'];
type Html2CanvasOptions = NonNullable<Parameters<Html2CanvasFunction>[1]>;

type ExportCaptureOptions = {
  frameCount?: number;
  html2canvas?: Html2CanvasOptions;
};

const DEFAULT_FRAME_COUNT = 2;

const nextAnimationFrame = () =>
  new Promise<void>((resolve) => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      globalThis.setTimeout(resolve, 16);
      return;
    }

    window.requestAnimationFrame(() => resolve());
  });

const waitForDocumentFonts = async () => {
  const fonts = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
  if (fonts?.ready) {
    await fonts.ready;
  }
};

const waitForImageReady = async (image: HTMLImageElement) => {
  if (!image.src || image.complete) {
    return;
  }

  if (typeof image.decode === 'function') {
    try {
      await image.decode();
      return;
    } catch {
      // Fall back to load/error listeners when decode is unavailable or rejects.
    }
  }

  await new Promise<void>((resolve) => {
    const finish = () => resolve();
    image.addEventListener('load', finish, { once: true });
    image.addEventListener('error', finish, { once: true });
  });
};

export const waitForExportCaptureReady = async (
  element: HTMLElement,
  frameCount = DEFAULT_FRAME_COUNT,
) => {
  await waitForDocumentFonts();
  await Promise.all(Array.from(element.querySelectorAll('img')).map(waitForImageReady));

  for (let index = 0; index < Math.max(1, frameCount); index += 1) {
    await nextAnimationFrame();
  }
};

export const captureElementToPngDataUrl = async (
  element: HTMLElement,
  options: ExportCaptureOptions = {},
) => {
  const { frameCount = DEFAULT_FRAME_COUNT } = options;
  const html2canvasOptions = (options.html2canvas ?? {}) as Html2CanvasOptions;

  await waitForExportCaptureReady(element, frameCount);

  const { default: html2canvas } = await import('html2canvas');
  const canvas = await html2canvas(element, html2canvasOptions);
  return canvas.toDataURL('image/png');
};
