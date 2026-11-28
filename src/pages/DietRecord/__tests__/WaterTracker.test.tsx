import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import WaterTracker from '../components/WaterTracker';
import waterTrackerSource from '../components/WaterTracker.tsx?raw';
import { getDB } from '../../../services/db';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

const { updateUserSettingsMock } = vi.hoisted(() => ({
  updateUserSettingsMock: vi.fn(async () => ({
    settings: {
      diet: { dailyWaterGoal: 2500 },
    },
  })),
}));

const { addWaterIntakeMock, setWaterGoalMock, softDeleteWaterIntakeMock } = vi.hoisted(() => ({
  addWaterIntakeMock: vi.fn(async () => ({
    intake: {
      intakeId: 'intake-new',
      time: '10:00',
      amount: 200,
      createdAt: '2026-03-01T10:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
      deletedAt: null,
    },
    record: {
      id: 'water:2026-03-01',
      date: '2026-03-01',
      amount: 1200,
      goal: 2000,
      goalUpdatedAt: '2026-03-01T00:00:00.000Z',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
      deletedAt: null,
      intakes: [],
    },
    records: [],
  })),
  setWaterGoalMock: vi.fn(async () => ({
    record: {
      id: 'water:2026-03-01',
      date: '2026-03-01',
      amount: 1000,
      goal: 2500,
      goalUpdatedAt: '2026-03-01T10:00:00.000Z',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
      deletedAt: null,
      intakes: [],
    },
    records: [],
  })),
  softDeleteWaterIntakeMock: vi.fn(async () => ({
    changed: true,
    intake: {
      intakeId: 'intake-1',
      time: '08:00',
      amount: 300,
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T11:00:00.000Z',
      deletedAt: '2026-03-01T11:00:00.000Z',
    },
    record: {
      id: 'water:2026-03-01',
      date: '2026-03-01',
      amount: 700,
      goal: 2000,
      goalUpdatedAt: '2026-03-01T00:00:00.000Z',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T11:00:00.000Z',
      deletedAt: null,
      intakes: [],
    },
    records: [],
  })),
}));

const { messageMock } = vi.hoisted(() => ({
  messageMock: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    destroy: vi.fn(),
  },
}));

vi.mock('antd', async () => {
  const actual = await vi.importActual<typeof import('antd')>('antd');
  const MockSpace = ({
    children,
    ...props
  }: React.HTMLAttributes<HTMLDivElement> & { children?: React.ReactNode }) => (
    <div {...props}>{children}</div>
  );
  MockSpace.Compact = ({
    children,
    ...props
  }: React.HTMLAttributes<HTMLDivElement> & { children?: React.ReactNode }) => (
    <div {...props}>{children}</div>
  );

  const MockButton = ({
    children,
    icon,
    onClick,
    disabled,
    'aria-label': ariaLabel,
    'data-testid': dataTestId,
  }: {
    children?: React.ReactNode;
    icon?: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    'aria-label'?: string;
    'data-testid'?: string;
  }) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      data-testid={dataTestId}
    >
      {icon}
      {children}
    </button>
  );

  const MockModal = ({
    open,
    title,
    children,
    onOk,
    onCancel,
    okText = 'OK',
    cancelText = 'Cancel',
  }: {
    open?: boolean;
    title?: React.ReactNode;
    children?: React.ReactNode;
    onOk?: () => void;
    onCancel?: () => void;
    okText?: React.ReactNode;
    cancelText?: React.ReactNode;
  }) => {
    if (!open) {
      return null;
    }

    return (
      <div role="dialog" aria-modal="true">
        {title ? <div>{title}</div> : null}
        <div>{children}</div>
        <button type="button" onClick={onCancel}>
          {cancelText}
        </button>
        <button type="button" onClick={onOk}>
          {okText}
        </button>
      </div>
    );
  };

  const MockInputNumber = ({
    value,
    onChange,
  }: {
    value?: number | null;
    onChange?: (value: number | null) => void;
  }) => (
    <input
      type="number"
      role="spinbutton"
      value={value ?? ''}
      onChange={(event) => onChange?.(Number(event.target.value))}
    />
  );

  const MockSlider = ({
    value,
    onChange,
    min = 0,
    max = 100,
    step = 1,
  }: {
    value?: number;
    onChange?: (value: number) => void;
    min?: number;
    max?: number;
    step?: number;
  }) => (
    <input
      type="range"
      value={value ?? min}
      min={min}
      max={max}
      step={step}
      onChange={(event) => onChange?.(Number(event.target.value))}
    />
  );

  const MockText = ({
    children,
  }: {
    children?: React.ReactNode;
    strong?: boolean;
    delete?: boolean;
    type?: string;
    style?: React.CSSProperties;
  }) => (
    <span>{children}</span>
  );

  return {
    ...actual,
    Button: MockButton,
    Card: ({
      children,
      className,
      variant: _variant,
      styles: _styles,
      ...props
    }: React.HTMLAttributes<HTMLDivElement> & {
      children?: React.ReactNode;
      variant?: string;
      styles?: unknown;
    }) => (
      <div className={className} {...props}>{children}</div>
    ),
    Col: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    InputNumber: MockInputNumber,
    Modal: MockModal,
    Progress: ({
      percent,
      format,
    }: {
      percent?: number;
      format?: (percent?: number) => React.ReactNode;
    }) => (
      <div data-testid="mock-water-progress" data-percent={percent ?? 0}>
        {format ? format(percent) : `${percent ?? 0}%`}
      </div>
    ),
    Row: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Slider: MockSlider,
    Space: MockSpace,
    Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Typography: {
      ...actual.Typography,
      Text: MockText,
    },
    message: messageMock,
    theme: {
      ...actual.theme,
      useToken: () => ({
        token: {
          colorText: '#111827',
          colorTextSecondary: '#6b7280',
          colorInfo: '#1677ff',
          colorInfoActive: '#0958d9',
          colorBorderSecondary: '#d1d5db',
        },
      }),
    },
  };
});

