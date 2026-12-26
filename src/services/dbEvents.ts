import type { DBData } from '../types';

export const DB_UPDATED_EVENT = 'lifemanager:db-updated';

export const dispatchDBUpdated = <K extends keyof DBData>(key: K, value: DBData[K]) => {
  window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key, value } }));
};

export const dispatchAllDBUpdated = (data: Partial<DBData>) => {
  (Object.keys(data) as (keyof DBData)[]).forEach((key) => {
    dispatchDBUpdated(key, data[key] as DBData[typeof key]);
  });
  if (
    Object.prototype.hasOwnProperty.call(data, 'tasks')
    && Object.prototype.hasOwnProperty.call(data, 'journals')
    && !Object.prototype.hasOwnProperty.call(data, 'settings')
  ) {
    dispatchDBUpdated('settings', undefined as DBData['settings']);
  }
};
