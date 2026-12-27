import React, { useEffect, useMemo, useState } from 'react';

import { DSButton, FigmaIcon } from '../../components/design-system';
import { PaperModal } from '../../components/paper';
import { TemplateMarkdownPreview } from '../../components/templates/TemplateRichEditor';
import '../../components/templates/JournalTemplateModals.css';

export interface HomeTemplateApplyModalProps {
  open: boolean;
  templateName: string;
  previewText: string;
  targetDate?: string;
  targetLabel?: string;
  existingChars?: number;
  onAppend: () => void;
  onReplace: () => void;
  onCancel: () => void;
}

interface ApplySnapshot {
  templateName: string;
  previewText: string;
  targetDate?: string;
  targetLabel?: string;
  existingChars: number;
}

const PREVIEW_MAX_CODEPOINTS = 2000;

const safeTruncateCodePoints = (text: string, maxCodePoints: number): { text: string; truncated: boolean } => {
  const chars = Array.from(text);
  if (chars.length <= maxCodePoints) {
    return { text, truncated: false };
  }
  return {
    text: `${chars.slice(0, maxCodePoints).join('')}\n…`,
    truncated: true,
  };
};

const HomeTemplateApplyModal: React.FC<HomeTemplateApplyModalProps> = ({
  open,
  templateName,
  previewText,
  targetDate,
  targetLabel,
  existingChars = 0,
  onAppend,
  onReplace,
  onCancel,
}) => {
  // 保留退场快照，避免关闭 560ms 动画内父级清零导致闪烁空白
  const [snapshot, setSnapshot] = useState<ApplySnapshot>(() => ({
    templateName,
    previewText,
    targetDate,
    targetLabel,
    existingChars,
  }));

  useEffect(() => {
    if (!open) return;
    setSnapshot({
      templateName,
      previewText,
      targetDate,
      targetLabel,
      existingChars,
    });
  }, [existingChars, open, previewText, targetDate, targetLabel, templateName]);

  const active = open
    ? { templateName, previewText, targetDate, targetLabel, existingChars }
    : snapshot;

  const isBlankTemplate = !active.previewText.trim();
  const displayPreview = useMemo(
    () => safeTruncateCodePoints(active.previewText, PREVIEW_MAX_CODEPOINTS),
    [active.previewText],
  );

  const modalTitle = active.targetLabel
    ? `套用模板到${active.targetLabel}`
    : (active.targetDate ? `套用模板到 ${active.targetDate}` : '套用模板到当前记录');

  return (
    <PaperModal
      open={open}
      title={modalTitle}
      subtitle={`模板：${active.templateName || '未命名模板'}`}
      kind="form"
      size="compact"
      width={480}
      stackLevel={3}
      fixedFooter
      onClose={onCancel}
      closeLabel="关闭套用模板确认"
      dataTestId="home-template-apply-dialog"
      footer={(
        <div className="lm-htpl-apply__footer">
          <DSButton intent="solid" mode="outlined" onClick={onCancel}>
            取消
          </DSButton>
          <DSButton
            intent="danger"
            mode="outlined"
            icon="refresh"
            disabled={isBlankTemplate}
            data-testid="home-template-apply-replace"
            onClick={onReplace}
          >
            替换当前内容
          </DSButton>
          <DSButton
            intent="themed"
            mode="primary"
            icon="plus"
            disabled={isBlankTemplate}
            data-testid="home-template-apply-append"
            onClick={onAppend}
          >
            追加到末尾
          </DSButton>
        </div>
      )}
    >
      <div className="lm-htpl-apply">
        {isBlankTemplate ? (
          <p className="lm-htpl-apply__tip is-warning" role="alert">
            <FigmaIcon name="warning" size={14} />
            <span>当前模板内容为空，请先编辑模板后再套用。</span>
          </p>
        ) : (
          <p className="lm-htpl-apply__tip">
            <FigmaIcon name="edit" size={14} />
            <span>
              {active.existingChars > 0 ? (
                <>当前已有 <strong>{active.existingChars} 字</strong>内容，请选择套用方式。套用后可点击顶部提示一键撤销。</>
              ) : (
                <>当前已有记录内容，请选择套用方式。套用后可点击顶部提示一键撤销。</>
              )}
            </span>
          </p>
        )}
        <TemplateMarkdownPreview
          markdown={displayPreview.text}
          emptyText="（空白模板）"
          className="lm-htpl-apply__preview"
          dataTestId="home-template-apply-preview"
        />
      </div>
    </PaperModal>
  );
};

export default HomeTemplateApplyModal;
