import React, { Suspense, lazy, useMemo } from 'react';
import { Dropdown } from 'antd';

import { DSButton, DSGhostButton, FigmaIcon } from '../../components/design-system';
import { PaperModal, paperFloatingPanelClassNames } from '../../components/paper';
import type { JournalTemplateItem } from '../../services/dailyJournalTemplates';
import type { HomeJournalConflictBanner, HomeJournalUndoBanner } from './HomeJournalCard';

const MarkdownEditor = lazy(() => import('../../components/MarkdownEditor'));

export interface HomeJournalModalProps {
  open: boolean;
  dateLabel: string;
  targetDate?: string;
  value: string;
  chars: number;
  saving: boolean;
  readOnly?: boolean;
  undoBanner?: HomeJournalUndoBanner | null;
  conflictBanner?: HomeJournalConflictBanner | null;
  templateMenuItems?: JournalTemplateItem[];
  defaultTemplateId?: string | null;
  autoApplyOnNewDay?: boolean;
  onQuickApplyTemplate?: (template: JournalTemplateItem) => void;
  onToggleAutoApplyTemplate?: (nextEnabled: boolean) => void;
  onOpenTemplateStudio?: (targetDate?: string) => void;
  onSaveCurrentJournalAsTemplate?: (targetDate?: string) => void;
  onChange: (value: string) => void;
  onClose: () => void;
}

const HomeJournalModal: React.FC<HomeJournalModalProps> = ({
  open,
  dateLabel,
  targetDate,
  value,
  chars,
  saving,
  readOnly = false,
  undoBanner = null,
  conflictBanner = null,
  templateMenuItems = [],
  defaultTemplateId = null,
  autoApplyOnNewDay = false,
  onQuickApplyTemplate,
  onToggleAutoApplyTemplate,
  onOpenTemplateStudio,
  onSaveCurrentJournalAsTemplate,
  onChange,
  onClose,
}) => {
  const dropdownItems = useMemo(() => [
    ...(templateMenuItems.length > 0
      ? templateMenuItems.map((item) => ({
          key: `apply:${item.id}`,
          label: item.id === defaultTemplateId ? `${item.name}（默认）` : item.name,
          disabled: readOnly,
        }))
      : [{ key: 'empty-hint', label: '暂无可用模板', disabled: true }]),
    ...(onToggleAutoApplyTemplate
      ? [
          { type: 'divider' as const },
          {
            key: 'toggle-auto-apply',
            label: autoApplyOnNewDay ? '新的一天自动套用：已开启' : '新的一天自动套用：已关闭',
            disabled: readOnly,
          },
        ]
      : []),
  ], [autoApplyOnNewDay, defaultTemplateId, onToggleAutoApplyTemplate, readOnly, templateMenuItems]);

  const showTopToolbar = Boolean(onOpenTemplateStudio || onSaveCurrentJournalAsTemplate || templateMenuItems.length > 0);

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
      stackLevel={1}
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
      <div className="lm-home-journal__modal-body">
        {showTopToolbar ? (
          <div className="lm-home-journal__modal-toolbar" aria-label="记录模板工具栏">
            <div className="lm-home-journal__modal-toolbar-actions">
              <Dropdown
                trigger={['click']}
                disabled={readOnly}
                classNames={{ root: paperFloatingPanelClassNames.dropdown }}
                menu={{
                  items: dropdownItems,
                  onClick: ({ key }) => {
                    if (key === 'toggle-auto-apply') {
                      onToggleAutoApplyTemplate?.(!autoApplyOnNewDay);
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
                  size="sm"
                  intent="solid"
                  mode="outlined"
                  icon="file-text"
                  disabled={readOnly}
                  data-testid="home-journal-modal-template"
                >
                  套用模板
                </DSButton>
              </Dropdown>
              {onSaveCurrentJournalAsTemplate ? (
                <DSButton
                  size="sm"
                  intent="solid"
                  mode="outlined"
                  icon="plus"
                  disabled={readOnly}
                  data-testid="home-journal-modal-save-template"
                  onClick={() => onSaveCurrentJournalAsTemplate(targetDate)}
                >
                  存为模板
                </DSButton>
              ) : null}
              {onOpenTemplateStudio ? (
                <DSButton
                  size="sm"
                  intent="solid"
                  mode="outlined"
                  icon="settings"
                  disabled={readOnly}
                  data-testid="home-journal-modal-manage-templates"
                  onClick={() => onOpenTemplateStudio(targetDate)}
                >
                  管理模板库
                </DSButton>
              ) : null}
            </div>
          </div>
        ) : null}

        {conflictBanner ? (
          <div
            className="lm-home-journal__inline-bar is-danger"
            data-testid="home-journal-modal-conflict-bar"
            role="alert"
          >
            <span className="lm-home-journal__inline-text" title={conflictBanner.message}>
              {conflictBanner.message}
            </span>
            <div className="lm-home-journal__inline-actions">
              <DSButton
                size="sm"
                intent="solid"
                mode="outlined"
                data-testid="home-journal-modal-conflict-keep-external"
                onClick={conflictBanner.onKeepExternal}
              >
                保留外部新版
              </DSButton>
              <DSButton
                size="sm"
                intent="themed"
                mode="primary"
                data-testid="home-journal-modal-conflict-overwrite"
                onClick={conflictBanner.onOverwriteLocal}
              >
                覆盖为当前草稿
              </DSButton>
            </div>
          </div>
        ) : undoBanner ? (
          <div
            className="lm-home-journal__inline-bar"
            data-testid="home-journal-modal-undo-bar"
            role="status"
            aria-live="polite"
          >
            <span className="lm-home-journal__inline-text" title={undoBanner.message}>
              {undoBanner.message}
            </span>
            <div className="lm-home-journal__inline-actions">
              <DSButton
                size="sm"
                intent="themed"
                mode="outlined"
                icon="undo"
                data-testid="home-journal-modal-undo-btn"
                onClick={undoBanner.onUndo}
              >
                撤销
              </DSButton>
              <DSGhostButton
                size="sm"
                iconOnly
                aria-label="关闭提示"
                icon={<FigmaIcon name="close" size={12} />}
                onClick={undoBanner.onDismiss}
              />
            </div>
          </div>
        ) : null}

        <div className="lm-home-journal__modal-editor" data-testid="home-journal-modal-editor">
          <Suspense fallback={<div className="lm-home-journal__loading">正在准备编辑器…</div>}>
            <MarkdownEditor
              key={targetDate ?? 'default'}
              value={value}
              onChange={(next) => onChange(next ?? '')}
              placeholder="记录今天发生的趣事、感悟..."
              height="100%"
              preview="live"
              readOnly={readOnly}
              focusToEndOnContainerClick
            />
          </Suspense>
        </div>
      </div>
    </PaperModal>
  );
};

export default HomeJournalModal;
