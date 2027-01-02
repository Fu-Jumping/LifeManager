import { showGlobalToast } from '../services/globalToast';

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
const EXPORT_IMAGE_FAILED_ATTR = 'data-export-image-failed';
const EXPORT_THUMB_CROP_ATTR = 'data-export-thumb-crop-id';

// Chrome 会把 color-mix() 的计算值序列化为 CSS Color 4 的 color(srgb …)；
// html2canvas 的颜色解析器只认 rgba/hsl 等经典函数，遇到 color(…) 直接抛错。
// 导出前把克隆子树内联样式里的 color(srgb …) 换算回 rgba，渲染结果不变。
const CSS_COLOR_SRGB_PATTERN = /color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)/g;

const neutralizeCssColorFunctions = (cssText: string): string => cssText.replace(
  CSS_COLOR_SRGB_PATTERN,
  (_match, red: string, green: string, blue: string, alpha?: string) => (
    `rgba(${Math.round(Number(red) * 255)}, ${Math.round(Number(green) * 255)}, ${Math.round(Number(blue) * 255)}, ${alpha ?? '1'})`
  ),
);

const neutralizeElementInlineColors = (element: HTMLElement) => {
  if (element.style?.cssText?.includes('color(')) {
    element.style.cssText = neutralizeCssColorFunctions(element.style.cssText);
  }
  element.querySelectorAll<HTMLElement>('*').forEach((node) => {
    if (node.style?.cssText?.includes('color(')) {
      node.style.cssText = neutralizeCssColorFunctions(node.style.cssText);
    }
  });
};

const neutralizeCssColorFunctionsInRoot = (root: HTMLElement | null | undefined) => {
  if (root?.style?.cssText?.includes('color(')) {
    root.style.cssText = neutralizeCssColorFunctions(root.style.cssText);
  }
};

