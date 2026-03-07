import { v4 as uuidv4 } from 'uuid';
import { getDB, updateDB } from './db';
import type { FocusLog } from '../types';
import { applyFocusLogToDayProgress } from '../utils/focusToDayProgress';

export const addSupplementaryRecord = async (log: Omit<FocusLog, 'id'>): Promise<void> => {
  const newLog: FocusLog = {
    ...log,
    id: uuidv4(),
  };

  const dbData = await getDB();
  
  const dailyStats = dbData.dailyStats || [];
  const logDate = log.date;
  const duration = log.duration;
  const todayStat = dailyStats.find(s => s.date === logDate);
  let updatedDailyStats;
  
  if (todayStat) {
      updatedDailyStats = dailyStats.map(s => s.date === logDate ? { ...s, focusDuration: (s.focusDuration || 0) + duration } : s);
  } else {
      updatedDailyStats = [...dailyStats, { date: logDate, focusDuration: duration }];
  }

  const updatedLogs = [...dbData.focusLogs, newLog];

  let updatedTasks = dbData.tasks;
  let updatedProgressRecords = dbData.progressRecords || [];
  if (log.taskId) {
    updatedTasks = dbData.tasks.map(t => {
      if (t.id !== log.taskId) return t;
      return { ...t, timeSpent: (t.timeSpent || 0) + duration, updatedAt: new Date().toISOString() };
    });

    const task = updatedTasks.find(t => t.id === log.taskId);
    if (task) {
      const { updatedTask, addedRecords } = applyFocusLogToDayProgress({ task, records: updatedProgressRecords, date: logDate });
      if (addedRecords.length > 0) {
        updatedProgressRecords = [...updatedProgressRecords, ...addedRecords];
      }
      if (updatedTask !== task) {
        updatedTasks = updatedTasks.map(t => (t.id === updatedTask.id ? updatedTask : t));
      }
    }
  }

  await updateDB('focusLogs', updatedLogs);
  await updateDB('dailyStats', updatedDailyStats);
  if (log.taskId) {
    await updateDB('tasks', updatedTasks);
    await updateDB('progressRecords', updatedProgressRecords);
  }
};
