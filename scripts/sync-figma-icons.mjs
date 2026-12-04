import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const HOME_ASSETS_DIR = path.join(ROOT, '.design/figma-refresh-v1/sources/home/assets');
const ICONS_SVG_DIR = path.join(ROOT, '.design/figma-refresh-v1/sources/icons/svg');
const OUT_SVG_DIR = path.join(ROOT, 'src/assets/figma-icons/svg');
const OUT_REGISTRY_FILE = path.join(ROOT, 'src/assets/figma-icons/iconRegistry.ts');

/**
 * 经过逐个核验的 Figma 图标资产映射表：
 * - home-asset: 直接取自 .design/figma-refresh-v1/sources/home/assets/（Figma 导出的无底框轮廓矢量）
 * - figma-icon: 取自 .design/figma-refresh-v1/sources/icons/svg/（Alway Icons 组件库，清洗白色画布矩形并转为 currentColor）
 */
const FIGMA_ICON_SOURCES = {
  // Navigation & Window / Sidebar
  'home': { kind: 'figma-icon', file: '284-39.svg' },
  'sidebar-left': { kind: 'home-asset', file: 'imgSidebarLeft.svg' },
  'sidebar-open': { kind: 'home-asset', file: 'imgSidebarLeft.svg' },
  'sidebar-close': { kind: 'figma-icon', file: '265-60.svg' },
  'sidebar-right': { kind: 'figma-icon', file: '233-283.svg' },
  'sun': { kind: 'figma-icon', file: '156-245.svg' },
  'moon': { kind: 'figma-icon', file: '99-346.svg' },
  'settings': { kind: 'home-asset', file: 'imgSettings.svg' },
  'tweaks': { kind: 'figma-icon', file: '219-624.svg' },
  'wrench': { kind: 'figma-icon', file: '245-1076.svg' },
  'bell': { kind: 'figma-icon', file: '110-1197.svg' },

  // Arrows & Chevrons
  'chevron-down': { kind: 'home-asset', file: 'imgChevronDown.svg' },
  'chevron-up': { kind: 'figma-icon', file: '158-408.svg' },
  'chevron-left': { kind: 'figma-icon', file: '158-393.svg' },
  'chevron-right': { kind: 'figma-icon', file: '158-396.svg' },
  'arrow-left': { kind: 'figma-icon', file: '100-397.svg' },
  'arrow-right': { kind: 'figma-icon', file: '100-396.svg' },
  'arrow-up': { kind: 'figma-icon', file: '100-395.svg' },
  'arrow-down': { kind: 'figma-icon', file: '100-394.svg' },
  'external-link': { kind: 'figma-icon', file: '100-443.svg' },
  'expand': { kind: 'home-asset', file: 'imgExpandDiagonal.svg' },

  // Common Actions
  'plus': { kind: 'home-asset', file: 'imgPlus.svg' },
  'minus': { kind: 'home-asset', file: 'imgMinus.svg' },
  'close': { kind: 'home-asset', file: 'imgCross.svg' },
  'check': { kind: 'figma-icon', file: '195-143.svg' },
  'checkmark': { kind: 'home-asset', file: 'imgCheckboxCheckmark.svg' },
  'search': { kind: 'figma-icon', file: '158-316.svg' },
  'refresh': { kind: 'figma-icon', file: '219-712.svg' },
  'copy': { kind: 'figma-icon', file: '216-204.svg' },
  'download': { kind: 'figma-icon', file: '103-10.svg' },
  'share': { kind: 'figma-icon', file: '158-62.svg' },
  'edit': { kind: 'figma-icon', file: '219-864.svg' },
  'trash': { kind: 'figma-icon', file: '223-1170.svg' },
  'filter': { kind: 'figma-icon', file: '230-311.svg' },
  'more': { kind: 'figma-icon', file: '99-78.svg' },
  'more-vertical': { kind: 'figma-icon', file: '110-1110.svg' },
  'eye': { kind: 'figma-icon', file: '100-206.svg' },
  'lock': { kind: 'figma-icon', file: '100-350.svg' },
  'unlock': { kind: 'figma-icon', file: '100-319.svg' },

  // Status & Indicators
  'success': { kind: 'home-asset', file: 'imgSuccess.svg' },
  'warning': { kind: 'home-asset', file: 'imgWarning.svg' },
  'info': { kind: 'figma-icon', file: '195-50.svg' },
  'sparkle': { kind: 'home-asset', file: 'imgSparkle.svg' },

  // Domain: Productivity, Notes, Wellness, Focus
  'book': { kind: 'home-asset', file: 'imgBookClosed.svg' },
  'calendar': { kind: 'home-asset', file: 'imgCalendar.svg' },
  'calendar-day': { kind: 'figma-icon', file: '434-30.svg' },
  'calendar-week-icon': { kind: 'figma-icon', file: '434-35.svg' },
  'clock': { kind: 'home-asset', file: 'imgClock.svg' },
  'timer': { kind: 'home-asset', file: 'imgHourglass.svg' },
  'clipboard': { kind: 'figma-icon', file: '216-223.svg' },
  'checklist': { kind: 'figma-icon', file: '204-117.svg' },
  'fire': { kind: 'home-asset', file: 'imgFire.svg' },
  'repeat': { kind: 'home-asset', file: 'imgRepeat.svg' },
  'utensils': { kind: 'home-asset', file: 'imgForkAndKnife.svg' },
  'trend-up': { kind: 'home-asset', file: 'imgTrendUp.svg' },
  'trend-down': { kind: 'home-asset', file: 'imgTrendDown.svg' },
  'assistant': { kind: 'figma-icon', file: '227-151.svg' },
  'bolt': { kind: 'figma-icon', file: '130-306.svg' },
  'inbox': { kind: 'figma-icon', file: '274-7.svg' },
  'star': { kind: 'figma-icon', file: '265-70.svg' },
  'heart': { kind: 'figma-icon', file: '171-110.svg' },

  // Media & Focus Player
  'play': { kind: 'figma-icon', file: '172-34.svg' },
  'pause': { kind: 'figma-icon', file: '172-71.svg' },
  'skip-forward': { kind: 'figma-icon', file: '172-25.svg' },
  'skip-backward': { kind: 'figma-icon', file: '172-30.svg' },
  'music': { kind: 'figma-icon', file: '219-487.svg' },
  'image': { kind: 'figma-icon', file: '240-740.svg' },

  // Files & Folders & Rich Text Editor
  'file': { kind: 'figma-icon', file: '242-974.svg' },
  'file-text': { kind: 'figma-icon', file: '249-431.svg' },
  'folder': { kind: 'figma-icon', file: '240-934.svg' },
  'folder-open': { kind: 'figma-icon', file: '240-924.svg' },
  'heading-1': { kind: 'figma-icon', file: '255-457.svg' },
  'heading-2': { kind: 'figma-icon', file: '255-451.svg' },
  'heading-3': { kind: 'figma-icon', file: '255-446.svg' },
  'quote': { kind: 'figma-icon', file: '255-494.svg' },
  'code': { kind: 'figma-icon', file: '261-19.svg' },
  'list-ordered': { kind: 'figma-icon', file: '255-464.svg' },
  'list-unordered': { kind: 'figma-icon', file: '255-482.svg' },
  'table': { kind: 'figma-icon', file: '268-100.svg' },
  'link': { kind: 'figma-icon', file: '256-510.svg' },
  'bold': { kind: 'figma-icon', file: '249-66.svg' },
  'italic': { kind: 'figma-icon', file: '249-78.svg' },
  'underline': { kind: 'figma-icon', file: '249-93.svg' },

  // Special Home/Figma Illustrations (clean opacity-preserving monochrome)
  'focus-indicator': { kind: 'home-asset', file: 'imgFocus.svg' },
  'time-divider': { kind: 'home-asset', file: 'imgTimeDivider.svg' },
  'calendar-week-illustration': { kind: 'home-asset', file: 'imgCalendarWeek.svg' },
  'weekly-summary-illustration': { kind: 'home-asset', file: 'imgWeeklySummary.svg' },
};

