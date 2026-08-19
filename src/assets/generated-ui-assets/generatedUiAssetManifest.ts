export const generatedUiAssetNames = [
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
] as const;

export type GeneratedUiAssetName = (typeof generatedUiAssetNames)[number];
export type GeneratedUiAssetFileName = `${GeneratedUiAssetName}.png`;
export type GeneratedUiAssetDirectory = 'props' | 'textures';
export type GeneratedUiAssetKind = 'prop' | 'texture';
export type GeneratedUiAssetIntendedUse = 'inline-img' | 'css-overlay';

export type GeneratedUiAssetMeta = {
  name: GeneratedUiAssetName;
  kind: GeneratedUiAssetKind;
  directory: GeneratedUiAssetDirectory;
  fileName: GeneratedUiAssetFileName;
  intendedUse: GeneratedUiAssetIntendedUse;
  generatedBy: 'api-mart-gpt-image-2';
};

const rawGeneratedUiAssetUrls = {
  ...import.meta.glob('./props/*.png', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
  ...import.meta.glob('./textures/*.png', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
} as Record<string, string>;

export const generatedUiAssetManifest = {
  'prop-task-empty-seedling-tray': {
    name: 'prop-task-empty-seedling-tray',
    kind: 'prop',
    directory: 'props',
    fileName: 'prop-task-empty-seedling-tray.png',
    intendedUse: 'inline-img',
    generatedBy: 'api-mart-gpt-image-2',
  },
  'prop-task-progress-empty-board': {
    name: 'prop-task-progress-empty-board',
    kind: 'prop',
    directory: 'props',
    fileName: 'prop-task-progress-empty-board.png',
    intendedUse: 'inline-img',
    generatedBy: 'api-mart-gpt-image-2',
  },
  'prop-task-calendar-empty-tag': {
    name: 'prop-task-calendar-empty-tag',
    kind: 'prop',
    directory: 'props',
    fileName: 'prop-task-calendar-empty-tag.png',
    intendedUse: 'inline-img',
    generatedBy: 'api-mart-gpt-image-2',
  },
  'prop-project-companion-progress-empty': {
    name: 'prop-project-companion-progress-empty',
    kind: 'prop',
    directory: 'props',
    fileName: 'prop-project-companion-progress-empty.png',
    intendedUse: 'inline-img',
    generatedBy: 'api-mart-gpt-image-2',
  },
  'prop-project-companion-habits-empty': {
    name: 'prop-project-companion-habits-empty',
    kind: 'prop',
    directory: 'props',
    fileName: 'prop-project-companion-habits-empty.png',
    intendedUse: 'inline-img',
    generatedBy: 'api-mart-gpt-image-2',
  },
  'prop-project-companion-countdowns-empty': {
    name: 'prop-project-companion-countdowns-empty',
    kind: 'prop',
    directory: 'props',
    fileName: 'prop-project-companion-countdowns-empty.png',
    intendedUse: 'inline-img',
    generatedBy: 'api-mart-gpt-image-2',
  },
  'texture-health-glass-condensation-soft': {
    name: 'texture-health-glass-condensation-soft',
    kind: 'texture',
    directory: 'textures',
    fileName: 'texture-health-glass-condensation-soft.png',
    intendedUse: 'css-overlay',
    generatedBy: 'api-mart-gpt-image-2',
  },
  'texture-health-paper-fiber-warm': {
    name: 'texture-health-paper-fiber-warm',
    kind: 'texture',
    directory: 'textures',
    fileName: 'texture-health-paper-fiber-warm.png',
    intendedUse: 'css-overlay',
    generatedBy: 'api-mart-gpt-image-2',
  },
  'prop-health-sleep-empty-bed': {
    name: 'prop-health-sleep-empty-bed',
    kind: 'prop',
    directory: 'props',
    fileName: 'prop-health-sleep-empty-bed.png',
    intendedUse: 'inline-img',
    generatedBy: 'api-mart-gpt-image-2',
  },
  'prop-health-water-empty-bottle': {
    name: 'prop-health-water-empty-bottle',
    kind: 'prop',
    directory: 'props',
    fileName: 'prop-health-water-empty-bottle.png',
    intendedUse: 'inline-img',
    generatedBy: 'api-mart-gpt-image-2',
  },
} satisfies Record<GeneratedUiAssetName, GeneratedUiAssetMeta>;

export const generatedUiAssetFileNames = Object.fromEntries(
  generatedUiAssetNames.map((name) => [name, generatedUiAssetManifest[name].fileName]),
) as Record<GeneratedUiAssetName, GeneratedUiAssetFileName>;

export const getGeneratedUiAssetUrl = (name: GeneratedUiAssetName): string => {
  const meta = generatedUiAssetManifest[name];
  const key = `./${meta.directory}/${meta.fileName}`;
  const url = rawGeneratedUiAssetUrls[key];

  if (!url) {
    throw new Error(`Missing generated UI asset: ${key}`);
  }

  return url;
};

export const generatedUiAssetUrls = Object.fromEntries(
  generatedUiAssetNames.map((name) => [name, getGeneratedUiAssetUrl(name)]),
) as Record<GeneratedUiAssetName, string>;
