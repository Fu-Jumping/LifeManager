import React, { useEffect, useId, useRef, useState } from 'react';
import { DSGhostButton, DSSegmented, FigmaIcon } from '../design-system';
import type { ColorModePreference, ResolvedThemeMode } from '../../types';
import type { UserOptionsSectionKey } from './settingsSearch';

export interface SettingsSectionProps {
  id: UserOptionsSectionKey;
  title: string;
  hidden?: boolean;
  sectionRef?: (node: HTMLElement | null) => void;
  children: React.ReactNode;
}

export const SettingsSection: React.FC<SettingsSectionProps> = ({
  id,
  title,
  hidden = false,
  sectionRef,
  children,
}) => (
  <section
    ref={sectionRef}
    id={`user-options-section-${id}`}
    role="tabpanel"
    aria-labelledby={`user-options-tab-${id}`}
    data-user-options-section={id}
    className="set-section"
    hidden={hidden}
  >
    <h2 className="set-section__title">{title}</h2>
    {children}
  </section>
);

export interface SettingsGroupProps {
  title: string;
  titleExtra?: React.ReactNode;
  headRight?: React.ReactNode;
  danger?: boolean;
  bare?: boolean;
  hidden?: boolean;
  testId?: string;
  ariaLabel?: string;
  children: React.ReactNode;
}

export const SettingsGroup: React.FC<SettingsGroupProps> = ({
  title,
  titleExtra,
  headRight,
  danger = false,
  bare = false,
  hidden = false,
  testId,
  ariaLabel,
  children,
}) => (
  <div className="set-group" hidden={hidden}>
    <div className="set-group__head">
      <div className="set-group__title-row">
        <h3 className={`set-group__title${danger ? ' set-group__title--danger' : ''}`}>{title}</h3>
        {titleExtra}
      </div>
      {headRight ? <div className="set-group__actions">{headRight}</div> : null}
    </div>
    {bare ? (
      <div data-testid={testId} aria-label={ariaLabel}>
        {children}
      </div>
    ) : (
      <div
        className={`set-card${danger ? ' set-card--danger' : ''}`}
        data-testid={testId}
        aria-label={ariaLabel}
      >
        {children}
      </div>
    )}
  </div>
);

export interface SettingsRowProps {
  name: React.ReactNode;
  description?: React.ReactNode;
  htmlFor?: string;
  control: React.ReactNode;
  stackNarrow?: boolean;
  disabled?: boolean;
  danger?: boolean;
  hidden?: boolean;
  inner?: boolean;
  controlClassName?: string;
  testId?: string;
}

export const SettingsRow: React.FC<SettingsRowProps> = ({
  name,
  description,
  htmlFor,
  control,
  stackNarrow = false,
  disabled = false,
  danger = false,
  hidden = false,
  inner = false,
  controlClassName,
  testId,
}) => (
  <div
    className={[
      'set-row',
      stackNarrow ? 'set-row--stack-narrow' : '',
      disabled ? 'is-disabled' : '',
      inner ? 'set-row--inner' : '',
    ].filter(Boolean).join(' ')}
    hidden={hidden}
    data-testid={testId}
  >
    <div className="set-row__copy">
      {htmlFor ? (
        <label className={`set-row__name${danger ? ' set-row__name--danger' : ''}`} htmlFor={htmlFor}>
          {name}
        </label>
      ) : (
        <span className={`set-row__name${danger ? ' set-row__name--danger' : ''}`}>{name}</span>
      )}
      {description ? (
        <span className={`set-row__desc${danger ? ' set-row__desc--danger' : ''}`}>
          {description}
        </span>
      ) : null}
    </div>
    <div className={['set-row__control', controlClassName].filter(Boolean).join(' ')}>
      {control}
    </div>
  </div>
);

export interface SegmentedRadioOption<T extends string | number> {
  value: T;
  label: string;
}

export interface SettingsSegmentedRadioProps<T extends string | number> {
  name: string;
  ariaLabel: string;
  options: ReadonlyArray<SegmentedRadioOption<T>>;
  value: T;
  onChange: (value: T) => void;
  mono?: boolean;
  tabular?: boolean;
  disabled?: boolean;
  testId?: string;
}

