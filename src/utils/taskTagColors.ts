import type { DSTagColor } from '../components/design-system';
import type { TaskQuadrant, TaskScene } from './constants';

const TASK_SCENE_TEXT_COLOR_VARS: Record<TaskScene, string> = {
  life: 'var(--lm-task-scene-life, #2A8851)',
  study: 'var(--lm-task-scene-study, #0C54DB)',
  internship: 'var(--lm-task-scene-internship, #0F766E)',
  club: 'var(--lm-task-scene-club, #C56906)',
  self_growth: 'var(--lm-task-scene-self-growth, #7B55D9)',
  finance: 'var(--lm-task-scene-finance, #A16207)',
};

const TASK_QUADRANT_TEXT_COLOR_VARS: Record<TaskQuadrant, string> = {
  q1: 'var(--lm-ds-tag-red-fg, #D92E22)',
  q2: 'var(--lm-ds-tag-blue-fg, #0C54DB)',
  q3: 'var(--lm-ds-tag-yellow-fg, #C56906)',
  q4: 'var(--lm-ds-tag-green-fg, #2A8851)',
  someday: 'var(--lm-ds-tag-grey-fg, #5E5E5C)',
};

const TASK_SCENE_DS_TAG_COLORS: Record<TaskScene, DSTagColor> = {
  life: 'green',
  study: 'blue',
  internship: 'themed',
  club: 'yellow',
  self_growth: 'purple',
  finance: 'yellow',
};

const TASK_QUADRANT_DS_TAG_COLORS: Record<TaskQuadrant, DSTagColor> = {
  q1: 'red',
  q2: 'blue',
  q3: 'yellow',
  q4: 'green',
  someday: 'grey',
};

export function getTaskSceneTextColor(scene?: TaskScene): string {
  if (!scene) {
    return 'var(--lm-paper-text-tertiary)';
  }
  return TASK_SCENE_TEXT_COLOR_VARS[scene] ?? 'var(--lm-paper-text-secondary)';
}

export function getTaskQuadrantTextColor(quadrant?: TaskQuadrant): string {
  if (!quadrant) {
    return 'var(--lm-paper-text-tertiary)';
  }
  return TASK_QUADRANT_TEXT_COLOR_VARS[quadrant] ?? 'var(--lm-paper-text-secondary)';
}

export function getTaskSceneDSTagColor(scene?: TaskScene): DSTagColor {
  if (!scene) return 'grey';
  return TASK_SCENE_DS_TAG_COLORS[scene] ?? 'grey';
}

export function getTaskQuadrantDSTagColor(quadrant?: TaskQuadrant): DSTagColor {
  if (!quadrant) return 'grey';
  return TASK_QUADRANT_DS_TAG_COLORS[quadrant] ?? 'grey';
}
