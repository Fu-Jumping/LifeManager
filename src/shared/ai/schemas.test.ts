import { describe, expect, it } from 'vitest';
import {
  AI_ASSISTANT_COACH_JSON_SCHEMA,
  AI_ASSISTANT_PARSE_JSON_SCHEMA,
  normalizeAIAssistantCoachResult,
  normalizeAIAssistantParsePayload,
  normalizeAIAssistantParsePayloadWithReport,
  normalizeAIReflectionLetterResult,
} from './schemas';

describe('2026-11-10 G3：周期短语换算与饮食数量透传', () => {
  it('recurringPhrase 原样保留并由本地词法换算出 recurring', () => {
    const normalized = normalizeAIAssistantParsePayload({
      tasks: [
        { title: '给工位的多肉浇水', planDate: '明天', recurringPhrase: '每隔一天', isDailyPlan: false },
        { title: '背单词', recurringPhrase: '工作日', isDailyPlan: false },
        { title: '普通任务', isDailyPlan: false },
      ],
    });

    expect(normalized.tasks[0].recurringPhrase).toBe('每隔一天');
    expect(normalized.tasks[0].recurring).toEqual({ frequency: 'daily', interval: 2 });
    expect(normalized.tasks[1].recurring).toEqual({
      frequency: 'weekly',
      interval: 1,
      byDay: [1, 2, 3, 4, 5],
    });
    expect(normalized.tasks[2].recurringPhrase).toBeUndefined();
    expect(normalized.tasks[2].recurring).toBeUndefined();
  });

  // 2026-11-11 R2：有限跨天区间（「11月12日到15日」「连续四天」）必须换算成
  // 起止日期，否则多天任务会被压成单日。
  it('dateRangePhrase 由本地词法换算出起止日期', () => {
    const normalized = normalizeAIAssistantParsePayload(
      {
        tasks: [
          { title: '去杭州出差', dateRangePhrase: '11月12日到15日', isDailyPlan: false },
          { title: '赶毕设', dateRangePhrase: '连续四天', planDate: '明天', isDailyPlan: false },
          { title: '普通任务', isDailyPlan: false },
        ],
      },
      { activeDate: '2026-11-11' },
    );

    expect(normalized.tasks[0].dateRangePhrase).toBe('11月12日到15日');
    expect(normalized.tasks[0].dateRange).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });
    // 归一化层只有 activeDate 可当锚点（「明天」此时尚未解析成 ISO）；
    // 「明天起连续四天」由 taskDateResolution 校准 planDate 后再重算区间。
    expect(normalized.tasks[1].dateRange).toEqual({
      startDate: '2026-11-11',
      endDate: '2026-11-14',
      days: 4,
    });
    expect(normalized.tasks[2].dateRangePhrase).toBeUndefined();
    expect(normalized.tasks[2].dateRange).toBeUndefined();
  });

  it('dateRange 在缺锚点时保留已换算对象，并与周期语义互斥', () => {
    // 草稿恢复 / 提案回放：没有 activeDate，但对象已算过，必须原样保住。
    const restored = normalizeAIAssistantParsePayload({
      tasks: [{
        title: '去杭州出差',
        dateRange: { startDate: '2026-11-12', endDate: '2026-11-15', days: 4 },
        isDailyPlan: false,
      }],
    });
    expect(restored.tasks[0].dateRange).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });

    // 区间对象被篡改（端点倒置 / 天数造假）时按起止重算或直接丢弃。
    const tampered = normalizeAIAssistantParsePayload({
      tasks: [{
        title: '去杭州出差',
        dateRange: { startDate: '2026-11-15', endDate: '2026-11-12', days: 99 },
        isDailyPlan: false,
      }],
    });
    expect(tampered.tasks[0].dateRange).toBeUndefined();

    // 周期优先：「11月12到15日每天」按周期处理，不产生区间。
    const recurringWins = normalizeAIAssistantParsePayload(
      {
        tasks: [{
          title: '跑步',
          recurringPhrase: '每天',
          dateRangePhrase: '11月12日到15日',
          isDailyPlan: false,
        }],
      },
      { activeDate: '2026-11-11' },
    );
    expect(recurringWins.tasks[0].recurringPhrase).toBe('每天');
    expect(recurringWins.tasks[0].recurring).toBeTruthy();
    expect(recurringWins.tasks[0].dateRange).toBeUndefined();
  });

  it('quantityText 原样透传且空值丢弃', () => {
    const normalized = normalizeAIAssistantParsePayload({
      dietCandidates: [
        { name: '米饭', quantityText: ' 两碗 ' },
        { name: '奶茶', quantityText: '   ' },
      ],
    });

    expect(normalized.dietCandidates[0].quantityText).toBe('两碗');
    expect(normalized.dietCandidates[1].quantityText).toBeUndefined();
  });
});

