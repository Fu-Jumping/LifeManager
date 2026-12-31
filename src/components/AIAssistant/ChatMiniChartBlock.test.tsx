import type { ReactNode } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentMiniChartSpec } from '../../types/aiWorkbench';

const captured = {
  lineChartProps: [] as Record<string, unknown>[],
  barChartProps: [] as Record<string, unknown>[],
  lineProps: [] as Record<string, unknown>[],
  barProps: [] as Record<string, unknown>[],
  xAxisProps: [] as Record<string, unknown>[],
  yAxisProps: [] as Record<string, unknown>[],
  legendCount: 0,
  legendProps: [] as Record<string, unknown>[],
  tooltipCount: 0,
  tooltipProps: [] as Record<string, unknown>[],
  gridCount: 0,
};

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children?: ReactNode }) => (
    <div data-testid="recharts-responsive">{children}</div>
  ),
  LineChart: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
    captured.lineChartProps.push(props);
    return <div data-testid="recharts-line-chart">{children}</div>;
  },
  BarChart: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
    captured.barChartProps.push(props);
    return <div data-testid="recharts-bar-chart">{children}</div>;
  },
  Line: (props: Record<string, unknown>) => {
    captured.lineProps.push(props);
    return <div data-testid="recharts-line" />;
  },
  Bar: (props: Record<string, unknown>) => {
    captured.barProps.push(props);
    return <div data-testid="recharts-bar" />;
  },
  XAxis: (props: Record<string, unknown>) => {
    captured.xAxisProps.push(props);
    return <div />;
  },
  YAxis: (props: Record<string, unknown>) => {
    captured.yAxisProps.push(props);
    return <div />;
  },
  CartesianGrid: () => {
    captured.gridCount += 1;
    return <div />;
  },
  Tooltip: (props: Record<string, unknown>) => {
    captured.tooltipCount += 1;
    captured.tooltipProps.push(props);
    return <div />;
  },
  Legend: (props: Record<string, unknown>) => {
    captured.legendCount += 1;
    captured.legendProps.push(props);
    return <div />;
  },
}));

import { ChatMiniChartBlock, parseAgentMiniChartSpec } from './ChatMiniChartBlock';

describe('parseAgentMiniChartSpec', () => {
  it('parses a valid line chart specification with optional metadata', () => {
    const raw = JSON.stringify({
      title: '最近 7 天专注与睡眠',
      subtitle: '按天聚合',
      kind: 'line',
      xKey: 'date',
      sampleDays: 7,
      series: [
        { key: 'focus', label: '专注时长', color: '#2A8851', unit: '分钟' },
        { key: 'sleep', label: '睡眠时长', unit: '小时' },
      ],
      data: [
        { date: '05-01', focus: 120, sleep: 7.5 },
        { date: '05-02', focus: 90, sleep: null },
      ],
    });

    const spec = parseAgentMiniChartSpec(raw);
    expect(spec).toEqual({
      title: '最近 7 天专注与睡眠',
      subtitle: '按天聚合',
      kind: 'line',
      xKey: 'date',
      sampleDays: 7,
      series: [
        { key: 'focus', label: '专注时长', color: '#2A8851', unit: '分钟' },
        { key: 'sleep', label: '睡眠时长', unit: '小时' },
      ],
      data: [
        { date: '05-01', focus: 120, sleep: 7.5 },
        { date: '05-02', focus: 90, sleep: null },
      ],
    });
  });

  it('allows valid spec with an empty data array', () => {
    const spec = parseAgentMiniChartSpec(
      JSON.stringify({
        title: '空趋势',
        kind: 'bar',
        xKey: 'day',
        series: [{ key: 'count', label: '次数' }],
        data: [],
      }),
    );

    expect(spec).toEqual({
      title: '空趋势',
      kind: 'bar',
      xKey: 'day',
      series: [{ key: 'count', label: '次数' }],
      data: [],
    });
  });

  it('rejects malformed JSON and invalid schemas safely', () => {
    expect(parseAgentMiniChartSpec('{not-json')).toBeNull();
    expect(parseAgentMiniChartSpec('[]')).toBeNull();
    expect(parseAgentMiniChartSpec('null')).toBeNull();
    expect(
      parseAgentMiniChartSpec(
        JSON.stringify({
          title: '',
          kind: 'line',
          xKey: 'day',
          series: [{ key: 'a', label: 'A' }],
          data: [],
        }),
      ),
    ).toBeNull();
    expect(
      parseAgentMiniChartSpec(
        JSON.stringify({
          title: '饼图',
          kind: 'pie',
          xKey: 'day',
          series: [{ key: 'a', label: 'A' }],
          data: [],
        }),
      ),
    ).toBeNull();
    expect(
      parseAgentMiniChartSpec(
        JSON.stringify({
          title: '无系列',
          kind: 'bar',
          xKey: 'day',
          series: [],
          data: [],
        }),
      ),
    ).toBeNull();
    expect(
      parseAgentMiniChartSpec(
        JSON.stringify({
          title: '坏数据行',
          kind: 'line',
          xKey: 'day',
          series: [{ key: 'a', label: 'A' }],
          data: [{ day: '周一', a: { nested: true } }],
        }),
      ),
    ).toBeNull();
    expect(
      parseAgentMiniChartSpec(
        JSON.stringify({
          title: '坏天数',
          kind: 'line',
          xKey: 'day',
          sampleDays: -1,
          series: [{ key: 'a', label: 'A' }],
          data: [],
        }),
      ),
    ).toBeNull();
  });

  it('rejects duplicate series keys and non-numeric strings at series keys', () => {
    expect(
      parseAgentMiniChartSpec(
        JSON.stringify({
          title: '重复系列键',
          kind: 'line',
          xKey: 'day',
          series: [
            { key: 'focus', label: '专注一' },
            { key: 'focus', label: '专注二' },
          ],
          data: [{ day: '周一', focus: 60 }],
        }),
      ),
    ).toBeNull();

    expect(
      parseAgentMiniChartSpec(
        JSON.stringify({
          title: '字符串数值',
          kind: 'bar',
          xKey: 'day',
          series: [{ key: 'sleep', label: '睡眠' }],
          data: [{ day: '周一', sleep: '7.5h' }],
        }),
      ),
    ).toBeNull();

    expect(
      parseAgentMiniChartSpec(
        JSON.stringify({
          title: 'N/A 字符串',
          kind: 'line',
          xKey: 'day',
          series: [{ key: 'sleep', label: '睡眠' }],
          data: [{ day: '周一', sleep: 'N/A' }],
        }),
      ),
    ).toBeNull();

    // 系列键为 null 或省略仍合法，并由组件走空态兜底。
    expect(
      parseAgentMiniChartSpec(
        JSON.stringify({
          title: '全空数值',
          kind: 'line',
          xKey: 'day',
          series: [{ key: 'sleep', label: '睡眠' }],
          data: [{ day: '周一', sleep: null }, { day: '周二' }],
        }),
      ),
    ).not.toBeNull();
  });
});

