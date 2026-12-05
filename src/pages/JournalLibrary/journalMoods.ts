export type JournalMood = '平静' | '充实' | '开心' | '思考' | '疲惫';

export const JOURNAL_MOODS: Array<{ key: JournalMood; color: string }> = [
  { key: '平静', color: '#2a8851' },
  { key: '充实', color: '#1688be' },
  { key: '开心', color: '#d98b16' },
  { key: '思考', color: '#7950c9' },
  { key: '疲惫', color: '#5e6c7d' },
];

export const getJournalMoodColor = (mood?: string): string => (
  JOURNAL_MOODS.find((item) => item.key === mood)?.color ?? '#5e6c7d'
);
