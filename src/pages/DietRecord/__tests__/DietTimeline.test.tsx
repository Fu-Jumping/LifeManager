import React from 'react';
import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import DietTimeline from '../components/DietTimeline';
import { getDB } from '../../../services/db';
import { act } from '@testing-library/react';
import { DB_UPDATED_EVENT } from '../../../services/db';

const { softDeleteDietRecordMock } = vi.hoisted(() => ({
  softDeleteDietRecordMock: vi.fn(async () => ({ changed: true })),
}));

vi.mock('../../../commands/wellness', () => ({
  softDeleteDietRecord: softDeleteDietRecordMock,
}));

vi.mock('../../../services/db', () => ({
  getDB: vi.fn(),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

describe('DietTimeline（行式时间线）', () => {
  const date = '2026-03-01';
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    (window as unknown as { electronAPI: unknown }).electronAPI = {
      authorizeMediaPaths: vi.fn(async () => []),
    };

    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      dietRecords: [
        {
          id: 'r1',
          date,
          time: '08:10',
          type: 'breakfast',
          name: '全麦吐司',
          image: 'lifemanager-file:///C:/fake.jpg',
          icons: ['FaBowlRice'],
          tags: ['canteen', 'spicy'],
          feeling: 'perfect',
          cost: 12,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'r2',
          date,
          time: '12:30',
          type: 'lunch',
          name: '鸡胸肉杂粮碗',
          icons: [],
          tags: [],
          feeling: undefined,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    consoleErrorSpy.mockRestore();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('renders tl-rows with rail dots, meal meta, thumb image, and authorizes media paths', async () => {
    const { container } = render(
      <App>
        <DietTimeline date={date} />
      </App>,
    );

    const rows = await screen.findAllByTestId('diet-timeline-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('全麦吐司');
    expect(rows[0].textContent).toContain('早餐');
    expect(rows[0].textContent).toContain('正好');
    expect(rows[0].textContent).toContain('食堂');
    expect(rows[0].textContent).toContain('¥12');
    expect(rows[0].querySelectorAll('.tl-icons__item')).toHaveLength(1);

    expect(screen.getByRole('img', { name: '全麦吐司' })).toBeInTheDocument();
    await waitFor(() => {
      expect((window as unknown as { electronAPI: { authorizeMediaPaths: ReturnType<typeof vi.fn> } }).electronAPI.authorizeMediaPaths)
        .toHaveBeenCalledWith(['C:/fake.jpg']);
    });

    // 左轨结构：时间 + 圆点
    expect(container.querySelectorAll('.tl-rail i')).toHaveLength(2);
    expect(rows[0].querySelector('.tl-time')).toHaveTextContent('08:10');

    // 悬停操作三颗
    expect(screen.getByTestId('diet-timeline-favorite-r1')).toHaveTextContent('☆ 常吃');
    expect(screen.getByTestId('diet-timeline-edit-r1')).toHaveTextContent('编辑');
    expect(screen.getByTestId('diet-timeline-delete-r1')).toHaveTextContent('删除');
  });

  it('keeps the delete confirm modal before soft deleting (decision H-6)', async () => {
    render(
      <App>
        <DietTimeline date={date} />
      </App>,
    );

    await screen.findByText('全麦吐司');

    fireEvent.click(screen.getByTestId('diet-timeline-delete-r1'));

    const confirmButton = document.querySelector('.ant-modal-confirm-btns .ant-btn-dangerous');
    expect(confirmButton).not.toBeNull();
    expect(softDeleteDietRecordMock).not.toHaveBeenCalled();

    fireEvent.click(confirmButton as HTMLElement);
    await waitFor(() => {
      expect(softDeleteDietRecordMock).toHaveBeenCalledWith('r1');
    });
  });

  it('applies diet record updates directly from DB_UPDATED_EVENT detail value', async () => {
    render(
      <App>
        <DietTimeline date={date} />
      </App>,
    );

    await screen.findByText('全麦吐司');
    expect(getDB as unknown as ReturnType<typeof vi.fn>).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'dietRecords',
          value: [
            {
              id: 'r3',
              date,
              time: '18:40',
              type: 'dinner',
              name: '清蒸鲈鱼',
              icons: [],
              tags: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
        },
      }));
    });

    expect(await screen.findByText('清蒸鲈鱼')).toBeInTheDocument();
    expect((getDB as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
  });

  it('renders skeleton rows for missing core meals only in day view and forwards the fill slot', async () => {
    const onFillSlot = vi.fn();
    const dayView = render(
      <App>
        <DietTimeline date={date} showSkeletons onFillSlot={onFillSlot} />
      </App>,
    );

    // 当日只有早餐 + 午餐 → 缺晚餐骨架行
    const skeleton = await screen.findByTestId('diet-timeline-skeleton-row');
    expect(skeleton.textContent).toContain('晚餐');
    expect(skeleton.textContent).toContain('尚未记录');
    expect(skeleton.textContent).toContain('+ 记这一餐');

    fireEvent.click(screen.getByTestId('diet-timeline-skeleton-dinner'));
    expect(onFillSlot).toHaveBeenCalledWith('dinner', '18:30');

    // 非 day 视图（无骨架）：只渲染已有记录
    dayView.unmount();
    render(
      <App>
        <DietTimeline date="2026-03-02" />
      </App>,
    );
    expect(screen.queryByTestId('diet-timeline-skeleton-row')).not.toBeInTheDocument();
  });
});
