import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ReflectionLetter } from '../../types';
import type {
  AIAttachedLocalRef,
  AIChatMessage,
} from '../../types/ai';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';
import { ChatInfoBar } from './ChatInfoBar';
import { extractSessionContextReads } from './aiConversationContext';
import { ChatMessageList } from './ChatMessageList';
import { ChatToast } from './ChatToast';
import { ComposerBar } from './ComposerBar';
import { ConversationSidebar } from './ConversationSidebar';
import { InspectorPanel } from './InspectorPanel';
import { ModelSelect } from './ModelSelect';
import { ProfileAndMemoryPanel } from './ProfileAndMemoryPanel';
import { useAIAssistantInspectorContent } from '../../pages/AIAssistant/hooks/useAIAssistantInspectorContent';
import {
  applyPermissionPatchWithRollback,
  PERMISSION_PRESETS,
} from './permissionPrivacyUtils';

vi.mock('../../services/dbSnapshot', () => ({
  readRawDbSnapshot: vi.fn().mockResolvedValue({
    tasks: [
      {
        id: 't1',
        title: '完成数学作业',
        planDate: '2026-12-27',
        status: 'todo',
        updatedAt: '2026-12-27T08:00:00.000Z',
      },
      {
        id: 'p1',
        title: '英语六级备考',
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '套',
          currentCount: 3,
        },
        status: 'todo',
        updatedAt: '2026-12-27T08:00:00.000Z',
      },
    ],
    courses: [
      {
        id: 'c1',
        name: '高等数学',
        defaultLocation: '1教201',
        schedule: [{ id: 'cs1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all', startWeek: 1, endWeek: 16 }],
      },
    ],
    sleepRecords: [
      {
        id: 's1',
        date: '2026-12-27',
        bedTime: '23:30',
        wakeTime: '07:00',
        duration: 450,
      },
    ],
    journals: {
      '2026-12-26': {
        date: '2026-12-26',
        lifeLog: '今天状态不错，完成了复习计划。',
        mood: 'happy',
      },
    },
  }),
}));

const makeComposerProps = (overrides: Partial<Parameters<typeof ComposerBar>[0]> = {}) => ({
  value: '',
  model: 'gpt-4.1-mini',
  modelOptions: [{ id: 'gpt-4.1-mini', label: 'gpt-4.1-mini', isCurrent: true }],
  modelOptionsLoading: false,
  modelOptionsError: null,
  modelOptionsNotConfigured: false,
  reasoningEffort: 'default' as const,
  toolState: {
    localRecords: true,
    webSearch: false,
    knowledgeBase: false,
    mcp: false,
  },
  quickPhrases: ['整理今日任务'],
  busy: false,
  onChange: vi.fn(),
  onSend: vi.fn(),
  onModelChange: vi.fn(),
  onModelOptionsRefresh: vi.fn(),
  onReasoningEffortChange: vi.fn(),
  onToolStateChange: vi.fn(),
  onQuickPhrase: vi.fn(),
  onClearContext: vi.fn(),
  ...overrides,
});

