import '@testing-library/jest-dom'
import { vi } from 'vitest'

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
