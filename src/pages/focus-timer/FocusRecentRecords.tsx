import React from 'react';
import dayjs from 'dayjs';
import { FigmaIcon } from '../../components/design-system';
import { stripMarkdownToPlainText } from '../../utils/markdownPlainText';
import { useFocusRecentResizer } from './useFocusRecentResizer';
import type { FocusLog } from '../../types';
import type { FocusRecentRecordView } from './types';

export interface FocusRecentRecordsProps {
  records: FocusRecentRecordView[];
  allowManualEntry: boolean;
  onManualEntry: () => void;
  onOpenRecord: (log: FocusLog) => void;
}

const formatRecordDate = (date: string): string => {
  const parsed = dayjs(date);
  return parsed.isValid() ? parsed.format('M.D') : date;
};

/**
 * 最近专注区（原型 9927-10001 + 拖动分隔线 7919-7959）：
 * 行 = 日期 + 标签 + 「N 分」；点击打开该次专注的记录详情弹层（决策 F-1）。
 */
export const FocusRecentRecords: React.FC<FocusRecentRecordsProps> = ({
  records,
  allowManualEntry,
  onManualEntry,
  onOpenRecord,
}) => {
  const { height, resizerProps } = useFocusRecentResizer();

  return (
    <section
      className="focus-recent-section"
      style={{ blockSize: height }}
      aria-label="最近专注"
    >
      <div className="focus-recent-resizer" {...resizerProps} />
      <div className="focus-recent-head">
        <span>最近专注</span>
        {allowManualEntry ? (
          <button type="button" className="focus-link-btn" onClick={onManualEntry} title="补录专注记录">
            <FigmaIcon name="plus" size={11} className="i" aria-hidden={true} />
            补录
          </button>
        ) : null}
      </div>
      <div className="focus-recent-list transient-scrollbars">
        {records.slice(0, 5).map((record) => {
          const displayLabel = stripMarkdownToPlainText(record.label) || record.label;
          return (
            <button
              key={record.id}
              type="button"
              data-testid="focus-recent-record"
              className="focus-recent-flat-row"
              title={`${displayLabel} · ${record.duration} 分钟`}
              onClick={() => onOpenRecord(record.log)}
            >
              <span>{formatRecordDate(record.date)}</span>
              <strong>{displayLabel}</strong>
              <span>{record.duration} 分</span>
            </button>
          );
        })}
        {records.length === 0 ? (
          <div className="focus-empty-line">暂无专注记录</div>
        ) : null}
      </div>
    </section>
  );
};
