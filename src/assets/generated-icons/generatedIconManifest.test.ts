import { describe, expect, it } from 'vitest';
import {
  generatedIconFileNames,
  generatedIconNames,
  getGeneratedIconUrl,
} from './generatedIconManifest';

const runtimeIconUrls = import.meta.glob('./emoji-replacements/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const runtimeFileNames = Object.keys(runtimeIconUrls).map((assetPath) => assetPath.split('/').pop());

describe('generated icon manifest', () => {
  it('tracks every generated emoji replacement icon exactly once', () => {
    expect(generatedIconNames).toHaveLength(63);
    expect(new Set(generatedIconNames).size).toBe(generatedIconNames.length);
  });

  it('keeps manifest names in parity with runtime webp files', () => {
    generatedIconNames.forEach((name) => {
      const fileName = generatedIconFileNames[name];

      expect(fileName).toBe(`${name}.webp`);
      expect(runtimeFileNames).toContain(fileName);
      expect(getGeneratedIconUrl(name)).toBeTruthy();
    });
  });

  it('covers all semantic icon groups used by runtime UI', () => {
    expect(generatedIconNames).toEqual(expect.arrayContaining([
      'task-scene-life',
      'task-quadrant-q1',
      'task-status-todo',
      'sleep-factor-caffeine',
      'sleep-quality-1',
      'wake-energy-1',
      'diet-meal-breakfast',
      'diet-feeling-hungry',
      'diet-plate-placeholder',
      'diet-water',
      'companion-day-open',
    ]));
  });
});
