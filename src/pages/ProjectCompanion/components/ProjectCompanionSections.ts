export type ProjectCompanionSectionKey = 'progress' | 'habits' | 'countdowns';

export const PROJECT_COMPANION_SECTIONS: Array<{ key: ProjectCompanionSectionKey; label: string }> = [
  { key: 'progress', label: '进度项目' },
  { key: 'habits', label: '习惯打卡' },
  { key: 'countdowns', label: '重要日子' },
];
