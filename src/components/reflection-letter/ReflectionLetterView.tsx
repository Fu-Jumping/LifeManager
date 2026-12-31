import React, { useEffect, useState } from 'react';
import { DSButton, DSTag } from '../design-system';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { DB_UPDATED_EVENT } from '../../services/dbEvents';
import { readSettingsSnapshot } from '../../services/settingsSnapshot';
import { resolveReflectionActionPlanDate } from '../../services/reflectionWindow';
import type { ReflectionLetter } from '../../types';
import { isValidCalendarDate } from '../../utils/logicalDate';
import { ReflectionLetterBody } from './ReflectionLetterBody';

dayjs.extend(isoWeek);

interface ReflectionLetterViewProps {
  letter: ReflectionLetter;
  onOpenActionModal: () => void;
  onUndoAction: () => void;
  undoLoading?: boolean;
  dayStartHour?: number;
}

const ReflectionLetterView: React.FC<ReflectionLetterViewProps> = ({
  letter,
  onOpenActionModal,
  onUndoAction,
  undoLoading = false,
  dayStartHour,
}) => {
  const [settingsDayStartHour, setSettingsDayStartHour] = useState<number | null>(null);

  useEffect(() => {
    if (dayStartHour !== undefined) {
      return undefined;
    }
    let cancelled = false;
    let requestSeq = 0;
    const syncDayStartHour = () => {
      const currentSeq = ++requestSeq;
      void readSettingsSnapshot()
        .then((settings) => {
          if (!cancelled && currentSeq === requestSeq) {
            setSettingsDayStartHour(settings.schedule?.dayStartHour ?? 0);
          }
        })
        .catch(() => {
          if (!cancelled && currentSeq === requestSeq) {
            setSettingsDayStartHour((prev) => prev ?? 0);
          }
        });
    };
    syncDayStartHour();

    const handleDbUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string } | undefined>).detail;
      if (!detail?.key || detail.key === 'settings' || detail.key === 'all') {
        syncDayStartHour();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    }
    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
      }
    };
  }, [dayStartHour]);

  const effectiveDayStartHour = dayStartHour ?? settingsDayStartHour ?? 0;
  const actionPlanDate = (
    isValidCalendarDate(letter.weekEnd)
    || dayStartHour !== undefined
    || settingsDayStartHour !== null
  )
    ? resolveReflectionActionPlanDate(letter.weekEnd, effectiveDayStartHour)
    : null;
  const parsedGeneratedAt = dayjs(letter.generatedAt);
  const generatedDateLabel = parsedGeneratedAt.isValid()
    ? parsedGeneratedAt.format('YYYY-MM-DD')
    : letter.generatedAt.slice(0, 10);
  const displayActionTitle =
    letter.suggestedAction.status === 'rewritten' && letter.suggestedAction.rewrittenTitle
      ? letter.suggestedAction.rewrittenTitle
      : letter.suggestedAction.title;

  return (
    <article className="weekly-reflection-letter" data-testid="weekly-reflection-letter">
      <header className="weekly-reflection-letter-header">
        <h4>本周反思信</h4>
        <p>
          {letter.weekStart} 至 {letter.weekEnd}
          {letter.providerModel ? ` · 由 ${letter.providerModel} 生成` : ''}
          {` · ${generatedDateLabel}`}
        </p>
      </header>

      <ReflectionLetterBody letter={letter} showFooter={false} />

      <section
        className="weekly-reflection-letter-section weekly-reflection-action"
        data-testid="weekly-reflection-action-section"
      >
        <strong>本周的一个小行动</strong>
        <p className="weekly-reflection-observation-text">
          {displayActionTitle}
        </p>
        {letter.suggestedAction.note && (
          <p className="weekly-reflection-observation-note">{letter.suggestedAction.note}</p>
        )}
        {letter.suggestedAction.status === 'suggested' && (
          <>
            <div
              className="weekly-reflection-action-proposal"
              data-testid="weekly-reflection-action-proposal-summary"
            >
              <span>
                将创建任务：{displayActionTitle}
              </span>
              <span className="weekly-reflection-action-proposal__meta">
                {actionPlanDate ? `计划日期 ${actionPlanDate} · 低风险 · 可撤销` : '低风险 · 可撤销'}
              </span>
            </div>
            <DSButton
              htmlType="button"
              mode="primary"
              icon="checkmark"
              onClick={onOpenActionModal}
              data-testid="weekly-reflection-open-action-modal"
            >
              确认写入任务（可改写）
            </DSButton>
          </>
        )}
        {(letter.suggestedAction.status === 'confirmed'
          || letter.suggestedAction.status === 'rewritten') && (
          <div className="weekly-reflection-action-committed">
            {letter.suggestedAction.status === 'confirmed' ? (
              <DSTag color="green" icon="checkmark" data-testid="weekly-reflection-action-confirmed">
                已确认，已写入任务管理
              </DSTag>
            ) : (
              <DSTag color="green" icon="edit" data-testid="weekly-reflection-action-rewritten">
                已按你的改写确认，已写入任务管理
              </DSTag>
            )}
            <DSButton
              htmlType="button"
              size="sm"
              mode="secondary"
              icon="refresh"
              loading={undoLoading}
              disabled={undoLoading}
              onClick={onUndoAction}
              data-testid="weekly-reflection-undo-action"
            >
              撤销写入
            </DSButton>
          </div>
        )}
        {letter.suggestedAction.status === 'rejected' && (
          <DSTag data-testid="weekly-reflection-action-rejected">本周先不做，没有关系</DSTag>
        )}
      </section>

      <footer className="weekly-reflection-letter-footer">
        <p className="weekly-reflection-encouragement" data-testid="weekly-reflection-encouragement">
          {letter.encouragement}
        </p>
      </footer>
    </article>
  );
};

export default ReflectionLetterView;
