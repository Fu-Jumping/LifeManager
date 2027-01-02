import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as AntdApp, Dropdown, Select, type MenuProps } from 'antd';

import {
  DSButton,
  DSInput,
  DSSegmented,
  DSSwitch,
  DSTextarea,
  FigmaIcon,
} from '../../components/design-system';
import { PaperModal, paperFloatingPanelClassNames } from '../../components/paper';
import {
  createCustomTemplate,
  deleteCustomTemplate,
  duplicateJournalTemplate,
  findJournalTemplateById,
  getHiddenPresetTemplates,
  getVisibleJournalTemplates,
  moveJournalTemplateOrder,
  resetPresetTemplate,
  resolveJournalTemplateVariables,
  setAutoApplyOnNewDay,
  setDefaultTemplateId,
  setPresetHidden,
  upsertJournalTemplate,
  type JournalTemplateContext,
  type JournalTemplateItem,
  type JournalTemplateStore,
} from '../../services/dailyJournalTemplates';
import {
  TemplateMarkdownPreview,
  TemplateRichEditor,
  type TemplateEditorToolbarMode,
  type TemplateRichEditorHandle,
} from '../../components/templates/TemplateRichEditor';
import '../../components/templates/JournalTemplateModals.css';

export interface HomeTemplateDraftSeed {
  name: string;
  content: string;
  sourceLabel?: string;
}

export interface HomeTemplateStudioModalProps {
  open: boolean;
  store: JournalTemplateStore;
  context: JournalTemplateContext;
  targetDate?: string;
  contextKind?: 'daily' | 'journal-library' | 'settings';
  /** 'manage'（默认）：主按钮为「完成」，次按钮为「套用」；'apply'：主按钮为「套用」 */
  entryMode?: 'manage' | 'apply';
  initialActiveTemplateId?: string | null;
  /** 从「存为模板」带入的待确认草稿（点击「存入模板库」后才写入，放弃不留垃圾） */
  initialDraft?: HomeTemplateDraftSeed | null;
  onSaveStore: (nextStore: JournalTemplateStore) => boolean | Promise<boolean>;
  onApplyTemplate?: (template: { name: string; content: string; alreadyResolved?: boolean }) => void;
  onClose: () => void;
}

type StudioViewMode = 'edit' | 'preview' | 'source';
type SaveStatus = 'idle' | 'saving' | 'saved' | 'dirty' | 'error';
type ActiveDraftMode = null | 'blank' | 'from-journal';

const DRAFT_ITEM_ID = '__lm_template_draft__';
const AUTO_SAVE_DELAY_MS = 400;

const formatNowHHMM = (): string => {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
};

const isPromiseLike = (value: boolean | Promise<boolean>): value is Promise<boolean> => (
  typeof value === 'object' && value !== null && typeof (value as Promise<boolean>).then === 'function'
);

