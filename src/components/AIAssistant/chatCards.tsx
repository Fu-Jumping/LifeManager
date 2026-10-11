import { useState } from 'react';
import { Button } from 'antd';
import type { AIAssistantParsePayload } from '../../types/ai';
import type { ReflectionLetter } from '../../types';
import type { AIClarificationAnswerInput } from './useAIChatController';
import type {
  AIActionExecution,
  AIAssistantClarificationQuestion,
} from '../../types/ai';
import {
  buildCandidateSummaryRows,
  hasMidHighRiskCandidates,
} from './chatCardUtils';

/**
 * 流内卡片 renderer：只消费结构化 block/proposal/evidence 数据并回调交互，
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
      className="ai-card ai-card--candidate-group"
      role="group"
      aria-label="候选摘要"
    >
      <div className="ai-card__header">
        <span className="ai-card__title">{`${rows.length} 条候选待确认`}</span>
        <div className="ai-card__actions">
          <Button
            type="primary"
            size="small"
            className="ai-btn-primary-pill"
            title={midHighRisk ? '包含任务更新或睡眠修改，请逐条确认' : undefined}
            aria-label={confirmLabel}
            onClick={primaryAction}
          >
            {confirmLabel}
          </Button>
          <Button size="small" aria-label="忽略" onClick={onIgnoreAll}>
            忽略
          </Button>
          <Button
            size="small"
            type="text"
            aria-label={expanded ? '收起候选列表' : '展开候选列表'}
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? '收起' : '展开'}
          </Button>
        </div>
      </div>
      {expanded ? (
        <ul className="ai-card__summary-list">
          {rows.map((row) => (
            <li key={row.key} className="ai-card__summary-row">
              <span className="ai-card__summary-group">{row.groupLabel}</span>
              <span className="ai-card__summary-text">{row.summary}</span>
              <Button
                size="small"
                type="text"
                aria-label={`查看 ${row.summary}`}
                onClick={onInspect}
              >
                查看
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
};

export interface ClarificationCardProps {
  questions: AIAssistantClarificationQuestion[];
  onAnswer: (input: AIClarificationAnswerInput) => void;
}

export const ClarificationCard = ({ questions, onAnswer }: ClarificationCardProps) => (
  <div className="ai-card-stack">
    {questions.map((question) => (
      <section
        key={question.id}
        className="ai-card ai-card--clarification"
        role="group"
        aria-label={`澄清 ${question.question}`}
      >
        <p className="ai-card__question">{question.question}</p>
        <div className="ai-card__chips">
          {question.options.map((option) => (
            <Button
              key={option.id}
              size="small"
              className="ai-chip"
              onClick={() => onAnswer({ questionId: question.id, optionId: option.id })}
            >
              {option.label}
            </Button>
          ))}
        </div>
        <form
          className="ai-card__freeform"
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
          <Button size="small" type="text" aria-label="提交补充" onClick={(event) => {
            const form = (event.currentTarget as HTMLButtonElement).form;
            if (form) {
              form.requestSubmit();
            }
          }}
          >
            发送
          </Button>
        </form>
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
      className="ai-card ai-card--execution"
      role="status"
      aria-label={`执行状态 ${execution.resultSummary}`}
    >
      <div className="ai-card__header">
        <span className="ai-card__title">{execution.resultSummary}</span>
        <div className="ai-card__actions">
          {undone ? (
            <span className="ai-card__state ai-card__state--muted">已撤销</span>
          ) : null}
          {!undone && execution.undoAvailable ? (
            <Button size="small" aria-label="撤销" onClick={() => onUndo(execution.id)}>
              撤销
            </Button>
          ) : null}
        </div>
      </div>
      {failed && execution.failureMessage ? (
        <p className="ai-card__failure" role="alert">{execution.failureMessage}</p>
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
      className="ai-card ai-card--letter"
      role="region"
      aria-label="本周复盘"
      data-testid={`ai-chat-reflection-letter-${letter.id}`}
    >
      <div className="ai-card__header">
        <span className="ai-card__title">本周复盘</span>
        {hasClueLevel ? (
          <span className="ai-card__state ai-card__state--clue">数据有限 · 线索</span>
        ) : null}
      </div>
      <p className="ai-card__meta">
        {`${letter.weekStart} 至 ${letter.weekEnd}`}
        {letter.providerModel ? ` · 由 ${letter.providerModel} 生成` : ''}
      </p>
      <div className="ai-card__actions ai-card__actions--footer">
        <Button
          size="small"
          className="ai-btn-secondary-pill"
          aria-label="在详情栏查看全文"
          onClick={() => onInspect(letter.id)}
        >
          在详情栏查看全文
        </Button>
      </div>
      <p className="ai-card__privacy">复盘内容只保存在本机（数据分级 S1），不会进入云同步。</p>
    </section>
  );
};
