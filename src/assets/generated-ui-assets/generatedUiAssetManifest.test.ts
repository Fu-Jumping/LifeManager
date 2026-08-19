import { describe, expect, it } from 'vitest';
import {
  generatedUiAssetFileNames,
  generatedUiAssetManifest,
  generatedUiAssetNames,
  getGeneratedUiAssetUrl,
} from './generatedUiAssetManifest';

const runtimeAssetUrls = import.meta.glob('./props/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const runtimeTextureAssetUrls = import.meta.glob('./textures/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const runtimeAllAssetUrls = {
  ...runtimeAssetUrls,
  ...runtimeTextureAssetUrls,
} as Record<string, string>;

const runtimeFileNames = Object.keys(runtimeAllAssetUrls).map((assetPath) => assetPath.split('/').pop());

describe('generated UI asset manifest', () => {
  it('tracks the generated UI asset pilots exactly once', () => {
    expect(generatedUiAssetNames).toEqual([
      'prop-task-empty-seedling-tray',
      'prop-task-progress-empty-board',
      'prop-task-calendar-empty-tag',
      'prop-project-companion-progress-empty',
      'prop-project-companion-habits-empty',
      'prop-project-companion-countdowns-empty',
      'texture-health-glass-condensation-soft',
      'texture-health-paper-fiber-warm',
      'prop-health-sleep-empty-bed',
      'prop-health-water-empty-bottle',
    ]);
    expect(new Set(generatedUiAssetNames).size).toBe(generatedUiAssetNames.length);
  });

  it('keeps manifest names in parity with runtime png files', () => {
    generatedUiAssetNames.forEach((name) => {
      const meta = generatedUiAssetManifest[name];
      const fileName = generatedUiAssetFileNames[name];

      expect(['prop', 'texture']).toContain(meta.kind);
      expect(['props', 'textures']).toContain(meta.directory);
      expect(meta.generatedBy).toBe('api-mart-gpt-image-2');
      expect(fileName).toBe(`${name}.png`);
      expect(runtimeFileNames).toContain(fileName);
      expect(getGeneratedUiAssetUrl(name)).toBeTruthy();
    });
  });
});
