import React from 'react';

import { DSButton, FigmaIcon } from '../../components/design-system';
import { PaperModal } from '../../components/paper';

type HomeTemplateApplyModalProps = {
  open: boolean;
  templateName: string;
  previewText: string;
  onAppend: () => void;
  onReplace: () => void;
  onCancel: () => void;
};

const HomeTemplateApplyModal: React.FC<HomeTemplateApplyModalProps> = ({
  open,
  templateName,
  previewText,
  onAppend,
  onReplace,
  onCancel,
}) => (
  <PaperModal
    open={open}
    title="套用模板到今日记录"
    subtitle={`模板：${templateName}`}
    kind="form"
    size="compact"
    width={460}
    stackLevel={2}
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
          intent="solid"
          mode="secondary"
          icon="plus"
          data-testid="home-template-apply-append"
          onClick={onAppend}
        >
          追加到末尾
        </DSButton>
        <DSButton
          intent="themed"
          mode="primary"
          icon="check"
          data-testid="home-template-apply-replace"
          onClick={onReplace}
        >
          替换当前内容
        </DSButton>
      </div>
    )}
  >
    <div className="lm-htpl-apply">
      <p className="lm-htpl-apply__tip">
        <FigmaIcon name="edit" size={14} />
        <span>当前已有记录内容，请选择套用方式。套用后可点顶部提示一键撤销。</span>
      </p>
      <pre className="lm-htpl-apply__preview" data-testid="home-template-apply-preview">
        {previewText.slice(0, 360) || '（空白模板）'}
        {previewText.length > 360 ? '\n…' : ''}
      </pre>
    </div>
  </PaperModal>
);

export default HomeTemplateApplyModal;
