import { afterEach, describe, expect, it } from 'vitest';
import { hasVisibleAntdOverlay, hasVisibleOverlay, isOverlayElementVisible } from './overlayVisibility';

describe('overlayVisibility', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('detects custom paper modals, floating panels, backdrops, aria-modal, and fullscreen overlays', () => {
    const sharedBlockingClasses = [
      'paper-modal',
      'paper-modal__shell',
      'paper-modal--stack-top',
      'paper-modal-backdrop',
      'modal-backdrop',
      'fullscreen-overlay',
      'lm-fullscreen-overlay',
    ];

    for (const cls of sharedBlockingClasses) {
      const el = document.createElement('div');
      el.className = cls;
      document.body.appendChild(el);
      expect(hasVisibleOverlay()).toBe(true);
      expect(hasVisibleAntdOverlay()).toBe(true);
      el.remove();
      expect(hasVisibleOverlay()).toBe(false);
    }

    const floatingPanel = document.createElement('div');
    floatingPanel.className = 'paper-floating-panel';
    document.body.appendChild(floatingPanel);
    expect(hasVisibleOverlay()).toBe(true);
    expect(hasVisibleAntdOverlay()).toBe(false);
    floatingPanel.remove();

    const nonModalDialog = document.createElement('div');
    nonModalDialog.setAttribute('role', 'dialog');
    document.body.appendChild(nonModalDialog);
    expect(hasVisibleOverlay()).toBe(true);
    expect(hasVisibleAntdOverlay()).toBe(false);
    nonModalDialog.remove();

    const ariaModal = document.createElement('div');
    ariaModal.setAttribute('aria-modal', 'true');
    document.body.appendChild(ariaModal);
    expect(hasVisibleOverlay()).toBe(true);
    expect(hasVisibleAntdOverlay()).toBe(true);
    ariaModal.remove();

    const nativeDialog = document.createElement('dialog');
    nativeDialog.setAttribute('open', '');
    document.body.appendChild(nativeDialog);
    expect(hasVisibleOverlay()).toBe(true);
    expect(hasVisibleAntdOverlay()).toBe(true);
    nativeDialog.remove();
  });

  it('ignores hidden, aria-hidden, inert, display:none, and closing paper modals', () => {
    const hiddenModal = document.createElement('div');
    hiddenModal.className = 'paper-modal';
    hiddenModal.setAttribute('aria-hidden', 'true');
    document.body.appendChild(hiddenModal);
    expect(isOverlayElementVisible(hiddenModal)).toBe(false);
    expect(hasVisibleOverlay()).toBe(false);

    const closingShell = document.createElement('section');
    closingShell.className = 'paper-modal__shell paper-modal__shell--closing';
    closingShell.setAttribute('inert', '');
    document.body.appendChild(closingShell);
    expect(hasVisibleOverlay()).toBe(false);

    const hiddenBackdrop = document.createElement('div');
    hiddenBackdrop.className = 'paper-modal-backdrop';
    hiddenBackdrop.style.display = 'none';
    document.body.appendChild(hiddenBackdrop);
    expect(hasVisibleOverlay()).toBe(false);
  });

  it('AUD-058: treats .paper-modal-wrap--closing, closing modal wraps, and transparent pointer-events:none wraps as hidden', () => {
    const closingWrap = document.createElement('div');
    closingWrap.className = 'ant-modal-wrap paper-modal-wrap--closing';
    const activeModalInsideClosingWrap = document.createElement('div');
    activeModalInsideClosingWrap.className = 'paper-modal';
    closingWrap.appendChild(activeModalInsideClosingWrap);
    document.body.appendChild(closingWrap);
    expect(isOverlayElementVisible(closingWrap)).toBe(false);
    expect(isOverlayElementVisible(activeModalInsideClosingWrap)).toBe(false);
    expect(hasVisibleOverlay()).toBe(false);
    closingWrap.remove();

    const motionLeaveWrap = document.createElement('div');
    motionLeaveWrap.className = 'ant-modal-wrap';
    const leavingModal = document.createElement('div');
    leavingModal.className = 'paper-modal paper-modal--closing paper-modal-motion-leave';
    motionLeaveWrap.appendChild(leavingModal);
    document.body.appendChild(motionLeaveWrap);
    expect(isOverlayElementVisible(motionLeaveWrap)).toBe(false);
    expect(hasVisibleOverlay()).toBe(false);
    motionLeaveWrap.remove();

    const fadedWrap = document.createElement('div');
    fadedWrap.className = 'ant-modal-wrap';
    fadedWrap.style.pointerEvents = 'none';
    fadedWrap.style.opacity = '0';
    document.body.appendChild(fadedWrap);
    expect(isOverlayElementVisible(fadedWrap)).toBe(false);
    expect(hasVisibleOverlay()).toBe(false);
  });
});
