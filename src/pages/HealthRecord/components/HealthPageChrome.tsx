import React, { useCallback, useMemo, useState } from 'react';
import SleepCsvImportModal from './SleepCsvImportModal';
import { HealthCsvContext } from './HealthCsvContext';

/* 健康页顶栏级浮层的提供者：CSV 导入弹窗（原型 #health-csv-dialog 壳 + 现状真实解析导入流程全量迁入）。
   顶栏 CSV 钮与睡眠空态「导入 CSV」按钮共用同一入口（决策 H-3/H-4）。
   上下文与钩子在 ./HealthCsvContext（react-refresh 合同）。 */

interface HealthCsvProviderProps {
  children: React.ReactNode;
}

export const HealthCsvProvider: React.FC<HealthCsvProviderProps> = ({ children }) => {
  const [csvOpen, setCsvOpen] = useState(false);
  const openCsvImport = useCallback(() => setCsvOpen(true), []);

  const value = useMemo(() => ({ openCsvImport }), [openCsvImport]);

  return (
    <HealthCsvContext.Provider value={value}>
      {children}
      <SleepCsvImportModal open={csvOpen} onClose={() => setCsvOpen(false)} />
    </HealthCsvContext.Provider>
  );
};
