import { v4 as uuidv4 } from 'uuid';
import { getDB, updateDB } from './db';
import type { FocusLog } from '../types';

export const addSupplementaryRecord = async (log: Omit<FocusLog, 'id'>): Promise<void> => {
  const newLog: FocusLog = {
    ...log,
    id: uuidv4(),
  };

  const dbData = await getDB();
  
  // Update daily stats (accumulator)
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
  await updateDB('focusLogs', updatedLogs);
  await updateDB('dailyStats', updatedDailyStats);
};
