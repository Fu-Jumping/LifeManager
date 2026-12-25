// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

describe('T15-01: Node Storage.prototype localStorage fallback under @vitest-environment node', () => {
  it('provides a working Storage-backed localStorage implementation compatible with Storage.prototype spies', () => {
    expect(typeof localStorage).toBe('object');
    expect(typeof localStorage.getItem).toBe('function');
    expect(typeof localStorage.setItem).toBe('function');
    expect(typeof localStorage.removeItem).toBe('function');
    expect(typeof localStorage.clear).toBe('function');
    expect(typeof localStorage.key).toBe('function');

    if (typeof Storage !== 'undefined') {
      expect(localStorage instanceof Storage).toBe(true);
    }

    localStorage.clear();
    expect(localStorage.length).toBe(0);
    expect(localStorage.getItem('missing-key')).toBeNull();

    localStorage.setItem('alpha', '1');
    localStorage.setItem('beta', '2');
    expect(localStorage.length).toBe(2);
    expect(localStorage.getItem('alpha')).toBe('1');
    expect(localStorage.key(0)).toBe('alpha');
    expect(localStorage.key(1)).toBe('beta');
    expect(localStorage.key(2)).toBeNull();
    expect(localStorage.key(-1)).toBeNull();

    localStorage.removeItem('alpha');
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem('alpha')).toBeNull();
    expect(localStorage.getItem('beta')).toBe('2');

    localStorage.clear();
    expect(localStorage.length).toBe(0);

    if (typeof Storage !== 'undefined') {
      const getItemSpy = vi.spyOn(Storage.prototype, 'getItem');
      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
      try {
        localStorage.setItem('spy-key', 'spy-val');
        expect(localStorage.getItem('spy-key')).toBe('spy-val');
        expect(setItemSpy).toHaveBeenCalledWith('spy-key', 'spy-val');
        expect(getItemSpy).toHaveBeenCalledWith('spy-key');
      } finally {
        getItemSpy.mockRestore();
        setItemSpy.mockRestore();
        localStorage.clear();
      }
    }
  });
});
