import React from 'react';
import { Select } from 'antd';
import { normalizePomodoroSettings } from '../../shared/pomodoroSettings';
import { REFLECTION_SCHEDULE_DEFAULT } from '../../services/weeklyReflectionSchedule';
import type { AppSettings, AppSettingsPatch, ReflectionScheduleWeekday } from '../../types';
import { DSInput, DSSwitch } from '../design-system';
import { paperFloatingPanelClassNames } from '../paper';
import { FocusLockSettingsGroup } from './FocusLockSettingsGroup';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsSegmentedRadio,
  SettingsStepper,
} from './SettingsControls';
import type { SettingsSearchMatchState } from './settingsSearch';
import type { CommitSettingsOptions } from './useSettingsAutosave';

interface UserOptionsFocusTabProps {
  settings: AppSettings;
  search: SettingsSearchMatchState;
  sectionRef?: (node: HTMLElement | null) => void;
  onCommit: (patch: AppSettingsPatch | null, options?: CommitSettingsOptions) => void;
}

const selectPopupClassNames = {
  popup: { root: `${paperFloatingPanelClassNames.select} settings-paper-floating` },
};

const FOCUS_DURATION_PRESETS = [25, 45, 60, 90] as const;
const FOCUS_DURATION_OPTIONS = [
  { value: '25', label: '25分' },
  { value: '45', label: '45分' },
  { value: '60', label: '60分' },
  { value: '90', label: '90分' },
  { value: 'custom', label: '自定义' },
] as const;

const REMINDER_INTERVAL_PRESETS = [60, 90, 120] as const;
const REMINDER_INTERVAL_OPTIONS = [
  { value: '60', label: '60分' },
  { value: '90', label: '90分' },
  { value: '120', label: '120分' },
  { value: 'custom', label: '自定义' },
] as const;

const TIME_HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const WEEKLY_DAY_OPTIONS: ReadonlyArray<{ value: ReflectionScheduleWeekday; label: string }> = [
  { value: 'friday', label: '每周五' },
  { value: 'saturday', label: '每周六' },
  { value: 'sunday', label: '每周日' },
  { value: 'monday', label: '每周一' },
];

