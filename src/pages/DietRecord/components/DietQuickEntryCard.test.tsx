import React from 'react';
import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DietFavorite, DietRecord } from '../../../types';
import DietQuickEntryCard from './DietQuickEntryCard';

const {
  saveDietRecordMock,
  saveDietFavoriteMock,
  authorizedMediaUrlMock,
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
}));

vi.mock('../../../commands/wellness', () => ({
  saveDietRecord: saveDietRecordMock,
  saveDietFavorite: saveDietFavoriteMock,
}));

vi.mock('../../../services/mediaAuthorization', () => ({
  useAuthorizedLocalMediaUrl: authorizedMediaUrlMock,
}));

describe('DietQuickEntryCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads editing data into the left quick-entry form and submits updates through saveDietRecord', async () => {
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

    render(
      <App>
        <DietQuickEntryCard
          date="2026-03-01"
          editingRecord={editingRecord}
          onSaved={onSaved}
        />
      </App>,
    );

    expect(await screen.findByDisplayValue('旧午餐')).toBeInTheDocument();
    expect(screen.getByText('编辑中')).toBeInTheDocument();

    const nameInput = screen.getByPlaceholderText('例如：食堂二楼黄焖鸡');
    fireEvent.change(nameInput, { target: { value: '新午餐' } });

    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));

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
      expect.objectContaining({
        id: 'diet-1',
        name: '新午餐',
      }),
    );
  });

  it('fills the form from an active favorite and can save the meal as a new record', async () => {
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

    render(
      <App>
        <DietQuickEntryCard
          date="2026-03-01"
          activeFavorite={activeFavorite}
          onSaved={onSaved}
        />
      </App>,
    );

    expect(await screen.findByDisplayValue('鸡胸肉沙拉')).toBeInTheDocument();
    expect(screen.getByText('来自常吃')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '保存记录' }));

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
    expect(await screen.findByText('录入成功')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '再录入一个' }));
    expect(screen.queryByText('录入成功')).not.toBeInTheDocument();
  });

  it('saves the current form as a favorite from the quick-entry card', async () => {
    render(
      <App>
        <DietQuickEntryCard date="2026-03-01" />
      </App>,
    );

    fireEvent.change(screen.getByPlaceholderText('例如：食堂二楼黄焖鸡'), {
      target: { value: '常吃燕麦酸奶' },
    });

    fireEvent.click(screen.getByRole('button', { name: /保存到常吃/ }));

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

  it('keeps the quick-entry actions fixed outside the field scroll area', () => {
    const onFieldScroll = vi.fn();

    render(
      <App>
        <DietQuickEntryCard
          date="2026-03-01"
          fieldScrollTestId="health-diet-entry-scroll"
          fieldScrollClassName="health-diet-entry-scroll transient-scrollbars"
          onFieldScroll={onFieldScroll}
        />
      </App>,
    );

    const card = document.querySelector('.diet-quick-entry-card');
    const fields = screen.getByTestId('health-diet-entry-scroll');
    const actions = screen.getByTestId('diet-quick-entry-actions');

    expect(card).not.toBeNull();
    expect(fields).toHaveClass('diet-quick-entry-fields');
    expect(fields).toHaveClass('health-diet-entry-scroll');
    expect(fields).toHaveClass('transient-scrollbars');
    expect(card).toContainElement(fields);
    expect(card).toContainElement(actions);
    expect(fields).not.toContainElement(actions);
    expect(actions).toHaveTextContent(/保存到常吃/);
    expect(actions).toHaveTextContent(/清\s*空/);
    expect(actions).toHaveTextContent(/保存记录/);
  });

  it('marks the meal name input as a single material field when allowClear is enabled', () => {
    render(
      <App>
        <DietQuickEntryCard date="2026-03-01" />
      </App>,
    );

    const nameInput = screen.getByPlaceholderText('例如：食堂二楼黄焖鸡');
    const materialRoot = nameInput.closest('.ant-input-affix-wrapper') ?? nameInput;

    expect(materialRoot).toHaveClass('diet-quick-entry-name-input');
  });

  it('applies default time when breakfast lunch and dinner are selected', async () => {
    const chooseMealType = async (label: '早餐' | '午餐' | '晚餐') => {
      const mealTypeSelect = document.querySelector('.ant-select.ant-select-single');
      expect(mealTypeSelect).not.toBeNull();
      fireEvent.mouseDown(mealTypeSelect as HTMLElement);
      const option = (await screen.findAllByText(label)).at(-1);
      expect(option).toBeDefined();
      fireEvent.click(option as HTMLElement);
    };

    const assertMealDefaultTime = async (
      mealName: string,
      bootstrapLabel: '早餐' | '午餐' | '晚餐',
      targetLabel: '早餐' | '午餐' | '晚餐',
      expectedType: 'breakfast' | 'lunch' | 'dinner',
      expectedTime: string,
    ) => {
      saveDietRecordMock.mockClear();
      const { unmount } = render(
        <App>
          <DietQuickEntryCard date="2026-03-01" />
        </App>,
      );

      fireEvent.change(screen.getByPlaceholderText('例如：食堂二楼黄焖鸡'), {
        target: { value: mealName },
      });
      await chooseMealType(bootstrapLabel);
      await chooseMealType(targetLabel);
      fireEvent.click(screen.getByRole('button', { name: '保存记录' }));

      await waitFor(() => {
        expect(saveDietRecordMock).toHaveBeenLastCalledWith(
          expect.objectContaining({
            type: expectedType,
            time: expectedTime,
          }),
        );
      });

      unmount();
    };

    await assertMealDefaultTime('早餐套餐', '午餐', '早餐', 'breakfast', '08:00');
    await assertMealDefaultTime('午饭套餐', '早餐', '午餐', 'lunch', '12:00');
    await assertMealDefaultTime('晚饭套餐', '早餐', '晚餐', 'dinner', '17:00');
  }, 60000);

  it('uses compact feeling labels, meal default times, and transient scrollbar icon picker', async () => {
    render(
      <App>
        <DietQuickEntryCard date="2026-03-01" />
      </App>,
    );

    expect(screen.getByText('没饱')).toBeInTheDocument();
    expect(screen.getByText('吃撑')).toBeInTheDocument();
    expect(screen.getByText('难吃')).toBeInTheDocument();
    expect(screen.getByText('好吃')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'plus' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开餐盘选择' }));

    expect(screen.getByTestId('diet-icon-picker-scroll-container')).toHaveClass(
      'transient-scrollbars',
    );
  });
});
