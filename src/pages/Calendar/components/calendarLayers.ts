import type { Task } from '../../../types';

export type CalendarLayerKey = 'courses' | 'study' | 'work' | 'life';

export const CAL_LAYERS: Array<{ key: CalendarLayerKey; name: string; color: string }> = [
  { key: 'courses', name: '大学课程', color: '#3d6cb9' },
  { key: 'study', name: '学习', color: '#2a8851' },
  { key: 'work', name: '工作', color: '#c97a2b' },
  { key: 'life', name: '生活', color: '#5e6c7d' },
];

export const SCENE_COLOR: Record<string, string> = {
  study: '#2a8851',
  internship: '#c97a2b',
  club: '#c97a2b',
  life: '#5e6c7d',
  self_growth: '#5e6c7d',
  finance: '#5e6c7d',
};

export const layerOfTask = (task: Task): CalendarLayerKey => {
  if (task.scene === 'study') return 'study';
  if (task.scene === 'internship' || task.scene === 'club') return 'work';
  return 'life';
};

export const sceneColor = (task: Task): string => {
  if (task.color) return task.color;
  const layer = layerOfTask(task);
  if (layer === 'study') return '#2a8851';
  if (layer === 'work') return '#c97a2b';
  return '#5e6c7d';
};