/**
 * Alway Icons 中明确缺失的少数专用矢量符号（使用与 Figma 96x96 体系一致的 6px 描边风格补全）
 */
const CUSTOM_FALLBACK_ICONS = {
  'stop': {
    viewBox: '0 0 96 96',
    inner: '<rect x="21" y="21" width="54" height="54" rx="10" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/>',
  },
  'eye-off': {
    viewBox: '0 0 96 96',
    inner: '<path d="M14 48C22 31 34 23 48 23C62 23 74 31 82 48C74 65 62 73 48 73C34 73 22 65 14 48Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M18 78L78 18" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'loader': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 14A34 34 0 1 1 18.6 65" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/>',
  },
  'minimize': {
    viewBox: '0 0 96 96',
    inner: '<path d="M20 40H40V20M76 56H56V76M40 40L18 18M56 56L78 78" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'pip': {
    viewBox: '0 0 96 96',
    inner: '<rect x="14" y="20" width="68" height="56" rx="10" stroke="currentColor" stroke-width="6" fill="none"/><rect x="46" y="46" width="24" height="18" rx="4" stroke="currentColor" stroke-width="6" fill="none"/>',
  },
  'chart-pie': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 14A34 34 0 1 0 82 48H48V14Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M58 15.5A34 34 0 0 1 80.5 38H58V15.5Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/>',
  },
  'sprout': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 80V44" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M48 48C48 31 61 20 77 20C77 36 66 48 48 48Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M48 56C48 41 36 31 20 31C20 47 31 56 48 56Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/>',
  },
  'heading': {
    viewBox: '0 0 96 96',
    inner: '<path d="M24 20V76M72 20V76M24 48H72" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'heading-4': {
    viewBox: '0 0 96 96',
    inner: '<path d="M15 20V76M51 20V76M15 48H51" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M77 78V48L63 66H81" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'heading-5': {
    viewBox: '0 0 96 96',
    inner: '<path d="M15 20V76M51 20V76M15 48H51" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M80 48H65V60C68 58.5 72 58 76 60C80 62 81 67 79 72C77 76 72 78 65 76" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'heading-6': {
    viewBox: '0 0 96 96',
    inner: '<path d="M15 20V76M51 20V76M15 48H51" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M79 50C73 48 66 53 65 62C64 71 67 77 73 77C78 77 81 73 81 68C81 63 77 60 72 60C68 60 65 62 65 66" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'pilcrow': {
    viewBox: '0 0 96 96',
    inner: '<path d="M46 50H36C27 50 21 44 21 35C21 26 27 20 36 20H72M46 20V76M64 20V76" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'file-plus': {
    viewBox: '0 0 96 96',
    inner: '<path d="M24 14H56L72 30V76C72 79.3 69.3 82 66 82H24C20.7 82 18 79.3 18 76V20C18 16.7 20.7 14 24 14Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M45 45V65M35 55H55" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'file-up': {
    viewBox: '0 0 96 96',
    inner: '<path d="M24 14H56L72 30V76C72 79.3 69.3 82 66 82H24C20.7 82 18 79.3 18 76V20C18 16.7 20.7 14 24 14Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M45 64V44M36 53L45 44L54 53" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  'file-search': {
    viewBox: '0 0 96 96',
    inner: '<path d="M52 14H24C20.7 14 18 16.7 18 20V76C18 79.3 20.7 82 24 82H66C69.3 82 72 79.3 72 76V34L52 14Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><circle cx="43" cy="52" r="11" stroke="currentColor" stroke-width="6" fill="none"/><path d="M51 60L59 68" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'leaf': {
    viewBox: '0 0 96 96',
    inner: '<path d="M76 20C50 20 22 34 22 62C22 70 28 76 36 76C64 76 76 48 76 20Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M20 76C32 64 46 50 62 36" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'globe': {
    viewBox: '0 0 96 96',
    inner: '<circle cx="48" cy="48" r="32" stroke="currentColor" stroke-width="6" fill="none"/><ellipse cx="48" cy="48" rx="14" ry="32" stroke="currentColor" stroke-width="6" fill="none"/><path d="M18 48H78" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'broom': {
    viewBox: '0 0 96 96',
    inner: '<path d="M22 74L44 52M54 20L76 42L60 58C52 66 40 66 32 58L28 54C20 46 20 34 28 26L44 10" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'send': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 76V22M26 42L48 20L70 42" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'lightbulb': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 16C33 16 22 27 22 41C22 50 27 57 34 62V70H62V62C69 57 74 50 74 41C74 27 63 16 48 16Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M38 80H58" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'memory-stack': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 16L78 32L48 48L18 32L48 16Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M18 48L48 64L78 48M18 64L48 80L78 64" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'user': {
    viewBox: '0 0 96 96',
    inner: '<circle cx="48" cy="30" r="14" stroke="currentColor" stroke-width="6" fill="none"/><path d="M20 78C20 62 32 54 48 54C64 54 76 62 76 78" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/>',
  },
  'message-question': {
    viewBox: '0 0 96 96',
    inner: '<path d="M18 22H78V62H42L24 76V62H18V22Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M42 36C42 32 45 29 49 29C53 29 56 32 56 35C56 39 50 40 49 45M49 53H49.1" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
};