describe('normalizeAIAssistantParsePayload', () => {
  it('keeps supported fields and drops invalid entries', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarifications: [' needs clarification ', '', 3],
      clarificationQuestions: [
        {
          id: ' scheduling ',
          question: ' 这是安排在今天还是明天？ ',
          selectionMode: 'single',
          options: [
            {
              id: 'today',
              label: ' 今天 ',
              contextAppend: ' 这件事安排在今天处理。 ',
            },
            {
              id: 'tomorrow',
              label: ' 明天 ',
              contextAppend: ' 这件事安排在明天处理。 ',
            },
            {
              id: 'bad-empty',
              label: ' ',
              contextAppend: 'ignored',
            },
            {
              id: 'today',
              label: '重复 today',
              contextAppend: 'duplicate',
            },
          ],
        },
        {
          id: ' too-many-options ',
          question: ' 选择更接近的一项 ',
          selectionMode: 'multiple',
          options: [
            { id: '1', label: '选项 1', contextAppend: '上下文 1' },
            { id: '2', label: '选项 2', contextAppend: '上下文 2' },
            { id: '3', label: '选项 3', contextAppend: '上下文 3' },
            { id: '4', label: '选项 4', contextAppend: '上下文 4' },
            { id: '5', label: '选项 5', contextAppend: '上下文 5' },
          ],
        },
        {
          id: 'invalid-question',
          question: ' 只有一个有效选项，应该被丢弃 ',
          selectionMode: 'single',
          options: [
            { id: 'kept', label: '保留', contextAppend: '保留' },
            { id: 'bad', label: '', contextAppend: 'bad' },
          ],
        },
      ],
      tasks: [
        {
          title: ' Fix export regression ',
          scene: 'study',
          isDailyPlan: true,
          estimatedMinutes: 45,
          startTime: ' 09:00 ',
          endTime: ' 09:45 ',
          color: ' #1677ff ',
        },
        {
          title: '   ',
          isDailyPlan: true,
        },
      ],
      taskUpdates: [
        {
          targetHint: ' mentor follow-up ',
          selectedTaskId: ' task-update-1 ',
          planDate: ' 2026-04-19 ',
          startTime: ' 15:00 ',
          endTime: ' 15:30 ',
          color: ' #52c41a ',
        },
        {
          targetHint: ' ',
          description: 'bad',
        },
      ],
      projectProgressCandidates: [
        {
          targetHint: ' graduation project ',
          selectedTaskId: ' task-progress-1 ',
          mode: 'delta',
          value: 2,
          note: ' wrapped another chapter ',
        },
        {
          targetHint: ' paused project ',
          mode: 'pause',
        },
        {
          targetHint: ' missing number ',
          mode: 'absolute',
        },
      ],
      dailySummaryDraft: {
        appendText: ' Wrapped sync and AI assistant today. ',
        showInLibrary: false,
      },
      weeklyReviewDraft: {
        contentAppend: ' This week moved faster than expected. ',
      },
      sleepCandidate: {
        bedtime: '01:00',
        quality: 4,
        tags: [' late ', ' light ', ''],
      },
      focusCandidates: [
        {
          date: ' 2026-04-18 ',
          startTime: ' 14:00 ',
          endTime: ' 14:45 ',
          duration: 45,
          tag: ' 深度复习 ',
          content: ' 高数第 3 章 ',
          taskTargetHint: ' 高数复习 ',
          selectedTaskId: ' task-1 ',
          habitTargetHint: ' 晚间专注 ',
          selectedHabitId: ' habit-1 ',
          isConcurrent: true,
        },
        {
          duration: 0,
        },
      ],
      dietCandidates: [
        {
          name: ' noodles and eggs ',
          mealType: 'lunch',
          icons: ['Rice', 'FaEgg', '不存在的图标'],
          tags: [' homemade ', ' high-protein ', 'unknown'],
          feeling: 'perfect',
          cost: 18,
        },
        {
          name: '',
        },
      ],
      habitRecordCandidates: [
        {
          habitTargetHint: ' 睡前复盘 ',
          selectedHabitId: ' habit-1 ',
          date: ' 2026-04-18 ',
          value: 1,
          note: ' 已完成 ',
        },
        {
          habitTargetHint: ' ',
          value: 1,
        },
      ],
      habitCandidates: [
        {
          title: ' 晚间拉伸 ',
          type: 'time',
          goal: 15,
          unit: ' 分钟 ',
          frequency: {
            type: 'daily',
          },
          timeOfDay: 'evening',
          initialRecord: {
            date: ' 2026-04-18 ',
            value: 15,
            note: ' 首次补记 ',
          },
        },
        {
          title: ' ',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: {
            type: 'daily',
          },
        },
      ],
      waterCandidate: {
        goal: 2000,
        intakes: [
          {
            amount: 300,
            time: '14:00',
          },
          {
            amount: 0,
          },
        ],
      },
      memoryDrafts: [
        {
          kind: 'stable_constraint',
          title: ' no heavy work after 11pm ',
          summary: ' Late-night energy drops quickly after 23:00. ',
          confidence: 0.82,
          riskLevel: 'low',
          sourceRefs: [
            {
              sourceType: 'journal',
              sourceId: '2026-04-18:lifeLog',
              label: '2026-04-18 life log',
              excerpt: ' after 11pm I do not want to handle hard work ',
            },
          ],
        },
        {
          kind: 'unknown',
          title: '',
          summary: '',
        },
      ],
      unclassifiedText: ' remaining text ',
    });

    expect(normalized).toEqual({
      clarifications: ['needs clarification'],
      clarificationQuestions: [
        {
          id: 'scheduling',
          question: '这是安排在今天还是明天？',
          selectionMode: 'single',
          options: [
            {
              id: 'today',
              label: '今天',
              contextAppend: '这件事安排在今天处理。',
            },
            {
              id: 'tomorrow',
              label: '明天',
              contextAppend: '这件事安排在明天处理。',
            },
          ],
        },
        {
          id: 'too-many-options',
          question: '选择更接近的一项',
          selectionMode: 'multiple',
          options: [
            { id: '1', label: '选项 1', contextAppend: '上下文 1' },
            { id: '2', label: '选项 2', contextAppend: '上下文 2' },
            { id: '3', label: '选项 3', contextAppend: '上下文 3' },
            { id: '4', label: '选项 4', contextAppend: '上下文 4' },
          ],
        },
      ],
      tasks: [
        {
          title: 'Fix export regression',
          scene: 'study',
          isDailyPlan: true,
          estimatedMinutes: 45,
          startTime: '09:00',
          endTime: '09:45',
          color: '#1677ff',
        },
      ],
      taskUpdates: [
        {
          targetHint: 'mentor follow-up',
          selectedTaskId: 'task-update-1',
          planDate: '2026-04-19',
          startTime: '15:00',
          endTime: '15:30',
          color: '#52c41a',
        },
      ],
      projectProgressCandidates: [
        {
          targetHint: 'graduation project',
          selectedTaskId: 'task-progress-1',
          mode: 'delta',
          value: 2,
          note: 'wrapped another chapter',
        },
        {
          targetHint: 'paused project',
          mode: 'pause',
        },
      ],
      dailySummaryDraft: {
        appendText: 'Wrapped sync and AI assistant today.',
        showInLibrary: false,
      },
      weeklyReviewDraft: {
        contentAppend: 'This week moved faster than expected.',
      },
      sleepCandidate: {
        bedtime: '01:00',
        quality: 4,
        tags: ['late', 'light'],
      },
      focusCandidates: [
        {
          date: '2026-04-18',
          startTime: '14:00',
          endTime: '14:45',
          duration: 45,
          tag: '深度复习',
          content: '高数第 3 章',
          taskTargetHint: '高数复习',
          selectedTaskId: 'task-1',
          habitTargetHint: '晚间专注',
          selectedHabitId: 'habit-1',
          isConcurrent: true,
        },
      ],
      dietCandidates: [
        {
          name: 'noodles and eggs',
          mealType: 'lunch',
          icons: ['FaBowlRice', 'FaEgg'],
          tags: ['homemade', 'high-protein'],
          feeling: 'perfect',
          cost: 18,
        },
      ],
      habitRecordCandidates: [
        {
          habitTargetHint: '睡前复盘',
          selectedHabitId: 'habit-1',
          date: '2026-04-18',
          value: 1,
          note: '已完成',
        },
      ],
      habitCandidates: [
        {
          title: '晚间拉伸',
          type: 'time',
          goal: 15,
          unit: '分钟',
          frequency: {
            type: 'daily',
          },
          timeOfDay: 'evening',
          initialRecord: {
            date: '2026-04-18',
            value: 15,
            note: '首次补记',
          },
        },
      ],
      waterCandidate: {
        goal: 2000,
        intakes: [
          {
            amount: 300,
            time: '14:00',
          },
        ],
      },
      memoryDrafts: [
        {
          kind: 'stable_constraint',
          title: 'no heavy work after 11pm',
          summary: 'Late-night energy drops quickly after 23:00.',
          confidence: 0.82,
          riskLevel: 'low',
          sourceRefs: [
            {
              sourceType: 'journal',
              sourceId: '2026-04-18:lifeLog',
              label: '2026-04-18 life log',
              excerpt: 'after 11pm I do not want to handle hard work',
            },
          ],
        },
      ],
      unclassifiedText: 'remaining text',
    });
  });

  it('reports dropped invalid diet and sleep nap candidates while keeping valid siblings', () => {
    const report = normalizeAIAssistantParsePayloadWithReport({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [],
      taskUpdates: [],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: {
        date: '2026-05-23',
        bedtime: '23:40',
        wakeTime: '7:10',
        naps: [
          { startTime: '13:00', endTime: '13:25' },
          { startTime: '14:00' },
        ],
      },
      focusCandidates: [],
      dietCandidates: [
        { name: '鸡胸肉沙拉', mealType: '午餐' },
        { mealType: '晚餐' },
      ],
      habitRecordCandidates: [],
      habitCandidates: [],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });

    expect(report.payload.dietCandidates).toEqual([
      expect.objectContaining({ name: '鸡胸肉沙拉', mealType: 'lunch' }),
    ]);
    expect(report.payload.sleepCandidate?.naps).toHaveLength(1);
    expect(report.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        path: 'dietCandidates[1]',
        code: 'missing-required-field',
      }),
      expect.objectContaining({
        path: 'sleepCandidate.naps[1]',
        code: 'dropped-invalid-candidate',
      }),
    ]));
  });

  it('returns the empty payload for non-object values', () => {
    expect(normalizeAIAssistantParsePayload('bad')).toEqual({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [],
      taskUpdates: [],
      projectProgressCandidates: [],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: null,
      focusCandidates: [],
      dietCandidates: [],
      habitRecordCandidates: [],
      habitCandidates: [],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });
  });

  it('declares the locked top-level AI parse schema keys', () => {
    expect(AI_ASSISTANT_PARSE_JSON_SCHEMA.required).toEqual([
      'clarifications',
      'clarificationQuestions',
      'tasks',
      'taskUpdates',
      'projectProgressCandidates',
      'dailySummaryDraft',
      'weeklyReviewDraft',
      'sleepCandidate',
      'focusCandidates',
      'dietCandidates',
      'habitRecordCandidates',
      'habitCandidates',
      'waterCandidate',
      'memoryDrafts',
      'unclassifiedText',
    ]);
  });

  it('keeps habit scenes valid in both the strict parse schema and the normalized payload', () => {
    expect(
      AI_ASSISTANT_PARSE_JSON_SCHEMA.properties.tasks.items.properties.scene.enum,
    ).toContain('habit');
    expect(
      AI_ASSISTANT_PARSE_JSON_SCHEMA.properties.taskUpdates.items.properties.scene.enum,
    ).toContain('habit');

    const normalized = normalizeAIAssistantParsePayload({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [
        {
          title: '睡前复盘',
          scene: 'habit',
          isDailyPlan: false,
        },
      ],
      taskUpdates: [
        {
          targetHint: '睡前复盘',
          scene: 'habit',
        },
      ],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: null,
      focusCandidates: [],
      dietCandidates: [],
      habitRecordCandidates: [],
      habitCandidates: [],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });

    expect(normalized.tasks[0]?.scene).toBe('habit');
    expect(normalized.taskUpdates[0]?.scene).toBe('habit');
  });

  it('declares taskUpdates.selectedTaskId in the strict parse schema and keeps it during normalization', () => {
    expect(
      AI_ASSISTANT_PARSE_JSON_SCHEMA.properties.taskUpdates.items.properties.selectedTaskId,
    ).toEqual({ type: 'string' });

    const normalized = normalizeAIAssistantParsePayload({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [],
      taskUpdates: [
        {
          targetHint: '数据库作业',
          selectedTaskId: ' task-42 ',
          status: 'completed',
        },
      ],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: null,
      focusCandidates: [],
      dietCandidates: [],
      habitRecordCandidates: [],
      habitCandidates: [],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });

    expect(normalized.taskUpdates).toEqual([
      {
        targetHint: '数据库作业',
        selectedTaskId: 'task-42',
        status: 'completed',
      },
    ]);
  });

  it('uses diet name as the main field, keeps itemsText only as fallback, and never normalizes healthScore', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [],
      taskUpdates: [],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: null,
      focusCandidates: [],
      dietCandidates: [
        {
          itemsText: '  兼容旧字段早餐  ',
          mealType: 'breakfast',
          healthScore: 5,
        },
        {
          name: '鸡胸肉沙拉',
          mealType: 'lunch',
          healthScore: 4,
        },
      ],
      habitRecordCandidates: [],
      habitCandidates: [],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });

    expect(normalized.dietCandidates).toEqual([
      {
        name: '兼容旧字段早餐',
        mealType: 'breakfast',
      },
      {
        name: '鸡胸肉沙拉',
        mealType: 'lunch',
      },
    ]);
    expect(normalized.dietCandidates[0]).not.toHaveProperty('healthScore');
    expect(normalized.dietCandidates[1]).not.toHaveProperty('healthScore');
  });

  it('normalizes habit candidate frequency days by frequency type', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [],
      taskUpdates: [],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: null,
      focusCandidates: [],
      dietCandidates: [],
      habitRecordCandidates: [],
      habitCandidates: [
        {
          title: 'Monthly review',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'monthly',
            days: [1, 15, 31, 32],
          },
        },
        {
          title: 'Weekly cleanup',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'weekly',
            days: [0, 3, 6, 7],
          },
        },
      ],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });

    expect(normalized.habitCandidates).toEqual([
      {
        title: 'Monthly review',
        type: 'boolean',
        goal: 1,
        unit: 'time',
        frequency: {
          type: 'monthly',
          days: [1, 15, 31],
        },
      },
      {
        title: 'Weekly cleanup',
        type: 'boolean',
        goal: 1,
        unit: 'time',
        frequency: {
          type: 'weekly',
          days: [0, 3, 6],
        },
      },
    ]);
  });

  it('drops incomplete weekly monthly and custom habit frequencies while keeping complete ones', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [],
      taskUpdates: [],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: null,
      focusCandidates: [],
      dietCandidates: [],
      habitRecordCandidates: [],
      habitCandidates: [
        {
          title: 'Invalid weekly',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'weekly',
          },
        },
        {
          title: 'Valid weekly',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'weekly',
            days: [1, 7],
          },
        },
        {
          title: 'Invalid monthly',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'monthly',
            days: [32],
          },
        },
        {
          title: 'Valid monthly',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'monthly',
            days: [1, 32],
          },
        },
        {
          title: 'Invalid custom',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'custom',
            interval: 0,
          },
        },
        {
          title: 'Valid custom',
          type: 'boolean',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'custom',
            interval: 3,
          },
        },
      ],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });

    expect(normalized.habitCandidates).toEqual([
      {
        title: 'Valid weekly',
        type: 'boolean',
        goal: 1,
        unit: 'time',
        frequency: {
          type: 'weekly',
          days: [1],
        },
      },
      {
        title: 'Valid monthly',
        type: 'boolean',
        goal: 1,
        unit: 'time',
        frequency: {
          type: 'monthly',
          days: [1],
        },
      },
      {
        title: 'Valid custom',
        type: 'boolean',
        goal: 1,
        unit: 'time',
        frequency: {
          type: 'custom',
          interval: 3,
        },
      },
    ]);
  });

  it('drops habit record candidates without value', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [],
      taskUpdates: [],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: null,
      focusCandidates: [],
      dietCandidates: [],
      habitRecordCandidates: [
        {
          habitTargetHint: 'Read',
          date: '2026-05-04',
        },
        {
          habitTargetHint: 'Stretch',
          value: 1,
          date: '2026-05-04',
        },
      ],
      habitCandidates: [],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });

    expect(normalized.habitRecordCandidates).toEqual([
      {
        habitTargetHint: 'Stretch',
        value: 1,
        date: '2026-05-04',
      },
    ]);
  });

  it('drops habit candidates with initialRecord missing value', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [],
      taskUpdates: [],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: null,
      focusCandidates: [],
      dietCandidates: [],
      habitRecordCandidates: [],
      habitCandidates: [
        {
          title: 'Bad habit candidate',
          type: 'count',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'daily',
          },
          initialRecord: {
            date: '2026-05-04',
            note: 'missing value',
          },
        },
        {
          title: 'Valid habit candidate',
          type: 'count',
          goal: 1,
          unit: 'time',
          frequency: {
            type: 'daily',
          },
          initialRecord: {
            date: '2026-05-04',
            value: 1,
          },
        },
      ],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });

    expect(normalized.habitCandidates).toEqual([
      {
        title: 'Valid habit candidate',
        type: 'count',
        goal: 1,
        unit: 'time',
        frequency: {
          type: 'daily',
        },
        initialRecord: {
          date: '2026-05-04',
          value: 1,
        },
      },
    ]);
  });

  it('normalizes localized enum aliases and non-standard date-time formats in candidates', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarifications: [],
      clarificationQuestions: [],
      tasks: [
        {
          title: '整理资料',
          isDailyPlan: '是',
          planDate: '2026/5/8',
          estimatedMinutes: '45分钟',
          startTime: '8:5',
          endTime: '9点30分',
          scene: '学习',
          quadrant: '第一象限',
          status: '已完成',
        },
      ],
      taskUpdates: [],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: {
        date: '2026年5月8日',
        bedtime: '23点30分',
        wakeTime: '7:00',
        quality: '不错',
        sleepLatencyMinutes: '20分钟',
        nightAwakenings: '2次',
        wakeEnergy: '4',
        naps: [
          {
            startTime: '13点',
            endTime: '13:45',
            note: '午休补觉',
          },
          {
            startTime: '无效',
            endTime: '13:20',
          },
        ],
      },
      focusCandidates: [
        {
          date: '2026.5.8',
          startTime: '8：00',
          endTime: '9：15',
          duration: '75',
          isConcurrent: 'true',
        },
      ],
      dietCandidates: [
        {
          name: '豆浆鸡蛋',
          date: '2026.5.8',
          time: '7点半',
          mealType: '早餐',
          icons: ['Rice', 'FaEgg', 'unknown-icon'],
          tags: ['食堂', '高蛋白', '清淡', '高蛋白'],
          feeling: '正好',
          cost: '12.5',
        },
      ],
      habitRecordCandidates: [
        {
          habitTargetHint: '晚间复盘',
          value: '1',
          date: '2026/5/8',
        },
      ],
      habitCandidates: [
        {
          title: '晚间拉伸',
          type: '计时',
          goal: '15',
          unit: '分钟',
          frequency: {
            type: '每周',
            days: ['1', '3', '7'],
          },
          timeOfDay: '晚上',
          initialRecord: {
            date: '2026年5月8日',
            value: '15',
          },
        },
      ],
      waterCandidate: {
        date: '2026/5/8',
        goal: '2000ml',
        intakes: [
          {
            amount: '300ml',
            time: '8点半',
          },
          {
            amount: '0',
          },
        ],
      },
      memoryDrafts: [],
      unclassifiedText: '',
    });

    expect(normalized.tasks).toEqual([
      {
        title: '整理资料',
        isDailyPlan: true,
        planDate: '2026-05-08',
        estimatedMinutes: 45,
        startTime: '08:05',
        endTime: '09:30',
        scene: 'study',
        quadrant: 'q1',
        status: 'completed',
      },
    ]);
    expect(normalized.sleepCandidate).toEqual({
      date: '2026-05-08',
      bedtime: '23:30',
      wakeTime: '07:00',
      quality: 4,
      sleepLatencyMinutes: 20,
      nightAwakenings: 2,
      wakeEnergy: 4,
      naps: [
        {
          startTime: '13:00',
          endTime: '13:45',
          duration: 45,
          note: '午休补觉',
        },
      ],
    });
    expect(normalized.focusCandidates).toEqual([
      {
        date: '2026-05-08',
        startTime: '08:00',
        endTime: '09:15',
        duration: 75,
        isConcurrent: true,
      },
    ]);
    expect(normalized.dietCandidates).toEqual([
      {
        name: '豆浆鸡蛋',
        date: '2026-05-08',
        time: '07:30',
        mealType: 'breakfast',
        icons: ['FaBowlRice', 'FaEgg'],
        tags: ['canteen', 'high-protein', 'light'],
        feeling: 'perfect',
        cost: 12.5,
      },
    ]);
    expect(normalized.habitRecordCandidates).toEqual([
      {
        habitTargetHint: '晚间复盘',
        value: 1,
        date: '2026-05-08',
      },
    ]);
    expect(normalized.habitCandidates).toEqual([
      {
        title: '晚间拉伸',
        type: 'time',
        goal: 15,
        unit: '分钟',
        frequency: {
          type: 'weekly',
          days: [1, 3],
        },
        timeOfDay: 'evening',
        initialRecord: {
          date: '2026-05-08',
          value: 15,
        },
      },
    ]);
    expect(normalized.waterCandidate).toEqual({
      date: '2026-05-08',
      goal: 2000,
      intakes: [
        {
          amount: 300,
          time: '08:30',
        },
      ],
    });
  });

  it('keeps structurally-complete questions, defaulting invalid modes and dropping empties', () => {
    expect(
      normalizeAIAssistantParsePayload({
        clarifications: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      }).clarificationQuestions,
    ).toEqual([]);

    const questions = normalizeAIAssistantParsePayload({
      clarifications: [],
      clarificationQuestions: [
        {
          id: 'bad-mode',
          question: 'bad mode',
          selectionMode: 'whatever',
          options: [
            { id: 'a', label: 'A', contextAppend: 'A' },
            { id: 'b', label: 'B', contextAppend: 'B' },
          ],
        },
        {
          id: 'duplicate-options',
          question: 'duplicate options',
          selectionMode: 'single',
          options: [
            { id: 'same', label: 'A', contextAppend: 'A' },
            { id: 'same', label: 'B', contextAppend: 'B' },
            { id: 'empty-context', label: 'C', contextAppend: '' },
          ],
        },
        {
          id: 'no-question',
          selectionMode: 'single',
          options: [
            { id: 'a', label: 'A', contextAppend: 'A' },
            { id: 'b', label: 'B', contextAppend: 'B' },
          ],
        },
      ],
      tasks: [],
      taskUpdates: [],
      dailySummaryDraft: null,
      weeklyReviewDraft: null,
      sleepCandidate: null,
      focusCandidates: [],
      dietCandidates: [],
      habitRecordCandidates: [],
      habitCandidates: [],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    }).clarificationQuestions;

    // P2-3：非法 selectionMode 容错为 single 保留；空 contextAppend 回退为
    // label；语义缺失（无 question）与同 id 重复选项仍被丢弃。
    expect(questions).toHaveLength(2);
    expect(questions[0]).toMatchObject({
      id: 'bad-mode',
      question: 'bad mode',
      selectionMode: 'single',
      options: [
        { id: 'a', label: 'A', contextAppend: 'A' },
        { id: 'b', label: 'B', contextAppend: 'B' },
      ],
    });
    expect(questions[1]).toMatchObject({
      id: 'duplicate-options',
      selectionMode: 'single',
      options: [
        { id: 'same', label: 'A', contextAppend: 'A' },
        { id: 'empty-context', label: 'C', contextAppend: 'C' },
      ],
    });
  });

  it('deduplicates clarification questions by id before keeping the first two', () => {
    expect(
      normalizeAIAssistantParsePayload({
        clarifications: [],
        clarificationQuestions: [
          {
            id: 'schedule-day',
            question: '这是今天还是明天？',
            selectionMode: 'single',
            options: [
              { id: 'today', label: '今天', contextAppend: '安排在今天。' },
              { id: 'tomorrow', label: '明天', contextAppend: '安排在明天。' },
            ],
          },
          {
            id: 'schedule-day',
            question: '重复题目，应该被丢弃',
            selectionMode: 'single',
            options: [
              { id: 'same-day', label: '同一天', contextAppend: '重复。' },
              { id: 'other-day', label: '另一天', contextAppend: '重复。' },
            ],
          },
          {
            id: 'task-kind',
            question: '这是新任务还是调整？',
            selectionMode: 'multiple',
            options: [
              { id: 'new-task', label: '新任务', contextAppend: '按新任务处理。' },
              { id: 'task-update', label: '任务调整', contextAppend: '按任务更新处理。' },
            ],
          },
        ],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      }).clarificationQuestions,
    ).toEqual([
      {
        id: 'schedule-day',
        question: '这是今天还是明天？',
        selectionMode: 'single',
        options: [
          { id: 'today', label: '今天', contextAppend: '安排在今天。' },
          { id: 'tomorrow', label: '明天', contextAppend: '安排在明天。' },
        ],
      },
      {
        id: 'task-kind',
        question: '这是新任务还是调整？',
        selectionMode: 'multiple',
        options: [
          { id: 'new-task', label: '新任务', contextAppend: '按新任务处理。' },
          { id: 'task-update', label: '任务调整', contextAppend: '按任务更新处理。' },
        ],
      },
    ]);
  });

  it('normalizes academic coach results and drops invalid coach items', () => {
    const normalized = normalizeAIAssistantCoachResult({
      summary: ' 先补高数，再处理英语阅读。 ',
      suggestions: [' 先完成高数第 3 章 ', '', 3],
      clarifications: [' 这周英语作业截止时间是？ ', null],
      taskCandidates: [
        {
          title: ' 高数第 3 章复习 ',
          scene: 'study',
          estimatedMinutes: 90,
          isDailyPlan: false,
        },
        {
          title: ' ',
          isDailyPlan: false,
        },
      ],
      taskUpdates: [
        {
          targetHint: ' 英语阅读 ',
          estimatedMinutes: 45,
        },
        {
          targetHint: ' ',
          description: 'bad',
        },
      ],
      memoryDrafts: [
        {
          kind: 'academic_context',
          title: ' 高数是当前重点课程 ',
          summary: ' 本周需要优先补高数复习进度。 ',
          confidence: 0.88,
          riskLevel: 'low',
          sourceRefs: [
            {
              sourceType: 'course',
              sourceId: 'course-1',
              label: '高等数学',
            },
          ],
        },
        {
          kind: 'unknown',
          title: '',
          summary: '',
        },
      ],
    });

    expect(normalized).toEqual({
      summary: '先补高数，再处理英语阅读。',
      suggestions: ['先完成高数第 3 章'],
      clarifications: ['这周英语作业截止时间是？'],
      taskCandidates: [
        {
          title: '高数第 3 章复习',
          scene: 'study',
          estimatedMinutes: 90,
          isDailyPlan: false,
        },
      ],
      taskUpdates: [
        {
          targetHint: '英语阅读',
          estimatedMinutes: 45,
        },
      ],
      memoryDrafts: [
        {
          kind: 'academic_context',
          title: '高数是当前重点课程',
          summary: '本周需要优先补高数复习进度。',
          confidence: 0.88,
          riskLevel: 'low',
          sourceRefs: [
            {
              sourceType: 'course',
              sourceId: 'course-1',
              label: '高等数学',
            },
          ],
        },
      ],
    });
  });

  it('declares the locked top-level AI coach schema keys', () => {
    expect(AI_ASSISTANT_COACH_JSON_SCHEMA.required).toEqual([
      'summary',
      'suggestions',
      'clarifications',
      'taskCandidates',
      'taskUpdates',
      'memoryDrafts',
    ]);
  });
});

