const HIDDEN_OVERLAY_ANCESTOR_SELECTOR = [
  '[hidden]',
  '[aria-hidden="true"]',
  '.ant-popover-hidden',
  '.ant-select-dropdown-hidden',
  '.ant-picker-dropdown-hidden',
  '.ant-dropdown-hidden',
  '.ant-drawer-content-wrapper-hidden',
  '.ant-drawer:not(.ant-drawer-open)',
].join(', ');

const ANTD_OVERLAY_SELECTOR = [
  '.ant-modal-wrap',
  '.ant-modal',
  '.ant-drawer',
  '.ant-popover',
  '.ant-select-dropdown',
  '.ant-picker-dropdown',
  '.ant-dropdown',
].join(', ');

const isElementSelfHidden = (element: Element): boolean => {
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  if (
    element.classList.contains('ant-popover-hidden')
    || element.classList.contains('ant-select-dropdown-hidden')
    || element.classList.contains('ant-picker-dropdown-hidden')
    || element.classList.contains('ant-dropdown-hidden')
    || element.classList.contains('ant-drawer-content-wrapper-hidden')
  ) {
    return true;
  }
  if (element.classList.contains('ant-drawer') && !element.classList.contains('ant-drawer-open')) {
    return true;
  }
  if (element instanceof HTMLElement) {
    if (element.style.display === 'none' || element.style.visibility === 'hidden') {
      return true;
    }
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const computed = window.getComputedStyle(element);
    if (computed.display === 'none' || computed.visibility === 'hidden') {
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
    if (current.classList.contains('ant-modal-wrap') || current.classList.contains('ant-drawer')) {
      break;
    }
    current = current.parentElement;
  }
  return true;
};

export const hasVisibleAntdOverlay = (selector: string = ANTD_OVERLAY_SELECTOR): boolean => {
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
