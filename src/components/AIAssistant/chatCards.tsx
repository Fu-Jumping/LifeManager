import { useEffect, useRef, useState } from 'react';
import type { ReflectionLetter } from '../../types';
import { DSButton, DSTag, type DSTagColor } from '../design-system';
import type { AIClarificationAnswerInput } from './useAIChatController';
import type {
  AIAssistantClarificationQuestion,
  AIClarificationState,
} from '../../types/ai';
import {
  ClarificationQuestionItem,
  type ClarificationAnswerPayload,
  type ClarificationQuestionDraft,
} from './ClarificationDock';
import {
  AICardBody,
  AICardFooter,
  AICardFrame,
  AICardHeader,
  AICardReceipt,
} from './cards/AICardFrame';

/**
 * 流内统一卡片 renderer（基于 AICardFrame + DS*）：
 * - 已退场旧 ExecutionCard（统一迁移至 CompletedActionsCard）；
 * - ClarificationCard 复用 ClarificationQuestionItem 核心逻辑（修复 STR-26 IME 'Process'）；
 * - ClarificationStaticCard 收缩为安静单行留痕凭条；
 * - ReflectionLetterSummaryCard 按钮文案统一为「在工作台查看全文」（GUARDRAILS §2.2）。
 */

export interface ClarificationCardProps {
  questions: AIAssistantClarificationQuestion[];
  busy?: boolean;
  onAnswer: (input: AIClarificationAnswerInput) => void | Promise<unknown>;
}

const EMPTY_CLARIFICATION_DRAFT: ClarificationQuestionDraft = {
  selectedOptionIds: [],
  freeformText: '',
};

const toFallbackClarificationState = (
  question: AIAssistantClarificationQuestion,
): AIClarificationState => ({
  id: question.id,
  kind: 'intent-confirm',
  question,
  relatedProposalIds: [],
  relatedCandidatePaths: [],
  status: 'pending',
  allowFreeform: true,
});

const isSuccessResult = (result: unknown): boolean => (
  result !== false
  && !(
    result
    && typeof result === 'object'
    && 'ok' in result
    && (result as { ok?: unknown }).ok === false
  )
);

/**
 * 兜底澄清卡（仅当会话状态表未命中问题时渲染）：
 * 与 ClarificationDock 共享同一 ClarificationQuestionItem 实现，杜绝两套交互与 IME 判定分裂。
 */
export const ClarificationCard = ({ questions, busy = false, onAnswer }: ClarificationCardProps) => {
  const [drafts, setDrafts] = useState<Record<string, ClarificationQuestionDraft>>({});
  const [localSubmitting, setLocalSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!busy && !localSubmitting) {
      submittingRef.current = false;
    }
  }, [busy, localSubmitting]);

  const effectiveBusy = busy || localSubmitting;
  const getDraft = (questionId: string): ClarificationQuestionDraft =>
    drafts[questionId] ?? EMPTY_CLARIFICATION_DRAFT;

  const updateDraft = (questionId: string, patch: Partial<ClarificationQuestionDraft>) => {
    setDrafts((current) => ({
      ...current,
      [questionId]: {
        ...(current[questionId] ?? EMPTY_CLARIFICATION_DRAFT),
        ...patch,
      },
    }));
  };

  const handleSubmitPayload = (
    payload: ClarificationAnswerPayload,
    state: AIClarificationState,
  ) => {
    if (effectiveBusy || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    const clearDraft = () => {
      if (!mountedRef.current) {
        return;
      }
      setDrafts((current) => ({
        ...current,
        [state.question.id]: { ...EMPTY_CLARIFICATION_DRAFT },
      }));
    };

    const forwardedPayload: AIClarificationAnswerInput = {
      questionId: payload.questionId,
      ...(payload.optionId !== undefined ? { optionId: payload.optionId } : {}),
      ...(payload.optionIds !== undefined ? { optionIds: payload.optionIds } : {}),
      ...(payload.text !== undefined ? { text: payload.text } : {}),
      ...(payload.actionKind !== undefined ? { actionKind: payload.actionKind } : {}),
    } as AIClarificationAnswerInput;

    let maybePromise: unknown;
    try {
      maybePromise = onAnswer(forwardedPayload);
    } catch {
      submittingRef.current = false;
      return;
    }

    if (maybePromise && typeof (maybePromise as Promise<unknown>).then === 'function') {
      setLocalSubmitting(true);
      const release = () => {
        submittingRef.current = false;
        if (mountedRef.current) {
          setLocalSubmitting(false);
        }
      };
      Promise.resolve(maybePromise).then(
        (result) => {
          if (isSuccessResult(result)) {
            clearDraft();
          }
          release();
        },
        () => {
          release();
        },
      );
    } else {
      if (isSuccessResult(maybePromise)) {
        clearDraft();
      }
      queueMicrotask(() => {
        submittingRef.current = false;
      });
    }
  };

  return (
    <div className="aiwb-card-stack">
      {questions.map((question) => {
        const state = toFallbackClarificationState(question);
        return (
          <AICardFrame
            key={question.id}
            state="pending"
            role="group"
            aria-label={`澄清 ${question.question}`}
          >
            <AICardHeader
              icon="message-question"
              state="pending"
              title="待确认信息"
              hideBadge
            />
            <AICardBody>
              <ClarificationQuestionItem
                state={state}
                draft={getDraft(question.id)}
                effectiveBusy={effectiveBusy}
                onDraftChange={(patch) => updateDraft(question.id, patch)}
                onSubmitPayload={handleSubmitPayload}
                testIdPrefix="ai-chat-clarification"
                showSkipButton={false}
                submitLabel="发送"
              />
            </AICardBody>
          </AICardFrame>
        );
      })}
    </div>
  );
};

