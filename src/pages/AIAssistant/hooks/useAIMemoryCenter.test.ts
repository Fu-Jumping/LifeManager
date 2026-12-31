import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAIMemoryCenter } from './useAIMemoryCenter';
import type { AgentMemoryCenterSnapshot } from '../../../types/aiMemory';
import type { ElectronAPIWithAIStream } from '../../../types/aiStream';

const NOW = '2026-12-11T09:00:00.000Z';

const setMockElectronAPI = (api: Partial<ElectronAPIWithAIStream> | undefined): void => {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: api,
  });
};

const createSnapshot = (overrides?: Partial<AgentMemoryCenterSnapshot>): AgentMemoryCenterSnapshot => ({
  generatedAt: NOW,
  profileFields: [
    {
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '作息目标',
      valueText: '23:30 入睡',
      authority: 'user_edited',
      confidence: 1,
      evidenceCount: 2,
      evidenceRefs: [],
      privacyLevel: 'standard',
      updatedBy: 'user',
      createdAt: NOW,
      updatedAt: NOW,
    },
  ],
  pendingProposals: [
    {
      id: 'prop-1',
      fieldKey: 'sleep_target',
      currentValue: '23:30 入睡',
      proposedValue: '23:00 前入睡',
      rationale: '近期早睡后白天专注更稳定',
      evidenceRefs: [{ sourceType: 'journal', sourceId: 'j-1', date: '2026-12-10' }],
      confidence: 0.88,
      status: 'pending',
      cooldownUntil: null,
      createdAt: NOW,
      resolvedAt: null,
    },
    {
      id: 'prop-2',
      fieldKey: 'study_window',
      currentValue: null,
      proposedValue: '09:00 - 11:30',
      rationale: '历史已采纳记录不应计入 pendingProposalCount',
      evidenceRefs: [],
      confidence: 0.9,
      status: 'accepted',
      cooldownUntil: null,
      createdAt: NOW,
      resolvedAt: NOW,
    },
  ],
  memories: [
    {
      id: 'mem-1',
      memoryType: 'semantic',
      domain: 'study',
      title: '早晨高数效率高',
      content: '上午九点至十一点适合完成高数难题',
      segmentedText: '上午 九点 高数',
      tags: ['高数'],
      validFrom: '2026-12-01',
      validTo: null,
      createdAt: NOW,
      invalidAt: null,
      supersededBy: null,
      status: 'active',
      importance: 0.8,
      confidence: 0.9,
      evidenceCount: 3,
      lastAccessedAt: null,
      lastConfirmedAt: NOW,
      pinned: false,
      authority: 'ai_inferred',
      privacyLevel: 'standard',
      provenance: [],
    },
  ],
  softCommitments: [],
  ...overrides,
});

