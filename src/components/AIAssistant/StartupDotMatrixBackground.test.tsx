import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { StartupDotMatrixBackground } from './StartupDotMatrixBackground';

describe('StartupDotMatrixBackground', () => {
  it('mounts decorative canvas safely when 2D context is unavailable', () => {
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { unmount } = render(
      <div className="aiwb-startup-shell">
        <StartupDotMatrixBackground />
      </div>,
    );

    const canvas = screen.getByTestId('ai-startup-dot-matrix');
    expect(canvas).toBeInTheDocument();
    expect(canvas).toHaveAttribute('aria-hidden', 'true');
    expect(canvas).toHaveClass('aiwb-dot-matrix');

    unmount();
    getContextSpy.mockRestore();
  });

  it('draws dots and cleans up listeners when 2D context is available', () => {
    const ctxStub = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillStyle: '',
    };
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctxStub as unknown as CanvasRenderingContext2D);
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 640,
      height: 480,
      top: 0,
      left: 0,
      right: 640,
      bottom: 480,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const { unmount } = render(
      <div className="aiwb-startup-shell">
        <StartupDotMatrixBackground />
      </div>,
    );

    expect(ctxStub.clearRect).toHaveBeenCalled();
    expect(ctxStub.arc).toHaveBeenCalled();
    expect(ctxStub.fill).toHaveBeenCalled();

    unmount();
    getContextSpy.mockRestore();
    rectSpy.mockRestore();
  });

  it('keeps emblem 1:1 aligned when inner .aiwb-startup-scroll scrolls and avoids 2x scroll offset', () => {
    const arcCalls: Array<[number, number, number]> = [];
    const ctxStub = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn((x: number, y: number, r: number) => {
        arcCalls.push([x, y, r]);
      }),
      fill: vi.fn(),
      fillStyle: '',
    };
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctxStub as unknown as CanvasRenderingContext2D);

    let scrollTopValue = 0;
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('data-testid') === 'ai-startup-emblem-slot') {
        const top = 160 - scrollTopValue;
        return {
          width: 224,
          height: 224,
          top,
          left: 208,
          right: 432,
          bottom: top + 224,
          x: 208,
          y: top,
          toJSON: () => ({}),
        };
      }
      return {
        width: 640,
        height: 480,
        top: 0,
        left: 0,
        right: 640,
        bottom: 480,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    });

    const rafCallbacks: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    try {
      const { container, unmount } = render(
        <div className="aiwb-startup-shell">
          <StartupDotMatrixBackground />
          <div className="aiwb-startup-scroll" data-testid="startup-scroll">
            <div data-testid="ai-startup-emblem-slot" />
          </div>
        </div>,
      );

      const getEmblemMeanY = () => {
        // 徽标点半径显著大于背景环境微点（环境微点 <= 1.05px），据此定位徽标纵坐标均值。
        const emblemYs = arcCalls.filter(([, , r]) => r > 1.3).map(([, y]) => y);
        return emblemYs.reduce((sum, y) => sum + y, 0) / Math.max(1, emblemYs.length);
      };

      const meanYAtTop = getEmblemMeanY();
      expect(meanYAtTop).toBeGreaterThan(200);

      const scrollEl = container.querySelector('.aiwb-startup-scroll') as HTMLElement;
      scrollTopValue = 100;
      Object.defineProperty(scrollEl, 'scrollTop', {
        configurable: true,
        writable: true,
        value: 100,
      });
      arcCalls.length = 0;
      // AI-129：连续滚动应合并到单帧 rAF 重绘。
      fireEvent.scroll(scrollEl);
      fireEvent.scroll(scrollEl);
      expect(rafSpy).toHaveBeenCalledTimes(1);
      const pending = rafCallbacks.shift();
      pending?.(16);

      const meanYAfterScroll = getEmblemMeanY();
      // 向上滚 100px 时徽标必须准确上移 100px（1:1 对齐，绝不出现 200px 的 2 倍偏移）。
      expect(meanYAtTop - meanYAfterScroll).toBeCloseTo(100, 0);

      unmount();
    } finally {
      rafSpy.mockRestore();
      cafSpy.mockRestore();
      getContextSpy.mockRestore();
      rectSpy.mockRestore();
    }
  });

  it('subscribes to prefers-reduced-motion matchMedia changes (with legacy fallback) and cleans up on unmount', () => {
    const ctxStub = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillStyle: '',
    };
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctxStub as unknown as CanvasRenderingContext2D);
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 640,
      height: 480,
      top: 0,
      left: 0,
      right: 640,
      bottom: 480,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(77);
    const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const changeListeners: Array<(event: MediaQueryListEvent) => void> = [];
    const addEventListener = vi.fn((type: string, cb: (event: MediaQueryListEvent) => void) => {
      if (type === 'change') {
        changeListeners.push(cb);
      }
    });
    const removeEventListener = vi.fn();
    const originalMatchMedia = window.matchMedia;
    let reducedMatches = false;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      get matches() {
        return reducedMatches;
      },
      media: query,
      onchange: null,
      addEventListener,
      removeEventListener,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    try {
      const { container, unmount } = render(
        <div className="aiwb-startup-shell">
          <StartupDotMatrixBackground />
        </div>,
      );

      expect(addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
      const host = container.querySelector('.aiwb-startup-shell') as HTMLElement;

      // 初始非 reduced-motion：鼠标移动启动动画循环。
      fireEvent.pointerMove(host, { clientX: 200, clientY: 200 });
      expect(rafSpy).toHaveBeenCalledTimes(1);

      // 动态切换至 reduced-motion：立即停止 rAF 循环且后续鼠标移动不再重启。
      reducedMatches = true;
      changeListeners.forEach((cb) => cb({ matches: true } as MediaQueryListEvent));
      expect(cafSpy).toHaveBeenCalledWith(77);
      rafSpy.mockClear();

      fireEvent.pointerMove(host, { clientX: 220, clientY: 220 });
      expect(rafSpy).not.toHaveBeenCalled();

      // 卸载时清理 change 监听。
      unmount();
      expect(removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));

      // 兼容旧版 addListener / removeListener 分支。
      const legacyAdd = vi.fn();
      const legacyRemove = vi.fn();
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: legacyAdd,
        removeListener: legacyRemove,
      })) as unknown as typeof window.matchMedia;

      const legacyRender = render(
        <div className="aiwb-startup-shell">
          <StartupDotMatrixBackground />
        </div>,
      );
      expect(legacyAdd).toHaveBeenCalledWith(expect.any(Function));
      legacyRender.unmount();
      expect(legacyRemove).toHaveBeenCalledWith(expect.any(Function));
    } finally {
      window.matchMedia = originalMatchMedia;
      getContextSpy.mockRestore();
      rectSpy.mockRestore();
      rafSpy.mockRestore();
      cafSpy.mockRestore();
    }
  });
});