/** 流内澄清静态化状态表条目：pending 提示去下方回答，answered 展示答案摘要，dismissed 标已跳过。 */
export interface ChatClarificationStatusInfo {
  status: 'pending' | 'answered' | 'dismissed';
  answerLabel?: string;
}

export type ChatClarificationStatusByQuestionId = Readonly<
  Record<string, ChatClarificationStatusInfo>
>;

export interface ClarificationStaticCardProps {
  questions: AIAssistantClarificationQuestion[];
  statusByQuestionId: ChatClarificationStatusByQuestionId;
}

/**
 * 澄清静态凭条卡：dock 是唯一回答入口，回答或跳过后收缩为单行安静留痕凭条。
 */
export const ClarificationStaticCard = ({
  questions,
  statusByQuestionId,
}: ClarificationStaticCardProps) => (
  <div className="aiwb-card-stack">
    {questions.map((question) => {
      const statusInfo = statusByQuestionId[question.id];
      const dismissed = statusInfo?.status === 'dismissed';
      const answered = statusInfo?.status === 'answered';
      const answerLabel = (statusInfo?.answerLabel ?? '').trim();

      if (answered || dismissed) {
        return (
          <AICardReceipt
            key={question.id}
            state={dismissed ? 'cancelled' : 'succeeded'}
            icon="message-question"
            role="group"
            aria-label={`澄清 ${question.question}`}
            label={
              dismissed
                ? `${question.question}`
                : answerLabel
                  ? `已回答：${answerLabel}`
                  : question.question
            }
            badgeLabel={dismissed ? '已跳过' : '已回答'}
            badgeColor={dismissed ? 'grey' : 'green'}
          />
        );
      }

      return (
        <AICardReceipt
          key={question.id}
          state="pending"
          icon="message-question"
          role="group"
          aria-label={`澄清 ${question.question}`}
          label={question.question}
          meta="请在下方卡片中回答"
          badgeLabel="待回答"
          badgeColor="themed"
        />
      );
    })}
  </div>
);

const REFLECTION_ACTION_STATUS_META: Record<string, { label: string; color: DSTagColor }> = {
  suggested: { label: '待确认', color: 'yellow' },
  confirmed: { label: '已写入任务', color: 'green' },
  rewritten: { label: '已改写写入', color: 'blue' },
  rejected: { label: '本周先不做', color: 'grey' },
};

export interface ReflectionLetterSummaryCardProps {
  letter: ReflectionLetter;
  onInspect: (letterId: string) => void;
}

export const ReflectionLetterSummaryCard = ({
  letter,
  onInspect,
}: ReflectionLetterSummaryCardProps) => {
  const hasClueLevel = letter.observations.some(
    (observation) => observation.dataStatus !== 'sufficient',
  );
  const suggestedAction = letter.suggestedAction;
  const actionStatus = suggestedAction?.status;
  const actionStatusMeta = actionStatus
    ? (REFLECTION_ACTION_STATUS_META[actionStatus] ?? { label: actionStatus, color: 'grey' as DSTagColor })
    : null;
  const displayActionTitle =
    actionStatus === 'rewritten' && suggestedAction?.rewrittenTitle
      ? suggestedAction.rewrittenTitle
      : suggestedAction?.title;

  return (
    <AICardFrame
      state="succeeded"
      role="region"
      aria-label="本周复盘"
      testId={`ai-chat-reflection-letter-${letter.id}`}
    >
      <AICardHeader
        icon="lightbulb"
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            <span>本周复盘</span>
            {hasClueLevel ? (
              <DSTag color="yellow" size="sm">
                数据有限 · 线索
              </DSTag>
            ) : null}
          </span>
        }
        subtitle={`${letter.weekStart} 至 ${letter.weekEnd}${letter.providerModel ? ` · 由 ${letter.providerModel} 生成` : ''}`}
        hideBadge
        extra={
          actionStatusMeta ? (
            <DSTag
              color={actionStatusMeta.color}
              size="sm"
              data-testid={`ai-chat-reflection-status-${letter.id}`}
            >
              {actionStatusMeta.label}
            </DSTag>
          ) : null
        }
      />
      <AICardBody dense>
        {displayActionTitle ? (
          <p
            className="ai-card-frame__subtitle"
            style={{ minWidth: 0, overflowWrap: 'anywhere' }}
            data-testid={`ai-chat-reflection-action-${letter.id}`}
          >
            {`建议行动：${displayActionTitle}`}
          </p>
        ) : null}
        <p className="ai-card-frame__subtitle">
          复盘内容仅保存在你的本机设备中，不会上传到云端。
        </p>
      </AICardBody>
      <AICardFooter
        primary={
          <DSButton
            size="sm"
            intent="solid"
            mode="outlined"
            icon="file-text"
            aria-label="在工作台查看全文"
            onClick={() => onInspect(letter.id)}
          >
            在工作台查看全文
          </DSButton>
        }
      />
    </AICardFrame>
  );
};
