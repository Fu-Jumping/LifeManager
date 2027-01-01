export type ScrollAxis = 'x' | 'y';
export type OverlayScrollbarLayer = 'page' | 'modal';

export type ScrollableTargets = {
  x: HTMLElement | null;
  y: HTMLElement | null;
};

export type ThumbGeometry = {
  offset: number;
  size: number;
};

export const IGNORED_SCROLLBAR_SELECTOR =
  '[data-overlay-scrollbar="none"], .tm-tablist, .notes-format-bar, .notes-toolbar-row, .rc-virtual-list-holder, .settings-nav, .health-rail__list';

export const OVERLAY_SCROLLBAR_HIDE_DELAY_MS = 700;
export const OVERLAY_SCROLLBAR_TRACK_PADDING = 3;
export const OVERLAY_SCROLLBAR_MIN_THUMB_SIZE = 28;
export const OVERLAY_SCROLLBAR_MODAL_MAX_Z_INDEX = 1040;

export function isOverflowScrollableValue(value: string | null | undefined): boolean {
  if (!value) {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === 'auto' || normalized === 'scroll' || normalized === 'overlay';
}

export function isExcludedScrollbarElement(element: Element): boolean {
  if (typeof element.matches !== 'function') {
    return false;
  }
  try {
    return element.matches(IGNORED_SCROLLBAR_SELECTOR);
  } catch {
    return false;
  }
}

export function isElementScrollableY(
  element: Element,
  computed?: CSSStyleDeclaration,
): boolean {
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  if (isExcludedScrollbarElement(element)) {
    return false;
  }
  const style = computed ?? window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return false;
  }
  if (!isOverflowScrollableValue(style.overflowY)) {
    return false;
  }
  return element.scrollHeight > element.clientHeight + 2;
}

export function isElementScrollableX(
  element: Element,
  computed?: CSSStyleDeclaration,
): boolean {
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  if (isExcludedScrollbarElement(element)) {
    return false;
  }
  const style = computed ?? window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return false;
  }
  if (!isOverflowScrollableValue(style.overflowX)) {
    return false;
  }
  return element.scrollWidth > element.clientWidth + 2;
}

export function isElementVisibleInLayout(element: HTMLElement): boolean {
  if (!element.isConnected) {
    return false;
  }
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getEffectiveZIndex(element: Element): number {
  let current: Element | null = element;
  while (current) {
    const raw = window.getComputedStyle(current).zIndex;
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
    current = current.parentElement;
  }
  return 0;
}

const MODAL_OR_DRAWER_HOST_SELECTOR =
  '.ant-modal, .ant-modal-wrap, .ant-drawer, .paper-modal, .ant-popover, .ant-dropdown, .ant-picker-dropdown, .ant-select-dropdown, .paper-floating-panel';

const MODAL_CUSTOM_Z_SELECTOR =
  '.ant-modal-wrap, .ant-drawer, .ant-popover, .ant-dropdown, .ant-picker-dropdown, .ant-select-dropdown, .paper-floating-panel';

const OVERLAY_CONTAINER_SELECTOR = '.ant-modal-wrap:not(.paper-modal-wrap--closing), .ant-drawer-open';

export function getTopmostOverlayContainer(doc: Document = document): Element | null {
  const candidates = doc.querySelectorAll(OVERLAY_CONTAINER_SELECTOR);
  let best: Element | null = null;
  let bestZ = Number.NEGATIVE_INFINITY;

  candidates.forEach((candidate) => {
    const style = window.getComputedStyle(candidate);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return;
    }
    if (candidate instanceof HTMLElement) {
      const rect = candidate.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }
    }
    const z = getEffectiveZIndex(candidate);
    if (z >= bestZ) {
      best = candidate;
      bestZ = z;
    }
  });

  return best;
}

export function isModalOrDrawerScrollHost(element: Element | null): boolean {
  if (!element || typeof element.closest !== 'function') {
    return false;
  }
  return Boolean(element.closest(MODAL_OR_DRAWER_HOST_SELECTOR));
}

export function getOverlayScrollbarLayer(element: Element | null): OverlayScrollbarLayer {
  return isModalOrDrawerScrollHost(element) ? 'modal' : 'page';
}

export function getModalScrollHostCustomZIndex(element: Element | null): number | null {
  if (!element || typeof element.closest !== 'function') {
    return null;
  }
  const host = element.closest(MODAL_CUSTOM_Z_SELECTOR);
  if (!host) {
    return null;
  }
  const effectiveZ = getEffectiveZIndex(host);
  return effectiveZ >= 1005 ? Math.min(effectiveZ + 5, OVERLAY_SCROLLBAR_MODAL_MAX_Z_INDEX) : null;
}

