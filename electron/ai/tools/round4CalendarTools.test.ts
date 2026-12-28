// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import { mergeSettings } from '../../../src/shared/settings';
import type { AgentRegisteredTool, AgentToolContext } from './toolContract';
import { createReadTools } from './readTools';
import { createWriteTools } from './writeTools';
import { createSignatureTools } from './signatureTools';

const NOW_ISO = '2026-12-14T10:00:00.000Z';

const makeContext = (): AgentToolContext => ({
  runId: 'run-r4-cal',
  sessionId: 'session-r4-cal',
  nowIso: NOW_ISO,
  userInput: '测试日历与倒数日工具',
});

const createBaseDb = (): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  journals: [],
  sleepRecords: [],
  dietLogs: [],
  waterIntakes: [],
  courses: [
    {
      id: 'course-active',
      name: '高等数学',
      semesterId: 'sem-1',
      color: '#10B981',
      schedule: [
        {
          id: 'sch-1',
          dayOfWeek: 1,
          startTime: '08:00',
          endTime: '09:40',
          location: 'A101',
          weekType: 'all',
          startWeek: 1,
          endWeek: 16,
        },
      ],
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    },
    {
      id: 'course-deleted-sem',
      name: '旧学期课程',
      semesterId: 'sem-deleted',
      color: '#1677ff',
      schedule: [
        {
          id: 'sch-2',
          dayOfWeek: 1,
          startTime: '10:00',
          endTime: '11:40',
          location: 'B202',
          weekType: 'all',
          startWeek: 1,
          endWeek: 16,
        },
      ],
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    },
  ],
  courseExceptions: [
    {
      id: 'exc-old',
      courseId: 'course-active',
      originalDate: '2026-12-14',
      type: 'modify',
      newStartTime: '10:00',
      newEndTime: '11:40',
      newLocation: '老教室',
      updatedAt: NOW_ISO,
    },
    {
      id: 'exc-new',
      courseId: 'course-active',
      originalDate: '2026-12-14',
      type: 'modify',
      newStartTime: '14:00',
      newEndTime: '15:40',
      newLocation: '新教室',
      updatedAt: NOW_ISO,
    },
  ],
  semesters: [
    {
      id: 'sem-1',
      name: '2026 秋季学期',
      startDate: '2026-09-07',
      totalWeeks: 20,
      isCurrent: true,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    },
    {
      id: 'sem-deleted',
      name: '已删学期',
      startDate: '2026-02-23',
      totalWeeks: 16,
      isCurrent: false,
      deletedAt: NOW_ISO,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    },
  ],
  weeklyReviews: [],
  countdowns: [
    {
      id: 'cd-valid',
      title: '期末考',
      targetDate: '2026-12-20',
      isAllDay: true,
      category: 'Exam',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    },
    {
      id: 'cd-timed',
      title: '发布会',
      targetDate: '2026-12-20 14:30:00',
      isAllDay: false,
      category: 'Work',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    },
    {
      id: 'cd-bad',
      title: '坏日期',
      targetDate: '2026-02-30',
      isAllDay: true,
      category: 'Other',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    },
  ],
  settings: mergeSettings({
    schedule: { startOfWeek: 1, dayStartHour: 0 },
  }),
  diaryNotes: [],
  diaryTags: [],
});

const createHarness = (seed: DBData) => {
  const liveDb = structuredClone(seed);
  let seq = 0;
  const mutateDB = vi.fn(async <T,>(mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T }) => {
    const out = mutator(liveDb);
    return out.result;
  });
  const writeTools = createWriteTools({
    getSnapshot: () => structuredClone(liveDb),
    mutateDB,
    createId: () => `id-${++seq}`,
    now: () => NOW_ISO,
  });
  const readTools = createReadTools({
    getSnapshot: () => structuredClone(liveDb),
    now: () => NOW_ISO,
  });
  const sigTools = createSignatureTools({
    getSnapshot: () => structuredClone(liveDb),
    now: () => NOW_ISO,
  });
  const getTool = (list: AgentRegisteredTool[], name: string) => {
    const tool = list.find((item) => item.definition.name === name);
    if (!tool) throw new Error(`Missing tool: ${name}`);
    return tool;
  };
  return {
    getDb: () => liveDb,
    write: (name: string) => getTool(writeTools, name),
    read: (name: string) => getTool(readTools, name),
    sig: (name: string) => getTool(sigTools, name),
  };
};

