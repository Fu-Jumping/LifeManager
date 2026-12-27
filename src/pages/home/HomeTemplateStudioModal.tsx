import React, { useEffect, useMemo, useRef, useState } from 'react';

import {
  DSButton,
  DSGhostButton,
  DSInput,
  DSSegmented,
  DSSwitch,
  DSTextarea,
  FigmaIcon,
} from '../../components/design-system';
import { PaperModal } from '../../components/paper';
import {
  JOURNAL_TEMPLATE_VARS,
  PRESET_JOURNAL_TEMPLATES,
  createCustomTemplate,
  deleteCustomTemplate,
  duplicateJournalTemplate,
  findJournalTemplateById,
  resolveJournalTemplateVariables,
  upsertCustomTemplate,
  type JournalTemplateContext,
  type JournalTemplateItem,
  type JournalTemplateStore,
} from '../../services/dailyJournalTemplates';

type HomeTemplateStudioModalProps = {
  open: boolean;
  store: JournalTemplateStore;
  context: JournalTemplateContext;
  initialTemplateId?: string | null;
  onSaveStore: (nextStore: JournalTemplateStore) => boolean;
  onApplyTemplate: (template: { name: string; content: string }) => void;
  onClose: () => void;
};

const QUICK_FORMAT_SNIPPETS: ReadonlyArray<{ label: string; snippet: string }> = [
  { label: '小标题', snippet: '\n### 新小节\n' },
  { label: '圆点列表', snippet: '\n- ' },
  { label: '待办清单', snippet: '\n- [ ] ' },
  { label: '引导提示', snippet: '\n> ' },
];

