import React from 'react';
import { render } from '@testing-library/react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import LegendPieChart from '../LegendPieChart';

const captured: any = {};

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  PieChart: ({ children, margin }: any) => {
    captured.margin = margin;
    return <div>{children}</div>;
  },
  Pie: (props: any) => {
    captured.pieProps = props;
    return <div />;
  },
  Cell: () => <div />,
  Tooltip: () => <div />,
}));

describe('LegendPieChart', () => {
  beforeEach(() => {
    captured.margin = null;
    captured.pieProps = null;
  });

  it('uses non-zero margins and no slice padding gap', () => {
    render(
      <LegendPieChart
        data={[
          { name: 'A', value: 10 },
          { name: 'B', value: 5 },
        ]}
      />
    );

    expect(captured.margin).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });
    expect(captured.pieProps.paddingAngle).toBe(0);
  });

  it('passes animation settings through to the export pie', () => {
    render(
      <LegendPieChart
        data={[
          { name: 'A', value: 10 },
          { name: 'B', value: 5 },
        ]}
        isAnimationActive={false}
      />
    );

    expect(captured.pieProps.isAnimationActive).toBe(false);
  });
});
