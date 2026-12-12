import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SleepRecord } from '../../../types';
import SleepCsvImportModal from './SleepCsvImportModal';

const { getDBMock, saveSleepRecordMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(),
  saveSleepRecordMock: vi.fn(async (record: SleepRecord) => ({
    record,
    records: [record],
    created: true,
  })),
}));

vi.mock('../../../commands/wellness', () => ({
  saveSleepRecord: saveSleepRecordMock,
}));

vi.mock('../../../services/db', () => ({
  getDB: getDBMock,
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

const HUAWEI_CSV = [
  '日期,入睡时间,起床时间,睡眠质量,入睡耗时,夜醒次数,起床精力,备注',
  '2026-05-09,23:20,06:50,4,12,1,4,手表同步',
  '2026-05-10,00:10,07:10,3,20,2,3,跨午夜',
].join('\n');

const UNKNOWN_CSV = [
  '睡眠日期,入睡时刻,醒来时刻',
  '2026-05-09,23:00,06:30',
].join('\n');

const loadCsv = async (content: string) => {
  const file = new File([content], 'sleep.csv', { type: 'text/csv' });
  const uploadInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  expect(uploadInput).not.toBeNull();
  await waitFor(async () => {
    await fireEvent.change(uploadInput, { target: { files: [file] } });
  });
};

describe('SleepCsvImportModal（CSV 弹窗化，决策 H-3）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDBMock.mockResolvedValue({ sleepRecords: [] });
  });

  it('opens the paper modal with three vendor sources', async () => {
    render(
      <App>
        <SleepCsvImportModal open onClose={vi.fn()} />
      </App>,
    );

    expect(await screen.findByText('导入手表 / 手环睡眠 CSV')).toBeInTheDocument();
    // 两段式字段标签（截图对比 #5/#25/#29：原型「设备来源 / 选择 CSV 文件」各带小标签）
    expect(screen.getByText('设备来源')).toBeInTheDocument();
    const fileLabel = document.getElementById('sleep-csv-file-label');
    expect(fileLabel?.textContent).toContain('选择 CSV 文件');
    // 展开下拉可见三来源选项（含决策新增的「通用表格手动映射」）
    const vendorSelect = document.querySelector('.ant-select') as HTMLElement;
    fireEvent.mouseDown(vendorSelect);
    await screen.findByRole('option', { name: '小米运动健康' });
    expect(screen.getAllByText('华为运动健康').length).toBeGreaterThan(0);
    expect(screen.getAllByText('通用表格手动对应列').length).toBeGreaterThan(0);
    // 确认钮在无预览时禁用，且未选文件时文案保持「确认导入」
    expect(screen.getByTestId('sleep-csv-import-confirm')).toBeDisabled();
    expect(screen.getByTestId('sleep-csv-import-confirm').textContent).toContain('确认导入');
    // 原生文件选择控件的组合样式（原型「选择文件｜未选择任何文件」）
    expect(screen.getByText('选择文件')).toBeInTheDocument();
    expect(screen.getByText('未选择任何文件')).toBeInTheDocument();
  });

  it('parses a vendor csv, previews rows, and writes merged records through saveSleepRecord', async () => {
    const onClose = vi.fn();
    render(
      <App>
        <SleepCsvImportModal open onClose={onClose} />
      </App>,
    );

    await screen.findByText('导入手表 / 手环睡眠 CSV');
    await loadCsv(HUAWEI_CSV);

    expect(await screen.findByText(/已按华为格式自动识别出 2 条记录/)).toBeInTheDocument();
    // 组合控件右侧显示已选文件名
    expect(screen.getByText('sleep.csv')).toBeInTheDocument();

    const preview = await screen.findByTestId('sleep-csv-import-preview');
    expect(preview.textContent).toContain('2026-05-09');
    expect(preview.textContent).toContain('2026-05-10');
    expect(preview.textContent).toContain('23:20');
    expect(preview.textContent).toContain('00:10');

    const confirm = screen.getByTestId('sleep-csv-import-confirm');
    expect(confirm).not.toBeDisabled();
    // 有解析预览时主按钮带条数（原型「导入 2 条记录」）
    expect(confirm.textContent).toContain('导入 2 条记录');
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(2);
    });
    expect(saveSleepRecordMock.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        date: '2026-05-09',
        bedTime: '23:20',
        wakeTime: '06:50',
        source: 'import-huawei',
      }),
    );
    // 合并统计提示（新增 2）
    expect(await screen.findByText(/导入完成：新增 2，更新 0/)).toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });

  it('falls back to the manual mapping mode when the vendor parse fails', async () => {
    render(
      <App>
        <SleepCsvImportModal open onClose={vi.fn()} />
      </App>,
    );

    await screen.findByText('导入手表 / 手环睡眠 CSV');
    await loadCsv(UNKNOWN_CSV);

    expect(await screen.findByText(/未能自动识别格式，请手动对应各列后生成预览/)).toBeInTheDocument();

    // 手动映射区出现（7 列映射），且初始映射已按表头自动匹配（三个必填列全部命中，无占位符）
    await waitFor(() => {
      expect(document.querySelector('.sleep-csv-mapping-grid')).not.toBeNull();
    });
    const mappingGrid = document.querySelector('.sleep-csv-mapping-grid');
    expect(mappingGrid?.querySelectorAll('.ant-select')).toHaveLength(7);
    expect(mappingGrid?.textContent).toContain('睡眠日期');
    expect(mappingGrid?.textContent).toContain('入睡时刻');
    expect(mappingGrid?.textContent).toContain('醒来时刻');

    fireEvent.click(screen.getByTestId('sleep-csv-build-preview'));
    expect(await screen.findByText(/已按手动对应生成 1 条预览记录/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sleep-csv-import-confirm'));
    await waitFor(() => {
      expect(saveSleepRecordMock).toHaveBeenCalledTimes(1);
    });
    expect(saveSleepRecordMock.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        date: '2026-05-09',
        bedTime: '23:00',
        wakeTime: '06:30',
        source: 'import-mapped',
      }),
    );
  });

  it('does not fetch or render anything when closed', () => {
    render(
      <App>
        <SleepCsvImportModal open={false} onClose={vi.fn()} />
      </App>,
    );
    expect(screen.queryByText('导入手表 / 手环睡眠 CSV')).not.toBeInTheDocument();
  });
});