describe('useAIMemoryCenter', () => {
  const originalElectronAPI = window.electronAPI;

  afterEach(() => {
    setMockElectronAPI(originalElectronAPI as Partial<ElectronAPIWithAIStream> | undefined);
    vi.restoreAllMocks();
  });

  it('returns undefined snapshot and safe no-op callbacks when memory bridge is unavailable', async () => {
    setMockElectronAPI(undefined);
    const onError = vi.fn();

    const { result } = renderHook(() => useAIMemoryCenter({ onError }));

    expect(result.current.available).toBe(false);
    expect(result.current.memorySnapshot).toBeUndefined();
    expect(result.current.memoryLoading).toBe(false);
    expect(result.current.consolidatingMemory).toBe(false);
    expect(result.current.pendingProposalCount).toBe(0);

    await act(async () => {
      await result.current.refreshMemory();
      await result.current.consolidateMemory();
      await result.current.resolveProfileProposal({ proposalId: 'p1', decision: 'accepted' });
      await result.current.upsertProfileField({
        fieldKey: 'k1',
        category: 'personal',
        label: '标签',
        valueText: '内容',
      });
      await result.current.setProfileLock({ fieldKey: 'k1', locked: true });
      await result.current.updateMemoryItem({ id: 'm1', pinned: true });
      await result.current.forgetMemoryItem({ id: 'm1', reason: '清理' });
    });

    expect(onError).not.toHaveBeenCalled();
    expect(result.current.memorySnapshot).toBeUndefined();
  });

  it('stays idle with memorySnapshot undefined when disabled via options.enabled=false and clears on toggle off', async () => {
    const initialSnapshot = createSnapshot();
    const aiMemoryGetSnapshot = vi.fn().mockResolvedValue(initialSnapshot);
    setMockElectronAPI({ aiMemoryGetSnapshot });

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useAIMemoryCenter({ enabled }),
      { initialProps: { enabled: false } },
    );

    expect(result.current.available).toBe(false);
    expect(result.current.memorySnapshot).toBeUndefined();
    expect(result.current.memoryLoading).toBe(false);
    expect(aiMemoryGetSnapshot).not.toHaveBeenCalled();

    rerender({ enabled: true });

    await waitFor(() => {
      expect(result.current.memorySnapshot).toEqual(initialSnapshot);
    });
    expect(result.current.available).toBe(true);
    expect(result.current.pendingProposalCount).toBe(1);

    rerender({ enabled: false });
    expect(result.current.available).toBe(false);
    expect(result.current.memorySnapshot).toBeUndefined();
    expect(result.current.pendingProposalCount).toBe(0);
  });

  it('fetches initial snapshot on mount, keeps callback identities stable, and computes pendingProposalCount', async () => {
    const snapshot = createSnapshot();
    const aiMemoryGetSnapshot = vi.fn().mockResolvedValue(snapshot);
    setMockElectronAPI({ aiMemoryGetSnapshot });

    const { result, rerender } = renderHook(
      ({ tick }: { tick: number }) =>
        useAIMemoryCenter({
          onError: () => {
            void tick;
          },
        }),
      { initialProps: { tick: 1 } },
    );

    expect(result.current.available).toBe(true);
    expect(result.current.memoryLoading).toBe(true);

    await waitFor(() => {
      expect(result.current.memoryLoading).toBe(false);
    });

    expect(aiMemoryGetSnapshot).toHaveBeenCalledTimes(1);
    expect(result.current.memorySnapshot).toEqual(snapshot);
    expect(result.current.pendingProposalCount).toBe(1);

    const firstRefs = {
      refreshMemory: result.current.refreshMemory,
      consolidateMemory: result.current.consolidateMemory,
      resolveProfileProposal: result.current.resolveProfileProposal,
      upsertProfileField: result.current.upsertProfileField,
      setProfileLock: result.current.setProfileLock,
      updateMemoryItem: result.current.updateMemoryItem,
      forgetMemoryItem: result.current.forgetMemoryItem,
    };

    rerender({ tick: 2 });

    expect(result.current.refreshMemory).toBe(firstRefs.refreshMemory);
    expect(result.current.consolidateMemory).toBe(firstRefs.consolidateMemory);
    expect(result.current.resolveProfileProposal).toBe(firstRefs.resolveProfileProposal);
    expect(result.current.upsertProfileField).toBe(firstRefs.upsertProfileField);
    expect(result.current.setProfileLock).toBe(firstRefs.setProfileLock);
    expect(result.current.updateMemoryItem).toBe(firstRefs.updateMemoryItem);
    expect(result.current.forgetMemoryItem).toBe(firstRefs.forgetMemoryItem);
  });

  it('refreshes snapshot after consolidateMemory and every successful mutation', async () => {
    const snapshotV1 = createSnapshot();
    const snapshotV2 = createSnapshot({
      generatedAt: '2026-12-11T09:05:00.000Z',
      pendingProposals: [],
    });

    const aiMemoryGetSnapshot = vi
      .fn()
      .mockResolvedValueOnce(snapshotV1)
      .mockResolvedValue(snapshotV2);
    const aiMemoryConsolidate = vi.fn().mockResolvedValue({
      scannedJournals: 2,
      scannedReviews: 1,
      extractedFacts: 1,
      promotedSemantic: 1,
      proposedProfileUpdates: 0,
      archivedByDecay: 0,
      skippedExcluded: 0,
      ranAt: NOW,
    });
    const aiProfileResolveProposal = vi.fn().mockResolvedValue({
      ok: true,
      proposal: null,
      field: null,
    });
    const aiProfileUpsert = vi.fn().mockResolvedValue({ ok: true, field: null });
    const aiProfileSetLock = vi.fn().mockResolvedValue({ ok: true, field: null });
    const aiMemoryUpdate = vi.fn().mockResolvedValue({ ok: true, memory: null });
    const aiMemoryForget = vi.fn().mockResolvedValue({ ok: true, forgotten: true });

    setMockElectronAPI({
      aiMemoryGetSnapshot,
      aiMemoryConsolidate,
      aiProfileResolveProposal,
      aiProfileUpsert,
      aiProfileSetLock,
      aiMemoryUpdate,
      aiMemoryForget,
    });

    const onError = vi.fn();
    const { result } = renderHook(() => useAIMemoryCenter({ onError }));

    await waitFor(() => {
      expect(result.current.memoryLoading).toBe(false);
    });
    expect(result.current.pendingProposalCount).toBe(1);

    await act(async () => {
      await result.current.consolidateMemory({ lookbackDays: 14 });
    });
    expect(aiMemoryConsolidate).toHaveBeenCalledWith({ lookbackDays: 14 });
    expect(result.current.consolidatingMemory).toBe(false);
    expect(result.current.pendingProposalCount).toBe(0);
    expect(aiMemoryGetSnapshot).toHaveBeenCalledTimes(2);

    await act(async () => {
      await result.current.resolveProfileProposal({ proposalId: 'prop-1', decision: 'accepted' });
      await result.current.upsertProfileField({
        fieldKey: 'focus_habit',
        category: 'focus',
        label: '专注习惯',
        valueText: '番茄钟 45 分钟',
      });
      await result.current.setProfileLock({ fieldKey: 'focus_habit', locked: true });
      await result.current.updateMemoryItem({ id: 'mem-1', pinned: true });
      await result.current.forgetMemoryItem({ id: 'mem-1', reason: '不再适用' });
    });

    expect(aiProfileResolveProposal).toHaveBeenCalledWith({
      proposalId: 'prop-1',
      decision: 'accepted',
    });
    expect(aiProfileUpsert).toHaveBeenCalledTimes(1);
    expect(aiProfileSetLock).toHaveBeenCalledWith({ fieldKey: 'focus_habit', locked: true });
    expect(aiMemoryUpdate).toHaveBeenCalledWith({ id: 'mem-1', pinned: true });
    expect(aiMemoryForget).toHaveBeenCalledWith({ id: 'mem-1', reason: '不再适用' });
    expect(aiMemoryGetSnapshot).toHaveBeenCalledTimes(7);
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports errors via onError without refreshing snapshot on failed mutations or throwing unhandled errors', async () => {
    const snapshot = createSnapshot();
    const aiMemoryGetSnapshot = vi
      .fn()
      .mockResolvedValueOnce(snapshot)
      .mockRejectedValueOnce(new Error('快照刷新失败'));
    const aiProfileUpsert = vi.fn().mockResolvedValue({
      ok: false,
      error: '画像字段校验失败',
    });
    const aiProfileResolveProposal = vi.fn().mockResolvedValue({
      ok: false,
      reason: 'proposal_not_found',
      proposal: null,
      field: null,
    });
    const aiMemoryConsolidate = vi.fn().mockRejectedValue(new Error('整理通道异常'));
    const aiMemoryForget = vi.fn().mockRejectedValue(new Error('遗忘操作异常'));

    setMockElectronAPI({
      aiMemoryGetSnapshot,
      aiProfileUpsert,
      aiProfileResolveProposal,
      aiMemoryConsolidate,
      aiMemoryForget,
    });

    const onError = vi.fn();
    const { result } = renderHook(() => useAIMemoryCenter({ onError }));

    await waitFor(() => {
      expect(result.current.memoryLoading).toBe(false);
    });

    await act(async () => {
      await result.current.upsertProfileField({
        fieldKey: '',
        category: 'personal',
        label: '',
        valueText: '',
      });
      await result.current.resolveProfileProposal({
        proposalId: 'missing',
        decision: 'rejected',
      });
      await result.current.consolidateMemory();
      await result.current.forgetMemoryItem({ id: 'mem-1' });
      await result.current.refreshMemory();
    });

    expect(aiMemoryGetSnapshot).toHaveBeenCalledTimes(2);
    expect(result.current.consolidatingMemory).toBe(false);
    expect(result.current.memoryLoading).toBe(false);
    expect(onError.mock.calls.map(([msg]) => msg)).toEqual([
      '画像字段校验失败',
      '处理画像更新建议失败',
      '整理通道异常',
      '遗忘操作异常',
      '快照刷新失败',
    ]);
  });

  it('ignores late snapshot resolution or failure after unmount', async () => {
    let resolvePending!: (snapshot: AgentMemoryCenterSnapshot) => void;
    const aiMemoryGetSnapshot = vi.fn(
      () =>
        new Promise<AgentMemoryCenterSnapshot>((resolve) => {
          resolvePending = resolve;
        }),
    );
    setMockElectronAPI({ aiMemoryGetSnapshot });
    const onError = vi.fn();

    const { unmount } = renderHook(() => useAIMemoryCenter({ onError }));
    unmount();

    await act(async () => {
      resolvePending(createSnapshot());
      await Promise.resolve();
    });

    expect(onError).not.toHaveBeenCalled();
  });

  it('surfaces user-facing errors and skips snapshot refresh when consolidateMemory returns skipped status', async () => {
    const aiMemoryGetSnapshot = vi.fn().mockResolvedValue(createSnapshot());
    const aiMemoryConsolidate = vi
      .fn()
      .mockResolvedValueOnce({
        scannedJournals: 0,
        scannedReviews: 0,
        extractedFacts: 0,
        promotedSemantic: 0,
        proposedProfileUpdates: 0,
        archivedByDecay: 0,
        skippedExcluded: 0,
        ranAt: NOW,
        skipped: true,
        reason: 'busy',
      })
      .mockResolvedValueOnce({
        scannedJournals: 0,
        scannedReviews: 0,
        extractedFacts: 0,
        promotedSemantic: 0,
        proposedProfileUpdates: 0,
        archivedByDecay: 0,
        skippedExcluded: 0,
        ranAt: NOW,
        skipped: true,
        reason: 'unavailable',
      });

    setMockElectronAPI({ aiMemoryGetSnapshot, aiMemoryConsolidate });
    const onError = vi.fn();
    const { result } = renderHook(() => useAIMemoryCenter({ onError }));

    await waitFor(() => {
      expect(result.current.memoryLoading).toBe(false);
    });
    expect(aiMemoryGetSnapshot).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.consolidateMemory();
    });
    await act(async () => {
      await result.current.consolidateMemory();
    });

    expect(aiMemoryGetSnapshot).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls.map(([msg]) => msg)).toEqual([
      '记忆整理正在进行中，请稍候',
      '记忆整理服务暂不可用',
    ]);
  });
});
