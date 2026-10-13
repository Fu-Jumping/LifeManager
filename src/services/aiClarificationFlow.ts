import type {
  AIActionProposal,
  AIClarificationKind,
  AIClarificationState,
  AIAssistantClarificationQuestion,
  AIAssistantParsePayload,
} from '../types/ai';

export interface BuildAIClarificationStatesInput {
  payload?: AIAssistantParsePayload | null;
  proposals?: AIActionProposal[];
}

export interface AnswerAIClarificationStateInput {
  state: AIClarificationState | undefined;
  selectedOptionIds?: string[];
  freeformAnswer?: string;
  answeredAt: string;
  payload?: AIAssistantParsePayload;
  proposals?: AIActionProposal[];
}

export interface AnswerAIClarificationStateResult {
  state: AIClarificationState;
  payload?: AIAssistantParsePayload;
  proposals?: AIActionProposal[];
}

const createState = (
  kind: AIClarificationKind,
  question: AIAssistantClarificationQuestion,
  extras: Pick<
    AIClarificationState,
    'relatedProposalIds' | 'relatedCandidatePaths'
  > & {
    allowFreeform?: boolean;
  },
): AIClarificationState => ({
  id: `clarification-${kind}-${question.id}`,
  kind,
  question,
  relatedProposalIds: extras.relatedProposalIds,
  relatedCandidatePaths: extras.relatedCandidatePaths,
  status: 'pending',
  allowFreeform: extras.allowFreeform ?? true,
});

const isRiskyProposal = (proposal: AIActionProposal): boolean => {
  const normalizedToolName = proposal.toolName.toLowerCase().replace(/[-_.\s]/g, '');
  return proposal.riskLevel === 'blocked'
    || proposal.riskLevel === 'high'
    || proposal.executionMode === 'blocked'
    || normalizedToolName.includes('delete')
    || normalizedToolName.includes('bulk')
    || normalizedToolName.includes('settings');
};

const buildTargetChoiceState = (
  proposal: AIActionProposal,
): AIClarificationState | null => {
  if (proposal.targetRefs.length <= 1) {
    return null;
  }

  return createState(
    'target-choice',
    {
      id: proposal.id,
      question: '你想操作哪一条记录？',
      selectionMode: 'single',
      options: proposal.targetRefs.map((ref) => ({
        id: `target-${ref.sourceId}`,
        label: ref.label,
        contextAppend: ref.sourceId,
      })),
    },
    {
      relatedProposalIds: [proposal.id],
      relatedCandidatePaths: [],
      allowFreeform: true,
    },
  );
};

const buildRiskConfirmState = (
  proposal: AIActionProposal,
): AIClarificationState | null => {
  if (!isRiskyProposal(proposal)) {
    return null;
  }

  return createState(
    'risk-confirm',
    {
      id: proposal.id,
      question: '这个操作风险较高，我不会直接执行。你想怎么处理？',
      selectionMode: 'single',
      options: [
        {
          id: 'reject',
          label: '取消操作',
          contextAppend: 'reject',
        },
        {
          id: 'explain',
          label: '解释风险',
          contextAppend: 'explain',
        },
      ],
    },
    {
      relatedProposalIds: [proposal.id],
      relatedCandidatePaths: [],
      allowFreeform: true,
    },
  );
};

const buildSleepDateMissingState = (
  payload: AIAssistantParsePayload,
): AIClarificationState | null => {
  if (!payload.sleepCandidate || payload.sleepCandidate.date) {
    return null;
  }

  return createState(
    'field-missing',
    {
      id: 'sleepCandidate.date',
      question: '这条睡眠记录要记到哪一天？',
      selectionMode: 'single',
      options: [
        {
          id: 'use-active-date',
          label: '使用当前日期',
          contextAppend: 'use-active-date',
        },
        {
          id: 'enter-date',
          label: '我补充日期',
          contextAppend: 'enter-date',
        },
      ],
    },
    {
      relatedProposalIds: [],
      relatedCandidatePaths: ['sleepCandidate.date'],
      allowFreeform: true,
    },
  );
};

const buildIntentConfirmState = (
  payload: AIAssistantParsePayload,
): AIClarificationState | null => {
  const hasTaskCandidate = payload.tasks.length > 0;
  const hasDailyAppend = Boolean(payload.dailySummaryDraft?.appendText.trim());

  if (!hasTaskCandidate || !hasDailyAppend) {
    return null;
  }

  return createState(
    'intent-confirm',
    {
      id: 'capture-vs-task',
      question: '这段内容更像要创建任务，还是追加到今日总结？',
      selectionMode: 'single',
      options: [
        {
          id: 'create-task',
          label: '创建任务',
          contextAppend: 'create-task',
        },
        {
          id: 'append-record',
          label: '追加记录',
          contextAppend: 'append-record',
        },
      ],
    },
    {
      relatedProposalIds: [],
      relatedCandidatePaths: ['tasks', 'dailySummaryDraft'],
      allowFreeform: true,
    },
  );
};

export const buildAIClarificationStates = (
  input: BuildAIClarificationStatesInput,
): AIClarificationState[] => {
  const states: AIClarificationState[] = [];

  for (const proposal of input.proposals ?? []) {
    const riskState = buildRiskConfirmState(proposal);
    if (riskState) {
      states.push(riskState);
      continue;
    }

    const targetState = buildTargetChoiceState(proposal);
    if (targetState) {
      states.push(targetState);
    }
  }

  if (input.payload) {
    const fieldState = buildSleepDateMissingState(input.payload);
    if (fieldState) {
      states.push(fieldState);
    }

    const intentState = buildIntentConfirmState(input.payload);
    if (intentState) {
      states.push(intentState);
    }
  }

  return states;
};

/**
 * capture 解析澄清升格为澄清状态：与动作提案澄清同模型、同出口。
 * 每个问题一个 pending state，回答语义仍由页面 ClarificationCard 统一承载。
 */
export const buildParseClarificationStates = (
  questions: AIAssistantClarificationQuestion[],
): AIClarificationState[] => questions.map((question) => createState('field-missing', question, {
  relatedProposalIds: [],
  relatedCandidatePaths: [],
  allowFreeform: true,
}));

export const answerAIClarificationState = (
  input: AnswerAIClarificationStateInput,
): AnswerAIClarificationStateResult => {
  if (!input.state) {
    throw new Error('Clarification state is required');
  }

  return {
    state: {
      ...input.state,
      status: 'answered',
      selectedOptionIds: input.selectedOptionIds,
      freeformAnswer: input.freeformAnswer,
      answeredAt: input.answeredAt,
    },
    payload: input.payload,
    proposals: input.proposals,
  };
};
