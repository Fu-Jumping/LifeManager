import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ConfigProvider, Form } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CustomLoading from './components/CustomLoading';
import PageLoadingState from './components/PageLoadingState';
import { PcColorSwatchField, type PcColorSwatchOption } from './components/PcDialogControls';
import { FIGMA_ICON_REGISTRY } from './assets/figma-icons/iconRegistry';
import * as iconEntries from './assets/figma-icons/iconEntries';

const fs = process.getBuiltinModule('fs');
const path = process.getBuiltinModule('path');
const repoRoot = process.cwd();

const SWATCH_OPTIONS: PcColorSwatchOption[] = [
  { color: '#247D4A', name: '翠绿' },
  { color: '#D98B16', name: '琥珀' },
];

describe('Batch 3E Design System & Overlays Regressions (AUD-245, AUD-275, AUD-287, AUD-288, AUD-289)', () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalCSS = globalThis.CSS;

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetModules();
    if (originalResizeObserver === undefined) {
      delete (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    } else {
      globalThis.ResizeObserver = originalResizeObserver;
    }
    if (originalCSS === undefined) {
      delete (globalThis as { CSS?: typeof CSS }).CSS;
    } else {
      globalThis.CSS = originalCSS;
    }
  });

  describe('AUD-245: DSTextarea ResizeObserver width-change recalculation', () => {
    it('recalculates height only when clientWidth changes and disconnects on unmount', async () => {
      vi.resetModules();
      vi.stubGlobal('CSS', { supports: () => false });

      let observerCallback: ResizeObserverCallback | undefined;
      const observeSpy = vi.fn();
      const disconnectSpy = vi.fn();

      class MockResizeObserver {
        constructor(callback: ResizeObserverCallback) {
          observerCallback = callback;
        }
        observe = observeSpy;
        unobserve = vi.fn();
        disconnect = disconnectSpy;
      }

      const fireResizeObserver = () => {
        observerCallback?.([] as ResizeObserverEntry[], {} as ResizeObserver);
      };

      vi.stubGlobal('ResizeObserver', MockResizeObserver);
      const { DSTextarea } = await import('./components/design-system/DSTextarea');

      let currentClientWidth = 300;
      let currentScrollHeight = 44;
      const origClientWidth = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'clientWidth',
      );
      const origScrollHeight = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'scrollHeight',
      );

      Object.defineProperty(HTMLTextAreaElement.prototype, 'clientWidth', {
        configurable: true,
        get: () => currentClientWidth,
      });
      Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
        configurable: true,
        get: () => currentScrollHeight,
      });

      try {
        const { unmount } = render(
          <DSTextarea
            aria-label="自适应输入"
            autoSize
            value="需要换行的长文本"
            onChange={() => {}}
          />,
        );

        const textarea = screen.getByLabelText('自适应输入') as HTMLTextAreaElement;
        expect(textarea.style.height).toBe('44px');
        expect(observeSpy).toHaveBeenCalledWith(textarea);

        // Simulate width unchanged -> observer must not mutate height
        currentScrollHeight = 68;
        fireResizeObserver();
        expect(textarea.style.height).toBe('44px');

        // Simulate container width change -> triggers scrollHeight re-measure
        currentClientWidth = 180;
        currentScrollHeight = 84;
        fireResizeObserver();
        expect(textarea.style.height).toBe('84px');

        unmount();
        expect(disconnectSpy).toHaveBeenCalledTimes(1);
      } finally {
        if (origClientWidth) {
          Object.defineProperty(HTMLTextAreaElement.prototype, 'clientWidth', origClientWidth);
        } else {
          delete (HTMLTextAreaElement.prototype as unknown as Record<string, unknown>).clientWidth;
        }
        if (origScrollHeight) {
          Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', origScrollHeight);
        } else {
          delete (HTMLTextAreaElement.prototype as unknown as Record<string, unknown>).scrollHeight;
        }
      }
    });

    it('gracefully skips ResizeObserver when ResizeObserver is unavailable', async () => {
      vi.resetModules();
      vi.stubGlobal('CSS', { supports: () => false });
      vi.stubGlobal('ResizeObserver', undefined);

      const { DSTextarea } = await import('./components/design-system/DSTextarea');

      expect(() =>
        render(<DSTextarea aria-label="无观测器输入" autoSize value="abc" onChange={() => {}} />),
      ).not.toThrow();
    });
  });

  describe('AUD-275: PcColorSwatchField disabled states & Form/ConfigProvider propagation', () => {
    it.each<{
      name: string;
      expectedDisabled: boolean;
      renderNode: (onChange: (value: string) => void) => React.ReactElement;
    }>([
      {
        name: 'enabled by default',
        expectedDisabled: false,
        renderNode: (onChange) => (
          <PcColorSwatchField options={SWATCH_OPTIONS} value="#247D4A" onChange={onChange} />
        ),
      },
      {
        name: 'disabled via explicit disabled prop',
        expectedDisabled: true,
        renderNode: (onChange) => (
          <PcColorSwatchField
            options={SWATCH_OPTIONS}
            value="#247D4A"
            disabled
            onChange={onChange}
          />
        ),
      },
      {
        name: 'disabled via ConfigProvider componentDisabled',
        expectedDisabled: true,
        renderNode: (onChange) => (
          <ConfigProvider componentDisabled>
            <PcColorSwatchField options={SWATCH_OPTIONS} value="#247D4A" onChange={onChange} />
          </ConfigProvider>
        ),
      },
      {
        name: 'disabled via AntD <Form disabled>',
        expectedDisabled: true,
        renderNode: (onChange) => (
          <Form disabled initialValues={{ color: '#247D4A' }}>
            <Form.Item name="color">
              <PcColorSwatchField options={SWATCH_OPTIONS} onChange={onChange} />
            </Form.Item>
          </Form>
        ),
      },
      {
        name: 'explicit disabled={false} overrides ConfigProvider componentDisabled',
        expectedDisabled: false,
        renderNode: (onChange) => (
          <ConfigProvider componentDisabled>
            <PcColorSwatchField
              options={SWATCH_OPTIONS}
              value="#247D4A"
              disabled={false}
              onChange={onChange}
            />
          </ConfigProvider>
        ),
      },
    ])('$name', ({ expectedDisabled, renderNode }) => {
      const onChange = vi.fn();
      render(renderNode(onChange));

      const amberBtn = screen.getByTestId('pc-color-swatch-D98B16') as HTMLButtonElement;
      const greenBtn = screen.getByTestId('pc-color-swatch-247D4A') as HTMLButtonElement;

      expect(amberBtn.disabled).toBe(expectedDisabled);
      expect(greenBtn.disabled).toBe(expectedDisabled);

      fireEvent.click(amberBtn);
      if (expectedDisabled) {
        expect(onChange).not.toHaveBeenCalled();
      } else {
        expect(onChange).toHaveBeenCalledWith('#D98B16');
      }
    });

    it('wires disabled styling in paper-overlays.css and explicit disabled props in callers', () => {
      const overlaysCss = fs.readFileSync(
        path.join(repoRoot, 'src/styles/paper-overlays.css'),
        'utf8',
      );
      expect(overlaysCss).toMatch(/\.pc-dlg-swatch:disabled\s*\{[^}]*cursor:\s*not-allowed/);

      const swatchSource = fs.readFileSync(
        path.join(repoRoot, 'src/components/PcDialogControls.tsx'),
        'utf8',
      );
      expect(swatchSource).not.toContain('pc-prototype.css');

      const habitForm = fs.readFileSync(path.join(repoRoot, 'src/components/HabitForm.tsx'), 'utf8');
      const taskModal = fs.readFileSync(path.join(repoRoot, 'src/components/TaskEditModal.tsx'), 'utf8');
      const projectModal = fs.readFileSync(
        path.join(repoRoot, 'src/pages/ProjectCompanion/components/ProjectQuickEditModal.tsx'),
        'utf8',
      );
      expect(habitForm).toMatch(/<PcColorSwatchField[^>]*disabled=/);
      expect(taskModal).toMatch(/<PcColorSwatchField[^>]*disabled=/);
      expect(projectModal).toMatch(/<PcColorSwatchField[^>]*disabled=/);
    });
  });

  describe('AUD-287: CustomLoading Qingzhu bouncy logo & PageLoadingState decorative icon', () => {
    it('renders CustomLoading with Qingzhu bouncy logo and supports decorative mode', () => {
      const { rerender } = render(<CustomLoading size={40} />);
      const defaultLogo = screen.getByRole('img', { name: '加载中' });
      expect(defaultLogo).toHaveClass('lm-custom-loading__logo', 'lm-qingzhu-logo--loading');
      expect(defaultLogo).not.toHaveAttribute('aria-hidden');
      expect(defaultLogo.querySelectorAll('.lm-qingzhu-logo__pillar')).toHaveLength(3);
      expect(defaultLogo.querySelector('.lm-qingzhu-logo__leaf')).not.toBeNull();

      rerender(<CustomLoading size={40} decorative />);
      const decorativeLogo = document.querySelector('.lm-custom-loading__logo') as HTMLElement | null;
      expect(decorativeLogo).not.toBeNull();
      expect(decorativeLogo).toHaveAttribute('aria-hidden', 'true');
      expect(decorativeLogo).not.toHaveAttribute('role');
    });

    it('renders PageLoadingState with decorative CustomLoading inside role=status', () => {
      render(<PageLoadingState size={48} />);
      const status = screen.getByRole('status', { name: '页面加载中' });
      const logo = status.querySelector('.lm-custom-loading__logo');
      expect(logo).not.toBeNull();
      expect(logo).toHaveClass('lm-qingzhu-logo--loading', 'lm-qingzhu-logo--with-shadow');
      expect(logo).toHaveAttribute('aria-hidden', 'true');
      expect(screen.queryByRole('img', { name: '加载中' })).not.toBeInTheDocument();
    });

    it('defines prefers-reduced-motion fallback in CustomLoading and QingzhuLogoMotion CSS', () => {
      const loadingCss = fs.readFileSync(path.join(repoRoot, 'src/components/CustomLoading.css'), 'utf8');
      const logoCss = fs.readFileSync(
        path.join(repoRoot, 'src/components/motion/QingzhuLogoMotion.css'),
        'utf8',
      );
      expect(loadingCss).toContain('.lm-custom-loading__logo');
      expect(loadingCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
      expect(logoCss).toContain('@keyframes lm-qingzhu-pillar-bounce-1');
      expect(logoCss).toContain('@keyframes lm-qingzhu-pillar-bounce-2');
      expect(logoCss).toContain('@keyframes lm-qingzhu-pillar-bounce-3');
      expect(logoCss).toContain('@keyframes lm-qingzhu-leaf-sway');
      expect(logoCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    });
  });

  describe('AUD-288: Consolidated .ant-tooltip & unclipped .ant-popover-container', () => {
    it('removes .ant-tooltip rules from index.css and consolidates them in paper-overlays.css', () => {
      const indexCss = fs.readFileSync(path.join(repoRoot, 'src/index.css'), 'utf8');
      const overlaysCss = fs.readFileSync(
        path.join(repoRoot, 'src/styles/paper-overlays.css'),
        'utf8',
      );

      expect(indexCss).not.toContain('.ant-tooltip');
      expect(overlaysCss).toContain('.ant-tooltip');
      expect(overlaysCss).toContain('.ant-tooltip-arrow');
      expect(overlaysCss).toContain('.ant-tooltip-placement-');
      expect(overlaysCss).not.toMatch(/\.ant-tooltip\s+\.ant-tooltip-arrow\s*\{[^}]*display:\s*none/);
    });

    it('does not apply overflow: hidden to .ant-popover-container while keeping dropdown clipping', () => {
      const overlaysCss = fs.readFileSync(
        path.join(repoRoot, 'src/styles/paper-overlays.css'),
        'utf8',
      );
      const blocks = overlaysCss.split('}');
      const popoverBlocks = blocks.filter((block) => {
        const selector = block.split('{')[0] ?? '';
        return selector.includes('.ant-popover-container');
      });

      expect(popoverBlocks.length).toBeGreaterThan(0);
      for (const block of popoverBlocks) {
        const body = block.split('{')[1] ?? '';
        expect(body).not.toMatch(/\boverflow\s*:\s*hidden\b/);
      }

      expect(overlaysCss).toMatch(/\.ant-select-dropdown[\s\S]*?overflow:\s*hidden/);
      expect(overlaysCss).toMatch(/\.ant-dropdown-menu[\s\S]*?overflow:\s*hidden/);
    });
  });

  describe('AUD-289: Figma icon registry deduplicated to 149 icons', () => {
    it('removes duplicate sidebar-open across registry, SVG dir, iconEntries, and sync script', () => {
      const registryKeys = Object.keys(FIGMA_ICON_REGISTRY);
      expect(registryKeys).toHaveLength(149);
      expect(registryKeys).not.toContain('sidebar-open');
      expect(registryKeys).toContain('sidebar-left');

      const svgDir = path.join(repoRoot, 'src/assets/figma-icons/svg');
      const svgNames = fs
        .readdirSync(svgDir)
        .filter((file) => file.endsWith('.svg'))
        .map((file) => file.slice(0, -4))
        .sort();

      expect(svgNames).toHaveLength(149);
      expect(svgNames).not.toContain('sidebar-open');
      expect([...registryKeys].sort()).toEqual(svgNames);
      expect('figmaIcon_sidebar_open' in iconEntries).toBe(false);

      const syncScript = fs.readFileSync(
        path.join(repoRoot, 'scripts/sync-figma-icons.mjs'),
        'utf8',
      );
      expect(syncScript).not.toMatch(/['"]sidebar-open['"]/);
    });
  });
});
