import type { AIReplyLength } from '../../types/ai';

export interface ReplyLengthOption {
  value: AIReplyLength;
  label: string;
  description: string;
}

/** 回复篇幅与风格固定三档：默认 detailed（分块小标题 + 正文分点 + 总结）。 */
export const REPLY_LENGTH_OPTIONS: ReplyLengthOption[] = [
  {
    value: 'detailed',
    label: '详尽',
    description: '分块小标题 + 正文分点 + 总结（默认）',
  },
  {
    value: 'balanced',
    label: '中等',
    description: '1～2 段流畅正文配少量关键要点',
  },
  {
    value: 'concise',
    label: '简洁',
    description: '2～4 句自然口语直达重点',
  },
];
