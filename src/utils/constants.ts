import { Tag } from 'antd';

export type TaskScene = 'study' | 'internship' | 'life' | 'club' | 'self_growth' | 'finance';
export type TaskQuadrant = 'q1' | 'q2' | 'q3' | 'q4' | 'someday';
export type TaskStatus = 'todo' | 'blocked' | 'in_review' | 'completed';

export const TASK_SCENES: { [key in TaskScene]: { label: string; color: string; emoji: string } } = {
  'study': { label: '学业/课程', color: 'blue', emoji: '🎓' },
  'internship': { label: '实习/项目', color: 'geekblue', emoji: '💻' },
  'life': { label: '个人生活', color: 'green', emoji: '🏠' },
  'club': { label: '社团/活动', color: 'orange', emoji: '⚽' },
  'self_growth': { label: '自我提升', color: 'purple', emoji: '📚' },
  'finance': { label: '财务管理', color: 'gold', emoji: '💰' }
};

export const TASK_QUADRANTS: { [key in TaskQuadrant]: { label: string; color: string; emoji: string; desc: string } } = {
  'q1': { label: '紧急重要', color: '#ff4d4f', emoji: '🔥', desc: '必须立刻做的事' },
  'q2': { label: '重要不紧急', color: '#4096ff', emoji: '📅', desc: '长期规划、按部就班的事' },
  'q3': { label: '紧急不重要', color: '#faad14', emoji: '⚡', desc: '琐事、干扰项' },
  'q4': { label: '不紧急不重要', color: '#52c41a', emoji: '☕', desc: '消遣、娱乐' },
  'someday': { label: '待定/搁置', color: '#d9d9d9', emoji: '⏳', desc: '暂时不想做，但记录下来的想法' }
};

export const TASK_STATUSES: { [key in TaskStatus]: { label: string; color: string; emoji: string } } = {
  'todo': { label: '待办', color: 'default', emoji: '📝' },
  'blocked': { label: '阻塞/等待', color: 'warning', emoji: '🚧' },
  'in_review': { label: '待审核/复习', color: 'processing', emoji: '👀' },
  'completed': { label: '已完成', color: 'success', emoji: '✅' }
};

export const getSceneLabel = (key?: TaskScene) => key ? TASK_SCENES[key]?.label : '未分类';
export const getQuadrantLabel = (key?: TaskQuadrant) => key ? TASK_QUADRANTS[key]?.label : '未分类';
export const getStatusLabel = (key?: TaskStatus) => key ? TASK_STATUSES[key]?.label : '未知状态';