describe('Wave 1 AI Workbench Parity (A-18..20, B-16..19, B-21..22)', () => {
  it('A-18: opens #ai-perm-menu, applies presets, toggles switches and outbound policy', () => {
    const onUpdatePermissions = vi.fn();
    render(
      <ComposerBar
        {...makeComposerProps({
          permissionSettings: PERMISSION_PRESETS[1].values,
          onUpdatePermissions,
        })}
      />,
    );

    const trigger = screen.getByTestId('ai-composer-perm-trigger');
    expect(trigger).toHaveTextContent('标准');
    fireEvent.click(trigger);

    const menu = screen.getByTestId('ai-perm-menu');
    expect(menu).toBeInTheDocument();
    expect(screen.getByTestId('ai-perm-active-preset')).toHaveTextContent('标准');

    fireEvent.click(screen.getByTestId('ai-perm-preset-local'));
    expect(onUpdatePermissions).toHaveBeenCalledWith(PERMISSION_PRESETS[0].values);

    fireEvent.click(screen.getByTestId('ai-perm-switch-allowWellnessWrites'));
    expect(onUpdatePermissions).toHaveBeenCalledWith({ allowWellnessWrites: false });

    fireEvent.click(screen.getByTestId('ai-perm-switch-notesReadOnly'));
    expect(onUpdatePermissions).toHaveBeenCalledWith({ notesReadOnly: true });

    fireEvent.click(screen.getByTestId('ai-perm-outbound-confirm-local'));
    expect(onUpdatePermissions).toHaveBeenCalledWith({ outboundPolicy: 'confirm-local' });
  });

  it('A-18: rolls back settings and webSearch toolState when persisting permission patch fails', async () => {
    const onRollbackSettings = vi.fn();
    const onRollbackToolState = vi.fn();
    const onError = vi.fn();
    const failure = new Error('disk full');

    const webSearchResult = await applyPermissionPatchWithRollback(
      () => Promise.reject(failure),
      {
        hasWebSearchPatch: true,
        onRollbackSettings,
        onRollbackToolState,
        onError,
      },
    );
    expect(webSearchResult).toBe(false);
    expect(onRollbackSettings).toHaveBeenCalledTimes(1);
    expect(onRollbackToolState).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure);

    onRollbackSettings.mockClear();
    onRollbackToolState.mockClear();
    onError.mockClear();

    const nonWebSearchResult = await applyPermissionPatchWithRollback(
      () => Promise.reject(failure),
      {
        hasWebSearchPatch: false,
        onRollbackSettings,
        onRollbackToolState,
        onError,
      },
    );
    expect(nonWebSearchResult).toBe(false);
    expect(onRollbackSettings).toHaveBeenCalledTimes(1);
    expect(onRollbackToolState).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it('A-19: opens #ai-at-menu, filters real catalog, attaches & removes chips', async () => {
    const onAttachedRefsChange = vi.fn();
    const { rerender } = render(
      <ComposerBar
        {...makeComposerProps({
          attachedRefs: [],
          onAttachedRefsChange,
          logicalToday: '2026-12-27',
        })}
      />,
    );

    fireEvent.click(screen.getByTestId('ai-composer-at-trigger'));
    expect(screen.getByTestId('ai-at-menu')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('完成数学作业')).toBeInTheDocument();
      expect(screen.getByText('英语六级备考')).toBeInTheDocument();
      expect(screen.getByText('高等数学')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('搜索本地资料'), { target: { value: '数学作业' } });
    fireEvent.click(screen.getByRole('option', { name: /完成数学作业/ }));
    expect(onAttachedRefsChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'task:t1', kind: 'task', title: '完成数学作业' }),
    ]);

    const attached: AIAttachedLocalRef[] = [
      { id: 'task:t1', kind: 'task', title: '完成数学作业', subtitle: '今日 · 待办' },
    ];
    rerender(
      <ComposerBar
        {...makeComposerProps({
          attachedRefs: attached,
          onAttachedRefsChange,
          logicalToday: '2026-12-27',
        })}
      />,
    );
    expect(screen.getByTestId('ai-attached-refs')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '移除引用「完成数学作业」' }));
    expect(onAttachedRefsChange).toHaveBeenLastCalledWith([]);
  });

  it('A-20 & A-19 & B-19: renders attached ref chips, 3-cell metrics strip, and guard box actions', () => {
    const onOpenPermissionMenu = vi.fn();
    const onPrefillReadOnlyPrompt = vi.fn();
    const letter: ReflectionLetter = {
      id: 'let-1',
      weekStart: '2026-12-21',
      weekEnd: '2026-12-27',
      generatedAt: '2026-12-27T09:00:00.000Z',
      observations: [
        { dimension: 'focus', text: '专注稳定', dataStatus: 'sufficient', evidence: ['e1'] },
        { dimension: 'sleep', text: '作息略晚', dataStatus: 'sufficient', evidence: ['e2'] },
      ],
      suggestedAction: { title: '早睡 20 分钟', status: 'suggested' },
      encouragement: '继续保持',
      privacyLevel: 'S1-local',
      derivedFrom: ['focus', 'sleep', 'tasks'],
      createdAt: '2026-12-27T09:00:00.000Z',
      updatedAt: '2026-12-27T09:00:00.000Z',
    };
    const messages: AIChatMessage[] = [
      {
        id: 'u1',
        sessionId: 's1',
        role: 'user',
        createdAt: '2026-12-27T09:00:00.000Z',
        text: '复盘一下本周',
        status: 'complete',
        attachedRefs: [{ id: 'task:t1', kind: 'task', title: '完成数学作业' }],
        blocks: [{ kind: 'text', text: '复盘一下本周' }],
      },
      {
        id: 'a1',
        sessionId: 's1',
        role: 'assistant',
        createdAt: '2026-12-27T09:01:00.000Z',
        text: '以下是你的本周复盘。',
        status: 'complete',
        blocks: [
          { kind: 'reflection-letter', letterId: 'let-1' },
          { kind: 'text', text: '以下是你的本周复盘。' },
          { kind: 'warning', warnings: ['当前笔记仅只读，已拦截写入请求'] },
        ],
      },
    ];

    render(
      <ChatMessageList
        messages={messages}
        executions={[]}
        reflectionLetters={[letter]}
        runtimeMode="standard"
        onInspect={vi.fn()}
        onUndoExecution={vi.fn()}
        onAnswerClarification={vi.fn()}
        onOpenPermissionMenu={onOpenPermissionMenu}
        onPrefillReadOnlyPrompt={onPrefillReadOnlyPrompt}
      />,
    );

    expect(screen.getByTestId('ai-msg-attached-refs')).toHaveTextContent('完成数学作业');
    const strip = screen.getByTestId('ai-metrics-strip');
    expect(strip).toHaveTextContent('观察维度');
    expect(strip).toHaveTextContent('2 项');
    expect(strip).toHaveTextContent('3 类');
    expect(strip).toHaveTextContent('待确认');

    expect(screen.getByTestId('ai-guard-box')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ai-guard-action-permissions'));
    expect(onOpenPermissionMenu).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('ai-guard-action-readonly'));
    expect(onPrefillReadOnlyPrompt).toHaveBeenCalledTimes(1);
  });

  it('B-16: moves local read traces out of topbar ChatInfoBar into right Inspector evidence tab', () => {
    const messages: AIChatMessage[] = [
      {
        id: 'a-read',
        sessionId: 's1',
        role: 'assistant',
        createdAt: '2026-12-27T09:00:00.000Z',
        status: 'complete',
        blocks: [
          {
            kind: 'tool-call',
            toolCalls: [
              {
                id: 'tc-1',
                toolName: 'records.query',
                status: 'succeeded',
                startedAt: '2026-12-27T09:00:00.000Z',
                resultSummary: '读取 3 条今日任务',
              },
              {
                id: 'tc-web',
                toolName: 'web.search',
                status: 'succeeded',
                startedAt: '2026-12-27T09:00:00.000Z',
                resultSummary: '搜索外部网页',
              },
            ],
          },
        ],
      },
    ];
    const reads = extractSessionContextReads(messages);
    expect(reads).toHaveLength(1);

    const InspectorEvidenceHarness = () => {
      const { evidenceInspectorContent } = useAIAssistantInspectorContent({
        busyExecutionIds: new Set(),
        persistedChatExecutions: [],
        chatMessages: messages,
        chatExecutions: [],
        contextReads: reads,
        pendingAgentRunCount: 0,
        chatInspectorOpen: true,
        chatInspectorSelection: { tab: 'evidence' },
        chatCloseInspector: vi.fn(),
        handleInspectorTabSelect: vi.fn(),
        onUndoExecution: vi.fn().mockResolvedValue(undefined),
      });
      return (
        <>
          <ChatInfoBar />
          <InspectorPanel
            open
            selection={{ tab: 'evidence' }}
            evidenceContent={evidenceInspectorContent}
          />
        </>
      );
    };

    render(<InspectorEvidenceHarness />);
    expect(screen.queryByTestId('ai-ctx-trigger')).toBeNull();
    expect(screen.queryByTestId('ai-context-pop')).toBeNull();
    const card = screen.getByTestId('ai-inspector-context-reads-card');
    expect(card).toHaveTextContent('已查阅 1 项本机记录');
    expect(screen.getByTestId('ai-inspector-context-reads-list')).toHaveTextContent('读取 3 条今日任务');
  });

  it('B-17: lists unconfigured providers in ModelSelect and routes to preset settings', () => {
    const onOpenProviderSettings = vi.fn();
    render(
      <ModelSelect
        model="gpt-4.1-mini"
        options={[{ id: 'gpt-4.1-mini', label: 'gpt-4.1-mini', isCurrent: true }]}
        loading={false}
        error={null}
        notConfigured={false}
        providerLabel="OpenAI"
        providerPreset="openai"
        onOpenProviderSettings={onOpenProviderSettings}
        onChange={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    const guides = screen.getAllByTestId('ai-chat-provider-guide-item');
    expect(guides.length).toBeGreaterThanOrEqual(5);
    const deepseekBtn = guides.find((el) => el.dataset.providerId === 'deepseek');
    expect(deepseekBtn).toBeDefined();
    expect(deepseekBtn).toHaveTextContent('去配置');
    fireEvent.click(deepseekBtn!);
    expect(onOpenProviderSettings).toHaveBeenCalledWith('deepseek');
  });

  it('B-18 & B-22: renders ChatToast undo bar and keeps sidebar new-conversation button free of persistent shortcut badge', () => {
    const onUndo = vi.fn();
    const onDismiss = vi.fn();
    const { container } = render(
      <>
        <ConversationSidebar
          open
          sessions={[]}
          onSelectSession={vi.fn()}
          onNewConversation={vi.fn()}
        />
        <ChatToast message="已删除对话「周计划」" onUndo={onUndo} onDismiss={onDismiss} />
      </>,
    );

    const newBtn = screen.getByTestId('ai-chat-sidebar-new');
    expect(newBtn).toHaveTextContent('新对话');
    expect(newBtn).not.toHaveTextContent('Ctrl+Shift+N');
    expect(newBtn).not.toHaveTextContent('⌘⇧N');
    expect(container.querySelector('.aiwb-sidebar__kbd')).toBeNull();
    expect(screen.getByTestId('ai-toast')).toHaveTextContent('已删除对话「周计划」');
    fireEvent.click(screen.getByTestId('ai-toast-undo'));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('B-21: supports memory enable switch, disabled filter, inline edit, and soft-forget undo bar', async () => {
    const onUpdateMemory = vi.fn().mockResolvedValue(true);
    const onForgetMemory = vi.fn().mockResolvedValue({
      ok: true,
      forgotten: true,
      deletedAt: '2026-12-27T10:00:00.000Z',
      previousStatus: 'active',
      previousInvalidAt: null,
    });
    const onRestoreMemory = vi.fn().mockResolvedValue(true);
    const snapshot: AgentMemoryCenterSnapshot = {
      generatedAt: '2026-12-27T10:00:00.000Z',
      profileFields: [],
      pendingProposals: [],
      softCommitments: [],
      memories: [
        {
          id: 'm1',
          memoryType: 'semantic',
          domain: 'study',
          title: '早晨背单词效率高',
          content: '早上 7 点到 8 点记忆状态最好',
          segmentedText: '早晨背单词',
          tags: ['学习'],
          validFrom: '2026-12-01',
          validTo: null,
          createdAt: '2026-12-01T08:00:00.000Z',
          invalidAt: null,
          supersededBy: null,
          status: 'active',
          importance: 0.8,
          confidence: 0.9,
          evidenceCount: 2,
          lastAccessedAt: null,
          lastConfirmedAt: '2026-12-20T08:00:00.000Z',
          pinned: false,
          authority: 'user_explicit',
          privacyLevel: 'standard',
          provenance: [],
        },
        {
          id: 'm2',
          memoryType: 'semantic',
          domain: 'study',
          title: '已停用旧规则',
          content: '不再使用的旧方法',
          segmentedText: '旧规则',
          tags: [],
          validFrom: '2026-11-01',
          validTo: null,
          createdAt: '2026-11-01T08:00:00.000Z',
          invalidAt: null,
          supersededBy: null,
          status: 'archived',
          importance: 0.4,
          confidence: 0.7,
          evidenceCount: 1,
          lastAccessedAt: null,
          lastConfirmedAt: '2026-11-01T08:00:00.000Z',
          pinned: false,
          authority: 'ai_inferred',
          privacyLevel: 'standard',
          provenance: [],
        },
      ],
    };

    render(
      <ProfileAndMemoryPanel
        snapshot={snapshot}
        onUpdateMemory={onUpdateMemory}
        onForgetMemory={onForgetMemory}
        onRestoreMemory={onRestoreMemory}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /记忆库/ }));
    expect(screen.getByTestId('ai-memory-item-m2')).toBeInTheDocument();

    // 过滤已停用项
    fireEvent.click(screen.getByTestId('ai-memory-show-disabled-switch'));
    expect(screen.queryByTestId('ai-memory-item-m2')).toBeNull();
    fireEvent.click(screen.getByTestId('ai-memory-show-disabled-switch'));
    expect(screen.getByTestId('ai-memory-item-m2')).toBeInTheDocument();

    // 启停开关
    fireEvent.click(screen.getByTestId('ai-memory-enable-m1'));
    await waitFor(() => {
      expect(onUpdateMemory).toHaveBeenCalledWith({ id: 'm1', status: 'archived' });
      expect(screen.getByTestId('ai-memory-edit-btn-m1')).not.toBeDisabled();
    });

    // 行内编辑
    fireEvent.click(screen.getByTestId('ai-memory-edit-btn-m1'));
    const editForm = screen.getByTestId('ai-memory-edit-form-m1');
    fireEvent.change(within(editForm).getByLabelText('记忆标题'), { target: { value: '早晨专注效率高' } });
    fireEvent.change(within(editForm).getByLabelText('记忆正文'), { target: { value: '早间适合背诵与复习' } });
    fireEvent.click(within(editForm).getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(onUpdateMemory).toHaveBeenCalledWith({
        id: 'm1',
        title: '早晨专注效率高',
        content: '早间适合背诵与复习',
      });
      expect(screen.queryByTestId('ai-memory-edit-form-m1')).toBeNull();
    });

    // 软遗忘 + 底部撤销条恢复
    const card = screen.getByTestId('ai-memory-item-m1');
    fireEvent.click(within(card).getByRole('button', { name: '遗忘' }));
    fireEvent.click(within(screen.getByTestId('ai-memory-forget-confirm-m1')).getByRole('button', { name: '确认遗忘' }));
    await waitFor(() => {
      expect(onForgetMemory).toHaveBeenCalledWith({ id: 'm1', soft: true });
      expect(screen.getByTestId('memory-undo-bar')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('memory-undo-bar-restore'));
    await waitFor(() => {
      expect(onRestoreMemory).toHaveBeenCalledWith({
        id: 'm1',
        expectedDeletedAt: '2026-12-27T10:00:00.000Z',
        previousStatus: 'active',
        previousInvalidAt: null,
      });
    });
  });

  it('AI-125 & AI-129: filters full catalog before truncating, sorts notes by mtimeMs, shows truncation hint, and caches notes readDir', async () => {
    const {
      clearLocalRefCatalogCache,
      filterAndGroupLocalRefsWithMeta,
      loadLocalRefCatalog,
    } = await import('./aiLocalRefs');
    clearLocalRefCatalogCache();

    const readDir = vi.fn().mockResolvedValue({
      success: true,
      data: Array.from({ length: 35 }, (_, i) => ({
        key: i === 34 ? 'Z/最后目录笔记.md' : `A/笔记-${i}.md`,
        title: i === 34 ? '最后目录笔记.md' : `笔记-${i}.md`,
        isLeaf: true,
        type: 'file',
        mtimeMs: i === 34 ? 999999 : i,
      })),
    });
    const prevNotesApi = window.notesAPI;
    window.notesAPI = { ...(prevNotesApi ?? {}), readDir } as typeof window.notesAPI;

    try {
      const first = await loadLocalRefCatalog('2026-12-27', { now: 1000 });
      const second = await loadLocalRefCatalog('2026-12-27', { now: 5000 });
      expect(readDir).toHaveBeenCalledTimes(1);
      expect(second.length).toBe(first.length);

      const unfiltered = filterAndGroupLocalRefsWithMeta(first, '');
      expect(unfiltered.truncated).toBe(true);
      const noteGroup = unfiltered.groups.find((g) => g.kind === 'note');
      expect(noteGroup?.items).toHaveLength(30);
      expect(noteGroup?.items[0]?.title).toBe('最后目录笔记');

      const searched = filterAndGroupLocalRefsWithMeta(first, '笔记-1');
      expect(searched.groups.find((g) => g.kind === 'note')?.items.some((i) => i.title === '笔记-1')).toBe(true);
    } finally {
      window.notesAPI = prevNotesApi;
      clearLocalRefCatalogCache();
    }
  });

  it('AI-183: extractSessionContextReads matches notes.meta_get while blocking unknown future writes', () => {
    const messages: AIChatMessage[] = [
      {
        id: 'a-meta',
        sessionId: 's1',
        role: 'assistant',
        createdAt: '2026-12-27T09:00:00.000Z',
        status: 'complete',
        blocks: [
          {
            kind: 'tool-call',
            toolCalls: [
              { id: 't1', toolName: 'notes.meta_get', status: 'succeeded', startedAt: '2026-12-27T09:00:00.000Z', resultSummary: '读取笔记属性' },
              { id: 't2', toolName: 'records.future_write', status: 'succeeded', startedAt: '2026-12-27T09:00:00.000Z', resultSummary: '未来写操作' },
            ],
          },
        ],
      },
    ];
    const reads = extractSessionContextReads(messages);
    expect(reads.map((r) => r.toolName)).toEqual(['notes.meta_get']);
  });

  it('does not cache stale notes readDir result when notesMutationVersion bumps mid-flight', async () => {
    const { clearLocalRefCatalogCache, loadLocalRefCatalog } = await import('./aiLocalRefs');
    const { dispatchNotesChanged } = await import('../../services/notes');
    clearLocalRefCatalogCache();

    let resolveFirst!: (val: unknown) => void;
    const firstGate = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const readDir = vi
      .fn()
      .mockImplementationOnce(() => firstGate)
      .mockResolvedValueOnce({
        success: true,
        data: [{ key: 'fresh.md', title: 'fresh.md', isLeaf: true, type: 'file', mtimeMs: 200 }],
      });
    const prevNotesApi = window.notesAPI;
    window.notesAPI = { ...(prevNotesApi ?? {}), readDir } as typeof window.notesAPI;

    try {
      const pendingFirst = loadLocalRefCatalog('2026-12-27', { now: 1000 });
      await waitFor(() => {
        expect(readDir).toHaveBeenCalledTimes(1);
      });
      dispatchNotesChanged();
      resolveFirst({
        success: true,
        data: [{ key: 'stale.md', title: 'stale.md', isLeaf: true, type: 'file', mtimeMs: 100 }],
      });
      await pendingFirst;

      const second = await loadLocalRefCatalog('2026-12-27', { now: 2000 });
      expect(readDir).toHaveBeenCalledTimes(2);
      expect(second.some((item) => item.kind === 'note' && item.title === 'fresh')).toBe(true);
    } finally {
      window.notesAPI = prevNotesApi;
      clearLocalRefCatalogCache();
    }
  });

  it('sets tabIndex=-1 on AtRefPopover options and keeps ChatInfoBar free of context-read popover', async () => {
    render(
      <div>
        <ChatInfoBar />
        <ComposerBar
          {...makeComposerProps({
            attachedRefs: [],
            onAttachedRefsChange: vi.fn(),
            logicalToday: '2026-12-27',
          })}
        />
      </div>,
    );

    expect(screen.queryByTestId('ai-ctx-trigger')).toBeNull();
    expect(screen.queryByTestId('ai-context-pop')).toBeNull();

    // AtRefPopover options keep tabIndex=-1 so search input retains keyboard focus and active index stays clamped
    fireEvent.click(screen.getByTestId('ai-composer-at-trigger'));
    await waitFor(() => {
      expect(screen.getAllByRole('option').length).toBeGreaterThan(0);
    });
    for (const opt of screen.getAllByRole('option')) {
      expect(opt).toHaveAttribute('tabindex', '-1');
    }
  });
});