// R2 真实模型折叠形状（artifacts/eval/r2-dev-server.log 样本 1，原样留档）：
// DeepSeek-V4-Flash 在 chat-completions 面不遵守 JSON Schema，把逐条观察折成整信字符串。
const FOLDED_REFLECTION_SHAPE_FIXTURE = {
  letter:
    '这一周，你在任务上完成了三分之二，专注时间虽然不长，但每一次投入都是真实的积累。'
    + '睡眠平均7小时，饮食记录了5天，饮水达标4天，这些日常的小坚持都在悄悄支撑着你。'
    + '习惯打卡2次，日记没有记录，这些空白也是本周的一部分，没有关系。'
    + '整体来看，你在忙碌中保持了一定的节奏，值得肯定。',
  evidence: {
    task: '本周任务3项，完成2项，覆盖100%',
    focus: '本周专注90分钟，覆盖50%',
    sleep: '本周睡眠平均7小时，覆盖70%',
    diet: '本周饮食记录5天，覆盖60%',
    water: '本周饮水达标4天，覆盖40%',
    habit: '本周习惯打卡2次，覆盖30%',
    diary: '本周没有日记，覆盖50%',
  },
  dataStatus: {
    task: 'sufficient',
    focus: 'limited',
    sleep: 'sufficient',
    diet: 'limited',
    water: 'limited',
    habit: 'limited',
    diary: 'limited',
  },
  suggestedAction: {
    title: '本周尝试在睡前写下三行日记',
    detail: '哪怕只是简单记录今天的一件小事，也能让这一天的痕迹更清晰。',
  },
  lastWeekReviewComment: '',
  encouragement:
    '这一周你完成了两项任务，睡眠也保持了7小时的平均水平，这些实实在在的进展值得你为自己感到高兴。',
};