function sanitizeSvg(rawSvg, { preserveOriginal = false } = {}) {
  let svg = rawSvg.trim();

  // Strip XML declaration or comments if any
  svg = svg.replace(/<\?xml[\s\S]*?\?>/gi, '').replace(/<!--[\s\S]*?-->/g, '').trim();

  // Extract viewBox
  const vbMatch = svg.match(/viewBox="([^"]+)"/i);
  const viewBox = vbMatch ? vbMatch[1] : '0 0 96 96';

  // Extract inner content between <svg ...> and </svg>
  const innerMatch = svg.match(/<svg[^>]*>([\s\S]*?)<\/svg>/i);
  let inner = innerMatch ? innerMatch[1].trim() : svg;

  // Strip full-canvas background <rect ... fill="white" .../>
  inner = inner.replace(/<rect[^>]*width="96"[^>]*height="96"[^>]*fill="white"[^>]*\/?>/gi, '');
  inner = inner.replace(/<rect[^>]*fill="white"[^>]*width="96"[^>]*height="96"[^>]*\/?>/gi, '');
  inner = inner.replace(/<rect[^>]*fill="#FFFFFF"[^>]*\/?>/gi, '');

  if (!preserveOriginal) {
    // Normalize CSS variable or solid monochrome hex fills/strokes to currentColor
    inner = inner.replace(/var\(--fill-0,\s*#[0-9A-Fa-f]{3,8}\)/g, 'currentColor');
    inner = inner.replace(/var\(--stroke-0,\s*#[0-9A-Fa-f]{3,8}\)/g, 'currentColor');
    inner = inner.replace(/\bfill="(black|#[0-9A-Fa-f]{3,8})"/gi, 'fill="currentColor"');
    inner = inner.replace(/\bstroke="(black|#[0-9A-Fa-f]{3,8})"/gi, 'stroke="currentColor"');
    // For white elements: keep stroke if present (make fill="none"), otherwise convert solid white glyph to currentColor
    inner = inner.replace(/<path\b([^>]*)>/gi, (full, attrs) => {
      let next = attrs;
      if (/\bfill="white"/i.test(next)) {
        next = /\bstroke="/i.test(next)
          ? next.replace(/\bfill="white"/gi, 'fill="none"')
          : next.replace(/\bfill="white"/gi, 'fill="currentColor"');
      }
      next = next.replace(/\bstroke="white"/gi, 'stroke="currentColor"');
      return `<path${next}>`;
    });
    inner = inner.replace(/\bfill="white"/gi, 'fill="none"').replace(/\bstroke="white"/gi, 'stroke="currentColor"');
  } else {
    inner = inner.replace(/var\(--fill-0,\s*(#[0-9A-Fa-f]{3,8})\)/g, '$1');
    inner = inner.replace(/var\(--stroke-0,\s*(#[0-9A-Fa-f]{3,8})\)/g, '$1');
  }

  inner = inner.replace(/\s+/g, ' ').trim();
  return { viewBox, inner, fullSvg: `<svg viewBox="${viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg">${inner}</svg>` };
}

function main() {
  fs.mkdirSync(OUT_SVG_DIR, { recursive: true });
  const registryEntries = {};

  for (const [iconName, spec] of Object.entries(FIGMA_ICON_SOURCES)) {
    const srcDir = spec.kind === 'home-asset' ? HOME_ASSETS_DIR : ICONS_SVG_DIR;
    const srcPath = path.join(srcDir, spec.file);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing Figma icon source file for "${iconName}": ${srcPath}`);
    }
    const raw = fs.readFileSync(srcPath, 'utf8');
    const cleaned = sanitizeSvg(raw, { preserveOriginal: Boolean(spec.preserveOriginal) });
    fs.writeFileSync(path.join(OUT_SVG_DIR, `${iconName}.svg`), `${cleaned.fullSvg}\n`, 'utf8');
    registryEntries[iconName] = {
      viewBox: cleaned.viewBox,
      inner: cleaned.inner,
      source: `${spec.kind}:${spec.file}`,
    };
  }

  for (const [iconName, def] of Object.entries(CUSTOM_FALLBACK_ICONS)) {
    const fullSvg = `<svg viewBox="${def.viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg">${def.inner}</svg>`;
    fs.writeFileSync(path.join(OUT_SVG_DIR, `${iconName}.svg`), `${fullSvg}\n`, 'utf8');
    registryEntries[iconName] = {
      viewBox: def.viewBox,
      inner: def.inner,
      source: 'figma-matched-fallback',
    };
  }

  const lines = [
    '// 自动生成文件 — 请通过 `node scripts/sync-figma-icons.mjs` 更新',
    '// 来源：.design/figma-refresh-v1/sources/home/assets/ 与 sources/icons/svg/',
    '',
    'export interface FigmaIconEntry {',
    '  viewBox: string;',
    '  inner: string;',
    '  source: string;',
    '}',
    '',
    `export const FIGMA_ICON_REGISTRY = ${JSON.stringify(registryEntries, null, 2)} as const satisfies Record<string, FigmaIconEntry>;`,
    '',
    'export type FigmaIconName = keyof typeof FIGMA_ICON_REGISTRY;',
    '',
  ];

  fs.writeFileSync(OUT_REGISTRY_FILE, lines.join('\n'), 'utf8');
  console.log(`Synced ${Object.keys(registryEntries).length} Figma icons -> ${path.relative(ROOT, OUT_REGISTRY_FILE)}`);
}

main();