const HomeTemplateStudioModal: React.FC<HomeTemplateStudioModalProps> = ({
  open,
  store,
  context,
  initialTemplateId,
  onSaveStore,
  onApplyTemplate,
  onClose,
}) => {
  const [workingStore, setWorkingStore] = useState<JournalTemplateStore>(store);
  const [selectedId, setSelectedId] = useState<string>(
    initialTemplateId
      ?? store.defaultTemplateId
      ?? store.customTemplates[0]?.id
      ?? PRESET_JOURNAL_TEMPLATES[0].id,
  );
  const [draftName, setDraftName] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const wasOpenRef = useRef(false);

  const selectedTemplate: JournalTemplateItem | null = useMemo(
    () => findJournalTemplateById(workingStore, selectedId)
      ?? workingStore.customTemplates[0]
      ?? PRESET_JOURNAL_TEMPLATES[0],
    [selectedId, workingStore],
  );

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setWorkingStore(store);
      const nextId = (
        (initialTemplateId && findJournalTemplateById(store, initialTemplateId)?.id)
        ?? store.defaultTemplateId
        ?? store.customTemplates[0]?.id
        ?? PRESET_JOURNAL_TEMPLATES[0].id
      );
      const nextItem = findJournalTemplateById(store, nextId) ?? PRESET_JOURNAL_TEMPLATES[0];
      setSelectedId(nextItem.id);
      setDraftName(nextItem.name);
      setDraftContent(nextItem.content);
      setViewMode(nextItem.isPreset ? 'preview' : 'edit');
      setConfirmDeleteId(null);
      setHasUnsavedDraft(false);
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      setConfirmDeleteId(null);
    }
  }, [initialTemplateId, open, store]);

  const selectTemplate = (item: JournalTemplateItem, baseStore: JournalTemplateStore = workingStore) => {
    if (!selectedTemplate?.isPreset && selectedTemplate && hasUnsavedDraft) {
      const committed = upsertCustomTemplate(baseStore, {
        id: selectedTemplate.id,
        name: draftName,
        content: draftContent,
      });
      setWorkingStore(committed);
      onSaveStore(committed);
    }
    setSelectedId(item.id);
    setDraftName(item.name);
    setDraftContent(item.content);
    setViewMode(item.isPreset ? 'preview' : 'edit');
    setConfirmDeleteId(null);
    setHasUnsavedDraft(false);
  };

  const handleCreateTemplate = () => {
    let nextBase = workingStore;
    if (selectedTemplate && !selectedTemplate.isPreset && hasUnsavedDraft) {
      nextBase = upsertCustomTemplate(nextBase, {
        id: selectedTemplate.id,
        name: draftName,
        content: draftContent,
      });
    }
    const { store: updatedStore, created } = createCustomTemplate(nextBase);
    if (!onSaveStore(updatedStore)) return;
    setWorkingStore(updatedStore);
    setSelectedId(created.id);
    setDraftName(created.name);
    setDraftContent(created.content);
    setViewMode('edit');
    setConfirmDeleteId(null);
    setHasUnsavedDraft(false);
  };

  const handleDuplicateTemplate = (sourceId: string) => {
    let nextBase = workingStore;
    if (selectedTemplate && !selectedTemplate.isPreset && hasUnsavedDraft) {
      nextBase = upsertCustomTemplate(nextBase, {
        id: selectedTemplate.id,
        name: draftName,
        content: draftContent,
      });
    }
    const duplicated = duplicateJournalTemplate(nextBase, sourceId);
    if (!duplicated) return;
    if (!onSaveStore(duplicated.store)) return;
    setWorkingStore(duplicated.store);
    setSelectedId(duplicated.created.id);
    setDraftName(duplicated.created.name);
    setDraftContent(duplicated.created.content);
    setViewMode('edit');
    setConfirmDeleteId(null);
    setHasUnsavedDraft(false);
  };

  const handleDeleteTemplate = (templateId: string) => {
    const nextStore = deleteCustomTemplate(workingStore, templateId);
    if (!onSaveStore(nextStore)) return;
    setWorkingStore(nextStore);
    setConfirmDeleteId(null);
    if (selectedId === templateId) {
      const fallback = nextStore.customTemplates[0] ?? PRESET_JOURNAL_TEMPLATES[0];
      setSelectedId(fallback.id);
      setDraftName(fallback.name);
      setDraftContent(fallback.content);
      setViewMode(fallback.isPreset ? 'preview' : 'edit');
      setHasUnsavedDraft(false);
    }
  };

  const handleSaveCurrent = (): JournalTemplateStore | null => {
    if (!selectedTemplate || selectedTemplate.isPreset) return workingStore;
    const nextStore = upsertCustomTemplate(workingStore, {
      id: selectedTemplate.id,
      name: draftName,
      content: draftContent,
    });
    if (!onSaveStore(nextStore)) return null;
    setWorkingStore(nextStore);
    setHasUnsavedDraft(false);
    return nextStore;
  };

  const handleToggleDefault = (checked: boolean) => {
    if (!selectedTemplate) return;
    const baseStore = (!selectedTemplate.isPreset && hasUnsavedDraft)
      ? upsertCustomTemplate(workingStore, {
          id: selectedTemplate.id,
          name: draftName,
          content: draftContent,
        })
      : workingStore;
    const nextStore: JournalTemplateStore = {
      ...baseStore,
      defaultTemplateId: checked ? selectedTemplate.id : (
        baseStore.defaultTemplateId === selectedTemplate.id ? null : baseStore.defaultTemplateId
      ),
    };
    if (!onSaveStore(nextStore)) return;
    setWorkingStore(nextStore);
    setHasUnsavedDraft(false);
  };

  const handleToggleAutoApply = (checked: boolean) => {
    const baseStore = (selectedTemplate && !selectedTemplate.isPreset && hasUnsavedDraft)
      ? upsertCustomTemplate(workingStore, {
          id: selectedTemplate.id,
          name: draftName,
          content: draftContent,
        })
      : workingStore;
    const nextStore: JournalTemplateStore = {
      ...baseStore,
      autoApplyOnNewDay: checked,
    };
    if (!onSaveStore(nextStore)) return;
    setWorkingStore(nextStore);
    setHasUnsavedDraft(false);
  };

  const insertSnippet = (snippet: string) => {
    if (!selectedTemplate || selectedTemplate.isPreset) return;
    const el = textareaRef.current;
    if (!el) {
      setDraftContent((prev) => `${prev}${snippet}`);
      setHasUnsavedDraft(true);
      setViewMode('edit');
      return;
    }
    const start = el.selectionStart ?? draftContent.length;
    const end = el.selectionEnd ?? start;
    const nextText = `${draftContent.slice(0, start)}${snippet}${draftContent.slice(end)}`;
    setDraftContent(nextText);
    setHasUnsavedDraft(true);
    setViewMode('edit');
    window.requestAnimationFrame(() => {
      el.focus();
      const cursor = start + snippet.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const previewResolvedText = useMemo(
    () => resolveJournalTemplateVariables(
      selectedTemplate?.isPreset ? selectedTemplate.content : draftContent,
      context,
    ),
    [context, draftContent, selectedTemplate],
  );

  const handleApplyClick = () => {
    if (!selectedTemplate) return;
    if (!selectedTemplate.isPreset && hasUnsavedDraft) {
      if (!handleSaveCurrent()) return;
    }
    onApplyTemplate({
      name: selectedTemplate.isPreset ? selectedTemplate.name : (draftName.trim() || '未命名模板'),
      content: previewResolvedText,
    });
  };

  const isDefault = Boolean(selectedTemplate && workingStore.defaultTemplateId === selectedTemplate.id);
  const isPreset = Boolean(selectedTemplate?.isPreset);

  return (
    <PaperModal
      open={open}
      title="今日记录模板库"
      subtitle="管理多套复盘模板与动态数据芯片"
      kind="form"
      size="wide"
      width={920}
      fixedFooter
      onClose={onClose}
      closeLabel="关闭今日记录模板库"
      dataTestId="home-template-dialog"
      footer={(
        <div className="lm-htpl-footer">
          <div className="lm-htpl-footer__switches">
            <label className="lm-htpl-switch">
              <DSSwitch
                checked={isDefault}
                onChange={handleToggleDefault}
                aria-label="设为默认模板"
                data-testid="home-template-default-switch"
              />
              <span>设为默认</span>
            </label>
            <label className="lm-htpl-switch">
              <DSSwitch
                checked={workingStore.autoApplyOnNewDay}
                onChange={handleToggleAutoApply}
                aria-label="新的一天自动套用默认模板"
                data-testid="home-template-auto-apply-switch"
              />
              <span>新的一天自动套用</span>
            </label>
          </div>
          <div className="lm-htpl-footer__actions">
            <DSButton intent="solid" mode="outlined" onClick={onClose}>
              关闭
            </DSButton>
            {!isPreset ? (
              <DSButton
                intent="solid"
                mode="secondary"
                icon="check"
                data-testid="home-template-save-btn"
                onClick={handleSaveCurrent}
              >
                {hasUnsavedDraft ? '保存修改' : '已保存'}
              </DSButton>
            ) : null}
            <DSButton
              intent="themed"
              mode="primary"
              icon="file-text"
              data-testid="home-template-apply-btn"
              onClick={handleApplyClick}
            >
              套用到今日
            </DSButton>
          </div>
        </div>
      )}
    >
      <div className="lm-htpl-studio">
        <aside className="lm-htpl-sidebar" aria-label="模板列表">
          <DSButton
            intent="solid"
            mode="outlined"
            icon="plus"
            size="sm"
            className="lm-htpl-create-btn"
            data-testid="home-template-new-btn"
            onClick={handleCreateTemplate}
          >
            新建模板
          </DSButton>

          <div className="lm-htpl-group">
            <div className="lm-htpl-group__label">我的模板</div>
            {workingStore.customTemplates.length === 0 ? (
              <div className="lm-htpl-empty-tip">暂无自定义模板</div>
            ) : (
              workingStore.customTemplates.map((item) => {
                const active = selectedTemplate?.id === item.id;
                const itemIsDefault = workingStore.defaultTemplateId === item.id;
                const confirming = confirmDeleteId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`lm-htpl-item${active ? ' is-active' : ''}`}
                    data-testid={`home-template-item-${item.id}`}
                  >
                    <button
                      type="button"
                      className="lm-htpl-item__select"
                      onClick={() => selectTemplate(item)}
                    >
                      <span className="lm-htpl-item__name">{item.name}</span>
                      {itemIsDefault ? <span className="lm-htpl-badge">默认</span> : null}
                    </button>
                    {confirming ? (
                      <div className="lm-htpl-item__confirm">
                        <DSButton
                          size="sm"
                          intent="danger"
                          mode="primary"
                          data-testid={`home-template-delete-confirm-${item.id}`}
                          onClick={() => handleDeleteTemplate(item.id)}
                        >
                          删除
                        </DSButton>
                        <DSGhostButton
                          size="sm"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          取消
                        </DSGhostButton>
                      </div>
                    ) : (
                      <div className="lm-htpl-item__ops">
                        <DSGhostButton
                          size="sm"
                          iconOnly
                          aria-label={`复制 ${item.name}`}
                          title="复制模板"
                          icon={<FigmaIcon name="copy" size={13} />}
                          onClick={() => handleDuplicateTemplate(item.id)}
                        />
                        <DSGhostButton
                          size="sm"
                          iconOnly
                          aria-label={`删除 ${item.name}`}
                          title="删除模板"
                          icon={<FigmaIcon name="trash" size={13} />}
                          data-testid={`home-template-delete-${item.id}`}
                          onClick={() => setConfirmDeleteId(item.id)}
                        />
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="lm-htpl-group">
            <div className="lm-htpl-group__label">推荐预设</div>
            {PRESET_JOURNAL_TEMPLATES.map((item) => {
              const active = selectedTemplate?.id === item.id;
              const itemIsDefault = workingStore.defaultTemplateId === item.id;
              return (
                <div
                  key={item.id}
                  className={`lm-htpl-item${active ? ' is-active' : ''}`}
                  data-testid={`home-template-item-${item.id}`}
                >
                  <button
                    type="button"
                    className="lm-htpl-item__select"
                    onClick={() => selectTemplate(item)}
                  >
                    <span className="lm-htpl-item__name">{item.name}</span>
                    {itemIsDefault ? <span className="lm-htpl-badge">默认</span> : null}
                  </button>
                  <div className="lm-htpl-item__ops">
                    <DSGhostButton
                      size="sm"
                      iconOnly
                      aria-label={`复制并编辑 ${item.name}`}
                      title="复制并编辑"
                      icon={<FigmaIcon name="copy" size={13} />}
                      onClick={() => handleDuplicateTemplate(item.id)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        <section className="lm-htpl-editor" aria-label="模板编辑区">
          <div className="lm-htpl-editor__top">
            {isPreset ? (
              <div className="lm-htpl-preset-bar">
                <span className="lm-htpl-preset-bar__title">{selectedTemplate?.name}</span>
                <DSButton
                  size="sm"
                  intent="solid"
                  mode="outlined"
                  icon="copy"
                  data-testid="home-template-duplicate-preset-btn"
                  onClick={() => selectedTemplate && handleDuplicateTemplate(selectedTemplate.id)}
                >
                  复制并编辑
                </DSButton>
              </div>
            ) : (
              <DSInput
                size="md"
                value={draftName}
                placeholder="模板名称"
                aria-label="模板名称"
                data-testid="home-template-name-input"
                onChange={(event) => {
                  setDraftName(event.target.value);
                  setHasUnsavedDraft(true);
                }}
              />
            )}
            <DSSegmented
              size="sm"
              aria-label="编辑与预览切换"
              value={viewMode}
              onChange={(next) => setViewMode(next as 'edit' | 'preview')}
              options={[
                { value: 'edit', label: '编辑', disabled: isPreset },
                { value: 'preview', label: '实时预览' },
              ]}
            />
          </div>

          {!isPreset ? (
            <div className="lm-htpl-toolbars">
              <div className="lm-htpl-toolbar">
                {QUICK_FORMAT_SNIPPETS.map((tool) => (
                  <DSButton
                    key={tool.label}
                    size="sm"
                    intent="solid"
                    mode="outlined"
                    onClick={() => insertSnippet(tool.snippet)}
                  >
                    {tool.label}
                  </DSButton>
                ))}
              </div>
              <div className="lm-htpl-toolbar" aria-label="动态数据芯片">
                {JOURNAL_TEMPLATE_VARS.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    className="lm-htpl-chip"
                    data-testid={`home-template-chip-${chip.key}`}
                    title={`插入 ${chip.token}（当前示例：${chip.sample}）`}
                    onClick={() => insertSnippet(chip.token)}
                  >
                    <FigmaIcon name="plus" size={11} />
                    <span>{chip.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {viewMode === 'preview' || isPreset ? (
            <pre className="lm-htpl-preview" data-testid="home-template-preview">
              {previewResolvedText || '（模板内容为空）'}
            </pre>
          ) : (
            <DSTextarea
              ref={textareaRef}
              className="lm-htpl-textarea"
              value={draftContent}
              rows={14}
              placeholder="输入模板内容，或点击上方芯片插入动态数据..."
              aria-label="模板正文"
              data-testid="home-template-content-input"
              onChange={(event) => {
                setDraftContent(event.target.value);
                setHasUnsavedDraft(true);
              }}
            />
          )}
        </section>
      </div>
    </PaperModal>
  );
};

export default HomeTemplateStudioModal;