const HomeTemplateStudioModal: React.FC<HomeTemplateStudioModalProps> = ({
  open,
  store,
  context,
  targetDate,
  contextKind = 'daily',
  entryMode = 'manage',
  initialActiveTemplateId,
  initialDraft = null,
  onSaveStore,
  onApplyTemplate,
  onClose,
}) => {
  const { message } = AntdApp.useApp();

  const [workingStore, setWorkingStore] = useState<JournalTemplateStore>(store);
  const [selectedId, setSelectedId] = useState<string>(() => {
    const visible = getVisibleJournalTemplates(store);
    return initialActiveTemplateId
      ?? store.defaultTemplateId
      ?? visible[0]?.id
      ?? '';
  });
  const [activeDraftMode, setActiveDraftMode] = useState<ActiveDraftMode>(null);
  const [draftSourceLabel, setDraftSourceLabel] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [viewMode, setViewMode] = useState<StudioViewMode>('edit');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [hiddenDrawerOpen, setHiddenDrawerOpen] = useState(false);
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const richEditorRef = useRef<TemplateRichEditorHandle | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const sourceTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const cancelDeleteBtnRef = useRef<HTMLButtonElement | null>(null);
  const closingFlushSeqRef = useRef<number | null>(null);

  const workingStoreRef = useRef(workingStore);
  const committedStoreRef = useRef(store);
  const latestIntendedStoreRef = useRef(store);
  const committedSeqRef = useRef(0);
  const rolledBackAtSeqRef = useRef<number | null>(null);
  const modalSessionSeqRef = useRef(0);
  const intendedDraftRef = useRef<{ templateId: string; revision: number } | null>(null);
  const selectedIdRef = useRef(selectedId);
  const activeDraftModeRef = useRef<ActiveDraftMode>(activeDraftMode);
  const draftNameRef = useRef(draftName);
  const draftContentRef = useRef(draftContent);
  const dirtyRef = useRef(hasUnsavedDraft);
  const draftRevisionRef = useRef(0);
  const storeMutationSeqRef = useRef(0);

  useEffect(() => {
    workingStoreRef.current = workingStore;
    selectedIdRef.current = selectedId;
    activeDraftModeRef.current = activeDraftMode;
    draftNameRef.current = draftName;
    draftContentRef.current = draftContent;
    dirtyRef.current = hasUnsavedDraft;
  }, [activeDraftMode, draftContent, draftName, hasUnsavedDraft, selectedId, workingStore]);

  const visibleTemplates = useMemo(
    () => getVisibleJournalTemplates(workingStore),
    [workingStore],
  );
  const hiddenPresets = useMemo(
    () => getHiddenPresetTemplates(workingStore),
    [workingStore],
  );

  const isInDraftMode = activeDraftMode !== null && selectedId === DRAFT_ITEM_ID;

  const selectedTemplate: JournalTemplateItem | null = useMemo(() => {
    if (isInDraftMode) return null;
    const hit = visibleTemplates.find((item) => item.id === selectedId);
    return hit ?? visibleTemplates[0] ?? null;
  }, [isInDraftMode, selectedId, visibleTemplates]);

  const clearAutoSaveTimer = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  }, []);

  const notifySuccess = useCallback((text: string) => {
    try {
      message?.success?.(text);
    } catch {
      // 孤立测试渲染时忽略上下文提示异常
    }
  }, [message]);

  const notifyWarning = useCallback((text: string) => {
    try {
      message?.warning?.(text);
    } catch {
      // 孤立测试渲染时忽略上下文提示异常
    }
  }, [message]);

  const notifyError = useCallback((text: string) => {
    try {
      message?.error?.(text);
    } catch {
      // 孤立测试渲染时忽略上下文提示异常
    }
  }, [message]);

  useEffect(() => () => clearAutoSaveTimer(), [clearAutoSaveTimer]);

  const selectFallbackFromStore = useCallback((targetStore: JournalTemplateStore) => {
    const visible = getVisibleJournalTemplates(targetStore);
    const nextItem = visible[0] ?? null;
    setActiveDraftMode(null);
    activeDraftModeRef.current = null;
    setDraftSourceLabel(null);
    if (nextItem) {
      setSelectedId(nextItem.id);
      selectedIdRef.current = nextItem.id;
      setDraftName(nextItem.name);
      draftNameRef.current = nextItem.name;
      setDraftContent(nextItem.content);
      draftContentRef.current = nextItem.content;
    } else {
      setSelectedId('');
      selectedIdRef.current = '';
      setDraftName('');
      draftNameRef.current = '';
      setDraftContent('');
      draftContentRef.current = '';
    }
    setViewMode('edit');
    setHasUnsavedDraft(false);
    dirtyRef.current = false;
  }, []);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      modalSessionSeqRef.current += 1;
      storeMutationSeqRef.current += 1;
      committedSeqRef.current = storeMutationSeqRef.current;
      committedStoreRef.current = store;
      latestIntendedStoreRef.current = store;
      rolledBackAtSeqRef.current = null;
      intendedDraftRef.current = null;
      clearAutoSaveTimer();
      closingFlushSeqRef.current = null;
      setWorkingStore(store);
      workingStoreRef.current = store;
      setSearchQuery('');
      setConfirmDeleteId(null);
      setHiddenDrawerOpen(false);
      setSaveStatus('idle');
      setLastSavedAt(null);

      if (initialDraft) {
        setActiveDraftMode('from-journal');
        activeDraftModeRef.current = 'from-journal';
        setDraftSourceLabel(initialDraft.sourceLabel ?? null);
        setSelectedId(DRAFT_ITEM_ID);
        selectedIdRef.current = DRAFT_ITEM_ID;
        setDraftName(initialDraft.name);
        draftNameRef.current = initialDraft.name;
        setDraftContent(initialDraft.content);
        draftContentRef.current = initialDraft.content;
        setViewMode('edit');
        setHasUnsavedDraft(false);
        dirtyRef.current = false;
        window.requestAnimationFrame(() => {
          nameInputRef.current?.focus();
          nameInputRef.current?.select();
        });
      } else {
        setActiveDraftMode(null);
        activeDraftModeRef.current = null;
        setDraftSourceLabel(null);
        const visible = getVisibleJournalTemplates(store);
        const preferred = (
          (initialActiveTemplateId && visible.find((item) => item.id === initialActiveTemplateId))
          ?? (store.defaultTemplateId && visible.find((item) => item.id === store.defaultTemplateId))
          ?? visible[0]
          ?? null
        );
        if (preferred) {
          setSelectedId(preferred.id);
          selectedIdRef.current = preferred.id;
          setDraftName(preferred.name);
          draftNameRef.current = preferred.name;
          setDraftContent(preferred.content);
          draftContentRef.current = preferred.content;
        } else {
          setSelectedId('');
          selectedIdRef.current = '';
          setDraftName('');
          draftNameRef.current = '';
          setDraftContent('');
          draftContentRef.current = '';
        }
        setViewMode('edit');
        setHasUnsavedDraft(false);
        dirtyRef.current = false;
        if (initialActiveTemplateId && preferred) {
          window.requestAnimationFrame(() => {
            nameInputRef.current?.focus();
            nameInputRef.current?.select();
          });
        }
      }
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      modalSessionSeqRef.current += 1;
      storeMutationSeqRef.current += 1;
      rolledBackAtSeqRef.current = null;
      intendedDraftRef.current = null;
      clearAutoSaveTimer();
      closingFlushSeqRef.current = null;
      setConfirmDeleteId(null);
      setActiveDraftMode(null);
      activeDraftModeRef.current = null;
    }
  }, [clearAutoSaveTimer, initialActiveTemplateId, initialDraft, open, store]);

  // 删除确认打开时自动聚焦「取消」按钮，并让 Esc 优先取消删除确认而不关闭整个模板库
  useEffect(() => {
    if (!open || !confirmDeleteId) return undefined;
    window.requestAnimationFrame(() => {
      cancelDeleteBtnRef.current?.focus();
    });
    const handleEscCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      setConfirmDeleteId(null);
    };
    window.addEventListener('keydown', handleEscCapture, true);
    return () => {
      window.removeEventListener('keydown', handleEscCapture, true);
    };
  }, [confirmDeleteId, open]);

  const commitStore = useCallback(async (nextStore: JournalTemplateStore): Promise<boolean> => {
    try {
      const result = await onSaveStore(nextStore);
      return result !== false;
    } catch {
      return false;
    }
  }, [onSaveStore]);

  const applyStoreMutation = useCallback(async (
    nextStore: JournalTemplateStore,
    options?: {
      errorMessage?: string;
      intendedDraft?: { templateId: string; revision: number } | null;
      onCommitted?: (committed: JournalTemplateStore) => void;
    },
  ): Promise<boolean> => {
    const sessionSeq = modalSessionSeqRef.current;
    const mutationSeq = ++storeMutationSeqRef.current;
    rolledBackAtSeqRef.current = null;
    latestIntendedStoreRef.current = nextStore;
    if (options && 'intendedDraft' in options) {
      intendedDraftRef.current = options.intendedDraft ?? null;
    }
    setSaveStatus('saving');
    const ok = await commitStore(nextStore);
    if (ok && sessionSeq === modalSessionSeqRef.current && mutationSeq > committedSeqRef.current) {
      committedSeqRef.current = mutationSeq;
      committedStoreRef.current = nextStore;
      if (
        mutationSeq !== storeMutationSeqRef.current
        && rolledBackAtSeqRef.current === storeMutationSeqRef.current
      ) {
        latestIntendedStoreRef.current = committedStoreRef.current;
        setWorkingStore(committedStoreRef.current);
        workingStoreRef.current = committedStoreRef.current;
      }
    }
    if (sessionSeq !== modalSessionSeqRef.current || mutationSeq !== storeMutationSeqRef.current) {
      return false;
    }
    if (!ok) {
      rolledBackAtSeqRef.current = mutationSeq;
      latestIntendedStoreRef.current = committedStoreRef.current;
      intendedDraftRef.current = null;
      setWorkingStore(committedStoreRef.current);
      workingStoreRef.current = committedStoreRef.current;
      setSaveStatus('error');
      notifyError(options?.errorMessage ?? '模板保存失败，请重试');
      return false;
    }
    setWorkingStore(nextStore);
    workingStoreRef.current = nextStore;
    setLastSavedAt(formatNowHHMM());
    options?.onCommitted?.(nextStore);
    return true;
  }, [commitStore, notifyError]);

  const flushDraft = useCallback(async (options?: { normalizeBlankName?: boolean }): Promise<boolean> => {
    clearAutoSaveTimer();

    // 从「存为模板」带入的草稿需用户显式点击「存入模板库」才落盘，不自动静默写库
    if (activeDraftModeRef.current === 'from-journal') {
      return true;
    }

    // 「新建模板」空白草稿：若用户未输入任何内容，直接保持不落库；有输入时晋升为正式自定义模板
    if (activeDraftModeRef.current === 'blank') {
      const rawName = draftNameRef.current.trim();
      const rawContent = draftContentRef.current;
      if (!rawName && !rawContent.trim()) {
        setHasUnsavedDraft(false);
        dirtyRef.current = false;
        setSaveStatus('idle');
        return true;
      }
      const revisionAtStart = draftRevisionRef.current;
      const { store: nextStore, created } = createCustomTemplate(latestIntendedStoreRef.current, {
        name: rawName || '新建模板',
        content: rawContent,
      });
      const ok = await applyStoreMutation(nextStore, {
        errorMessage: '保存新模板失败，请重试',
        intendedDraft: { templateId: created.id, revision: revisionAtStart },
        onCommitted: () => {
          setActiveDraftMode(null);
          activeDraftModeRef.current = null;
          setSelectedId(created.id);
          selectedIdRef.current = created.id;
          if (!rawName) {
            setDraftName(created.name);
            draftNameRef.current = created.name;
          }
          if (draftRevisionRef.current === revisionAtStart) {
            setHasUnsavedDraft(false);
            dirtyRef.current = false;
            setSaveStatus('saved');
          } else {
            setSaveStatus('dirty');
          }
        },
      });
      return ok;
    }

    const active = findJournalTemplateById(latestIntendedStoreRef.current, selectedIdRef.current);
    if (!active || !dirtyRef.current) {
      return true;
    }

    const revisionAtStart = draftRevisionRef.current;
    const rawName = draftNameRef.current;
    const normalizedName = rawName.trim() || (active.isPreset ? active.name : '未命名模板');
    const contentToSave = draftContentRef.current;

    if (options?.normalizeBlankName && !rawName.trim()) {
      setDraftName(normalizedName);
      draftNameRef.current = normalizedName;
    }

    const nextStore = upsertJournalTemplate(latestIntendedStoreRef.current, {
      id: active.id,
      name: normalizedName,
      content: contentToSave,
    });

    return applyStoreMutation(nextStore, {
      errorMessage: '模板保存失败，请检查只读状态或重试',
      intendedDraft: { templateId: active.id, revision: revisionAtStart },
      onCommitted: () => {
        if (draftRevisionRef.current === revisionAtStart) {
          setHasUnsavedDraft(false);
          dirtyRef.current = false;
          setSaveStatus('saved');
        } else {
          setSaveStatus('dirty');
        }
      },
    });
  }, [applyStoreMutation, clearAutoSaveTimer]);

  const scheduleAutoSave = useCallback(() => {
    clearAutoSaveTimer();
    if (activeDraftModeRef.current === 'from-journal') {
      return;
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void flushDraft();
    }, AUTO_SAVE_DELAY_MS);
  }, [clearAutoSaveTimer, flushDraft]);

  const markDraftChanged = useCallback((nextName: string, nextContent: string) => {
    draftRevisionRef.current += 1;
    setDraftName(nextName);
    draftNameRef.current = nextName;
    setDraftContent(nextContent);
    draftContentRef.current = nextContent;
    setHasUnsavedDraft(true);
    dirtyRef.current = true;
    setSaveStatus(activeDraftModeRef.current === 'from-journal' ? 'idle' : 'dirty');
    scheduleAutoSave();
  }, [scheduleAutoSave]);

  const handleConfirmStagedDraft = async (): Promise<JournalTemplateItem | null> => {
    const rawName = draftNameRef.current.trim();
    const rawContent = draftContentRef.current;
    if (!rawContent.trim()) {
      notifyWarning('模板正文为空，请先输入内容再存入模板库');
      return null;
    }
    const { store: nextStore, created } = createCustomTemplate(latestIntendedStoreRef.current, {
      name: rawName || '我的记录模板',
      content: rawContent,
    });
    const ok = await applyStoreMutation(nextStore, {
      errorMessage: '存入模板库失败，请重试',
      onCommitted: () => {
        setActiveDraftMode(null);
        activeDraftModeRef.current = null;
        setDraftSourceLabel(null);
        setSelectedId(created.id);
        selectedIdRef.current = created.id;
        setDraftName(created.name);
        draftNameRef.current = created.name;
        setDraftContent(created.content);
        draftContentRef.current = created.content;
        setHasUnsavedDraft(false);
        dirtyRef.current = false;
        setSaveStatus('saved');
      },
    });
    if (!ok) return null;
    notifySuccess(`已存入模板「${created.name}」`);
    return created;
  };

  const handleDiscardStagedDraft = () => {
    clearAutoSaveTimer();
    selectFallbackFromStore(latestIntendedStoreRef.current);
    setSaveStatus('idle');
  };

  const handleSelectTemplate = async (item: JournalTemplateItem) => {
    if (item.id === selectedIdRef.current && activeDraftModeRef.current === null) {
      return;
    }
    const sessionSeq = modalSessionSeqRef.current;
    if (activeDraftModeRef.current === 'from-journal') {
      setActiveDraftMode(null);
      activeDraftModeRef.current = null;
      setDraftSourceLabel(null);
    } else if (dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const latestItem = findJournalTemplateById(latestIntendedStoreRef.current, item.id);
    if (!latestItem) return;
    setActiveDraftMode(null);
    activeDraftModeRef.current = null;
    setSelectedId(latestItem.id);
    selectedIdRef.current = latestItem.id;
    setDraftName(latestItem.name);
    draftNameRef.current = latestItem.name;
    setDraftContent(latestItem.content);
    draftContentRef.current = latestItem.content;
    setConfirmDeleteId(null);
    setHasUnsavedDraft(false);
    dirtyRef.current = false;
    setSaveStatus('idle');
  };

  const handleStartNewTemplateDraft = async () => {
    const sessionSeq = modalSessionSeqRef.current;
    if (activeDraftModeRef.current === 'blank') {
      nameInputRef.current?.focus();
      return;
    }
    if (activeDraftModeRef.current !== 'from-journal' && dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    setActiveDraftMode('blank');
    activeDraftModeRef.current = 'blank';
    setDraftSourceLabel(null);
    setSelectedId(DRAFT_ITEM_ID);
    selectedIdRef.current = DRAFT_ITEM_ID;
    setDraftName('');
    draftNameRef.current = '';
    setDraftContent('');
    draftContentRef.current = '';
    setViewMode('edit');
    setConfirmDeleteId(null);
    setHasUnsavedDraft(false);
    dirtyRef.current = false;
    setSaveStatus('idle');
    window.requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });
  };

  const handleDuplicateTemplate = async (sourceId: string) => {
    const sessionSeq = modalSessionSeqRef.current;
    if (activeDraftModeRef.current !== 'from-journal' && dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const duplicated = duplicateJournalTemplate(latestIntendedStoreRef.current, sourceId);
    if (!duplicated) return;
    const ok = await applyStoreMutation(duplicated.store, {
      errorMessage: '复制模板失败，请重试',
      onCommitted: () => {
        setActiveDraftMode(null);
        activeDraftModeRef.current = null;
        setDraftSourceLabel(null);
        setSelectedId(duplicated.created.id);
        selectedIdRef.current = duplicated.created.id;
        setDraftName(duplicated.created.name);
        draftNameRef.current = duplicated.created.name;
        setDraftContent(duplicated.created.content);
        draftContentRef.current = duplicated.created.content;
        setViewMode('edit');
        setConfirmDeleteId(null);
        setHasUnsavedDraft(false);
        dirtyRef.current = false;
        setSaveStatus('saved');
      },
    });
    if (!ok) return;
    notifySuccess(`已复制模板「${duplicated.created.name}」`);
    window.requestAnimationFrame(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    });
  };

  const handleResetPreset = async (presetId: string) => {
    clearAutoSaveTimer();
    const nextStore = resetPresetTemplate(latestIntendedStoreRef.current, presetId);
    const ok = await applyStoreMutation(nextStore, {
      errorMessage: '恢复初始预设失败，请重试',
      onCommitted: (committed) => {
        if (selectedIdRef.current === presetId) {
          const restored = findJournalTemplateById(committed, presetId);
          if (restored) {
            setDraftName(restored.name);
            draftNameRef.current = restored.name;
            setDraftContent(restored.content);
            draftContentRef.current = restored.content;
            setHasUnsavedDraft(false);
            dirtyRef.current = false;
          }
        }
        setSaveStatus('saved');
      },
    });
    if (ok) {
      notifySuccess('已恢复初始预设内容');
    }
  };

  const handleSetPresetHidden = async (presetId: string, hidden: boolean) => {
    const sessionSeq = modalSessionSeqRef.current;
    const target = findJournalTemplateById(latestIntendedStoreRef.current, presetId);
    if (activeDraftModeRef.current !== 'from-journal' && dirtyRef.current && selectedIdRef.current !== presetId) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    } else if (selectedIdRef.current === presetId) {
      clearAutoSaveTimer();
    }
    const nextStore = setPresetHidden(latestIntendedStoreRef.current, presetId, hidden);
    const ok = await applyStoreMutation(nextStore, {
      errorMessage: hidden ? '隐藏预设失败，请重试' : '恢复预设显示失败，请重试',
      onCommitted: (committed) => {
        if (hidden && selectedIdRef.current === presetId) {
          selectFallbackFromStore(committed);
        } else if (!hidden && !selectedIdRef.current) {
          const restored = findJournalTemplateById(committed, presetId);
          if (restored) {
            setSelectedId(restored.id);
            selectedIdRef.current = restored.id;
            setDraftName(restored.name);
            draftNameRef.current = restored.name;
            setDraftContent(restored.content);
            draftContentRef.current = restored.content;
          }
        }
        setSaveStatus('saved');
      },
    });
    if (ok) {
      notifySuccess(hidden
        ? `已隐藏预设「${target?.name ?? ''}」，可随时在左下角恢复`
        : `已恢复显示「${target?.name ?? ''}」`);
    }
  };

  const handleMoveOrder = async (templateId: string, direction: 'up' | 'down') => {
    const sessionSeq = modalSessionSeqRef.current;
    if (activeDraftModeRef.current !== 'from-journal' && dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const nextStore = moveJournalTemplateOrder(latestIntendedStoreRef.current, templateId, direction);
    if (nextStore === latestIntendedStoreRef.current) return;
    await applyStoreMutation(nextStore, {
      errorMessage: '调整顺序失败，请重试',
      onCommitted: () => {
        setSaveStatus('saved');
      },
    });
  };

  const handleDeleteTemplate = async (templateId: string) => {
    const target = latestIntendedStoreRef.current.customTemplates.find((item) => item.id === templateId);
    clearAutoSaveTimer();
    const nextStore = deleteCustomTemplate(latestIntendedStoreRef.current, templateId);
    if (intendedDraftRef.current?.templateId === templateId) {
      intendedDraftRef.current = null;
    }
    const ok = await applyStoreMutation(nextStore, {
      errorMessage: '删除模板失败，请重试',
      onCommitted: (committed) => {
        setConfirmDeleteId(null);
        if (selectedIdRef.current === templateId) {
          selectFallbackFromStore(committed);
          setSaveStatus('saved');
        } else if (dirtyRef.current) {
          const persistedDraft = intendedDraftRef.current;
          if (
            persistedDraft
            && persistedDraft.templateId === selectedIdRef.current
            && persistedDraft.revision === draftRevisionRef.current
          ) {
            setHasUnsavedDraft(false);
            dirtyRef.current = false;
            setSaveStatus('saved');
          } else {
            setSaveStatus('dirty');
            scheduleAutoSave();
          }
        } else {
          setSaveStatus('saved');
        }
      },
    });
    if (ok) {
      notifySuccess(target ? `已删除模板「${target.name}」` : '已删除模板');
    }
  };

  const handleToggleDefault = async (checked: boolean, overrideId?: string) => {
    const targetId = overrideId ?? selectedTemplate?.id;
    if (!targetId) return;
    const sessionSeq = modalSessionSeqRef.current;
    if (activeDraftModeRef.current !== 'from-journal' && dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const wasAutoApply = latestIntendedStoreRef.current.autoApplyOnNewDay;
    const nextStore = setDefaultTemplateId(
      latestIntendedStoreRef.current,
      checked ? targetId : null,
    );
    const ok = await applyStoreMutation(nextStore, {
      errorMessage: '更新默认模板失败，请重试',
      onCommitted: () => {
        setSaveStatus('saved');
      },
    });
    if (!ok) return;
    const targetItem = findJournalTemplateById(nextStore, targetId);
    if (checked && targetItem) {
      notifySuccess(`已将「${targetItem.name}」设为默认模板`);
    } else if (wasAutoApply) {
      notifySuccess('已取消默认模板，新的一天将空白开始');
    } else {
      notifySuccess('已取消默认模板');
    }
  };

  const handleSelectDefaultTemplate = async (nextDefaultId: string) => {
    const sessionSeq = modalSessionSeqRef.current;
    if (activeDraftModeRef.current !== 'from-journal' && dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const nextStore = setDefaultTemplateId(latestIntendedStoreRef.current, nextDefaultId, {
      enableAutoApply: latestIntendedStoreRef.current.autoApplyOnNewDay,
    });
    const ok = await applyStoreMutation(nextStore, {
      errorMessage: '切换默认模板失败，请重试',
      onCommitted: () => {
        setSaveStatus('saved');
      },
    });
    if (ok) {
      const hit = findJournalTemplateById(nextStore, nextDefaultId);
      if (hit) notifySuccess(`默认模板已切换为「${hit.name}」`);
    }
  };

  const handleToggleAutoApply = async (checked: boolean) => {
    const sessionSeq = modalSessionSeqRef.current;
    if (activeDraftModeRef.current !== 'from-journal' && dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const preferredId = selectedTemplate?.id ?? null;
    const nextStore = setAutoApplyOnNewDay(latestIntendedStoreRef.current, checked, preferredId);
    if (checked && !nextStore.defaultTemplateId) {
      notifyWarning('请先新建或恢复至少一个可见模板');
      return;
    }
    const ok = await applyStoreMutation(nextStore, {
      errorMessage: '更新自动套用开关失败，请重试',
      onCommitted: () => {
        setSaveStatus('saved');
      },
    });
    if (!ok) return;
    if (checked) {
      const defaultItem = findJournalTemplateById(nextStore, nextStore.defaultTemplateId);
      notifySuccess(defaultItem
        ? `已开启新的一天自动套用（默认：${defaultItem.name}）`
        : '已开启新的一天自动套用');
    } else {
      notifySuccess('已关闭自动套用，新的一天将空白开始');
    }
  };

  const handleManualSave = () => {
    if (activeDraftModeRef.current === 'from-journal') {
      void handleConfirmStagedDraft();
      return;
    }
    void flushDraft({ normalizeBlankName: true });
  };

  const handleBeforeClose = useCallback((): boolean => {
    clearAutoSaveTimer();

    // 「存为模板」未确认草稿或空「新建模板」草稿关闭时直接放弃，不产生垃圾条目
    if (activeDraftModeRef.current === 'from-journal') {
      return true;
    }
    if (activeDraftModeRef.current === 'blank') {
      if (!draftNameRef.current.trim() && !draftContentRef.current.trim()) {
        return true;
      }
    } else {
      const active = findJournalTemplateById(latestIntendedStoreRef.current, selectedIdRef.current);
      if (!active || !dirtyRef.current) {
        return true;
      }
    }

    if (
      closingFlushSeqRef.current !== null
      && closingFlushSeqRef.current === storeMutationSeqRef.current
    ) {
      return false;
    }

    const sessionSeq = modalSessionSeqRef.current;
    const revisionAtStart = draftRevisionRef.current;
    let nextStore: JournalTemplateStore;
    let trackedId = selectedIdRef.current;

    if (activeDraftModeRef.current === 'blank') {
      const { store: createdStore, created } = createCustomTemplate(latestIntendedStoreRef.current, {
        name: draftNameRef.current.trim() || '新建模板',
        content: draftContentRef.current,
      });
      nextStore = createdStore;
      trackedId = created.id;
    } else {
      const active = findJournalTemplateById(latestIntendedStoreRef.current, selectedIdRef.current);
      if (!active) return true;
      const rawName = draftNameRef.current;
      const normalizedName = rawName.trim() || (active.isPreset ? active.name : '未命名模板');
      if (!rawName.trim()) {
        setDraftName(normalizedName);
        draftNameRef.current = normalizedName;
      }
      nextStore = upsertJournalTemplate(latestIntendedStoreRef.current, {
        id: active.id,
        name: normalizedName,
        content: draftContentRef.current,
      });
    }

    const mutationSeq = ++storeMutationSeqRef.current;
    rolledBackAtSeqRef.current = null;
    latestIntendedStoreRef.current = nextStore;
    intendedDraftRef.current = { templateId: trackedId, revision: revisionAtStart };

    let maybeResult: boolean | Promise<boolean>;
    try {
      maybeResult = onSaveStore(nextStore);
    } catch {
      rolledBackAtSeqRef.current = mutationSeq;
      latestIntendedStoreRef.current = committedStoreRef.current;
      intendedDraftRef.current = null;
      setWorkingStore(committedStoreRef.current);
      workingStoreRef.current = committedStoreRef.current;
      setSaveStatus('error');
      notifyError('保存失败，未关闭模板库以免丢稿');
      return false;
    }

    if (isPromiseLike(maybeResult)) {
      closingFlushSeqRef.current = mutationSeq;
      setSaveStatus('saving');
      void maybeResult
        .then((ok) => {
          if (closingFlushSeqRef.current === mutationSeq) {
            closingFlushSeqRef.current = null;
          }
          if (ok && sessionSeq === modalSessionSeqRef.current && mutationSeq > committedSeqRef.current) {
            committedSeqRef.current = mutationSeq;
            committedStoreRef.current = nextStore;
            if (
              mutationSeq !== storeMutationSeqRef.current
              && rolledBackAtSeqRef.current === storeMutationSeqRef.current
            ) {
              latestIntendedStoreRef.current = committedStoreRef.current;
              setWorkingStore(committedStoreRef.current);
              workingStoreRef.current = committedStoreRef.current;
            }
          }
          if (sessionSeq !== modalSessionSeqRef.current || mutationSeq !== storeMutationSeqRef.current) {
            return;
          }
          if (!ok) {
            rolledBackAtSeqRef.current = mutationSeq;
            latestIntendedStoreRef.current = committedStoreRef.current;
            intendedDraftRef.current = null;
            setWorkingStore(committedStoreRef.current);
            workingStoreRef.current = committedStoreRef.current;
            setSaveStatus('error');
            notifyError('保存失败，未关闭模板库以免丢稿');
            return;
          }
          setWorkingStore(nextStore);
          workingStoreRef.current = nextStore;
          setLastSavedAt(formatNowHHMM());
          if (activeDraftModeRef.current === 'blank') {
            setActiveDraftMode(null);
            activeDraftModeRef.current = null;
            setSelectedId(trackedId);
            selectedIdRef.current = trackedId;
          }
          if (draftRevisionRef.current !== revisionAtStart) {
            setHasUnsavedDraft(true);
            dirtyRef.current = true;
            setSaveStatus('dirty');
            scheduleAutoSave();
            return;
          }
          setHasUnsavedDraft(false);
          dirtyRef.current = false;
          setSaveStatus('saved');
          onClose();
        })
        .catch(() => {
          if (closingFlushSeqRef.current === mutationSeq) {
            closingFlushSeqRef.current = null;
          }
          if (sessionSeq !== modalSessionSeqRef.current || mutationSeq !== storeMutationSeqRef.current) {
            return;
          }
          rolledBackAtSeqRef.current = mutationSeq;
          latestIntendedStoreRef.current = committedStoreRef.current;
          intendedDraftRef.current = null;
          setWorkingStore(committedStoreRef.current);
          workingStoreRef.current = committedStoreRef.current;
          setSaveStatus('error');
          notifyError('保存失败，未关闭模板库以免丢稿');
        });
      return false;
    }

    if (!maybeResult) {
      rolledBackAtSeqRef.current = mutationSeq;
      latestIntendedStoreRef.current = committedStoreRef.current;
      intendedDraftRef.current = null;
      setWorkingStore(committedStoreRef.current);
      workingStoreRef.current = committedStoreRef.current;
      setSaveStatus('error');
      notifyError('保存失败，未关闭模板库以免丢稿');
      return false;
    }

    committedSeqRef.current = mutationSeq;
    committedStoreRef.current = nextStore;
    setWorkingStore(nextStore);
    workingStoreRef.current = nextStore;
    setHasUnsavedDraft(false);
    dirtyRef.current = false;
    setLastSavedAt(formatNowHHMM());
    setSaveStatus('saved');
    return true;
  }, [clearAutoSaveTimer, notifyError, onClose, onSaveStore, scheduleAutoSave]);

  const handleRequestClose = useCallback(() => {
    if (handleBeforeClose()) {
      onClose();
    }
  }, [handleBeforeClose, onClose]);

  const handleInsertVarInSource = useCallback((token: string) => {
    const textarea = sourceTextareaRef.current;
    const currentVal = draftContentRef.current;
    if (!textarea) {
      markDraftChanged(draftNameRef.current, `${currentVal}${token}`);
      return;
    }
    const start = textarea.selectionStart ?? currentVal.length;
    const end = textarea.selectionEnd ?? start;
    const next = `${currentVal.slice(0, start)}${token}${currentVal.slice(end)}`;
    markDraftChanged(draftNameRef.current, next);
    window.requestAnimationFrame(() => {
      textarea.focus();
      const nextPos = start + token.length;
      textarea.setSelectionRange(nextPos, nextPos);
    });
  }, [markDraftChanged]);

  const handleSourceKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopPropagation();
      handleManualSave();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      const target = event.currentTarget;
      const currentValue = target.value;
      const start = target.selectionStart ?? currentValue.length;
      const end = target.selectionEnd ?? start;
      const next = `${currentValue.slice(0, start)}  ${currentValue.slice(end)}`;
      markDraftChanged(draftNameRef.current, next);
      window.requestAnimationFrame(() => {
        target.setSelectionRange(start + 2, start + 2);
      });
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredVisibleTemplates = useMemo(
    () => (normalizedQuery
      ? visibleTemplates.filter((item) => (
          item.name.toLowerCase().includes(normalizedQuery)
          || item.content.toLowerCase().includes(normalizedQuery)
        ))
      : visibleTemplates),
    [normalizedQuery, visibleTemplates],
  );

  const handleApplyClick = async () => {
    if (!onApplyTemplate) return;
    if (!draftContentRef.current.trim()) {
      notifyWarning('当前模板内容为空，请先编辑内容后再套用');
      return;
    }
    const sessionSeq = modalSessionSeqRef.current;
    let finalName = draftNameRef.current.trim() || selectedTemplate?.name || '未命名模板';

    if (activeDraftModeRef.current === 'from-journal') {
      const created = await handleConfirmStagedDraft();
      if (!created || sessionSeq !== modalSessionSeqRef.current) return;
      finalName = created.name;
    } else if (activeDraftModeRef.current === 'blank' || dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
      finalName = draftNameRef.current.trim() || '未命名模板';
    }

    const resolvedContent = resolveJournalTemplateVariables(draftContentRef.current, context);
    onApplyTemplate({
      name: finalName,
      content: resolvedContent,
      alreadyResolved: true,
    });
  };

  const isDefault = Boolean(selectedTemplate && workingStore.defaultTemplateId === selectedTemplate.id);
  const canApplyTarget = Boolean(onApplyTemplate && contextKind !== 'settings');
  const hasEditorTarget = isInDraftMode || Boolean(selectedTemplate);
  const isDraftContentBlank = !draftContent.trim();

  const toolbarMode: TemplateEditorToolbarMode = viewMode === 'edit'
    ? 'full'
    : (viewMode === 'source' ? 'vars-only' : 'hidden');

  const modalTitle = contextKind === 'journal-library' ? '日记模板库' : '记录模板库';
  const modalSubtitle = targetDate && contextKind !== 'settings'
    ? `${targetDate} · 编辑模板、调整顺序与自动套用设置`
    : '编辑模板、调整顺序与自动套用设置';
  const applyBtnLabel = contextKind === 'journal-library'
    ? '套用到当前日记'
    : (targetDate ? `套用到 ${targetDate}` : '套用到当前日期');
  const closeAriaLabel = contextKind === 'journal-library' ? '关闭日记模板库' : '关闭记录模板库';
  const previewDateLabel = targetDate || context.date;

  let statusLabel = '修改自动保存';
  if (activeDraftMode === 'from-journal') {
    statusLabel = '尚未存入模板库';
  } else if (activeDraftMode === 'blank' && !draftName.trim() && !draftContent.trim()) {
    statusLabel = '输入名称或正文后自动保存';
  } else if (saveStatus === 'saving') {
    statusLabel = '正在保存…';
  } else if (saveStatus === 'error') {
    statusLabel = '保存失败';
  } else if (hasUnsavedDraft) {
    statusLabel = '正在等待保存…';
  } else if (lastSavedAt) {
    statusLabel = `已自动保存 · ${lastSavedAt}`;
  }

  const buildRowMenu = (item: JournalTemplateItem, idx: number, total: number): MenuProps => {
    const itemIsDefault = workingStore.defaultTemplateId === item.id;
    const items: MenuProps['items'] = [
      {
        key: 'toggle-default',
        label: itemIsDefault ? '取消默认模板' : '设为默认模板',
        icon: <FigmaIcon name="star" size={13} />,
      },
      {
        key: 'move-up',
        label: '上移',
        icon: <FigmaIcon name="arrow-up" size={13} />,
        disabled: Boolean(normalizedQuery) || idx === 0,
      },
      {
        key: 'move-down',
        label: '下移',
        icon: <FigmaIcon name="arrow-down" size={13} />,
        disabled: Boolean(normalizedQuery) || idx >= total - 1,
      },
      {
        key: 'duplicate',
        label: '复制一份',
        icon: <FigmaIcon name="copy" size={13} />,
      },
      ...(item.isPreset && item.isModifiedPreset
        ? [{
            key: 'reset-preset',
            label: '恢复初始内容',
            icon: <FigmaIcon name="undo" size={13} />,
          }]
        : []),
      { type: 'divider' as const },
      item.isPreset
        ? {
            key: 'hide-preset',
            label: '隐藏此预设',
            icon: <FigmaIcon name="eye-off" size={13} />,
          }
        : {
            key: 'delete',
            label: '删除模板',
            icon: <FigmaIcon name="trash" size={13} />,
            danger: true,
          },
    ];

    return {
      items,
      onClick: ({ key, domEvent }) => {
        domEvent.stopPropagation();
        if (key === 'toggle-default') void handleToggleDefault(!itemIsDefault, item.id);
        if (key === 'move-up') void handleMoveOrder(item.id, 'up');
        if (key === 'move-down') void handleMoveOrder(item.id, 'down');
        if (key === 'duplicate') void handleDuplicateTemplate(item.id);
        if (key === 'reset-preset') void handleResetPreset(item.id);
        if (key === 'hide-preset') void handleSetPresetHidden(item.id, true);
        if (key === 'delete') setConfirmDeleteId(item.id);
      },
    };
  };

  return (
    <PaperModal
      open={open}
      title={modalTitle}
      subtitle={modalSubtitle}
      kind="form"
      size="wide"
      width="min(940px, calc(100dvw - 32px))"
      stackLevel={2}
      fixedFooter
      onBeforeClose={handleBeforeClose}
      onClose={onClose}
      closeLabel={closeAriaLabel}
      dataTestId="home-template-dialog"
      footer={(
        <div className="lm-htpl-footer">
          <div className="lm-htpl-footer__left">
            <span
              className={`lm-htpl-status-text${saveStatus === 'error' ? ' is-error' : ''}`}
              data-testid="home-template-save-status"
            >
              {statusLabel}
            </span>
            {saveStatus === 'error' ? (
              <DSButton
                size="sm"
                intent="danger"
                mode="outlined"
                icon="refresh"
                data-testid="home-template-retry-save-btn"
                onClick={handleManualSave}
              >
                重试保存
              </DSButton>
            ) : null}
          </div>
          <div className="lm-htpl-footer__actions">
            {canApplyTarget ? (
              entryMode === 'apply' ? (
                <>
                  <DSButton intent="solid" mode="outlined" onClick={handleRequestClose}>
                    关闭
                  </DSButton>
                  <DSButton
                    intent="themed"
                    mode="primary"
                    icon="file-text"
                    disabled={!hasEditorTarget || isDraftContentBlank}
                    data-testid="home-template-apply-btn"
                    onClick={() => { void handleApplyClick(); }}
                  >
                    {applyBtnLabel}
                  </DSButton>
                </>
              ) : (
                <>
                  <DSButton
                    intent="solid"
                    mode="outlined"
                    icon="file-text"
                    disabled={!hasEditorTarget || isDraftContentBlank}
                    data-testid="home-template-apply-btn"
                    onClick={() => { void handleApplyClick(); }}
                  >
                    {applyBtnLabel}
                  </DSButton>
                  <DSButton
                    intent="themed"
                    mode="primary"
                    icon="check"
                    data-testid="home-template-done-btn"
                    onClick={handleRequestClose}
                  >
                    完成
                  </DSButton>
                </>
              )
            ) : (
              <DSButton
                intent="themed"
                mode="primary"
                icon="check"
                data-testid="home-template-done-btn"
                onClick={handleRequestClose}
              >
                完成
              </DSButton>
            )}
          </div>
        </div>
      )}
    >
      <div className="lm-htpl-root">
        {/* 顶部全局自动套用条 */}
        <div className="lm-htpl-global-bar" data-testid="home-template-global-bar">
          <div className="lm-htpl-global-bar__left">
            <label className="lm-htpl-switch">
              <DSSwitch
                checked={workingStore.autoApplyOnNewDay}
                disabled={visibleTemplates.length === 0 && !workingStore.autoApplyOnNewDay}
                onChange={(checked) => { void handleToggleAutoApply(checked); }}
                aria-label="新的一天自动套用默认模板"
                data-testid="home-template-auto-apply-switch"
              />
              <span>新的一天自动套用</span>
            </label>
          </div>
          {workingStore.autoApplyOnNewDay ? (
            <div className="lm-htpl-global-bar__picker">
              <span className="lm-htpl-global-bar__label">默认模板</span>
              <Select
                size="small"
                value={workingStore.defaultTemplateId ?? undefined}
                placeholder="选择默认模板"
                aria-label="选择每日自动套用的默认模板"
                data-testid="home-template-default-select"
                className="lm-htpl-global-bar__select"
                classNames={{ popup: { root: paperFloatingPanelClassNames.select } }}
                options={visibleTemplates.map((tpl) => ({
                  value: tpl.id,
                  label: tpl.name,
                }))}
                onChange={(nextId) => { void handleSelectDefaultTemplate(nextId); }}
              />
            </div>
          ) : (
            <span className="lm-htpl-global-bar__state" data-testid="home-template-blank-state">
              新的一天默认空白开始
            </span>
          )}
        </div>

        <div className="lm-htpl-studio">
          <aside className="lm-htpl-sidebar" aria-label="模板列表">
            <div className="lm-htpl-sidebar__controls">
              <DSButton
                intent="solid"
                mode="outlined"
                icon="plus"
                size="sm"
                className="lm-htpl-create-btn"
                data-testid="home-template-new-btn"
                onClick={() => { void handleStartNewTemplateDraft(); }}
              >
                新建模板
              </DSButton>
              <DSInput
                size="sm"
                value={searchQuery}
                placeholder="搜索模板…"
                aria-label="搜索模板"
                prefix={<FigmaIcon name="search" size={13} />}
                allowClear
                data-testid="home-template-search-input"
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </div>

            <div className="lm-htpl-sidebar__list">
              {isInDraftMode ? (
                <div className="lm-htpl-item-wrap">
                  <div className="lm-htpl-item is-active" data-testid="home-template-item-draft">
                    <button
                      type="button"
                      className="lm-htpl-item__select"
                      aria-current="true"
                      onClick={() => nameInputRef.current?.focus()}
                    >
                      <span className="lm-htpl-item__name">
                        {draftName.trim() || '新建模板'}
                      </span>
                      <span className="lm-htpl-badge is-draft">草稿</span>
                    </button>
                  </div>
                </div>
              ) : null}

              {filteredVisibleTemplates.length === 0 && !isInDraftMode ? (
                <div className="lm-htpl-empty-tip">
                  {normalizedQuery ? '未找到匹配的模板' : '暂无可用模板，可新建或恢复隐藏预设'}
                </div>
              ) : (
                filteredVisibleTemplates.map((item, idx) => {
                  const active = !isInDraftMode && selectedTemplate?.id === item.id;
                  const itemIsDefault = workingStore.defaultTemplateId === item.id;
                  const isDeletingThis = confirmDeleteId === item.id;
                  return (
                    <div key={item.id} className="lm-htpl-item-wrap">
                      <div
                        className={`lm-htpl-item${active ? ' is-active' : ''}`}
                        data-testid={`home-template-item-${item.id}`}
                      >
                        <button
                          type="button"
                          className="lm-htpl-item__select"
                          aria-current={active ? 'true' : undefined}
                          onClick={() => { void handleSelectTemplate(item); }}
                        >
                          <span className="lm-htpl-item__name">{item.name}</span>
                          {itemIsDefault ? <span className="lm-htpl-badge">默认</span> : null}
                        </button>
                        <Dropdown
                          trigger={['click']}
                          placement="bottomRight"
                          classNames={{ root: paperFloatingPanelClassNames.dropdown }}
                          menu={buildRowMenu(item, idx, filteredVisibleTemplates.length)}
                        >
                          <button
                            type="button"
                            className="lm-htpl-item__more"
                            aria-label={`更多操作 ${item.name}`}
                            title="更多操作"
                            data-testid={`home-template-more-${item.id}`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <FigmaIcon name="more" size={14} />
                          </button>
                        </Dropdown>
                      </div>

                      {isDeletingThis ? (
                        <div
                          className="lm-htpl-row-confirm"
                          role="alertdialog"
                          aria-label={`确认删除模板 ${item.name}`}
                          data-testid="home-template-delete-confirm-bar"
                        >
                          <span>删除「{item.name}」？</span>
                          <div className="lm-htpl-row-confirm__actions">
                            <DSButton
                              ref={cancelDeleteBtnRef}
                              size="sm"
                              intent="solid"
                              mode="outlined"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              取消
                            </DSButton>
                            <DSButton
                              size="sm"
                              intent="danger"
                              mode="primary"
                              data-testid={`home-template-delete-confirm-${item.id}`}
                              onClick={() => { void handleDeleteTemplate(item.id); }}
                            >
                              确认
                            </DSButton>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>

            {hiddenPresets.length > 0 ? (
              <div className="lm-htpl-hidden-section">
                <button
                  type="button"
                  className="lm-htpl-hidden-toggle"
                  aria-expanded={hiddenDrawerOpen}
                  data-testid="home-template-hidden-toggle"
                  onClick={() => setHiddenDrawerOpen((prev) => !prev)}
                >
                  <span>已隐藏预设（{hiddenPresets.length}）</span>
                  <FigmaIcon name={hiddenDrawerOpen ? 'chevron-down' : 'chevron-right'} size={12} />
                </button>
                {hiddenDrawerOpen ? (
                  <div className="lm-htpl-hidden-list" data-testid="home-template-hidden-list">
                    {hiddenPresets.map((preset) => (
                      <div key={preset.id} className="lm-htpl-hidden-row">
                        <span className="lm-htpl-hidden-row__name">{preset.name}</span>
                        <DSButton
                          size="sm"
                          intent="solid"
                          mode="outlined"
                          data-testid={`home-template-unhide-${preset.id}`}
                          onClick={() => { void handleSetPresetHidden(preset.id, false); }}
                        >
                          恢复显示
                        </DSButton>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </aside>

          <section className="lm-htpl-editor" aria-label="模板编辑区">
            {!hasEditorTarget ? (
              <div className="lm-htpl-empty-editor">
                <span>当前没有显示中的模板</span>
                <DSButton
                  intent="themed"
                  mode="primary"
                  icon="plus"
                  onClick={() => { void handleStartNewTemplateDraft(); }}
                >
                  新建模板
                </DSButton>
              </div>
            ) : (
              <>
                <div className="lm-htpl-editor__top">
                  <DSInput
                    ref={nameInputRef}
                    size="md"
                    value={draftName}
                    placeholder="输入模板名称"
                    aria-label="模板名称"
                    data-testid="home-template-name-input"
                    onChange={(event) => {
                      markDraftChanged(event.target.value, draftContentRef.current);
                    }}
                    onBlur={() => {
                      if (activeDraftModeRef.current !== 'blank' && !draftNameRef.current.trim()) {
                        const fallback = selectedTemplate?.isPreset ? selectedTemplate.name : '未命名模板';
                        setDraftName(fallback);
                        draftNameRef.current = fallback;
                      }
                    }}
                  />
                  <div className="lm-htpl-editor__top-actions">
                    {!isInDraftMode && selectedTemplate ? (
                      <>
                        <DSButton
                          size="sm"
                          intent="solid"
                          mode="outlined"
                          icon="star"
                          className={`lm-htpl-default-btn${isDefault ? ' is-active' : ''}`}
                          aria-pressed={isDefault}
                          data-testid="home-template-default-switch"
                          onClick={() => { void handleToggleDefault(!isDefault); }}
                        >
                          {isDefault ? '已设默认' : '设为默认'}
                        </DSButton>
                        {selectedTemplate.isPreset && selectedTemplate.isModifiedPreset ? (
                          <DSButton
                            size="sm"
                            intent="solid"
                            mode="outlined"
                            icon="undo"
                            data-testid="home-template-reset-preset-btn"
                            onClick={() => { void handleResetPreset(selectedTemplate.id); }}
                          >
                            恢复初始
                          </DSButton>
                        ) : null}
                      </>
                    ) : null}
                    <DSSegmented
                      size="sm"
                      aria-label="编辑与预览切换"
                      value={viewMode}
                      onChange={(next) => setViewMode(next as StudioViewMode)}
                      options={[
                        { value: 'edit', label: '编辑' },
                        { value: 'preview', label: '实时预览' },
                        { value: 'source', label: '源码' },
                      ]}
                    />
                  </div>
                </div>

                {activeDraftMode === 'from-journal' ? (
                  <div className="lm-htpl-draft-bar" data-testid="home-template-staged-draft-bar">
                    <span className="lm-htpl-draft-bar__text">
                      <FigmaIcon name="file-plus" size={14} />
                      <span>
                        {draftSourceLabel
                          ? `已带入「${draftSourceLabel}」内容，整理后点击存入模板库`
                          : '已带入当前记录内容，整理后点击存入模板库'}
                      </span>
                    </span>
                    <div className="lm-htpl-draft-bar__actions">
                      <DSButton
                        size="sm"
                        intent="solid"
                        mode="outlined"
                        data-testid="home-template-discard-draft-btn"
                        onClick={handleDiscardStagedDraft}
                      >
                        放弃
                      </DSButton>
                      <DSButton
                        size="sm"
                        intent="themed"
                        mode="primary"
                        icon="check"
                        data-testid="home-template-confirm-draft-btn"
                        onClick={() => { void handleConfirmStagedDraft(); }}
                      >
                        存入模板库
                      </DSButton>
                    </div>
                  </div>
                ) : null}

                <TemplateRichEditor
                  ref={richEditorRef}
                  value={draftContent}
                  context={context}
                  toolbarMode={toolbarMode}
                  showCanvas={viewMode === 'edit'}
                  onInsertVarOverride={viewMode === 'source' ? handleInsertVarInSource : undefined}
                  onChange={(nextMarkdown) => markDraftChanged(draftNameRef.current, nextMarkdown)}
                  onSaveShortcut={handleManualSave}
                  renderContent={viewMode === 'source' ? (
                    <DSTextarea
                      ref={sourceTextareaRef}
                      wrapperClassName="lm-htpl-source-textarea-wrap"
                      className="lm-htpl-source-textarea"
                      resizable={false}
                      value={draftContent}
                      placeholder="输入模板 Markdown 内容，点击上方动态数据可直接插入变量…"
                      aria-label="模板源码"
                      data-testid="home-template-source-input"
                      onKeyDown={handleSourceKeyDown}
                      onChange={(event) => {
                        markDraftChanged(draftNameRef.current, event.target.value);
                      }}
                    />
                  ) : (
                    <div className="lm-htpl-preview-wrap">
                      <div className="lm-htpl-preview-banner" data-testid="home-template-preview-banner">
                        <span className="lm-htpl-preview-banner__left">
                          <FigmaIcon name="calendar-day" size={13} />
                          <span>按「{previewDateLabel}」真实数据展开 · 彩色底纹处为自动填充数据</span>
                        </span>
                      </div>
                      <TemplateMarkdownPreview
                        markdown={draftContent}
                        highlightContext={context}
                        emptyText="（模板内容为空）"
                        className="lm-htpl-preview"
                        dataTestId="home-template-preview"
                      />
                    </div>
                  )}
                />
              </>
            )}
          </section>
        </div>
      </div>
    </PaperModal>
  );
};

export default HomeTemplateStudioModal;
