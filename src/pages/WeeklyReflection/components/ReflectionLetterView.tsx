import React from 'react';
import { Button, Tag, Typography } from 'antd';
import { CheckOutlined, EditOutlined, UndoOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import type { ReflectionLetter } from '../../../types';
import { reflectionDimensionLabel } from '../../../components/reflection-letter/letterLabels';

dayjs.extend(isoWeek);

interface ReflectionLetterViewProps {
  letter: ReflectionLetter;
  onOpenActionModal: () => void;
  onUndoAction: () => void;
}

const TASK_STATUS_LABELS: Record<string, string> = {
  completed: '已完成',
  open: '进行中/未完成',
  missing: '未确认',
  partial: '部分完成',
};

const ReflectionLetterView: React.FC<ReflectionLetterViewProps> = ({
  letter,
  onOpenActionModal,
  onUndoAction,
}) => {
  const actionPlanDate = dayjs(letter.weekEnd).add(1, 'day').format('YYYY-MM-DD');

  return (
    <article className="weekly-reflection-letter" data-testid="weekly-reflection-letter">
    <header className="weekly-reflection-letter-header">
      <Typography.Title level={4} style={{ margin: 0 }}>
        本周反思信
      </Typography.Title>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {letter.weekStart} 至 {letter.weekEnd}
        {letter.providerModel ? ` · 由 ${letter.providerModel} 生成` : ''}
        {` · ${letter.generatedAt.slice(0, 10)}`}
      </Typography.Text>
    </header>

    <section className="weekly-reflection-letter-section" data-testid="weekly-reflection-observations">
      <Typography.Text strong>本周观察</Typography.Text>
      <ul className="weekly-reflection-observation-list">
        {letter.observations.map((observation, index) => (
          <li
            key={`${observation.dimension}-${index}`}
            className="weekly-reflection-observation"
            data-testid={`weekly-reflection-observation-${index}`}
          >
            <div className="weekly-reflection-observation-meta">
              <Tag color="green">{reflectionDimensionLabel(observation.dimension)}</Tag>
              <Tag
                color={observation.dataStatus === 'sufficient' ? 'blue' : 'orange'}
                data-testid={`weekly-reflection-observation-${index}-status`}
              >
                {observation.dataStatus === 'sufficient' ? '数据充分 · 结论' : '数据有限 · 线索'}
              </Tag>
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
        data-testid="weekly-reflection-lastweek"
      >
        <Typography.Text strong>上周行动回顾</Typography.Text>
        <p className="weekly-reflection-observation-text">
          「{letter.lastWeekReview.actionTitle}」
          <Tag style={{ marginLeft: 8 }}>
            {TASK_STATUS_LABELS[letter.lastWeekReview.taskStatus] ?? letter.lastWeekReview.taskStatus}
          </Tag>
        </p>
        {letter.lastWeekReview.comment && (
          <p className="weekly-reflection-observation-text">{letter.lastWeekReview.comment}</p>
        )}
      </section>
    )}

    {letter.aiOperationDigest && (
      <section
        className="weekly-reflection-letter-section weekly-reflection-digest"
        data-testid="weekly-reflection-operation-digest"
      >
        <Typography.Text strong>AI 操作周记</Typography.Text>
        <p className="weekly-reflection-observation-text">
          {letter.aiOperationDigest.summary}
        </p>
        {letter.aiOperationDigest.items.length > 0 && (
          <ul className="weekly-reflection-evidence-list">
            {letter.aiOperationDigest.items.map((item, index) => (
              <li key={`${item.executedAt}-${index}`}>
                {item.commandLabel}：{item.resultSummary}
                {item.undone && (
                  <Tag style={{ marginLeft: 8 }} data-testid={`weekly-reflection-digest-item-${index}-undone`}>
                    已撤销
                  </Tag>
                )}
              </li>
            ))}
          </ul>
        )}
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          来自本机 AI 执行记录，截至生成时刻；只在本机展示，不会上传或同步。
        </Typography.Text>
      </section>
    )}

    <section
      className="weekly-reflection-letter-section weekly-reflection-action"
      data-testid="weekly-reflection-action-section"
    >
      <Typography.Text strong>本周的一个小行动</Typography.Text>
      <p className="weekly-reflection-observation-text">
        {letter.suggestedAction.rewrittenTitle ?? letter.suggestedAction.title}
      </p>
      {letter.suggestedAction.note && (
        <p className="weekly-reflection-observation-note">{letter.suggestedAction.note}</p>
      )}
      {letter.suggestedAction.status === 'suggested' && (
        <>
          <div
            className="weekly-reflection-action-proposal"
            data-testid="weekly-reflection-action-proposal-summary"
          >
            <Typography.Text>
              将创建任务：{letter.suggestedAction.rewrittenTitle ?? letter.suggestedAction.title}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              计划日期 {actionPlanDate} · 低风险 · 可撤销
            </Typography.Text>
          </div>
          <Button
            type="primary"
            icon={<CheckOutlined />}
            onClick={onOpenActionModal}
            data-testid="weekly-reflection-open-action-modal"
          >
            确认写入任务（可改写）
          </Button>
        </>
      )}
      {(letter.suggestedAction.status === 'confirmed'
        || letter.suggestedAction.status === 'rewritten') && (
        <div className="weekly-reflection-action-committed">
          {letter.suggestedAction.status === 'confirmed' ? (
            <Tag color="green" icon={<CheckOutlined />} data-testid="weekly-reflection-action-confirmed">
              已确认，已写入任务管理
            </Tag>
          ) : (
            <Tag color="green" icon={<EditOutlined />} data-testid="weekly-reflection-action-rewritten">
              已按你的改写确认，已写入任务管理
            </Tag>
          )}
          <Button
            size="small"
            icon={<UndoOutlined />}
            onClick={onUndoAction}
            data-testid="weekly-reflection-undo-action"
          >
            撤销写入
          </Button>
        </div>
      )}
      {letter.suggestedAction.status === 'rejected' && (
        <Tag data-testid="weekly-reflection-action-rejected">本周先不做，没有关系</Tag>
      )}
    </section>

    <footer className="weekly-reflection-letter-footer">
      <p className="weekly-reflection-encouragement" data-testid="weekly-reflection-encouragement">
        {letter.encouragement}
      </p>
    </footer>
  </article>
  );
};

export default ReflectionLetterView;
