import React from 'react';
import { DSTag } from '../design-system';
import type { ReflectionLetter } from '../../types';
import { reflectionDimensionLabel } from './letterLabels';
import './WeeklyReflectionScene.css';

const TASK_STATUS_LABELS: Record<string, string> = {
  completed: '已完成',
  open: '进行中/未完成',
  missing: '未确认',
  partial: '部分完成',
};

export interface ReflectionLetterBodyProps {
  letter: ReflectionLetter;
  /** data-testid 前缀，宿主可用自己的命名空间。 */
  testIdPrefix?: string;
  /** 是否渲染鼓励位页脚（信件视图 true；聊天卡自行控制收尾顺序时可关闭）。 */
  showFooter?: boolean;
}

/**
 * 反思信只读正文（观察/上周回顾/AI 操作周记，可选鼓励位页脚）。
 * 聊天复盘卡与周复盘中心的信件视图共用；行动确认区由宿主自行承载。
 */
export const ReflectionLetterBody: React.FC<ReflectionLetterBodyProps> = ({
  letter,
  testIdPrefix = 'weekly-reflection',
  showFooter = true,
}) => (
  <>
    <section
      className="weekly-reflection-letter-section"
      data-testid={`${testIdPrefix}-observations`}
    >
      <strong className="weekly-reflection-section-title">本周观察</strong>
      <ul className="weekly-reflection-observation-list">
        {letter.observations.map((observation, index) => (
          <li
            key={`${observation.dimension}-${index}`}
            className="weekly-reflection-observation"
            data-testid={`${testIdPrefix}-observation-${index}`}
          >
            <div className="weekly-reflection-observation-meta">
              <DSTag color="green">{reflectionDimensionLabel(observation.dimension)}</DSTag>
              <DSTag
                color={observation.dataStatus === 'sufficient' ? 'blue' : 'yellow'}
                data-testid={`${testIdPrefix}-observation-${index}-status`}
              >
                {observation.dataStatus === 'sufficient' ? '数据充分 · 结论' : '数据有限 · 线索'}
              </DSTag>
            </div>
            <p className="weekly-reflection-observation-text">{observation.text}</p>
            {observation.evidence.length > 0 && (
              <ul className="weekly-reflection-evidence-list">
                {observation.evidence.map((evidence, evidenceIndex) => (
                  <li key={evidenceIndex}>依据：{evidence}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>

    {letter.lastWeekReview && (
      <section
        className="weekly-reflection-letter-section weekly-reflection-lastweek"
        data-testid={`${testIdPrefix}-lastweek`}
      >
        <strong className="weekly-reflection-section-title">上周行动回顾</strong>
        <p className="weekly-reflection-observation-text">
          「{letter.lastWeekReview.actionTitle}」
          <DSTag color="grey" style={{ marginLeft: 8 }}>
            {TASK_STATUS_LABELS[letter.lastWeekReview.taskStatus] ?? letter.lastWeekReview.taskStatus}
          </DSTag>
        </p>
        {letter.lastWeekReview.comment && (
          <p className="weekly-reflection-observation-text">{letter.lastWeekReview.comment}</p>
        )}
      </section>
    )}

    {letter.aiOperationDigest && (
      <section
        className="weekly-reflection-letter-section weekly-reflection-digest"
        data-testid={`${testIdPrefix}-operation-digest`}
      >
        <strong className="weekly-reflection-section-title">AI 操作周记</strong>
        <p className="weekly-reflection-observation-text">
          {letter.aiOperationDigest.summary}
        </p>
        {letter.aiOperationDigest.items.length > 0 && (
          <ul className="weekly-reflection-evidence-list">
            {letter.aiOperationDigest.items.map((item, index) => (
              <li key={`${item.executedAt}-${index}`}>
                {item.commandLabel}：{item.resultSummary}
                {item.undone && (
                  <DSTag
                    color="grey"
                    style={{ marginLeft: 8 }}
                    data-testid={`${testIdPrefix}-digest-item-${index}-undone`}
                  >
                    已撤销
                  </DSTag>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="weekly-reflection-footnote-copy">
          来自本机 AI 执行记录，截至生成时刻；只在本机展示，不会上传或同步。
        </p>
      </section>
    )}

    {showFooter && (
      <footer className="weekly-reflection-letter-footer">
        <p className="weekly-reflection-encouragement" data-testid={`${testIdPrefix}-encouragement`}>
          {letter.encouragement}
        </p>
      </footer>
    )}
  </>
);
