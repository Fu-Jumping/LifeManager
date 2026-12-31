import { App } from 'antd';
import dayjs from 'dayjs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DietFavorite } from '../../../types';
import { DB_UPDATED_EVENT } from '../../../services/db';
import DietFavoritesPanel from './DietFavoritesPanel';
import { buildLatestMealTypeMap } from './useDietFavorites';
import { HealthToastProvider } from '../../HealthRecord/components/HealthToast';

const {
  getDBMock,
  saveDietFavoriteMock,
  softDeleteDietFavoriteMock,
  markDietFavoriteUsedMock,
  saveDietRecordMock,
} = vi.hoisted(() => ({
  getDBMock: vi.fn(),
  saveDietFavoriteMock: vi.fn(async (favorite: DietFavorite) => ({
    record: favorite,
    records: [favorite],
    created: true,
  })),
  softDeleteDietFavoriteMock: vi.fn(async () => ({ changed: true })),
  markDietFavoriteUsedMock: vi.fn(async () => undefined),
  saveDietRecordMock: vi.fn(async (record: unknown) => ({ record, created: true })),
}));

vi.mock('../../../commands/wellness', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../commands/wellness')>();
  return {
    ...actual,
    saveDietFavorite: saveDietFavoriteMock,
    softDeleteDietFavorite: softDeleteDietFavoriteMock,
    markDietFavoriteUsed: markDietFavoriteUsedMock,
    saveDietRecord: saveDietRecordMock,
  };
});

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  updateDB: vi.fn(async () => ({})),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

const favorite = (overrides: Partial<DietFavorite> = {}): DietFavorite => ({
  id: overrides.id ?? 'fav-1',
  name: overrides.name ?? '燕麦酸奶蓝莓碗',
  icons: overrides.icons ?? [],
  tags: overrides.tags ?? (['homemade'] as DietFavorite['tags']),
  feeling: overrides.feeling ?? 'light',
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-03-01T00:00:00.000Z',
  deletedAt: null,
  lastUsedAt: overrides.lastUsedAt ?? null,
});

const renderPanel = (onApplyFavorite = vi.fn()) => {
  const todayText = dayjs().format('YYYY-MM-DD');
  render(
    <App>
      <HealthToastProvider>
        <DietFavoritesPanel date={todayText} activeFavoriteId={null} onApplyFavorite={onApplyFavorite} />
      </HealthToastProvider>
    </App>,
  );
  return { onApplyFavorite, todayText };
};

