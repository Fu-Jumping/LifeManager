import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { waitForExportContainerReady } from './exportRender';

describe('waitForExportContainerReady', () => {
  const originalRequestAnimationFrame = window.requestAnimationFrame;

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    window.requestAnimationFrame = originalRequestAnimationFrame;
  });

  it('returns the matched export root after the minimum frame budget', async () => {
    const host = document.createElement('div');
    host.innerHTML = '<div id="weekly-summary-export"><div>ready</div></div>';
    document.body.appendChild(host);

    window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      callback(16);
      return 1;
    });

    const result = await waitForExportContainerReady(
      { current: host },
      { selector: '#weekly-summary-export', minFrames: 2, maxFrames: 4 },
    );

    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);
    expect(result).toBe(host.querySelector('#weekly-summary-export'));
  });

  it('throws when the wrapper exists but the export root never renders', async () => {
    const host = document.createElement('div');
    host.innerHTML = '<div class="placeholder"></div>';
    document.body.appendChild(host);

    window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
      callback(16);
      return 1;
    });

    await expect(
      waitForExportContainerReady(
        { current: host },
        { selector: '#weekly-summary-export', minFrames: 2, maxFrames: 3 },
      ),
    ).rejects.toThrow('Export container is not ready');

    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(3);
  });
});
