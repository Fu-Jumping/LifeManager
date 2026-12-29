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
      authorizeMediaPaths: vi.fn(async (paths: string[]) => paths),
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
    vi.useRealTimers();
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

  it('DIET-09: uses 128px thumbnail url for timeline thumb, keeps original url for preview, and renders fallback on load error', async () => {
    const view = render(
      <App>
        <DietTimeline date={date} />
      </App>,
    );

    const imgEl = await screen.findByRole('img', { name: '全麦吐司' });
    await waitFor(() => {
      expect(imgEl.getAttribute('src')).toContain('?thumb=1&size=128');
    });

    // 预览大图保留原图 authorizedUrl（不带 ?thumb=1&size=128）
    fireEvent.click(imgEl);
    await waitFor(() => {
      const previewImg = document.querySelector('.ant-image-preview-img') as HTMLImageElement | null;
      expect(previewImg).not.toBeNull();
      expect(previewImg?.getAttribute('src')).toBe('lifemanager-file://C/fake.jpg');
    });
    view.unmount();

    // 模拟图片加载失败触发 AntD Image fallback
    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const el = originalCreateElement(tagName);
      if (tagName.toLowerCase() === 'img') {
        queueMicrotask(() => {
          el.onerror?.(new Event('error'));
        });
      }
      return el;
    }) as unknown as typeof document.createElement);

    try {
      render(
        <App>
          <DietTimeline date={date} />
        </App>,
      );

      const fallbackImg = await screen.findByRole('img', { name: '全麦吐司' });
      await waitFor(() => {
        expect(fallbackImg.getAttribute('src')).toContain('data:image/svg+xml');
      });
    } finally {
      createElementSpy.mockRestore();
    }
  });

  it('DIET-10: discards stale getDB response when switching date rapidly', async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    let resolveSecond: (value: unknown) => void = () => {};
    (getDB as unknown as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

    const { rerender } = render(
      <App>
        <DietTimeline date="2026-03-01" />
      </App>,
    );

    rerender(
      <App>
        <DietTimeline date="2026-03-02" />
      </App>,
    );

    // 较晚发起的 03-02 先返回
    resolveSecond({
      dietRecords: [
        {
          id: 'r-new',
          date: '2026-03-02',
          time: '12:00',
          type: 'lunch',
          name: '新日期午餐',
          icons: [],
          tags: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });
    expect(await screen.findByText('新日期午餐')).toBeInTheDocument();

    // 较早发起的 03-01 后返回，必须被丢弃
    resolveFirst({
      dietRecords: [
        {
          id: 'r-old',
          date: '2026-03-01',
          time: '08:00',
          type: 'breakfast',
          name: '旧日期早餐',
          icons: [],
          tags: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('新日期午餐')).toBeInTheDocument();
    expect(screen.queryByText('旧日期早餐')).not.toBeInTheDocument();
  });

  it('DIET-11: distinguishes 今天 vs 当天 empty description using logical date with dayStartHour', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 2, 2, 2, 0, 0)); // 2026-03-02 02:00, dayStartHour=4 -> logical today is 2026-03-01

    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      dietRecords: [],
      settings: { schedule: { dayStartHour: 4 } },
    });

    const { rerender } = render(
      <App>
        <DietTimeline date="2026-03-01" />
      </App>,
    );

    expect(await screen.findByText('今天还没有记录哦，快去吃点好吃的吧！')).toBeInTheDocument();

    rerender(
      <App>
        <DietTimeline date="2026-02-28" />
      </App>,
    );

    expect(await screen.findByText('当天还没有记录哦')).toBeInTheDocument();
  });

  it('handles nullish tags safely and adds localized icon tooltips', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      dietRecords: [
        {
          id: 'r-null-tags',
          date,
          time: '09:00',
          type: 'breakfast',
          name: '小米粥',
          icons: ['FaBowlRice'],
          tags: undefined,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });

    render(
      <App>
        <DietTimeline date={date} />
      </App>,
    );

    const row = await screen.findByTestId('diet-timeline-row');
    expect(row).toHaveTextContent('小米粥');
    expect(row.querySelector('.tl-icons__item')).toHaveAttribute('title', '米饭/杂粮饭');
  });

  it('HLTH-11: sorts late-night snacks after dinner and handles unpadded times using dayStartHour', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      dietRecords: [
        {
          id: 'late-snack',
          date,
          time: '01:30',
          type: 'snack',
          name: '凌晨夜宵',
          icons: [],
          tags: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'unpadded-breakfast',
          date,
          time: '9:00',
          type: 'breakfast',
          name: '九点早饭',
          icons: [],
          tags: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'lunch',
          date,
          time: '12:00',
          type: 'lunch',
          name: '正午午餐',
          icons: [],
          tags: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      settings: { schedule: { dayStartHour: 4 } },
    });

    render(
      <App>
        <DietTimeline date={date} />
      </App>,
    );

    const rows = await screen.findAllByTestId('diet-timeline-row');
    expect(rows.map((el) => el.getAttribute('data-meal-id'))).toEqual([
      'unpadded-breakfast',
      'lunch',
      'late-snack',
    ]);
  });

  it('TM-82: uses dayStartHour and todayText props immediately without waiting for settings lookup', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      dietRecords: [
        {
          id: 'late-snack',
          date,
          time: '01:30',
          type: 'snack',
          name: '凌晨夜宵',
          icons: [],
          tags: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'breakfast',
          date,
          time: '08:00',
          type: 'breakfast',
          name: '早餐',
          icons: [],
          tags: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      settings: { schedule: { dayStartHour: 0 } },
    });

    const { rerender } = render(
      <App>
        <DietTimeline date={date} dayStartHour={4} todayText={date} />
      </App>,
    );

    const rows = await screen.findAllByTestId('diet-timeline-row');
    expect(rows.map((el) => el.getAttribute('data-meal-id'))).toEqual([
      'breakfast',
      'late-snack',
    ]);

    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      dietRecords: [],
      settings: { schedule: { dayStartHour: 4 } },
    });
    rerender(
      <App>
        <DietTimeline date="2026-03-02" dayStartHour={4} todayText="2026-03-02" />
      </App>,
    );
    expect(await screen.findByText('今天还没有记录哦，快去吃点好吃的吧！')).toBeInTheDocument();

    rerender(
      <App>
        <DietTimeline date="2026-03-02" dayStartHour={4} todayText="2026-03-03" />
      </App>,
    );
    expect(await screen.findByText('当天还没有记录哦')).toBeInTheDocument();
  });
});
