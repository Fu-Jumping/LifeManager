import { describe, expect, it } from 'vitest';
import { resolvePageTransitionDirection } from './pageTransitionDirection';

describe('resolvePageTransitionDirection', () => {
  const defaultOrder = ['11', '1', '7', '9', '8', '2', '12', '3', '4'];

  it('returns forward when navigating to a lower sidebar item', () => {
    expect(resolvePageTransitionDirection('1', '7', defaultOrder)).toBe('forward');
    expect(resolvePageTransitionDirection('11', '4', defaultOrder)).toBe('forward');
  });

  it('returns backward when navigating to an upper sidebar item', () => {
    expect(resolvePageTransitionDirection('4', '1', defaultOrder)).toBe('backward');
    expect(resolvePageTransitionDirection('9', '7', defaultOrder)).toBe('backward');
  });

  it('respects user-reordered sidebar order', () => {
    const customOrder = ['4', '3', '2', '1'];
    expect(resolvePageTransitionDirection('4', '1', customOrder)).toBe('forward');
    expect(resolvePageTransitionDirection('1', '4', customOrder)).toBe('backward');
  });

  it('normalizes legacy journal route key 10 to notes key 9', () => {
    expect(resolvePageTransitionDirection('1', '10', defaultOrder)).toBe('forward');
    expect(resolvePageTransitionDirection('10', '9', defaultOrder)).toBe('neutral');
    expect(resolvePageTransitionDirection('10', '1', defaultOrder)).toBe('backward');
  });

  it('returns neutral for initial render, same key, or unknown keys', () => {
    expect(resolvePageTransitionDirection(null, '1', defaultOrder)).toBe('neutral');
    expect(resolvePageTransitionDirection(undefined, '1', defaultOrder)).toBe('neutral');
    expect(resolvePageTransitionDirection('2', '2', defaultOrder)).toBe('neutral');
    expect(resolvePageTransitionDirection('1', '999', defaultOrder)).toBe('neutral');
    expect(resolvePageTransitionDirection('999', '1', defaultOrder)).toBe('neutral');
  });
});
