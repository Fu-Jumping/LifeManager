import React from 'react';
import dayjs from 'dayjs';
import { FigmaIcon } from '../../components/design-system';
import type { FocusLog } from '../../types';
import type { FocusRecentRecordView } from './types';

export interface FocusRecentRecordsProps {
  records: FocusRecentRecordView[];
  onOpenRecord: (log: FocusLog) => void;
}

const formatRecordDate = (date: string): string => {
  const parsed = dayjs(date);
  return parsed.isValid() ? parsed.format('M.D') : date;
};

export const FocusRecentRecords: React.FC<FocusRecentRecordsProps> = ({
  records,
  onOpenRecord,
}) => (
  <section className="focus-recent-records" aria-label="最近专注">
    <div className="focus-recent-records__title">最近专注</div>
    <div className="focus-recent-records__list transient-scrollbars">
      {records.slice(0, 5).map((record) => (
        <button
          key={record.id}
          type="button"
          data-testid="focus-recent-record"
          className="focus-recent-records__item"
          title={`${record.label} · ${record.duration} 分钟`}
          onClick={() => onOpenRecord(record.log)}
        >
          <FigmaIcon name="timer" size={14} aria-hidden={true} />
          <span>{formatRecordDate(record.date)}</span>
          <strong>{record.label}</strong>
        </button>
      ))}
      {records.length === 0 && <div className="focus-recent-records__empty">暂无专注记录</div>}
    </div>
  </section>
);