vi.mock('../../../commands/settings', () => ({
  updateUserSettings: updateUserSettingsMock,
}));

vi.mock('../../../commands/wellness', () => ({
  addWaterIntake: addWaterIntakeMock,
  setWaterGoal: setWaterGoalMock,
  softDeleteWaterIntake: softDeleteWaterIntakeMock,
}));

// Mock DB
vi.mock('../../../services/db', () => ({
  getDB: vi.fn(),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

describe('WaterTracker', () => {
  const mockDate = '2026-03-01';
  const mockWaterRecord = {
    id: 'water:2026-03-01',
    date: mockDate,
    amount: 1000,
    goal: 2000,
    goalUpdatedAt: '2026-03-01T00:00:00.000Z',
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T10:00:00.000Z',
    deletedAt: null,
    intakes: [
      {
        intakeId: 'intake-1',
        time: '08:00',
        amount: 300,
        createdAt: '2026-03-01T08:00:00.000Z',
        updatedAt: '2026-03-01T08:00:00.000Z',
        deletedAt: null,
      },
      {
        intakeId: 'intake-2',
        time: '10:00',
        amount: 700,
        createdAt: '2026-03-01T10:00:00.000Z',
        updatedAt: '2026-03-01T10:00:00.000Z',
        deletedAt: null,
      },
    ],
  };

  beforeEach(() => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      waterRecords: [{ ...mockWaterRecord }],
      settings: {}
    });
  });

  const flushUiUpdates = async () => {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  afterEach(async () => {
    await flushUiUpdates();
    vi.clearAllMocks();
  });

  const renderWaterTracker = async () => {
    await act(async () => {
      render(<WaterTracker date={mockDate} />);
    });
    await flushUiUpdates();
  };

  it('renders correctly with initial data', async () => {
    await renderWaterTracker();
    
    await waitFor(() => {
      expect(screen.getByText('饮水追踪')).toBeInTheDocument();
      expect(screen.getByText('1000 / 2000 ml')).toBeInTheDocument();
      expect(screen.getByText('08:00')).toBeInTheDocument();
      expect(screen.getByText('300 ml')).toBeInTheDocument();
    });
    expect(screen.getByTestId('water-intake-scroll')).toHaveClass('transient-scrollbars');
    expect(screen.getByTestId('water-intake-scroll')).toHaveAttribute('data-record-count', '2');
  });

  it('keeps many water intake rows inside the card scroll area', async () => {
    const manyIntakes = Array.from({ length: 9 }, (_, index) => ({
      intakeId: `intake-many-${index + 1}`,
      time: `${String(8 + index).padStart(2, '0')}:00`,
      amount: 200,
      createdAt: `2026-03-01T${String(8 + index).padStart(2, '0')}:00:00.000Z`,
      updatedAt: `2026-03-01T${String(8 + index).padStart(2, '0')}:00:00.000Z`,
      deletedAt: null,
    }));
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      waterRecords: [
        {
          ...mockWaterRecord,
          amount: 1800,
          intakes: manyIntakes,
        },
      ],
      settings: {},
    });

    await renderWaterTracker();

    const intakeScroll = await screen.findByTestId('water-intake-scroll');
    await waitFor(() => {
      expect(intakeScroll).toHaveAttribute('data-record-count', '9');
    });
    expect(intakeScroll).toHaveClass('water-tracker-card__intake-scroll');
    expect(intakeScroll).toHaveClass('transient-scrollbars');
    expect(intakeScroll.querySelectorAll('[data-testid^="water-intake-delete-"]')).toHaveLength(9);
    expect(document.querySelector('.water-tracker-card')).toContainElement(intakeScroll);
  });

  it('adds 200ml water when cup button is clicked', async () => {
    await renderWaterTracker();
    
    await waitFor(() => screen.getByText('1000 / 2000 ml'));
    
    await act(async () => {
      fireEvent.click(screen.getByLabelText('add-water-200'));
    });
    
    await waitFor(() => {
      expect(addWaterIntakeMock).toHaveBeenCalledWith(
        {
          date: mockDate,
          amount: 200,
          time: expect.any(String),
        },
        {
          defaultGoal: 2000,
        },
      );
    });
    await waitFor(() => {
      expect(screen.getByText('1200 / 2000 ml')).toBeInTheDocument();
    });
  });

  it('adds 500ml water when bottle button is clicked', async () => {
    await renderWaterTracker();
    
    await waitFor(() => screen.getByText('1000 / 2000 ml'));
    
    await act(async () => {
      fireEvent.click(screen.getByLabelText('add-water-500'));
    });
    
    await waitFor(() => {
      expect(addWaterIntakeMock).toHaveBeenCalledWith(
        {
          date: mockDate,
          amount: 500,
          time: expect.any(String),
        },
        {
          defaultGoal: 2000,
        },
      );
    });
    await waitFor(() => {
      expect(screen.getByText('1200 / 2000 ml')).toBeInTheDocument();
    });
  });

  it('persists daily water goal through settings command', async () => {
    await renderWaterTracker();

    await waitFor(() => screen.getByText('1000 / 2000 ml'));

    await act(async () => {
      fireEvent.click(screen.getByTestId('water-goal-settings'));
    });

    const goalShell = await screen.findByTestId('water-goal-paper-modal');
    expect(goalShell).toBeInTheDocument();
    const goalInput = await screen.findByRole('spinbutton');
    await act(async () => {
      fireEvent.change(goalInput, { target: { value: '2500' } });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    });

    await waitFor(() => {
      expect(updateUserSettingsMock).toHaveBeenCalledWith({
        diet: {
          dailyWaterGoal: 2500,
        },
      });
    });

    expect(setWaterGoalMock).toHaveBeenCalledWith(
      {
        date: mockDate,
        goal: 2500,
      },
      {
        defaultGoal: 2500,
      },
    );
  });

  it('treats a deleted daily water record as no active record', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      waterRecords: [
        {
          ...mockWaterRecord,
          id: 'water:2026-03-01',
          deletedAt: '2026-03-01T11:00:00.000Z',
        },
      ],
      settings: {
        diet: { dailyWaterGoal: 2100 },
      },
    });

    await renderWaterTracker();

    await waitFor(() => {
      expect(screen.getByText('0 / 2100 ml')).toBeInTheDocument();
    });
  });

  it('deletes a single intake through wellness command', async () => {
    await renderWaterTracker();

    await waitFor(() => {
      expect(screen.getByText('08:00')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('water-intake-delete-intake-1'));
    });

    await waitFor(() => {
      expect(softDeleteWaterIntakeMock).toHaveBeenCalledWith({
        date: mockDate,
        intakeId: 'intake-1',
      });
    });
    await waitFor(() => {
      expect(screen.getByText('今天还没有记录饮水，先喝第一口吧。')).toBeInTheDocument();
    });
  });

  it('shows the true over-goal water percent while keeping the visual ring capped', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      waterRecords: [
        {
          ...mockWaterRecord,
          amount: 4000,
          goal: 2000,
          intakes: [
            {
              intakeId: 'intake-over-goal',
              time: '12:00',
              amount: 4000,
              createdAt: '2026-03-01T12:00:00.000Z',
              updatedAt: '2026-03-01T12:00:00.000Z',
              deletedAt: null,
            },
          ],
        },
      ],
      settings: {},
    });

    await renderWaterTracker();

    await waitFor(() => {
      expect(screen.getByText('饮水追踪')).toBeInTheDocument();
    });

    expect(screen.getByTestId('mock-water-progress')).toHaveAttribute('data-percent', '100');
    expect(screen.getByTestId('mock-water-progress')).toHaveTextContent('200%');
    expect(screen.getByText('4000 / 2000 ml')).toBeInTheDocument();
    expect(document.querySelector('.water-tracker-card')).toHaveAttribute('data-water-percent-raw', '200');
    expect(document.querySelector('.water-tracker-card')).toHaveClass('water-tracker-card--over-goal');
    expect(document.querySelector('[data-asset-name="ms1ylwks-mjh0q0p.png"]')).toBeNull();
    expect(document.querySelector('.water-tracker-card__progress-backdrop')).toBeNull();
  });

  it('keeps a stable water card shell before hydration finishes', async () => {
    let resolveDb: (value: unknown) => void = () => undefined;
    (getDB as unknown as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDb = resolve;
      }),
    );

    await act(async () => {
      render(<WaterTracker date="2026-03-02" />);
    });

    expect(document.querySelector('.water-tracker-card')).toHaveAttribute('data-water-hydrated', 'false');
    expect(screen.getByText('正在同步饮水记录...')).toBeInTheDocument();
    const paperWaterEmpty = document.querySelector('.water-tracker-card__empty-prop') as HTMLElement | null;
    expect(paperWaterEmpty).not.toBeNull();
    expect(paperWaterEmpty?.querySelector('svg')).not.toBeNull();
    expect(document.querySelector('.water-tracker-card')).toContainElement(paperWaterEmpty);
    expect(
      document.querySelector('img[data-generated-ui-asset-name="prop-health-water-empty-bottle"]'),
    ).toBeNull();

    await act(async () => {
      resolveDb({
        waterRecords: [],
        settings: {
          diet: { dailyWaterGoal: 2200 },
        },
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(document.querySelector('.water-tracker-card')).toHaveAttribute('data-water-hydrated', 'true');
      expect(screen.getByText('0 / 2200 ml')).toBeInTheDocument();
    });
  });

  it('does not render the old fixed brush backdrop inside the progress ring', async () => {
    await renderWaterTracker();

    await waitFor(() => {
      expect(screen.getByText('饮水追踪')).toBeInTheDocument();
    });

    const ring = document.querySelector('.water-tracker-card__ring');

    expect(ring).not.toBeNull();
    expect(document.querySelector('[data-asset-name="ms1ylwks-mjh0q0p.png"]')).toBeNull();
    expect(ring?.querySelector('.water-tracker-card__progress-backdrop')).toBeNull();
  });

  it('uses the paper water card contract without greenhouse textures or assets', () => {
    expect(waterTrackerSource).toContain('health-diet-water-card');
    expect(waterTrackerSource).toContain('PaperModal');
    expect(waterTrackerSource).not.toContain('generated-health');
    // 负向守卫：确认已删除的温室素材引用不再出现。
    expect(waterTrackerSource).not.toContain('figmaGreenhouse');
    expect(waterTrackerSource).not.toContain('backdropFilter');
    expect(waterTrackerSource).not.toContain('GeneratedUiAsset');
  });
});
