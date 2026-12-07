/**
 * 项目陪跑纸面工作台滚动白名单（决策 P-8：原型骨架下 stage 即滚动容器）。
 * 页面根与工作台外壳不滚动，只有下列容器允许内部滚动。
 */
export const PROJECT_COMPANION_SCROLL_TEST_IDS = [
  'project-companion-left-rail',
  'project-companion-center-stage',
  'habit-tracker-scene-habit-list',
  'habit-tracker-scene-manage',
  'countdown-timer-scene-records',
] as const;

export const PROJECT_COMPANION_NON_SCROLL_SHELL_TEST_IDS = [
  'project-companion-page',
  'project-companion-scene-header',
  'project-companion-section-motion',
  'project-companion-progress-view',
  'habit-tracker-figma-scene',
  'countdown-timer-figma-scene',
] as const;

export type ProjectCompanionScrollTestId = (typeof PROJECT_COMPANION_SCROLL_TEST_IDS)[number];
