import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { resolvePopoverPlacement, usePopoverPlacement } from './usePopoverPlacement';

describe('usePopoverPlacement', () => {
  it('deducts topClearance and never forces a 140px minHeight floor when space is tight (AI-UX-001 / AI-UX-007)', () => {
    // 顶部澄清坞占 180px，triggerTop=300, boundaryTop=40 => 可用空间 = 300 - 40 - 180 - 12 = 68px
    const tightAbove = resolvePopoverPlacement({
      triggerTop: 300,
      triggerBottom: 332,
      boundaryTop: 40,
      boundaryBottom: 360,
      desiredHeight: 320,
      preferredPlacement: 'top',
      gap: 8,
      viewportMargin: 12,
      topClearance: 180,
      minHeight: 140,
    });
    expect(tightAbove.placement).toBe('top');
    expect(tightAbove.maxHeight).toBe(68);

    // 极矮空间：不能强撑 140px，空间归零时 maxHeight = 0
    const zeroSpace = resolvePopoverPlacement({
      triggerTop: 150,
      triggerBottom: 180,
      boundaryTop: 40,
      boundaryBottom: 190,
      desiredHeight: 300,
      preferredPlacement: 'top',
      gap: 8,
      viewportMargin: 12,
      topClearance: 180,
      minHeight: 140,
    });
    expect(zeroSpace.maxHeight).toBe(0);

    // 常规充裕空间仍不超过 preferredMaxHeight
    const roomy = resolvePopoverPlacement({
      triggerTop: 700,
      triggerBottom: 732,
      boundaryTop: 40,
      boundaryBottom: 760,
      desiredHeight: 280,
      preferredPlacement: 'top',
      gap: 8,
      viewportMargin: 12,
      topClearance: 10,
      maxPreferredHeight: 320,
    });
    expect(roomy.placement).toBe('top');
    expect(roomy.maxHeight).toBe(320);
  });

  it('reads --aiwb-popover-clearance from ancestor composer zone and respects .aiwb-header bottom', () => {
    const main = document.createElement('div');
    main.className = 'aiwb-workspace__main';
    main.getBoundingClientRect = () => ({
      top: 0,
      bottom: 618,
      left: 0,
      right: 873,
      width: 873,
      height: 618,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const header = document.createElement('div');
    header.className = 'aiwb-header';
    header.getBoundingClientRect = () => ({
      top: 0,
      bottom: 48,
      left: 0,
      right: 873,
      width: 873,
      height: 48,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    main.appendChild(header);

    const composerZone = document.createElement('div');
    composerZone.className = 'aiwb-composer-zone';
    composerZone.style.setProperty('--aiwb-popover-clearance', '210px');

    const trigger = document.createElement('button');
    trigger.getBoundingClientRect = () => ({
      top: 520,
      bottom: 552,
      left: 100,
      right: 180,
      width: 80,
      height: 32,
      x: 100,
      y: 520,
      toJSON: () => ({}),
    });
    composerZone.appendChild(trigger);
    main.appendChild(composerZone);

    const menu = document.createElement('div');
    Object.defineProperty(menu, 'scrollHeight', { value: 360 });
    document.body.appendChild(main);

    try {
      const { result } = renderHook(() =>
        usePopoverPlacement({
          open: true,
          triggerRef: { current: trigger },
          menuRef: { current: menu },
          preferredPlacement: 'top',
          gap: 8,
          viewportMargin: 12,
          maxPreferredHeight: 420,
        }),
      );
      // 520 - 48 (header bottom) - 210 (clearance) - 12 (margin) = 250
      expect(result.current.placement).toBe('top');
      expect(result.current.maxHeight).toBe(250);
    } finally {
      main.remove();
    }
  });
});