describe('normalizeAIReflectionLetterResult folded shape tolerance', () => {
  it('rebuilds the R2 folded DeepSeek shape into a valid single-observation letter', () => {
    const normalized = normalizeAIReflectionLetterResult(FOLDED_REFLECTION_SHAPE_FIXTURE);

    expect(normalized.observations).toHaveLength(1);
    expect(normalized.observations[0]).toMatchObject({
      dimension: 'overall',
      dataStatus: 'limited',
    });
    expect(normalized.observations[0].text).toContain('值得肯定');
    expect(normalized.observations[0].evidence).toEqual([
      '任务：本周任务3项，完成2项，覆盖100%',
      '专注：本周专注90分钟，覆盖50%',
      '睡眠：本周睡眠平均7小时，覆盖70%',
      '饮食：本周饮食记录5天，覆盖60%',
      '饮水：本周饮水达标4天，覆盖40%',
      '习惯：本周习惯打卡2次，覆盖30%',
      '日记：本周没有日记，覆盖50%',
    ]);
    expect(normalized.suggestedAction).toEqual({
      title: '本周尝试在睡前写下三行日记',
      note: '哪怕只是简单记录今天的一件小事，也能让这一天的痕迹更清晰。',
    });
    expect(normalized.encouragement).toContain('值得你为自己感到高兴');
  });

  it('treats an all-sufficient folded dataStatus as sufficient', () => {
    const normalized = normalizeAIReflectionLetterResult({
      ...FOLDED_REFLECTION_SHAPE_FIXTURE,
      dataStatus: {
        task: 'sufficient',
        sleep: 'sufficient',
      },
    });

    expect(normalized.observations[0].dataStatus).toBe('sufficient');
  });

  it('keeps standard payloads untouched and still accepts detail as note alias', () => {
    const standard = {
      observations: [
        {
          dimension: 'sleep',
          text: '本周入睡整体提前。',
          dataStatus: 'sufficient',
          evidence: ['记录 6 天'],
        },
      ],
      suggestedAction: {
        title: '下周尝试 23:30 前入睡',
        detail: '只提前 15 分钟',
      },
      lastWeekReviewComment: '',
      encouragement: '继续加油。',
    };

    const normalized = normalizeAIReflectionLetterResult(standard);

    expect(normalized.observations).toHaveLength(1);
    expect(normalized.observations[0].dimension).toBe('sleep');
    expect(normalized.suggestedAction).toEqual({
      title: '下周尝试 23:30 前入睡',
      note: '只提前 15 分钟',
    });
  });

  it('returns an empty letter for payloads with neither observations nor a letter', () => {
    const normalized = normalizeAIReflectionLetterResult({
      suggestedAction: { title: '只有标题' },
    });

    expect(normalized.observations).toHaveLength(0);
  });
});

