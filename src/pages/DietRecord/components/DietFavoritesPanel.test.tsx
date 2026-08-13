import React from 'react';
import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DietFavorite } from '../../../types';
import DietFavoritesPanel from './DietFavoritesPanel';

const {
  getDBMock,
  markDietFavoriteUsedMock,
  softDeleteDietFavoriteMock,
} = vi.hoisted(() => ({
  getDBMock: vi.fn(),
  markDietFavoriteUsedMock: vi.fn(async () => ({ changed: true })),
  softDeleteDietFavoriteMock: vi.fn(async () => ({ changed: true })),
}));

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('../../../commands/wellness', () => ({
  markDietFavoriteUsed: markDietFavoriteUsedMock,
  softDeleteDietFavorite: softDeleteDietFavoriteMock,
  saveDietFavorite: vi.fn(),
}));

describe('DietFavoritesPanel', () => {
  const favorite: DietFavorite = {
    id: 'favorite-1',
    name: '鸡胸肉沙拉',
    icons: ['FaLeaf'],
    tags: ['healthy', 'homemade'],
    feeling: 'light',
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    deletedAt: null,
    lastUsedAt: '2026-03-02T08:00:00.000Z',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    getDBMock.mockResolvedValue({
      dietFavorites: [favorite],
    });
  });

  it('renders favorites and applies one into the quick-entry flow', async () => {
    const onApplyFavorite = vi.fn();

    render(
      <App>
        <DietFavoritesPanel onApplyFavorite={onApplyFavorite} />
      </App>,
    );

    expect(await screen.findByText('鸡胸肉沙拉')).toBeInTheDocument();
    expect(screen.getByText('最近用过')).toBeInTheDocument();
    expect(screen.getByTestId('diet-favorites-panel-title')).toHaveClass(
      'diet-favorites-panel-card__title',
    );
    expect(screen.queryByText('长期复用')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /填\s*入/ }));

    expect(onApplyFavorite).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'favorite-1',
        name: '鸡胸肉沙拉',
      }),
    );
    await waitFor(() => {
      expect(markDietFavoriteUsedMock).toHaveBeenCalledWith('favorite-1');
    });
  });

  it('soft deletes a favorite from the panel actions', async () => {
    render(
      <App>
        <DietFavoritesPanel onApplyFavorite={vi.fn()} />
      </App>,
    );

    await screen.findByText('鸡胸肉沙拉');

    fireEvent.click(screen.getByRole('button', { name: '删除常吃' }));

    await waitFor(() => {
      expect(softDeleteDietFavoriteMock).toHaveBeenCalledWith('favorite-1');
    });
  });
});
