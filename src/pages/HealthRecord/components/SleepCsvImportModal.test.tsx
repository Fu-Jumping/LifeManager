import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SleepImportRowDraft, SleepRecord } from '../../../types';
import SleepCsvImportModal from './SleepCsvImportModal';

const { getDBMock, importSleepCsvBatchMock } = vi.hoisted(() => ({
  getDBMock: vi.fn(),
  importSleepCsvBatchMock: vi.fn(async (drafts: SleepImportRowDraft[], nowIso = new Date().toISOString()) => {
    const savedRecords: SleepRecord[] = drafts.map((draft, index) => ({
      id: `imported-${index + 1}`,
      date: draft.date,
      bedTime: draft.bedTime,
      wakeTime: draft.wakeTime,
      duration: 450,
      quality: draft.quality ?? 3,
      tags: [],
      memo: draft.memo,
      sleepLatencyMinutes: draft.sleepLatencyMinutes,
      nightAwakenings: draft.nightAwakenings,
      wakeEnergy: draft.wakeEnergy,
      naps: [],
      source: draft.source ?? 'import-mapped',
      sourceUpdatedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    }));
    return {
      savedRecords,
      records: savedRecords,
      result: {
        created: savedRecords.length,
        updated: 0,
        skipped: 0,
        conflicts: [],
      },
    };
  }),
}));

