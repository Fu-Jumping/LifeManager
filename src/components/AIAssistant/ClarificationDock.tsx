import { useEffect, useRef, useState } from 'react';
import { DSButton, DSInput, DSTag } from '../design-system';
import type { AIClarificationState } from '../../types/ai';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import { AICardBody, AICardFrame, AICardHeader } from './cards/AICardFrame';
import type { AIClarificationAnswerInput } from './useAIChatController';
import './aiAssistantClarificationDock.css';

export type ClarificationActionKind = 'send' | 'focus-input' | 'cancel-local';

export type ClarificationAnswerPayload = AIClarificationAnswerInput & {
  actionKind?: ClarificationActionKind;
};

const readOptionActionKind = (option: unknown): ClarificationActionKind | undefined => {
  if (!option || typeof option !== 'object') {
    return undefined;
  }
  const value = (option as { actionKind?: unknown }).actionKind;
  if (value === 'send' || value === 'focus-input' || value === 'cancel-local') {
    return value;
  }
  return undefined;
};

/**
 * 输入框上方提问卡片（澄清 dock）——统一基于 AICardFrame + DS*：
 * - 严格遵循 allowFreeform === false 时隐藏自由输入框（AI-UX-005）；
 * - 提供纯本地「跳过」按钮（触发 onSkip 或传 actionKind: 'cancel-local'，不调大模型）；
 * - 无补充文字时单选选项点击即直接提交（若有补充文字则先选中便于合并提交）；
 * - 多题独立展示草稿与跳过入口；
 * - 统一使用 isImeComposingEvent 防中文拼音组合态误提交（STR-26）；
 * - 仅内层 .aiwb-dock__list 单层内滚（AI-UX-011）。
 */

export interface ClarificationDockProps {
  /** 待回答澄清状态（只传 pending，answered/dismissed 由流内静态卡呈现）。 */
  states: AIClarificationState[];
  onAnswer: (input: AIClarificationAnswerInput) => void | Promise<unknown>;
  /** 可选：纯本地跳过单题澄清回调（未传时通过 onAnswer 附带 actionKind: 'cancel-local' 通知上层）。 */
  onSkip?: (state: AIClarificationState) => void | Promise<unknown>;
  /** busy 时禁用提交：选项/草稿仍可勾选起草。 */
  busy?: boolean;
  /** 底部输入区弹层展开时自动收折为单行紧凑摘要，避免视觉遮挡。 */
  compact?: boolean;
  /** 点击紧凑态「展开」按钮回调，通知上层收起底部弹层。 */
  onRequestExpand?: () => void;
}

/** 单题本地草稿：选项选择与自由文本互不覆盖。 */
export interface ClarificationQuestionDraft {
  selectedOptionIds: string[];
  freeformText: string;
}

