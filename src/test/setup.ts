import '@testing-library/jest-dom'
import { beforeEach, vi } from 'vitest'
import { resetRawDbSnapshotForTests } from '../services/dbSnapshot'

const memoryStorageData = new WeakMap<object, Map<string, string>>()
const effectiveStoragePrototypes = new WeakMap<object, object>()
const nonConfigurableLengthPrototypes = new WeakSet<object>()
const fallbackStoragePrototype: Record<string, unknown> = {}

const ensureMemoryStoragePrototype = (proto: object): object => {
  const existing = effectiveStoragePrototypes.get(proto)
  if (existing) {
    return existing
  }

  let effectiveProto = proto
  const getFallbackProto = (): object => {
    if (effectiveProto === proto) {
      effectiveProto = Object.create(proto) as object
    }
    return effectiveProto
  }

  const originalLengthDescriptor = Object.getOwnPropertyDescriptor(proto, 'length')
  if (!originalLengthDescriptor || originalLengthDescriptor.configurable) {
    Object.defineProperty(proto, 'length', {
      configurable: true,
      enumerable: originalLengthDescriptor?.enumerable ?? false,
      get(this: Storage): number {
        const store = memoryStorageData.get(this)
        if (store) {
          return store.size
        }
        if (originalLengthDescriptor?.get) {
          return originalLengthDescriptor.get.call(this) as number
        }
        return 0
      },
    })
  } else {
    nonConfigurableLengthPrototypes.add(proto)
  }

  const defineMethod = (
    name: 'clear' | 'getItem' | 'key' | 'removeItem' | 'setItem',
    buildImpl: (original: ((...args: never[]) => unknown) | undefined) => (...args: never[]) => unknown,
  ): void => {
    const desc = Object.getOwnPropertyDescriptor(proto, name)
    const original = desc?.value as ((...args: never[]) => unknown) | undefined
    const target = !desc || desc.configurable ? proto : getFallbackProto()
    Object.defineProperty(target, name, {
      configurable: true,
      writable: true,
      enumerable: desc?.enumerable ?? true,
      value: buildImpl(original),
    })
  }

  defineMethod('clear', (originalClear) =>
    function (this: Storage): void {
      const store = memoryStorageData.get(this)
      if (store) {
        store.clear()
        return
      }
      if (typeof originalClear === 'function') {
        ;(originalClear as (this: Storage) => void).call(this)
      }
    },
  )

  defineMethod('getItem', (originalGetItem) =>
    function (this: Storage, key: string): string | null {
      const store = memoryStorageData.get(this)
      if (store) {
        const normalizedKey = String(key)
        return store.has(normalizedKey) ? (store.get(normalizedKey) ?? null) : null
      }
      if (typeof originalGetItem === 'function') {
        return (originalGetItem as (this: Storage, key: string) => string | null).call(this, key)
      }
      return null
    },
  )

  defineMethod('key', (originalKey) =>
    function (this: Storage, index: number): string | null {
      const store = memoryStorageData.get(this)
      if (store) {
        if (!Number.isInteger(index) || index < 0 || index >= store.size) {
          return null
        }
        let current = 0
        for (const k of store.keys()) {
          if (current === index) {
            return k
          }
          current += 1
        }
        return null
      }
      if (typeof originalKey === 'function') {
        return (originalKey as (this: Storage, index: number) => string | null).call(this, index)
      }
      return null
    },
  )

  defineMethod('removeItem', (originalRemoveItem) =>
    function (this: Storage, key: string): void {
      const store = memoryStorageData.get(this)
      if (store) {
        store.delete(String(key))
        return
      }
      if (typeof originalRemoveItem === 'function') {
        ;(originalRemoveItem as (this: Storage, key: string) => void).call(this, key)
      }
    },
  )

  defineMethod('setItem', (originalSetItem) =>
    function (this: Storage, key: string, value: string): void {
      const store = memoryStorageData.get(this)
      if (store) {
        store.set(String(key), String(value))
        return
      }
      if (typeof originalSetItem === 'function') {
        ;(originalSetItem as (this: Storage, key: string, value: string) => void).call(this, key, value)
      }
    },
  )

  effectiveStoragePrototypes.set(proto, effectiveProto)
  return effectiveProto
}

const createMemoryStorage = (): Storage => {
  const baseProto = typeof Storage !== 'undefined' ? Storage.prototype : fallbackStoragePrototype
  const effectiveProto = ensureMemoryStoragePrototype(baseProto)
  const storage = Object.create(effectiveProto) as Storage
  const store = new Map<string, string>()
  memoryStorageData.set(storage, store)
  if (nonConfigurableLengthPrototypes.has(baseProto)) {
    Object.defineProperty(storage, 'length', {
      configurable: true,
      enumerable: false,
      get(): number {
        return store.size
      },
    })
  }
  return storage
}

const isWorkingStorage = (candidate: unknown): candidate is Storage => {
  if (!candidate || typeof candidate !== 'object') {
    return false
  }
  const storage = candidate as Partial<Storage>
  return (
    typeof storage.getItem === 'function' &&
    typeof storage.setItem === 'function' &&
    typeof storage.removeItem === 'function' &&
    typeof storage.clear === 'function' &&
    typeof storage.key === 'function'
  )
}

const readStorageSafely = (target: object): unknown => {
  try {
    return (target as { localStorage?: unknown }).localStorage
  } catch {
    return undefined
  }
}

const ensureLocalStorage = (): void => {
  const globalStorage = readStorageSafely(globalThis)
  const hasWindow = typeof window !== 'undefined'
  const windowStorage = hasWindow ? readStorageSafely(window) : undefined

  const globalValid = isWorkingStorage(globalStorage)
  const windowValid = hasWindow ? isWorkingStorage(windowStorage) : true

  if (globalValid && windowValid) {
    return
  }

  const fallbackStorage =
    (windowValid && hasWindow ? (windowStorage as Storage) : null) ??
    (globalValid ? (globalStorage as Storage) : null) ??
    createMemoryStorage()

  if (!globalValid) {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: fallbackStorage,
    })
  }

  if (hasWindow && !windowValid) {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      writable: true,
      value: fallbackStorage,
    })
  }
}

ensureLocalStorage()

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
