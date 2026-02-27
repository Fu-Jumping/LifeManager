// src/services/db.ts
import type { DBData } from '../types';

export const DB_UPDATED_EVENT = 'lifemanager:db-updated';

export const getDB = async (): Promise<DBData> => {
  if (window.electronAPI) {
    return await window.electronAPI.dbRead();
  }
  // Fallback for development in browser (mock data)
  console.warn('Electron API not found, using mock data');
  return {
    tasks: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    countdowns: [],
    journals: {},
    dailyStats: [],
    courses: [],
    courseExceptions: [],
    semesters: [],
    weeklyReviews: [],
  };
};

export const updateDB = async (key: keyof DBData, value: any): Promise<DBData> => {
  if (window.electronAPI) {
    const result = await window.electronAPI.dbUpdate(key, value);
    window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key, value } }));
    return result;
  }
  window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key, value } }));
  return {
    tasks: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    countdowns: [],
    journals: {},
    dailyStats: [],
    courses: [],
    courseExceptions: [],
    semesters: [],
    weeklyReviews: [],
  };
};
