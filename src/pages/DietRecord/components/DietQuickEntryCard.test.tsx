import React from 'react';
import { App } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DietFavorite, DietRecord } from '../../../types';
import { DB_UPDATED_EVENT } from '../../../services/db';
import DietQuickEntryCard from './DietQuickEntryCard';
import { HealthToastProvider } from '../../HealthRecord/components/HealthToast';

const {
  saveDietRecordMock,
  saveDietFavoriteMock,
  softDeleteDietFavoriteMock,
  markDietFavoriteUsedMock,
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
  softDeleteDietFavoriteMock: vi.fn(async () => ({ changed: true })),
  markDietFavoriteUsedMock: vi.fn(async () => ({ changed: true })),
  authorizedMediaUrlMock: vi.fn<(src?: string | null) => string | undefined>(() => undefined),
  getDBMock: vi.fn<() => Promise<{ dietFavorites: DietFavorite[] }>>(async () => ({ dietFavorites: [] })),
}));

vi.mock('../../../commands/wellness', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../commands/wellness')>();
  return {
    ...actual,
    saveDietRecord: saveDietRecordMock,
    saveDietFavorite: saveDietFavoriteMock,
    softDeleteDietFavorite: softDeleteDietFavoriteMock,
    markDietFavoriteUsed: markDietFavoriteUsedMock,
  };
});

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  updateDB: vi.fn(async () => ({})),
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
    getDBMock.mockResolvedValue({ dietFavorites: [] });
    authorizedMediaUrlMock.mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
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
        expect.any(String),
        { rejectIfDeleted: true },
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
        expect.any(String),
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
        expect.any(String),
        { rejectIfDuplicateName: true },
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
        expect.any(String),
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

  it('DIET-03: preserves editingRecord.date when top selected date differs and shows editing date hint', async () => {
    const editingRecord: DietRecord = {
      id: 'diet-history-1',
      date: '2026-02-14',
      time: '12:15',
      type: 'lunch',
      name: '历史番茄面',
      icons: [],
      tags: [],
      feeling: 'perfect',
      createdAt: '2026-02-14T00:00:00.000Z',
      updatedAt: '2026-02-14T00:00:00.000Z',
      deletedAt: null,
    };

    renderCard({ date: '2026-05-10', editingRecord });

    expect(await screen.findByDisplayValue('历史番茄面')).toBeInTheDocument();
    expect(screen.getByTestId('diet-editing-date-hint')).toHaveTextContent('2026-02-14');

    fireEvent.click(screen.getByTestId('diet-submit-btn'));

    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'diet-history-1',
          date: '2026-02-14',
        }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
  });

  it('DIET-04 & DIET-07: exits edit mode and clears cost when picking a favorite from top popover, and blocks duplicate favorite save', async () => {
    const onCancelEdit = vi.fn();
    const onApplyFavorite = vi.fn();
    const existingFavorite: DietFavorite = {
      id: 'fav-top-1',
      name: '香煎鸡胸肉',
      icons: ['FaLeaf'],
      tags: ['homemade'],
      feeling: 'light',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
      lastUsedAt: null,
    };
    getDBMock.mockResolvedValue({ dietFavorites: [existingFavorite] });

    const editingRecord: DietRecord = {
      id: 'diet-edit-1',
      date: '2026-03-01',
      time: '12:00',
      type: 'lunch',
      name: '外卖汉堡',
      icons: [],
      tags: ['takeout'],
      feeling: 'stuffed',
      cost: 38,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };

    const { rerender } = renderCard({ editingRecord, onCancelEdit, onApplyFavorite });
    expect(await screen.findByDisplayValue('外卖汉堡')).toBeInTheDocument();
    expect(screen.getByLabelText('花费')).toHaveValue('38.00');

    fireEvent.click(screen.getByTestId('fav-manage-trigger'));
    const favRowBtn = await screen.findByTitle('填入输入框');
    fireEvent.click(favRowBtn);

    expect(onCancelEdit).toHaveBeenCalledTimes(1);
    expect(onApplyFavorite).toHaveBeenCalledWith(expect.objectContaining({ id: 'fav-top-1' }));

    rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard
            date="2026-03-01"
            editingRecord={null}
            activeFavorite={existingFavorite}
            onCancelEdit={onCancelEdit}
            onApplyFavorite={onApplyFavorite}
          />
        </HealthToastProvider>
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('香煎鸡胸肉')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('花费')).toHaveValue('');

    // 同名保存新常吃拦截（此时 activeFavorite 清空后输入同名）
    rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard date="2026-03-01" editingRecord={null} activeFavorite={null} />
        </HealthToastProvider>
      </App>,
    );
    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '香煎鸡胸肉' } });
    fireEvent.click(screen.getByTestId('diet-save-fav'));

    await waitFor(() => {
      expect(screen.getByTestId('health-toast')).toHaveTextContent('这道菜已经在常吃列表里了');
    });
    expect(saveDietFavoriteMock).not.toHaveBeenCalled();
  });

  it('DIET-09 & T11-04: never persists blob urls, compresses browser images to jpeg data url, uses saveManagedMediaFile in desktop mode, and guards context switches during picker', async () => {
    const createUrlSpy = vi.fn().mockReturnValue('blob:temp-decode');
    const revokeUrlSpy = vi.fn();
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createUrlSpy;
    URL.revokeObjectURL = revokeUrlSpy;

    try {
      // 1) 授权返回空串时不传 src=""，加载失败走 SVG fallback
      authorizedMediaUrlMock.mockReturnValue('');
      const editingWithImage: DietRecord = {
        id: 'diet-img',
        date: '2026-03-01',
        time: '12:00',
        type: 'lunch',
        name: '带图记录',
        image: 'lifemanager-file:///C:/img.jpg',
        icons: [],
        tags: [],
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
        deletedAt: null,
      };
      const firstView = renderCard({ editingRecord: editingWithImage });
      const imgEl = await screen.findByAltText('餐食照片预览');
      expect(imgEl.getAttribute('src')).not.toBe('');

      fireEvent.error(imgEl);
      await waitFor(() => {
        expect(imgEl.getAttribute('src')).toContain('data:image/svg+xml');
      });
      firstView.unmount();

      // 2) 浏览器文件回退：大图通过 canvas 压缩为 data:image/jpeg;base64,...，绝不把 blob: 写入数据库
      authorizedMediaUrlMock.mockImplementation((src?: string | null) => src || '');
      const originalCreateElement = document.createElement.bind(document);
      let fileInput: HTMLInputElement | null = null;
      const drawImageMock = vi.fn();
      const fillRectMock = vi.fn();
      const clearRectMock = vi.fn();
      const toDataUrlMock = vi.fn(() => 'data:image/jpeg;base64,compressedJpegPayload');
      const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
        const el = originalCreateElement(tagName);
        if (tagName.toLowerCase() === 'input') {
          fileInput = el as HTMLInputElement;
          vi.spyOn(fileInput, 'click').mockImplementation(() => {});
        } else if (tagName.toLowerCase() === 'canvas') {
          const canvas = el as HTMLCanvasElement;
          vi.spyOn(canvas, 'getContext').mockReturnValue({
            clearRect: clearRectMock,
            fillRect: fillRectMock,
            drawImage: drawImageMock,
            fillStyle: '#ffffff',
          } as unknown as CanvasRenderingContext2D);
          vi.spyOn(canvas, 'toDataURL').mockImplementation(toDataUrlMock);
        }
        return el;
      }) as unknown as typeof document.createElement);

      const origCreateImageBitmap = globalThis.createImageBitmap;
      const bitmapCloseMock = vi.fn();
      Object.defineProperty(globalThis, 'createImageBitmap', {
        configurable: true,
        value: vi.fn(async () => ({ width: 2560, height: 1920, close: bitmapCloseMock })),
      });

      try {
        const view = renderCard();
        fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '照片测试' } });
        fireEvent.click(screen.getByTestId('diet-photo-select'));

        const largeFile = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'meal.png', { type: 'image/png' });
        Object.defineProperty(fileInput!, 'files', { value: [largeFile], configurable: true });
        fireEvent.change(fileInput!);

        const previewImg = await screen.findByAltText('餐食照片预览');
        expect(previewImg.getAttribute('src')).toBe('data:image/jpeg;base64,compressedJpegPayload');
        expect(previewImg.getAttribute('src')).not.toMatch(/^blob:/);
        expect(bitmapCloseMock).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByTestId('diet-submit-btn'));
        await waitFor(() => {
          expect(saveDietRecordMock).toHaveBeenCalledWith(
            expect.objectContaining({
              name: '照片测试',
              image: 'data:image/jpeg;base64,compressedJpegPayload',
            }),
            expect.any(String),
          );
        });

        // 超过体积上限的超大文件在浏览器模式被干净拒绝，绝不回退 blob:
        fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '超大拒绝测试' } });
        fireEvent.click(screen.getByTestId('diet-photo-select'));
        const hugeFile = new File(['x'], 'huge.png', { type: 'image/png' });
        Object.defineProperty(hugeFile, 'size', { value: 13 * 1024 * 1024 });
        Object.defineProperty(fileInput!, 'files', { value: [hugeFile], configurable: true });
        fireEvent.change(fileInput!);
        await waitFor(() => {
          expect(screen.queryByAltText('餐食照片预览')).not.toBeInTheDocument();
        });
        expect(createUrlSpy).not.toHaveBeenCalled();

        view.unmount();
      } finally {
        if (origCreateImageBitmap === undefined) {
          delete (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
        } else {
          Object.defineProperty(globalThis, 'createImageBitmap', {
            configurable: true,
            value: origCreateImageBitmap,
          });
        }
        createElementSpy.mockRestore();
      }

      // 3) 桌面端：选图后先使用会话授权预览（不提前拷贝），真正保存时才调用 saveManagedMediaFile，且选图等待期间切换日期时不误填到新日期
      const origElectronApi = window.electronAPI;
      let resolveSelect: (val: { canceled: boolean; filePaths: string[]; baseDir: string | null }) => void = () => {};
      const selectMediaMock = vi
        .fn()
        .mockImplementationOnce(() => Promise.resolve({ canceled: false, filePaths: ['C:\\Users\\sky\\meal.jpg'], baseDir: null }))
        .mockImplementationOnce(() => new Promise((resolve) => { resolveSelect = resolve; }));
      const saveManagedMediaFileMock = vi.fn(async () => ({
        filePath: 'C:\\AppData\\LifeManager\\media\\diet\\managed-meal.jpg',
        url: 'lifemanager-file://C/AppData/LifeManager/media/diet/managed-meal.jpg',
      }));
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          ...(origElectronApi ?? {}),
          selectMedia: selectMediaMock,
          saveManagedMediaFile: saveManagedMediaFileMock,
        },
      });

      try {
        const desktopView = renderCard({ date: '2026-03-01' });
        fireEvent.click(screen.getByTestId('diet-photo-select'));
        const previewImg = await screen.findByAltText('餐食照片预览');
        expect(previewImg.getAttribute('src')).toBe('file:///C%3A/Users/sky/meal.jpg');
        expect(saveManagedMediaFileMock).not.toHaveBeenCalled();

        // 保存时才真正拷贝落盘到 media/diet
        fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '桌面端照片餐' } });
        fireEvent.click(screen.getByTestId('diet-submit-btn'));
        await waitFor(() => {
          expect(saveManagedMediaFileMock).toHaveBeenCalledWith(
            expect.objectContaining({
              sourcePath: 'C:\\Users\\sky\\meal.jpg',
              category: 'diet',
            }),
          );
        });
        await waitFor(() => {
          expect(saveDietRecordMock).toHaveBeenCalledWith(
            expect.objectContaining({
              name: '桌面端照片餐',
              image: 'lifemanager-file://C/AppData/LifeManager/media/diet/managed-meal.jpg',
            }),
            expect.any(String),
          );
        });

        // 再次打开系统选图器并在返回前切换 date
        fireEvent.click(screen.getByTestId('diet-photo-select'));
        desktopView.rerender(
          <App>
            <HealthToastProvider>
              <DietQuickEntryCard date="2026-03-02" />
            </HealthToastProvider>
          </App>,
        );
        await act(async () => {
          resolveSelect({ canceled: false, filePaths: ['C:\\Users\\sky\\late.jpg'], baseDir: null });
          await Promise.resolve();
        });
        expect(screen.queryByAltText('餐食照片预览')).not.toBeInTheDocument();
        expect(saveManagedMediaFileMock).toHaveBeenCalledTimes(1);
        desktopView.unmount();
      } finally {
        Object.defineProperty(window, 'electronAPI', {
          configurable: true,
          value: origElectronApi,
        });
      }
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('DIET-10: prevents duplicate submit on rapid Enter and click via savingRef', async () => {
    let resolveSave: (value: { record: DietRecord; records: DietRecord[]; created: boolean }) => void = () => {};
    saveDietRecordMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveSave = resolve;
      }),
    );

    renderCard();
    const nameInput = screen.getByLabelText('这一餐吃了什么');
    fireEvent.change(nameInput, { target: { value: '快速连击测试餐' } });

    fireEvent.keyDown(nameInput, { key: 'Enter' });
    fireEvent.keyDown(nameInput, { key: 'Enter' });
    fireEvent.click(screen.getByTestId('diet-submit-btn'));

    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenCalledTimes(1);
    });

    resolveSave({
      record: {
        id: 'saved-1',
        date: '2026-03-01',
        time: '12:00',
        type: 'lunch',
        name: '快速连击测试餐',
        icons: [],
        tags: [],
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
        deletedAt: null,
      },
      records: [],
      created: true,
    });

    await waitFor(() => {
      expect(screen.getByTestId('health-toast').textContent).toContain('已记入');
    });
  });

  it('keeps user edits (cost/feeling) when saving as favorite, keeps composer open with icon picker, and guards meal type time override while editing', async () => {
    const firstView = renderCard();

    const composer = screen.getByTestId('diet-quick-entry-card');
    fireEvent.click(screen.getByTestId('diet-icon-picker-toggle'));
    expect(composer).toHaveClass('is-open');

    // 选择一个食物图标，验证可点击移除按钮存在
    const riceTile = screen.getByText('米饭/杂粮饭').closest('button') as HTMLElement;
    fireEvent.click(riceTile);
    expect(screen.getByRole('button', { name: '移除食物图标 米饭/杂粮饭' })).toBeInTheDocument();

    // 填写名称与花费并清除感受，再点击「☆ 存为常吃」不应清空花费或重置感受
    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '自定义常吃套餐' } });
    fireEvent.change(screen.getByLabelText('花费'), { target: { value: '26' } });
    fireEvent.click(screen.getByTestId('diet-feeling-chip-perfect')); // 取消选中 → undefined
    expect(screen.getByTestId('diet-feeling-chip-perfect')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByTestId('diet-save-fav'));
    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByLabelText('花费')).toHaveValue('26.00');
    expect(screen.getByTestId('diet-feeling-chip-perfect')).toHaveAttribute('aria-pressed', 'false');
    firstView.unmount();

    // 编辑态点击餐次芯片不覆写记录原时间，且保留 feeling: undefined
    const editingRecord: DietRecord = {
      id: 'diet-edit-keep-time',
      date: '2026-03-01',
      time: '13:45',
      type: 'lunch',
      name: '午后轻食',
      icons: [],
      tags: [],
      feeling: undefined,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const editView = renderCard({ editingRecord });
    await screen.findByDisplayValue('午后轻食');
    expect(screen.getByTestId('diet-feeling-chip-perfect')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByTestId('diet-type-chip-breakfast'));
    fireEvent.click(screen.getByTestId('diet-submit-btn'));
    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'diet-edit-keep-time', type: 'breakfast', time: '13:45' }),
        expect.any(String),
        { rejectIfDeleted: true },
      );
    });
    editView.unmount();
  });

  it('HLTH-14: uses live clock on submit for untouched today form, keeps prefilled slot when applying favorite, and infers meal type by hour instead of dinner', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 2, 1, 8, 30, 0));

    const fav: DietFavorite = {
      id: 'fav-morning',
      name: '豆浆油条',
      icons: [],
      tags: [],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
      lastUsedAt: null,
    };

    // 1. 早上打开挂到中午 12:30 直接回车提交，使用实时钟点 12:30 与餐次 lunch
    const view1 = renderCard({ date: '2026-03-01' });
    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '快捷午餐' } });
    vi.setSystemTime(new Date(2026, 2, 1, 12, 30, 0));
    fireEvent.click(screen.getByTestId('diet-submit-btn'));
    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ time: '12:30', type: 'lunch', name: '快捷午餐' }),
        expect.any(String),
      );
    });
    view1.unmount();

    // 2. 早上 08:30 直接套用无历史的常吃 → 推断为 breakfast，而非 dinner
    vi.setSystemTime(new Date(2026, 2, 1, 8, 30, 0));
    const view2 = renderCard({ date: '2026-03-01', activeFavorite: fav });
    expect(await screen.findByDisplayValue('豆浆油条')).toBeInTheDocument();
    expect(screen.getByTestId('diet-type-chip-breakfast')).toHaveClass('is-on');
    view2.unmount();

    // 3. 预填早餐 08:00 后再套用常吃 → 保留 08:00 与 breakfast，不被当前时间 21:30 覆盖
    vi.setSystemTime(new Date(2026, 2, 1, 21, 30, 0));
    const view3 = render(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard
            date="2026-03-01"
            prefilledSlot={{ mealType: 'breakfast', time: '08:00', nonce: 1 }}
            activeFavorite={null}
          />
        </HealthToastProvider>
      </App>,
    );
    await waitFor(() => {
      expect((document.querySelector('.diet-time-picker input') as HTMLInputElement)?.value).toBe('08:00');
    });
    view3.rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard
            date="2026-03-01"
            prefilledSlot={{ mealType: 'breakfast', time: '08:00', nonce: 1 }}
            activeFavorite={fav}
          />
        </HealthToastProvider>
      </App>,
    );
    await waitFor(() => {
      expect(screen.getByDisplayValue('豆浆油条')).toBeInTheDocument();
    });
    expect(screen.getByTestId('diet-type-chip-breakfast')).toHaveClass('is-on');
    expect((document.querySelector('.diet-time-picker input') as HTMLInputElement)?.value).toBe('08:00');
    view3.unmount();
  });

  it('HLTHSTAT-7: blocks case-insensitive duplicate favorite saves and renames in quick entry card', async () => {
    const coffeeFav: DietFavorite = {
      id: 'fav-coffee',
      name: 'Coffee',
      icons: ['FaMugHot'],
      tags: ['homemade'],
      feeling: 'light',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
      lastUsedAt: null,
    };
    const teaFav: DietFavorite = {
      id: 'fav-tea',
      name: 'Tea',
      icons: [],
      tags: [],
      feeling: 'perfect',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
      lastUsedAt: null,
    };
    getDBMock.mockResolvedValue({ dietFavorites: [coffeeFav, teaFav] });

    // 新建常吃输入小写变体 "coffee" → 拦截
    const { rerender } = renderCard({ activeFavorite: null });
    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: 'coffee' } });
    fireEvent.click(screen.getByTestId('diet-save-fav'));

    await waitFor(() => {
      expect(screen.getByTestId('health-toast')).toHaveTextContent('这道菜已经在常吃列表里了');
    });
    expect(saveDietFavoriteMock).not.toHaveBeenCalled();

    // 更新现有常吃 "Tea" 改名为 "COFFEE" → 同样拦截
    rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard date="2026-03-01" activeFavorite={teaFav} />
        </HealthToastProvider>
      </App>,
    );
    await screen.findByDisplayValue('Tea');
    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '  COFFEE  ' } });
    fireEvent.click(screen.getByTestId('diet-save-fav'));

    await waitFor(() => {
      expect(screen.getByTestId('health-toast')).toHaveTextContent('这道菜已经在常吃列表里了');
    });
    expect(saveDietFavoriteMock).not.toHaveBeenCalled();
  });

  it('HLT-4: keeps composer open while interacting with Select tags or TimePicker popups and after setting tags/cost before typing a name', async () => {
    renderCard();

    const composer = screen.getByTestId('diet-quick-entry-card');
    expect(composer).not.toHaveClass('is-open');

    // Focus input -> opens composer
    const nameInput = screen.getByLabelText('这一餐吃了什么');
    fireEvent.focus(nameInput);
    expect(composer).toHaveClass('is-open');

    // Open Select tags popup and blur composer (simulating focus moving into AntD Portal)
    const tagsSelect = composer.querySelector('.composer-ant-select') as HTMLElement;
    const selectTrigger = tagsSelect.querySelector('.ant-select-selector') ?? tagsSelect;
    fireEvent.mouseDown(selectTrigger);
    fireEvent.blur(composer, { relatedTarget: document.body });

    await waitFor(() => {
      expect(composer).toHaveClass('is-open');
    });

    // Pick a tag option from Portal dropdown and verify composer stays open even after dropdown closes
    const homemadeOption = await screen.findByText('自制/家常');
    fireEvent.click(homemadeOption);
    fireEvent.blur(composer, { relatedTarget: document.body });
    expect(composer).toHaveClass('is-open');

    // Clear resets back to collapsed state
    fireEvent.click(screen.getByRole('button', { name: /清\s*空/ }));
    fireEvent.blur(composer, { relatedTarget: document.body });
    await waitFor(() => {
      expect(composer).not.toHaveClass('is-open');
    });

    // Entering cost before typing name also keeps composer open on blur
    fireEvent.focus(nameInput);
    fireEvent.change(screen.getByLabelText('花费'), { target: { value: '18' } });
    fireEvent.blur(composer, { relatedTarget: document.body });
    await waitFor(() => {
      expect(composer).toHaveClass('is-open');
    });
  });

  it('T11-01: sets skipNextFavoriteHydrateIdRef before saveDietFavorite so DB_UPDATED_EVENT during save never wipes cost, image, or time', async () => {
    const initialFav: DietFavorite = {
      id: 'fav-live-1',
      name: '香煎鸡胸肉',
      icons: ['FaLeaf'],
      tags: ['homemade'],
      feeling: 'light',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
      lastUsedAt: null,
    };
    getDBMock.mockResolvedValue({ dietFavorites: [initialFav] });
    authorizedMediaUrlMock.mockImplementation((src?: string | null) => src || '');

    // 模拟桌面端先选好一张图片
    const origElectronApi = window.electronAPI;
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        ...(origElectronApi ?? {}),
        selectMedia: vi.fn(async () => ({ canceled: false, filePaths: ['C:\\meal.jpg'], baseDir: null })),
      },
    });

    try {
      const view = renderCard();
      fireEvent.click(screen.getByTestId('fav-manage-trigger'));
      fireEvent.click(await screen.findByTitle('填入输入框'));

      await screen.findByDisplayValue('香煎鸡胸肉');
      fireEvent.change(screen.getByLabelText('花费'), { target: { value: '32' } });
      fireEvent.click(screen.getByTestId('diet-type-chip-breakfast'));
      fireEvent.click(screen.getByTestId('diet-photo-select'));
      await screen.findByAltText('餐食照片预览');

      // 改名后点「更新常吃」，并在 saveDietFavorite await 期间派发 DB_UPDATED_EVENT
      fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '香煎鸡胸肉Pro' } });

      let resolveSave: (value: { record: DietFavorite; records: DietFavorite[]; created: boolean }) => void = () => {};
      saveDietFavoriteMock.mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveSave = resolve;
        }),
      );

      fireEvent.click(screen.getByTestId('diet-save-fav'));
      await waitFor(() => {
        expect(saveDietFavoriteMock).toHaveBeenCalledTimes(1);
      });

      const updatedFav: DietFavorite = {
        ...initialFav,
        name: '香煎鸡胸肉Pro',
        updatedAt: '2026-03-01T12:00:00.000Z',
      };
      act(() => {
        window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
          detail: { key: 'dietFavorites', value: [updatedFav] },
        }));
      });

      await act(async () => {
        resolveSave({ record: updatedFav, records: [updatedFav], created: false });
        await Promise.resolve();
      });

      // 花费、图片与早餐时间（08:00）全部保留，不被清空或重置
      expect(screen.getByLabelText('花费')).toHaveValue('32.00');
      expect(screen.getByAltText('餐食照片预览')).toBeInTheDocument();
      expect((document.querySelector('.diet-time-picker input') as HTMLInputElement)?.value).toBe('08:00');
      view.unmount();
    } finally {
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: origElectronApi,
      });
    }
  });

  it('T11-08: preserves manually picked meal time when switching meal type chips, while still auto-updating untouched default times', async () => {
    const view1 = renderCard();

    // 先手动调时间为 08:35，再点「早餐」，不应被 08:00 覆盖
    const timeInput = document.querySelector('.diet-time-picker input') as HTMLInputElement;
    fireEvent.mouseDown(timeInput);
    fireEvent.change(timeInput, { target: { value: '08:35' } });
    fireEvent.keyDown(timeInput, { key: 'Enter', code: 'Enter' });
    fireEvent.blur(timeInput);

    fireEvent.click(screen.getByTestId('diet-type-chip-breakfast'));
    expect((document.querySelector('.diet-time-picker input') as HTMLInputElement)?.value).toBe('08:35');

    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '手选时间早饭' } });
    fireEvent.click(screen.getByTestId('diet-submit-btn'));
    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'breakfast', time: '08:35', name: '手选时间早饭' }),
        expect.any(String),
      );
    });
    view1.unmount();

    // 未手改时间时，点「早餐」→「午餐」仍可跟随餐次默认时间切换并提交
    const view2 = renderCard();
    fireEvent.click(screen.getByTestId('diet-type-chip-breakfast'));
    expect((document.querySelector('.diet-time-picker input') as HTMLInputElement)?.value).toBe('08:00');
    fireEvent.click(screen.getByTestId('diet-type-chip-lunch'));
    expect((document.querySelector('.diet-time-picker input') as HTMLInputElement)?.value).toBe('12:30');
    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '切换餐次午饭' } });
    fireEvent.click(screen.getByTestId('diet-submit-btn'));
    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'lunch', time: '12:30', name: '切换餐次午饭' }),
        expect.any(String),
      );
    });
    view2.unmount();
  });

  it('T11-09: preserves legacy singular favorite.icon when applying and submitting from quick entry', async () => {
    const legacyFavorite = {
      id: 'fav-legacy-1',
      name: '经典番茄鸡蛋面',
      icons: [],
      icon: 'FaBowlRice',
      tags: ['homemade'],
      feeling: 'perfect',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
      lastUsedAt: null,
    } as unknown as DietFavorite;
    getDBMock.mockResolvedValue({ dietFavorites: [legacyFavorite] });

    renderCard();
    fireEvent.click(screen.getByTestId('fav-manage-trigger'));
    fireEvent.click(await screen.findByTitle('填入输入框'));

    await screen.findByDisplayValue('经典番茄鸡蛋面');
    expect(screen.getByRole('button', { name: /移除食物图标/ })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('diet-submit-btn'));
    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          name: '经典番茄鸡蛋面',
          icons: ['FaBowlRice'],
          icon: 'FaBowlRice',
        }),
        expect.any(String),
      );
    });
  });

  it('T11-16: auto-collapses icon picker when switching editingRecord', async () => {
    const recordA: DietRecord = {
      id: 'diet-switch-a',
      date: '2026-03-01',
      time: '08:00',
      type: 'breakfast',
      name: '早餐A',
      icons: ['FaBreadSlice'],
      tags: [],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const recordB: DietRecord = {
      id: 'diet-switch-b',
      date: '2026-03-01',
      time: '12:00',
      type: 'lunch',
      name: '午餐B',
      icons: ['FaBowlRice'],
      tags: [],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };

    const { rerender } = renderCard({ editingRecord: recordA });
    await screen.findByDisplayValue('早餐A');

    // 在编辑 A 时展开餐盘图标选择器
    fireEvent.click(screen.getByTestId('diet-icon-picker-toggle'));
    expect(screen.getByTestId('diet-icon-picker-scroll-container')).toBeInTheDocument();
    expect(screen.getByTestId('diet-icon-picker-toggle')).toHaveAttribute('aria-expanded', 'true');

    // 直接切换到编辑 B，餐盘图标选择器必须自动收起
    rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard date="2026-03-01" editingRecord={recordB} />
        </HealthToastProvider>
      </App>,
    );

    await screen.findByDisplayValue('午餐B');
    expect(screen.queryByTestId('diet-icon-picker-scroll-container')).not.toBeInTheDocument();
    expect(screen.getByTestId('diet-icon-picker-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  it('AUD-031: selecting a desktop photo, removing it, switching date, or unmounting never calls saveManagedMediaFile', async () => {
    const origElectronApi = (window as { electronAPI?: unknown }).electronAPI;
    authorizedMediaUrlMock.mockImplementation((src?: string | null) => src || '');
    const selectMediaMock = vi.fn(async () => ({
      canceled: false,
      filePaths: ['C:\\Users\\sky\\discarded-meal.jpg'],
      baseDir: null,
    }));
    const saveManagedMediaFileMock = vi.fn(async () => ({
      filePath: 'C:\\AppData\\LifeManager\\media\\diet\\should-not-copy.jpg',
      url: 'lifemanager-file://C/AppData/LifeManager/media/diet/should-not-copy.jpg',
    }));

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        ...(origElectronApi ?? {}),
        selectMedia: selectMediaMock,
        saveManagedMediaFile: saveManagedMediaFileMock,
      },
    });

    try {
      const view = renderCard({ date: '2026-03-01' });

      // 1) 选择照片后点移除 -> 仅预览不拷贝，移除后不落盘
      fireEvent.click(screen.getByTestId('diet-photo-select'));
      expect(await screen.findByAltText('餐食照片预览')).toHaveAttribute(
        'src',
        'file:///C%3A/Users/sky/discarded-meal.jpg',
      );
      expect(saveManagedMediaFileMock).not.toHaveBeenCalled();

      fireEvent.click(screen.getByLabelText('移除照片'));
      expect(screen.queryByAltText('餐食照片预览')).not.toBeInTheDocument();
      expect(saveManagedMediaFileMock).not.toHaveBeenCalled();

      // 2) 再次选择照片后直接切换日期并卸载 -> 全程不拷贝进 media/diet
      fireEvent.click(screen.getByTestId('diet-photo-select'));
      expect(await screen.findByAltText('餐食照片预览')).toBeInTheDocument();
      view.rerender(
        <App>
          <HealthToastProvider>
            <DietQuickEntryCard date="2026-03-02" />
          </HealthToastProvider>
        </App>,
      );
      expect(screen.queryByAltText('餐食照片预览')).not.toBeInTheDocument();
      view.unmount();

      expect(saveManagedMediaFileMock).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: origElectronApi,
      });
    }
  });

  it('LM-020: updates meal type when switching between favorites while preserving user-selected meal type', async () => {
    const favMilk: DietFavorite = {
      id: 'fav-milk',
      name: '牛奶',
      icons: [],
      tags: ['homemade'],
      feeling: 'perfect',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    const favPork: DietFavorite = {
      id: 'fav-pork',
      name: '红烧肉',
      icons: [],
      tags: ['canteen'],
      feeling: 'perfect',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };
    getDBMock.mockResolvedValue({
      dietFavorites: [favMilk, favPork],
      dietRecords: [
        { id: 'r1', date: '2026-02-28', time: '08:00', type: 'breakfast', name: '牛奶', tags: [], feeling: 'perfect', createdAt: '', updatedAt: '2026-02-28T08:00:00.000Z' },
        { id: 'r2', date: '2026-02-28', time: '12:00', type: 'lunch', name: '红烧肉', tags: [], feeling: 'perfect', createdAt: '', updatedAt: '2026-02-28T12:00:00.000Z' },
      ],
    } as never);

    const view = renderCard({ date: '2026-03-01', activeFavorite: null });
    await waitFor(() => {
      expect(screen.getByTestId('fav-manage-trigger')).toHaveTextContent('常吃 (2)');
    });

    view.rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard date="2026-03-01" activeFavorite={favMilk} />
        </HealthToastProvider>
      </App>,
    );
    const nameInput = screen.getByPlaceholderText(/吃了什么/) as HTMLInputElement;
    await waitFor(() => expect(nameInput.value).toBe('牛奶'));
    expect(screen.getByTestId('diet-type-chip-breakfast')).toHaveClass('is-on');

    // 切换常吃到红烧肉后直接提交 -> 应按红烧肉历史餐次 lunch 保存，而不是沿用 breakfast
    view.rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard date="2026-03-01" activeFavorite={favPork} />
        </HealthToastProvider>
      </App>,
    );
    await waitFor(() => expect(nameInput.value).toBe('红烧肉'));
    expect(screen.getByTestId('diet-type-chip-lunch')).toHaveClass('is-on');
    await act(async () => {
      fireEvent.click(screen.getByTestId('diet-submit-btn'));
    });
    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({ name: '红烧肉', type: 'lunch' }),
        expect.any(String),
      );
    });

    // 手动选择晚餐后切换常吃 -> 仍应保留用户手选的晚餐餐次
    fireEvent.click(screen.getByTestId('diet-type-chip-dinner'));
    expect(screen.getByTestId('diet-type-chip-dinner')).toHaveClass('is-on');
    view.rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard date="2026-03-01" activeFavorite={favMilk} />
        </HealthToastProvider>
      </App>,
    );
    await waitFor(() => expect(nameInput.value).toBe('牛奶'));
    expect(screen.getByTestId('diet-type-chip-dinner')).toHaveClass('is-on');
  });

  it('does not invoke stale onSaved or onFavoriteSaved after date switches mid-flight', async () => {
    let resolveMealSave!: (val: { record: DietRecord; records: DietRecord[]; created: boolean }) => void;
    saveDietRecordMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveMealSave = resolve;
      }),
    );

    const onSaved = vi.fn();
    const onFavoriteSaved = vi.fn();
    const view = renderCard({
      date: '2026-03-01',
      onSaved,
      onFavoriteSaved,
    });

    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '在途提交餐' } });
    fireEvent.click(screen.getByTestId('diet-submit-btn'));
    await waitFor(() => {
      expect(saveDietRecordMock).toHaveBeenCalledTimes(1);
    });

    // Switch date while meal save is still in flight
    view.rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard
            date="2026-03-02"
            onSaved={onSaved}
            onFavoriteSaved={onFavoriteSaved}
          />
        </HealthToastProvider>
      </App>,
    );

    await act(async () => {
      resolveMealSave({
        record: {
          id: 'stale-meal-1',
          date: '2026-03-01',
          time: '12:00',
          type: 'lunch',
          name: '在途提交餐',
          icons: [],
          tags: [],
          createdAt: '2026-03-01T12:00:00.000Z',
          updatedAt: '2026-03-01T12:00:00.000Z',
          deletedAt: null,
        },
        records: [],
        created: true,
      });
      await Promise.resolve();
    });
    expect(onSaved).not.toHaveBeenCalled();

    // Same session guard for handleSaveFavorite when date switches mid-flight
    let resolveFavSave!: (val: { record: DietFavorite; records: DietFavorite[]; created: boolean }) => void;
    saveDietFavoriteMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFavSave = resolve;
      }),
    );
    fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '在途收藏菜' } });
    fireEvent.click(screen.getByTestId('diet-save-fav'));
    await waitFor(() => {
      expect(saveDietFavoriteMock).toHaveBeenCalledTimes(1);
    });

    view.rerender(
      <App>
        <HealthToastProvider>
          <DietQuickEntryCard
            date="2026-03-03"
            onSaved={onSaved}
            onFavoriteSaved={onFavoriteSaved}
          />
        </HealthToastProvider>
      </App>,
    );

    await act(async () => {
      resolveFavSave({
        record: {
          id: 'stale-fav-1',
          name: '在途收藏菜',
          icons: [],
          tags: [],
          createdAt: '2026-03-02T12:00:00.000Z',
          updatedAt: '2026-03-02T12:00:00.000Z',
          deletedAt: null,
          lastUsedAt: null,
        },
        records: [],
        created: true,
      });
      await Promise.resolve();
    });
    expect(onFavoriteSaved).not.toHaveBeenCalled();
  });
});