const EMPTY_DRAFT: ClarificationQuestionDraft = {
  selectedOptionIds: [],
  freeformText: '',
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

export interface ClarificationQuestionItemProps {
  state: AIClarificationState;
  draft: ClarificationQuestionDraft;
  effectiveBusy: boolean;
  onDraftChange: (patch: Partial<ClarificationQuestionDraft>) => void;
  onSubmitPayload: (payload: ClarificationAnswerPayload, state: AIClarificationState) => void;
  onSkipState?: (state: AIClarificationState) => void;
  /** 可选覆盖 testId，供流内回退卡复用同一逻辑而不撞 dock 查询。 */
  testIdPrefix?: 'ai-chat-dock' | 'ai-chat-clarification';
  /** 是否允许渲染纯本地「跳过」按钮（默认 true）。 */
  showSkipButton?: boolean;
  /** 无自由输入且多选时，在按钮上展示已选数量。 */
  submitLabel?: string;
}

/** 可复用的单题澄清视图（供 ClarificationDock 与流内回退 ClarificationCard 共享同一逻辑）。 */
export const ClarificationQuestionItem = ({
  state,
  draft,
  effectiveBusy,
  onDraftChange,
  onSubmitPayload,
  onSkipState,
  testIdPrefix = 'ai-chat-dock',
  showSkipButton = true,
  submitLabel = '提交回答',
}: ClarificationQuestionItemProps) => {
  const isComposingRef = useRef(false);
  const isMultiple = state.question.selectionMode === 'multiple';
  const allowFreeform = state.allowFreeform !== false;

  useEffect(() => {
    if (effectiveBusy) {
      isComposingRef.current = false;
    }
  }, [effectiveBusy]);

  const trimmedFreeform = draft.freeformText.trim();
  const canSubmit = !effectiveBusy && (
    draft.selectedOptionIds.length > 0
    || (allowFreeform && trimmedFreeform.length > 0)
  );

  const submitCurrentDraft = () => {
    if (!canSubmit) {
      return;
    }
    const freeformText = allowFreeform ? trimmedFreeform : '';
    const selectedLabels = draft.selectedOptionIds
      .map((optionId) => state.question.options.find((option) => option.id === optionId)?.label?.trim())
      .filter((label): label is string => Boolean(label));

    if (freeformText && selectedLabels.length > 0) {
      onSubmitPayload(
        {
          questionId: state.question.id,
          stateId: state.id,
          optionIds: [...draft.selectedOptionIds],
          text: `${selectedLabels.join('、')}（补充：${freeformText}）`,
        },
        state,
      );
      return;
    }
    if (freeformText) {
      onSubmitPayload(
        { questionId: state.question.id, stateId: state.id, text: freeformText },
        state,
      );
      return;
    }
    if (isMultiple && selectedLabels.length > 0) {
      onSubmitPayload(
        {
          questionId: state.question.id,
          stateId: state.id,
          optionIds: [...draft.selectedOptionIds],
          text: selectedLabels.join('、'),
        },
        state,
      );
      return;
    }
    if (draft.selectedOptionIds.length === 1) {
      onSubmitPayload(
        {
          questionId: state.question.id,
          stateId: state.id,
          optionId: draft.selectedOptionIds[0],
        },
        state,
      );
    }
  };

  const handleOptionClick = (option: AIClarificationState['question']['options'][number]) => {
    const actionKind = readOptionActionKind(option);
    if (actionKind === 'cancel-local') {
      if (effectiveBusy) {
        return;
      }
      if (onSkipState) {
        onSkipState(state);
      } else {
        onSubmitPayload(
          {
            questionId: state.question.id,
            stateId: state.id,
            optionId: option.id,
            actionKind: 'cancel-local',
          },
          state,
        );
      }
      return;
    }
    if (actionKind === 'focus-input') {
      if (effectiveBusy) {
        return;
      }
      onSubmitPayload(
        {
          questionId: state.question.id,
          stateId: state.id,
          optionId: option.id,
          actionKind: 'focus-input',
        },
        state,
      );
      return;
    }

    if (isMultiple) {
      const current = draft.selectedOptionIds;
      onDraftChange({
        selectedOptionIds: current.includes(option.id)
          ? current.filter((id) => id !== option.id)
          : [...current, option.id],
      });
      return;
    }

    // single：若用户已先填写补充文字，点选仅切换高亮以便合并提交；否则直接提交减少一次多余点击（AI-UX-005）。
    if (allowFreeform && trimmedFreeform.length > 0) {
      onDraftChange({
        selectedOptionIds: draft.selectedOptionIds[0] === option.id ? [] : [option.id],
      });
      return;
    }

    if (effectiveBusy) {
      onDraftChange({
        selectedOptionIds: draft.selectedOptionIds[0] === option.id ? [] : [option.id],
      });
      return;
    }

    onSubmitPayload(
      {
        questionId: state.question.id,
        stateId: state.id,
        optionId: option.id,
        ...(actionKind ? { actionKind } : {}),
      },
      state,
    );
  };

  const handleSkipClick = () => {
    if (effectiveBusy) {
      return;
    }
    if (onSkipState) {
      onSkipState(state);
      return;
    }
    onSubmitPayload(
      {
        questionId: state.question.id,
        stateId: state.id,
        actionKind: 'cancel-local',
        text: '',
      },
      state,
    );
  };

  const resolvedSubmitLabel =
    isMultiple && draft.selectedOptionIds.length > 0 && !trimmedFreeform
      ? `${submitLabel}（${draft.selectedOptionIds.length}）`
      : submitLabel;

  return (
    <div
      className="aiwb-dock__question"
      data-testid={`${testIdPrefix}-question`}
      data-question-id={state.question.id}
    >
      <div className="aiwb-dock__qhead">
        <p className="aiwb-dock__qtext">{state.question.question}</p>
        {showSkipButton ? (
          <DSButton
            size="sm"
            intent="solid"
            mode="secondary"
            icon="close"
            data-testid={`${testIdPrefix}-skip`}
            aria-label={`跳过 ${state.question.question}`}
            disabled={effectiveBusy}
            onClick={handleSkipClick}
          >
            跳过
          </DSButton>
        ) : null}
      </div>

      {state.question.options.length > 0 ? (
        <div className="aiwb-dock__chips">
          {state.question.options.map((option) => {
            const selected = draft.selectedOptionIds.includes(option.id);
            const actionKind = readOptionActionKind(option);
            const isLocalActionChip = actionKind === 'cancel-local' || actionKind === 'focus-input';
            const chipDisabled = effectiveBusy && isLocalActionChip;
            return (
              <DSButton
                key={option.id}
                size="sm"
                shape="rounded"
                intent={selected ? 'themed' : 'solid'}
                mode={selected ? 'secondary' : 'outlined'}
                className="aiwb-dock__chip"
                disabled={chipDisabled}
                title={chipDisabled ? '回复生成中，请稍后再操作' : undefined}
                aria-pressed={isMultiple || (allowFreeform && trimmedFreeform.length > 0) || effectiveBusy ? selected : undefined}
                data-testid={`${testIdPrefix}-option`}
                data-option-id={option.id}
                data-selected={selected ? 'true' : 'false'}
                data-action-kind={actionKind}
                onClick={() => handleOptionClick(option)}
              >
                {option.label}
              </DSButton>
            );
          })}
        </div>
      ) : null}

      {allowFreeform ? (
        <form
          className="aiwb-dock__freeform"
          onSubmit={(event) => {
            event.preventDefault();
            if (effectiveBusy || isComposingRef.current || !canSubmit) {
              return;
            }
            submitCurrentDraft();
          }}
        >
          <div className="aiwb-dock__input-wrap">
            <DSInput
              size="sm"
              data-testid={`${testIdPrefix}-freeform`}
              placeholder="或直接补充说明…"
              aria-label={`补充回答 ${state.question.question}`}
              value={draft.freeformText}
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
              onChange={(event) => onDraftChange({
                freeformText: event.target.value,
              })}
              onKeyDown={(event) => {
                if (isImeComposingEvent(event) || isComposingRef.current) {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                  }
                  return;
                }
                if (event.repeat || event.key !== 'Enter') {
                  return;
                }
                if (!canSubmit) {
                  return;
                }
                event.preventDefault();
                submitCurrentDraft();
              }}
            />
          </div>
          <div className="aiwb-dock__actions">
            <DSButton
              size="sm"
              intent="themed"
              mode="primary"
              icon="send"
              aria-label={`提交回答 ${state.question.question}`}
              data-testid={`${testIdPrefix}-submit`}
              disabled={!canSubmit}
              onClick={submitCurrentDraft}
            >
              {resolvedSubmitLabel}
            </DSButton>
          </div>
        </form>
      ) : isMultiple ? (
        <div className="aiwb-dock__actions aiwb-dock__actions--standalone">
          <DSButton
            size="sm"
            intent="themed"
            mode="primary"
            icon="check"
            aria-label={`提交回答 ${state.question.question}`}
            data-testid={`${testIdPrefix}-submit`}
            disabled={!canSubmit}
            onClick={submitCurrentDraft}
          >
            {resolvedSubmitLabel}
          </DSButton>
        </div>
      ) : null}
    </div>
  );
};

