import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import { GeneratedEmptyState } from './GeneratedEmptyState';
import { GeneratedUiAsset } from './GeneratedUiAsset';

describe('GeneratedUiAsset', () => {
  it('renders an accessible generated UI asset when meaningful', () => {
    render(<GeneratedUiAsset name="prop-task-empty-seedling-tray" label="任务空状态" />);

    const image = screen.getByRole('img', { name: '任务空状态' });
    expect(image).toHaveAttribute('src', expect.stringContaining('prop-task-empty-seedling-tray'));
    expect(image).toHaveAttribute('data-generated-ui-asset-name', 'prop-task-empty-seedling-tray');
  });

  it('hides decorative generated UI assets from the accessibility tree', () => {
    render(<GeneratedUiAsset name="prop-task-empty-seedling-tray" label="任务空状态" decorative />);

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    const image = document.querySelector('img');
    expect(image).toHaveAttribute('alt', '');
    expect(image).toHaveAttribute('aria-hidden', 'true');
  });

  it('can render generated texture assets for CSS-driven pilots when requested', () => {
    render(<GeneratedUiAsset name="texture-health-paper-fiber-warm" label="纸张纤维材质" decorative />);

    const image = document.querySelector('img');
    expect(image).toHaveAttribute('src', expect.stringContaining('texture-health-paper-fiber-warm'));
    expect(image).toHaveAttribute('data-generated-ui-asset-name', 'texture-health-paper-fiber-warm');
  });
});

describe('GeneratedEmptyState', () => {
  it('keeps empty-state text rendered by React instead of baking it into the image', () => {
    render(
      <GeneratedEmptyState
        assetName="prop-task-progress-empty-board"
        description="暂无项目型任务或进度记录"
        density="compact"
      />,
    );

    expect(screen.getByText('暂无项目型任务或进度记录')).toBeInTheDocument();
    expect(document.querySelector('.generated-empty-state--compact')).toBeInTheDocument();
    expect(document.querySelector('img')).toHaveAttribute('src', expect.stringContaining('prop-task-progress-empty-board'));
  });
});
