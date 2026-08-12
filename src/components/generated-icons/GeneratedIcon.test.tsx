import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import { GeneratedIcon } from './GeneratedIcon';
import { IconLabel } from './IconLabel';

describe('GeneratedIcon', () => {
  it('renders an accessible image when used as meaningful content', () => {
    render(<GeneratedIcon name="task-status-todo" label="待办" />);

    const image = screen.getByRole('img', { name: '待办' });
    expect(image).toHaveAttribute('src', expect.stringContaining('task-status-todo'));
  });

  it('hides decorative images from the accessibility tree', () => {
    render(<GeneratedIcon name="task-status-todo" label="待办" decorative />);

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    const image = document.querySelector('img');
    expect(image).toHaveAttribute('alt', '');
    expect(image).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('IconLabel', () => {
  it('renders a decorative icon with readable text', () => {
    render(<IconLabel name="task-status-todo" label="待办" />);

    expect(screen.getByText('待办')).toBeInTheDocument();
    const image = document.querySelector('img');
    expect(image).toHaveAttribute('src', expect.stringContaining('task-status-todo'));
    expect(image).toHaveAttribute('alt', '');
  });
});
