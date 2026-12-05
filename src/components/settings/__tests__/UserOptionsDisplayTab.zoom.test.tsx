import React from 'react';
import { Form } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UserOptionsDisplayTab from '../UserOptionsDisplayTab';

vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colorModePref: 'light',
    resolvedColorMode: 'light',
    resolvedTheme: 'emerald',
    themeAccent: 'emerald',
    themeTimeAuto: false,
    setAppearanceMode: vi.fn(),
    setThemeAccent: vi.fn(),
    setThemeTimeAuto: vi.fn(),
  }),
}));

const Harness: React.FC<{ initialZoomFactor?: number; onFormZoomChange?: (v: unknown) => void }> = ({
  initialZoomFactor = 1.1,
  onFormZoomChange,
}) => {
  const [form] = Form.useForm();
  return (
    <Form
      form={form}
      initialValues={{
        uiZoomFactor: initialZoomFactor,
        showSplashScreen: true,
      }}
      onValuesChange={(_changed, allValues) => {
        onFormZoomChange?.(allValues.uiZoomFactor);
      }}
    >
      <UserOptionsDisplayTab form={form} sectionTitleStyle={{}} enableDailySummaryDrag={false} />
    </Form>
  );
};

describe('UserOptionsDisplayTab - uiZoomFactor controls', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders 90%, 100%, 110%（默认）, 120% with 110% active by default', async () => {
    const getZoomFactor = vi.fn(async () => 1.1);
    const setZoomFactor = vi.fn(async (factor: number) => factor);
    const onZoomChanged = vi.fn(() => () => {});
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getZoomFactor,
        setZoomFactor,
        onZoomChanged,
      },
    });

    render(<Harness />);

    const btn90 = screen.getByRole('button', { name: '90%' });
    const btn100 = screen.getByRole('button', { name: '100%' });
    const btn110 = screen.getByRole('button', { name: '110%（默认）' });
    const btn120 = screen.getByRole('button', { name: '120%' });

    await waitFor(() => {
      expect(getZoomFactor).toHaveBeenCalledTimes(1);
    });

    expect(btn90).toHaveAttribute('aria-pressed', 'false');
    expect(btn100).toHaveAttribute('aria-pressed', 'false');
    expect(btn110).toHaveAttribute('aria-pressed', 'true');
    expect(btn120).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(btn100);
    expect(setZoomFactor).toHaveBeenCalledWith(1, { silent: true });
    expect(btn100).toHaveAttribute('aria-pressed', 'true');
    expect(btn110).toHaveAttribute('aria-pressed', 'false');
  });

  it('displays non-preset zoom percent from shortcuts and allows one-click reset to 110%', async () => {
    let listener: ((payload: { factor: number; percent: number; silent?: boolean }) => void) | null = null;
    const setZoomFactor = vi.fn(async (factor: number) => factor);
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getZoomFactor: vi.fn(async () => 1.1),
        setZoomFactor,
        onZoomChanged: vi.fn((cb) => {
          listener = cb;
          return () => {
            listener = null;
          };
        }),
      },
    });

    render(<Harness />);

    await waitFor(() => {
      expect(listener).not.toBeNull();
    });

    act(() => {
      listener?.({ factor: 1.3, percent: 130 });
    });

    expect(screen.getByText('当前 130%')).toBeInTheDocument();
    const resetBtn = screen.getByRole('button', { name: '恢复 110%' });
    expect(resetBtn).toBeInTheDocument();

    fireEvent.click(resetBtn);
    expect(setZoomFactor).toHaveBeenCalledWith(1.1, { silent: true });
    expect(screen.queryByText('当前 130%')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '110%（默认）' })).toHaveAttribute('aria-pressed', 'true');
  });
});
