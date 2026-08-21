import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import GreenhouseSegmentedControl from './GreenhouseSegmentedControl';

describe('GreenhouseSegmentedControl disabled support', () => {
  it('blocks option changes and marks all buttons disabled', () => {
    const onChange = vi.fn();

    render(
      <GreenhouseSegmentedControl
        options={[
          { value: 'a', label: '甲' },
          { value: 'b', label: '乙' },
        ]}
        value="a"
        onChange={onChange}
        ariaLabel="测试切换"
        disabled
        testId="disabled-segmented"
      />,
    );

    const root = screen.getByTestId('disabled-segmented');
    const buttons = screen.getAllByRole('tab');

    expect(root).toHaveAttribute('aria-disabled', 'true');
    expect(root).toHaveClass('is-disabled');
    buttons.forEach((button) => {
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('aria-disabled', 'true');
    });

    fireEvent.click(buttons[1]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the selected option active in disabled state', () => {
    render(
      <GreenhouseSegmentedControl
        options={[
          { value: 'a', label: '甲' },
          { value: 'b', label: '乙' },
        ]}
        value="b"
        onChange={() => void 0}
        ariaLabel="测试切换"
        disabled
      />,
    );

    expect(screen.getByRole('tab', { name: '乙' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '乙' })).toHaveClass('is-active');
  });
});
