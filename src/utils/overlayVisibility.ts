const HIDDEN_OVERLAY_ANCESTOR_SELECTOR = [
  '[hidden]',
  '[aria-hidden="true"]',
  '[inert]',
  '.ant-popover-hidden',
  '.ant-select-dropdown-hidden',
  '.ant-picker-dropdown-hidden',
  '.ant-dropdown-hidden',
  '.ant-drawer-content-wrapper-hidden',
  '.ant-drawer:not(.ant-drawer-open)',
  '.paper-modal-wrap--closing',
  '.paper-modal--closing',
  '.paper-modal__shell--closing',
].join(', ');

const ANTD_OVERLAY_SELECTOR = [
  '.ant-modal-wrap',
  '.ant-modal',
  '.ant-drawer',
  '.ant-popover',
  '.ant-select-dropdown',
  '.ant-picker-dropdown',
  '.ant-dropdown',
  '.ant-popconfirm',
  '.paper-modal',
  '.paper-modal__shell',
  '.paper-modal--stack-top',
  '.paper-modal-backdrop',
  '.modal-backdrop',
  '.fullscreen-overlay',
  '.lm-fullscreen-overlay',
  'dialog[open]',
  '[aria-modal="true"]',
].join(', ');

const DEFAULT_OVERLAY_SELECTOR = [
  ANTD_OVERLAY_SELECTOR,
  '.paper-floating-panel',
  '[role="dialog"]',
].join(', ');

const isElementSelfHidden = (element: Element): boolean => {
  if (
    element.hasAttribute('hidden')
    || element.getAttribute('aria-hidden') === 'true'
    || element.hasAttribute('inert')
  ) {
    return true;
  }
  if (
    element.classList.contains('ant-popover-hidden')
    || element.classList.contains('ant-select-dropdown-hidden')
    || element.classList.contains('ant-picker-dropdown-hidden')
    || element.classList.contains('ant-dropdown-hidden')
    || element.classList.contains('ant-drawer-content-wrapper-hidden')
    || element.classList.contains('paper-modal-wrap--closing')
    || element.classList.contains('paper-modal--closing')
    || element.classList.contains('paper-modal__shell--closing')
  ) {
    return true;
  }
  if (
    element.classList.contains('ant-modal-wrap')
    && element.querySelector('.paper-modal--closing, .paper-modal-motion-leave')
    && !element.querySelector('.paper-modal:not(.paper-modal--closing):not(.paper-modal-motion-leave)')
  ) {
    return true;
  }
  if (element.classList.contains('ant-drawer') && !element.classList.contains('ant-drawer-open')) {
    return true;
  }
  if (element instanceof HTMLElement) {
    if (
      element.style.display === 'none'
      || element.style.visibility === 'hidden'
      || (element.style.pointerEvents === 'none' && element.style.opacity === '0')
    ) {
      return true;
    }
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const computed = window.getComputedStyle(element);
    if (
      computed.display === 'none'
      || computed.visibility === 'hidden'
      || (computed.pointerEvents === 'none' && computed.opacity === '0')
    ) {
      return true;
    }
  }
  return false;
};

export const isOverlayElementVisible = (element: Element | null): boolean => {
  if (!element) {
    return false;
  }
  if (element.closest(HIDDEN_OVERLAY_ANCESTOR_SELECTOR)) {
    return false;
  }
  let current: Element | null = element;
  while (current) {
    if (isElementSelfHidden(current)) {
      return false;
    }
    if (
      current.classList.contains('ant-modal-wrap')
      || current.classList.contains('ant-drawer')
      || current.classList.contains('paper-modal-root')
    ) {
      break;
    }
    current = current.parentElement;
  }
  return true;
};

export const hasVisibleOverlay = (selector: string = DEFAULT_OVERLAY_SELECTOR): boolean => {
  if (typeof document === 'undefined') {
    return false;
  }
  const candidates = document.querySelectorAll(selector);
  for (const element of candidates) {
    if (isOverlayElementVisible(element)) {
      return true;
    }
  }
  return false;
};

export const hasVisibleAntdOverlay = (selector: string = ANTD_OVERLAY_SELECTOR): boolean =>
  hasVisibleOverlay(selector);
