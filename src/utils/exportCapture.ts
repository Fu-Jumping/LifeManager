type Html2CanvasFunction = typeof import('html2canvas')['default'];
type Html2CanvasOptions = NonNullable<Parameters<Html2CanvasFunction>[1]>;

type ExportCaptureOptions = {
  frameCount?: number;
  html2canvas?: Html2CanvasOptions;
};

const DEFAULT_FRAME_COUNT = 2;
const EXPORT_CAPTURE_HOST_ATTR = 'data-export-capture-host';
const EXPORT_CAPTURE_HOST_ACTIVE_ATTR = 'data-export-capture-host-active';
const EXPORT_CAPTURE_TARGET_ATTR = 'data-export-capture-target';

// Leave headroom under Chromium's ~2^28 pixel canvas area cap.
const MAX_EXPORT_PIXELS = 2 ** 26;

export class ExportTooLargeError extends Error {
  constructor() {
    super('导出内容过长，请精简内容后重试');
    this.name = 'ExportTooLargeError';
  }
}

const resolveExportScale = (width: number, height: number, requestedScale: number) => {
  if (width <= 0 || height <= 0) {
    return requestedScale;
  }

  if (width * height * requestedScale * requestedScale <= MAX_EXPORT_PIXELS) {
    return requestedScale;
  }

  const maxScale = Math.floor(Math.sqrt(MAX_EXPORT_PIXELS / (width * height)));
  if (maxScale < 1) {
    throw new ExportTooLargeError();
  }
  return maxScale;
};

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
  const userOnclone = html2canvasOptions.onclone;
  const exportHost = element.closest<HTMLElement>(`[${EXPORT_CAPTURE_HOST_ATTR}]`);
  const exportHostWidth = exportHost
    ? Math.ceil(
        Number(html2canvasOptions.width)
        || Number(html2canvasOptions.windowWidth)
        || element.getBoundingClientRect().width
        || exportHost.getBoundingClientRect().width
        || exportHost.scrollWidth,
      )
    : 0;

  const captureWidth = Number(html2canvasOptions.width)
    || exportHostWidth
    || Math.ceil(element.getBoundingClientRect().width || 1600);
  const captureHeight = Number(html2canvasOptions.height)
    || Math.ceil(element.scrollHeight || element.getBoundingClientRect().height || 900);
  const requestedScale = Number(html2canvasOptions.scale) || 2;
  const safeScale = resolveExportScale(captureWidth, captureHeight, requestedScale);

  let captureId: string | null = null;
  let nextHtml2canvasOptions = safeScale === requestedScale
    ? html2canvasOptions
    : { ...html2canvasOptions, scale: safeScale };

  if (exportHost || userOnclone) {
    if (exportHost) {
      captureId = `capture-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      element.setAttribute(EXPORT_CAPTURE_TARGET_ATTR, captureId);
      exportHost.setAttribute(EXPORT_CAPTURE_HOST_ACTIVE_ATTR, captureId);
    }

    nextHtml2canvasOptions = {
      ...html2canvasOptions,
      onclone: async (clonedDocument, clonedElement) => {
        if (captureId) {
          const clonedHost = clonedDocument.querySelector<HTMLElement>(
            `[${EXPORT_CAPTURE_HOST_ACTIVE_ATTR}="${captureId}"]`,
          );

          if (clonedHost) {
            clonedHost.style.position = 'fixed';
            clonedHost.style.top = '0';
            clonedHost.style.left = '0';
            clonedHost.style.right = 'auto';
            clonedHost.style.bottom = 'auto';
            clonedHost.style.zIndex = '0';
            clonedHost.style.transform = 'none';
            clonedHost.style.margin = '0';
            clonedHost.style.overflow = 'visible';
            if (exportHostWidth > 0) {
              clonedHost.style.width = `${exportHostWidth}px`;
            }
          }
        }

        await userOnclone?.(clonedDocument, clonedElement);
      },
    };
  }

  await waitForExportCaptureReady(element, frameCount);

  try {
    const { default: html2canvas } = await import('html2canvas');
    const canvas = await html2canvas(element, nextHtml2canvasOptions);
    return canvas.toDataURL('image/png');
  } finally {
    if (captureId) {
      element.removeAttribute(EXPORT_CAPTURE_TARGET_ATTR);
      exportHost?.removeAttribute(EXPORT_CAPTURE_HOST_ACTIVE_ATTR);
    }
  }
};

export const buildExportHtml2CanvasOptions = (
  element: HTMLElement,
  options: { scale?: number; backgroundColor?: string | null } = {},
): Html2CanvasOptions => {
  const rect = element.getBoundingClientRect();
  const width = Math.ceil(rect.width || 1600);
  const height = Math.ceil(element.scrollHeight || rect.height);
  return {
    useCORS: true,
    scale: options.scale ?? 2,
    backgroundColor: options.backgroundColor ?? null,
    width,
    height,
    windowWidth: width,
    windowHeight: height,
    scrollX: 0,
    scrollY: 0,
  };
};
