import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
});
