import { describe, expect, it } from 'vitest';
import {
  buildCalendarAIContextSummary,
  buildDailySummaryAIContextSummary,
  buildTaskManagerAIContextSummary,
} from './entryContextSummary';

describe('entryContextSummary', () => {
  it('summarizes daily-summary context with task progress and journal state', () => {
    expect(buildDailySummaryAIContextSummary({
      currentDate: '2026-04-19',
      todayTaskTotal: 5,
      todayTaskCompleted: 3,
      tomorrowTaskCount: 2,
      lifeLogText: '今天把统计导出和同步入口都收掉了。',
      tomorrowPlanText: '',
    })).toBe(
      '当前日期：2026-04-19；今日任务完成 3/5；明日已排任务 2 项；今日记录已写 17 字；明日计划草稿仍为空',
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
