import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const DESIGN_SOURCES_REL = 'figma-refresh-v1/sources';

function isDesignDir(candidate) {
  if (!candidate) return false;
  return (
    fs.existsSync(path.join(candidate, DESIGN_SOURCES_REL, 'icons/svg')) &&
    fs.existsSync(path.join(candidate, DESIGN_SOURCES_REL, 'home/assets'))
  );
}

/**
 * `.design/` 被 .gitignore 保护，通常只存在于主仓库。
 * 解析顺序：LM_DESIGN_DIR -> 当前工作树 .design -> git rev-parse --git-common-dir 推导的主仓库 .design。
 * 全程只读消费，不创建软链接，也不向主仓库写入任何文件。
 */
function resolveDesignDir() {
  const candidates = [];

  if (process.env.LM_DESIGN_DIR) {
    candidates.push(path.resolve(process.env.LM_DESIGN_DIR));
  }
  candidates.push(path.join(ROOT, '.design'));

  try {
    const commonDir = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (commonDir) {
      const resolvedCommonDir = path.resolve(ROOT, commonDir);
      candidates.push(path.join(path.dirname(resolvedCommonDir), '.design'));
    }
  } catch {
    // 非 git 工作区时跳过，由候选目录校验兜底
  }

  for (const candidate of candidates) {
    if (isDesignDir(candidate)) return candidate;
  }

  throw new Error(
    `无法定位 .design 目录，请设置 LM_DESIGN_DIR 或确认主仓库存在 .design/${DESIGN_SOURCES_REL}。已尝试：${candidates.join(', ')}`
  );
}

const DESIGN_DIR = resolveDesignDir();
const HOME_ASSETS_DIR = path.join(DESIGN_DIR, DESIGN_SOURCES_REL, 'home/assets');
const ICONS_SVG_DIR = path.join(DESIGN_DIR, DESIGN_SOURCES_REL, 'icons/svg');
const OUT_SVG_DIR = path.join(ROOT, 'src/assets/figma-icons/svg');
const OUT_REGISTRY_FILE = path.join(ROOT, 'src/assets/figma-icons/iconRegistry.ts');
const OUT_ENTRIES_FILE = path.join(ROOT, 'src/assets/figma-icons/iconEntries.ts');

/**
 * 经过逐个核验的 Figma 图标资产映射表：
 * - home-asset: 直接取自 .design/figma-refresh-v1/sources/home/assets/（Figma 导出的无底框轮廓矢量）
 * - figma-icon: 取自 .design/figma-refresh-v1/sources/icons/svg/（Alway Icons 组件库，清洗白色画布矩形并转为 currentColor）
 */