describe('normalizeWaterCandidate intake date promotion', () => {
  it('promotes a date written inside the first intake to the candidate top level', () => {
    const normalized = normalizeAIAssistantParsePayload({
      waterCandidate: {
        intakes: [{ amount: 500, time: null, date: '2026-10-12' }],
      },
    });

    expect(normalized.waterCandidate).toEqual({
      date: '2026-10-12',
      intakes: [{ amount: 500 }],
    });
  });

  it('keeps the top-level date when both levels provide one', () => {
    const normalized = normalizeAIAssistantParsePayload({
      waterCandidate: {
        date: '2026-10-13',
        intakes: [{ amount: 300, date: '2026-10-12' }],
      },
    });

    expect(normalized.waterCandidate).toEqual({
      date: '2026-10-13',
      intakes: [{ amount: 300 }],
    });
  });
});

describe('P2-3 normalization tolerance and weekly review week target', () => {
  it('maps the dialect bedtime word into the evening slot for habit candidates', () => {
    const normalized = normalizeAIAssistantParsePayload({
      habitCandidates: [{
        title: '背单词',
        type: 'count',
        goal: 50,
        unit: '个',
        frequency: { type: 'daily' },
        timeOfDay: '睡前',
      }],
    });

    expect(normalized.habitCandidates).toHaveLength(1);
    expect(normalized.habitCandidates[0].timeOfDay).toBe('evening');
  });

  it('maps dialect meal words to lunch and snack meal types', () => {
    const normalized = normalizeAIAssistantParsePayload({
      dietCandidates: [
        { name: '麻辣烫', mealType: '晌午' },
        { name: '泡面', mealType: '半夜' },
      ],
    });

    expect(normalized.dietCandidates[0].mealType).toBe('lunch');
    expect(normalized.dietCandidates[1].mealType).toBe('snack');
  });

  it('keeps the weekly review week target for previous-week appends', () => {
    const normalized = normalizeAIAssistantParsePayload({
      weeklyReviewDraft: { contentAppend: '那周其实挺充实的', weekTarget: 'previous' },
    });
    expect(normalized.weeklyReviewDraft).toEqual({
      contentAppend: '那周其实挺充实的',
      weekTarget: 'previous',
    });

    const fallback = normalizeAIAssistantParsePayload({
      weeklyReviewDraft: { contentAppend: '本周总结', weekTarget: ' nonsense ' },
    });
    expect(fallback.weeklyReviewDraft).toEqual({ contentAppend: '本周总结' });
  });
});

