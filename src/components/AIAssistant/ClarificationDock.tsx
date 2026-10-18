import { useState } from 'react';
import type {
  AIClarificationState,
  AIAssistantClarificationSelectionMode,
} from '../../types/ai';
import type { AIClarificationAnswerInput } from './useAIChatController';
import './aiAssistantClarificationDock.css';

/**
 * 输入框上方提问卡片（澄清 dock）——纯哑组件：只消费 pending 澄清状态并回调回答，
 * 状态生命周期（pending→answered、持久化、回答作为新消息重发）全部由页面驱动。
 */

export interface ClarificationDockProps {
  /** 待回答澄清状态（只传 pending，answered 由流内静态卡呈现）。 */
  states: AIClarificationState[];
  onAnswer: (input: AIClarificationAnswerInput) => void;
  /** 回答即发新消息，控制器自身防重入；busy 只透传为 data 标记，不禁用提交。 */
  busy?: boolean;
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
}: ClarificationDockProps) => {
  const [drafts, setDrafts] = useState<Record<string, QuestionDraft>>({});

  const getDraft = (questionId: string): QuestionDraft => drafts[questionId] ?? EMPTY_DRAFT;

  const updateDraft = (questionId: string, patch: Partial<QuestionDraft>) => {
    setDrafts((current) => ({
      ...current,
      [questionId]: {
        ...getDraft(questionId),
        ...patch,
      },
    }));
  };

  const toggleOption = (
    questionId: string,
    selectionMode: AIAssistantClarificationSelectionMode,
    optionId: string,
  ) => {
    const current = getDraft(questionId).selectedOptionIds;
    if (selectionMode === 'multiple') {
      updateDraft(questionId, {
        selectedOptionIds: current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : [...current, optionId],
      });
      return;
    }
    // single：点选高亮，可切换；再次点击同一项取消选中。
    updateDraft(questionId, {
      selectedOptionIds: current[0] === optionId ? [] : [optionId],
    });
  };

  const submitQuestion = (state: AIClarificationState) => {
    const questionId = state.question.id;
    const draft = getDraft(questionId);
    const freeformText = draft.freeformText.trim();
    // 提交语义与计划一致：自由文本优先；multi 合并已选 label；single 回传 optionId。
    if (freeformText) {
      onAnswer({ questionId, text: freeformText });
    } else if (state.question.selectionMode === 'multiple' && draft.selectedOptionIds.length > 0) {
      const labels = draft.selectedOptionIds
        .map((optionId) => state.question.options.find((option) => option.id === optionId)?.label)
        .filter((label): label is string => Boolean(label));
      onAnswer({ questionId, text: labels.join('、') });
    } else if (draft.selectedOptionIds.length === 1) {
      onAnswer({ questionId, optionId: draft.selectedOptionIds[0] });
    } else {
      return;
    }
    // 提交后清空该题本地草稿；状态移除由页面驱动（pending→answered 后 dock 不再渲染该题）。
    setDrafts((current) => ({
      ...current,
      [questionId]: { ...EMPTY_DRAFT },
    }));
  };

  return (
    <section
      className="aiwb-dock"
      role="region"
      aria-label="待回答澄清"
      data-testid="ai-chat-clarification-dock"
      data-busy={busy || undefined}
    >
      <div className="aiwb-dock__head">
        <p className="aiwb-dock__title">AI 需要你的确认</p>
        <span className="aiwb-dock__badge" aria-label={`待回答 ${states.length} 条`}>
          {`${states.length} 条待回答`}
        </span>
      </div>
      <div className="aiwb-dock__list">
        {states.map((state) => {
          const draft = getDraft(state.question.id);
          const canSubmit = draft.selectedOptionIds.length > 0
            || draft.freeformText.trim().length > 0;
          return (
            <div
              key={state.question.id}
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
                        onClick={() => toggleOption(
                          state.question.id,
                          state.question.selectionMode,
                          option.id,
                        )}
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
                  onChange={(event) => updateDraft(state.question.id, {
                    freeformText: event.target.value,
                  })}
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
