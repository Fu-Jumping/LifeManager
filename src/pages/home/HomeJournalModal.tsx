import React, { Suspense, lazy } from 'react';

import { DSButton } from '../../components/design-system';
import { PaperModal } from '../../components/paper';

const MarkdownEditor = lazy(() => import('../../components/MarkdownEditor'));

type HomeJournalModalProps = {
  open: boolean;
  dateLabel: string;
  value: string;
  chars: number;
  saving: boolean;
  readOnly?: boolean;
  onChange: (value: string) => void;
  onClose: () => void;
};

const HomeJournalModal: React.FC<HomeJournalModalProps> = ({
  open,
  dateLabel,
  value,
  chars,
  saving,
  readOnly = false,
  onChange,
  onClose,
}) => (
  <PaperModal
    title="今日记录"
    subtitle={dateLabel}
    open={open}
    closeDisabled={saving}
    onClose={onClose}
    kind="form"
    size="wide"
    width={960}
    fixedFooter
    closeLabel="关闭今日记录编辑"
    dataTestId="home-journal-modal"
    footer={[
      <span key="meta" className="lm-home-journal__modal-meta">{chars} 字</span>,
      <DSButton
        key="close"
        intent="solid"
        mode="outlined"
        icon="close"
        loading={saving}
        data-testid="home-journal-close"
        onClick={onClose}
      >
        关闭
      </DSButton>,
    ]}
  >
    <div className="lm-home-journal__modal-editor" data-testid="home-journal-modal-editor">
      <Suspense fallback={<div className="lm-home-journal__loading">正在准备编辑器…</div>}>
        <MarkdownEditor
          value={value}
          onChange={(next) => onChange(next ?? '')}
          placeholder="记录今天发生的趣事、感悟..."
          height={520}
          preview="live"
          readOnly={readOnly}
          focusToEndOnContainerClick
        />
      </Suspense>
    </div>
  </PaperModal>
);

export default HomeJournalModal;
