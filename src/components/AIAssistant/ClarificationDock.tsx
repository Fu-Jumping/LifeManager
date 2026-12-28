import { useEffect, useRef, useState } from 'react';
import type { AIClarificationState } from '../../types/ai';
import type { AIClarificationAnswerInput } from './useAIChatController';
import './aiAssistantClarificationDock.css';

/**
 * 输入框上方提问卡片（澄清 dock）——纯哑组件：只消费 pending 澄清状态并回调回答，
 * 状态生命周期（pending→answered、持久化、回答作为新消息重发）全部由页面驱动。
 */

export interface ClarificationDockProps {
  /** 待回答澄清状态（只传 pending，answered 由流内静态卡呈现）。 */
  states: AIClarificationState[];
  onAnswer: (input: AIClarificationAnswerInput) => void | Promise<unknown>;
  /**
   * busy 时禁用提交：回答会作为新消息发送，控制器在忙碌期会静默丢弃新消息，
   * 而回答标记已先落库——不禁用会造成「回答永久丢失」（选项/草稿仍可勾选起草）。
   */
  busy?: boolean;
  /** 底部输入区弹层展开时自动收折为单行紧凑摘要，避免视觉遮挡。 */
  compact?: boolean;
  /** 点击紧凑态「展开」按钮回调，通知上层收起底部弹层。 */
  onRequestExpand?: () => void;
}

/** 单题本地草稿：选项选择与自由文本互不覆盖。 */
interface QuestionDraft {
  selectedOptionIds: string[];
  freeformText: string;
}

const EMPTY_DRAFT: QuestionDraft = {
  selectedOptionIds: [],
  freeformText: '',
};

