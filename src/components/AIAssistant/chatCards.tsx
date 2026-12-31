import { useEffect, useRef, useState } from 'react';
import type { ReflectionLetter } from '../../types';
import { DSTag, type DSTagColor } from '../design-system';
import type { AIClarificationAnswerInput } from './useAIChatController';
import type {
  AIActionExecution,
  AIAssistantClarificationQuestion,
} from '../../types/ai';
import {
  redactSensitiveText,
  toUserFriendlyErrorMessage,
} from '../../shared/ai/userFacingCopy';
import {
  CheckIcon,
  LightbulbIcon,
  MessageQuestionIcon,
} from './aiWorkbenchIcons';

/**
 * 流内卡片 renderer（规格 AREA-07/08/09/10）：只消费结构化 block/proposal/evidence 数据并回调交互，
 * 完整字段编辑、完整 before/after 与依据一律进右侧详情栏（信息分层硬约束）。
 */

export interface ClarificationCardProps {
  questions: AIAssistantClarificationQuestion[];
  busy?: boolean;
  onAnswer: (input: AIClarificationAnswerInput) => void | Promise<unknown>;
}

interface ClarificationCardDraft {
  selectedOptionIds: string[];
  freeformText: string;
}

const EMPTY_CLARIFICATION_DRAFT: ClarificationCardDraft = {
  selectedOptionIds: [],
  freeformText: '',
};

