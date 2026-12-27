import { describe, expect, it } from 'vitest';
import {
  MAX_ENTRY_CONTEXT_SUMMARY_LENGTH,
  MAX_ENTRY_SUMMARY_ITEM_LENGTH,
  buildCalendarAIContextSummary,
  buildDailySummaryAIContextSummary,
  buildHealthRecordAIContextSummary,
  buildTaskManagerAIContextSummary,
} from './entryContextSummary';

describe('entryContextSummary', () => {
  it('summarizes daily-summary context with wellness, focus, habits, project progress, and journal state', () => {
    expect(buildDailySummaryAIContextSummary({
      currentDate: '2026-04-19',
      todayTaskTotal: 5,
      todayTaskCompleted: 3,
      tomorrowTaskCount: 2,
      sleepSummary: {
        bedTime: '23:40',
        wakeTime: '07:10',
        durationMinutes: 450,
        qualityLabel: '良好',
        highlights: [
          '标签：阅读 / 冥想',
          '入睡耗时 18 分钟',
          '夜醒 1 次',
          '起床精力不错',
          '午睡：13:10-13:40（30 分钟）',
        ],
      },
      dietSummary: {
        mealCount: 3,
        highlights: [
          {
            title: '早餐 豆浆鸡蛋',
            meta: ['正好', '食堂', '￥9'],
          },
          {
            title: '午餐 鸡胸肉沙拉',
            meta: ['好吃', '高蛋白', '自制/家常'],
          },
          {
            title: '加餐 香蕉',
          },
        ],
      },
      waterSummary: {
        totalAmount: 1800,
        goalAmount: 2200,
        intakeCount: 5,
      },
      focusSummary: {
        totalMinutes: 150,
        sessionCount: 3,
        highlights: ['同步联调', '英文精读'],
      },
      habitSummary: {
        completedCount: 2,
        dueCount: 3,
        pendingTitles: ['拉伸'],
      },
      projectProgressSummary: {
        activeCount: 2,
        completedCount: 1,
        highlights: ['同步 Beta 收尾', '统计页导出'],
      },
      lifeLogText: '今天把统计导出和同步入口都收掉了。',
    })).toBe(
      '当前日期：2026-04-19；今日任务完成 3/5；明日已排任务 2 项；睡眠：23:40-07:10，450 分钟，质量良好，标签：阅读 / 冥想，入睡耗时 18 分钟，夜醒 1 次，起床精力不错，午睡：13:10-13:40（30 分钟）；饮食：已记录 3 餐，重点：早餐 豆浆鸡蛋（正好 / 食堂 / ￥9） / 午餐 鸡胸肉沙拉（好吃 / 高蛋白 / 自制/家常） / 加餐 香蕉；饮水：1800/2200 ml，已记录 5 次；专注：3 次，共 150 分钟，重点：同步联调 / 英文精读；习惯：完成 2/3 项，待完成：拉伸；项目进度：进行中 2 项，已完成 1 项，重点：同步 Beta 收尾 / 统计页导出；今日记录已写 17 字',
    );
  });

  it('summarizes daily-summary context with empty-state coverage for missing daily-summary domains', () => {
    expect(buildDailySummaryAIContextSummary({
      currentDate: '2026-04-20',
      todayTaskTotal: 0,
      todayTaskCompleted: 0,
      tomorrowTaskCount: 0,
      lifeLogText: '   ',
    })).toBe(
      '当前日期：2026-04-20；今日任务完成 0/0；明日已排任务 0 项；睡眠暂无记录；饮食暂无记录；饮水暂无记录；专注暂无记录；习惯暂无打卡；项目进度暂无进行中项目；今日记录仍为空',
    );
  });

  it('omits blank sleep and diet detail fragments without producing summary noise', () => {
    expect(buildDailySummaryAIContextSummary({
      currentDate: '2026-04-21',
      todayTaskTotal: 1,
      todayTaskCompleted: 1,
      tomorrowTaskCount: 0,
      sleepSummary: {
        bedTime: '00:30',
        wakeTime: '08:10',
        highlights: [' ', '入睡耗时 25 分钟', ''],
      },
      dietSummary: {
        mealCount: 2,
        highlights: [
          {
            title: '早餐 燕麦',
            meta: ['', '正好', '  '],
          },
          {
            title: ' ',
            meta: ['￥12'],
          },
          {
            title: '午餐 牛肉饭',
            meta: [],
          },
        ],
      },
      lifeLogText: 'ok',
    })).toBe(
      '当前日期：2026-04-21；今日任务完成 1/1；明日已排任务 0 项；睡眠：00:30-08:10，入睡耗时 25 分钟；饮食：已记录 2 餐，重点：早餐 燕麦（正好） / 午餐 牛肉饭；饮水暂无记录；专注暂无记录；习惯暂无打卡；项目进度暂无进行中项目；今日记录已写 2 字',
    );
  });

  it('summarizes task-manager context with visible workload and priority titles', () => {
    expect(buildTaskManagerAIContextSummary({
      activeViewLabel: '表格视图',
      visibleTaskCount: 6,
      openTaskCount: 9,
      overdueTaskCount: 2,
      studyTaskCount: 4,
      upcomingAcademicDeadlines: [
        '数据库作业（2026-04-21）',
        '线代测验（2026-04-23）',
      ],
      highlightedTaskTitles: [
        '补数据库作业',
        '整理周会汇报',
        '收尾统计页导出',
      ],
    })).toBe(
      '当前视图：表格视图；当前视图内任务 6 项；未完成任务 9 项；逾期任务 2 项；学习任务 4 项；近期考试/作业提醒：数据库作业（2026-04-21） / 线代测验（2026-04-23）；当前视图重点：补数据库作业 / 整理周会汇报 / 收尾统计页导出',
    );
  });

  it('summarizes calendar context with week, semester, courses, tasks, and weekly-review state', () => {
    expect(buildCalendarAIContextSummary({
      weekStart: '2026-04-20',
      weekEnd: '2026-04-26',
      semesterName: '2026 春季学期',
      currentWeekNumber: 9,
      weeklyCourseCount: 4,
      weeklyTaskCount: 7,
      studyTaskCount: 5,
      upcomingAcademicDeadlines: [
        '离散数学作业（2026-04-22）',
        '英语测验（2026-04-24）',
      ],
      hasWeeklyReview: false,
    })).toBe(
      '当前周：2026-04-20 至 2026-04-26；学期：2026 春季学期；学期周次：第 9 周；本周课程 4 门；本周任务 7 项；学业任务 5 项；近期考试/作业提醒：离散数学作业（2026-04-22） / 英语测验（2026-04-24）；本周周回顾尚未开始',
    );
  });

  it('summarizes health-record context with selected date and active section', () => {
    expect(buildHealthRecordAIContextSummary({
      selectedDate: '2026-04-21',
      activeSection: 'sleep',
    })).toBe(
      '当前日期：2026-04-21；当前健康板块：睡眠；可围绕睡眠、午睡、恢复感和健康线索继续补记、回看或分析',
    );

    expect(buildHealthRecordAIContextSummary({
      selectedDate: '2026-04-21',
      activeSection: 'diet',
    })).toBe(
      '当前日期：2026-04-21；当前健康板块：饮食/饮水；可围绕饮食、饮水、感受和健康线索继续补记、回看或分析',
    );
  });

  it('caps list counts, truncates long items and total length, and redacts credentials/paths (AI-171)', () => {
    const longItem = `超长重点任务_${'字'.repeat(MAX_ENTRY_SUMMARY_ITEM_LENGTH + 40)}`;
    const taskSummary = buildTaskManagerAIContextSummary({
      activeViewLabel: '表格视图 Bearer eyJhbGciOiJIUzI1NiJ9.secret',
      visibleTaskCount: 10,
      openTaskCount: 8,
      overdueTaskCount: 1,
      upcomingAcademicDeadlines: Array.from({ length: 8 }, (_, i) => `考试提醒${i + 1}`),
      highlightedTaskTitles: [
        '密钥 sk-proj-1234567890abcdef',
        '文件 C:\\Users\\alice\\notes\\secret.md',
        longItem,
        '任务4',
        '任务5',
        '任务6_应截断',
      ],
    });

    expect(taskSummary).not.toContain('sk-proj-1234567890abcdef');
    expect(taskSummary).not.toContain('eyJhbGciOiJIUzI1NiJ9.secret');
    expect(taskSummary).not.toContain('C:\\Users\\alice\\notes\\secret.md');
    expect(taskSummary).toContain('[已隐藏凭据]');
    expect(taskSummary).toContain('[本地路径]');
    expect(taskSummary).not.toContain('考试提醒6');
    expect(taskSummary).not.toContain('任务6_应截断');
    expect(taskSummary.length).toBeLessThanOrEqual(MAX_ENTRY_CONTEXT_SUMMARY_LENGTH);

    const oversizedDaily = buildDailySummaryAIContextSummary({
      currentDate: '2026-04-21',
      todayTaskTotal: 10,
      todayTaskCompleted: 5,
      tomorrowTaskCount: 3,
      sleepSummary: {
        highlights: Array.from({ length: 8 }, (_, i) => `睡眠亮点${i + 1}_${'a'.repeat(80)}`),
      },
      dietSummary: {
        mealCount: 4,
        highlights: Array.from({ length: 8 }, (_, i) => ({
          title: `餐次${i + 1}_${'b'.repeat(80)}`,
          meta: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'],
        })),
      },
      focusSummary: {
        totalMinutes: 120,
        sessionCount: 3,
        highlights: Array.from({ length: 8 }, (_, i) => `专注${i + 1}_${'c'.repeat(80)}`),
      },
      habitSummary: {
        completedCount: 1,
        dueCount: 3,
        pendingTitles: Array.from({ length: 8 }, (_, i) => `习惯${i + 1}_${'d'.repeat(80)}`),
      },
      projectProgressSummary: {
        activeCount: 2,
        highlights: Array.from({ length: 8 }, (_, i) => `项目${i + 1}_${'e'.repeat(80)}`),
      },
    });
    expect(oversizedDaily.length).toBeLessThanOrEqual(MAX_ENTRY_CONTEXT_SUMMARY_LENGTH);
  });
});
