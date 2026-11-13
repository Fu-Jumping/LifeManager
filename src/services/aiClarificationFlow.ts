import type {
  AIActionProposal,
  AIClarificationKind,
  AIClarificationState,
  AIAssistantClarificationQuestion,
  AIAssistantParsePayload,
} from '../types/ai';

export interface BuildAIClarificationStatesInput {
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

  // 2026-11-12（D11f）：payload 分支（sleep-date-missing / intent-confirm）已随
  // 旧设计下线——生产唯一调用点只传 proposals，capture 澄清改经
  // buildParseClarificationStates（每题一个 field-missing state）承担。
  // 2026-11-10 分拣探索（16 条）实证两类候选同卡并存 0 串扰，无需 intent 澄清。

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
