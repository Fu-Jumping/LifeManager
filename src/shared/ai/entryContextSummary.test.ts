import { describe, expect, it } from 'vitest';
import {
  buildCalendarAIContextSummary,
  buildDailySummaryAIContextSummary,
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
      },
      dietSummary: {
        mealCount: 3,
        highlights: ['早餐', '午餐轻食', '晚餐高蛋白'],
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
      '当前日期：2026-04-19；今日任务完成 3/5；明日已排任务 2 项；睡眠：23:40-07:10，450 分钟，质量良好；饮食：已记录 3 餐，重点：早餐 / 午餐轻食 / 晚餐高蛋白；饮水：1800/2200 ml，已记录 5 次；专注：3 次，共 150 分钟，重点：同步联调 / 英文精读；习惯：完成 2/3 项，待完成：拉伸；项目进度：进行中 2 项，已完成 1 项，重点：同步 Beta 收尾 / 统计页导出；今日记录已写 17 字',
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
});
