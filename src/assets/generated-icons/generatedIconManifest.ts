export const generatedIconNames = [
  'task-scene-life',
  'task-scene-study',
  'task-scene-internship',
  'task-scene-club',
  'task-scene-self-growth',
  'task-scene-finance',
  'task-quadrant-q1',
  'task-quadrant-q2',
  'task-quadrant-q3',
  'task-quadrant-q4',
  'task-quadrant-someday',
  'task-status-todo',
  'task-status-blocked',
  'task-status-in-review',
  'task-status-completed',
  'sleep-factor-caffeine',
  'sleep-factor-late-screen',
  'sleep-factor-alcohol',
  'sleep-factor-stress',
  'sleep-factor-late-snack',
  'sleep-factor-noise',
  'sleep-factor-light',
  'sleep-factor-temperature',
  'sleep-factor-pain',
  'sleep-factor-anxiety',
  'sleep-factor-meditation',
  'sleep-factor-reading',
  'sleep-factor-exercise',
  'sleep-factor-hot-bath',
  'sleep-factor-white-noise',
  'sleep-factor-supplements',
  'sleep-factor-breathing',
  'sleep-factor-dark-room',
  'sleep-factor-earplugs-mask',
  'sleep-factor-aromatherapy',
  'sleep-quality-1',
  'sleep-quality-2',
  'sleep-quality-3',
  'sleep-quality-4',
  'sleep-quality-5',
  'wake-energy-1',
  'wake-energy-2',
  'wake-energy-3',
  'wake-energy-4',
  'wake-energy-5',
  'diet-meal-breakfast',
  'diet-meal-lunch',
  'diet-meal-dinner',
  'diet-meal-snack',
  'diet-feeling-hungry',
  'diet-feeling-perfect',
  'diet-feeling-full',
  'diet-feeling-stuffed',
  'diet-feeling-greasy',
  'diet-feeling-light',
  'diet-plate-placeholder',
  'diet-water',
  'companion-day-open',
  'companion-busy-day',
  'companion-light-day',
  'companion-focused-day',
  'companion-evening-wrap',
  'companion-late-night',
] as const;

export type GeneratedIconName = (typeof generatedIconNames)[number];
export type GeneratedIconFileName = `${GeneratedIconName}.webp`;

const rawGeneratedIconUrls = import.meta.glob('./emoji-replacements/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

export const generatedIconFileNames = Object.fromEntries(
  generatedIconNames.map((name) => [name, `${name}.webp`]),
) as Record<GeneratedIconName, GeneratedIconFileName>;

export const getGeneratedIconUrl = (name: GeneratedIconName): string => {
  const key = `./emoji-replacements/${generatedIconFileNames[name]}`;
  const url = rawGeneratedIconUrls[key];

  if (!url) {
    throw new Error(`Missing generated icon asset: ${key}`);
  }

  return url;
};

export const generatedIconUrls = Object.fromEntries(
  generatedIconNames.map((name) => [name, getGeneratedIconUrl(name)]),
) as Record<GeneratedIconName, string>;