describe('P2-3 clarification structural tolerance', () => {
  it('synthesizes missing ids and defaults selection mode for model clarification questions', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarificationQuestions: [{
        question: '请问返校的具体日期是哪一天？',
        options: [
          { label: '3月1日', contextAppend: '3月1日' },
          { label: '3月10日', contextAppend: '3月10日' },
        ],
      }],
    });

    expect(normalized.clarificationQuestions).toHaveLength(1);
    const question = normalized.clarificationQuestions[0];
    expect(question.id).toContain('clarify-q:');
    expect(question.selectionMode).toBe('single');
    expect(question.options[0].id).toContain('clarify-o:');
    expect(question.options[0].contextAppend).toBe('3月1日');
  });

  it('falls back the option context append to its label when missing', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarificationQuestions: [{
        id: 'q1',
        question: '哪个作业？',
        options: [
          { label: '高数作业' },
          { label: '数据库作业' },
        ],
      }],
    });

    expect(normalized.clarificationQuestions[0].options[0]).toEqual({
      id: expect.stringContaining('clarify-o:'),
      label: '高数作业',
      contextAppend: '高数作业',
    });
  });

  it('keeps explicit ids and modes untouched', () => {
    const normalized = normalizeAIAssistantParsePayload({
      clarificationQuestions: [{
        id: 'q-explicit',
        question: '改哪一个？',
        selectionMode: 'multiple',
        options: [
          { id: 'o1', label: '甲', contextAppend: '甲' },
          { id: 'o2', label: '乙', contextAppend: '乙' },
        ],
      }],
    });

    expect(normalized.clarificationQuestions[0]).toEqual({
      id: 'q-explicit',
      question: '改哪一个？',
      selectionMode: 'multiple',
      options: [
        { id: 'o1', label: '甲', contextAppend: '甲' },
        { id: 'o2', label: '乙', contextAppend: '乙' },
      ],
    });
  });
});

