import React, { useEffect, useMemo, useState } from 'react';
import { Select } from 'antd';
import dayjs from 'dayjs';

import { DSButton, FigmaIcon } from '../../../components/design-system';
import { PaperModal, paperFloatingPanelClassNames } from '../../../components/paper';
import {
  resolveStatisticsExportTarget,
  type StatisticsExportTarget,
  type StatisticsRangeType,
} from '../exportLogic';
import type { StatisticsDateRange } from '../statisticsRange';

// 数据统计导出弹窗（决策 S-3：弹窗壳 1:1 复刻原型 stat-export-dialog，下拉仅保留真实存在的 PNG 通道）。
type StatExportModalProps = {
  open: boolean;
  rangeType?: StatisticsRangeType;
  dateRange?: StatisticsDateRange;
  startOfWeek?: 0 | 1;
  dayStartHour?: number;
  now?: dayjs.Dayjs;
  exportTarget?: StatisticsExportTarget | null;
  exporting?: boolean;
  onConfirm: () => void | Promise<unknown>;
  onClose: () => void;
};

const RANGE_EXPORT_LABELS: Record<StatisticsRangeType, string> = {
  today: '今日简洁数据长图（PNG）',
  week: '本周简洁数据长图（PNG）',
  month: '本月简洁数据长图（PNG）',
  year: '本年简洁数据长图（PNG）',
  custom: '区间简洁数据长图（PNG）',
};

const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };

const formatEffectiveRangeText = (target: StatisticsExportTarget): string => {
  const startText = target.effectiveRange.start.format('YYYY.MM.DD');
  const endText = target.effectiveRange.end.format('YYYY.MM.DD');
  return startText === endText ? startText : `${startText} - ${endText}`;
};

const StatExportModal: React.FC<StatExportModalProps> = ({
  open,
  rangeType = 'week',
  dateRange,
  startOfWeek = 1,
  dayStartHour = 0,
  now,
  exportTarget,
  exporting = false,
  onConfirm,
  onClose,
}) => {
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setSubmitting(false);
    }
  }, [open]);

  const resolvedTarget = useMemo<StatisticsExportTarget | null>(() => {
    if (!open) return null;
    if (exportTarget) return exportTarget;
    if (!dateRange && rangeType !== 'today') return null;
    const referenceNow = now ?? dayjs();
    const resolvedRange = dateRange
      ? { start: dateRange[0], end: dateRange[1] }
      : { start: referenceNow, end: referenceNow };

    return resolveStatisticsExportTarget({
      rangeType,
      dateRange: resolvedRange,
      now: referenceNow,
      startOfWeek,
      dayStartHour,
    });
  }, [dateRange, dayStartHour, exportTarget, now, open, rangeType, startOfWeek]);

  const isBusy = exporting || submitting;
  const restrictionMessage = resolvedTarget?.warningMessage;
  const isRestricted = Boolean(restrictionMessage);

  const handleRequestClose = () => {
    if (!isBusy) {
      onClose();
    }
  };

  const handleConfirm = () => {
    if (isBusy || isRestricted) return;
    const result = onConfirm();
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      setSubmitting(true);
      void Promise.resolve(result)
        .catch(() => undefined)
        .finally(() => {
          setSubmitting(false);
        });
    }
  };

  return (
    <PaperModal
      open={open}
      title="导出本周期统计总结"
      kind="form"
      size="compact"
      width={460}
      className="stat-export-modal"
      onBeforeClose={() => !isBusy}
      onClose={handleRequestClose}
      maskClosable={!isBusy}
      keyboard={!isBusy}
      dataTestId="stat-export-modal"
      destroyOnHidden
      fixedFooter
      footer={(
        <div className="stat-export-modal__footer">
          <DSButton
            htmlType="button"
            mode="secondary"
            onClick={handleRequestClose}
            disabled={isBusy}
          >
            关闭
          </DSButton>
          <DSButton
            htmlType="button"
            mode="primary"
            data-testid="stat-export-confirm"
            onClick={handleConfirm}
            loading={isBusy}
            disabled={isBusy || isRestricted}
            icon={<FigmaIcon name="check" size={14} aria-hidden />}
          >
            {isBusy ? '正在导出…' : '确认导出'}
          </DSButton>
        </div>
      )}
    >
      <div className="stat-export-modal__field">
        <label htmlFor="stat-export-fmt">导出内容</label>
        <Select
          id="stat-export-fmt"
          value="png"
          style={{ width: '100%' }}
          classNames={selectClassNames}
          data-testid="stat-export-format"
          options={[{ value: 'png', label: RANGE_EXPORT_LABELS[rangeType] }]}
          disabled={isBusy}
        />
      </div>

      {resolvedTarget ? (
        <div className="stat-export-modal__meta">
          <div className="stat-export-modal__range" data-testid="stat-export-range">
            <span>实际导出区间</span>
            <strong>{formatEffectiveRangeText(resolvedTarget)}</strong>
          </div>
          {resolvedTarget.noticeMessage ? (
            <div className="stat-export-modal__notice" data-testid="stat-export-notice" role="status">
              <FigmaIcon name="info" size={14} aria-hidden />
              <span>{resolvedTarget.noticeMessage}</span>
            </div>
          ) : null}
          {restrictionMessage ? (
            <div className="stat-export-modal__warning" data-testid="stat-export-warning" role="alert">
              <FigmaIcon name="warning" size={14} aria-hidden />
              <div className="stat-export-modal__warning-text">
                <strong>{restrictionMessage}</strong>
                {resolvedTarget.restrictionHint ? <span>{resolvedTarget.restrictionHint}</span> : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </PaperModal>
  );
};

export default StatExportModal;
