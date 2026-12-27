import React, { Suspense, lazy, useMemo } from 'react';
import { Dropdown } from 'antd';

import { DSButton } from '../../components/design-system';
import { PaperModal, paperFloatingPanelClassNames } from '../../components/paper';
import type { JournalTemplateItem } from '../../services/dailyJournalTemplates';

const MarkdownEditor = lazy(() => import('../../components/MarkdownEditor'));

type HomeJournalModalProps = {
  open: boolean;
  dateLabel: string;
  value: string;
  chars: number;
  saving: boolean;
  readOnly?: boolean;
  templateMenuItems?: JournalTemplateItem[];
  onQuickApplyTemplate?: (template: JournalTemplateItem) => void;
  onOpenTemplateStudio?: () => void;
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
  templateMenuItems = [],
  onQuickApplyTemplate,
  onOpenTemplateStudio,
  onChange,
  onClose,
}) => {
  const dropdownItems = useMemo(() => [
    ...templateMenuItems.slice(0, 6).map((item) => ({
      key: `apply:${item.id}`,
      label: `套用：${item.name}`,
    })),
    ...(templateMenuItems.length > 0 ? [{ type: 'divider' as const }] : []),
    { key: 'manage', label: '管理模板库…' },
  ], [templateMenuItems]);

  return (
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
        onOpenTemplateStudio ? (
          <Dropdown
            key="template"
            trigger={['click']}
            classNames={{ root: paperFloatingPanelClassNames.dropdown }}
            menu={{
              items: dropdownItems,
              onClick: ({ key }) => {
                if (key === 'manage') {
                  onOpenTemplateStudio();
                  return;
                }
                if (typeof key === 'string' && key.startsWith('apply:')) {
                  const id = key.slice('apply:'.length);
                  const hit = templateMenuItems.find((item) => item.id === id);
                  if (hit) onQuickApplyTemplate?.(hit);
                }
              },
            }}
          >
            <DSButton
              intent="solid"
              mode="outlined"
              icon="file-text"
              disabled={readOnly}
              data-testid="home-journal-modal-template"
            >
              模板
            </DSButton>
          </Dropdown>
        ) : null,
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
      ].filter(Boolean)}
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
};

export default HomeJournalModal;