export function findScrollableTargets(
  start: EventTarget | null,
  doc: Document = document,
): ScrollableTargets {
  const result: ScrollableTargets = { x: null, y: null };
  if (!start || typeof Node === 'undefined') {
    return result;
  }
  let node: Element | null = null;
  if (start instanceof Element) {
    node = start;
  } else if (start instanceof Node) {
    node = start.parentElement;
  }
  if (!node) {
    return result;
  }

  const insideOverlayWrap = typeof node.closest === 'function'
    ? node.closest(OVERLAY_CONTAINER_SELECTOR)
    : null;
  const topmostOverlay = insideOverlayWrap ? getTopmostOverlayContainer(doc) : null;
  const boundaryOverlay =
    topmostOverlay && topmostOverlay.contains(node)
      ? topmostOverlay
      : insideOverlayWrap;

  let current: Element | null = node;
  while (current && current !== doc.body && current !== doc.documentElement) {
    if (current instanceof HTMLElement && !isExcludedScrollbarElement(current)) {
      const style = window.getComputedStyle(current);
      if (!result.y && isElementScrollableY(current, style)) {
        result.y = current;
      }
      if (!result.x && isElementScrollableX(current, style)) {
        result.x = current;
      }
      if (result.x && result.y) {
        break;
      }
    }
    if (boundaryOverlay && current === boundaryOverlay) {
      break;
    }
    current = current.parentElement;
  }

  return result;
}

export function findScrollableTarget(
  start: EventTarget | null,
  axis: ScrollAxis | 'any' = 'any',
  doc: Document = document,
): HTMLElement | null {
  if (axis === 'x' || axis === 'y') {
    return findScrollableTargets(start, doc)[axis];
  }
  if (!start || typeof Node === 'undefined') {
    return null;
  }
  let node: Element | null = null;
  if (start instanceof Element) {
    node = start;
  } else if (start instanceof Node) {
    node = start.parentElement;
  }
  if (!node) {
    return null;
  }

  const insideOverlayWrap = typeof node.closest === 'function'
    ? node.closest(OVERLAY_CONTAINER_SELECTOR)
    : null;
  const topmostOverlay = insideOverlayWrap ? getTopmostOverlayContainer(doc) : null;
  const boundaryOverlay =
    topmostOverlay && topmostOverlay.contains(node)
      ? topmostOverlay
      : insideOverlayWrap;

  let current: Element | null = node;
  while (current && current !== doc.body && current !== doc.documentElement) {
    if (current instanceof HTMLElement && !isExcludedScrollbarElement(current)) {
      const style = window.getComputedStyle(current);
      if (isElementScrollableY(current, style) || isElementScrollableX(current, style)) {
        return current;
      }
    }
    if (boundaryOverlay && current === boundaryOverlay) {
      break;
    }
    current = current.parentElement;
  }

  return null;
}

export function computeThumbGeometry(
  scrollPos: number,
  clientSize: number,
  scrollSize: number,
  trackPadding = OVERLAY_SCROLLBAR_TRACK_PADDING,
  minThumbSize = OVERLAY_SCROLLBAR_MIN_THUMB_SIZE,
): ThumbGeometry | null {
  if (
    !Number.isFinite(scrollPos)
    || !Number.isFinite(clientSize)
    || !Number.isFinite(scrollSize)
    || scrollSize <= clientSize + 2
    || clientSize <= trackPadding * 2
  ) {
    return null;
  }

  const trackSize = clientSize - trackPadding * 2;
  const rawSize = Math.round((clientSize / scrollSize) * trackSize);
  const size = Math.min(trackSize, Math.max(minThumbSize, rawSize));
  const maxOffset = Math.max(0, trackSize - size);
  const maxScroll = Math.max(1, scrollSize - clientSize);
  const ratio = Math.min(1, Math.max(0, scrollPos / maxScroll));

  return {
    offset: trackPadding + ratio * maxOffset,
    size,
  };
}

export function computeScrollPositionFromPointerDelta(
  startScrollPos: number,
  deltaPx: number,
  clientSize: number,
  scrollSize: number,
  trackPadding = OVERLAY_SCROLLBAR_TRACK_PADDING,
  minThumbSize = OVERLAY_SCROLLBAR_MIN_THUMB_SIZE,
): number {
  if (!Number.isFinite(startScrollPos) || !Number.isFinite(deltaPx)) {
    return 0;
  }
  const geometry = computeThumbGeometry(0, clientSize, scrollSize, trackPadding, minThumbSize);
  if (!geometry) {
    return 0;
  }
  const trackSize = clientSize - trackPadding * 2;
  const maxOffset = trackSize - geometry.size;
  const maxScroll = Math.max(0, scrollSize - clientSize);
  if (maxOffset <= 0) {
    return Math.min(maxScroll, Math.max(0, startScrollPos));
  }
  const next = startScrollPos + (deltaPx / maxOffset) * maxScroll;
  return Math.min(maxScroll, Math.max(0, next));
}
