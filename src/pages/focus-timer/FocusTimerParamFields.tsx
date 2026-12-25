import React from 'react';
import { FigmaIcon } from '../../components/design-system';
import type { FocusTimerControllerState } from './types';

const MODE_LABELS: Record<FocusTimerControllerState['mode'], string> = {
  stopwatch: '正计时',
  pomodoro: '番茄钟',
  custom: '倒计时',
};

const POMODORO_PRESETS = [15, 25, 50];
const CUSTOM_PRESETS = [25, 45, 60];

// 步进边界：单轮时长照原型 5..180（原型 31270）；轮数/休息对齐真源
// normalizePomodoroSettings 的 clamp（1..12 / 1..60），避免页内步进值落库被静默改写。
const POMODORO_MINUTES_MIN = 5;
const POMODORO_MINUTES_MAX = 180;
const POMODORO_ROUNDS_MIN = 1;
const POMODORO_ROUNDS_MAX = 12;
const POMODORO_BREAK_MIN = 1;
const POMODORO_BREAK_MAX = 60;

export interface FocusTimerParamFieldsProps {
  state: FocusTimerControllerState;
  /** 番茄钟单轮分钟与轮数（真源：设置页 settings.focus） */
  pomodoroMinutes: number;
  pomodoroRounds: number;
  pomodoroBreakMinutes: number;
  pomodoroEnabled?: boolean;
  setCustomMinutes: (minutes: number) => void;
  /** 未开始时可调整番茄钟参数（写真实设置源）；未提供时该项只读展示 */
  onPomodoroMinutesChange?: (minutes: number) => void;
  onPomodoroRoundsChange?: (rounds: number) => void;
  onPomodoroBreakChange?: (minutes: number) => void;
}

/**
 * 原型 #focus-timer-pop 内容段（原型 24209-24270 + 10830-10888）。
 * 浮层容器 div（popover 标记 + 锚点类）由调用方（普通画布 / 沉浸场景）以本地 ref 渲染，
 * 本组件只承载内容，不触碰 ref。chips + stepper 未开始可用、开始后禁用（计划 4.4 步骤 7）。
 */