describe('P2-3 focus duration alias', () => {
  it('accepts durationMinutes as an alias for the focus duration field', () => {
    const normalized = normalizeAIAssistantParsePayload({
      focusCandidates: [{
        date: '2026-10-12',
        durationMinutes: 120,
        taskTargetHint: '数据库作业',
      }],
    });

    expect(normalized.focusCandidates).toHaveLength(1);
    expect(normalized.focusCandidates[0].duration).toBe(120);
    expect(normalized.focusCandidates[0].taskTargetHint).toBe('数据库作业');
  });
});

describe('normalizeAIAssistantParsePayload habit record date defaulting', () => {
  const baseItem = { habitTargetHint: '运动', value: 45 };

  it('defaults a missing habit record date to the provided activeDate', () => {
    const payload = normalizeAIAssistantParsePayload(
      { habitRecordCandidates: [baseItem] },
      { activeDate: '2026-10-12' },
    );
    expect(payload.habitRecordCandidates).toEqual([
      { habitTargetHint: '运动', value: 45, date: '2026-10-12' },
    ]);
  });

  it('keeps explicit dates and omits the field when no activeDate is provided', () => {
    const withExplicitDate = normalizeAIAssistantParsePayload({
      habitRecordCandidates: [{ ...baseItem, date: '2026-10-10' }],
    });
    expect(withExplicitDate.habitRecordCandidates).toEqual([
      { habitTargetHint: '运动', value: 45, date: '2026-10-10' },
    ]);

    const withoutActiveDate = normalizeAIAssistantParsePayload({
      habitRecordCandidates: [baseItem],
    });
    expect(withoutActiveDate.habitRecordCandidates).toEqual([
      { habitTargetHint: '运动', value: 45 },
    ]);
  });

  it('threads activeDate through the normalization report', () => {
    const report = normalizeAIAssistantParsePayloadWithReport(
      { habitRecordCandidates: [baseItem] },
      { activeDate: '2026-10-12' },
    );
    expect(report.payload.habitRecordCandidates[0].date).toBe('2026-10-12');
  });
});

