import type { GeneratedIconName } from '../assets/generated-icons/generatedIconManifest';

export type TaskScene = 'life' | 'study' | 'internship' | 'club' | 'self_growth' | 'finance';
export type TaskQuadrant = 'q1' | 'q2' | 'q3' | 'q4' | 'someday';
export type TaskStatus = 'todo' | 'blocked' | 'in_review' | 'completed';

export const TASK_SCENES: { [key in TaskScene]: { label: string; color: string; iconName: GeneratedIconName } } = {
  life: { label: '个人生活', color: 'green', iconName: 'task-scene-life' }, // Default (Green)
  study: { label: '学业/课程', color: 'cyan', iconName: 'task-scene-study' }, // Blue-ish
  internship: { label: '实习/项目', color: 'geekblue', iconName: 'task-scene-internship' },
  club: { label: '社团/活动', color: 'orange', iconName: 'task-scene-club' },
  self_growth: { label: '自我提升', color: 'purple', iconName: 'task-scene-self-growth' },
  finance: { label: '财务管理', color: 'gold', iconName: 'task-scene-finance' },
};

export const TASK_QUADRANTS: { [key in TaskQuadrant]: { label: string; color: string; iconName: GeneratedIconName; desc: string } } = {
  q1: { label: '紧急重要', color: '#ef4444', iconName: 'task-quadrant-q1', desc: '必须立刻做的事' }, // Red 500
  q2: { label: '重要不紧急', color: '#3b82f6', iconName: 'task-quadrant-q2', desc: '长期规划、按部就班的事' }, // Blue 500
  q3: { label: '紧急不重要', color: '#f59e0b', iconName: 'task-quadrant-q3', desc: '琐事、干扰项' }, // Amber 500
  q4: { label: '不紧急不重要', color: '#10b981', iconName: 'task-quadrant-q4', desc: '消遣、娱乐' }, // Emerald 500 (Green)
  someday: { label: '待定/搁置', color: '#d1d5db', iconName: 'task-quadrant-someday', desc: '暂时不想做，但记录下来的想法' }, // Gray 300
};

export const TASK_STATUSES: { [key in TaskStatus]: { label: string; color: string; iconName: GeneratedIconName } } = {
  todo: { label: '待办', color: 'default', iconName: 'task-status-todo' },
  blocked: { label: '阻塞/等待', color: 'warning', iconName: 'task-status-blocked' },
  in_review: { label: '待审核/复习', color: 'processing', iconName: 'task-status-in-review' },
  completed: { label: '已完成', color: 'success', iconName: 'task-status-completed' },
};

export const getSceneLabel = (key?: TaskScene) => key ? TASK_SCENES[key]?.label : '未分类';
export const getQuadrantLabel = (key?: TaskQuadrant) => key ? TASK_QUADRANTS[key]?.label : '未分类';
export const getStatusLabel = (key?: TaskStatus) => key ? TASK_STATUSES[key]?.label : '未知状态';