const SVG_COLOR_ATTRIBUTES = ['color', 'fill', 'stroke'] as const;
const SVG_COLOR_REF_PATTERN = /var\(|currentcolor/i;

const resolveSvgComputedColor = (
  node: Element,
  prop: (typeof SVG_COLOR_ATTRIBUTES)[number],
  computedStyle: CSSStyleDeclaration,
): string | null => {
  let rawComputed = computedStyle.getPropertyValue(prop)?.trim()
    || String((computedStyle as unknown as Record<string, unknown>)[prop] ?? '').trim();

  if ((!rawComputed || /^currentcolor$/i.test(rawComputed)) && (prop === 'fill' || prop === 'stroke')) {
    rawComputed = computedStyle.color?.trim() || computedStyle.getPropertyValue('color')?.trim() || '';
  }

  if (!rawComputed || SVG_COLOR_REF_PATTERN.test(rawComputed)) {
    return null;
  }

  return neutralizeCssColorFunctions(rawComputed);
};

const getInlineStyleProperty = (style: CSSStyleDeclaration | undefined, prop: string): string => {
  if (!style) return '';
  return style.getPropertyValue(prop) || String((style as unknown as Record<string, unknown>)[prop] ?? '');
};

const rgbToHex = (rgb: string): string | null => {
  const match = rgb.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (!match) return null;
  if (match[4] !== undefined && Number(match[4]) < 1) return null;
  const toHex = (value: string) => Math.max(0, Math.min(255, Number(value))).toString(16).padStart(2, '0');
  return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`;
};

const setInlineStyleProperty = (
  node: Element,
  style: CSSStyleDeclaration | undefined,
  prop: string,
  value: string,
) => {
  if (!style) return;
  style.setProperty(prop, value);
  const afterSet = style.getPropertyValue(prop) ?? '';
  if (afterSet && !SVG_COLOR_REF_PATTERN.test(afterSet)) {
    return;
  }
  const hex = rgbToHex(value);
  if (hex) {
    style.setProperty(prop, hex);
    const afterHex = style.getPropertyValue(prop) ?? '';
    if (afterHex && !SVG_COLOR_REF_PATTERN.test(afterHex)) {
      return;
    }
  }
  style.removeProperty(prop);
  node.setAttribute(prop, value);
};

// html2canvas 光栅化 SVG 时无法解析属性/内联样式中的 CSS var(...) 与 currentColor；
// 在克隆子树清理文档类名前，从克隆视图读取计算后的具体颜色值并内联回 SVG 节点。
const inlineSvgComputedColors = (rootElement: HTMLElement, doc: Document) => {
  const getStyle = doc.defaultView?.getComputedStyle?.bind(doc.defaultView)
    ?? (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle.bind(window)
      : null);
  if (!getStyle) return;

  const svgs: Element[] = [];
  if (rootElement.tagName.toLowerCase() === 'svg') {
    svgs.push(rootElement);
  }
  rootElement.querySelectorAll('svg').forEach((svg) => {
    svgs.push(svg);
  });

  svgs.forEach((svg) => {
    const nodes: Element[] = [svg, ...Array.from(svg.querySelectorAll('*'))];
    nodes.forEach((node) => {
      const styleTarget = node as Element & { style?: CSSStyleDeclaration };
      const hasAttrRef = SVG_COLOR_ATTRIBUTES.some((prop) => {
        const val = node.getAttribute(prop);
        return Boolean(val && SVG_COLOR_REF_PATTERN.test(val));
      });
      const hasStyleRef = Boolean(
        styleTarget.style && SVG_COLOR_ATTRIBUTES.some((prop) => {
          const val = getInlineStyleProperty(styleTarget.style, prop);
          return Boolean(val && SVG_COLOR_REF_PATTERN.test(val));
        }),
      );

      if (!hasAttrRef && !hasStyleRef) {
        return;
      }

      const computed = getStyle(node);
      SVG_COLOR_ATTRIBUTES.forEach((prop) => {
        const attrValue = node.getAttribute(prop);
        const inlineValue = getInlineStyleProperty(styleTarget.style, prop);
        const needsAttrReplace = Boolean(attrValue && SVG_COLOR_REF_PATTERN.test(attrValue));
        const needsInlineReplace = Boolean(inlineValue && SVG_COLOR_REF_PATTERN.test(inlineValue));
        if (!needsAttrReplace && !needsInlineReplace) {
          return;
        }

        const resolved = resolveSvgComputedColor(node, prop, computed);
        if (!resolved) {
          return;
        }

        if (needsAttrReplace) {
          node.setAttribute(prop, resolved);
        }
        if (needsInlineReplace && styleTarget.style) {
          setInlineStyleProperty(node, styleTarget.style, prop, resolved);
        }
      });
    });
  });
};

interface BackgroundFreezeSnapshot {
  root: HTMLElement;
  previousBgColor: string;
  previousBgPriority: string;
  previousTransition: string;
  previousTransitionPriority: string;
}

// html2canvas 在渲染前无条件解析原文档 html/body 的计算背景色（bQ）；
// 外壳底色（--lm-sidebar-bg 等 CSS Color 4 变量）的计算值是 color(srgb …)，
// 它解析不了会中断整次导出。截图期间把两处内联背景烘焙为同色 rgba（视觉不变），结束即恢复。
let backgroundFreezeCount = 0;
let backgroundFreezeSnapshots: BackgroundFreezeSnapshot[] = [];

const freezeDocumentBackground = (): (() => void) => {
  if (backgroundFreezeCount === 0) {
    const roots: Array<HTMLElement> = [document.documentElement, document.body];
    backgroundFreezeSnapshots = roots
      .filter((root): root is HTMLElement => Boolean(root))
      .map((root) => {
        const snapshot: BackgroundFreezeSnapshot = {
          root,
          previousBgColor: root.style.getPropertyValue('background-color'),
          previousBgPriority: root.style.getPropertyPriority('background-color'),
          previousTransition: root.style.getPropertyValue('transition'),
          previousTransitionPriority: root.style.getPropertyPriority('transition'),
        };
        const computedBackground = getComputedStyle(root).backgroundColor;
        // body 有 background-color 过渡（index.css 0.3s）：写内联后 computed 会停在
        // 过渡插值帧（仍是 color(srgb …) 形式），必须同时关掉过渡让 computed 立即落纯色。
        root.style.setProperty('transition', 'none');
        root.style.setProperty('background-color', neutralizeCssColorFunctions(computedBackground));
        return snapshot;
      });
  }
  backgroundFreezeCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    backgroundFreezeCount = Math.max(0, backgroundFreezeCount - 1);
    if (backgroundFreezeCount === 0) {
      const snapshots = backgroundFreezeSnapshots;
      backgroundFreezeSnapshots = [];
      snapshots.forEach(({ root, previousBgColor, previousBgPriority, previousTransition, previousTransitionPriority }) => {
        if (previousBgColor) {
          root.style.setProperty('background-color', previousBgColor, previousBgPriority);
        } else {
          root.style.removeProperty('background-color');
        }
        if (previousTransition) {
          root.style.setProperty('transition', previousTransition, previousTransitionPriority);
        } else {
          root.style.removeProperty('transition');
        }
      });
    }
  };
};

let exportCaptureQueue: Promise<unknown> = Promise.resolve();

const enqueueExportCapture = <T>(task: () => Promise<T>): Promise<T> => {
  const next = exportCaptureQueue.catch(() => undefined).then(() => task());
  exportCaptureQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
};

// Cap canvas dimensions and pixel area under Windows Direct3D11/ANGLE 16,384px texture limits
// (~137MB RGBA peak) and align rendered PNG payload limit with electron/saveImage.ts.
const MAX_EXPORT_PIXELS = 36_000_000;
const MAX_EXPORT_DIMENSION = 16_384;
const MAX_EXPORT_BASE64_LENGTH = 70 * 1024 * 1024;
const EXPORT_FONT_TIMEOUT_MS = 3_000;
const EXPORT_IMAGE_TIMEOUT_MS = 6_000;

export class ExportTooLargeError extends Error {
  constructor(message = '导出内容过长（超过 16384px 画布上限），请精简内容或分段导出后重试') {
    super(message);
    this.name = 'ExportTooLargeError';
  }
}

export class ExportCancelledError extends Error {
  constructor(message = '导出已取消') {
    super(message);
    this.name = 'ExportCancelledError';
  }
}

const resolveExportScale = (width: number, height: number, requestedScale: number) => {
  if (width <= 0 || height <= 0) {
    return requestedScale;
  }

  const maxAreaScale = Math.sqrt(MAX_EXPORT_PIXELS / (width * height));
  const maxAxisScale = Math.min(MAX_EXPORT_DIMENSION / width, MAX_EXPORT_DIMENSION / height);
  const maxAllowed = Math.min(maxAreaScale, maxAxisScale);

  if (requestedScale <= maxAllowed) {
    return requestedScale;
  }

  const maxScale = Math.floor(maxAllowed);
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
  if (!fonts?.ready) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      fonts.ready,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, EXPORT_FONT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
};

const waitForImageReady = async (image: HTMLImageElement): Promise<boolean> => {
  if (!image.src) {
    return true;
  }

  const deadlineMs = Date.now() + EXPORT_IMAGE_TIMEOUT_MS;
  const getRemainingMs = () => Math.max(0, deadlineMs - Date.now());

  if (image.complete) {
    if (image.naturalWidth > 0) {
      return true;
    }
    if (typeof image.decode === 'function') {
      const remainingMs = getRemainingMs();
      if (remainingMs <= 0) {
        return false;
      }
      let decodeTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          image.decode(),
          new Promise<never>((_, reject) => {
            decodeTimer = setTimeout(() => reject(new Error('decode-timeout')), remainingMs);
          }),
        ]);
        return true;
      } catch {
        return false;
      } finally {
        if (decodeTimer !== null) {
          clearTimeout(decodeTimer);
        }
      }
    }
    return true;
  }

  try {
    image.loading = 'eager';
  } catch {
    // Ignore read-only environments.
  }

  if (typeof image.decode === 'function') {
    const remainingMs = getRemainingMs();
    if (remainingMs > 0) {
      let decodeTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          image.decode(),
          new Promise<never>((_, reject) => {
            decodeTimer = setTimeout(() => reject(new Error('decode-timeout')), remainingMs);
          }),
        ]);
        return true;
      } catch {
        if (image.complete) {
          return image.naturalWidth > 0;
        }
        // Fall back to load/error listeners when decode rejects before complete flips.
      } finally {
        if (decodeTimer !== null) {
          clearTimeout(decodeTimer);
        }
      }
    }
  }

  if (image.complete) {
    return image.naturalWidth > 0;
  }

  const fallbackRemainingMs = getRemainingMs();
  if (fallbackRemainingMs <= 0) {
    return image.complete && image.naturalWidth > 0;
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      image.removeEventListener('load', onLoad);
      image.removeEventListener('error', onError);
      resolve(ok);
    };
    const onLoad = () => finish(image.naturalWidth > 0 || typeof image.decode !== 'function');
    const onError = () => finish(false);
    timer = setTimeout(() => finish(false), fallbackRemainingMs);
    image.addEventListener('load', onLoad, { once: true });
    image.addEventListener('error', onError, { once: true });
    if (image.complete) {
      finish(image.naturalWidth > 0);
    }
  });
};

const prepareExportCaptureReady = async (
  element: HTMLElement,
  frameCount = DEFAULT_FRAME_COUNT,
): Promise<Set<HTMLImageElement>> => {
  await waitForDocumentFonts();
  const images = Array.from(element.querySelectorAll('img'));
  const results = await Promise.all(images.map(waitForImageReady));
  const failedImages = new Set<HTMLImageElement>();
  images.forEach((image, index) => {
    if (!results[index]) {
      failedImages.add(image);
    }
  });

  for (let index = 0; index < Math.max(1, frameCount); index += 1) {
    await nextAnimationFrame();
  }

  return failedImages;
};

export const waitForExportCaptureReady = async (
  element: HTMLElement,
  frameCount = DEFAULT_FRAME_COUNT,
) => {
  await prepareExportCaptureReady(element, frameCount);
};

type ExportImageKind = 'empty' | 'data' | 'same-origin-bundled' | 'local-user' | 'remote-http';
type ImageStripMode = 'none' | 'strip-remote' | 'strip-remote-and-local';

const classifyExportImageSource = (rawSrc: string): ExportImageKind => {
  const src = rawSrc.trim();
  if (!src) {
    return 'empty';
  }
  const lower = src.toLowerCase();
  if (lower.startsWith('data:') || lower.startsWith('blob:')) {
    return 'data';
  }
  if (lower.startsWith('lifemanager-file:') || lower.startsWith('file:')) {
    return 'local-user';
  }
  if (src.startsWith('//')) {
    return 'remote-http';
  }
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    if (typeof window !== 'undefined' && window.location) {
      const { protocol, origin } = window.location;
      if ((protocol === 'http:' || protocol === 'https:') && origin && origin !== 'null') {
        try {
          if (new URL(src, window.location.href).origin === origin) {
            return 'same-origin-bundled';
          }
        } catch {
          // Fall through to remote-http when URL parsing fails.
        }
      }
    }
    return 'remote-http';
  }
  return 'same-origin-bundled';
};

const isNonBundledExportImage = (kind: ExportImageKind): boolean => (
  kind === 'remote-http' || kind === 'local-user'
);

const getImageSrcForClassification = (img: HTMLImageElement): string => (
  img.getAttribute('src') ?? img.src ?? ''
);

const sanitizeFailedExportImagesInClone = (
  root: HTMLElement,
  stripMode: ImageStripMode,
  croppedThumbs?: Map<string, string>,
) => {
  root.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
    const isMarkedFailed = img.getAttribute(EXPORT_IMAGE_FAILED_ATTR) === '1';
    const kind = classifyExportImageSource(getImageSrcForClassification(img));
    const shouldStripByMode =
      (stripMode === 'strip-remote' && kind === 'remote-http')
      || (stripMode === 'strip-remote-and-local' && (kind === 'remote-http' || kind === 'local-user'));
    if (isMarkedFailed || shouldStripByMode) {
      const figureShell = img.closest<HTMLElement>('.lm-export-md__image');
      if (figureShell) {
        figureShell.style.display = 'none';
      }
      const thumbShell = img.closest<HTMLElement>('.lm-export-meal-card__thumb');
      if (thumbShell) {
        thumbShell.style.display = 'none';
      }
      img.removeAttribute('src');
      img.removeAttribute('srcset');
      img.style.visibility = 'hidden';
      img.style.display = 'none';
      return;
    }

    const cropId = img.getAttribute(EXPORT_THUMB_CROP_ATTR);
    const croppedSrc = cropId ? croppedThumbs?.get(cropId) : undefined;
    if (croppedSrc) {
      img.src = croppedSrc;
      img.removeAttribute('srcset');
      img.style.objectFit = 'fill';
    }
  });
};

const prepareMealThumbCrops = (
  element: HTMLElement,
  failedImages: ReadonlySet<HTMLImageElement>,
): { croppedThumbs: Map<string, string>; markedThumbs: HTMLImageElement[] } => {
  const croppedThumbs = new Map<string, string>();
  const markedThumbs: HTMLImageElement[] = [];
  if (typeof document === 'undefined') {
    return { croppedThumbs, markedThumbs };
  }
  element.querySelectorAll<HTMLImageElement>('.lm-export-meal-card__thumb img').forEach((img, index) => {
    if (failedImages.has(img) || !img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      return;
    }
    const ratio = img.naturalWidth / img.naturalHeight;
    if (Math.abs(ratio - 1) <= 0.02) {
      return;
    }
    try {
      const side = Math.max(92, Math.min(256, Math.min(img.naturalWidth, img.naturalHeight)));
      const canvas = document.createElement('canvas');
      try {
        canvas.width = side;
        canvas.height = side;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const cropSize = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = (img.naturalWidth - cropSize) / 2;
        const sy = (img.naturalHeight - cropSize) / 2;
        ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, side, side);
        const dataUrl = canvas.toDataURL('image/png');
        const cropId = `thumb-${index}`;
        img.setAttribute(EXPORT_THUMB_CROP_ATTR, cropId);
        croppedThumbs.set(cropId, dataUrl);
        markedThumbs.push(img);
      } finally {
        try {
          canvas.width = 0;
          canvas.height = 0;
        } catch {
          // 兼容只读或简化的测试桩对象
        }
      }
    } catch {
      // Ignore CORS taint; existing taint fallback handles recovery.
    }
  });
  return { croppedThumbs, markedThumbs };
};

const isImageOrTaintExportError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { name?: unknown; message?: unknown };
  if (err.name === 'SecurityError') {
    return true;
  }
  const message = typeof err.message === 'string' ? err.message : '';
  return /tainted|cross-origin|failed to load image|error loading image/i.test(message);
};

const autoMeasuredHtml2CanvasOptions = new WeakSet<Html2CanvasOptions>();

export const captureElementToPngDataUrl = (
  element: HTMLElement,
  options: ExportCaptureOptions = {},
) => enqueueExportCapture(async () => {
  if (!element || !element.isConnected) {
    throw new ExportCancelledError();
  }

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

  // Wait for fonts & images BEFORE measuring scrollHeight/scale (X-05).
  const failedImages = await prepareExportCaptureReady(element, frameCount);
  if (!element.isConnected) {
    throw new ExportCancelledError();
  }

  const measuredRect = element.getBoundingClientRect();
  const captureWidth = Number(html2canvasOptions.width)
    || exportHostWidth
    || Math.ceil(measuredRect.width);
  const dynamicHeight = Math.ceil(element.scrollHeight || measuredRect.height);
  const isAutoHeight = autoMeasuredHtml2CanvasOptions.has(html2canvasOptions)
    || html2canvasOptions.height === undefined;
  const captureHeight = isAutoHeight
    ? dynamicHeight
    : Math.max(Number(html2canvasOptions.height) || 0, dynamicHeight);
  const requestedScale = Number(html2canvasOptions.scale) || 2;
  let safeScale = requestedScale;
  let preStripExceededLimit = false;
  try {
    safeScale = resolveExportScale(captureWidth, captureHeight, requestedScale);
  } catch (error) {
    if (error instanceof ExportTooLargeError && isAutoHeight && failedImages.size > 0) {
      preStripExceededLimit = true;
      safeScale = 1;
    } else {
      throw error;
    }
  }

  let captureId: string | null = null;
  const markedFailedImages: HTMLImageElement[] = [];
  let croppedThumbs = new Map<string, string>();
  let markedThumbs: HTMLImageElement[] = [];
  const baseHtml2canvasOptions: Html2CanvasOptions = {
    ...html2canvasOptions,
    ...(captureHeight > 0 && (html2canvasOptions.height !== undefined || dynamicHeight > 0)
      ? {
          height: captureHeight,
          windowHeight: isAutoHeight
            ? captureHeight
            : Math.max(Number(html2canvasOptions.windowHeight) || 0, captureHeight),
        }
      : {}),
    ...(html2canvasOptions.scale !== undefined || safeScale !== requestedScale ? { scale: safeScale } : {}),
  };
  const hasSvg = element.tagName.toLowerCase() === 'svg' || Boolean(element.querySelector('svg'));
  const hasExplicitWindowHeight =
    !autoMeasuredHtml2CanvasOptions.has(html2canvasOptions)
    && html2canvasOptions.windowHeight !== undefined;

  const buildCaptureOptions = (
    stripMode: ImageStripMode,
    scaleOverride: number,
    allowAutoUpscale = true,
  ): Html2CanvasOptions => {
    const shouldRecalcAutoHeightInClone = isAutoHeight && (stripMode !== 'none' || failedImages.size > 0);
    const scaledOptions: Html2CanvasOptions = {
      ...baseHtml2canvasOptions,
      ...(html2canvasOptions.scale !== undefined || scaleOverride !== requestedScale
        ? { scale: scaleOverride }
        : {}),
    };
    if (shouldRecalcAutoHeightInClone) {
      delete scaledOptions.height;
      if (!hasExplicitWindowHeight) {
        delete scaledOptions.windowHeight;
      }
    }
    const needsOnclone = Boolean(
      exportHost
      || userOnclone
      || hasSvg
      || failedImages.size > 0
      || croppedThumbs.size > 0
      || stripMode !== 'none',
    );
    if (!needsOnclone) {
      return scaledOptions;
    }

    const captureOptions: Html2CanvasOptions = {
      ...scaledOptions,
      onclone: async (clonedDocument, clonedElement) => {
        const targetElement =
          (clonedElement as HTMLElement | null | undefined)
          ?? (captureId
            ? clonedDocument.querySelector<HTMLElement>(`[${EXPORT_CAPTURE_TARGET_ATTR}="${captureId}"]`)
            : null)
          ?? (captureId
            ? clonedDocument.querySelector<HTMLElement>(`[${EXPORT_CAPTURE_HOST_ACTIVE_ATTR}="${captureId}"]`)
            : null)
          ?? clonedDocument.body;

        if (targetElement) {
          sanitizeFailedExportImagesInClone(targetElement, stripMode, croppedThumbs);
          inlineSvgComputedColors(targetElement, clonedDocument);
        }

        if (captureId) {
          const clonedHost = clonedDocument.querySelector<HTMLElement>(
            `[${EXPORT_CAPTURE_HOST_ACTIVE_ATTR}="${captureId}"]`,
          );

          if (clonedHost) {
            clonedDocument.body.appendChild(clonedHost);
            Array.from(clonedDocument.body.children).forEach((child) => {
              if (child !== clonedHost) child.remove();
            });
            clonedDocument.documentElement.className = '';
            clonedDocument.body.className = '';
            const resolvedDocBg = typeof scaledOptions.backgroundColor === 'string' && scaledOptions.backgroundColor
              ? neutralizeCssColorFunctions(scaledOptions.backgroundColor)
              : '#ffffff';
            clonedDocument.documentElement.style.setProperty('background-color', resolvedDocBg, 'important');
            clonedDocument.documentElement.style.setProperty('transition', 'none', 'important');
            clonedDocument.body.style.setProperty('background-color', 'transparent', 'important');
            clonedDocument.body.style.setProperty('transition', 'none', 'important');
            neutralizeCssColorFunctionsInRoot(clonedDocument.documentElement);
            neutralizeCssColorFunctionsInRoot(clonedDocument.body);
            if (clonedElement) {
              neutralizeElementInlineColors(clonedElement as HTMLElement);
            }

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

        if (shouldRecalcAutoHeightInClone) {
          const cloneRect = targetElement?.getBoundingClientRect?.();
          const postStripWidth = Math.ceil(
            captureWidth
            || cloneRect?.width
            || targetElement?.scrollWidth
            || 0,
          );
          const postStripHeight = Math.ceil(
            targetElement?.scrollHeight
            || cloneRect?.height
            || 0,
          );
          if (postStripHeight > 0) {
            const candidateScale = (preStripExceededLimit && allowAutoUpscale) ? requestedScale : scaleOverride;
            const verifiedScale = resolveExportScale(postStripWidth, postStripHeight, candidateScale);
            if (
              verifiedScale !== scaleOverride
              || html2canvasOptions.scale !== undefined
              || verifiedScale !== requestedScale
            ) {
              captureOptions.scale = verifiedScale;
            }
          } else if (preStripExceededLimit) {
            throw new ExportTooLargeError();
          }
        }
      },
    };

    return captureOptions;
  };

  const restoreDocumentBackground = freezeDocumentBackground();
  try {
    const preparedThumbs = prepareMealThumbCrops(element, failedImages);
    croppedThumbs = preparedThumbs.croppedThumbs;
    markedThumbs = preparedThumbs.markedThumbs;

    if (exportHost) {
      captureId = `capture-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      element.setAttribute(EXPORT_CAPTURE_TARGET_ATTR, captureId);
      exportHost.setAttribute(EXPORT_CAPTURE_HOST_ACTIVE_ATTR, captureId);
    }

    const skippedNonBundledImages = new Set<HTMLImageElement>();
    failedImages.forEach((image) => {
      image.setAttribute(EXPORT_IMAGE_FAILED_ATTR, '1');
      markedFailedImages.push(image);
      if (isNonBundledExportImage(classifyExportImageSource(getImageSrcForClassification(image)))) {
        skippedNonBundledImages.add(image);
      }
    });

    const { default: html2canvas } = await import('html2canvas');
    if (!element.isConnected) {
      throw new ExportCancelledError();
    }
    const renderCanvasToPng = async (
      stripMode: ImageStripMode,
      scaleOverride = safeScale,
      allowAutoUpscale = true,
    ): Promise<string> => {
      if (!element.isConnected) {
        throw new ExportCancelledError();
      }
      const captureOptions = buildCaptureOptions(stripMode, scaleOverride, allowAutoUpscale);
      const canvas = await html2canvas(element, captureOptions);
      if (!element.isConnected) {
        if (canvas) {
          try {
            canvas.width = 0;
            canvas.height = 0;
          } catch {
            // 兼容只读或简化的测试桩对象
          }
        }
        throw new ExportCancelledError();
      }
      if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
        throw new ExportTooLargeError();
      }
      const effectiveScale = Number(captureOptions.scale) || scaleOverride;
      if (
        typeof canvas.width === 'number'
        && typeof canvas.height === 'number'
        && (
          canvas.width > MAX_EXPORT_DIMENSION
          || canvas.height > MAX_EXPORT_DIMENSION
          || canvas.width * canvas.height > MAX_EXPORT_PIXELS
        )
      ) {
        try {
          canvas.width = 0;
          canvas.height = 0;
        } catch {
          // 兼容只读或简化的测试桩对象
        }
        if (effectiveScale > 1) {
          return renderCanvasToPng(stripMode, 1, false);
        }
        throw new ExportTooLargeError();
      }
      let dataUrl = '';
      try {
        dataUrl = canvas.toDataURL('image/png');
      } finally {
        try {
          canvas.width = 0;
          canvas.height = 0;
        } catch {
          // 兼容只读或简化的测试桩对象
        }
      }
      if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,') || dataUrl.length <= 'data:image/png;base64,'.length) {
        throw new ExportTooLargeError();
      }
      if (dataUrl.length > MAX_EXPORT_BASE64_LENGTH) {
        if (effectiveScale > 1) {
          return renderCanvasToPng(stripMode, 1, false);
        }
        throw new ExportTooLargeError('导出图片体积过大，请精简内容或分段导出后重试');
      }
      return dataUrl;
    };

    const notifyIfSkippedImages = () => {
      if (!element.isConnected) {
        return;
      }
      if (skippedNonBundledImages.size > 0) {
        let localCount = 0;
        let remoteCount = 0;
        skippedNonBundledImages.forEach((img) => {
          const kind = classifyExportImageSource(getImageSrcForClassification(img));
          if (kind === 'local-user') localCount += 1;
          else if (kind === 'remote-http') remoteCount += 1;
        });
        let content: string;
        if (localCount > 0 && remoteCount > 0) {
          content = `已跳过 ${localCount} 张本地图片和 ${remoteCount} 张网络图片`;
        } else if (localCount > 0) {
          content = `已跳过 ${localCount} 张无法读取的本地图片`;
        } else {
          content = `已跳过 ${remoteCount || skippedNonBundledImages.size} 张无法读取的网络图片`;
        }
        showGlobalToast({
          type: 'warning',
          content,
        });
      }
    };

    try {
      const dataUrl = await renderCanvasToPng('none');
      notifyIfSkippedImages();
      return dataUrl;
    } catch (error) {
      if (!element.isConnected) {
        throw new ExportCancelledError();
      }
      if (!isImageOrTaintExportError(error) || !element.querySelector('img')) {
        throw error;
      }

      const allImages = Array.from(element.querySelectorAll<HTMLImageElement>('img'));
      const remoteHttpImages = allImages.filter(
        (img) => !failedImages.has(img) && classifyExportImageSource(getImageSrcForClassification(img)) === 'remote-http',
      );
      const localUserImages = allImages.filter(
        (img) => !failedImages.has(img) && classifyExportImageSource(getImageSrcForClassification(img)) === 'local-user',
      );

      if (remoteHttpImages.length > 0) {
        console.warn('Export image load or CORS taint encountered; retrying without remote HTTP images:', error);
        remoteHttpImages.forEach((img) => skippedNonBundledImages.add(img));
        try {
          const dataUrl = await renderCanvasToPng('strip-remote');
          notifyIfSkippedImages();
          return dataUrl;
        } catch (pass1Error) {
          if (!isImageOrTaintExportError(pass1Error) || localUserImages.length === 0) {
            throw pass1Error;
          }
          console.warn('Export image taint persisted after stripping remote HTTP images; retrying without local user images:', pass1Error);
        }
      }

      if (localUserImages.length > 0) {
        localUserImages.forEach((img) => skippedNonBundledImages.add(img));
        const dataUrl = await renderCanvasToPng('strip-remote-and-local');
        notifyIfSkippedImages();
        return dataUrl;
      }

      throw error;
    }
  } finally {
    restoreDocumentBackground();
    markedFailedImages.forEach((image) => {
      image.removeAttribute(EXPORT_IMAGE_FAILED_ATTR);
    });
    markedThumbs.forEach((image) => {
      image.removeAttribute(EXPORT_THUMB_CROP_ATTR);
    });
    if (captureId) {
      element.removeAttribute(EXPORT_CAPTURE_TARGET_ATTR);
      exportHost?.removeAttribute(EXPORT_CAPTURE_HOST_ACTIVE_ATTR);
    }
  }
});

