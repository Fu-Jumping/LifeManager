import { useEffect, useRef } from 'react';
import legacyAppLogoUrl from '../../assets/logo-128.webp';

type RGB = [number, number, number];

interface DotSample {
  /** 0=空白/柱间间隙，1=绿色阶梯柱/茎干/中央叶脉，2=白色尖叶负空间。 */
  kind: 0 | 1 | 2;
  nx: number;
  ny: number;
  /** 0..1：左下深 → 右上亮的对角渐变权重。 */
  tone: number;
}

interface ThemePalette {
  isDark: boolean;
  accent: RGB;
  accentStrong: RGB;
  secondary: RGB;
  warm: RGB;
  ink: RGB;
}

const DEFAULT_LIGHT_ACCENT: RGB = [42, 136, 81];
const DEFAULT_LIGHT_STRONG: RGB = [30, 107, 63];
const DEFAULT_LIGHT_SECONDARY: RGB = [122, 139, 116];
const DEFAULT_LIGHT_WARM: RGB = [176, 137, 99];
const DEFAULT_LIGHT_INK: RGB = [27, 28, 26];
const DEFAULT_DARK_INK: RGB = [236, 234, 230];

const EMBLEM_GRID_SIZE = 35;

const parseColorToRgb = (raw: string, fallback: RGB): RGB => {
  const value = raw.trim();
  if (!value) {
    return fallback;
  }

  const hexMatch = value.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (hexMatch) {
    const hex = hexMatch[1];
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
      ];
    }
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }

  const rgbMatch = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (rgbMatch) {
    return [
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3])))),
    ];
  }

  return fallback;
};

const readThemePalette = (): ThemePalette => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      isDark: false,
      accent: DEFAULT_LIGHT_ACCENT,
      accentStrong: DEFAULT_LIGHT_STRONG,
      secondary: DEFAULT_LIGHT_SECONDARY,
      warm: DEFAULT_LIGHT_WARM,
      ink: DEFAULT_LIGHT_INK,
    };
  }
  const root = document.documentElement;
  const isDark = root.getAttribute('data-color-mode') === 'dark';
  const styles = window.getComputedStyle(root);
  const inkFallback = isDark ? DEFAULT_DARK_INK : DEFAULT_LIGHT_INK;
  return {
    isDark,
    accent: parseColorToRgb(styles.getPropertyValue('--lm-paper-accent'), DEFAULT_LIGHT_ACCENT),
    accentStrong: parseColorToRgb(styles.getPropertyValue('--lm-paper-accent-strong'), DEFAULT_LIGHT_STRONG),
    secondary: parseColorToRgb(styles.getPropertyValue('--chart-c2'), DEFAULT_LIGHT_SECONDARY),
    warm: parseColorToRgb(styles.getPropertyValue('--chart-c3'), DEFAULT_LIGHT_WARM),
    ink: parseColorToRgb(styles.getPropertyValue('--lm-paper-text'), inkFallback),
  };
};

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

const mixRgbTuple = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(lerp(a[0], b[0], t)),
  Math.round(lerp(a[1], b[1], t)),
  Math.round(lerp(a[2], b[2], t)),
];

const mixRgb = (a: RGB, b: RGB, t: number): string =>
  `${Math.round(lerp(a[0], b[0], t))}, ${Math.round(lerp(a[1], b[1], t))}, ${Math.round(lerp(a[2], b[2], t))}`;

const rgbToHsl = ([r, g, b]: RGB): [number, number, number] => {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) * 0.5;
  if (d === 0) {
    return [0, 0, l];
  }
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  } else if (max === gn) {
    h = ((bn - rn) / d + 2) * 60;
  } else {
    h = ((rn - gn) / d + 4) * 60;
  }
  return [h, s, l];
};

const hslToRgb = (h: number, s: number, l: number): RGB => {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp01(s);
  const light = clamp01(l);
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c * 0.5;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hue < 60) [rn, gn, bn] = [c, x, 0];
  else if (hue < 120) [rn, gn, bn] = [x, c, 0];
  else if (hue < 180) [rn, gn, bn] = [0, c, x];
  else if (hue < 240) [rn, gn, bn] = [0, x, c];
  else if (hue < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return [
    Math.round((rn + m) * 255),
    Math.round((gn + m) * 255),
    Math.round((bn + m) * 255),
  ];
};