const UserOptionsFocusTab: React.FC<UserOptionsFocusTabProps> = ({
  settings,
  search,
  sectionRef,
  onCommit,
}) => {
  const defaultDuration = settings.focus?.defaultDuration ?? 25;
  const durationPreset = FOCUS_DURATION_PRESETS.includes(defaultDuration as typeof FOCUS_DURATION_PRESETS[number])
    ? String(defaultDuration)
    : 'custom';
  const [customDurationMode, setCustomDurationMode] = React.useState(durationPreset === 'custom');
  const localDurationCommitRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (!FOCUS_DURATION_PRESETS.includes(defaultDuration as typeof FOCUS_DURATION_PRESETS[number])) {
      localDurationCommitRef.current = null;
      setCustomDurationMode(true);
      return;
    }
    if (localDurationCommitRef.current === defaultDuration) {
      localDurationCommitRef.current = null;
      return;
    }
    localDurationCommitRef.current = null;
    setCustomDurationMode(false);
  }, [defaultDuration]);

  const activeDurationTab = customDurationMode ? 'custom' : durationPreset;

  const pomodoro = normalizePomodoroSettings(settings.focus?.pomodoro);
  const isCycleDisabled = !pomodoro.enabled;

  const dailySummaryNotify = settings.notifications?.dailySummary ?? { enabled: true, time: '21:00' };
  const normalizedDailySummaryTime = TIME_HH_MM_RE.test(dailySummaryNotify.time)
    ? dailySummaryNotify.time
    : '21:00';
  const [notifyTimeDraft, setNotifyTimeDraft] = React.useState(normalizedDailySummaryTime);
  const notifyTimeFocusedRef = React.useRef(false);
  const notifyTimeDirtyRef = React.useRef(false);

  React.useEffect(() => {
    if (!notifyTimeFocusedRef.current) {
      notifyTimeDirtyRef.current = false;
      setNotifyTimeDraft(normalizedDailySummaryTime);
    }
  }, [normalizedDailySummaryTime]);

  React.useEffect(() => {
    if (!dailySummaryNotify.enabled) {
      notifyTimeFocusedRef.current = false;
      notifyTimeDirtyRef.current = false;
      setNotifyTimeDraft(normalizedDailySummaryTime);
    }
  }, [dailySummaryNotify.enabled, normalizedDailySummaryTime]);

  const focusReminder = settings.notifications?.focusReminder ?? { enabled: true, interval: 120 };
  const reminderInterval = focusReminder.interval ?? 120;
  const reminderPreset = REMINDER_INTERVAL_PRESETS.includes(reminderInterval as typeof REMINDER_INTERVAL_PRESETS[number])
    ? String(reminderInterval)
    : 'custom';
  const [customReminderMode, setCustomReminderMode] = React.useState(reminderPreset === 'custom');
  const localReminderCommitRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (!REMINDER_INTERVAL_PRESETS.includes(reminderInterval as typeof REMINDER_INTERVAL_PRESETS[number])) {
      localReminderCommitRef.current = null;
      setCustomReminderMode(true);
      return;
    }
    if (localReminderCommitRef.current === reminderInterval) {
      localReminderCommitRef.current = null;
      return;
    }
    localReminderCommitRef.current = null;
    setCustomReminderMode(false);
  }, [reminderInterval]);

  const activeReminderTab = customReminderMode ? 'custom' : reminderPreset;

  const weeklySchedule = settings.ai?.weeklyReflectionSchedule ?? REFLECTION_SCHEDULE_DEFAULT;

  const updatePomodoro = (patch: Partial<typeof pomodoro>, immediate = true) => {
    onCommit({
      focus: {
        pomodoro: patch,
      },
    }, { immediate });
  };

  const setsSummary = pomodoro.sets === 0 ? '持续循环' : `共 ${pomodoro.sets} 组`;
  const longBreakSummary = pomodoro.longBreakMinutes === 0
    ? '跳过长休'
    : `组末长休 ${pomodoro.longBreakMinutes} 分钟`;
  const rhythmSummary = pomodoro.enabled
    ? `${defaultDuration} 分钟 × ${pomodoro.rounds} 轮（${setsSummary}），间隔休 ${pomodoro.shortBreakMinutes} 分钟，${longBreakSummary} · 运行中修改在下次开始时生效`
    : '已关闭循环，每次仅进行单轮倒计时 · 运行中修改在下次开始时生效';

  return (
    <SettingsSection
      id="focus"
      title="专注与提醒"
      hidden={!search.matchesSection('focus')}
      sectionRef={sectionRef}
    >
      <SettingsGroup title="专注计时" hidden={!search.matchesGroup('focus-timer')}>
        <div className="set-row-group" hidden={!search.matchesItem('focus-duration')}>
          <SettingsRow
            name="默认专注时长"
            description="专注页面默认使用的单次专注时长"
            stackNarrow
            control={(
              <SettingsSegmentedRadio
                name="lm-opt-focus-duration"
                ariaLabel="默认专注时长"
                tabular
                testId="user-options-focus-duration-switch"
                options={FOCUS_DURATION_OPTIONS}
                value={activeDurationTab}
                onChange={(next) => {
                  if (next === 'custom') {
                    setCustomDurationMode(true);
                    return;
                  }
                  localDurationCommitRef.current = null;
                  setCustomDurationMode(false);
                  onCommit({
                    focus: { defaultDuration: Number(next) },
                  }, { immediate: true });
                }}
              />
            )}
          />
          {activeDurationTab === 'custom' ? (
            <div className="sub-row">
              <label className="sub-row__label" htmlFor="settings-custom-duration">自定义时长</label>
              <SettingsStepper
                id="settings-custom-duration"
                value={defaultDuration}
                min={1}
                max={360}
                step={5}
                unit="分钟"
                ariaLabel="自定义专注时长（分钟）"
                decreaseLabel="减少自定义专注时长"
                increaseLabel="增加自定义专注时长"
                onCommit={(next, immediate) => {
                  localDurationCommitRef.current = next;
                  onCommit({
                    focus: { defaultDuration: next },
                  }, { immediate });
                }}
              />
            </div>
          ) : null}
        </div>

        <SettingsRow
          name="允许手动补录专注记录"
          description="可在专注页补记已完成但未开启计时的时段"
          htmlFor="settings-sw-manual-focus"
          hidden={!search.matchesItem('focus-manual')}
          control={(
            <DSSwitch
              id="settings-sw-manual-focus"
              aria-label="允许手动补录专注记录"
              checked={settings.focus?.allowManualEntry ?? true}
              onChange={(checked) => onCommit({
                focus: { allowManualEntry: checked },
              }, { immediate: true })}
            />
          )}
        />
      </SettingsGroup>

      <SettingsGroup title="番茄钟循环" hidden={!search.matchesGroup('focus-pomodoro')}>
        <SettingsRow
          name="启用间隔休息与多轮循环"
          description="关闭后每次仅进行单轮倒计时，不自动衔接休息"
          htmlFor="settings-sw-pomo-enabled"
          control={(
            <DSSwitch
              id="settings-sw-pomo-enabled"
              aria-label="启用间隔休息与多轮循环"
              checked={pomodoro.enabled}
              onChange={(checked) => updatePomodoro({ enabled: checked }, true)}
            />
          )}
        />

        <div className="pomo-params">
          <div className="param-grid-2">
            <div className="param-cell">
              <label className="field-label" htmlFor="settings-pomo-rounds">每组专注轮数</label>
              <SettingsStepper
                id="settings-pomo-rounds"
                value={pomodoro.rounds}
                min={1}
                max={12}
                step={1}
                unit="轮"
                disabled={isCycleDisabled}
                ariaLabel="每组专注轮数"
                decreaseLabel="减少每组专注轮数"
                increaseLabel="增加每组专注轮数"
                onCommit={(next, immediate) => updatePomodoro({ rounds: next }, immediate)}
              />
            </div>

            <div className="param-cell">
              <label className="field-label" htmlFor="settings-pomo-sets">重复组数</label>
              <SettingsStepper
                id="settings-pomo-sets"
                value={pomodoro.sets}
                min={0}
                max={12}
                step={1}
                unit={pomodoro.sets === 0 ? '组（持续循环）' : '组'}
                disabled={isCycleDisabled}
                ariaLabel="重复组数"
                decreaseLabel="减少重复组数"
                increaseLabel="增加重复组数"
                onCommit={(next, immediate) => updatePomodoro({ sets: next }, immediate)}
              />
            </div>

            <div className="param-cell">
              <label className="field-label" htmlFor="settings-pomo-short">间隔短休息</label>
              <SettingsStepper
                id="settings-pomo-short"
                value={pomodoro.shortBreakMinutes}
                min={1}
                max={60}
                step={1}
                unit="分钟"
                disabled={isCycleDisabled}
                ariaLabel="间隔短休息（分钟）"
                decreaseLabel="减少间隔短休息"
                increaseLabel="增加间隔短休息"
                onCommit={(next, immediate) => updatePomodoro({ shortBreakMinutes: next }, immediate)}
              />
            </div>

            <div className="param-cell">
              <label className="field-label" htmlFor="settings-pomo-long">组末长休息</label>
              <SettingsStepper
                id="settings-pomo-long"
                value={pomodoro.longBreakMinutes}
                min={0}
                max={60}
                step={5}
                unit={pomodoro.longBreakMinutes === 0 ? '分钟（跳过长休）' : '分钟'}
                disabled={isCycleDisabled}
                ariaLabel="组末长休息（分钟）"
                decreaseLabel="减少组末长休息"
                increaseLabel="增加组末长休息"
                onCommit={(next, immediate) => updatePomodoro({ longBreakMinutes: next }, immediate)}
              />
            </div>
          </div>

          <SettingsRow
            name="自动进入下一段"
            description="关闭后每段结束自动暂停，等你手动开始下一段"
            htmlFor="settings-sw-pomo-auto"
            inner
            disabled={isCycleDisabled}
            control={(
              <DSSwitch
                id="settings-sw-pomo-auto"
                aria-label="自动进入下一段"
                disabled={isCycleDisabled}
                checked={pomodoro.autoStartNext}
                onChange={(checked) => updatePomodoro({ autoStartNext: checked }, true)}
              />
            )}
          />

          <p className="rhythm-summary">{rhythmSummary}</p>
        </div>
      </SettingsGroup>

      <FocusLockSettingsGroup
        settings={settings}
        search={search}
        onCommit={onCommit}
      />

      <SettingsGroup title="定时提醒" hidden={!search.matchesGroup('reminders')}>
        <SettingsRow
          name="每日总结提醒"
          description="到点发送系统通知，提示回顾当天记录"
          htmlFor="settings-sw-notify-summary"
          stackNarrow
          hidden={!search.matchesItem('notify-daily-summary')}
          controlClassName="set-row__control--inline-pair"
          control={(
            <>
              {dailySummaryNotify.enabled ? (
                <DSInput
                  type="time"
                  size="md"
                  wrapperClassName="settings-time-input-wrap"
                  aria-label="提醒时间"
                  value={notifyTimeDraft}
                  onFocus={() => {
                    notifyTimeFocusedRef.current = true;
                  }}
                  onChange={(event) => {
                    const nextTime = event.target.value;
                    notifyTimeDirtyRef.current = true;
                    setNotifyTimeDraft(nextTime);
                    if (!TIME_HH_MM_RE.test(nextTime)) return;
                    onCommit({
                      notifications: {
                        dailySummary: { time: nextTime },
                      },
                    }, { immediate: true });
                  }}
                  onBlur={(event) => {
                    notifyTimeFocusedRef.current = false;
                    const currentVal = event.currentTarget.value;
                    if (!TIME_HH_MM_RE.test(currentVal) || !notifyTimeDirtyRef.current) {
                      notifyTimeDirtyRef.current = false;
                      setNotifyTimeDraft(normalizedDailySummaryTime);
                    }
                  }}
                />
              ) : null}
              <DSSwitch
                id="settings-sw-notify-summary"
                aria-label="每日总结提醒"
                checked={dailySummaryNotify.enabled}
                onChange={(checked) => onCommit({
                  notifications: {
                    dailySummary: { enabled: checked },
                  },
                }, { immediate: true })}
              />
            </>
          )}
        />

        <div className="set-row-group" hidden={!search.matchesItem('notify-focus-reminder')}>
          <SettingsRow
            name="专注久坐提醒"
            description="连续专注达到设定时长后提醒起身休息"
            htmlFor="settings-sw-notify-focus"
            control={(
              <DSSwitch
                id="settings-sw-notify-focus"
                aria-label="专注久坐提醒"
                checked={focusReminder.enabled}
                onChange={(checked) => onCommit({
                  notifications: {
                    focusReminder: { enabled: checked },
                  },
                }, { immediate: true })}
              />
            )}
          />
          {focusReminder.enabled ? (
            <div className="sub-row sub-row--wrap">
              <span className="sub-row__label">提醒间隔</span>
              <div className="interval-control">
                <SettingsSegmentedRadio
                  name="lm-opt-focus-reminder-preset"
                  ariaLabel="久坐提醒间隔预设"
                  tabular
                  options={REMINDER_INTERVAL_OPTIONS}
                  value={activeReminderTab}
                  onChange={(next) => {
                    if (next === 'custom') {
                      setCustomReminderMode(true);
                      return;
                    }
                    localReminderCommitRef.current = null;
                    setCustomReminderMode(false);
                    onCommit({
                      notifications: {
                        focusReminder: { interval: Number(next) },
                      },
                    }, { immediate: true });
                  }}
                />
                {activeReminderTab === 'custom' ? (
                  <SettingsStepper
                    id="settings-reminder-custom"
                    value={reminderInterval}
                    min={1}
                    max={480}
                    step={15}
                    unit="分钟"
                    ariaLabel="自定义提醒间隔（分钟）"
                    decreaseLabel="减少久坐提醒间隔"
                    increaseLabel="增加久坐提醒间隔"
                    onCommit={(next, immediate) => {
                      localReminderCommitRef.current = next;
                      onCommit({
                        notifications: {
                          focusReminder: { interval: next },
                        },
                      }, { immediate });
                    }}
                  />
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <SettingsRow
          name="每周复盘提醒"
          description="到设定日期时在页面顶部提醒发起本周复盘"
          htmlFor="settings-sw-notify-weekly"
          stackNarrow
          hidden={!search.matchesItem('notify-weekly-reflection')}
          controlClassName="set-row__control--inline-pair"
          control={(
            <>
              {weeklySchedule.enabled ? (
                <Select
                  aria-label="每周复盘提醒日"
                  value={weeklySchedule.weekday}
                  options={[...WEEKLY_DAY_OPTIONS]}
                  classNames={selectPopupClassNames}
                  style={{ width: 116, minWidth: 116 }}
                  onChange={(weekday) => onCommit({
                    ai: {
                      weeklyReflectionSchedule: {
                        enabled: weeklySchedule.enabled,
                        weekday,
                      },
                    },
                  }, { immediate: true })}
              />
            ) : null}
            <DSSwitch
              id="settings-sw-notify-weekly"
              aria-label="每周复盘提醒"
              checked={weeklySchedule.enabled}
              onChange={(enabled) => onCommit({
                ai: {
                  weeklyReflectionSchedule: {
                    enabled,
                    weekday: weeklySchedule.weekday,
                  },
                },
              }, { immediate: true })}
              />
            </>
          )}
        />
      </SettingsGroup>
    </SettingsSection>
  );
};

export default UserOptionsFocusTab;
