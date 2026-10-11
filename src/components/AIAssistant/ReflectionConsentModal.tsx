import React from 'react';
import { Button, Typography } from 'antd';
import { GreenhouseModal } from '../greenhouse-modal';
import { COVERAGE_ROWS } from '../reflection-letter/coverageRows';
import type { WeeklyReflectionPack } from '../../types/ai';

export interface ReflectionConsentModalProps {
  open: boolean;
  pack: WeeklyReflectionPack | null;
  providerModel?: string;
  loading: boolean;
  onConfirm: (includeJournalExcerpts: boolean) => void;
  onCancel: () => void;
}

/**
 * 复盘对话发起前的一次性外发确认：沿用周反思信预览清单与日记摘要开关语义，
 * 本次会话内确认一次后沿用，不逐条追问。
 */
export const ReflectionConsentModal: React.FC<ReflectionConsentModalProps> = ({
  open,
  pack,
  providerModel,
  loading,
  onConfirm,
  onCancel,
}) => {
  const [includeJournalExcerpts, setIncludeJournalExcerpts] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setIncludeJournalExcerpts(false);
    }
  }, [open]);

  return (
    <GreenhouseModal
      title="发起本周复盘前确认"
      open={open}
      onClose={onCancel}
      kind="form"
      size="standard"
      closeLabel="先不复盘"
      dataTestId="reflection-consent-modal"
    >
      <div className="weekly-reflection-preview" data-testid="reflection-consent-body">
        <Typography.Paragraph>
          将把以下最近 7 天（{pack ? `${pack.weekStart} 至 ${pack.weekEnd}` : '复盘窗口'}）的数据摘要
          发送给你配置的 AI 服务（{providerModel ?? '当前模型'}），生成结果只保存在本机，不会进入云同步。
        </Typography.Paragraph>
        <ul className="weekly-reflection-preview-list" data-testid="reflection-consent-coverage">
          {COVERAGE_ROWS.map((row) => (
            <li key={row.key}>
              {row.label}：记录覆盖 {Math.round((pack?.coverage[row.key] ?? 0) * 100)}%
            </li>
          ))}
        </ul>
        <label className="weekly-reflection-preview-check">
          <input
            type="checkbox"
            checked={includeJournalExcerpts}
            onChange={(event) => setIncludeJournalExcerpts(event.target.checked)}
            data-testid="reflection-consent-journal-toggle"
          />
          <span>
            附带每篇日记的前 120 字摘要（默认关闭；关闭时 AI 只知道写了几篇、各多少字）
          </span>
        </label>
        {pack?.lastWeek && (
          <Typography.Paragraph type="secondary">
            还会回顾上一份复盘的行动：「{pack.lastWeek.actionTitle}」
            （任务状态：{pack.lastWeek.taskStatus === 'completed'
              ? '已完成'
              : pack.lastWeek.taskStatus === 'open'
                ? '进行中/未完成'
                : '未确认'}）
          </Typography.Paragraph>
        )}
        <div className="weekly-reflection-preview-actions">
          <Button onClick={onCancel}>先不复盘</Button>
          <Button
            type="primary"
            loading={loading}
            onClick={() => onConfirm(includeJournalExcerpts)}
            data-testid="reflection-consent-confirm"
          >
            确认并发起复盘
          </Button>
        </div>
      </div>
    </GreenhouseModal>
  );
};