const shiftHsl = (rgb: RGB, deltaHueDeg: number, deltaSat: number, deltaLight: number): RGB => {
  const [h, s, l] = rgbToHsl(rgb);
  return hslToRgb(
    h + deltaHueDeg,
    Math.max(0.12, Math.min(0.92, s + deltaSat)),
    Math.max(0.14, Math.min(0.88, l + deltaLight)),
  );
};

// 35x35 exact mask sampled from src/assets/logo.ico ('.' = empty/gap, 'L' = white leaf, '1'/'2'/'3' = green bars/vein deep->bright)
const LEGACY_LOGO_ROWS_35: readonly string[] = [
  '...................................',
  '.........................3333333...',
  '........................33333333...',
  '........................33333333...',
  '........................33333333...',
  '........................33333333...',
  '........................33333333...',
  '...............3333333..33333333...',
  '..............33333333..33333333...',
  '.............133333333..33333333...',
  '.............222333333..33333333...',
  '.............222233333..33333333...',
  '.............222223333..33333333...',
  '.............222223333..33333333...',
  '....2222222..222222333..LL333333...',
  '...11222222..222222222.LLL333333...',
  '...11212222..2222222LLLLLL333333...',
  '...11112222..2222LLLLLLLLL333333...',
  '...11111222..22LLLLLLLLLLL333333...',
  '...11111122..1LLLLLLLLLLLL333333...',
  '...11111112..LLLLLLLLLLLL2233333...',
  '...11111111.LLLLLL2LLLLLL2233333...',
  '...11111111LLLLL22LLLLLLL2222333...',
  '...11111111LLLL22LLLLLLL22223333...',
  '...11111111LLL22LLLLLLLL22222223...',
  '...11111111LL11LLLLLLLL.22222222...',
  '...11111111L11LLLLLLLL..22222222...',
  '...1111111111LLLLLLLL2..22222222...',
  '...1111111111LLLLLLL22..22222222...',
  '...111111111LLLLL11112..22222222...',
  '...111111111.111111111..22222222...',
  '...11111111..111111111..22222222...',
  '...11111111..111111111..22222222...',
  '....1111111..111111111..2222222....',
  '...................................',
];

const sampleLogoGrid = (img: HTMLImageElement, size: number): DotSample[] | null => {
  try {
    const offscreen = document.createElement('canvas');
    offscreen.width = size;
    offscreen.height = size;
    const ctx = offscreen.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return null;
    }
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    const samples: DotSample[] = [];
    let solidCount = 0;
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        const idx = (row * size + col) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        const nx = (col + 0.5) / size;
        const ny = (row + 0.5) / size;
        let kind: 0 | 1 | 2 = 0;
        let tone = 0;
        if (a >= 80) {
          const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          if (luminance > 200) {
            kind = 2;
          } else {
            kind = 1;
            solidCount += 1;
            tone = clamp01(((g - 85) / 100) * 0.5 + (nx * 0.55 + (1 - ny) * 0.45) * 0.5);
          }
        }
        samples.push({ kind, nx, ny, tone });
      }
    }
    return solidCount >= 220 ? samples : null;
  } catch {
    return null;
  }
};

const buildFallbackLegacySamples = (): DotSample[] => {
  const size = LEGACY_LOGO_ROWS_35.length;
  const samples: DotSample[] = [];
  for (let row = 0; row < size; row += 1) {
    const line = LEGACY_LOGO_ROWS_35[row];
    for (let col = 0; col < size; col += 1) {
      const ch = line[col] ?? '.';
      const nx = (col + 0.5) / size;
      const ny = (row + 0.5) / size;
      if (ch === 'L') {
        samples.push({ kind: 2, nx, ny, tone: 0 });
      } else if (ch === '1' || ch === '2' || ch === '3') {
        const diagTone = clamp01(nx * 0.58 + (1 - ny) * 0.52 - 0.1);
        const tierHint = ch === '1' ? 0.15 : ch === '2' ? 0.52 : 0.92;
        samples.push({ kind: 1, nx, ny, tone: clamp01(diagTone * 0.68 + tierHint * 0.32) });
      } else {
        samples.push({ kind: 0, nx, ny, tone: 0 });
      }
    }
  }
  return samples;
};