describe('ChatMiniChartBlock', () => {
  beforeEach(() => {
    captured.lineChartProps = [];
    captured.barChartProps = [];
    captured.lineProps = [];
    captured.barProps = [];
    captured.xAxisProps = [];
    captured.yAxisProps = [];
    captured.legendCount = 0;
    captured.legendProps = [];
    captured.tooltipCount = 0;
    captured.tooltipProps = [];
    captured.gridCount = 0;
  });

  it('renders a line chart with header, subtitle, sampleDays badge, and series', () => {
    const spec: AgentMiniChartSpec = {
      title: '专注效率趋势',
      subtitle: '近一周每日专注分钟数',
      kind: 'line',
      xKey: 'day',
      sampleDays: 7,
      series: [
        { key: 'focus', label: '专注', color: '#2A8851', unit: '分钟' },
        { key: 'target', label: '目标' },
      ],
      data: [
        { day: '周一', focus: 90, target: 120 },
        { day: '周二', focus: 135, target: 120 },
      ],
    };

    render(<ChatMiniChartBlock spec={spec} />);

    const figure = screen.getByRole('figure', { name: '专注效率趋势' });
    expect(figure).toHaveClass('aiwb-minichart');
    expect(screen.getByText('近一周每日专注分钟数')).toBeInTheDocument();
    expect(screen.getByText('样本 7 天')).toBeInTheDocument();
    expect(screen.getByTestId('recharts-line-chart')).toBeInTheDocument();
    expect(captured.lineProps).toHaveLength(2);
    expect(captured.lineProps[0]).toMatchObject({
      dataKey: 'focus',
      name: '专注 (分钟)',
      stroke: '#2A8851',
    });
    expect(captured.xAxisProps[0]).toMatchObject({ dataKey: 'day' });
    expect(captured.gridCount).toBe(1);
    expect(captured.tooltipCount).toBe(1);
    expect(captured.legendCount).toBe(1);
    expect(captured.tooltipProps[0]).toMatchObject({
      cursor: expect.objectContaining({ strokeDasharray: '3 3' }),
      labelStyle: expect.objectContaining({ marginBottom: 4 }),
    });
    expect(captured.legendProps[0]).toMatchObject({
      wrapperStyle: expect.objectContaining({ fontSize: 12 }),
    });
  });

  it('renders a bar chart without optional subtitle or sampleDays badge when omitted', () => {
    const spec: AgentMiniChartSpec = {
      title: '饮水分布',
      kind: 'bar',
      xKey: 'day',
      series: [{ key: 'ml', label: '饮水量', unit: 'ml' }],
      data: [{ day: '今天', ml: 1800 }],
    };

    const { container } = render(<ChatMiniChartBlock spec={spec} />);

    expect(screen.getByRole('figure', { name: '饮水分布' })).toBeInTheDocument();
    expect(container.querySelector('.aiwb-minichart__subtitle')).toBeNull();
    expect(container.querySelector('.aiwb-minichart__badge')).toBeNull();
    expect(screen.getByTestId('recharts-bar-chart')).toBeInTheDocument();
    expect(captured.barProps).toHaveLength(1);
    expect(captured.barProps[0]).toMatchObject({
      dataKey: 'ml',
      name: '饮水量 (ml)',
    });
    expect(captured.tooltipProps[0]).toMatchObject({
      cursor: { fill: 'var(--lm-paper-fill, rgba(27, 28, 26, 0.06))' },
    });
  });

  it('renders a clean empty-state note when data is empty', () => {
    const spec: AgentMiniChartSpec = {
      title: '空数据图',
      kind: 'line',
      xKey: 'day',
      sampleDays: 0,
      series: [{ key: 'value', label: '数值' }],
      data: [],
    };

    render(<ChatMiniChartBlock spec={spec} />);

    expect(screen.getByRole('status')).toHaveTextContent('暂无可视化数据');
    expect(screen.queryByTestId('recharts-responsive')).toBeNull();
    expect(screen.getByText('样本 0 天')).toBeInTheDocument();
  });

  it('renders a clean empty-state note when no series key has any finite numeric value', () => {
    const spec: AgentMiniChartSpec = {
      title: '全空数据图',
      kind: 'bar',
      xKey: 'day',
      series: [
        { key: 'focus', label: '专注' },
        { key: 'sleep', label: '睡眠' },
      ],
      data: [
        { day: '周一', focus: null, sleep: null },
        { day: '周二', focus: null },
      ],
    };

    render(<ChatMiniChartBlock spec={spec} />);

    expect(screen.getByRole('status')).toHaveTextContent('暂无可视化数据');
    expect(screen.queryByTestId('recharts-responsive')).toBeNull();
  });

  it('rejects specs exceeding series/point limits or colliding xKey with series keys (T14-06)', () => {
    const tooManySeries = Array.from({ length: 13 }, (_, idx) => ({
      key: `s${idx}`,
      label: `系列${idx}`,
    }));
    expect(parseAgentMiniChartSpec(JSON.stringify({
      title: '超限系列',
      kind: 'line',
      xKey: 'day',
      series: tooManySeries,
      data: [{ day: '01', s0: 1 }],
    }))).toBeNull();

    const tooManyPoints = Array.from({ length: 501 }, (_, idx) => ({
      day: `d${idx}`,
      focus: idx,
    }));
    expect(parseAgentMiniChartSpec(JSON.stringify({
      title: '超限点数',
      kind: 'line',
      xKey: 'day',
      series: [{ key: 'focus', label: '专注' }],
      data: tooManyPoints,
    }))).toBeNull();

    expect(parseAgentMiniChartSpec(JSON.stringify({
      title: '字段冲突',
      kind: 'bar',
      xKey: 'day',
      series: [{ key: 'day', label: '同键冲突' }],
      data: [{ day: '01' }],
    }))).toBeNull();
  });

  it('re-checks visibility and mounts chart when ancestor removes aria-hidden without resizing (AI-192)', async () => {
    const wrapper = document.createElement('div');
    wrapper.setAttribute('aria-hidden', 'true');
    document.body.appendChild(wrapper);

    const spec: AgentMiniChartSpec = {
      title: '恢复可见图表',
      kind: 'bar',
      xKey: 'day',
      series: [{ key: 'ml', label: '饮水' }],
      data: [{ day: '周一', ml: 1500 }],
    };

    try {
      const { unmount } = render(<ChatMiniChartBlock spec={spec} />, { container: wrapper });
      expect(screen.queryByTestId('recharts-responsive')).toBeNull();

      act(() => {
        wrapper.removeAttribute('aria-hidden');
      });
      await waitFor(() => {
        expect(screen.getByTestId('recharts-responsive')).toBeInTheDocument();
      });

      unmount();
    } finally {
      wrapper.remove();
    }
  });

  it('rejects Object.prototype keys in parseAgentMiniChartSpec and guards malformed spec inside SectionErrorBoundary', () => {
    expect(
      parseAgentMiniChartSpec(JSON.stringify({
        title: '原型键拦截',
        kind: 'bar',
        xKey: 'toLocaleString',
        series: [{ key: 'hasOwnProperty', label: 'V' }],
        data: [{ toLocaleString: 'Mon', hasOwnProperty: 10 }],
      })),
    ).toBeNull();

    const malformed = {
      title: '缺损图表',
      kind: 'bar',
      xKey: 'day',
      series: undefined,
      data: undefined,
    } as unknown as AgentMiniChartSpec;
    expect(() => render(<ChatMiniChartBlock spec={malformed} />)).not.toThrow();
    expect(screen.getByRole('status')).toHaveTextContent('暂无可视化数据');
  });
});
