import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as AntdApp } from 'antd';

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
import {
  TemplateMarkdownPreview,
  TemplateRichEditor,
  type TemplateRichEditorHandle,
} from '../../components/templates/TemplateRichEditor';
import '../../components/templates/JournalTemplateModals.css';

export interface HomeTemplateStudioModalProps {
  open: boolean;
  store: JournalTemplateStore;
  context: JournalTemplateContext;
  targetDate?: string;
  contextKind?: 'daily' | 'journal-library';
  initialActiveTemplateId?: string | null;
  onSaveStore: (nextStore: JournalTemplateStore) => boolean | Promise<boolean>;
  onApplyTemplate: (template: { name: string; content: string; alreadyResolved?: boolean }) => void;
  onClose: () => void;
}

type StudioViewMode = 'edit' | 'preview' | 'source';
type SaveStatus = 'idle' | 'saving' | 'saved' | 'dirty' | 'error';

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
  initialActiveTemplateId,
  onSaveStore,
  onApplyTemplate,
  onClose,
}) => {
  const { message } = AntdApp.useApp();

  const [workingStore, setWorkingStore] = useState<JournalTemplateStore>(store);
  const [selectedId, setSelectedId] = useState<string>(
    initialActiveTemplateId
      ?? store.defaultTemplateId
      ?? store.customTemplates[0]?.id
      ?? PRESET_JOURNAL_TEMPLATES[0].id,
  );
  const [draftName, setDraftName] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [viewMode, setViewMode] = useState<StudioViewMode>('edit');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const richEditorRef = useRef<TemplateRichEditorHandle | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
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
  const draftNameRef = useRef(draftName);
  const draftContentRef = useRef(draftContent);
  const dirtyRef = useRef(hasUnsavedDraft);
  const draftRevisionRef = useRef(0);
  const storeMutationSeqRef = useRef(0);

  useEffect(() => {
    workingStoreRef.current = workingStore;
    selectedIdRef.current = selectedId;
    draftNameRef.current = draftName;
    draftContentRef.current = draftContent;
    dirtyRef.current = hasUnsavedDraft;
  }, [draftContent, draftName, hasUnsavedDraft, selectedId, workingStore]);

  const selectedTemplate: JournalTemplateItem | null = useMemo(
    () => findJournalTemplateById(workingStore, selectedId)
      ?? workingStore.customTemplates[0]
      ?? PRESET_JOURNAL_TEMPLATES[0],
    [selectedId, workingStore],
  );

  const confirmDeleteTarget = useMemo(
    () => (confirmDeleteId ? workingStore.customTemplates.find((item) => item.id === confirmDeleteId) ?? null : null),
    [confirmDeleteId, workingStore.customTemplates],
  );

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

  const notifyError = useCallback((text: string) => {
    try {
      message?.error?.(text);
    } catch {
      // 孤立测试渲染时忽略上下文提示异常
    }
  }, [message]);

  useEffect(() => () => clearAutoSaveTimer(), [clearAutoSaveTimer]);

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
      const nextId = (
        (initialActiveTemplateId && findJournalTemplateById(store, initialActiveTemplateId)?.id)
        ?? store.defaultTemplateId
        ?? store.customTemplates[0]?.id
        ?? PRESET_JOURNAL_TEMPLATES[0].id
      );
      const nextItem = findJournalTemplateById(store, nextId) ?? PRESET_JOURNAL_TEMPLATES[0];
      setSelectedId(nextItem.id);
      selectedIdRef.current = nextItem.id;
      setDraftName(nextItem.name);
      draftNameRef.current = nextItem.name;
      setDraftContent(nextItem.content);
      draftContentRef.current = nextItem.content;
      setViewMode(nextItem.isPreset ? 'preview' : 'edit');
      setSearchQuery('');
      setConfirmDeleteId(null);
      setHasUnsavedDraft(false);
      dirtyRef.current = false;
      setSaveStatus('idle');
      setLastSavedAt(null);
      if (initialActiveTemplateId && !nextItem.isPreset) {
        window.requestAnimationFrame(() => {
          nameInputRef.current?.focus();
          nameInputRef.current?.select();
        });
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
    }
  }, [clearAutoSaveTimer, initialActiveTemplateId, open, store]);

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

  const flushDraft = useCallback(async (options?: { normalizeBlankName?: boolean }): Promise<boolean> => {
    clearAutoSaveTimer();
    const active = findJournalTemplateById(latestIntendedStoreRef.current, selectedIdRef.current);
    if (!active || active.isPreset || !dirtyRef.current) {
      return true;
    }

    const sessionSeq = modalSessionSeqRef.current;
    const revisionAtStart = draftRevisionRef.current;
    const rawName = draftNameRef.current;
    const normalizedName = rawName.trim() || '未命名模板';
    const contentToSave = draftContentRef.current;

    if (options?.normalizeBlankName && !rawName.trim()) {
      setDraftName(normalizedName);
      draftNameRef.current = normalizedName;
    }

    const nextStore = upsertCustomTemplate(latestIntendedStoreRef.current, {
      id: active.id,
      name: normalizedName,
      content: contentToSave,
    });

    const mutationSeq = ++storeMutationSeqRef.current;
    rolledBackAtSeqRef.current = null;
    latestIntendedStoreRef.current = nextStore;
    intendedDraftRef.current = { templateId: active.id, revision: revisionAtStart };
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
      notifyError('模板保存失败，请检查只读状态或重试');
      return false;
    }

    setWorkingStore(nextStore);
    workingStoreRef.current = nextStore;
    setLastSavedAt(formatNowHHMM());
    if (draftRevisionRef.current === revisionAtStart) {
      setHasUnsavedDraft(false);
      dirtyRef.current = false;
      setSaveStatus('saved');
    } else {
      setSaveStatus('dirty');
    }
    return true;
  }, [clearAutoSaveTimer, commitStore, notifyError]);

  const scheduleAutoSave = useCallback(() => {
    clearAutoSaveTimer();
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
    setSaveStatus('dirty');
    scheduleAutoSave();
  }, [scheduleAutoSave]);

  const handleSelectTemplate = async (item: JournalTemplateItem) => {
    // 重复点击当前已选中模板时绝不回退编辑框内容
    if (item.id === selectedIdRef.current) {
      return;
    }
    const sessionSeq = modalSessionSeqRef.current;
    if (dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const latestItem = findJournalTemplateById(latestIntendedStoreRef.current, item.id);
    if (!latestItem) return;
    setSelectedId(latestItem.id);
    selectedIdRef.current = latestItem.id;
    setDraftName(latestItem.name);
    draftNameRef.current = latestItem.name;
    setDraftContent(latestItem.content);
    draftContentRef.current = latestItem.content;
    setViewMode(latestItem.isPreset ? 'preview' : 'edit');
    setConfirmDeleteId(null);
    setHasUnsavedDraft(false);
    dirtyRef.current = false;
    setSaveStatus('idle');
  };

  const handleCreateTemplate = async () => {
    const sessionSeq = modalSessionSeqRef.current;
    if (dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const { store: updatedStore, created } = createCustomTemplate(latestIntendedStoreRef.current);
    const mutationSeq = ++storeMutationSeqRef.current;
    rolledBackAtSeqRef.current = null;
    latestIntendedStoreRef.current = updatedStore;
    setSaveStatus('saving');
    const ok = await commitStore(updatedStore);
    if (ok && sessionSeq === modalSessionSeqRef.current && mutationSeq > committedSeqRef.current) {
      committedSeqRef.current = mutationSeq;
      committedStoreRef.current = updatedStore;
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
      notifyError('新建模板失败，请重试');
      return;
    }
    setWorkingStore(updatedStore);
    workingStoreRef.current = updatedStore;
    setSelectedId(created.id);
    selectedIdRef.current = created.id;
    setDraftName(created.name);
    draftNameRef.current = created.name;
    setDraftContent(created.content);
    draftContentRef.current = created.content;
    setViewMode('edit');
    setConfirmDeleteId(null);
    setHasUnsavedDraft(false);
    dirtyRef.current = false;
    setSaveStatus('saved');
    setLastSavedAt(formatNowHHMM());
    notifySuccess(`已新建模板「${created.name}」`);
    window.requestAnimationFrame(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    });
  };

  const handleDuplicateTemplate = async (sourceId: string) => {
    const sessionSeq = modalSessionSeqRef.current;
    if (dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const duplicated = duplicateJournalTemplate(latestIntendedStoreRef.current, sourceId);
    if (!duplicated) return;
    const mutationSeq = ++storeMutationSeqRef.current;
    rolledBackAtSeqRef.current = null;
    latestIntendedStoreRef.current = duplicated.store;
    setSaveStatus('saving');
    const ok = await commitStore(duplicated.store);
    if (ok && sessionSeq === modalSessionSeqRef.current && mutationSeq > committedSeqRef.current) {
      committedSeqRef.current = mutationSeq;
      committedStoreRef.current = duplicated.store;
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
      notifyError('复制模板失败，请重试');
      return;
    }
    setWorkingStore(duplicated.store);
    workingStoreRef.current = duplicated.store;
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
    setLastSavedAt(formatNowHHMM());
    notifySuccess(`已复制为自定义模板「${duplicated.created.name}」`);
    window.requestAnimationFrame(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    });
  };

  const handleDeleteTemplate = async (templateId: string) => {
    const sessionSeq = modalSessionSeqRef.current;
    const target = latestIntendedStoreRef.current.customTemplates.find((item) => item.id === templateId);
    clearAutoSaveTimer();
    const nextStore = deleteCustomTemplate(latestIntendedStoreRef.current, templateId);
    const mutationSeq = ++storeMutationSeqRef.current;
    rolledBackAtSeqRef.current = null;
    latestIntendedStoreRef.current = nextStore;
    if (intendedDraftRef.current?.templateId === templateId) {
      intendedDraftRef.current = null;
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
      return;
    }
    if (!ok) {
      rolledBackAtSeqRef.current = mutationSeq;
      latestIntendedStoreRef.current = committedStoreRef.current;
      intendedDraftRef.current = null;
      setWorkingStore(committedStoreRef.current);
      workingStoreRef.current = committedStoreRef.current;
      setSaveStatus('error');
      notifyError('删除模板失败，请重试');
      return;
    }
    setWorkingStore(nextStore);
    workingStoreRef.current = nextStore;
    setConfirmDeleteId(null);
    if (selectedIdRef.current === templateId) {
      const fallback = nextStore.customTemplates[0] ?? PRESET_JOURNAL_TEMPLATES[0];
      setSelectedId(fallback.id);
      selectedIdRef.current = fallback.id;
      setDraftName(fallback.name);
      draftNameRef.current = fallback.name;
      setDraftContent(fallback.content);
      draftContentRef.current = fallback.content;
      setViewMode(fallback.isPreset ? 'preview' : 'edit');
      setHasUnsavedDraft(false);
      dirtyRef.current = false;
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
    setLastSavedAt(formatNowHHMM());
    notifySuccess(target ? `已删除模板「${target.name}」` : '已删除模板');
  };

  const handleToggleDefault = async (checked: boolean, overrideId?: string) => {
    const targetId = overrideId ?? selectedTemplate?.id;
    if (!targetId) return;
    const sessionSeq = modalSessionSeqRef.current;
    if (dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const baseStore = latestIntendedStoreRef.current;
    const nextStore: JournalTemplateStore = {
      ...baseStore,
      defaultTemplateId: checked ? targetId : (
        baseStore.defaultTemplateId === targetId ? null : baseStore.defaultTemplateId
      ),
    };
    const mutationSeq = ++storeMutationSeqRef.current;
    rolledBackAtSeqRef.current = null;
    latestIntendedStoreRef.current = nextStore;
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
      return;
    }
    if (!ok) {
      rolledBackAtSeqRef.current = mutationSeq;
      latestIntendedStoreRef.current = committedStoreRef.current;
      intendedDraftRef.current = null;
      setWorkingStore(committedStoreRef.current);
      workingStoreRef.current = committedStoreRef.current;
      setSaveStatus('error');
      notifyError('设置默认模板失败，请重试');
      return;
    }
    setWorkingStore(nextStore);
    workingStoreRef.current = nextStore;
    setLastSavedAt(formatNowHHMM());
    setSaveStatus('saved');
    const targetItem = findJournalTemplateById(nextStore, targetId);
    if (checked && targetItem) {
      notifySuccess(`已将「${targetItem.name}」设为默认模板`);
    } else {
      notifySuccess('已取消默认模板');
    }
  };

  const handleToggleAutoApply = async (checked: boolean) => {
    const sessionSeq = modalSessionSeqRef.current;
    if (dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const nextStore: JournalTemplateStore = {
      ...latestIntendedStoreRef.current,
      autoApplyOnNewDay: checked,
    };
    const mutationSeq = ++storeMutationSeqRef.current;
    rolledBackAtSeqRef.current = null;
    latestIntendedStoreRef.current = nextStore;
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
      return;
    }
    if (!ok) {
      rolledBackAtSeqRef.current = mutationSeq;
      latestIntendedStoreRef.current = committedStoreRef.current;
      intendedDraftRef.current = null;
      setWorkingStore(committedStoreRef.current);
      workingStoreRef.current = committedStoreRef.current;
      setSaveStatus('error');
      notifyError('更新自动套用开关失败，请重试');
      return;
    }
    setWorkingStore(nextStore);
    workingStoreRef.current = nextStore;
    setLastSavedAt(formatNowHHMM());
    setSaveStatus('saved');
    notifySuccess(checked ? '已开启新的一天自动套用默认模板' : '已关闭新的一天自动套用');
  };

  const handleManualSave = () => {
    void flushDraft({ normalizeBlankName: true });
  };

  const handleBeforeClose = useCallback((): boolean => {
    clearAutoSaveTimer();
    const active = findJournalTemplateById(latestIntendedStoreRef.current, selectedIdRef.current);
    if (!active || active.isPreset || !dirtyRef.current) {
      return true;
    }
    if (
      closingFlushSeqRef.current !== null
      && closingFlushSeqRef.current === storeMutationSeqRef.current
    ) {
      return false;
    }
    const sessionSeq = modalSessionSeqRef.current;
    const revisionAtStart = draftRevisionRef.current;
    const rawName = draftNameRef.current;
    const normalizedName = rawName.trim() || '未命名模板';
    if (!rawName.trim()) {
      setDraftName(normalizedName);
      draftNameRef.current = normalizedName;
    }
    const nextStore = upsertCustomTemplate(latestIntendedStoreRef.current, {
      id: active.id,
      name: normalizedName,
      content: draftContentRef.current,
    });
    const mutationSeq = ++storeMutationSeqRef.current;
    rolledBackAtSeqRef.current = null;
    latestIntendedStoreRef.current = nextStore;
    intendedDraftRef.current = { templateId: active.id, revision: revisionAtStart };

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

  const handleSourceKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopPropagation();
      handleManualSave();
      return;
    }
    if (event.key === 'Tab' && !selectedTemplate?.isPreset) {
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
  const filteredCustomTemplates = useMemo(
    () => (normalizedQuery
      ? workingStore.customTemplates.filter((item) => (
          item.name.toLowerCase().includes(normalizedQuery)
          || item.content.toLowerCase().includes(normalizedQuery)
        ))
      : workingStore.customTemplates),
    [normalizedQuery, workingStore.customTemplates],
  );
  const filteredPresetTemplates = useMemo(
    () => (normalizedQuery
      ? PRESET_JOURNAL_TEMPLATES.filter((item) => (
          item.name.toLowerCase().includes(normalizedQuery)
          || item.content.toLowerCase().includes(normalizedQuery)
        ))
      : PRESET_JOURNAL_TEMPLATES),
    [normalizedQuery],
  );

  const previewResolvedText = useMemo(
    () => resolveJournalTemplateVariables(
      selectedTemplate?.isPreset ? selectedTemplate.content : draftContent,
      context,
    ),
    [context, draftContent, selectedTemplate],
  );

  const handleApplyClick = async () => {
    if (!selectedTemplate) return;
    const sessionSeq = modalSessionSeqRef.current;
    if (!selectedTemplate.isPreset && dirtyRef.current) {
      const saved = await flushDraft({ normalizeBlankName: true });
      if (!saved || sessionSeq !== modalSessionSeqRef.current) return;
    }
    const finalName = selectedTemplate.isPreset
      ? selectedTemplate.name
      : (draftNameRef.current.trim() || '未命名模板');
    const resolvedContent = resolveJournalTemplateVariables(
      selectedTemplate.isPreset ? selectedTemplate.content : draftContentRef.current,
      context,
    );
    onApplyTemplate({
      name: finalName,
      content: resolvedContent,
      alreadyResolved: true,
    });
  };

  const isDefault = Boolean(selectedTemplate && workingStore.defaultTemplateId === selectedTemplate.id);
  const isPreset = Boolean(selectedTemplate?.isPreset);
  const needsDefaultGuidance = workingStore.autoApplyOnNewDay && !workingStore.defaultTemplateId;
  const effectiveViewMode: StudioViewMode = isPreset
    ? (viewMode === 'source' ? 'source' : 'preview')
    : viewMode;

  const modalTitle = contextKind === 'journal-library' ? '日记模板库' : '记录模板库';
  const modalSubtitle = targetDate
    ? `${targetDate} · 管理多套复盘模板与动态数据芯片`
    : (contextKind === 'journal-library' ? '管理多套日记模板与动态数据芯片' : '管理多套复盘模板与动态数据芯片');
  const applyBtnLabel = contextKind === 'journal-library'
    ? '套用到当前日记'
    : (targetDate ? `套用到 ${targetDate}` : '套用到当前日期');
  const closeAriaLabel = contextKind === 'journal-library' ? '关闭日记模板库' : '关闭记录模板库';
  const previewDateLabel = targetDate || context.date;

  let statusLabel = isPreset ? '预设仅支持只读预览与源码查看' : '修改自动保存至模板库';
  if (!isPreset) {
    if (saveStatus === 'saving') {
      statusLabel = '正在保存…';
    } else if (saveStatus === 'error') {
      statusLabel = '保存失败，请点击保存修改重试';
    } else if (hasUnsavedDraft) {
      statusLabel = '有未保存修改…';
    } else if (lastSavedAt) {
      statusLabel = `已自动保存 · ${lastSavedAt}`;
    }
  }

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
            <div className="lm-htpl-footer__switches">
              <label className="lm-htpl-switch">
                <DSSwitch
                  checked={isDefault}
                  onChange={(checked) => { void handleToggleDefault(checked); }}
                  aria-label="设为默认模板"
                  data-testid="home-template-default-switch"
                />
                <span>设为默认</span>
              </label>
              <label className="lm-htpl-switch">
                <DSSwitch
                  checked={workingStore.autoApplyOnNewDay}
                  onChange={(checked) => { void handleToggleAutoApply(checked); }}
                  aria-label="新的一天自动套用默认模板"
                  data-testid="home-template-auto-apply-switch"
                />
                <span>新的一天自动套用</span>
              </label>
            </div>
            <span
              className={`lm-htpl-status-text${saveStatus === 'error' ? ' is-error' : ''}`}
              data-testid="home-template-save-status"
            >
              {statusLabel}
            </span>
          </div>
          <div className="lm-htpl-footer__actions">
            <DSButton intent="solid" mode="outlined" onClick={handleRequestClose}>
              关闭
            </DSButton>
            {!isPreset ? (
              <DSButton
                intent="solid"
                mode="secondary"
                icon="check"
                disabled={!hasUnsavedDraft || saveStatus === 'saving'}
                loading={saveStatus === 'saving'}
                data-testid="home-template-save-btn"
                onClick={handleManualSave}
              >
                {hasUnsavedDraft ? '保存修改' : '已保存'}
              </DSButton>
            ) : null}
            <DSButton
              intent="themed"
              mode="primary"
              icon="file-text"
              data-testid="home-template-apply-btn"
              onClick={() => { void handleApplyClick(); }}
            >
              {applyBtnLabel}
            </DSButton>
          </div>
        </div>
      )}
    >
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
              onClick={() => { void handleCreateTemplate(); }}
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
            {filteredCustomTemplates.length === 0 && filteredPresetTemplates.length === 0 ? (
              <div className="lm-htpl-empty-tip">未找到匹配的模板</div>
            ) : (
              <>
                <div className="lm-htpl-group">
                  <div className="lm-htpl-group__label">我的模板</div>
                  {filteredCustomTemplates.length === 0 ? (
                    <div className="lm-htpl-empty-tip">
                      {normalizedQuery ? '无匹配项' : '暂无自定义模板'}
                    </div>
                  ) : (
                    filteredCustomTemplates.map((item) => {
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
                            aria-current={active ? 'true' : undefined}
                            onClick={() => { void handleSelectTemplate(item); }}
                          >
                            <span className="lm-htpl-item__name">{item.name}</span>
                            {itemIsDefault ? <span className="lm-htpl-badge">默认</span> : null}
                          </button>
                          <div className="lm-htpl-item__ops">
                            <DSGhostButton
                              size="sm"
                              iconOnly
                              aria-label={`复制 ${item.name}`}
                              title="复制模板"
                              icon={<FigmaIcon name="copy" size={13} />}
                              onClick={() => { void handleDuplicateTemplate(item.id); }}
                            />
                            <DSGhostButton
                              size="sm"
                              iconOnly
                              intent="danger"
                              aria-label={`删除 ${item.name}`}
                              title="删除模板"
                              icon={<FigmaIcon name="trash" size={13} />}
                              data-testid={`home-template-delete-${item.id}`}
                              onClick={() => setConfirmDeleteId(item.id)}
                            />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="lm-htpl-group">
                  <div className="lm-htpl-group__label">推荐预设</div>
                  {filteredPresetTemplates.length === 0 ? (
                    <div className="lm-htpl-empty-tip">无匹配项</div>
                  ) : (
                    filteredPresetTemplates.map((item) => {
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
                            aria-current={active ? 'true' : undefined}
                            onClick={() => { void handleSelectTemplate(item); }}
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
                              onClick={() => { void handleDuplicateTemplate(item.id); }}
                            />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </aside>

        <section className="lm-htpl-editor" aria-label="模板编辑区">
          <div className="lm-htpl-editor__top">
            {isPreset ? (
              <div className="lm-htpl-preset-bar">
                <div className="lm-htpl-preset-bar__meta">
                  <span className="lm-htpl-preset-bar__title">{selectedTemplate?.name}</span>
                  <span className="lm-htpl-preset-bar__tag">预设只读</span>
                </div>
                <div className="lm-htpl-preset-bar__actions">
                  <DSButton
                    size="sm"
                    intent="solid"
                    mode="outlined"
                    icon={effectiveViewMode === 'source' ? 'eye' : 'code'}
                    data-testid="home-template-preset-source-toggle"
                    onClick={() => setViewMode((prev) => (prev === 'source' ? 'preview' : 'source'))}
                  >
                    {effectiveViewMode === 'source' ? '查看预览' : '查看源码'}
                  </DSButton>
                  <DSButton
                    size="sm"
                    intent="solid"
                    mode="outlined"
                    icon="copy"
                    data-testid="home-template-duplicate-preset-btn"
                    onClick={() => {
                      if (selectedTemplate) void handleDuplicateTemplate(selectedTemplate.id);
                    }}
                  >
                    复制并编辑
                  </DSButton>
                </div>
              </div>
            ) : (
              <DSInput
                ref={nameInputRef}
                size="md"
                value={draftName}
                placeholder="模板名称"
                aria-label="模板名称"
                data-testid="home-template-name-input"
                onChange={(event) => {
                  markDraftChanged(event.target.value, draftContentRef.current);
                }}
                onBlur={() => {
                  if (!draftNameRef.current.trim()) {
                    setDraftName('未命名模板');
                    draftNameRef.current = '未命名模板';
                  }
                }}
              />
            )}
            <DSSegmented
              size="sm"
              aria-label="编辑与预览切换"
              value={effectiveViewMode}
              onChange={(next) => setViewMode(next as StudioViewMode)}
              options={[
                { value: 'edit', label: '编辑', disabled: isPreset },
                { value: 'preview', label: '实时预览' },
                { value: 'source', label: '源码' },
              ]}
            />
          </div>

          {needsDefaultGuidance ? (
            <div className="lm-htpl-notice-bar" role="status" data-testid="home-template-no-default-notice">
              <span className="lm-htpl-notice-bar__text">
                <FigmaIcon name="warning" size={14} />
                <span>已开启自动套用，但尚未指定默认模板。</span>
              </span>
              {selectedTemplate ? (
                <DSButton
                  size="sm"
                  intent="solid"
                  mode="outlined"
                  onClick={() => { void handleToggleDefault(true, selectedTemplate.id); }}
                >
                  将当前设为默认
                </DSButton>
              ) : null}
            </div>
          ) : null}

          {confirmDeleteTarget ? (
            <div
              className="lm-htpl-del-confirm-bar"
              role="alertdialog"
              aria-label={`确认删除模板 ${confirmDeleteTarget.name}`}
              data-testid="home-template-delete-confirm-bar"
            >
              <span className="lm-htpl-del-confirm-bar__text">
                <FigmaIcon name="trash" size={14} />
                <span>确定删除「{confirmDeleteTarget.name}」？删除后无法恢复。</span>
              </span>
              <div className="lm-htpl-del-confirm-bar__actions">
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
                  data-testid={`home-template-delete-confirm-${confirmDeleteTarget.id}`}
                  onClick={() => { void handleDeleteTemplate(confirmDeleteTarget.id); }}
                >
                  确认删除
                </DSButton>
              </div>
            </div>
          ) : null}

          <TemplateRichEditor
            ref={richEditorRef}
            value={isPreset ? (selectedTemplate?.content ?? '') : draftContent}
            context={context}
            readOnly={isPreset}
            toolbarDisabled={isPreset || effectiveViewMode !== 'edit'}
            showCanvas={!isPreset && effectiveViewMode === 'edit'}
            onChange={(nextMarkdown) => markDraftChanged(draftNameRef.current, nextMarkdown)}
            onSaveShortcut={handleManualSave}
            renderContent={effectiveViewMode === 'source' ? (
              <DSTextarea
                wrapperClassName="lm-htpl-source-textarea-wrap"
                className="lm-htpl-source-textarea"
                resizable={false}
                readOnly={isPreset}
                value={isPreset ? (selectedTemplate?.content ?? '') : draftContent}
                placeholder="输入模板 Markdown 内容…"
                aria-label="模板源码"
                data-testid="home-template-source-input"
                onKeyDown={handleSourceKeyDown}
                onChange={(event) => {
                  if (isPreset) return;
                  markDraftChanged(draftNameRef.current, event.target.value);
                }}
              />
            ) : (
              <div className="lm-htpl-preview-wrap">
                <div className="lm-htpl-preview-banner" data-testid="home-template-preview-banner">
                  <span className="lm-htpl-preview-banner__left">
                    <FigmaIcon name="calendar-day" size={13} />
                    <span>实时数据预览 · 当前按「{previewDateLabel}」真实数据展开</span>
                  </span>
                </div>
                <TemplateMarkdownPreview
                  markdown={previewResolvedText}
                  emptyText="（模板内容为空）"
                  className="lm-htpl-preview"
                  dataTestId="home-template-preview"
                />
              </div>
            )}
          />
        </section>
      </div>
    </PaperModal>
  );
};

export default HomeTemplateStudioModal;
