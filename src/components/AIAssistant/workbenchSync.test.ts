import { describe, expect, it } from 'vitest';
import {
  applyAgentStreamWorkbenchEvent,
  applyUserWorkbenchEdit,
  createInitialWorkbenchState,
} from './workbenchSync';
import type { AIChatStreamEvent } from '../../types/aiStream';
import type { AgentWorkbenchArtifact } from '../../types/aiWorkbench';

const makeStreamEvent = (
  kind: AIChatStreamEvent['kind'],
  payload: string,
  at = '2026-12-11T08:00:00.000Z',
): AIChatStreamEvent => ({
  runId: 'run-wb-1',
  kind,
  payload,
  at,
});

describe('workbenchSync', () => {
  it('creates an empty initial workbench state snapshot', () => {
    expect(createInitialWorkbenchState()).toEqual({
      artifact: null,
      revision: 0,
      updatedAt: '',
      dirtyByUser: false,
    });
  });

  it('handles ui-artifact-open by opening artifact, resetting dirtyByUser, and bumping revision', () => {
    const initial = {
      ...createInitialWorkbenchState(),
      revision: 2,
      dirtyByUser: true,
    };
    const artifact: AgentWorkbenchArtifact = {
      kind: 'note-draft',
      id: 'note-1',
      title: '英语复习提纲',
      relativePath: '学习/英语复习.md',
      content: '# 核心语法\n- 时态梳理',
    };

    const next = applyAgentStreamWorkbenchEvent(
      initial,
      makeStreamEvent('ui-artifact-open', JSON.stringify(artifact), '2026-12-11T08:05:00.000Z'),
    );

    expect(next).toEqual({
      artifact,
      revision: 3,
      updatedAt: '2026-12-11T08:05:00.000Z',
      dirtyByUser: false,
    });
    expect(initial.dirtyByUser).toBe(true);
    expect(initial.revision).toBe(2);
  });

  it('handles ui-state-snapshot for both full snapshot and bare artifact payloads', () => {
    const initial = createInitialWorkbenchState();
    const triageArtifact: AgentWorkbenchArtifact = {
      kind: 'brain-dump-triage',
      id: 'triage-1',
      title: '今日碎片整理',
      items: [
        { id: 'item-1', domain: 'task', title: '交实验报告', date: '2026-12-12', selected: true },
      ],
    };

    const fromSnapshot = applyAgentStreamWorkbenchEvent(
      initial,
      makeStreamEvent(
        'ui-state-snapshot',
        JSON.stringify({
          artifact: triageArtifact,
          revision: 5,
          updatedAt: '2026-12-11T08:10:00.000Z',
          dirtyByUser: false,
        }),
      ),
    );
    expect(fromSnapshot.revision).toBe(5);
    expect(fromSnapshot.artifact).toEqual(triageArtifact);

    const fromBareArtifact = applyAgentStreamWorkbenchEvent(
      fromSnapshot,
      makeStreamEvent(
        'ui-state-snapshot',
        JSON.stringify({
          ...triageArtifact,
          title: '更新后清单',
        }),
        '2026-12-11T08:12:00.000Z',
      ),
    );
    expect(fromBareArtifact.revision).toBe(5);
    expect(fromBareArtifact.artifact?.title).toBe('更新后清单');
    expect(fromBareArtifact.updatedAt).toBe('2026-12-11T08:12:00.000Z');
  });

  it('handles ui-state-delta partial updates without mutating previous state', () => {
    const opened = applyAgentStreamWorkbenchEvent(
      createInitialWorkbenchState(),
      makeStreamEvent(
        'ui-artifact-open',
        JSON.stringify({
          kind: 'energy-schedule',
          id: 'schedule-1',
          title: '周四安排',
          slots: [
            { id: 'slot-1', title: '高数刷题', planDate: '2026-12-11', startTime: '09:00', endTime: '10:30' },
          ],
        }),
      ),
    );

    const updated = applyAgentStreamWorkbenchEvent(
      opened,
      makeStreamEvent(
        'ui-state-delta',
        JSON.stringify({
          title: '周四精力排程（已优化）',
          slots: [
            { id: 'slot-1', title: '高数刷题', planDate: '2026-12-11', startTime: '10:00', endTime: '11:30' },
          ],
        }),
        '2026-12-11T08:15:00.000Z',
      ),
    );

    expect(updated.revision).toBe(2);
    expect(updated.artifact?.kind).toBe('energy-schedule');
    if (updated.artifact?.kind === 'energy-schedule') {
      expect(updated.artifact.title).toBe('周四精力排程（已优化）');
      expect(updated.artifact.slots[0].startTime).toBe('10:00');
    }
    if (opened.artifact?.kind === 'energy-schedule') {
      expect(opened.artifact.title).toBe('周四安排');
      expect(opened.artifact.slots[0].startTime).toBe('09:00');
    }
  });

  it('safely ignores invalid JSON, unknown artifact shapes, and unrelated stream events', () => {
    const base = applyAgentStreamWorkbenchEvent(
      createInitialWorkbenchState(),
      makeStreamEvent(
        'ui-artifact-open',
        JSON.stringify({
          kind: 'note-draft',
          id: 'note-safe',
          title: '原标题',
          content: '原正文',
        }),
      ),
    );

    expect(applyAgentStreamWorkbenchEvent(base, makeStreamEvent('text-delta', 'hello'))).toBe(base);
    expect(applyAgentStreamWorkbenchEvent(base, makeStreamEvent('ui-artifact-open', '{bad json'))).toBe(base);
    expect(applyAgentStreamWorkbenchEvent(base, makeStreamEvent('ui-state-snapshot', '{"artifact":{"kind":"unknown"}}'))).toBe(base);
    expect(applyAgentStreamWorkbenchEvent(base, makeStreamEvent('ui-state-delta', '{"artifactId":"other-id","title":"x"}'))).toBe(base);
    expect(applyAgentStreamWorkbenchEvent(createInitialWorkbenchState(), makeStreamEvent('ui-state-delta', '{"title":"x"}'))).toEqual(
      createInitialWorkbenchState(),
    );
  });

  it('applies user note-draft edits and returns structured delta with dirtyByUser=true', () => {
    const initial = applyAgentStreamWorkbenchEvent(
      createInitialWorkbenchState(),
      makeStreamEvent(
        'ui-artifact-open',
        JSON.stringify({
          kind: 'note-draft',
          id: 'note-2',
          title: '周总结草稿',
          relativePath: '复盘/周总结.md',
          content: '初稿正文',
        }),
      ),
    );

    const { state: next, delta } = applyUserWorkbenchEdit(
      initial,
      {
        type: 'update-note-draft',
        title: '第 15 周总结',
        content: '用户补充后的正文',
      },
      '2026-12-11T09:00:00.000Z',
    );

    expect(next.dirtyByUser).toBe(true);
    expect(next.revision).toBe(2);
    expect(next.updatedAt).toBe('2026-12-11T09:00:00.000Z');
    expect(next.artifact).toEqual({
      kind: 'note-draft',
      id: 'note-2',
      title: '第 15 周总结',
      relativePath: '复盘/周总结.md',
      content: '用户补充后的正文',
    });
    expect(delta).toEqual({
      revision: 2,
      artifactId: 'note-2',
      kind: 'note-draft',
      changes: {
        title: '第 15 周总结',
        content: '用户补充后的正文',
      },
      summary: '用户修改了笔记草稿「第 15 周总结」（标题、正文）',
      updatedAt: '2026-12-11T09:00:00.000Z',
    });
  });

  it('applies triage toggle/update and schedule slot edits cleanly', () => {
    const triageState = applyAgentStreamWorkbenchEvent(
      createInitialWorkbenchState(),
      makeStreamEvent(
        'ui-artifact-open',
        JSON.stringify({
          kind: 'brain-dump-triage',
          id: 'triage-2',
          title: '待整理',
          items: [
            { id: 't1', domain: 'task', title: '买牛奶', date: '2026-12-11', selected: true },
          ],
        }),
      ),
    );

    const toggled = applyUserWorkbenchEdit(
      triageState,
      { type: 'toggle-triage-item', itemId: 't1', selected: false },
      '2026-12-11T09:01:00.000Z',
    );
    expect(toggled.state.dirtyByUser).toBe(true);
    expect(toggled.delta?.summary).toContain('取消勾选');
    if (toggled.state.artifact?.kind === 'brain-dump-triage') {
      expect(toggled.state.artifact.items[0].selected).toBe(false);
    }

    const updatedItem = applyUserWorkbenchEdit(
      toggled.state,
      { type: 'update-triage-item', itemId: 't1', title: '买全脂牛奶', date: '2026-12-12' },
      '2026-12-11T09:02:00.000Z',
    );
    expect(updatedItem.state.revision).toBe(3);
    expect(updatedItem.delta?.changes).toEqual({
      itemId: 't1',
      title: '买全脂牛奶',
      date: '2026-12-12',
    });

    const scheduleState = applyAgentStreamWorkbenchEvent(
      createInitialWorkbenchState(),
      makeStreamEvent(
        'ui-artifact-open',
        JSON.stringify({
          kind: 'energy-schedule',
          id: 'sched-2',
          title: '本周精力排程',
          slots: [
            { id: 's1', title: '论文写作', planDate: '2026-12-11', startTime: '09:00', endTime: '11:00' },
          ],
        }),
      ),
    );

    const editedSlot = applyUserWorkbenchEdit(
      scheduleState,
      {
        type: 'update-schedule-slot',
        slotId: 's1',
        planDate: '2026-12-13',
        startTime: '14:00',
        endTime: '16:00',
      },
      '2026-12-11T09:03:00.000Z',
    );
    expect(editedSlot.state.dirtyByUser).toBe(true);
    expect(editedSlot.delta?.changes).toEqual({
      slotId: 's1',
      planDate: '2026-12-13',
      startTime: '14:00',
      endTime: '16:00',
    });
    expect(editedSlot.delta?.summary).toContain('论文写作');
  });

  it('returns null delta when edit target is missing, kind mismatches, or nothing changes', () => {
    const emptyRes = applyUserWorkbenchEdit(createInitialWorkbenchState(), {
      type: 'update-note-draft',
      title: '新标题',
    });
    expect(emptyRes.delta).toBeNull();

    const noteState = applyAgentStreamWorkbenchEvent(
      createInitialWorkbenchState(),
      makeStreamEvent(
        'ui-artifact-open',
        JSON.stringify({
          kind: 'note-draft',
          id: 'note-3',
          title: '原标题',
          content: '原正文',
        }),
      ),
    );

    const mismatchRes = applyUserWorkbenchEdit(noteState, {
      type: 'toggle-triage-item',
      itemId: 'x',
      selected: false,
    });
    expect(mismatchRes.delta).toBeNull();
    expect(mismatchRes.state).toBe(noteState);

    const noopRes = applyUserWorkbenchEdit(noteState, {
      type: 'update-note-draft',
      title: '原标题',
    });
    expect(noopRes.delta).toBeNull();
    expect(noopRes.state).toBe(noteState);
  });
});