export const ClarificationDock = ({
  states,
  onAnswer,
  busy = false,
  compact = false,
  onRequestExpand,
}: ClarificationDockProps) => {
  // 草稿 key 用 state.id：question.id 可能跨轮重复（哈希合成 id 同题同 id），
  // 同题新一轮澄清不应继承旧轮草稿。
  const [drafts, setDrafts] = useState<Record<string, QuestionDraft>>({});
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
      const next: Record<string, QuestionDraft> = {};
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

  const getDraft = (stateId: string): QuestionDraft => drafts[stateId] ?? EMPTY_DRAFT;

  const updateDraft = (stateId: string, patch: Partial<QuestionDraft>) => {
    setDrafts((current) => ({
      ...current,
      [stateId]: {
        ...(current[stateId] ?? EMPTY_DRAFT),
        ...patch,
      },
    }));
  };

  const toggleOption = (
    state: AIClarificationState,
    optionId: string,
  ) => {
    const current = getDraft(state.id).selectedOptionIds;
    if (state.question.selectionMode === 'multiple') {
      updateDraft(state.id, {
        selectedOptionIds: current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : [...current, optionId],
      });
      return;
    }
    // single：点选高亮，可切换；再次点击同一项取消选中。
    updateDraft(state.id, {
      selectedOptionIds: current[0] === optionId ? [] : [optionId],
    });
  };

  const submitQuestion = (state: AIClarificationState) => {
    if (effectiveBusy || submittingRef.current) {
      return;
    }
    const draft = getDraft(state.id);
    const freeformText = draft.freeformText.trim();
    const selectedLabels = draft.selectedOptionIds
      .map((optionId) => state.question.options.find((option) => option.id === optionId)?.label?.trim())
      .filter((label): label is string => Boolean(label));

    // 同时勾选选项并填写补充说明时合并提交，避免静默丢弃已勾选选项。
    let payload: AIClarificationAnswerInput | null = null;
    if (freeformText && selectedLabels.length > 0) {
      payload = {
        questionId: state.question.id,
        stateId: state.id,
        optionIds: [...draft.selectedOptionIds],
        text: `${selectedLabels.join('、')}（补充：${freeformText}）`,
      };
    } else if (freeformText) {
      payload = { questionId: state.question.id, stateId: state.id, text: freeformText };
    } else if (state.question.selectionMode === 'multiple' && selectedLabels.length > 0) {
      payload = {
        questionId: state.question.id,
        stateId: state.id,
        optionIds: [...draft.selectedOptionIds],
        text: selectedLabels.join('、'),
      };
    } else if (draft.selectedOptionIds.length === 1) {
      payload = {
        questionId: state.question.id,
        stateId: state.id,
        optionId: draft.selectedOptionIds[0],
      };
    }
    if (!payload) {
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
      // 同步回调不一定会翻转 busy：在当前同步帧拦截连点后于微任务释放，避免永久死锁。
      queueMicrotask(() => {
        submittingRef.current = false;
      });
    }
  };

  if (compact) {
    return (
      <section
        className="aiwb-dock aiwb-dock--compact"
        role="region"
        aria-label="待回答澄清"
        data-testid="ai-chat-clarification-dock"
        data-compact="true"
        data-busy={effectiveBusy || undefined}
      >
        <div className="aiwb-dock__head aiwb-dock__head--compact">
          <p className="aiwb-dock__title">AI 需要你的确认</p>
          <span className="aiwb-dock__badge" aria-label={`待回答 ${states.length} 条`}>
            {`${states.length} 条待回答`}
          </span>
          {onRequestExpand ? (
            <button
              type="button"
              className="aiwb-dock__expand"
              data-testid="ai-chat-dock-expand"
              onClick={onRequestExpand}
            >
              展开
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section
      className="aiwb-dock"
      role="region"
      aria-label="待回答澄清"
      data-testid="ai-chat-clarification-dock"
      data-busy={effectiveBusy || undefined}
    >
      <div className="aiwb-dock__head">
        <p className="aiwb-dock__title">AI 需要你的确认</p>
        <span className="aiwb-dock__badge" aria-label={`待回答 ${states.length} 条`}>
          {`${states.length} 条待回答`}
        </span>
      </div>
      <div className="aiwb-dock__list">
        {states.map((state) => {
          const draft = getDraft(state.id);
          const canSubmit = !effectiveBusy && (
            draft.selectedOptionIds.length > 0
            || draft.freeformText.trim().length > 0
          );
          return (
            <div
              key={state.id}
              className="aiwb-dock__question"
              data-testid="ai-chat-dock-question"
              data-question-id={state.question.id}
            >
              <p className="aiwb-dock__qtext">{state.question.question}</p>
              {state.question.options.length > 0 ? (
                <div className="aiwb-dock__chips">
                  {state.question.options.map((option) => {
                    const selected = draft.selectedOptionIds.includes(option.id);
                    return (
                      <button
                        key={option.id}
                        type="button"
                        className="aiwb-dock__chip"
                        aria-pressed={selected}
                        data-testid="ai-chat-dock-option"
                        data-option-id={option.id}
                        data-selected={selected ? 'true' : 'false'}
                        onClick={() => toggleOption(state, option.id)}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <div className="aiwb-dock__freeform">
                <input
                  className="aiwb-dock__input"
                  data-testid="ai-chat-dock-freeform"
                  placeholder="或直接补充说明…"
                  aria-label={`补充回答 ${state.question.question}`}
                  value={draft.freeformText}
                  onChange={(event) => updateDraft(state.id, {
                    freeformText: event.target.value,
                  })}
                  onKeyDown={(event) => {
                    if (
                      event.nativeEvent.isComposing
                      || event.keyCode === 229
                      || event.key === 'Process'
                    ) {
                      return;
                    }
                    if (event.repeat || event.key !== 'Enter') {
                      return;
                    }
                    if (!canSubmit) {
                      return;
                    }
                    event.preventDefault();
                    submitQuestion(state);
                  }}
                />
                <button
                  type="button"
                  className="aiwb-dock__submit"
                  aria-label={`提交回答 ${state.question.question}`}
                  data-testid="ai-chat-dock-submit"
                  disabled={!canSubmit}
                  onClick={() => submitQuestion(state)}
                >
                  提交回答
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