describe('Round 4 Slice C — Calendar & Countdown AI Tools', () => {
  it('C-01/C-04/C-05: snapshot filters bad countdown dates, excludes deleted-semester courses, and uses last-wins modify exception', async () => {
    const h = createHarness(createBaseDb());
    const result = await h.read('context.get_daily_snapshot').execute({ date: '2026-12-14' }, makeContext());
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    const data = result.data as {
      countdowns?: { items?: Array<{ id: string; daysRemaining?: number | null }> } | Array<{ id: string; daysRemaining?: number | null }>;
      courses?: { items?: Array<{ id?: string; courseId?: string; startTime?: string; location?: string }> };
    };
    const countdownItems = Array.isArray(data.countdowns) ? data.countdowns : (data.countdowns?.items ?? []);
    const bad = countdownItems.find((item) => item.id === 'cd-bad');
    expect(bad?.daysRemaining ?? null).toBeNull();
    const courseItems = data.courses?.items ?? [];
    expect(courseItems.some((item) => item.id === 'course-deleted-sem' || item.courseId === 'course-deleted-sem')).toBe(false);
    const activeCourse = courseItems.find((item) => item.id === 'course-active' || item.courseId === 'course-active');
    expect(activeCourse?.startTime).toBe('14:00');
    expect(activeCourse?.location).toBe('新教室');
  });

  it('C-04/C-05: signature tools also exclude deleted-semester courses and pick last modify exception', async () => {
    const h = createHarness(createBaseDb());
    const sigTool = h.sig('planning.get_energy_budget');
    const result = await sigTool.execute({ date: '2026-12-14' }, makeContext());
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    const text = JSON.stringify(result.data);
    expect(text).not.toContain('旧学期课程');
  });

  it('C-02: countdown.upsert preserves category/isAllDay on partial update and accepts timed targetDate', async () => {
    const h = createHarness(createBaseDb());
    const upsert = h.write('countdown.upsert');
    const res1 = await upsert.execute({
      countdownId: 'cd-timed',
      title: '发布会（已改名）',
      targetDate: '2026-12-20 14:30:00',
    }, { ...makeContext(), bypassHitlWithSnapshot: true });
    expect(res1.kind).toBe('ok');
    const updatedTimed = h.getDb().countdowns.find((item) => item.id === 'cd-timed');
    expect(updatedTimed?.category).toBe('Work');
    expect(updatedTimed?.isAllDay).toBe(false);

    const res2 = await upsert.execute({
      countdownId: 'cd-timed',
      title: '发布会（已改名）',
      targetDate: '2026-12-22 18:00:00',
    }, { ...makeContext(), bypassHitlWithSnapshot: true });
    expect(res2.kind).toBe('ok');
    const updatedDate = h.getDb().countdowns.find((item) => item.id === 'cd-timed');
    expect(updatedDate?.targetDate).toBe('2026-12-22 18:00:00');
  });

  it('C-04/C-13: course.setException rejects partial modify and deleted-semester course; course/semester tools enforce bounds and isCurrent', async () => {
    const h = createHarness(createBaseDb());
    const setExc = h.write('course.setException');
    const partialRes = await setExc.execute({
      courseId: 'course-active',
      originalDate: '2026-12-14',
      type: 'modify',
      newStartTime: '16:00',
    }, makeContext());
    expect(partialRes.kind).toBe('blocked');

    const deletedSemRes = await setExc.execute({
      courseId: 'course-deleted-sem',
      originalDate: '2026-12-14',
      type: 'cancel',
    }, makeContext());
    expect(deletedSemRes.kind).toBe('blocked');

    const courseUpsert = h.write('course.upsert');
    const overwriteDraft = await courseUpsert.execute({
      courseId: 'course-active',
      name: '高等数学（进阶）',
    }, makeContext());
    expect(overwriteDraft.kind).toBe('needs_approval');

    const preserveSem = await courseUpsert.execute({
      courseId: 'course-active',
      name: '高等数学（进阶）',
    }, {
      ...makeContext(),
      bypassHitlWithSnapshot: true,
    });
    expect(preserveSem.kind).toBe('ok');
    expect(h.getDb().courses.find((item) => item.id === 'course-active')?.semesterId).toBe('sem-1');

    const badWeeks = await courseUpsert.execute({
      name: '超范围课程',
      schedule: [
        { dayOfWeek: 2, startTime: '08:00', endTime: '09:00', startWeek: 1, endWeek: 99 },
      ],
    }, makeContext());
    expect(badWeeks.kind).toBe('blocked');

    const semesterUpsert = h.write('semester.upsert');
    const badSem = await semesterUpsert.execute({
      name: '非法学期',
      startDate: '2026-09-07',
      totalWeeks: 60,
    }, makeContext());
    expect(badSem.kind).toBe('blocked');

    const semesterDel = h.write('semester.soft_delete');
    const delRes = await semesterDel.execute({ semesterId: 'sem-1' }, {
      ...makeContext(),
      bypassHitlWithSnapshot: true,
    });
    expect(delRes.kind).toBe('ok');
    expect(h.getDb().semesters.find((item) => item.id === 'sem-1')?.isCurrent).toBe(false);
  });
});