describe('2026-11-12 D9：越界日期收口', () => {
  it('越界日期丢弃为 undefined（宁缺勿错，不再透传进候选）', () => {
    const normalized = normalizeAIAssistantParsePayload({
      sleepCandidate: { bedTime: '23:00', wakeTime: '07:00', date: '2026-02-30' },
      tasks: [{ title: '写周报', planDate: '2026-13-05', isDailyPlan: false }],
    });
    expect(normalized.sleepCandidate?.date).toBeUndefined();
    expect(normalized.tasks[0]?.planDate).toBeUndefined();
  });

  it('合法日期不受影响', () => {
    const normalized = normalizeAIAssistantParsePayload({
      sleepCandidate: { bedTime: '23:00', wakeTime: '07:00', date: '2026-02-28' },
    });
    expect(normalized.sleepCandidate?.date).toBe('2026-02-28');
  });

  it('归一化报告产出 invalid-date 问题码，但不误报相对时间词', () => {
    const report = normalizeAIAssistantParsePayloadWithReport({
      tasks: [
        { title: '写周报', planDate: '2026-02-30', isDailyPlan: false },
        { title: '交作业', planDate: '下周五', isDailyPlan: false },
      ],
    });
    const invalidDates = report.issues.filter((issue) => issue.code === 'invalid-date');
    expect(invalidDates).toHaveLength(1);
    expect(invalidDates[0]?.message).toContain('2026-02-30');
  });
});

describe('睡眠质量与晨间精力新档位别名', () => {
  it('新档位显示文字换算为对应数字档（旧别名不受影响）', () => {
    const normalized = normalizeAIAssistantParsePayload({
      sleepCandidate: {
        date: '2026/5/8',
        quality: '较好',
        wakeEnergy: '充沛',
      },
    });
    expect(normalized.sleepCandidate?.quality).toBe(4);
    expect(normalized.sleepCandidate?.wakeEnergy).toBe(5);

    const energyLabels = normalizeAIAssistantParsePayload({
      sleepCandidate: {
        date: '2026/5/8',
        quality: '很好',
        wakeEnergy: '疲惫',
      },
    });
    expect(energyLabels.sleepCandidate?.wakeEnergy).toBe(2);

    const lowEnergy = normalizeAIAssistantParsePayload({
      sleepCandidate: {
        date: '2026/5/8',
        wakeEnergy: '极差',
      },
    });
    expect(lowEnergy.sleepCandidate?.wakeEnergy).toBe(1);

    const midEnergy = normalizeAIAssistantParsePayload({
      sleepCandidate: {
        date: '2026/5/8',
        wakeEnergy: '恢复',
      },
    });
    expect(midEnergy.sleepCandidate?.wakeEnergy).toBe(4);
  });

  it('AI-10：时长字段识别小时/h/hr 乘 60 并支持 1小时30分钟 / 半小时', () => {
    const normalized = normalizeAIAssistantParsePayload({
      tasks: [{ title: '写报告', estimatedMinutes: '1.5h' }],
      taskUpdates: [{ targetHint: '写报告', estimatedMinutes: '2小时' }],
      focusCandidates: [
        { duration: '1小时30分钟' },
        { durationMinutes: '半小时' },
      ],
    });
    expect(normalized.tasks[0]?.estimatedMinutes).toBe(90);
    expect(normalized.taskUpdates[0]?.estimatedMinutes).toBe(120);
    expect(normalized.focusCandidates[0]?.duration).toBe(90);
    expect(normalized.focusCandidates[1]?.duration).toBe(30);
  });
});
