import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../services/db';
import { mergeSettingsWithBase } from '../../shared/settings';
import { DEFAULT_POMODORO_SETTINGS } from '../../shared/pomodoroSettings';
import { computeSettingsSearchState } from './settingsSearch';
import UserOptionsFocusTab from './UserOptionsFocusTab';

const Harness: React.FC<{
  pomodoroEnabled: boolean;
  onCommitSpy?: (next: typeof DEFAULT_SETTINGS) => void;
}> = ({ pomodoroEnabled, onCommitSpy }) => {
  const [settings, setSettings] = React.useState({
    ...DEFAULT_SETTINGS,
    focus: {
      ...DEFAULT_SETTINGS.focus,
      pomodoro: {
        ...DEFAULT_POMODORO_SETTINGS,
        enabled: pomodoroEnabled,
      },
    },
  });

  return (
    <UserOptionsFocusTab
      settings={settings}
      search={computeSettingsSearchState('')}
      onCommit={(patch) => {
        if (!patch) return;
        setSettings((prev) => {
          const next = mergeSettingsWithBase(prev, patch);
          onCommitSpy?.(next);
          return next;
        });
      }}
    />
  );
};

describe('UserOptionsFocusTab - pomodoro cycle and reminders', () => {
  it('renders pomodoro stepper settings, rhythm summary, and inline reminders', () => {
    render(<Harness pomodoroEnabled />);

    expect(screen.getByText('番茄钟循环')).toBeInTheDocument();
    expect(screen.getByText('启用间隔休息与多轮循环')).toBeInTheDocument();
    expect(screen.getByText('每组专注轮数')).toBeInTheDocument();
    expect(screen.getByText('重复组数')).toBeInTheDocument();
    expect(screen.getByText('间隔短休息')).toBeInTheDocument();
    expect(screen.getByText('组末长休息')).toBeInTheDocument();
    expect(screen.getByText('自动进入下一段')).toBeInTheDocument();
    expect(screen.getByText(/运行中修改在下次开始时生效/)).toBeInTheDocument();
    expect(screen.getByText('每日总结提醒')).toBeInTheDocument();
    expect(screen.getByText('专注久坐提醒')).toBeInTheDocument();
    expect(screen.getByText('每周复盘提醒')).toBeInTheDocument();
  });

  it('disables cycle detail controls when the cycle switch is off', () => {
    render(<Harness pomodoroEnabled={false} />);

    expect(screen.getByLabelText('每组专注轮数')).toBeDisabled();
    expect(screen.getByLabelText('重复组数')).toBeDisabled();
    expect(screen.getByLabelText('间隔短休息（分钟）')).toBeDisabled();
    expect(screen.getByLabelText('组末长休息（分钟）')).toBeDisabled();
    expect(screen.getByRole('switch', { name: '自动进入下一段' })).toBeDisabled();
  });

  it('updates dynamic unit hints when sets or long break are set to 0', () => {
    render(<Harness pomodoroEnabled />);

    fireEvent.click(screen.getByRole('button', { name: '减少重复组数' }));
    expect(screen.getByLabelText('重复组数')).toHaveValue('0');
    expect(screen.getByText('组（持续循环）')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('组末长休息（分钟）'), { target: { value: '0' } });
    fireEvent.blur(screen.getByLabelText('组末长休息（分钟）'));
    expect(screen.getByText('分钟（跳过长休）')).toBeInTheDocument();
    expect(screen.getByText('组（持续循环）')).toBeInTheDocument();
    expect(screen.getByText(/25 分钟 × 4 轮（持续循环）.*跳过长休/)).toBeInTheDocument();
  });
});
