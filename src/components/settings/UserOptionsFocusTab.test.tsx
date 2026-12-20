import React from 'react';
import { Form } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import { DEFAULT_POMODORO_SETTINGS } from '../../shared/pomodoroSettings';
import UserOptionsFocusTab from './UserOptionsFocusTab';

const Harness: React.FC<{ pomodoroEnabled: boolean }> = ({ pomodoroEnabled }) => {
  const [form] = Form.useForm();
  return (
    <Form
      form={form}
      initialValues={{
        defaultFocusDuration: 25,
        allowManualFocusEntry: true,
        soundVolume: 50,
        focusSfxEnabled: true,
        pomodoroEnabled,
        pomodoroRounds: DEFAULT_POMODORO_SETTINGS.rounds,
        pomodoroSets: DEFAULT_POMODORO_SETTINGS.sets,
        pomodoroShortBreak: DEFAULT_POMODORO_SETTINGS.shortBreakMinutes,
        pomodoroLongBreak: DEFAULT_POMODORO_SETTINGS.longBreakMinutes,
        pomodoroAutoStartNext: DEFAULT_POMODORO_SETTINGS.autoStartNext,
      }}
    >
      <UserOptionsFocusTab form={form} sectionTitleStyle={{}} />
    </Form>
  );
};

describe('UserOptionsFocusTab - pomodoro cycle settings', () => {
  it('renders all cycle settings with readable Chinese labels', () => {
    render(<Harness pomodoroEnabled />);

    expect(screen.getByText('番茄钟循环')).toBeInTheDocument();
    expect(screen.getByText('启用间隔休息与多轮循环')).toBeInTheDocument();
    expect(screen.getByText('每组专注轮数')).toBeInTheDocument();
    expect(screen.getByText('重复组数（0 为持续循环）')).toBeInTheDocument();
    expect(screen.getByText('间隔休息（分钟）')).toBeInTheDocument();
    expect(screen.getByText('组末长休息（分钟，0 为跳过）')).toBeInTheDocument();
    expect(screen.getByText('自动进入下一段')).toBeInTheDocument();
    expect(screen.getByText('运行中修改在下次开始时生效')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
  });

  it('disables cycle detail controls when the cycle switch is off', () => {
    const { container } = render(<Harness pomodoroEnabled={false} />);

    const numberInputs = container.querySelectorAll('.ant-input-number-input');
    expect(numberInputs).toHaveLength(4);
    numberInputs.forEach((input) => {
      expect(input).toBeDisabled();
    });
    expect(screen.getByRole('switch', { name: /自动进入下一段/ })).toBeDisabled();
  });

  it('keeps cycle detail controls editable when the cycle switch is on', () => {
    const { container } = render(<Harness pomodoroEnabled />);

    const numberInputs = container.querySelectorAll('.ant-input-number-input');
    expect(numberInputs).toHaveLength(4);
    numberInputs.forEach((input) => {
      expect(input).toBeEnabled();
    });
  });
});