const FIGMA_ICON_SOURCES = {
  // Navigation & Window / Sidebar
  'home': { kind: 'figma-icon', file: '284-39.svg' },
  'sidebar-left': { kind: 'home-asset', file: 'imgSidebarLeft.svg' },
  'sidebar-left-filled': { kind: 'home-asset', file: 'imgSidebarLeft.svg', filledVariant: 'sidebar-left' },
  'sidebar-close': { kind: 'figma-icon', file: '265-60.svg' },
  'sidebar-right': { kind: 'figma-icon', file: '233-283.svg' },
  'sidebar-right-filled': { kind: 'figma-icon', file: '233-283.svg', filledVariant: 'sidebar-right' },
  'sun': { kind: 'figma-icon', file: '156-245.svg' },
  'moon': { kind: 'figma-icon', file: '99-346.svg' },
  'settings': { kind: 'home-asset', file: 'imgSettings.svg' },
  'tweaks': { kind: 'figma-icon', file: '219-624.svg' },
  'wrench': { kind: 'figma-icon', file: '245-1076.svg' },
  'bell': { kind: 'figma-icon', file: '110-1197.svg' },

  // Arrows & Chevrons
  'chevron-down': { kind: 'home-asset', file: 'imgChevronDown.svg', stripFillOpacity: true },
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
  'checkmark': { kind: 'home-asset', file: 'imgCheckboxCheckmark.svg', stripFillOpacity: true },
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
  'success': { kind: 'home-asset', file: 'imgSuccess.svg', stripFillOpacity: true },
  'warning': { kind: 'home-asset', file: 'imgWarning.svg' },
  'info': { kind: 'figma-icon', file: '195-50.svg' },
  'sparkle': { kind: 'home-asset', file: 'imgSparkle.svg', stripFillOpacity: true },

  // Domain: Productivity, Notes, Wellness, Focus
  'book': { kind: 'home-asset', file: 'imgBookClosed.svg' },
  'calendar': { kind: 'home-asset', file: 'imgCalendar.svg', stripFillOpacity: true },
  'calendar-day': { kind: 'figma-icon', file: '434-30.svg' },
  'calendar-week-icon': { kind: 'figma-icon', file: '434-35.svg' },
  'clock': { kind: 'home-asset', file: 'imgClock.svg', stripFillOpacity: true },
  'timer': { kind: 'home-asset', file: 'imgHourglass.svg', stripFillOpacity: true },
  'clipboard': { kind: 'figma-icon', file: '216-223.svg' },
  'checklist': { kind: 'figma-icon', file: '204-117.svg' },
  'fire': { kind: 'home-asset', file: 'imgFire.svg' },
  'repeat': { kind: 'home-asset', file: 'imgRepeat.svg', stripFillOpacity: true },
  'utensils': { kind: 'home-asset', file: 'imgForkAndKnife.svg', stripFillOpacity: true },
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

  // 全站替换 @ant-design/icons 所需、且 Alway Icons 中确有对应矢量的补充符号
  'check-circle': { kind: 'figma-icon', file: '216-196.svg' },
  'check-circle-filled': { kind: 'figma-icon', file: '216-197.svg' },
  'close-circle': { kind: 'figma-icon', file: '374-35.svg' },
  'close-circle-filled': { kind: 'figma-icon', file: '374-32.svg' },
  'clock-circle': { kind: 'figma-icon', file: '123-413.svg' },
  'camera': { kind: 'figma-icon', file: '421-2.svg' },
  'file-image': { kind: 'figma-icon', file: '240-909.svg' },
  'font-size': { kind: 'figma-icon', file: '256-589.svg' },

  // Special Home/Figma Illustrations (clean opacity-preserving monochrome)
  'focus-indicator': { kind: 'home-asset', file: 'imgFocus.svg' },
  'time-divider': { kind: 'home-asset', file: 'imgTimeDivider.svg' },
  'calendar-week-illustration': { kind: 'home-asset', file: 'imgCalendarWeek.svg', stripFillOpacity: true },
  'weekly-summary-illustration': { kind: 'home-asset', file: 'imgWeeklySummary.svg', stripFillOpacity: true },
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
  'memory-stack-filled': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 16L78 32L48 48L18 32L48 16Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="currentColor"/><path d="M18 48L48 64L78 48M18 64L48 80L78 64" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
    source: 'figma-matched-fallback#filled',
  },
  'user': {
    viewBox: '0 0 96 96',
    inner: '<circle cx="48" cy="30" r="14" stroke="currentColor" stroke-width="6" fill="none"/><path d="M20 78C20 62 32 54 48 54C64 54 76 62 76 78" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/>',
  },
  'message-question': {
    viewBox: '0 0 96 96',
    inner: '<path d="M18 22H78V62H42L24 76V62H18V22Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M42 36C42 32 45 29 49 29C53 29 56 32 56 35C56 39 50 40 49 45M49 53H49.1" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },

  // ---- 全站替换 @ant-design/icons 所需的补充符号（96x96 / 6px 描边体系） ----
  'appstore': {
    viewBox: '0 0 96 96',
    inner: '<rect x="18" y="18" width="24" height="24" rx="6" stroke="currentColor" stroke-width="6" fill="none"/><rect x="54" y="18" width="24" height="24" rx="6" stroke="currentColor" stroke-width="6" fill="none"/><rect x="18" y="54" width="24" height="24" rx="6" stroke="currentColor" stroke-width="6" fill="none"/><rect x="54" y="54" width="24" height="24" rx="6" stroke="currentColor" stroke-width="6" fill="none"/>',
  },
  'appstore-filled': {
    viewBox: '0 0 96 96',
    inner: '<rect x="18" y="18" width="24" height="24" rx="6" stroke="currentColor" stroke-width="6" fill="currentColor"/><rect x="54" y="18" width="24" height="24" rx="6" stroke="currentColor" stroke-width="6" fill="currentColor"/><rect x="18" y="54" width="24" height="24" rx="6" stroke="currentColor" stroke-width="6" fill="currentColor"/><rect x="54" y="54" width="24" height="24" rx="6" stroke="currentColor" stroke-width="6" fill="currentColor"/>',
    source: 'figma-matched-fallback#filled',
  },
  'bar-chart': {
    viewBox: '0 0 96 96',
    inner: '<path d="M16 80H80" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M28 80V54M48 80V28M68 80V44" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'line-chart': {
    viewBox: '0 0 96 96',
    inner: '<path d="M16 80H80M16 80V16" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M26 64L42 46L56 58L76 30" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'palette': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 14C28.1 14 12 30.1 12 48C12 65.9 27.1 82 45 82C49.4 82 53 78.4 53 74C53 71.9 52.2 70 50.8 68.6C49.4 67.2 48.6 65.3 48.6 63.2C48.6 58.8 52.2 55.2 56.6 55.2H66C76.6 55.2 84 47.8 84 37.2C84 24.3 68 14 48 14Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><circle cx="28" cy="40" r="5" fill="currentColor"/><circle cx="46" cy="29" r="5" fill="currentColor"/><circle cx="64" cy="38" r="5" fill="currentColor"/>',
  },
  'check-square': {
    viewBox: '0 0 96 96',
    inner: '<rect x="18" y="18" width="60" height="60" rx="12" stroke="currentColor" stroke-width="6" fill="none"/><path d="M33 49L44 60L64 37" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'clear': {
    viewBox: '0 0 96 96',
    inner: '<path d="M36 22V16C36 13.8 37.8 12 40 12H56C58.2 12 60 13.8 60 16V22" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M18 30H78" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M24 30L28 80C28.3 83.4 31.1 86 34.5 86H61.5C64.9 86 67.7 83.4 68 80L72 30" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M40 46V70M56 46V70" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'plus-circle': {
    viewBox: '0 0 96 96',
    inner: '<circle cx="48" cy="48" r="36" stroke="currentColor" stroke-width="6" fill="none"/><path d="M48 32V64M32 48H64" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'minus-circle': {
    viewBox: '0 0 96 96',
    inner: '<circle cx="48" cy="48" r="36" stroke="currentColor" stroke-width="6" fill="none"/><path d="M32 48H64" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'play-circle': {
    viewBox: '0 0 96 96',
    inner: '<circle cx="48" cy="48" r="36" stroke="currentColor" stroke-width="6" fill="none"/><path d="M42 34L64 48L42 62Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/>',
  },
  'cloud-download': {
    viewBox: '0 0 96 96',
    inner: '<path d="M30 68C21.2 68 14 60.8 14 52C14 43.6 20.4 36.8 28.6 36.1C31.6 26.6 40.4 20 50.5 20C62.9 20 73 30.1 73 42.5C73 43.2 72.9 43.9 72.9 44.6C78.2 46.4 82 51.4 82 57.3C82 63.2 77.2 68 71.3 68" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M48 46V80M36 68L48 80L60 68" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'coffee': {
    viewBox: '0 0 96 96',
    inner: '<path d="M20 40H64V58C64 69.05 55.05 78 44 78C32.95 78 24 69.05 24 58V40Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M64 44H70C76.6 44 82 49.4 82 56C82 62.6 76.6 68 70 68H62" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M32 28V18M44 28V18M56 28V18" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  },
  'database': {
    viewBox: '0 0 96 96',
    inner: '<ellipse cx="48" cy="24" rx="28" ry="11" stroke="currentColor" stroke-width="6" fill="none"/><path d="M20 24V72C20 78.1 32.5 83 48 83C63.5 83 76 78.1 76 72V24" stroke="currentColor" stroke-width="6" fill="none"/><path d="M20 48C20 54.1 32.5 59 48 59C63.5 59 76 54.1 76 48" stroke="currentColor" stroke-width="6" fill="none"/>',
  },
  'drag': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 12V84M12 48H84" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M36 24L48 12L60 24M36 72L48 84L60 72M24 36L12 48L24 60M72 36L84 48L72 60" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'holder': {
    viewBox: '0 0 96 96',
    inner: '<circle cx="34" cy="26" r="6" fill="currentColor"/><circle cx="62" cy="26" r="6" fill="currentColor"/><circle cx="34" cy="48" r="6" fill="currentColor"/><circle cx="62" cy="48" r="6" fill="currentColor"/><circle cx="34" cy="70" r="6" fill="currentColor"/><circle cx="62" cy="70" r="6" fill="currentColor"/>',
  },
  'environment': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 84C48 84 24 61 24 41C24 27.7 34.7 17 48 17C61.3 17 72 27.7 72 41C72 61 48 84 48 84Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><circle cx="48" cy="41" r="11" stroke="currentColor" stroke-width="6" fill="none"/>',
  },
  'flag': {
    viewBox: '0 0 96 96',
    inner: '<path d="M24 84V16" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M24 20H68L58 38L68 56H24" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/>',
  },
  'form': {
    viewBox: '0 0 96 96',
    inner: '<path d="M78 52V72C78 77.5 73.5 82 68 82H24C18.5 82 14 77.5 14 72V28C14 22.5 18.5 18 24 18H44" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M68 14L82 28L48 62L32 64L34 48L68 14Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/>',
  },
  'history': {
    viewBox: '0 0 96 96',
    inner: '<path d="M16.05 59.63A34 34 0 1 0 16.05 36.37" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M14 22V40H32" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M48 30V48L60 57" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'rise': {
    viewBox: '0 0 96 96',
    inner: '<path d="M18 78L40 56L54 68L78 32" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M56 30H78V52" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'save': {
    viewBox: '0 0 96 96',
    inner: '<path d="M24 14H62L78 30V72C78 77.5 73.5 82 68 82H24C18.5 82 14 77.5 14 72V24C14 18.5 18.5 14 24 14Z" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M30 14V34H58V14" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/><path d="M30 82V58H62V82" stroke="currentColor" stroke-width="6" stroke-linejoin="round" fill="none"/>',
  },
  'smile': {
    viewBox: '0 0 96 96',
    inner: '<circle cx="48" cy="48" r="36" stroke="currentColor" stroke-width="6" fill="none"/><path d="M32 58C36 66 42 70 48 70C54 70 60 66 64 58" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/><circle cx="36" cy="38" r="4" fill="currentColor"/><circle cx="60" cy="38" r="4" fill="currentColor"/>',
  },
  'swap-right': {
    viewBox: '0 0 96 96',
    inner: '<path d="M16 48H72" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M54 28L76 48L54 68" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'sync': {
    viewBox: '0 0 96 96',
    inner: '<path d="M76 48C76 32.5 63.5 20 48 20C38.5 20 30.2 24.4 25.2 31.4" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M22 16V32H38" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M20 48C20 63.5 32.5 76 48 76C57.5 76 65.8 71.6 70.8 64.6" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M74 80V64H58" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'undo': {
    viewBox: '0 0 96 96',
    inner: '<path d="M30 30H56C68.2 30 78 39.8 78 52C78 64.2 68.2 74 56 74H36" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M40 18L28 30L40 42" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },
  'upload': {
    viewBox: '0 0 96 96',
    inner: '<path d="M48 62V18M30 36L48 18L66 36" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M20 56V72C20 77.5 24.5 82 30 82H66C71.5 82 76 77.5 76 72V56" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  },

  // ---- 实心（Filled）变体：圆形 + evenodd 镂空字形，避免白色字形被清洗成 currentColor 后不可见 ----
  'exclamation-circle-filled': {
    viewBox: '0 0 96 96',
    inner: '<path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="M48 12A36 36 0 1 0 48 84A36 36 0 1 0 48 12ZM44 26H52V58H44ZM48 62A5 5 0 1 0 48 72A5 5 0 1 0 48 62Z"/>',
  },
  'question-circle-filled': {
    viewBox: '0 0 96 96',
    inner: '<path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="M48 12A36 36 0 1 0 48 84A36 36 0 1 0 48 12ZM38 40A10 10 0 1 1 58 40C58 45 54 47 52 49C50.4 50.6 50 52 50 54H44C44 49.5 45.6 47.5 47.6 45.6C49.6 43.7 52 42.4 52 40A4 4 0 0 0 44 40ZM44 60H52V68H44Z"/>',
  },
  'play-circle-filled': {
    viewBox: '0 0 96 96',
    inner: '<path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="M48 12A36 36 0 1 0 48 84A36 36 0 1 0 48 12ZM40 32L68 48L40 64Z"/>',
  },
};

/**
 * 全仓在用的 @ant-design/icons 组件名 -> Figma 图标注册名映射。
 * 供后续批次做机械化替换；生成时会校验每个目标名都真实存在于注册表中。
 */
const ANTD_ICON_TO_FIGMA = {
  AppstoreOutlined: 'appstore',
  BarChartOutlined: 'bar-chart',
  BgColorsOutlined: 'palette',
  BoldOutlined: 'bold',
  BulbOutlined: 'lightbulb',
  CalendarOutlined: 'calendar',
  CameraOutlined: 'camera',
  CheckCircleFilled: 'check-circle-filled',
  CheckCircleOutlined: 'check-circle',
  CheckOutlined: 'check',
  CheckSquareOutlined: 'check-square',
  ClearOutlined: 'clear',
  ClockCircleOutlined: 'clock-circle',
  CloseCircleFilled: 'close-circle-filled',
  CloseCircleOutlined: 'close-circle',
  CloseOutlined: 'close',
  CloudDownloadOutlined: 'cloud-download',
  CoffeeOutlined: 'coffee',
  DatabaseOutlined: 'database',
  DeleteOutlined: 'trash',
  DownloadOutlined: 'download',
  DownOutlined: 'chevron-down',
  DragOutlined: 'drag',
  EditOutlined: 'edit',
  EllipsisOutlined: 'more',
  EnvironmentOutlined: 'environment',
  ExclamationCircleFilled: 'exclamation-circle-filled',
  EyeOutlined: 'eye',
  FileImageOutlined: 'file-image',
  FireOutlined: 'fire',
  FlagOutlined: 'flag',
  FolderOpenOutlined: 'folder-open',
  FontSizeOutlined: 'font-size',
  FormOutlined: 'form',
  HistoryOutlined: 'history',
  HolderOutlined: 'holder',
  HomeOutlined: 'home',
  InfoCircleOutlined: 'info',
  LeftOutlined: 'chevron-left',
  LineChartOutlined: 'line-chart',
  MinusCircleOutlined: 'minus-circle',
  MinusOutlined: 'minus',
  OrderedListOutlined: 'list-ordered',
  PlayCircleFilled: 'play-circle-filled',
  PlayCircleOutlined: 'play-circle',
  PlusCircleOutlined: 'plus-circle',
  PlusOutlined: 'plus',
  QuestionCircleFilled: 'question-circle-filled',
  ReloadOutlined: 'refresh',
  RightOutlined: 'chevron-right',
  RiseOutlined: 'rise',
  RobotOutlined: 'assistant',
  SaveOutlined: 'save',
  SettingOutlined: 'settings',
  SmileOutlined: 'smile',
  SwapRightOutlined: 'swap-right',
  SyncOutlined: 'sync',
  UndoOutlined: 'undo',
  UnorderedListOutlined: 'list-unordered',
  UploadOutlined: 'upload',
  UpOutlined: 'chevron-up',
  UserOutlined: 'user',
};

function sanitizeSvg(rawSvg, { preserveOriginal = false, stripFillOpacity = false } = {}) {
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

  // Strip full-canvas white outer cutout mask paths before white -> currentColor normalization
  inner = inner.replace(/<path\b[^>]*\bd="M0\s+96H96V0H0V96Z[^"]*"[^>]*\bfill="white"[^>]*\/?>/gi, '');
  inner = inner.replace(/<path\b[^>]*\bfill="white"[^>]*\bd="M0\s+96H96V0H0V96Z[^"]*"[^>]*\/?>/gi, '');

  // Remove empty <clipPath> definitions and empty <defs> wrappers, then unwrap orphaned clip-path <g>
  inner = inner.replace(/<clipPath\b[^>]*>\s*<\/clipPath>/gi, '');
  inner = inner.replace(/<defs\b[^>]*>\s*<\/defs>/gi, '');
  inner = inner.replace(/<g\b([^>]*?)\bclip-path="url\(#([^)]+)\)"([^>]*)>([\s\S]*?)<\/g>/gi, (full, before, clipId, after, content) => {
    const idExists = new RegExp(`id=["']${clipId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`).test(inner);
    if (idExists) return full;
    const remainingAttrs = `${before} ${after}`.trim();
    return remainingAttrs ? `<g ${remainingAttrs}>${content}</g>` : content;
  });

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
    if (stripFillOpacity) {
      inner = inner.replace(/\s*\bfill-opacity="[^"]*"/gi, '');
    }
  } else {
    inner = inner.replace(/var\(--fill-0,\s*(#[0-9A-Fa-f]{3,8})\)/g, '$1');
    inner = inner.replace(/var\(--stroke-0,\s*(#[0-9A-Fa-f]{3,8})\)/g, '$1');
  }

  inner = inner.replace(/\s+/g, ' ').trim();
  return { viewBox, inner, fullSvg: `<svg viewBox="${viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg">${inner}</svg>` };
}

function applyFilledVariant(cleaned, variant) {
  if (!variant) return cleaned;
  let inner = cleaned.inner;
  if (variant === 'sidebar-left') {
    inner = inner
      .replace('id="SidebarLeft"', 'id="SidebarLeftFilled"')
      .replace(
        /<path id="Union_2" d="([^"]+?)ZM7\.5 16\.25[\s\S]*?" fill-rule="evenodd" clip-rule="evenodd" fill="currentColor"\/>/,
        '<path id="Union_2_Filled" d="$1Z" fill="currentColor"/>',
      );
  } else if (variant === 'sidebar-right') {
    let idx = 0;
    inner = inner.replace(/<path\b([^>]*?)\/>/g, (full, attrs) => {
      idx += 1;
      if (idx === 2 && !/\bfill=/.test(attrs)) {
        return `<path${attrs} fill="currentColor"/>`;
      }
      return full;
    });
  }
  return {
    viewBox: cleaned.viewBox,
    inner,
    fullSvg: `<svg viewBox="${cleaned.viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`,
  };
}

function writeTextPreservingEol(filePath, content) {
  let eol = process.platform === 'win32' ? '\r\n' : '\n';
  if (fs.existsSync(filePath)) {
    const existing = fs.readFileSync(filePath, 'utf8');
    eol = existing.includes('\r\n') ? '\r\n' : '\n';
  }
  const normalized = content.replace(/\r?\n/g, eol);
  fs.writeFileSync(filePath, normalized, 'utf8');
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
    const cleaned = applyFilledVariant(
      sanitizeSvg(raw, {
        preserveOriginal: Boolean(spec.preserveOriginal),
        stripFillOpacity: Boolean(spec.stripFillOpacity),
      }),
      spec.filledVariant,
    );
    writeTextPreservingEol(path.join(OUT_SVG_DIR, `${iconName}.svg`), `${cleaned.fullSvg}\n`);
    registryEntries[iconName] = {
      viewBox: cleaned.viewBox,
      inner: cleaned.inner,
      source: spec.filledVariant ? `${spec.kind}:${spec.file}#filled` : `${spec.kind}:${spec.file}`,
    };
  }

  for (const [iconName, def] of Object.entries(CUSTOM_FALLBACK_ICONS)) {
    const fullSvg = `<svg viewBox="${def.viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg">${def.inner}</svg>`;
    writeTextPreservingEol(path.join(OUT_SVG_DIR, `${iconName}.svg`), `${fullSvg}\n`);
    registryEntries[iconName] = {
      viewBox: def.viewBox,
      inner: def.inner,
      source: def.source ?? 'figma-matched-fallback',
    };
  }

  for (const [antdName, figmaName] of Object.entries(ANTD_ICON_TO_FIGMA)) {
    if (!Object.prototype.hasOwnProperty.call(registryEntries, figmaName)) {
      throw new Error(`ANTD_ICON_TO_FIGMA 映射目标缺失：${antdName} -> ${figmaName}`);
    }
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
    '/** 全仓在用的 @ant-design/icons 组件名 -> Figma 图标名，供后续批次机械化替换 */',
    `export const ANTD_ICON_TO_FIGMA_ICON = ${JSON.stringify(ANTD_ICON_TO_FIGMA, null, 2)} as const satisfies Record<string, FigmaIconName>;`,
    '',
    'export type AntdIconName = keyof typeof ANTD_ICON_TO_FIGMA_ICON;',
    '',
  ];

  const entryLines = [
    '// 自动生成文件 — 拆分为独立具名导出以支持 tree-shaking',
    '// 来源：src/assets/figma-icons/iconRegistry.ts',
    '',
    'export interface FigmaIconEntry {',
    '  viewBox: string;',
    '  inner: string;',
    '  source: string;',
    '}',
    '',
    ...Object.entries(registryEntries).map(
      ([iconName, entry]) =>
        `export const figmaIcon_${iconName.replace(/-/g, '_')}: FigmaIconEntry = ${JSON.stringify(entry)};`,
    ),
    '',
  ];

  writeTextPreservingEol(OUT_REGISTRY_FILE, lines.join('\n'));
  writeTextPreservingEol(OUT_ENTRIES_FILE, entryLines.join('\n'));
  console.log(`Design sources resolved from: ${DESIGN_DIR}`);
  console.log(
    `Synced ${Object.keys(registryEntries).length} Figma icons -> ${path.relative(ROOT, OUT_REGISTRY_FILE)} & ${path.relative(ROOT, OUT_ENTRIES_FILE)}`,
  );
  console.log(`Mapped ${Object.keys(ANTD_ICON_TO_FIGMA).length} @ant-design/icons names -> Figma icons`);
}

main();