export const ClarificationDock = ({
  states,
  onAnswer,
  onSkip,
  busy = false,
  compact = false,
  onRequestExpand,
}: ClarificationDockProps) => {
  // 草稿 key 用 state.id：同题新一轮澄清不应继承旧轮草稿。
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
    const activeIds = new Set(states.map((state) => state.id));
    setDrafts((current) => {
      const keys = Object.keys(current);
      if (keys.every((key) => activeIds.has(key))) {
        return current;
      }
      const next: Record<string, ClarificationQuestionDraft> = {};
      for (const key of keys) {
        if (activeIds.has(key)) {
          next[key] = current[key];
        }
      }
      return next;
    });
    if (!busy && !localSubmitting) {
      submittingRef.current = false;
    }
  }, [busy, localSubmitting, states]);

  const effectiveBusy = busy || localSubmitting;
  const getDraft = (stateId: string): ClarificationQuestionDraft => drafts[stateId] ?? EMPTY_DRAFT;

  const updateDraft = (stateId: string, patch: Partial<ClarificationQuestionDraft>) => {
    setDrafts((current) => ({
      ...current,
      [stateId]: {
        ...(current[stateId] ?? EMPTY_DRAFT),
        ...patch,
      },
    }));
  };

  const dispatchWithGuard = (
    state: AIClarificationState,
    invoker: () => unknown,
  ) => {
    if (effectiveBusy || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    const clearSubmittedDraft = () => {
      if (!mountedRef.current) {
        return;
      }
      setDrafts((current) => ({
        ...current,
        [state.id]: { ...EMPTY_DRAFT },
      }));
    };

    let maybePromise: unknown;
    try {
      maybePromise = invoker();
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
            clearSubmittedDraft();
          }
          release();
        },
        () => {
          release();
        },
      );
    } else {
      if (isSuccessResult(maybePromise)) {
        clearSubmittedDraft();
      }
      queueMicrotask(() => {
        submittingRef.current = false;
      });
    }
  };

  const handleSubmitPayload = (
    payload: ClarificationAnswerPayload,
    state: AIClarificationState,
  ) => {
    dispatchWithGuard(state, () => onAnswer(payload as AIClarificationAnswerInput));
  };

  const handleSkipState = (state: AIClarificationState) => {
    dispatchWithGuard(state, () => {
      if (onSkip) {
        return onSkip(state);
      }
      const skipPayload: ClarificationAnswerPayload = {
        questionId: state.question.id,
        stateId: state.id,
        actionKind: 'cancel-local',
        text: '',
      };
      return onAnswer(skipPayload as AIClarificationAnswerInput);
    });
  };

  if (compact) {
    return (
      <AICardFrame
        state="pending"
        variant="embedded"
        className="aiwb-dock aiwb-dock--compact"
        role="region"
        aria-label="待回答澄清"
        testId="ai-chat-clarification-dock"
        data-compact="true"
        data-busy={effectiveBusy || undefined}
      >
        <div className="aiwb-dock__head--compact">
          <p className="aiwb-dock__title">AI 需要你的确认</p>
          <DSTag color="themed" size="sm" aria-label={`待回答 ${states.length} 条`}>
            {`${states.length} 条待回答`}
          </DSTag>
          {onRequestExpand ? (
            <div className="aiwb-dock__expand-wrap">
              <DSButton
                size="sm"
                intent="solid"
                mode="outlined"
                icon="chevron-up"
                data-testid="ai-chat-dock-expand"
                onClick={onRequestExpand}
              >
                展开
              </DSButton>
            </div>
          ) : null}
        </div>
      </AICardFrame>
    );
  }

  return (
    <AICardFrame
      state="pending"
      variant="default"
      className="aiwb-dock"
      role="region"
      aria-label="待回答澄清"
      testId="ai-chat-clarification-dock"
      data-busy={effectiveBusy || undefined}
    >
      <AICardHeader
        icon="message-question"
        state="pending"
        title="AI 需要你的确认"
        badgeLabel={`${states.length} 条待回答`}
        badgeColor="themed"
      />
      <AICardBody className="aiwb-dock__list aiwb-scroll">
        {states.map((state) => (
          <ClarificationQuestionItem
            key={state.id}
            state={state}
            draft={getDraft(state.id)}
            effectiveBusy={effectiveBusy}
            onDraftChange={(patch) => updateDraft(state.id, patch)}
            onSubmitPayload={handleSubmitPayload}
            onSkipState={handleSkipState}
            testIdPrefix="ai-chat-dock"
          />
        ))}
      </AICardBody>
    </AICardFrame>
  );
};