const resolveDefaultBackgroundColor = (element: HTMLElement): string => {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return '#ffffff';
  }
  const raw = window.getComputedStyle(element).backgroundColor?.trim() ?? '';
  if (!raw || raw === 'transparent' || raw === 'rgba(0, 0, 0, 0)') {
    return '#ffffff';
  }
  return neutralizeCssColorFunctions(raw) || '#ffffff';
};

export const buildExportHtml2CanvasOptions = (
  element: HTMLElement,
  options: { scale?: number; backgroundColor?: string | null; height?: number } = {},
): Html2CanvasOptions => {
  const rect = element.getBoundingClientRect();
  const width = Math.ceil(rect.width || 1080);
  const hasExplicitHeight = options.height !== undefined;
  const height = hasExplicitHeight
    ? Math.ceil(options.height as number)
    : Math.ceil(element.scrollHeight || rect.height);
  const result: Html2CanvasOptions = {
    useCORS: true,
    scale: options.scale ?? 2,
    // 显式给底色，避免 html2canvas 回退去解析 html/body 的计算背景（--lm-sidebar-bg 是 color-mix，它无法解析）。
    backgroundColor: options.backgroundColor !== undefined
      ? options.backgroundColor
      : resolveDefaultBackgroundColor(element),
    width,
    height,
    windowWidth: width,
    windowHeight: height,
    scrollX: 0,
    scrollY: 0,
  };
  if (!hasExplicitHeight) {
    autoMeasuredHtml2CanvasOptions.add(result);
  }
  return result;
};