export const ClarificationCard = ({ questions, busy = false, onAnswer }: ClarificationCardProps) => {
  const [drafts, setDrafts] = useState<Record<string, ClarificationCardDraft>>({});
  const [localSubmitting, setLocalSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const isComposingRef = useRef(false);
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
    if (busy || localSubmitting) {
      isComposingRef.current = false;
    }
  }, [busy, localSubmitting]);

  const effectiveBusy = busy || localSubmitting;
  const getDraft = (questionId: string): ClarificationCardDraft =>
    drafts[questionId] ?? EMPTY_CLARIFICATION_DRAFT;

  const updateDraft = (questionId: string, patch: Partial<ClarificationCardDraft>) => {
    setDrafts((current) => ({
      ...current,
      [questionId]: {
        ...(current[questionId] ?? EMPTY_CLARIFICATION_DRAFT),
        ...patch,
      },
    }));
  };

  const dispatchAnswer = (payload: AIClarificationAnswerInput, clearQuestionId?: string) => {
    if (effectiveBusy || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    const clearDraft = () => {
      if (!clearQuestionId || !mountedRef.current) {
        return;
      }
      setDrafts((current) => ({
        ...current,
        [clearQuestionId]: { ...EMPTY_CLARIFICATION_DRAFT },
      }));
    };
    const isSuccessResult = (result: unknown): boolean => (
      result !== false
      && !(
        result
        && typeof result === 'object'
        && 'ok' in result
        && (result as { ok?: unknown }).ok === false
      )
    );

    let maybePromise: unknown;
    try {
      maybePromise = onAnswer(payload);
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

  const submitQuestionDraft = (question: AIAssistantClarificationQuestion) => {
    const draft = getDraft(question.id);
    const freeformText = draft.freeformText.trim();
    const selectedLabels = draft.selectedOptionIds
      .map((optionId) => question.options.find((option) => option.id === optionId)?.label?.trim())
      .filter((label): label is string => Boolean(label));

    if (freeformText && selectedLabels.length > 0) {
      dispatchAnswer(
        {
          questionId: question.id,
          optionIds: [...draft.selectedOptionIds],
          text: `${selectedLabels.join('、')}（补充：${freeformText}）`,
        },
        question.id,
      );
      return;
    }
    if (freeformText) {
      dispatchAnswer({ questionId: question.id, text: freeformText }, question.id);
      return;
    }
    if (question.selectionMode === 'multiple' && selectedLabels.length > 0) {
      dispatchAnswer(
        {
          questionId: question.id,
          optionIds: [...draft.selectedOptionIds],
          text: selectedLabels.join('、'),
        },
        question.id,
      );
    }
  };

  return (
    <div className="aiwb-card-stack">
      {questions.map((question) => {
        const isMultiple = question.selectionMode === 'multiple';
        const draft = getDraft(question.id);
        const canSubmit =
          !effectiveBusy
          && (Boolean(draft.freeformText.trim()) || (isMultiple && draft.selectedOptionIds.length > 0));
        return (
          <section
            key={question.id}
            className="aiwb-card"
            role="group"
            aria-label={`澄清 ${question.question}`}
          >
            <div className="aiwb-card__main">
              <span className="aiwb-card__icon">
                <MessageQuestionIcon size={16} strokeWidth={2.1} />
              </span>
              <div className="aiwb-card__spacer">
                <p className="aiwb-question">{question.question}</p>
              </div>
            </div>
            <div className="aiwb-card__body">
              <div className="aiwb-chiplist">
                {question.options.map((option) => {
                  const selected = draft.selectedOptionIds.includes(option.id);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      className={`aiwb-chip${selected ? ' aiwb-chip--selected' : ''}`}
                      aria-pressed={isMultiple ? selected : undefined}
                      disabled={effectiveBusy}
                      onClick={() => {
                        if (effectiveBusy || submittingRef.current) return;
                        if (isMultiple) {
                          updateDraft(question.id, {
                            selectedOptionIds: selected
                              ? draft.selectedOptionIds.filter((id) => id !== option.id)
                              : [...draft.selectedOptionIds, option.id],
                          });
                          return;
                        }
                        dispatchAnswer({ questionId: question.id, optionId: option.id }, question.id);
                      }}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <form
                className="aiwb-freeform"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (effectiveBusy || submittingRef.current || isComposingRef.current) return;
                  submitQuestionDraft(question);
                }}
              >
                <input
                  name="freeform"
                  value={draft.freeformText}
                  placeholder="或直接补充说明…"
                  aria-label={`补充回答 ${question.question}`}
                  disabled={effectiveBusy}
                  onCompositionStart={() => {
                    isComposingRef.current = true;
                  }}
                  onCompositionEnd={() => {
                    isComposingRef.current = false;
                  }}
                  onBlur={() => {
                    isComposingRef.current = false;
                  }}
                  onChange={(event) => {
                    updateDraft(question.id, { freeformText: event.target.value });
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter'
                      && (event.nativeEvent.isComposing || event.keyCode === 229 || isComposingRef.current)
                    ) {
                      event.preventDefault();
                    }
                  }}
                />
                <button
                  type="button"
                  className="aiwb-btn aiwb-btn--soft"
                  aria-label="提交补充"
                  disabled={!canSubmit}
                  onClick={() => {
                    if (!canSubmit || submittingRef.current) return;
                    submitQuestionDraft(question);
                  }}
                >
                  {isMultiple && draft.selectedOptionIds.length > 0 && !draft.freeformText.trim()
                    ? `确认（${draft.selectedOptionIds.length}）`
                    : '发送'}
                </button>
              </form>
            </div>
          </section>
        );
      })}
    </div>
  );
};

export interface ExecutionCardProps {
  execution: AIActionExecution;
  undoBusy?: boolean;
  anyUndoBusy?: boolean;
  onUndo: (executionId: string) => void;
}

/** 流内澄清静态化状态表条目：pending 提示去下方回答，answered 展示答案摘要。 */
export interface ChatClarificationStatusInfo {
  status: 'pending' | 'answered';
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
 * 澄清静态卡：与 ClarificationCard 同构但不可交互——dock 是唯一回答入口，
 * 回答后流内卡不再复活为可交互，避免重复回答。状态表未命中的问题按 pending 缺省提示。
 */
export const ClarificationStaticCard = ({
  questions,
  statusByQuestionId,
}: ClarificationStaticCardProps) => (
  <div className="aiwb-card-stack">
    {questions.map((question) => {
      const statusInfo = statusByQuestionId[question.id];
      const answered = statusInfo?.status === 'answered';
      const answerLabel = (statusInfo?.answerLabel ?? '').trim();
      return (
        <section
          key={question.id}
          className="aiwb-card"
          role="group"
          aria-label={`澄清 ${question.question}`}
        >
          <div className="aiwb-card__main">
            <span className="aiwb-card__icon">
              <MessageQuestionIcon size={16} strokeWidth={2.1} />
            </span>
            <div className="aiwb-card__spacer">
              <p className="aiwb-question">{question.question}</p>
            </div>
          </div>
          <div className="aiwb-card__body">
            <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal' }}>
              {answered
                ? (answerLabel ? `已回答：${answerLabel}` : '已回答')
                : '请在下方卡片中回答'}
            </p>
          </div>
        </section>
      );
    })}
  </div>
);

export const ExecutionCard = ({
  execution,
  undoBusy = false,
  anyUndoBusy = false,
  onUndo,
}: ExecutionCardProps) => {
  const undone = Boolean(execution.undoneAt);
  const failed = Boolean(execution.failureMessage);
  const undoDisabled = undoBusy || anyUndoBusy;

  return (
    <section
      className={`aiwb-card${failed ? ' aiwb-card--blocked' : ''}`}
      role="status"
      aria-label={`执行状态 ${execution.resultSummary}`}
    >
      <div className="aiwb-card__main">
        <span className="aiwb-card__icon">
          <CheckIcon size={14} strokeWidth={2.6} />
        </span>
        <div className="aiwb-card__spacer">
          <p className="aiwb-card__title">{execution.resultSummary}</p>
        </div>
        <div className="aiwb-card__actions">
          {undone ? (
            <span className="aiwb-btn aiwb-btn--tag">已撤销</span>
          ) : null}
          {!undone && execution.undoAvailable ? (
            <button
              type="button"
              className="aiwb-btn aiwb-btn--undo"
              aria-label="撤销"
              disabled={undoDisabled}
              onClick={() => {
                if (undoDisabled) return;
                onUndo(execution.id);
              }}
            >
              撤销
            </button>
          ) : null}
        </div>
      </div>
      {failed && execution.failureMessage ? (
        <div className="aiwb-card__body">
          <p className="aiwb-msg__error" role="alert">
            {toUserFriendlyErrorMessage(
              redactSensitiveText(execution.failureMessage),
              '该操作未能完成，请稍后再试。',
            )}
          </p>
        </div>
      ) : null}
    </section>
  );
};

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
    <section
      className="aiwb-card"
      role="region"
      aria-label="本周复盘"
      data-testid={`ai-chat-reflection-letter-${letter.id}`}
    >
      <div className="aiwb-card__main">
        <span className="aiwb-card__icon">
          <LightbulbIcon size={16} strokeWidth={2.1} />
        </span>
        <div className="aiwb-card__spacer">
          <p className="aiwb-card__title">
            本周复盘
            {hasClueLevel ? (
              <span className="aiwb-card__badge">数据有限 · 线索</span>
            ) : null}
          </p>
        </div>
        {actionStatusMeta ? (
          <DSTag
            color={actionStatusMeta.color}
            size="sm"
            data-testid={`ai-chat-reflection-status-${letter.id}`}
          >
            {actionStatusMeta.label}
          </DSTag>
        ) : null}
      </div>
      <div className="aiwb-card__body">
        <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal' }}>
          {`${letter.weekStart} 至 ${letter.weekEnd}`}
          {letter.providerModel ? ` · 由 ${letter.providerModel} 生成` : ''}
        </p>
        {displayActionTitle ? (
          <p
            className="aiwb-card__subtitle"
            style={{ whiteSpace: 'normal', minWidth: 0, overflowWrap: 'anywhere' }}
            data-testid={`ai-chat-reflection-action-${letter.id}`}
          >
            {`建议行动：${displayActionTitle}`}
          </p>
        ) : null}
        <div className="aiwb-card__actions aiwb-card__actions--footer">
          <button
            type="button"
            className="aiwb-btn aiwb-btn--outline"
            aria-label="在详情栏查看全文"
            onClick={() => onInspect(letter.id)}
          >
            在详情栏查看全文
          </button>
        </div>
        <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal' }}>
          复盘内容仅保存在你的本机设备中，不会上传到云端。
        </p>
      </div>
    </section>
  );
};
