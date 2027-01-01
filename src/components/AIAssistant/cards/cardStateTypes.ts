import type { DSTagColor } from '../../design-system';

/**
 * AI 协同卡片统一 10 态生命周期真源。
 * 供审批卡、澄清卡、自动执行与撤销卡、导出成果卡、反思信摘要卡共享。
 */
export type AICardState =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'conflict'
  | 'superseded'
  | 'expired'
  | 'cancelled'
  | 'undone';

export const AI_CARD_STATES: readonly AICardState[] = [
  'pending',
  'running',
  'succeeded',
  'partial',
  'failed',
  'conflict',
  'superseded',
  'expired',
  'cancelled',
  'undone',
] as const;

export type AICardVisualTone =
  | 'neutral'
  | 'accent'
  | 'success'
  | 'warn'
  | 'danger'
  | 'muted';

export interface AICardStateMeta {
  state: AICardState;
  label: string;
  tagColor: DSTagColor;
  tone: AICardVisualTone;
  /** 是否属于终态（不再流转到其他进行态）。 */
  terminal: boolean;
  /** 是否默认适合收缩为单行安静留痕态。 */
  receipt: boolean;
  /** 是否仍允许主交互操作（例如刷新冲突数据、重试、撤销）。 */
  interactive: boolean;
}

export const AI_CARD_STATE_META: Readonly<Record<AICardState, AICardStateMeta>> = {
  pending: {
    state: 'pending',
    label: '待确认',
    tagColor: 'themed',
    tone: 'accent',
    terminal: false,
    receipt: false,
    interactive: true,
  },
  running: {
    state: 'running',
    label: '执行中…',
    tagColor: 'grey',
    tone: 'neutral',
    terminal: false,
    receipt: false,
    interactive: false,
  },
  succeeded: {
    state: 'succeeded',
    label: '已完成',
    tagColor: 'green',
    tone: 'success',
    terminal: true,
    receipt: true,
    interactive: true,
  },
  partial: {
    state: 'partial',
    label: '部分完成',
    tagColor: 'yellow',
    tone: 'warn',
    terminal: true,
    receipt: false,
    interactive: true,
  },
  failed: {
    state: 'failed',
    label: '未完成',
    tagColor: 'red',
    tone: 'danger',
    terminal: true,
    receipt: false,
    interactive: true,
  },
  conflict: {
    state: 'conflict',
    label: '数据已更新',
    tagColor: 'yellow',
    tone: 'warn',
    terminal: false,
    receipt: false,
    interactive: true,
  },
  superseded: {
    state: 'superseded',
    label: '已失效',
    tagColor: 'grey',
    tone: 'muted',
    terminal: true,
    receipt: true,
    interactive: false,
  },
  expired: {
    state: 'expired',
    label: '已过期',
    tagColor: 'grey',
    tone: 'muted',
    terminal: true,
    receipt: true,
    interactive: false,
  },
  cancelled: {
    state: 'cancelled',
    label: '已取消',
    tagColor: 'grey',
    tone: 'muted',
    terminal: true,
    receipt: true,
    interactive: false,
  },
  undone: {
    state: 'undone',
    label: '已撤销',
    tagColor: 'grey',
    tone: 'muted',
    terminal: true,
    receipt: true,
    interactive: false,
  },
};

export const getAICardStateMeta = (state: AICardState): AICardStateMeta =>
  AI_CARD_STATE_META[state];

export const isAICardReceiptState = (state: AICardState): boolean =>
  AI_CARD_STATE_META[state].receipt;

export const isAICardTerminalState = (state: AICardState): boolean =>
  AI_CARD_STATE_META[state].terminal;
