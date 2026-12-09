import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import TaskEmptyState from './TaskEmptyState';

describe('TaskEmptyState', () => {
  it('renders the create-task button as a pill button', () => {
    render(<TaskEmptyState onAction={vi.fn()} />);

    const button = screen.getByRole('button', { name: /新建任务/ });

    expect(button.className).toContain('lm-ds-btn--rounded');
  });
});