export function SettingsSegmentedRadio<T extends string | number>({
  name: _name,
  ariaLabel,
  options,
  value,
  onChange,
  mono = false,
  tabular = false,
  disabled = false,
  testId,
}: SettingsSegmentedRadioProps<T>) {
  void _name;
  return (
    <DSSegmented
      size="sm"
      shape="rounded"
      aria-label={ariaLabel}
      data-testid={testId}
      disabled={disabled}
      value={String(value)}
      className={[
        'settings-segmented',
        mono ? 'settings-segmented--mono' : '',
        tabular ? 'settings-segmented--tabular' : '',
      ].filter(Boolean).join(' ')}
      options={options.map((option) => ({
        value: String(option.value),
        label: option.label,
        disabled,
      }))}
      onChange={(nextValue) => {
        if (disabled) return;
        const matched = options.find((option) => String(option.value) === nextValue);
        if (matched && matched.value !== value) {
          onChange(matched.value);
        }
      }}
    />
  );
}

export interface SettingsStepperProps {
  id: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  ariaLabel: string;
  decreaseLabel: string;
  increaseLabel: string;
  disabled?: boolean;
  onCommit: (value: number, immediate: boolean) => void;
}

const clampNumber = (val: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, val));

export const SettingsStepper: React.FC<SettingsStepperProps> = ({
  id,
  value,
  min,
  max,
  step = 1,
  unit,
  ariaLabel,
  decreaseLabel,
  increaseLabel,
  disabled = false,
  onCommit,
}) => {
  const hintId = useId();
  const [draftText, setDraftText] = useState(() => String(value));
  const [editing, setEditing] = useState(false);
  const hasPendingDebouncedRef = useRef(false);
  const skipNextBlurCommitRef = useRef(false);

  useEffect(() => {
    if (!editing) {
      hasPendingDebouncedRef.current = false;
      setDraftText(String(value));
    }
  }, [editing, value]);

  const validNumberRe = min >= 0 ? /^\d+$/ : /^-?\d+$/;
  const parsedDraft = Number.parseInt(draftText, 10);
  const isDraftValidNumber = validNumberRe.test(draftText) && Number.isFinite(parsedDraft);
  const isDraftInRange = isDraftValidNumber && parsedDraft >= min && parsedDraft <= max;
  const isInvalid = !disabled && !isDraftInRange;

  const commitParsed = (raw: string, immediate: boolean) => {
    const parsed = Number.parseInt(raw, 10);
    const next = validNumberRe.test(raw) && Number.isFinite(parsed)
      ? clampNumber(parsed, min, max)
      : clampNumber(value, min, max);
    const hadPendingDebounced = hasPendingDebouncedRef.current;
    hasPendingDebouncedRef.current = false;
    setDraftText(String(next));
    if (next === value && !hadPendingDebounced) {
      return;
    }
    onCommit(next, immediate);
  };

  const handleStep = (delta: number) => {
    if (disabled) return;
    const next = clampNumber(value + delta, min, max);
    const hadPendingDebounced = hasPendingDebouncedRef.current;
    hasPendingDebouncedRef.current = false;
    setDraftText(String(next));
    if (next === value && !hadPendingDebounced) {
      return;
    }
    onCommit(next, true);
  };

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', gap: 4 }}>
      <div className="unit-input">
        <div className={`ds-stepper${disabled ? ' is-disabled' : ''}`}>
          <DSGhostButton
            size="sm"
            iconOnly
            className="ds-stepper__btn"
            aria-label={decreaseLabel}
            disabled={disabled || value <= min}
            icon={<FigmaIcon name="minus" size={12} />}
            onClick={() => handleStep(-step)}
          />
          <input
            id={id}
            type="text"
            inputMode="numeric"
            className="ds-stepper__input"
            value={draftText}
            disabled={disabled}
            aria-label={ariaLabel}
            aria-invalid={isInvalid || undefined}
            aria-describedby={isInvalid ? hintId : undefined}
            onFocus={() => {
              skipNextBlurCommitRef.current = false;
              setEditing(true);
            }}
            onChange={(event) => {
              const pattern = min >= 0 ? /[^\d]/g : /[^\d-]/g;
              const cleaned = event.target.value.replace(pattern, '');
              setDraftText(cleaned);
              const parsed = Number.parseInt(cleaned, 10);
              if (validNumberRe.test(cleaned) && Number.isFinite(parsed) && parsed >= min && parsed <= max) {
                hasPendingDebouncedRef.current = true;
                onCommit(parsed, false);
              }
            }}
            onBlur={() => {
              setEditing(false);
              if (skipNextBlurCommitRef.current) {
                skipNextBlurCommitRef.current = false;
                return;
              }
              commitParsed(draftText, true);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.keyCode === 229) {
                return;
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                skipNextBlurCommitRef.current = true;
                setEditing(false);
                commitParsed(draftText, true);
                event.currentTarget.blur();
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                handleStep(step);
              } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                handleStep(-step);
              }
            }}
          />
          <DSGhostButton
            size="sm"
            iconOnly
            className="ds-stepper__btn"
            aria-label={increaseLabel}
            disabled={disabled || value >= max}
            icon={<FigmaIcon name="plus" size={12} />}
            onClick={() => handleStep(step)}
          />
        </div>
        {unit ? <span className="unit-input__unit">{unit}</span> : null}
      </div>
      {isInvalid ? (
        <span id={hintId} className="field-hint field-hint--warn" role="status">
          请输入 {min}–{max} 之间的整数
        </span>
      ) : null}
    </div>
  );
};

