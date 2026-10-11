import { useState } from 'react';
import type { AIAssistantParsePayload } from '../../types/ai';
import type { ReflectionLetter } from '../../types';
import type { AIClarificationAnswerInput } from './useAIChatController';
import type {
  AIActionExecution,
  AIAssistantClarificationQuestion,
} from '../../types/ai';
import {
  CheckIcon,
  ChevronUpIcon,
  ClipboardIcon,
  LightbulbIcon,
  MessageQuestionIcon,
  MoonIcon,
} from './aiWorkbenchIcons';
import {
  buildCandidateSummaryRows,
  hasMidHighRiskCandidates,
} from './chatCardUtils';

/**
 * 流内卡片 renderer（规格 AREA-07/08/09/10）：只消费结构化 block/proposal/evidence 数据并回调交互，
 * 完整字段编辑、完整 before/after 与依据一律进右侧详情栏（信息分层硬约束）。
 */

export interface CandidateGroupCardProps {
  payload: AIAssistantParsePayload;
  onConfirmAll: () => void;
  onIgnoreAll: () => void;
  onInspect: () => void;
}

export const CandidateGroupCard = ({
  payload,
  onConfirmAll,
  onIgnoreAll,
  onInspect,
}: CandidateGroupCardProps) => {
  const [expanded, setExpanded] = useState(false);
  const rows = buildCandidateSummaryRows(payload);
  const midHighRisk = hasMidHighRiskCandidates(payload);
  const canConfirmAll = !midHighRisk && payload.tasks.length > 0;
  const confirmLabel = canConfirmAll ? '确认全部' : '去确认';
  const primaryAction = canConfirmAll ? onConfirmAll : onInspect;

  return (
    <section
      className="aiwb-card"
      role="group"
      aria-label="候选摘要"
    >
      <div className="aiwb-card__main">
        <span className="aiwb-card__icon">
          <ClipboardIcon size={13} strokeWidth={2.1} />
        </span>
        <div className="aiwb-card__spacer">
          <p className="aiwb-card__title">{`${rows.length} 条候选待确认`}</p>
        </div>
        <div className="aiwb-card__actions">
          <button
            type="button"
            className="aiwb-btn aiwb-btn--primary"
            title={midHighRisk ? '包含任务更新或睡眠修改，请逐条确认' : undefined}
            aria-label={confirmLabel}
            onClick={primaryAction}
          >
            {confirmLabel}
          </button>
          <button
            type="button"
            className="aiwb-btn aiwb-btn--soft"
            aria-label="忽略"
            onClick={onIgnoreAll}
          >
            忽略
          </button>
          <button
            type="button"
            className="aiwb-icon-btn"
            aria-label={expanded ? '收起候选列表' : '展开候选列表'}
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
          >
            <ChevronUpIcon
              size={11}
              strokeWidth={2.6}
              style={expanded ? undefined : { transform: 'rotate(180deg)' }}
            />
          </button>
        </div>
      </div>
      {expanded ? (
        <div className="aiwb-card__body">
          <ul className="aiwb-summary-list">
            {rows.map((row) => (
              <li key={row.key} className="aiwb-summary-row">
                <span className="aiwb-summary-row__group">{row.groupLabel}</span>
                <span className="aiwb-summary-row__text">{row.summary}</span>
                <button
                  type="button"
                  className="aiwb-btn aiwb-btn--soft"
                  aria-label={`查看 ${row.summary}`}
                  onClick={onInspect}
                >
                  查看
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
};

export interface ClarificationCardProps {
  questions: AIAssistantClarificationQuestion[];
  onAnswer: (input: AIClarificationAnswerInput) => void;
}

export const ClarificationCard = ({ questions, onAnswer }: ClarificationCardProps) => (
  <div className="aiwb-card-stack">
    {questions.map((question) => (
      <section
        key={question.id}
        className="aiwb-card"
        role="group"
        aria-label={`澄清 ${question.question}`}
      >
        <div className="aiwb-card__main">
          <span className="aiwb-card__icon">
            <MessageQuestionIcon size={13} strokeWidth={2.1} />
          </span>
          <div className="aiwb-card__spacer">
            <p className="aiwb-question">{question.question}</p>
          </div>
        </div>
        <div className="aiwb-card__body">
          <div className="aiwb-chiplist">
            {question.options.map((option) => (
              <button
                key={option.id}
                type="button"
                className="aiwb-chip"
                onClick={() => onAnswer({ questionId: question.id, optionId: option.id })}
              >
                {option.label}
              </button>
            ))}
          </div>
          <form
            className="aiwb-freeform"
            onSubmit={(event) => {
              event.preventDefault();
              const input = event.currentTarget.elements.namedItem('freeform');
              if (input instanceof HTMLInputElement && input.value.trim()) {
                onAnswer({ questionId: question.id, text: input.value.trim() });
              }
            }}
          >
            <input
              name="freeform"
              placeholder="或直接补充说明…"
              aria-label={`补充回答 ${question.question}`}
            />
            <button
              type="button"
              className="aiwb-btn aiwb-btn--soft"
              aria-label="提交补充"
              onClick={(event) => {
                const form = (event.currentTarget as HTMLButtonElement).form;
                if (form) {
                  form.requestSubmit();
                }
              }}
            >
              发送
            </button>
          </form>
        </div>
      </section>
    ))}
  </div>
);

export interface ExecutionCardProps {
  execution: AIActionExecution;
  onUndo: (executionId: string) => void;
}

export const ExecutionCard = ({ execution, onUndo }: ExecutionCardProps) => {
  const undone = Boolean(execution.undoneAt);
  const failed = Boolean(execution.failureMessage);

  return (
    <section
      className={`aiwb-card${failed ? ' aiwb-card--blocked' : ''}`}
      role="status"
      aria-label={`执行状态 ${execution.resultSummary}`}
    >
      <div className="aiwb-card__main">
        <span className="aiwb-card__icon">
          <CheckIcon size={11} strokeWidth={2.6} />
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
              onClick={() => onUndo(execution.id)}
            >
              撤销
            </button>
          ) : null}
        </div>
      </div>
      {failed && execution.failureMessage ? (
        <div className="aiwb-card__body">
          <p className="aiwb-msg__error" role="alert">{execution.failureMessage}</p>
        </div>
      ) : null}
    </section>
  );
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

  return (
    <section
      className="aiwb-card"
      role="region"
      aria-label="本周复盘"
      data-testid={`ai-chat-reflection-letter-${letter.id}`}
    >
      <div className="aiwb-card__main">
        <span className="aiwb-card__icon">
          <LightbulbIcon size={13} strokeWidth={2.1} />
        </span>
        <div className="aiwb-card__spacer">
          <p className="aiwb-card__title">
            本周复盘
            {hasClueLevel ? (
              <span className="aiwb-card__badge">数据有限 · 线索</span>
            ) : null}
          </p>
        </div>
      </div>
      <div className="aiwb-card__body">
        <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal' }}>
          {`${letter.weekStart} 至 ${letter.weekEnd}`}
          {letter.providerModel ? ` · 由 ${letter.providerModel} 生成` : ''}
        </p>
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
          复盘内容只保存在本机（数据分级 S1），不会进入云同步。
        </p>
      </div>
    </section>
  );
};
