import React from 'react';

import { DSButton, DSTag } from '../../components/design-system';
import { PaperModal } from '../../components/paper';
import type { DailySummarySections } from '../../types';

export interface HomeExportPreviewSummary {
  date: string;
  title: string;
  focusText: string;
  taskText: string;
  sleepText: string;
  waterText: string;
  journalSnippet: string;
  journalChars: number;
  sectionVisibility: DailySummarySections;
}

type HomeExportPreviewModalProps = {
  open: boolean;
  summary: HomeExportPreviewSummary | null;
  exporting: boolean;
  onConfirmSave: () => void;
  onCancel: () => void;
};

const formatPreviewSnippet = (raw: string): string => {
  const plain = String(raw ?? '').trim();
  if (!plain) return '';
  const codePoints = Array.from(plain);
  if (codePoints.length > 140) {
    return `${codePoints.slice(0, 140).join('')}…`;
  }
  return plain;
};

const SECTION_LABELS: ReadonlyArray<{ key: keyof DailySummarySections; label: string }> = [
  { key: 'sleep', label: '睡眠' },
  { key: 'focus', label: '专注' },
  { key: 'diet', label: '饮食' },
  { key: 'tasks', label: '计划' },
  { key: 'projectProgress', label: '项目' },
  { key: 'habits', label: '习惯' },
  { key: 'journal', label: '记录' },
  { key: 'tomorrowTasks', label: '明日计划' },
];

const HomeExportPreviewModal: React.FC<HomeExportPreviewModalProps> = ({
  open,
  summary,
  exporting,
  onConfirmSave,
  onCancel,
}) => (
  <PaperModal
    open={open}
    title="导出每日总结长图"
    subtitle={summary ? `${summary.date} · 1080px 高清 PNG` : undefined}
    kind="detail"
    size="compact"
    width={540}
    fixedFooter
    closeDisabled={exporting}
    onClose={() => {
      if (!exporting) {
        onCancel();
      }
    }}
    closeLabel="关闭导出预览"
    dataTestId="home-export-dialog"
    footer={(
      <div className="lm-home-export-preview__footer">
        <DSButton
          intent="solid"
          mode="outlined"
          disabled={exporting}
          onClick={() => {
            if (!exporting) {
              onCancel();
            }
          }}
        >
          取消
        </DSButton>
        <DSButton
          intent="themed"
          mode="primary"
          icon="download"
          loading={exporting}
          disabled={exporting}
          data-exporting={exporting ? 'true' : 'false'}
          data-testid="home-export-confirm-save"
          onClick={() => {
            if (!exporting) {
              onConfirmSave();
            }
          }}
        >
          {exporting ? '正在生成图片…' : '保存 PNG 图片'}
        </DSButton>
      </div>
    )}
  >
    {summary ? (
      <div className="lm-home-export-preview" data-testid="home-export-preview-card">
        <div className="lm-home-export-preview__sheet">
          <div className="lm-home-export-preview__head">
            <span className="lm-home-export-preview__date">{summary.date}</span>
            <span className="lm-home-export-preview__title">{summary.title}</span>
          </div>

          <div className="lm-home-export-preview__kpis">
            <div className="lm-home-export-preview__kpi">
              <span>专注</span>
              <strong>{summary.focusText}</strong>
            </div>
            <div className="lm-home-export-preview__kpi">
              <span>完成计划</span>
              <strong>{summary.taskText}</strong>
            </div>
            <div className="lm-home-export-preview__kpi">
              <span>睡眠</span>
              <strong>{summary.sleepText}</strong>
            </div>
            <div className="lm-home-export-preview__kpi">
              <span>饮水</span>
              <strong>{summary.waterText}</strong>
            </div>
          </div>

          {summary.sectionVisibility.journal ? (
            <div className="lm-home-export-preview__journal">
              <div className="lm-home-export-preview__journal-head">
                <span>今日记录</span>
                <span>{summary.journalChars} 字</span>
              </div>
              <p>{formatPreviewSnippet(summary.journalSnippet) || '暂无正文内容'}</p>
            </div>
          ) : null}

          <div className="lm-home-export-preview__sections">
            {SECTION_LABELS.filter((item) => summary.sectionVisibility[item.key]).map((item) => (
              <DSTag key={item.key} size="sm" color="grey">
                {item.label}
              </DSTag>
            ))}
          </div>
        </div>
      </div>
    ) : null}
  </PaperModal>
);

export default HomeExportPreviewModal;
