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

// html2canvas 在渲染前无条件解析原文档 html/body 的计算背景色（bQ）；
// 外壳底色（--lm-sidebar-bg 等 CSS Color 4 变量）的计算值是 color(srgb …)，
// 它解析不了会中断整次导出。截图期间把两处内联背景烘焙为同色 rgba（视觉不变），结束即恢复。
const freezeDocumentBackground = (): (() => void) => {
  const roots: Array<HTMLElement> = [document.documentElement, document.body];
  const restores: Array<() => void> = [];

  roots.forEach((root) => {
    if (!root) return;
    const previousInline = root.style.background;
    const previousTransition = root.style.transition;
    const computedBackground = getComputedStyle(root).backgroundColor;
    // body 有 background-color 过渡（index.css 0.3s）：写内联后 computed 会停在
    // 过渡插值帧（仍是 color(srgb …) 形式），必须同时关掉过渡让 computed 立即落纯色。
    root.style.transition = 'none';
    root.style.backgroundColor = neutralizeCssColorFunctions(computedBackground);
    restores.push(() => {
      root.style.background = previousInline;
      root.style.transition = previousTransition;
    });
  });

  return () => restores.forEach((restore) => restore());
};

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
            // 把导出宿主摘到克隆文档 body 顶层，并移除应用壳等其余节点：
            // html2canvas 解析克隆文档元素的计算样式，页面与外壳使用的
            // color-mix() 等新式颜色函数它无法解析，会中断整次导出；
            // 截图目标只是宿主子树，移除其余节点不改变渲染结果。
            clonedDocument.body.appendChild(clonedHost);
            Array.from(clonedDocument.body.children).forEach((child) => {
              if (child !== clonedHost) child.remove();
            });
            // html/body 自身的计算背景（如 --lm-sidebar-bg 的 color-mix）同样会被
            // html2canvas 当作画布底色解析，显式改成纯白底并摘掉主题类。
            clonedDocument.documentElement.className = '';
            clonedDocument.body.className = '';
            // 克隆 iframe 会复制原文档的动态样式表（antd cssinjs 等 66 张），
            // 其中 html/body 级别规则的计算背景是 color-mix 的求值形式 color(srgb …)，
            // 普通 background 简写写不过它们；html2canvas 渲染前无条件解析这两处背景，
            // 必须用内联 !important（级联最高优先级）锁成它能解析的纯色。
            clonedDocument.documentElement.style.setProperty('background-color', '#ffffff', 'important');
            clonedDocument.documentElement.style.setProperty('transition', 'none', 'important');
            clonedDocument.body.style.setProperty('background-color', 'transparent', 'important');
            clonedDocument.body.style.setProperty('transition', 'none', 'important');
            // html/body 根的内联样式里还有从原文档复制来的自定义属性
            // （如 --lm-sidebar-bg 的计算值 color(srgb …)），渲染器做 var 替换时同样会解析它。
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
      },
    };
  }

  await waitForExportCaptureReady(element, frameCount);

  const restoreDocumentBackground = freezeDocumentBackground();

  try {
    const { default: html2canvas } = await import('html2canvas');
    const canvas = await html2canvas(element, nextHtml2canvasOptions);
    return canvas.toDataURL('image/png');
  } finally {
    restoreDocumentBackground();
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
    // 导出长图为白底内容；显式给底色，避免 html2canvas 回退去解析
    // html/body 的计算背景（--lm-sidebar-bg 是 color-mix，它无法解析）。
    backgroundColor: options.backgroundColor ?? '#ffffff',
    width,
    height,
    windowWidth: width,
    windowHeight: height,
    scrollX: 0,
    scrollY: 0,
  };
};
