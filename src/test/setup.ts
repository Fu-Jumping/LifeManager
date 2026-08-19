import '@testing-library/jest-dom'
import { beforeEach, vi } from 'vitest'
import { resetRawDbSnapshotForTests } from '../services/dbSnapshot'

beforeEach(() => {
  resetRawDbSnapshotForTests();
  try {
    delete window.__lmRawDbSnapshotPromise;
  } catch {
    // The inline boot promise may not exist in browser-only tests.
  }
});

if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
  const original = window.getComputedStyle
  window.getComputedStyle = ((elt: Element, pseudoElt?: string | null) => {
    if (pseudoElt) return original(elt)
    return original(elt)
  }) as typeof window.getComputedStyle
}

if (typeof HTMLMediaElement !== 'undefined') {
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
    configurable: true,
    value: vi.fn(),
  })
  Object.defineProperty(HTMLMediaElement.prototype, 'play', {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  })
}

if (typeof globalThis !== 'undefined' && !(globalThis as any).ResizeObserver) {
  class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  ;(globalThis as any).ResizeObserver = ResizeObserver
}

if (typeof window !== 'undefined' && !(window as any).matchMedia) {
  ;(window as any).matchMedia = (query: string) => {
    const mql = {
      matches: false,
      media: query,
      onchange: null as ((this: MediaQueryList, ev: MediaQueryListEvent) => any) | null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }
    return mql as unknown as MediaQueryList
  }
}

if (typeof document !== 'undefined' && typeof (document as any).queryCommandState !== 'function') {
  ;(document as any).queryCommandState = vi.fn(() => false)
}