export const AppearanceModePreviewSvg: React.FC<{ mode: ColorModePreference }> = ({ mode }) => {
  const uid = useId().replace(/:/g, '');
  if (mode === 'light') {
    return (
      <svg viewBox="0 0 148 92" width="100%" height="100%" aria-hidden="true" focusable="false">
        <rect width="148" height="92" rx="7" fill="#F2EFE9" />
        <circle cx="11" cy="9" r="3" fill="#2A8851" />
        <rect x="17" y="7.5" width="18" height="3" rx="1.5" fill="#B8B3AA" />
        <rect x="7" y="19" width="28" height="8" rx="3" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
        <rect x="11" y="21.5" width="17" height="3" rx="1.5" fill="#2A8851" />
        <rect x="11" y="32" width="19" height="3" rx="1.5" fill="#C9C4BB" />
        <rect x="11" y="40" width="15" height="3" rx="1.5" fill="#C9C4BB" />
        <rect x="11" y="48" width="21" height="3" rx="1.5" fill="#C9C4BB" />
        <rect x="11" y="56" width="14" height="3" rx="1.5" fill="#C9C4BB" />
        <circle cx="13" cy="81" r="4.5" fill="#D5D0C7" />
        <rect x="20" y="79.5" width="12" height="3" rx="1.5" fill="#C9C4BB" />
        <rect x="40" y="14" width="102" height="72" rx="6" fill="#FBF9F6" stroke="rgba(27,28,26,0.09)" strokeWidth="0.8" />
        <rect x="48" y="22" width="38" height="4.5" rx="2" fill="#2F302D" />
        <rect x="48" y="29" width="26" height="2.5" rx="1.25" fill="#B8B3AA" />
        <rect x="48" y="38" width="41" height="20" rx="4" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
        <rect x="53" y="43" width="14" height="2.5" rx="1.25" fill="#C9C4BB" />
        <rect x="53" y="49" width="28" height="3.5" rx="1.75" fill="#EAF6EE" />
        <rect x="53" y="49" width="19" height="3.5" rx="1.75" fill="#2A8851" />
        <rect x="93" y="38" width="41" height="20" rx="4" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
        <rect x="98" y="43" width="16" height="2.5" rx="1.25" fill="#C9C4BB" />
        <rect x="98" y="49" width="20" height="4" rx="1.5" fill="#464745" />
        <rect x="48" y="62" width="41" height="17" rx="4" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
        <rect x="53" y="67.5" width="22" height="2.5" rx="1.25" fill="#C9C4BB" />
        <rect x="53" y="72.5" width="14" height="2.5" rx="1.25" fill="#DBD6CE" />
        <rect x="93" y="62" width="41" height="17" rx="4" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
        <rect x="98" y="67.5" width="24" height="2.5" rx="1.25" fill="#C9C4BB" />
        <rect x="98" y="72.5" width="18" height="2.5" rx="1.25" fill="#DBD6CE" />
      </svg>
    );
  }
  if (mode === 'dark') {
    return (
      <svg viewBox="0 0 148 92" width="100%" height="100%" aria-hidden="true" focusable="false">
        <rect width="148" height="92" rx="7" fill="#121110" />
        <circle cx="11" cy="9" r="3" fill="#6FD497" />
        <rect x="17" y="7.5" width="18" height="3" rx="1.5" fill="#5D5954" />
        <rect x="7" y="19" width="28" height="8" rx="3" fill="#252320" stroke="rgba(244,240,234,0.12)" strokeWidth="0.7" />
        <rect x="11" y="21.5" width="17" height="3" rx="1.5" fill="#6FD497" />
        <rect x="11" y="32" width="19" height="3" rx="1.5" fill="#4B4742" />
        <rect x="11" y="40" width="15" height="3" rx="1.5" fill="#4B4742" />
        <rect x="11" y="48" width="21" height="3" rx="1.5" fill="#4B4742" />
        <rect x="11" y="56" width="14" height="3" rx="1.5" fill="#4B4742" />
        <circle cx="13" cy="81" r="4.5" fill="#3B3733" />
        <rect x="20" y="79.5" width="12" height="3" rx="1.5" fill="#4B4742" />
        <rect x="40" y="14" width="102" height="72" rx="6" fill="#181715" stroke="rgba(244,240,234,0.12)" strokeWidth="0.8" />
        <rect x="48" y="22" width="38" height="4.5" rx="2" fill="#ECEAE6" />
        <rect x="48" y="29" width="26" height="2.5" rx="1.25" fill="#6A655E" />
        <rect x="48" y="38" width="41" height="20" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
        <rect x="53" y="43" width="14" height="2.5" rx="1.25" fill="#6A655E" />
        <rect x="53" y="49" width="28" height="3.5" rx="1.75" fill="rgba(111,212,151,0.2)" />
        <rect x="53" y="49" width="19" height="3.5" rx="1.75" fill="#6FD497" />
        <rect x="93" y="38" width="41" height="20" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
        <rect x="98" y="43" width="16" height="2.5" rx="1.25" fill="#6A655E" />
        <rect x="98" y="49" width="20" height="4" rx="1.5" fill="#D5D1CA" />
        <rect x="48" y="62" width="41" height="17" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
        <rect x="53" y="67.5" width="22" height="2.5" rx="1.25" fill="#6A655E" />
        <rect x="53" y="72.5" width="14" height="2.5" rx="1.25" fill="#46433E" />
        <rect x="93" y="62" width="41" height="17" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
        <rect x="98" y="67.5" width="24" height="2.5" rx="1.25" fill="#6A655E" />
        <rect x="98" y="72.5" width="18" height="2.5" rx="1.25" fill="#46433E" />
      </svg>
    );
  }
  if (mode === 'schedule') {
    const winId = `${uid}-win-sched`;
    const leftId = `${uid}-sched-l`;
    const rightId = `${uid}-sched-r`;
    return (
      <svg viewBox="0 0 148 92" width="100%" height="100%" aria-hidden="true" focusable="false">
        <defs>
          <clipPath id={leftId}><rect x="0" y="0" width="74" height="92" /></clipPath>
          <clipPath id={rightId}><rect x="74" y="0" width="74" height="92" /></clipPath>
          <clipPath id={winId}><rect x="0" y="0" width="148" height="92" rx="7" /></clipPath>
        </defs>
        <g clipPath={`url(#${winId})`}>
          <g clipPath={`url(#${leftId})`}>
            <rect width="148" height="92" fill="#F2EFE9" />
            <rect x="7" y="21" width="28" height="8" rx="3" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
            <rect x="11" y="23.5" width="17" height="3" rx="1.5" fill="#2A8851" />
            <rect x="11" y="34" width="19" height="3" rx="1.5" fill="#C9C4BB" />
            <rect x="11" y="42" width="15" height="3" rx="1.5" fill="#C9C4BB" />
            <rect x="11" y="50" width="21" height="3" rx="1.5" fill="#C9C4BB" />
            <circle cx="13" cy="81" r="4.5" fill="#D5D0C7" />
            <rect x="40" y="16" width="102" height="70" rx="6" fill="#FBF9F6" stroke="rgba(27,28,26,0.09)" strokeWidth="0.8" />
            <rect x="48" y="24" width="38" height="4.5" rx="2" fill="#2F302D" />
            <rect x="48" y="31" width="24" height="2.5" rx="1.25" fill="#B8B3AA" />
            <rect x="48" y="40" width="41" height="19" rx="4" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
            <rect x="53" y="46" width="17" height="3" rx="1.5" fill="#2A8851" />
            <rect x="53" y="52" width="14" height="2.2" rx="1.1" fill="#CFCAC2" />
            <rect x="48" y="63" width="41" height="17" rx="4" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
            <rect x="53" y="69" width="16" height="2.5" rx="1.25" fill="#C9C4BB" />
            <g transform="translate(55,9)" stroke="#D98B16" strokeWidth="1.2" strokeLinecap="round" fill="none">
              <circle cx="0" cy="0" r="2.7" fill="#D98B16" stroke="none" />
              <path d="M0-5.2v1M0 4.2v1M-5.2 0h1M4.2 0h1M-3.7-3.7l.7.7M3 3l.7.7M3.7-3.7l-.7.7M-3 3l-.7.7" />
            </g>
            <circle cx="11" cy="9" r="2.8" fill="#2A8851" />
          </g>
          <g clipPath={`url(#${rightId})`}>
            <rect width="148" height="92" fill="#121110" />
            <rect x="40" y="16" width="102" height="70" rx="6" fill="#181715" stroke="rgba(244,240,234,0.12)" strokeWidth="0.8" />
            <rect x="48" y="24" width="38" height="4.5" rx="2" fill="#ECEAE6" />
            <rect x="48" y="31" width="24" height="2.5" rx="1.25" fill="#6A655E" />
            <rect x="48" y="40" width="41" height="19" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
            <rect x="93" y="40" width="41" height="19" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
            <rect x="98" y="46" width="18" height="3" rx="1.5" fill="#D5D1CA" />
            <rect x="98" y="52" width="14" height="2.2" rx="1.1" fill="#6A655E" />
            <rect x="48" y="63" width="41" height="17" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
            <rect x="93" y="63" width="41" height="17" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
            <rect x="98" y="69" width="20" height="2.5" rx="1.25" fill="#6A655E" />
            <path d="M132.5 5.4a4 4 0 1 0 3.3 6.2 3.1 3.1 0 0 1-3.3-6.2z" fill="#ECEAE6" />
          </g>
          <line x1="74" y1="0" x2="74" y2="92" stroke="rgba(128,128,128,0.45)" strokeWidth="1" />
        </g>
      </svg>
    );
  }
  const winId = `${uid}-win-sys`;
  const tlId = `${uid}-sys-tl`;
  const brId = `${uid}-sys-br`;
  return (
    <svg viewBox="0 0 148 92" width="100%" height="100%" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={winId}><rect x="0" y="0" width="148" height="92" rx="7" /></clipPath>
        <clipPath id={tlId}><polygon points="0,0 112,0 36,92 0,92" /></clipPath>
        <clipPath id={brId}><polygon points="112,0 148,0 148,92 36,92" /></clipPath>
      </defs>
      <g clipPath={`url(#${winId})`}>
        <g clipPath={`url(#${tlId})`}>
          <rect width="148" height="92" fill="#F2EFE9" />
          <circle cx="11" cy="9" r="3" fill="#2A8851" />
          <rect x="17" y="7.5" width="18" height="3" rx="1.5" fill="#B8B3AA" />
          <rect x="7" y="19" width="28" height="8" rx="3" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
          <rect x="11" y="21.5" width="17" height="3" rx="1.5" fill="#2A8851" />
          <rect x="11" y="32" width="19" height="3" rx="1.5" fill="#C9C4BB" />
          <rect x="11" y="40" width="15" height="3" rx="1.5" fill="#C9C4BB" />
          <rect x="11" y="48" width="21" height="3" rx="1.5" fill="#C9C4BB" />
          <circle cx="13" cy="81" r="4.5" fill="#D5D0C7" />
          <rect x="40" y="14" width="102" height="72" rx="6" fill="#FBF9F6" stroke="rgba(27,28,26,0.09)" strokeWidth="0.8" />
          <rect x="48" y="22" width="38" height="4.5" rx="2" fill="#2F302D" />
          <rect x="48" y="29" width="26" height="2.5" rx="1.25" fill="#B8B3AA" />
          <rect x="48" y="38" width="41" height="20" rx="4" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
          <rect x="53" y="43" width="14" height="2.5" rx="1.25" fill="#C9C4BB" />
          <rect x="53" y="49" width="24" height="3.5" rx="1.75" fill="#2A8851" />
          <rect x="48" y="62" width="41" height="17" rx="4" fill="#FFFFFF" stroke="rgba(27,28,26,0.08)" strokeWidth="0.7" />
        </g>
        <g clipPath={`url(#${brId})`}>
          <rect width="148" height="92" fill="#121110" />
          <rect x="40" y="14" width="102" height="72" rx="6" fill="#181715" stroke="rgba(244,240,234,0.12)" strokeWidth="0.8" />
          <rect x="48" y="22" width="38" height="4.5" rx="2" fill="#ECEAE6" />
          <rect x="48" y="38" width="41" height="20" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
          <rect x="93" y="38" width="41" height="20" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
          <rect x="98" y="43" width="16" height="2.5" rx="1.25" fill="#6A655E" />
          <rect x="98" y="49" width="20" height="4" rx="1.5" fill="#D5D1CA" />
          <rect x="48" y="62" width="41" height="17" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
          <rect x="53" y="67.5" width="22" height="2.5" rx="1.25" fill="#6A655E" />
          <rect x="93" y="62" width="41" height="17" rx="4" fill="#24221F" stroke="rgba(244,240,234,0.1)" strokeWidth="0.7" />
          <rect x="98" y="67.5" width="24" height="2.5" rx="1.25" fill="#6A655E" />
          <rect x="98" y="72.5" width="18" height="2.5" rx="1.25" fill="#46433E" />
        </g>
        <line x1="112" y1="0" x2="36" y2="92" stroke="rgba(128,128,128,0.5)" strokeWidth="1" />
      </g>
    </svg>
  );
};