vi.mock('../../../commands/wellness', () => ({
  importSleepCsvBatch: importSleepCsvBatchMock,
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

  it('parses a vendor csv, previews rows, and writes merged records in a single saveSleepRecordsBatch call', async () => {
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
      expect(importSleepCsvBatchMock).toHaveBeenCalledTimes(1);
    });
    expect(importSleepCsvBatchMock.mock.calls[0][0]).toHaveLength(2);
    expect(importSleepCsvBatchMock.mock.calls[0][0][0]).toEqual(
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

  it('paginates large CSV previews at 50 rows per page and constrains preview scroll height in CSS', async () => {
    const rows = Array.from({ length: 65 }, (_, index) => {
      const month = index < 20 ? '03' : (index < 45 ? '04' : '05');
      const dayNum = index < 20 ? index + 1 : (index < 45 ? index - 19 : index - 44);
      const day = String(dayNum).padStart(2, '0');
      return `2026-${month}-${day},23:00,07:00,4,10,0,4,day-${index + 1}`;
    });
    const largeCsv = [
      '日期,入睡时间,起床时间,睡眠质量,入睡耗时,夜醒次数,起床精力,备注',
      ...rows,
    ].join('\n');

    render(
      <App>
        <SleepCsvImportModal open onClose={vi.fn()} />
      </App>,
    );

    await screen.findByText('导入手表 / 手环睡眠 CSV');
    await loadCsv(largeCsv);

    const preview = await screen.findByTestId('sleep-csv-import-preview');
    expect(preview.querySelectorAll('tbody tr.ant-table-row')).toHaveLength(50);
    expect(preview.querySelector('.ant-pagination')).not.toBeNull();

    const nodeProcess = process as NodeJS.Process & {
      getBuiltinModule?: (name: 'fs') => typeof import('node:fs');
    };
    const cssText = nodeProcess.getBuiltinModule?.('fs').readFileSync(
      'src/pages/HealthRecord/HealthRecordScene.css',
      'utf8',
    ) ?? '';
    expect(cssText).toMatch(/\.sleep-csv-preview\s*\{[^}]*max-height:\s*280px;[^}]*overflow-y:\s*auto;/s);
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

    // 手动映射区出现（8 列映射，含备注列），且初始映射已按表头自动匹配（三个必填列全部命中，无占位符）
    await waitFor(() => {
      expect(document.querySelector('.sleep-csv-mapping-grid')).not.toBeNull();
    });
    const mappingGrid = document.querySelector('.sleep-csv-mapping-grid');
    expect(mappingGrid?.querySelectorAll('.ant-select')).toHaveLength(8);
    expect(mappingGrid?.textContent).toContain('睡眠日期');
    expect(mappingGrid?.textContent).toContain('入睡时刻');
    expect(mappingGrid?.textContent).toContain('醒来时刻');

    fireEvent.click(screen.getByTestId('sleep-csv-build-preview'));
    expect(await screen.findByText(/已按手动对应生成 1 条预览记录/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sleep-csv-import-confirm'));
    await waitFor(() => {
      expect(importSleepCsvBatchMock).toHaveBeenCalledTimes(1);
    });
    expect(importSleepCsvBatchMock.mock.calls[0][0][0]).toEqual(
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

  it('handles file read failures gracefully, sets aria-labelledby on file input, and merges against fresh getDB on confirm', async () => {
    render(
      <App>
        <SleepCsvImportModal open onClose={vi.fn()} />
      </App>,
    );

    await screen.findByText('导入手表 / 手环睡眠 CSV');
    const fileInput = document.getElementById('sleep-csv-file-input') as HTMLInputElement;
    expect(fileInput).toHaveAttribute('aria-labelledby', 'sleep-csv-file-label');

    // 文件读取异常不崩且清空状态
    const brokenFile = new File(['bad'], 'broken.csv', { type: 'text/csv' });
    Object.defineProperty(brokenFile, 'arrayBuffer', {
      value: vi.fn().mockRejectedValue(new Error('read error')),
    });
    Object.defineProperty(brokenFile, 'text', {
      value: vi.fn().mockRejectedValue(new Error('read error')),
    });
    fireEvent.change(fileInput, { target: { files: [brokenFile] } });
    expect(await screen.findByText('读取 CSV 文件失败')).toBeInTheDocument();

    // 正常加载后，导入确认时调用原子 importSleepCsvBatch 命令
    await loadCsv(HUAWEI_CSV);
    await screen.findByTestId('sleep-csv-import-preview');
    fireEvent.click(screen.getByTestId('sleep-csv-import-confirm'));
    await waitFor(() => {
      expect(importSleepCsvBatchMock).toHaveBeenCalledTimes(1);
    });
  });

  it('HLTHSTAT-4: parses mid-field quotes without row loss and surfaces warning banner on unclosed quotes', async () => {
    render(
      <App>
        <SleepCsvImportModal open onClose={vi.fn()} />
      </App>,
    );

    await screen.findByText('导入手表 / 手环睡眠 CSV');

    const midQuoteCsv = [
      '日期,入睡时间,起床时间,睡眠质量,备注',
      '2026-05-08,23:00,07:00,4,看27"显示器太晚',
      '2026-05-09,23:10,07:10,5,正常睡觉',
    ].join('\n');
    await loadCsv(midQuoteCsv);

    expect(await screen.findByText(/已按华为格式自动识别出 2 条记录/)).toBeInTheDocument();
    expect(screen.queryByTestId('sleep-csv-parse-warning')).not.toBeInTheDocument();

    const unclosedQuoteCsv = [
      '日期,入睡时间,起床时间,睡眠质量,备注',
      '2026-05-08,23:00,07:00,4,"未闭合引号',
      '2026-05-09,23:10,07:10,5,恢复的正常记录',
    ].join('\n');
    await loadCsv(unclosedQuoteCsv);

    expect(await screen.findByText(/已按华为格式自动识别出 2 条记录/)).toBeInTheDocument();
    expect(await screen.findByTestId('sleep-csv-parse-warning')).toHaveTextContent('第 2 行');
  });

  it('HLTHSTAT-5: immediately clears pendingDrafts when column mappings change or preview validation fails', async () => {
    render(
      <App>
        <SleepCsvImportModal open onClose={vi.fn()} />
      </App>,
    );

    await screen.findByText('导入手表 / 手环睡眠 CSV');

    const mappedCsv = [
      '睡眠日期,入睡时刻,醒来时刻,纯文字栏',
      '2026-05-09,23:00,06:30,非日期文本',
    ].join('\n');
    await loadCsv(mappedCsv);

    await waitFor(() => {
      expect(document.querySelector('.sleep-csv-mapping-grid')).not.toBeNull();
    });

    // 先生成有效预览 → 导入按钮变为可用
    fireEvent.click(screen.getByTestId('sleep-csv-build-preview'));
    expect(await screen.findByTestId('sleep-csv-import-preview')).toBeInTheDocument();
    expect(screen.getByTestId('sleep-csv-import-confirm')).not.toBeDisabled();

    // 任一列映射变更后，必须立即清空旧预览并禁用导入按钮
    const mappingSelects = Array.from(
      document.querySelectorAll('.sleep-csv-mapping-grid .ant-select'),
    ) as HTMLElement[];
    expect(mappingSelects).toHaveLength(8);

    const pickOptionFromSelect = async (selectEl: HTMLElement, optionText: string) => {
      const target = (selectEl.querySelector('.ant-select-selector') as HTMLElement | null) ?? selectEl;
      const beforeCount = document.querySelectorAll('.ant-select-dropdown').length;
      fireEvent.mouseDown(target);
      let option: HTMLElement | undefined;
      await waitFor(() => {
        const allDropdowns = Array.from(
          document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden)'),
        ) as HTMLElement[];
        expect(allDropdowns.length).toBeGreaterThan(beforeCount);
        const targetDropdown = allDropdowns[allDropdowns.length - 1];
        const visibleOptions = Array.from(
          targetDropdown.querySelectorAll('.ant-select-item-option'),
        ) as HTMLElement[];
        option = visibleOptions.find((node) => node.textContent?.trim() === optionText);
        expect(option).toBeTruthy();
      });
      fireEvent.click(option!);
    };

    // 修改「备注列」（第 8 个 Select）也必须立即作废旧预览
    await pickOptionFromSelect(mappingSelects[7], '纯文字栏');

    await waitFor(() => {
      expect(screen.queryByTestId('sleep-csv-import-preview')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('sleep-csv-import-confirm')).toBeDisabled();

    // 重新生成有效预览后再把「日期列」改到无有效日期的「纯文字栏」并点击生成预览 → 预览保持为空、导入禁用
    fireEvent.click(screen.getByTestId('sleep-csv-build-preview'));
    expect(await screen.findByTestId('sleep-csv-import-preview')).toBeInTheDocument();
    expect(screen.getByTestId('sleep-csv-import-confirm')).not.toBeDisabled();

    await pickOptionFromSelect(mappingSelects[0], '纯文字栏');

    await waitFor(() => {
      expect(screen.queryByTestId('sleep-csv-import-preview')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('sleep-csv-import-confirm')).toBeDisabled();

    fireEvent.click(screen.getByTestId('sleep-csv-build-preview'));
    expect(await screen.findByText('按当前列对应没有识别到有效睡眠记录')).toBeInTheDocument();
    expect(screen.queryByTestId('sleep-csv-import-preview')).not.toBeInTheDocument();
    expect(screen.getByTestId('sleep-csv-import-confirm')).toBeDisabled();

    // 清除必填「日期列」后点击生成预览 → 同样保持禁用且不导入
    const dateClearBtn = mappingSelects[0].querySelector('.ant-select-clear') as HTMLElement | null;
    expect(dateClearBtn).not.toBeNull();
    fireEvent.mouseDown(dateClearBtn!);
    fireEvent.click(dateClearBtn!);
    fireEvent.click(screen.getByTestId('sleep-csv-build-preview'));
    expect(await screen.findByText('请先完成日期、入睡时间、起床时间列的对应')).toBeInTheDocument();
    expect(screen.queryByTestId('sleep-csv-import-preview')).not.toBeInTheDocument();
    expect(screen.getByTestId('sleep-csv-import-confirm')).toBeDisabled();
    expect(importSleepCsvBatchMock).not.toHaveBeenCalled();
  });

  it('T11-02 & T11-03: decodes GB18030 Chinese CSVs, handles space-before-quote, and reports skipped row counts', async () => {
    render(
      <App>
        <SleepCsvImportModal open onClose={vi.fn()} />
      </App>,
    );

    await screen.findByText('导入手表 / 手环睡眠 CSV');

    // GB18030 编码的华为格式 CSV（含有效行 + 1 条无效日期行）
    const gbkBytes = new Uint8Array([
      0xc8, 0xd5, 0xc6, 0xda, 0x2c, // 日期,
      0xc8, 0xeb, 0xcb, 0xaf, 0xca, 0xb1, 0xbc, 0xe4, 0x2c, // 入睡时间,
      0xc6, 0xf0, 0xb4, 0xb2, 0xca, 0xb1, 0xbc, 0xe4, 0x2c, // 起床时间,
      0xb1, 0xb8, 0xd7, 0xa2, 0x0a, // 备注\n
      0x32, 0x30, 0x32, 0x36, 0x2d, 0x30, 0x35, 0x2d, 0x30, 0x39, 0x2c, 0x20, // 2026-05-09, 
      0x32, 0x33, 0x3a, 0x32, 0x30, 0x2c, // 23:20,
      0x30, 0x36, 0x3a, 0x35, 0x30, 0x2c, 0x20, // 06:50, 
      0x22, 0xd4, 0xe7, 0xcb, 0xaf, 0x2c, 0x20, 0xc3, 0xce, 0xb6, 0xe0, 0x22, 0x0a, // "早睡, 梦多"\n
      0x32, 0x30, 0x32, 0x36, 0x2d, 0x30, 0x32, 0x2d, 0x33, 0x30, 0x2c, // 2026-02-30,
      0x32, 0x33, 0x3a, 0x30, 0x30, 0x2c, 0x30, 0x37, 0x3a, 0x30, 0x30, 0x2c, 0x62, 0x61, 0x64,
    ]);
    const gbkFile = new File([gbkBytes], 'huawei-gbk.csv', { type: 'text/csv' });
    const uploadInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(uploadInput, { target: { files: [gbkFile] } });

    expect(await screen.findByText(/已按华为格式自动识别出 1 条记录，已跳过 1 行无效或未来日期记录.*GB18030/)).toBeInTheDocument();
    expect(await screen.findByTestId('sleep-csv-parse-warning')).toHaveTextContent('已过滤 1 行');

    fireEvent.click(screen.getByTestId('sleep-csv-import-confirm'));
    await waitFor(() => {
      expect(importSleepCsvBatchMock).toHaveBeenCalledTimes(1);
    });
    expect(importSleepCsvBatchMock.mock.calls[0][0][0]).toMatchObject({
      date: '2026-05-09',
      bedTime: '23:20',
      wakeTime: '06:50',
      memo: '早睡, 梦多',
    });
    expect(await screen.findByText(/导入完成：新增 1，更新 0，跳过 1/)).toBeInTheDocument();
  });

  it('T11-16: resets preview, filename, and report state when open closes and reopens externally', async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <App>
        <SleepCsvImportModal open onClose={onClose} />
      </App>,
    );

    await screen.findByText('导入手表 / 手环睡眠 CSV');
    await loadCsv(HUAWEI_CSV);
    expect(await screen.findByTestId('sleep-csv-import-preview')).toBeInTheDocument();
    expect(screen.getByText('sleep.csv')).toBeInTheDocument();
    expect(screen.getByTestId('sleep-csv-import-confirm')).not.toBeDisabled();

    // 外部直接把 open 设为 false 再重新打开
    rerender(
      <App>
        <SleepCsvImportModal open={false} onClose={onClose} />
      </App>,
    );
    rerender(
      <App>
        <SleepCsvImportModal open onClose={onClose} />
      </App>,
    );

    await screen.findByText('导入手表 / 手环睡眠 CSV');
    expect(screen.queryByTestId('sleep-csv-import-preview')).not.toBeInTheDocument();
    expect(screen.queryByText('sleep.csv')).not.toBeInTheDocument();
    expect(screen.getByText('未选择任何文件')).toBeInTheDocument();
    expect(screen.getByTestId('sleep-csv-import-confirm')).toBeDisabled();
  });

  it('auto-maps bedTime and wakeTime cleanly without colliding with metric columns (awakenings / 入睡耗时 / 夜醒次数 / 起床精力)', async () => {
    render(
      <App>
        <SleepCsvImportModal open onClose={vi.fn()} />
      </App>,
    );

    await screen.findByText('导入手表 / 手环睡眠 CSV');

    const metricHeaderCsv = [
      '日期,入睡耗时,入睡时刻,夜醒次数,起床精力,起床时刻',
      '2026-05-09,15,23:15,2,4,07:05',
    ].join('\n');
    await loadCsv(metricHeaderCsv);

    await waitFor(() => {
      expect(document.querySelector('.sleep-csv-mapping-grid')).not.toBeNull();
    });

    fireEvent.click(screen.getByTestId('sleep-csv-build-preview'));
    expect(await screen.findByTestId('sleep-csv-import-preview')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sleep-csv-import-confirm'));
    await waitFor(() => {
      expect(importSleepCsvBatchMock).toHaveBeenCalledTimes(1);
    });
    expect(importSleepCsvBatchMock.mock.calls[0][0][0]).toMatchObject({
      date: '2026-05-09',
      bedTime: '23:15',
      wakeTime: '07:05',
      sleepLatencyMinutes: 15,
      nightAwakenings: 2,
      wakeEnergy: 4,
    });
  });
});
