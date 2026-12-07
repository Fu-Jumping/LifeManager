import React from 'react';
import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';
import type { DietFavorite, DietRecord } from '../../../types';
import DietQuickEntryCard from './DietQuickEntryCard';
import { HealthToastProvider } from '../../HealthRecord/components/HealthToast';

const {
  saveDietRecordMock,
  saveDietFavoriteMock,
  authorizedMediaUrlMock,
  getDBMock,
} = vi.hoisted(() => ({
  saveDietRecordMock: vi.fn(async (record: DietRecord) => ({
    record,
    records: [record],
    created: true,
  })),
  saveDietFavoriteMock: vi.fn(async (favorite: DietFavorite) => ({
    record: favorite,
    records: [favorite],
    created: true,
  })),
  authorizedMediaUrlMock: vi.fn(() => undefined),
  getDBMock: vi.fn(async () => ({ dietFavorites: [] })),
}));

vi.mock('../../../commands/wellness', () => ({
  saveDietRecord: saveDietRecordMock,
  saveDietFavorite: saveDietFavoriteMock,
}));

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('../../../services/mediaAuthorization', () => ({
  useAuthorizedLocalMediaUrl: authorizedMediaUrlMock,
}));

const renderCard = (props: Partial<React.ComponentProps<typeof DietQuickEntryCard>> = {}) => render(
  <App>
    <HealthToastProvider>
      <DietQuickEntryCard date="2026-03-01" {...props} />
    </HealthToastProvider>
  </App>,
);

describe('DietQuickEntryCard（原型 composer 录入条）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps editing data loading and submits updates through saveDietRecord after persistence', async () => {
    const onSaved = vi.fn();
    const editingRecord: DietRecord = {
      id: 'diet-1',
      date: '2026-03-01',
      time: '12:30',
      type: 'lunch',
      name: '旧午餐',
      icons: ['FaBowlRice'],
      tags: ['canteen'],
      feeling: 'perfect',
      cost: 18,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };

    renderCard({ editingRecord, onSaved });

    const nameInput = await screen.findByDisplayValue('旧午餐');
    expect(nameInput).toHaveClass('composer-input');

    // 展开区收纳全部字段（决策 H-7）
    expect(screen.getByTestId('diet-type-chip-lunch')).toHaveClass('is-on');
    expect(screen.getByText('餐后感受')).toBeInTheDocument();
    expect(screen.getByText('标签')).toBeInTheDocument();
    expect(screen.getByText('花费')).toBeInTheDocument();
    expect(screen.getByText('餐盘 / 可视化食物')).toBeInTheDocument();
    expect(screen.getByText('照片')).toBeInTheDocument();
    expect(screen.getByTestId('diet-submit-btn')).toHaveTextContent('保存修改');
    expect(screen.getByText('取消编辑')).toBeInTheDocument();
    expect(screen.getByText('编辑中')).toBeInTheDocument();

    fireEvent.change(nameInput, { target: { value: '新午餐' } });
    fireEvent.click(screen.getByTestId('diet-submit-btn'));

    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'diet-1',
          date: '2026-03-01',
          time: '12:30',
          type: 'lunch',
          name: '新午餐',
          tags: ['canteen'],
          cost: 18,
        }),
      );
    });

    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'diet-1', name: '新午餐' }),
    );
    // 保存成功反馈走页内 toast（真实持久化成功之后）
    expect(screen.getByTestId('health-toast')).toHaveTextContent('已更新这条饮食记录');
  });

  it('fills the form from an active favorite, quick-submits by Enter, and saves a new record', async () => {
    const onSaved = vi.fn();
    const activeFavorite: DietFavorite = {
      id: 'favorite-1',
      name: '鸡胸肉沙拉',
      icons: ['FaLeaf'],
      tags: ['healthy', 'homemade'],
      feeling: 'light',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
      lastUsedAt: null,
    };

    renderCard({ activeFavorite, onSaved });

    expect(await screen.findByDisplayValue('鸡胸肉沙拉')).toBeInTheDocument();
    expect(screen.getByText('来自常吃')).toBeInTheDocument();
    expect(screen.getByTestId('diet-feeling-chip-light')).toHaveClass('is-on');

    // Enter 快速提交（原型 composer-input 行为）
    const nameInput = screen.getByDisplayValue('鸡胸肉沙拉');
    fireEvent.keyDown(nameInput, { key: 'Enter' });

    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          date: '2026-03-01',
          name: '鸡胸肉沙拉',
          tags: ['healthy', 'homemade'],
          feeling: 'light',
          icons: ['FaLeaf'],
        }),
      );
    });

    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('health-toast').textContent).toMatch(/已记入/);
  });

  it('saves the current form as a favorite from the composer detail row', async () => {
    renderCard();

    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), {
      target: { value: '常吃燕麦酸奶' },
    });

    fireEvent.click(screen.getByTestId('diet-save-fav'));

    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledWith(
        expect.objectContaining({
          name: '常吃燕麦酸奶',
          icons: [],
          tags: [],
        }),
      );
    });
  });

  it('keeps the composer shell contract: single row, detail region, fav trigger, and quick actions', () => {
    renderCard();

    const composer = screen.getByTestId('diet-quick-entry-card');
    expect(composer).toHaveClass('diet-composer');
    expect(composer.querySelector('.composer-row')).not.toBeNull();
    expect(composer.querySelector('.composer-detail')).not.toBeNull();
    expect(screen.getByTestId('fav-manage-trigger')).toHaveTextContent('常吃 (0)');
    expect(screen.getByTestId('diet-submit-btn')).toHaveTextContent('记入饮食');
    expect(screen.getByText('☆ 存为常吃')).toBeInTheDocument();
    expect(screen.getByText(/清\s*空/)).toBeInTheDocument();

    // 无内容时 composer 收起（原型默认收起态）
    expect(composer).not.toHaveClass('is-open');
  });

  it('maps meal chips to their default times', async () => {
    renderCard();

    fireEvent.click(await screen.findByTestId('diet-type-chip-breakfast'));
    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '早餐套餐' } });
    fireEvent.click(screen.getByTestId('diet-submit-btn'));

    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'breakfast', time: '08:00' }),
      );
    });
  });

  it('expands the icon picker inside the composer detail with a transient scrollbar', () => {
    renderCard();

    fireEvent.click(screen.getByTestId('diet-icon-picker-toggle'));

    expect(screen.getByTestId('diet-icon-picker-scroll-container')).toHaveClass('transient-scrollbars');
    expect(screen.getByTestId('diet-icon-picker-scroll-container')).toBeInTheDocument();
  });

  it('pre-fills the missing meal slot from the skeleton row and opens the composer', async () => {
    const { rerender } = render(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard date="2026-03-01" prefilledSlot={null} />
        </HealthToastProvider>
      </App>,
    );

    rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard
            date="2026-03-01"
            prefilledSlot={{ mealType: 'dinner', time: '18:30', nonce: 1 }}
          />
        </HealthToastProvider>
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('diet-type-chip-dinner')).toHaveClass('is-on');
    });
    const timeInput = document.querySelector('.diet-time-picker input') as HTMLInputElement;
    expect(timeInput?.value).toBe('18:30');
  });

  it('warns when submitting without a name and keeps the previous state', () => {
    renderCard();

    fireEvent.click(screen.getByTestId('diet-submit-btn'));

    expect(saveDietRecordMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('health-toast')).not.toHaveTextContent('已记入');
  });
});