describe('DietFavoritesPanel（常吃快记带 + 管理 popover）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDBMock.mockResolvedValue({
      dietFavorites: [favorite({ lastUsedAt: '2026-03-02T00:00:00.000Z' }), favorite({ id: 'fav-2', name: '鸡胸肉杂粮便当', feeling: 'perfect' })],
    });
  });

  it('renders the band pills with concise meal type label and full meta in title', async () => {
    renderPanel();

    const rows = await screen.findByTestId('diet-fav-band-rows');
    expect(rows.querySelectorAll('.diet-fav-item')).toHaveLength(2);
    expect(rows.textContent).toContain('燕麦酸奶蓝莓碗');
    expect(rows.textContent).toContain('餐食');
    const firstFill = rows.querySelector('.diet-fav-item__fill') as HTMLElement;
    expect(firstFill.getAttribute('title')).toContain('自制/家常');
    expect(firstFill.getAttribute('title')).toContain('好吃');
    expect(firstFill.getAttribute('title')).toContain('最近用过');
    expect(screen.getByTestId('diet-fav-band-log-fav-1')).toHaveTextContent('+');
    expect(screen.getByTestId('fav-inline-manage')).toHaveTextContent('管理');
  });

  it('fills the composer via apply without prematurely marking the favorite used', async () => {
    const onApplyFavorite = vi.fn();
    renderPanel(onApplyFavorite);

    const rows = await screen.findByTestId('diet-fav-band-rows');
    fireEvent.click(rows.querySelector('.diet-fav-item__fill') as HTMLElement);

    expect(onApplyFavorite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'fav-1' }),
    );
    expect(markDietFavoriteUsedMock).not.toHaveBeenCalled();
  });

  it('quick-logs a real diet record through the band row button', async () => {
    renderPanel();

    await screen.findByTestId('diet-fav-band-rows');
    fireEvent.click(screen.getByTestId('diet-fav-band-log-fav-1'));

    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          name: '燕麦酸奶蓝莓碗',
          date: dayjs().format('YYYY-MM-DD'),
        }),
      );
    });
    await waitFor(() => {
      expect(markDietFavoriteUsedMock).toHaveBeenCalledWith('fav-1');
    });
  });

  it('shows the rename action on hover and renames through saveDietFavorite (decision H-8)', async () => {
    renderPanel();

    await screen.findByTestId('diet-fav-band-rows');
    fireEvent.click(screen.getByTestId('fav-inline-manage'));

    const renameButton = await screen.findByTestId('fav-rename-fav-1');
    fireEvent.click(renameButton);

    // 另一行同标签的重命名按钮仍在，用当前值定位行内编辑框
    const renameInput = await screen.findByDisplayValue('燕麦酸奶蓝莓碗');
    fireEvent.change(renameInput, { target: { value: '燕麦碗（改名）' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });

    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'fav-1', name: '燕麦碗（改名）' }),
        expect.any(String),
        { rejectIfDeleted: true, rejectIfDuplicateName: true },
      );
    });
  });

  it('requires the confirm modal before removing a favorite (decision H-6)', async () => {
    renderPanel();

    await screen.findByTestId('diet-fav-band-rows');
    fireEvent.click(screen.getByTestId('fav-inline-manage'));

    fireEvent.click(await screen.findByTestId('fav-remove-fav-1'));

    // 二次确认出现，且尚未删除
    expect(softDeleteDietFavoriteMock).not.toHaveBeenCalled();
    const confirmButton = document.querySelector('.ant-modal-confirm-btns .ant-btn-dangerous');
    expect(confirmButton).not.toBeNull();
    expect(document.querySelector('.ant-modal-confirm-body')?.textContent).toContain('确定要移出常吃「燕麦酸奶蓝莓碗」吗？');

    // 取消不删除
    const cancelButton = document.querySelector('.ant-modal-confirm-btns .ant-btn:not(.ant-btn-dangerous)');
    fireEvent.click(cancelButton as HTMLElement);
    expect(softDeleteDietFavoriteMock).not.toHaveBeenCalled();

    // 再确认 → 删除
    fireEvent.click(screen.getByTestId('fav-remove-fav-1'));
    fireEvent.click(document.querySelector('.ant-modal-confirm-btns .ant-btn-dangerous') as HTMLElement);
    await waitFor(() => {
      expect(softDeleteDietFavoriteMock).toHaveBeenCalledWith('fav-1');
    });
  });

  it('derives each favorite meal-period icon and meta from the latest real diet record', async () => {
    // DietFavorite 无餐次字段：从最近同名真实饮食记录派生（不加同步字段）
    getDBMock.mockResolvedValue({
      dietFavorites: [favorite({ name: '燕麦酸奶蓝莓碗' })],
      dietRecords: [
        { id: 'r1', date: '2026-03-05', time: '08:05', type: 'breakfast', name: '燕麦酸奶蓝莓碗', icons: [], tags: [], feeling: 'light', deletedAt: null },
        { id: 'r2', date: '2026-03-01', time: '12:30', type: 'lunch', name: '燕麦酸奶蓝莓碗', icons: [], tags: [], feeling: 'full', deletedAt: null },
      ],
    });

    renderPanel();

    const rows = await screen.findByTestId('diet-fav-band-rows');
    // 最近一条同名记录是 03-05 早餐 → 胶囊显示精简餐次短标，完整 meta（餐次 · 感受 · 来源）放在 title
    expect(rows.textContent).toContain('早餐');
    expect(rows.querySelector('.diet-fav-item__fill')?.getAttribute('title')).toContain('早餐 · 好吃 · 自制/家常');
    // period 图标 title 为派生餐次
    expect(rows.querySelector('.fav-period-icon')).toHaveAttribute('title', '早餐');

    fireEvent.click(screen.getByTestId('fav-inline-manage'));
    await waitFor(() => {
      expect(document.querySelector('.fav-manage-popover')?.textContent).toContain('早餐');
    });
  });

  it('adds a favorite from the popover form and rejects duplicates with a toast', async () => {
    renderPanel();

    await screen.findByTestId('diet-fav-band-rows');
    fireEvent.click(screen.getByTestId('fav-inline-manage'));

    const addInput = await screen.findByLabelText('新增常吃菜名');
    fireEvent.change(addInput, { target: { value: '番茄鸡蛋面' } });
    fireEvent.keyDown(addInput, { key: 'Enter' });

    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledWith(
        expect.objectContaining({ name: '番茄鸡蛋面' }),
        expect.any(String),
        { rejectIfDuplicateName: true },
      );
    });
    expect(screen.getByTestId('health-toast').textContent).toContain('已加入常吃菜谱');

    // 重名拦截
    fireEvent.change(addInput, { target: { value: '燕麦酸奶蓝莓碗' } });
    fireEvent.keyDown(addInput, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('health-toast').textContent).toContain('这道菜已经在常吃列表里了');
    });
    // 单条 toast 槽位被重名提示覆盖（页内只有一条 toast 位）
  });

  it('shows the empty hint when there is no favorite yet', async () => {
    getDBMock.mockResolvedValue({ dietFavorites: [] });
    renderPanel();

    expect(await screen.findByTestId('diet-fav-band-empty')).toHaveTextContent('还没有常吃菜谱');
  });

  it('DIET-06: refreshes derived meal-period labels when dietRecords updates', async () => {
    getDBMock.mockResolvedValue({
      dietFavorites: [favorite({ name: '燕麦酸奶蓝莓碗' })],
      dietRecords: [
        { id: 'r1', date: '2026-03-05', time: '08:05', type: 'breakfast', name: '燕麦酸奶蓝莓碗', icons: [], tags: [], feeling: 'light', deletedAt: null },
      ],
    });

    renderPanel();
    const rows = await screen.findByTestId('diet-fav-band-rows');
    expect(rows.querySelector('.fav-period-icon')).toHaveAttribute('title', '早餐');

    getDBMock.mockResolvedValue({
      dietFavorites: [favorite({ name: '燕麦酸奶蓝莓碗' })],
      dietRecords: [
        { id: 'r2', date: '2026-03-06', time: '18:30', type: 'dinner', name: '燕麦酸奶蓝莓碗', icons: [], tags: [], feeling: 'light', deletedAt: null },
      ],
    });

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'dietRecords' } }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('diet-fav-band-rows').querySelector('.fav-period-icon')).toHaveAttribute('title', '晚餐');
    });
  });

  it('DIET-07: blocks commitRename when target name collides with another favorite', async () => {
    renderPanel();

    await screen.findByTestId('diet-fav-band-rows');
    fireEvent.click(screen.getByTestId('fav-inline-manage'));

    fireEvent.click(await screen.findByTestId('fav-rename-fav-1'));
    const renameInput = await screen.findByDisplayValue('燕麦酸奶蓝莓碗');
    fireEvent.change(renameInput, { target: { value: '鸡胸肉杂粮便当' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByTestId('health-toast').textContent).toContain('这道菜已经在常吃列表里了');
    });
    expect(saveDietFavoriteMock).not.toHaveBeenCalled();
  });

  it('keeps popover open after adding favorite and cancels rename on Escape', async () => {
    renderPanel();

    await screen.findByTestId('diet-fav-band-rows');
    fireEvent.click(screen.getByTestId('fav-inline-manage'));

    const addInput = await screen.findByLabelText('新增常吃菜名');
    expect(addInput).toHaveAttribute('maxlength', '60');
    fireEvent.change(addInput, { target: { value: '牛油果鸡肉卷' } });
    fireEvent.keyDown(addInput, { key: 'Enter' });

    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledWith(
        expect.objectContaining({ name: '牛油果鸡肉卷' }),
        expect.any(String),
        { rejectIfDuplicateName: true },
      );
    });
    // 添加后浮层保持开启，且「最近用过」文字拆入独立 span 防止标签被截断
    expect(screen.getByTestId('fav-manage-popover')).toBeInTheDocument();
    expect(document.querySelector('.fav-name__text')).toBeInTheDocument();

    // 重命名按 Escape 取消
    fireEvent.click(screen.getByTestId('fav-rename-fav-1'));
    const renameInput = await screen.findByDisplayValue('燕麦酸奶蓝莓碗');
    expect(renameInput).toHaveAttribute('maxlength', '60');
    fireEvent.keyDown(renameInput, { key: 'Escape' });
    expect(screen.queryByDisplayValue('燕麦酸奶蓝莓碗')).not.toBeInTheDocument();
  });

  it('HLTH-11: buildLatestMealTypeMap orders late-night snacks after dinner and unpadded times accurately', () => {
    const map = buildLatestMealTypeMap(
      [favorite({ name: '酸奶' })],
      [
        { id: 'r1', date: '2026-03-05', time: '9:00', type: 'breakfast', name: '酸奶', icons: [], tags: [], createdAt: '', updatedAt: '', deletedAt: null },
        { id: 'r2', date: '2026-03-05', time: '12:00', type: 'lunch', name: '酸奶', icons: [], tags: [], createdAt: '', updatedAt: '', deletedAt: null },
        { id: 'r3', date: '2026-03-05', time: '01:30', type: 'snack', name: '酸奶', icons: [], tags: [], createdAt: '', updatedAt: '', deletedAt: null },
      ],
      4,
    );
    expect(map.get('酸奶')).toBe('snack');
  });

  it('HLTHSTAT-7: rejects case-variant and whitespace-variant duplicate adds and renames cleanly', async () => {
    getDBMock.mockResolvedValue({
      dietFavorites: [
        favorite({
          id: 'fav-coffee',
          name: 'Coffee Latte',
          icons: ['FaMugHot'],
          tags: ['homemade'],
          feeling: 'light',
        }),
        favorite({ id: 'fav-tea', name: 'Green Tea', feeling: 'perfect' }),
      ],
    });

    renderPanel();

    await screen.findByTestId('diet-fav-band-rows');
    fireEvent.click(screen.getByTestId('fav-inline-manage'));

    // 添加大小写及多余空格变体 → 直接拦截，绝不调用 saveDietFavorite 覆写元数据
    const addInput = await screen.findByLabelText('新增常吃菜名');
    fireEvent.change(addInput, { target: { value: '  coffee   latte ' } });
    fireEvent.keyDown(addInput, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByTestId('health-toast').textContent).toContain('这道菜已经在常吃列表里了');
    });
    expect(saveDietFavoriteMock).not.toHaveBeenCalled();

    // 重命名另一条常吃到大小写变体 → 同样拦截
    fireEvent.click(await screen.findByTestId('fav-rename-fav-tea'));
    const renameInput = await screen.findByDisplayValue('Green Tea');
    fireEvent.change(renameInput, { target: { value: 'coffee latte' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByTestId('health-toast').textContent).toContain('这道菜已经在常吃列表里了');
    });
    expect(saveDietFavoriteMock).not.toHaveBeenCalled();
  });

  it('HLT-11: matches case/whitespace variants in buildLatestMealTypeMap and favorite quick-log meal type lookup', async () => {
    const map = buildLatestMealTypeMap(
      [favorite({ name: 'Coffee Latte' })],
      [
        {
          id: 'r-coffee',
          date: '2026-03-05',
          time: '08:15',
          type: 'breakfast',
          name: '  coffee   latte ',
          icons: [],
          tags: [],
          createdAt: '',
          updatedAt: '',
          deletedAt: null,
        },
      ],
    );
    expect(map.get('coffee latte')).toBe('breakfast');
    expect(map.get('Coffee Latte')).toBe('breakfast');

    getDBMock.mockResolvedValue({
      dietFavorites: [favorite({ id: 'fav-coffee', name: 'Coffee Latte' })],
      dietRecords: [
        {
          id: 'r-coffee',
          date: '2026-03-05',
          time: '08:15',
          type: 'breakfast',
          name: 'coffee   latte',
          icons: [],
          tags: [],
          createdAt: '',
          updatedAt: '',
          deletedAt: null,
        },
      ],
    });

    renderPanel();
    const rows = await screen.findByTestId('diet-fav-band-rows');
    expect(rows.querySelector('.fav-period-icon')).toHaveAttribute('title', '早餐');

    fireEvent.click(screen.getByTestId('diet-fav-band-log-fav-coffee'));
    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Coffee Latte',
          type: 'breakfast',
        }),
      );
    });
  });

  it('T11-09: preserves legacy singular icon on quick-log and rename', async () => {
    const legacyFav = {
      ...favorite({ id: 'fav-legacy', name: '旧版面条', icons: [] }),
      icon: 'FaBowlRice',
    } as unknown as DietFavorite;
    getDBMock.mockResolvedValue({ dietFavorites: [legacyFav] });

    renderPanel();
    await screen.findByTestId('diet-fav-band-rows');

    fireEvent.click(screen.getByTestId('diet-fav-band-log-fav-legacy'));
    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          name: '旧版面条',
          icons: ['FaBowlRice'],
          icon: 'FaBowlRice',
        }),
      );
    });

    fireEvent.click(screen.getByTestId('fav-inline-manage'));
    fireEvent.click(await screen.findByTestId('fav-rename-fav-legacy'));
    const renameInput = await screen.findByDisplayValue('旧版面条');
    fireEvent.change(renameInput, { target: { value: '新版面条' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });

    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'fav-legacy',
          name: '新版面条',
          icons: ['FaBowlRice'],
        }),
        expect.any(String),
        { rejectIfDeleted: true, rejectIfDuplicateName: true },
      );
    });
  });

  it('B-29: closes favorite management popover when clicking top-right close button', async () => {
    getDBMock.mockResolvedValue({
      dietFavorites: [favorite()],
      dietRecords: [],
    });

    renderPanel();
    await screen.findByTestId('diet-fav-band-rows');

    fireEvent.click(screen.getByTestId('fav-inline-manage'));
    const closeBtn = await screen.findByTestId('fav-pop-close');
    expect(closeBtn).toHaveAttribute('aria-label', '关闭');
    fireEvent.click(closeBtn);

    await waitFor(() => {
      expect(screen.getByTestId('fav-inline-manage')).toHaveAttribute('aria-expanded', 'false');
    });
  });

  it('clears inline rename state when the renamed favorite is deleted externally and does not block re-adding deleted names from stale state', async () => {
    renderPanel();
    await screen.findByTestId('diet-fav-band-rows');

    fireEvent.click(screen.getByTestId('fav-inline-manage'));
    fireEvent.click(await screen.findByTestId('fav-rename-fav-1'));
    expect(await screen.findByDisplayValue('燕麦酸奶蓝莓碗')).toBeInTheDocument();

    // External DB update deletes fav-1 while inline rename is open
    getDBMock.mockResolvedValue({
      dietFavorites: [favorite({ id: 'fav-2', name: '鸡胸肉杂粮便当', feeling: 'perfect' })],
      dietRecords: [],
    });
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'dietFavorites' } }));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.queryByDisplayValue('燕麦酸奶蓝莓碗')).not.toBeInTheDocument();
    });

    // Capture-phase Escape interceptor must no longer swallow Escape
    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(escEvent);
    expect(escEvent.defaultPrevented).toBe(false);

    // Re-adding the externally deleted name succeeds against fresh DB state
    const addInput = screen.getByLabelText('新增常吃菜名');
    fireEvent.change(addInput, { target: { value: '燕麦酸奶蓝莓碗' } });
    fireEvent.keyDown(addInput, { key: 'Enter' });

    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledWith(
        expect.objectContaining({ name: '燕麦酸奶蓝莓碗' }),
        expect.any(String),
        { rejectIfDuplicateName: true },
      );
    });
  });
});
