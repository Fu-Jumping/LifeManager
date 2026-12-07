import { createContext, useContext } from 'react';

/* 健康页 CSV 导入入口的上下文与钩子（与组件分离以满足 react-refresh 合同）。 */

export interface HealthCsvContextValue {
  openCsvImport: () => void;
}

export const HealthCsvContext = createContext<HealthCsvContextValue | null>(null);

export const useHealthCsvImport = (): HealthCsvContextValue => {
  const value = useContext(HealthCsvContext);
  if (!value) {
    throw new Error('useHealthCsvImport 必须在 HealthCsvProvider 内使用');
  }
  return value;
};