export interface DaylightThemeStop {
  id: ResolvedThemeMode;
  name: string;
  shortSlot: string;
  slot: string;
}

export const DAYLIGHT_THEME_STOPS: readonly DaylightThemeStop[] = [
  { id: 'mist', name: '晨雾', shortSlot: '00:00', slot: '凌晨 00:00–06:59' },
  { id: 'sunrise', name: '朝阳', shortSlot: '07:00', slot: '上午 07:00–11:29' },
  { id: 'sky', name: '晴空', shortSlot: '11:30', slot: '中午 11:30–13:59' },
  { id: 'emerald', name: '翠叶', shortSlot: '14:00', slot: '下午 14:00–17:29' },
  { id: 'sunset', name: '暮光', shortSlot: '17:30', slot: '傍晚 17:30–20:29' },
  { id: 'soil', name: '沃土', shortSlot: '20:30', slot: '夜晚 20:30–23:59' },
] as const;

export interface DaylightThemeRailProps {
  value: ResolvedThemeMode;
  autoMode: boolean;
  onChange: (theme: ResolvedThemeMode) => void;
}

export const DaylightThemeRail: React.FC<DaylightThemeRailProps> = ({
  value,
  autoMode,
  onChange,
}) => {
  const activeIdx = Math.max(0, DAYLIGHT_THEME_STOPS.findIndex((item) => item.id === value));
  return (
    <div
      className={`daylight-rail${autoMode ? ' is-auto' : ''}`}
      role="radiogroup"
      aria-label="选择主题强调色"
      style={{ '--active-idx': String(activeIdx) } as React.CSSProperties}
    >
      <div className="daylight-rail__line" aria-hidden="true" />
      <div className="daylight-rail__ring" aria-hidden="true" />
      {DAYLIGHT_THEME_STOPS.map((item) => {
        const checked = item.id === value;
        return (
          <label
            key={item.id}
            className="day-stop"
            title={item.slot}
            data-theme-option={item.id}
          >
            <input
              type="radio"
              name="lm-opt-theme-accent"
              value={item.id}
              checked={checked}
              aria-label={`${item.name} ${item.shortSlot}`}
              onChange={() => onChange(item.id)}
              onClick={() => {
                // 在「随一天时间流转」开启时点击当前高亮色珠也应固定该色并关闭自动流转
                if (checked && autoMode) {
                  onChange(item.id);
                }
              }}
            />
            <span className="day-stop__slot">
              <span className="day-stop__bead" data-dot={item.id}>
                <FigmaIcon name="check" size={12} className="day-stop__check" aria-hidden={true} />
              </span>
            </span>
            <span className="day-stop__name">{item.name}</span>
            <span className="day-stop__time">{item.shortSlot}</span>
          </label>
        );
      })}
    </div>
  );
};
