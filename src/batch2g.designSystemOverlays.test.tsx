import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp, Select } from 'antd';
import dayjs from 'dayjs';
import { PaperModal } from './components/paper';
import WeeklyReviewModal from './pages/Calendar/components/WeeklyReviewModal';
import { ThemeProvider } from './context/ThemeProvider';
import type { DBData, Task } from './types';

const fsModule = process.getBuiltinModule('fs');
const pathModule = process.getBuiltinModule('path');
const childProcessModule = process.getBuiltinModule('child_process');

const readWorkspaceFile = (relPath: string): string => {
  if (!fsModule || !pathModule) {
    throw new Error('Node builtin fs/path unavailable');
  }
  return fsModule.readFileSync(pathModule.resolve(process.cwd(), relPath), 'utf8');
};

type RgbaColor = { r: number; g: number; b: number; a: number };

function parseColor(raw: string): RgbaColor {
  const trimmed = raw.trim();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    const full = hex.length === 3
      ? hex.split('').map((c) => c + c).join('')
      : hex;
    return {
      r: Number.parseInt(full.slice(0, 2), 16),
      g: Number.parseInt(full.slice(2, 4), 16),
      b: Number.parseInt(full.slice(4, 6), 16),
      a: 1,
    };
  }
  const rgbaMatch = /rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)/i.exec(trimmed);
  if (rgbaMatch) {
    return {
      r: Number.parseFloat(rgbaMatch[1]!),
      g: Number.parseFloat(rgbaMatch[2]!),
      b: Number.parseFloat(rgbaMatch[3]!),
      a: rgbaMatch[4] !== undefined ? Number.parseFloat(rgbaMatch[4]) : 1,
    };
  }
  throw new Error(`Unsupported color format: ${raw}`);
}

function compositeOver(fg: RgbaColor, bg: RgbaColor): RgbaColor {
  const a = fg.a;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

function relativeLuminance(color: RgbaColor): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(color.r) + 0.7152 * toLinear(color.g) + 0.0722 * toLinear(color.b);
}