/**
 * 新对话欢迎页双层点阵背景：
 * 1) 底层全铺极轻稀疏环境点（边缘渐隐，鼠标滑过微亮）；
 * 2) 主体精准锚定问候语上方的 `.aiwb-startup__emblem-slot`，使用旧版 Windows 任务栏图标
 *    （`src/assets/logo.ico`）渲染 35×35 高精度三根独立阶梯柱 + 尖叶负空间 + 弯曲中央叶脉，
 *    并基于当前主题强调色派生三段对角渐变（深青绿 → 翠绿 → 春嫩黄绿）；
 *    鼠标移动与悬浮时平滑改变深浅、尺寸、位置与色温。
 */
export const StartupDotMatrixBackground = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return undefined;
    }

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return undefined;
    }
    if (!ctx) {
      return undefined;
    }

    const host = canvas.parentElement;
    const innerScroll = host?.querySelector('.aiwb-startup-scroll');
    const scrollContainer: HTMLElement | null = innerScroll instanceof HTMLElement
      ? innerScroll
      : host;
    const usesInnerScroll = Boolean(scrollContainer && host && scrollContainer !== host);
    const motionQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    let reducedMotion = Boolean(motionQuery?.matches);

    let palette = readThemePalette();
    let width = 0;
    let height = 0;
    let dpr = 1;
    let emblemRect = { left: 0, top: 0, size: 0 };
    let emblemSamples: DotSample[] = buildFallbackLegacySamples();

    const pointer = {
      tx: -9999,
      ty: -9999,
      x: -9999,
      y: -9999,
      targetStrength: 0,
      strength: 0,
    };

    let rafId: number | null = null;
    let scrollRafId: number | null = null;
    let destroyed = false;
    let observedSlot: Element | null = null;
    let ambientCacheCanvas: HTMLCanvasElement | null = null;
    let ambientCacheKey = '';

    const rebuildAmbientCache = (
      bgSpacing: number,
      cols: number,
      rows: number,
      offsetX: number,
      offsetY: number,
    ): HTMLCanvasElement | null => {
      try {
        if (!ctx || typeof ctx.drawImage !== 'function') {
          return null;
        }
        const nextKey = `${width}x${height}@${dpr}|${bgSpacing}|${palette.isDark ? 1 : 0}|${palette.ink.join(',')}`;
        if (ambientCacheCanvas && ambientCacheKey === nextKey) {
          return ambientCacheCanvas;
        }
        const off = ambientCacheCanvas ?? document.createElement('canvas');
        off.width = Math.max(1, Math.floor(width * dpr));
        off.height = Math.max(1, Math.floor(height * dpr));
        const offCtx = off.getContext('2d');
        if (!offCtx) {
          return null;
        }
        offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        offCtx.clearRect(0, 0, width, height);

        const cx = width * 0.5;
        const cy = height * 0.44;
        const maxDistX = width * 0.56;
        const maxDistY = height * 0.56;
        const buckets = new Map<string, Array<[number, number, number]>>();
        const baseAlphaScale = palette.isDark ? 0.075 : 0.055;

        for (let row = 0; row < rows; row += 1) {
          const y = offsetY + row * bgSpacing;
          const edgeY = (y - cy) / maxDistY;
          for (let col = 0; col < cols; col += 1) {
            const x = offsetX + col * bgSpacing;
            const edgeX = (x - cx) / maxDistX;
            const radial = Math.min(1, Math.hypot(edgeX, edgeY));
            const fade = Math.max(0, 1 - radial * radial);
            if (fade < 0.08) {
              continue;
            }
            const alphaBucket = Math.round(fade * 12) / 12;
            const alpha = (baseAlphaScale * alphaBucket).toFixed(3);
            const radius = 0.85 + alphaBucket * 0.2;
            let list = buckets.get(alpha);
            if (!list) {
              list = [];
              buckets.set(alpha, list);
            }
            list.push([x, y, radius]);
          }
        }

        const inkRgb = `${palette.ink[0]}, ${palette.ink[1]}, ${palette.ink[2]}`;
        for (const [alpha, dots] of buckets) {
          offCtx.fillStyle = `rgba(${inkRgb}, ${alpha})`;
          offCtx.beginPath();
          for (let i = 0; i < dots.length; i += 1) {
            const [x, y, r] = dots[i];
            offCtx.moveTo?.(x + r, y);
            offCtx.arc(x, y, r, 0, Math.PI * 2);
          }
          offCtx.fill();
        }

        ambientCacheCanvas = off;
        ambientCacheKey = nextKey;
        return off;
      } catch {
        return null;
      }
    };

    const getCanvasOriginRect = (): DOMRect | null => {
      const canvasRect = canvas.getBoundingClientRect();
      if (canvasRect.width > 0 || canvasRect.height > 0) {
        return canvasRect;
      }
      return host ? host.getBoundingClientRect() : null;
    };

    const measureEmblemRect = () => {
      if (!host) {
        return;
      }
      const originRect = getCanvasOriginRect();
      if (!originRect) {
        return;
      }
      const slot = host.querySelector('[data-testid="ai-startup-emblem-slot"]');
      if (slot) {
        const slotRect = slot.getBoundingClientRect();
        const size = Math.max(88, Math.min(slotRect.width, slotRect.height));
        const scrollTop = usesInnerScroll && scrollContainer ? scrollContainer.scrollTop : 0;
        emblemRect = {
          left: slotRect.left - originRect.left + (slotRect.width - size) * 0.5,
          top: slotRect.top - originRect.top + scrollTop + (slotRect.height - size) * 0.5,
          size,
        };
      } else {
        const fallbackSize = Math.max(120, Math.min(width * 0.34, height * 0.34, 184));
        emblemRect = {
          left: (width - fallbackSize) * 0.5,
          top: Math.max(16, height * 0.14),
          size: fallbackSize,
        };
      }
    };

    const draw = () => {
      if (!ctx || width <= 0 || height <= 0) {
        return;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // 仅当画布锚定在非滚动外层、由内层 .aiwb-startup-scroll 滚动时扣除 scrollTop；
      // 避免画布随滚动容器本身上移后再二次扣除造成 2 倍位移。
      const scrollOffset = usesInnerScroll && scrollContainer ? scrollContainer.scrollTop : 0;
      const bgSpacing = width < 640 ? 20 : 22;
      const ambientRadius = Math.max(130, Math.min(190, width * 0.18));
      const ambientRadiusSq = ambientRadius * ambientRadius;
      const cx = width * 0.5;
      const cy = height * 0.44;
      const maxDistX = width * 0.56;
      const maxDistY = height * 0.56;

      // 第一层：稀疏柔和的环境微点（静态层离屏缓存 + 仅在光晕半径内增量绘制悬停高光）
      const cols = Math.ceil(width / bgSpacing);
      const rows = Math.ceil(height / bgSpacing);
      const offsetX = (width - (cols - 1) * bgSpacing) * 0.5;
      const offsetY = (height - (rows - 1) * bgSpacing) * 0.5;
      const cachedAmbient = rebuildAmbientCache(bgSpacing, cols, rows, offsetX, offsetY);

      if (cachedAmbient) {
        ctx.drawImage(cachedAmbient, 0, 0, width, height);
        if (!reducedMotion && pointer.strength > 0.005) {
          const minCol = Math.max(0, Math.floor((pointer.x - ambientRadius - offsetX) / bgSpacing));
          const maxCol = Math.min(cols - 1, Math.ceil((pointer.x + ambientRadius - offsetX) / bgSpacing));
          const minRow = Math.max(0, Math.floor((pointer.y - ambientRadius - offsetY) / bgSpacing));
          const maxRow = Math.min(rows - 1, Math.ceil((pointer.y + ambientRadius - offsetY) / bgSpacing));
          const hoverBuckets = new Map<string, Array<[number, number, number]>>();
          for (let row = minRow; row <= maxRow; row += 1) {
            const y = offsetY + row * bgSpacing;
            for (let col = minCol; col <= maxCol; col += 1) {
              const x = offsetX + col * bgSpacing;
              const dx = x - pointer.x;
              const dy = y - pointer.y;
              const dSq = dx * dx + dy * dy;
              if (dSq >= ambientRadiusSq) {
                continue;
              }
              const t = 1 - Math.sqrt(dSq) / ambientRadius;
              const hover = t * t * (3 - 2 * t) * pointer.strength;
              if (hover < 0.04) {
                continue;
              }
              const qHover = Math.round(hover * 10) / 10;
              const alpha = (qHover * (palette.isDark ? 0.24 : 0.18)).toFixed(3);
              const radius = 0.85 + 0.2 + qHover * 0.9;
              const rgb = mixRgb(palette.ink, palette.accent, Math.min(1, qHover * 0.85));
              const fillKey = `rgba(${rgb}, ${alpha})`;
              let list = hoverBuckets.get(fillKey);
              if (!list) {
                list = [];
                hoverBuckets.set(fillKey, list);
              }
              list.push([x, y, radius]);
            }
          }
          for (const [fillKey, dots] of hoverBuckets) {
            ctx.fillStyle = fillKey;
            ctx.beginPath();
            for (let i = 0; i < dots.length; i += 1) {
              const [x, y, r] = dots[i];
              ctx.moveTo?.(x + r, y);
              ctx.arc(x, y, r, 0, Math.PI * 2);
            }
            ctx.fill();
          }
        }
      } else {
        const directBuckets = new Map<string, Array<[number, number, number]>>();
        for (let row = 0; row < rows; row += 1) {
          const y = offsetY + row * bgSpacing;
          const edgeY = (y - cy) / maxDistY;
          for (let col = 0; col < cols; col += 1) {
            const x = offsetX + col * bgSpacing;
            const edgeX = (x - cx) / maxDistX;
            const radial = Math.min(1, Math.hypot(edgeX, edgeY));
            const fade = Math.max(0, 1 - radial * radial);
            let hover = 0;
            if (!reducedMotion && pointer.strength > 0.005) {
              const dx = x - pointer.x;
              const dy = y - pointer.y;
              const dSq = dx * dx + dy * dy;
              if (dSq < ambientRadiusSq) {
                const t = 1 - Math.sqrt(dSq) / ambientRadius;
                hover = t * t * (3 - 2 * t) * pointer.strength;
              }
            }
            if (fade < 0.08 && hover < 0.04) {
              continue;
            }
            const alpha = ((palette.isDark ? 0.075 : 0.055) * fade + hover * (palette.isDark ? 0.24 : 0.18)).toFixed(2);
            const radius = 0.85 + fade * 0.2 + hover * 0.9;
            const rgb = hover > 0.01
              ? mixRgb(palette.ink, palette.accent, Math.min(1, Math.round(hover * 10) / 10 * 0.85))
              : `${palette.ink[0]}, ${palette.ink[1]}, ${palette.ink[2]}`;
            const fillKey = `rgba(${rgb}, ${alpha})`;
            let list = directBuckets.get(fillKey);
            if (!list) {
              list = [];
              directBuckets.set(fillKey, list);
            }
            list.push([x, y, radius]);
          }
        }
        for (const [fillKey, dots] of directBuckets) {
          ctx.fillStyle = fillKey;
          ctx.beginPath();
          for (let i = 0; i < dots.length; i += 1) {
            const [x, y, r] = dots[i];
            ctx.moveTo?.(x + r, y);
            ctx.arc(x, y, r, 0, Math.PI * 2);
          }
          ctx.fill();
        }
      }

      // 第二层：精准锚定在问候语正上方的旧版 Windows 任务栏图标点阵（35×35 高精度，三段主题色渐变）
      const emblemSize = emblemRect.size;
      if (emblemSize <= 0) {
        return;
      }
      const emblemLeft = emblemRect.left;
      const emblemTop = emblemRect.top - scrollOffset;
      const scale = emblemSize / 224;
      const emblemHoverRadius = Math.max(96, emblemSize * 0.56);
      const emblemHoverSq = emblemHoverRadius * emblemHoverRadius;
      const deepStop = palette.isDark
        ? shiftHsl(palette.accent, 18, 0.06, -0.06)
        : shiftHsl(palette.accent, 18, 0.08, -0.14);
      const midStop = palette.isDark
        ? shiftHsl(palette.accent, -6, 0.10, 0.09)
        : shiftHsl(palette.accent, -4, 0.06, 0.01);
      const brightStop = palette.isDark
        ? shiftHsl(palette.accent, -46, 0.16, 0.24)
        : shiftHsl(palette.accent, -46, 0.16, 0.15);
      const sampleGradient = (t: number): RGB => (
        t <= 0.52
          ? mixRgbTuple(deepStop, midStop, t / 0.52)
          : mixRgbTuple(midStop, brightStop, (t - 0.52) / 0.48)
      );

      const emblemBuckets = new Map<string, Array<[number, number, number]>>();
      for (let i = 0; i < emblemSamples.length; i += 1) {
        const sample = emblemSamples[i];
        if (sample.kind === 0) {
          continue;
        }
        const bx = emblemLeft + sample.nx * emblemSize;
        const by = emblemTop + sample.ny * emblemSize;
        if (by < -16 || by > height + 16) {
          continue;
        }

        let hover = 0;
        let pushX = 0;
        let pushY = 0;
        if (!reducedMotion && pointer.strength > 0.005) {
          const dx = bx - pointer.x;
          const dy = by - pointer.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < emblemHoverSq) {
            const dist = Math.sqrt(dSq);
            const t = 1 - dist / emblemHoverRadius;
            hover = t * t * (3 - 2 * t) * pointer.strength;
            if (dist > 0.5) {
              const push = hover * 3.0 * scale;
              pushX = (dx / dist) * push;
              pushY = (dy / dist) * push;
            }
          }
        }

        let radius = 0;
        let alpha = 0;
        let rgb = '';
        const qHover = Math.round(hover * 12) / 12;
        const qTone = Math.round(sample.tone * 10) / 10;

        if (sample.kind === 2) {
          // 白色尖叶镂空负空间：静息克制突出尖叶与弯曲叶脉，悬停浮现暖金春绿高光
          const restAlpha = palette.isDark ? 0.055 : 0.04;
          alpha = restAlpha + qHover * (palette.isDark ? 0.72 : 0.64);
          radius = (0.55 + qHover * 1.45) * scale;
          rgb = qHover > 0.01
            ? mixRgb(brightStop, palette.warm, Math.min(1, qHover * 0.92))
            : `${brightStop[0]}, ${brightStop[1]}, ${brightStop[2]}`;
        } else {
          // 三根独立阶梯柱 + 弯曲中央叶脉：三段对角渐变（深青绿 → 翠绿 → 春嫩黄绿）
          const baseRgb = sampleGradient(qTone);
          const hoverRgb = mixRgbTuple(brightStop, palette.warm, 0.28 + qTone * 0.42);
          const baseAlpha = palette.isDark
            ? (0.58 + qTone * 0.30)
            : (0.54 + qTone * 0.28);
          const restRadius = (1.78 + qTone * 0.32) * scale;
          alpha = Math.min(0.98, baseAlpha + qHover * (palette.isDark ? 0.26 : 0.32));
          radius = restRadius + qHover * 0.95 * scale;
          rgb = qHover > 0.01
            ? mixRgb(baseRgb, hoverRgb, Math.min(1, qHover * 1.05))
            : `${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]}`;
        }

        if (alpha <= 0.008 || radius <= 0.1) {
          continue;
        }
        const fillKey = `rgba(${rgb}, ${alpha.toFixed(2)})`;
        let list = emblemBuckets.get(fillKey);
        if (!list) {
          list = [];
          emblemBuckets.set(fillKey, list);
        }
        list.push([bx + pushX, by + pushY, radius]);
      }

      for (const [fillKey, dots] of emblemBuckets) {
        ctx.fillStyle = fillKey;
        ctx.beginPath();
        for (let i = 0; i < dots.length; i += 1) {
          const [x, y, r] = dots[i];
          ctx.moveTo?.(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (scrollRafId !== null) {
        window.cancelAnimationFrame(scrollRafId);
        scrollRafId = null;
      }
    };

    const tick = () => {
      if (destroyed) {
        rafId = null;
        return;
      }
      const ease = pointer.targetStrength > pointer.strength ? 0.22 : 0.12;
      pointer.strength += (pointer.targetStrength - pointer.strength) * ease;
      if (pointer.x < -5000 && pointer.tx > -5000) {
        pointer.x = pointer.tx;
        pointer.y = pointer.ty;
      } else if (pointer.tx > -5000) {
        pointer.x += (pointer.tx - pointer.x) * 0.24;
        pointer.y += (pointer.ty - pointer.y) * 0.24;
      }

      draw();

      const dx = Math.abs(pointer.tx - pointer.x);
      const dy = Math.abs(pointer.ty - pointer.y);
      const ds = Math.abs(pointer.targetStrength - pointer.strength);
      if (ds > 0.004 || (pointer.targetStrength > 0 && (dx > 0.35 || dy > 0.35))) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        pointer.strength = pointer.targetStrength;
        if (pointer.targetStrength === 0) {
          pointer.x = -9999;
          pointer.y = -9999;
        }
        draw();
        rafId = null;
      }
    };

    const ensureLoop = () => {
      if (reducedMotion || rafId !== null) {
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const syncSlotObserver = (observer: ResizeObserver | null) => {
      if (!observer || !host) {
        return;
      }
      const slot = host.querySelector('[data-testid="ai-startup-emblem-slot"]');
      if (slot && slot !== observedSlot) {
        if (observedSlot) {
          observer.unobserve(observedSlot);
        }
        observedSlot = slot;
        observer.observe(slot);
      }
    };

    let resizeObserver: ResizeObserver | null = null;

    const resize = () => {
      const target = host ?? canvas;
      const rect = target.getBoundingClientRect();
      width = Math.max(0, Math.floor(rect.width));
      height = Math.max(0, Math.floor(rect.height));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      syncSlotObserver(resizeObserver);
      measureEmblemRect();
      draw();
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (reducedMotion || !host) {
        return;
      }
      const rect = getCanvasOriginRect();
      if (!rect) {
        return;
      }
      pointer.tx = event.clientX - rect.left;
      pointer.ty = event.clientY - rect.top;
      pointer.targetStrength = 1;
      ensureLoop();
    };

    const handlePointerLeave = () => {
      pointer.targetStrength = 0;
      ensureLoop();
    };

    const handleScroll = () => {
      if (destroyed || scrollRafId !== null) {
        return;
      }
      if (typeof window.requestAnimationFrame !== 'function') {
        draw();
        return;
      }
      scrollRafId = window.requestAnimationFrame(() => {
        scrollRafId = null;
        if (!destroyed) {
          draw();
        }
      });
    };

    const handleMotionPreferenceChange = (event?: MediaQueryListEvent) => {
      reducedMotion = typeof event?.matches === 'boolean'
        ? event.matches
        : Boolean(motionQuery?.matches);
      if (reducedMotion) {
        stopLoop();
        pointer.targetStrength = 0;
        pointer.strength = 0;
        pointer.tx = -9999;
        pointer.ty = -9999;
        pointer.x = -9999;
        pointer.y = -9999;
      }
      draw();
    };

    // 异步解码旧版 Windows 任务栏图标，成功后无缝切换为 1:1 采样点阵
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (destroyed) {
        return;
      }
      const sampled = sampleLogoGrid(img, EMBLEM_GRID_SIZE);
      if (sampled) {
        emblemSamples = sampled;
        draw();
      }
    };
    img.src = legacyAppLogoUrl;

    if (typeof ResizeObserver !== 'undefined' && host) {
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(host);
    }
    resize();

    window.addEventListener('resize', resize);
    if (scrollContainer) {
      scrollContainer.addEventListener('scroll', handleScroll, { passive: true });
    }
    if (host) {
      host.addEventListener('pointermove', handlePointerMove, { passive: true });
      host.addEventListener('pointerleave', handlePointerLeave, { passive: true });
    }
    if (motionQuery) {
      if (typeof motionQuery.addEventListener === 'function') {
        motionQuery.addEventListener('change', handleMotionPreferenceChange);
      } else if (typeof motionQuery.addListener === 'function') {
        motionQuery.addListener(handleMotionPreferenceChange);
      }
    }

    let themeObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
      themeObserver = new MutationObserver(() => {
        palette = readThemePalette();
        draw();
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-color-mode', 'data-theme'],
      });
    }

    return () => {
      destroyed = true;
      stopLoop();
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      window.removeEventListener('resize', resize);
      if (scrollContainer) {
        scrollContainer.removeEventListener('scroll', handleScroll);
      }
      if (host) {
        host.removeEventListener('pointermove', handlePointerMove);
        host.removeEventListener('pointerleave', handlePointerLeave);
      }
      if (motionQuery) {
        if (typeof motionQuery.removeEventListener === 'function') {
          motionQuery.removeEventListener('change', handleMotionPreferenceChange);
        } else if (typeof motionQuery.removeListener === 'function') {
          motionQuery.removeListener(handleMotionPreferenceChange);
        }
      }
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="aiwb-dot-matrix"
      aria-hidden="true"
      data-testid="ai-startup-dot-matrix"
    />
  );
};
