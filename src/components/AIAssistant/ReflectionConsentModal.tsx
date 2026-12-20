import React from 'react';
import { DSButton, DSCheckbox } from '../design-system';
import { PaperModal } from '../paper';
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
  const submittingRef = React.useRef(false);

  React.useEffect(() => {
    if (open) {
      setIncludeJournalExcerpts(false);
      submittingRef.current = false;
    } else {
      submittingRef.current = false;
    }
  }, [open]);

  React.useEffect(() => {
    if (!loading) {
      submittingRef.current = false;
    }
  }, [loading]);

  const handleConfirm = () => {
    if (!open || loading || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    onConfirm(includeJournalExcerpts);
  };

  return (
    <PaperModal
      title="发起本周复盘前确认"
      open={open}
      onClose={() => {
        if (loading || submittingRef.current) return;
        onCancel();
      }}
      closeDisabled={loading}
      kind="form"
      size="standard"
      closeLabel="先不复盘"
      dataTestId="reflection-consent-modal"
    >
      <div className="weekly-reflection-preview" data-testid="reflection-consent-body">
        <p className="weekly-reflection-preview-copy">
          将把以下最近 7 天（{pack ? `${pack.weekStart} 至 ${pack.weekEnd}` : '复盘窗口'}）的数据摘要
          发送给你配置的 AI 服务（{providerModel ?? '当前模型'}），生成结果仅保存在本机设备。
        </p>
        <ul className="weekly-reflection-preview-list" data-testid="reflection-consent-coverage">
          {COVERAGE_ROWS.map((row) => (
            <li key={row.key}>
              {row.label}：记录覆盖 {Math.round((pack?.coverage[row.key] ?? 0) * 100)}%
            </li>
          ))}
        </ul>
        <DSCheckbox
          checked={includeJournalExcerpts}
          disabled={loading}
          onChange={setIncludeJournalExcerpts}
          data-testid="reflection-consent-journal-toggle"
        >
          附带每篇日记的前 120 字摘要（默认关闭；关闭时 AI 只知道写了几篇、各多少字）
        </DSCheckbox>
        {pack?.lastWeek && (
          <p className="weekly-reflection-preview-copy weekly-reflection-preview-copy--muted">
            还会回顾上一份复盘的行动：「{pack.lastWeek.actionTitle}」
            （任务状态：{pack.lastWeek.taskStatus === 'completed'
              ? '已完成'
              : pack.lastWeek.taskStatus === 'open'
                ? '进行中/未完成'
                : '未确认'}）
          </p>
        )}
        <div className="weekly-reflection-preview-actions">
          <DSButton htmlType="button" mode="secondary" disabled={loading} onClick={onCancel}>
            先不复盘
          </DSButton>
          <DSButton
            htmlType="button"
            mode="primary"
            loading={loading}
            disabled={loading}
            onClick={handleConfirm}
            data-testid="reflection-consent-confirm"
          >
            确认并发起复盘
          </DSButton>
        </div>
      </div>
    </PaperModal>
  );
};