function contrastRatio(fgRaw: string, bgRaw: string): number {
  const bg = parseColor(bgRaw);
  const fgParsed = parseColor(fgRaw);
  const fg = fgParsed.a < 1 ? compositeOver(fgParsed, bg) : fgParsed;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractCssVar(block: string, varName: string): string {
  const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}:\\s*([^;]+);`).exec(block);
  if (!match) {
    throw new Error(`Missing CSS var ${varName}`);
  }
  const value = match[1]!.trim();
  const fallbackMatch = /var\([^,]+,\s*([^)]+)\)/.exec(value);
  return fallbackMatch ? fallbackMatch[1]!.trim() : value;
}

describe('Batch 2G — Design System Overlays, Icons, Contrast & Modal Stack', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  describe('AUD-195: paper-overlays.css & PaperModal.css AntD 6 Selectors & Surface Rules', () => {
    it('removes dead AntD 5 / unused selectors and adds notification, right-drawer radius & dark disabled rules', () => {
      const paperOverlaysCss = readWorkspaceFile('src/styles/paper-overlays.css');
      const paperModalCss = readWorkspaceFile('src/components/paper/PaperModal.css');

      const combined = `${paperOverlaysCss}\n${paperModalCss}`;
      expect(combined).not.toContain('.ant-select-selector');
      expect(combined).not.toContain('.ant-float-btn-body');
      expect(combined).not.toContain('.ant-drawer-content');
      expect(combined).not.toContain('.paper-segmented-control');
      expect(combined).not.toContain('.paper-icon-tile');

      expect(paperOverlaysCss).toContain('.ant-notification-notice');
      expect(paperOverlaysCss).toMatch(/\.ant-drawer-right\s+\.ant-drawer-section/);
      expect(paperOverlaysCss).toContain('.ant-picker-cell-disabled');
      expect(paperOverlaysCss).toContain('.ant-select-item-option-disabled');
      expect(paperOverlaysCss).toContain('.ant-dropdown-menu-item-disabled');
      expect(paperOverlaysCss).toContain('.ant-dropdown-menu-item-divider');
      expect(paperOverlaysCss).toContain('.ant-popover-title');
    });
  });

  describe('AUD-196: Nested PaperModal Esc During 560ms Close, Computed maxHeight & Attribute MutationObserver', () => {
    it('closes outer PaperModal immediately when pressing Esc during inner PaperModal 560ms close window', () => {
      vi.useFakeTimers();
      const onCloseOuter = vi.fn();
      const onCloseInner = vi.fn();

      const Harness: React.FC<{ innerOpen: boolean }> = ({ innerOpen }) => (
        <AntdApp>
          <PaperModal open={true} title="外层弹窗" onClose={onCloseOuter}>
            <div>外层内容</div>
            <PaperModal open={innerOpen} title="内层弹窗" onClose={onCloseInner}>
              <div>内层内容</div>
            </PaperModal>
          </PaperModal>
        </AntdApp>
      );

      const { rerender } = render(<Harness innerOpen={true} />);

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onCloseInner).toHaveBeenCalledTimes(1);
      expect(onCloseOuter).not.toHaveBeenCalled();

      // Begin 560ms closing animation of inner modal (still mounted for closing transition)
      rerender(<Harness innerOpen={false} />);

      // Before 560ms finishes, pressing Esc must reach outer modal immediately
      act(() => {
        vi.advanceTimersByTime(100);
      });
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onCloseOuter).toHaveBeenCalledTimes(1);
    });

    it('reads getComputedStyle(shell).maxHeight and observes attributes in body MutationObserver', () => {
      const observeCalls: MutationObserverInit[] = [];
      const OrigMO = globalThis.MutationObserver;
      class SpyMO {
        observe(_target: Node, opts?: MutationObserverInit) {
          if (opts) observeCalls.push(opts);
        }
        disconnect() {}
        takeRecords() {
          return [];
        }
      }
      globalThis.MutationObserver = SpyMO as unknown as typeof MutationObserver;

      const origGetComputedStyle = window.getComputedStyle;
      const maxHeightSpy = vi.fn(() => '300px');
      vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
        const base = origGetComputedStyle(el, pseudo);
        if (el instanceof HTMLElement && el.getAttribute('data-testid') === 'paper-modal-shell') {
          return new Proxy(base, {
            get(target, prop) {
              if (prop === 'maxHeight') return maxHeightSpy();
              const v = Reflect.get(target, prop);
              return typeof v === 'function' ? v.bind(target) : v;
            },
          });
        }
        return base;
      });

      render(
        <AntdApp>
          <PaperModal open={true} title="高度测量" onClose={vi.fn()}>
            <div>内容</div>
          </PaperModal>
        </AntdApp>,
      );

      expect(maxHeightSpy).toHaveBeenCalled();
      expect(observeCalls.some((opts) => opts.attributes === true)).toBe(true);

      globalThis.MutationObserver = OrigMO;
    });

    it('does not block PaperModal Escape close when closing Select leaves .ant-slide-up-leave with pointer-events: none', () => {
      vi.useFakeTimers();
      const onCloseModal = vi.fn();

      const Harness: React.FC<{ selectOpen: boolean }> = ({ selectOpen }) => (
        <AntdApp>
          <PaperModal open={true} title="下拉测试弹窗" onClose={onCloseModal}>
            <Select
              open={selectOpen}
              value="a"
              options={[
                { value: 'a', label: '选项 A' },
                { value: 'b', label: '选项 B' },
              ]}
            />
          </PaperModal>
        </AntdApp>
      );

      const { rerender } = render(<Harness selectOpen={true} />);
      expect(document.querySelector('.ant-select-dropdown')).not.toBeNull();

      // While Select dropdown is genuinely open, Escape must not close the outer PaperModal
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onCloseModal).not.toHaveBeenCalled();

      // Transition Select open -> false and ensure leaving .ant-slide-up-leave with pointer-events: none does not block Escape
      rerender(<Harness selectOpen={false} />);
      const dropdown = document.querySelector<HTMLElement>('.ant-select-dropdown');
      if (dropdown) {
        dropdown.classList.remove('ant-select-dropdown-hidden');
        dropdown.classList.add('ant-slide-up-leave', 'ant-slide-up-leave-active');
        dropdown.style.pointerEvents = 'none';
      }

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onCloseModal).toHaveBeenCalledTimes(1);
    });
  });

  describe('AUD-197: Figma checklist & link Icon Hygiene + verify-icon-clipping.mjs', () => {
    it('removes stroke-width="16" and empty fill="none" <rect> across all 4 icon sources and passes verify-icon-clipping.mjs', () => {
      const checklistSvg = readWorkspaceFile('src/assets/figma-icons/svg/checklist.svg');
      const linkSvg = readWorkspaceFile('src/assets/figma-icons/svg/link.svg');
      const iconRegistry = readWorkspaceFile('src/assets/figma-icons/iconRegistry.ts');
      const iconEntries = readWorkspaceFile('src/assets/figma-icons/iconEntries.ts');

      expect(checklistSvg).not.toContain('stroke-width="16"');
      expect(checklistSvg).not.toMatch(/<rect[^>]*fill="none"[^>]*\/>/);
      expect(linkSvg).not.toContain('stroke-width="16"');

      const registryChecklist = /"checklist":\s*\{[\s\S]*?\}/.exec(iconRegistry)?.[0] ?? '';
      const registryLink = /"link":\s*\{[\s\S]*?\}/.exec(iconRegistry)?.[0] ?? '';
      const entriesChecklist = /export const figmaIcon_checklist\b[^=]*=[\s\S]*?;/.exec(iconEntries)?.[0] ?? '';
      const entriesLink = /export const figmaIcon_link\b[^=]*=[\s\S]*?;/.exec(iconEntries)?.[0] ?? '';

      expect(registryChecklist).toBeTruthy();
      expect(registryLink).toBeTruthy();
      expect(entriesChecklist).toBeTruthy();
      expect(entriesLink).toBeTruthy();

      expect(registryChecklist).not.toContain('stroke-width=\\"16\\"');
      expect(registryChecklist).not.toMatch(/<rect[^>]*fill=\\"none\\"[^>]*\/>/);
      expect(registryLink).not.toContain('stroke-width=\\"16\\"');
      expect(entriesChecklist).not.toContain('stroke-width="16"');
      expect(entriesChecklist).not.toMatch(/<rect[^>]*fill="none"[^>]*\/>/);
      expect(entriesLink).not.toContain('stroke-width="16"');

      if (!childProcessModule || !pathModule) {
        throw new Error('Node builtin child_process/path unavailable');
      }
      const scriptPath = pathModule.resolve(process.cwd(), 'scripts/verify-icon-clipping.mjs');
      const output = childProcessModule.execFileSync('node', [scriptPath], {
        encoding: 'utf8',
      });
      expect(output).toBeTruthy();
    });
  });

  describe('AUD-198: WCAG AA Contrast Tokens & DSSwitch Checked Thumb', () => {
    it('meets WCAG AA / 1.4.11 contrast targets in figma-tokens.css and updates design-system.css', () => {
      const tokensCss = readWorkspaceFile('src/styles/figma-tokens.css');
      const dsCss = readWorkspaceFile('src/components/design-system/design-system.css');

      const [lightSection, darkSection] = tokensCss.split(/\r?\nhtml\[data-color-mode=['"]dark['"]\]/);
      expect(lightSection).toBeTruthy();
      expect(darkSection).toBeTruthy();

      const lightErrBase = extractCssVar(lightSection!, '--lm-ds-error-base');
      const lightErrHover = extractCssVar(lightSection!, '--lm-ds-error-base-hover');
      const lightTagRedFg = extractCssVar(lightSection!, '--lm-ds-tag-red-fg');
      const lightSuccess7 = extractCssVar(lightSection!, '--lm-ds-success-7');
      const lightQuaternary = extractCssVar(lightSection!, '--lm-ds-label-quaternary');

      expect(contrastRatio('#FFFFFF', lightErrBase)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio('#FFFFFF', lightErrHover)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(lightTagRedFg, '#FFF3EF')).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(lightSuccess7, '#F2F8EF')).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(lightQuaternary, '#FFFFFF')).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(lightQuaternary, '#FBF9F6')).toBeGreaterThanOrEqual(3.0);

      const darkErrBase = extractCssVar(darkSection!, '--lm-ds-error-base');
      const darkErrHover = extractCssVar(darkSection!, '--lm-ds-error-base-hover');
      const darkQuaternary = extractCssVar(darkSection!, '--lm-ds-label-quaternary');

      expect(contrastRatio('#FFFFFF', darkErrBase)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio('#FFFFFF', darkErrHover)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(darkQuaternary, '#1E1C1A')).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(darkQuaternary, '#161513')).toBeGreaterThanOrEqual(3.0);

      expect(dsCss).toMatch(/\.lm-ds-switch--checked\s+\.lm-ds-switch__thumb\s*\{[^}]*var\(--lm-ds-theme-on-base/s);
      expect(dsCss).not.toContain('rgba(27, 28, 26, 0.44)');
      expect(dsCss).not.toContain('rgba(27, 28, 26, 0.26)');
    });
  });

  describe('AUD-199: WeeklyReviewModal DSCheckbox Accessible Name', () => {
    it('gives next-week plan item DSCheckbox an accessible name containing the task title', async () => {
      const today = dayjs();
      const weekStart = today.startOf('week').add(1, 'day');
      const weekEnd = weekStart.add(6, 'day');
      const nextWeekDate = weekStart.add(7, 'day').format('YYYY-MM-DD');

      const nextWeekTask: Task = {
        id: 'next-task-1',
        title: '完成高数习题集',
        status: 'todo',
        quadrant: 'q2',
        scene: 'study',
        planDate: nextWeekDate,
        startDate: nextWeekDate,
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: today.toISOString(),
        updatedAt: today.toISOString(),
      };

      const mockDb: DBData = {
        tasks: [nextWeekTask],
        taskOccurrences: [],
        habits: [],
        habitRecords: [],
        focusLogs: [],
        journals: {},
        weeklyReviews: [],
        reflectionLetters: [],
        dietRecords: [],
        waterRecords: [],
        sleepRecords: [],
        courses: [],
        courseExceptions: [],
        semesters: [],
        countdowns: [],
        settings: {} as DBData['settings'],
      };

      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        writable: true,
        value: {
          getDB: vi.fn(async () => mockDb),
          dbRead: vi.fn(async () => mockDb),
          dbGetAll: vi.fn(async () => mockDb),
          dbSubscribeUpdated: vi.fn(() => vi.fn()),
          externalAgentGetLeaseState: vi.fn(async () => ({ mode: 'idle' })),
          externalAgentSubscribeLeaseState: vi.fn(() => vi.fn()),
          externalAgentReportDirtyState: vi.fn(async () => ({ ok: true })),
        },
      });

      render(
        <ThemeProvider>
          <AntdApp>
            <WeeklyReviewModal
              visible={true}
              onCancel={vi.fn()}
              startDate={weekStart}
              endDate={weekEnd}
            />
          </AntdApp>
        </ThemeProvider>,
      );

      const planTab = await screen.findByRole('tab', { name: '下周计划' });
      fireEvent.click(planTab);

      await waitFor(() => {
        expect(screen.getAllByText('完成高数习题集').length).toBeGreaterThan(0);
      });

      const checkbox = screen.getByRole('checkbox', { name: /完成高数习题集/ });
      expect(checkbox).toBeInTheDocument();
    });
  });
});