export const FocusTimerParamFields: React.FC<FocusTimerParamFieldsProps> = ({
  state,
  pomodoroMinutes,
  pomodoroRounds,
  pomodoroBreakMinutes,
  pomodoroEnabled = true,
  setCustomMinutes,
  onPomodoroMinutesChange,
  onPomodoroRoundsChange,
  onPomodoroBreakChange,
}) => {
  const [customStepperOpen, setCustomStepperOpen] = React.useState(false);
  const [pomoCustomOpen, setPomoCustomOpen] = React.useState(false);
  const locked = state.hasStarted;
  const pomoStepperVisible = pomoCustomOpen || !POMODORO_PRESETS.includes(pomodoroMinutes);

  return (
    <>
      <div className="focus-pop__head">
        <strong id="focus-timer-pop-title">{MODE_LABELS[state.mode]}</strong>
        {locked ? <span className="focus-pop__note" id="focus-timer-pop-note">进行中不可修改</span> : null}
      </div>

      <div className="focus-param" data-focus-param="pomodoro" data-testid="focus-param-pomodoro" hidden={state.mode !== 'pomodoro'}>
        <div className="focus-field">
          <span className="focus-field__label">{pomodoroEnabled ? '单轮时长' : '专注时长'}</span>
          <div className="focus-chip-row" role="group" aria-label={pomodoroEnabled ? '单轮专注时长' : '专注时长'}>
            {POMODORO_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`focus-chip${!pomoCustomOpen && pomodoroMinutes === preset ? ' is-active' : ''}`}
                data-pomo-preset={preset}
                aria-pressed={!pomoCustomOpen && pomodoroMinutes === preset}
                disabled={locked}
                onClick={() => {
                  setPomoCustomOpen(false);
                  onPomodoroMinutesChange?.(preset);
                }}
              >
                {preset}m
              </button>
            ))}
            <button
              type="button"
              className={`focus-chip${pomoStepperVisible ? ' is-active' : ''}`}
              data-pomo-custom="true"
              aria-pressed={pomoStepperVisible}
              disabled={locked}
              onClick={() => setPomoCustomOpen(true)}
            >
              自定义
            </button>
          </div>
          <div className="focus-stepper focus-stepper--wide" id="focus-pomo-stepper" hidden={!pomoStepperVisible}>
            <button
              type="button"
              className="focus-step-btn"
              data-pomo-step="-5"
              aria-label="减少五分钟"
              disabled={locked || pomodoroMinutes <= POMODORO_MINUTES_MIN}
              onClick={() => onPomodoroMinutesChange?.(Math.max(POMODORO_MINUTES_MIN, pomodoroMinutes - 5))}
            >
              <FigmaIcon name="minus" size={11} className="i" aria-hidden={true} />
            </button>
            <output id="focus-pomo-val" aria-live="polite">{pomodoroMinutes}</output>
            <button
              type="button"
              className="focus-step-btn"
              data-pomo-step="5"
              aria-label="增加五分钟"
              disabled={locked || pomodoroMinutes >= POMODORO_MINUTES_MAX}
              onClick={() => onPomodoroMinutesChange?.(Math.min(POMODORO_MINUTES_MAX, pomodoroMinutes + 5))}
            >
              <FigmaIcon name="plus" size={11} className="i" aria-hidden={true} />
            </button>
          </div>
        </div>
        {pomodoroEnabled ? (
          <div className="focus-two-col">
            <div className="focus-field">
              <span className="focus-field__label">轮数</span>
              <div className="focus-stepper">
                <button
                  type="button"
                  className="focus-step-btn"
                  data-rounds-step="-1"
                  aria-label="减少一轮"
                  disabled={locked || pomodoroRounds <= POMODORO_ROUNDS_MIN}
                  onClick={() => onPomodoroRoundsChange?.(Math.max(POMODORO_ROUNDS_MIN, pomodoroRounds - 1))}
                >
                  <FigmaIcon name="minus" size={11} className="i" aria-hidden={true} />
                </button>
                <output id="focus-rounds-val" aria-live="polite">{pomodoroRounds}</output>
                <button
                  type="button"
                  className="focus-step-btn"
                  data-rounds-step="1"
                  aria-label="增加一轮"
                  disabled={locked || pomodoroRounds >= POMODORO_ROUNDS_MAX}
                  onClick={() => onPomodoroRoundsChange?.(Math.min(POMODORO_ROUNDS_MAX, pomodoroRounds + 1))}
                >
                  <FigmaIcon name="plus" size={11} className="i" aria-hidden={true} />
                </button>
              </div>
            </div>
            <div className="focus-field">
              <span className="focus-field__label">休息</span>
              <div className="focus-stepper">
                <button
                  type="button"
                  className="focus-step-btn"
                  data-break-step="-1"
                  aria-label="减少一分钟休息"
                  disabled={locked || pomodoroBreakMinutes <= POMODORO_BREAK_MIN}
                  onClick={() => onPomodoroBreakChange?.(Math.max(POMODORO_BREAK_MIN, pomodoroBreakMinutes - 1))}
                >
                  <FigmaIcon name="minus" size={11} className="i" aria-hidden={true} />
                </button>
                <output id="focus-break-val" aria-live="polite">{pomodoroBreakMinutes}m</output>
                <button
                  type="button"
                  className="focus-step-btn"
                  data-break-step="1"
                  aria-label="增加一分钟休息"
                  disabled={locked || pomodoroBreakMinutes >= POMODORO_BREAK_MAX}
                  onClick={() => onPomodoroBreakChange?.(Math.min(POMODORO_BREAK_MAX, pomodoroBreakMinutes + 1))}
                >
                  <FigmaIcon name="plus" size={11} className="i" aria-hidden={true} />
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="focus-param" data-focus-param="custom" data-testid="focus-custom-duration" hidden={state.mode !== 'custom'}>
        <div className="focus-field">
          <span className="focus-field__label">倒计时时长</span>
          <div className="focus-chip-row" role="group" aria-label="倒计时时长">
            {CUSTOM_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`focus-chip${!customStepperOpen && state.customMinutes === preset ? ' is-active' : ''}`}
                data-custom-preset={preset}
                aria-pressed={!customStepperOpen && state.customMinutes === preset}
                disabled={state.hasStarted}
                onClick={() => {
                  setCustomStepperOpen(false);
                  setCustomMinutes(preset);
                }}
              >
                {preset}m
              </button>
            ))}
            <button
              type="button"
              className={`focus-chip${customStepperOpen || !CUSTOM_PRESETS.includes(state.customMinutes) ? ' is-active' : ''}`}
              data-custom-custom="true"
              aria-pressed={customStepperOpen || !CUSTOM_PRESETS.includes(state.customMinutes)}
              disabled={state.hasStarted}
              onClick={() => setCustomStepperOpen(true)}
            >
              自定义
            </button>
          </div>
          <div className="focus-stepper focus-stepper--wide" id="focus-custom-stepper" hidden={!customStepperOpen && CUSTOM_PRESETS.includes(state.customMinutes)}>
            <button
              type="button"
              className="focus-step-btn"
              data-custom-step="-5"
              aria-label="减少五分钟"
              disabled={state.hasStarted || state.customMinutes <= POMODORO_MINUTES_MIN}
              onClick={() => setCustomMinutes(Math.max(5, state.customMinutes - 5))}
            >
              <FigmaIcon name="minus" size={11} className="i" aria-hidden={true} />
            </button>
            <output id="focus-custom-val" aria-live="polite">{state.customMinutes}</output>
            <button
              type="button"
              className="focus-step-btn"
              data-custom-step="5"
              aria-label="增加五分钟"
              disabled={state.hasStarted || state.customMinutes >= POMODORO_MINUTES_MAX}
              onClick={() => setCustomMinutes(Math.min(180, state.customMinutes + 5))}
            >
              <FigmaIcon name="plus" size={11} className="i" aria-hidden={true} />
            </button>
          </div>
        </div>
      </div>

      <div className="focus-param" data-focus-param="stopwatch" hidden={state.mode !== 'stopwatch'}>
        <p className="focus-pop__desc">正计时从 0 开始累计、不设上限，结束后按实际时长记入最近专注。</p>
      </div>
    </>
  );
};
