import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Select, Space, Table } from 'antd';
import { importSleepCsvBatch } from '../../../commands/wellness';
import { PaperModal, paperFloatingPanelClassNames } from '../../../components/paper';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import {
  decodeCsvBuffer,
  parseCsvTable,
  parseMappedSleepCsvWithStats,
  parseVendorSleepCsvWithStats,
  type ParsedCsvTable,
  type SleepImportColumnMapping,
} from '../../../services/sleepImport';
import type {
  SleepImportRowDraft,
  SleepImportVendor,
  SleepRecord,
} from '../../../types';
import { isActiveSyncEntity } from '../../../utils/syncFilters';
import { normalizeDayStartHour } from '../../../utils/logicalDate';
import { DSButton, FigmaIcon } from '../../../components/design-system';

/* 睡眠 CSV 导入弹窗（原型 #health-csv-dialog 壳 24720-24745 + 现状真实解析导入流程全量迁入）。
   三来源：华为 / 小米 / 通用表格手动映射（7 列映射 + 预览）；合并写入与冲突统计保留；
   不引入原型演示假数据（铁律 3）。 */

export const MAX_SLEEP_CSV_FILE_BYTES = 10 * 1024 * 1024;
const MAX_PREVIEW_ROWS = 200;

const getColumnOptions = (headers: string[]) =>
  headers.map((header) => ({ label: header, value: header }));

const buildInitialMapping = (headers: string[]): SleepImportColumnMapping => {
  const sleepLatencyMinutes = headers.find((item) => /入睡耗时|latency/i.test(item));
  const nightAwakenings = headers.find((item) => /夜醒|清醒|awaken/i.test(item));
  const wakeEnergy = headers.find((item) => /精力|energy/i.test(item));
  const metricColumns = new Set(
    [sleepLatencyMinutes, nightAwakenings, wakeEnergy].filter((value): value is string => Boolean(value)),
  );
  return {
    date: headers.find((item) => /日期|date/i.test(item)) ?? '',
    bedTime: headers.find((item) => !metricColumns.has(item) && /入睡|开始|bed|start/i.test(item) && !/耗时|latency/i.test(item)) ?? '',
    wakeTime: headers.find((item) => !metricColumns.has(item) && /起床|醒|结束|wake|end/i.test(item) && !/夜醒|次数|精力|awaken|energy/i.test(item)) ?? '',
    quality: headers.find((item) => /质量|评分|score|quality/i.test(item)),
    memo: headers.find((item) => /备注|memo|note/i.test(item)),
    sleepLatencyMinutes,
    nightAwakenings,
    wakeEnergy,
  };
};

interface SleepCsvImportModalProps {
  open: boolean;
  onClose: () => void;
}

const SleepCsvImportModal: React.FC<SleepCsvImportModalProps> = ({ open, onClose }) => {
  const { message } = App.useApp();
  const [, setRecords] = useState<SleepRecord[]>([]);
  const [importVendor, setImportVendor] = useState<SleepImportVendor>('huawei');
  const [parsedTable, setParsedTable] = useState<ParsedCsvTable | null>(null);
  const [pendingDrafts, setPendingDrafts] = useState<SleepImportRowDraft[]>([]);
  const [mappingMode, setMappingMode] = useState(false);
  const [columnMapping, setColumnMapping] = useState<SleepImportColumnMapping>({
    date: '',
    bedTime: '',
    wakeTime: '',
  });
  const [importing, setImporting] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const importingRef = useRef(false);
  const fileLoadSeqRef = useRef(0);
  const isOpenRef = useRef(open);
  isOpenRef.current = open;
  const vendorRef = useRef<SleepImportVendor>(importVendor);
  vendorRef.current = importVendor;
  const [importReport, setImportReport] = useState<string>('');
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [parseSkippedCount, setParseSkippedCount] = useState(0);
  const [pickedFileName, setPickedFileName] = useState<string>('');
  const [dayStartHour, setDayStartHour] = useState(0);
  const dayStartHourRef = useRef(0);
  dayStartHourRef.current = dayStartHour;
  const mappingScrollbar = useTransientScrollbar();
  const previewScrollbar = useTransientScrollbar();
  const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };
  const previewRows = useMemo(
    () => pendingDrafts.slice(0, MAX_PREVIEW_ROWS).map((item, index) => ({
      ...item,
      __rowKey: `${item.date}:${item.bedTime}:${item.wakeTime}:${index}`,
    })),
    [pendingDrafts],
  );

  const fetchRecords = useCallback(async () => {
    try {
      const db = await getDB();
      setRecords((db.sleepRecords ?? []).filter(isActiveSyncEntity));
      const nextDayStart = normalizeDayStartHour(db.settings?.schedule?.dayStartHour);
      dayStartHourRef.current = nextDayStart;
      setDayStartHour(nextDayStart);
    } catch (error) {
      console.error('Failed to fetch sleep records', error);
    }
  }, []);

  const clearImportSession = useCallback(() => {
    fileLoadSeqRef.current += 1;
    setLoadingFile(false);
    setParsedTable(null);
    setPendingDrafts([]);
    setMappingMode(false);
    setColumnMapping({ date: '', bedTime: '', wakeTime: '' });
    setImportReport('');
    setParseWarnings([]);
    setParseSkippedCount(0);
    setPickedFileName('');
  }, []);

  useEffect(() => {
    if (!open) {
      clearImportSession();
      return;
    }
    void fetchRecords();
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string } | undefined;
      if (detail?.key === 'sleepRecords') {
        void fetchRecords();
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler);
  }, [clearImportSession, fetchRecords, open]);

  const handleClose = () => {
    if (importingRef.current) return;
    clearImportSession();
    onClose();
  };

  const handleFileLoad = async (file: File) => {
    if (file.size > MAX_SLEEP_CSV_FILE_BYTES) {
      message.error('CSV 文件过大（上限 10 MB），请裁剪后重试');
      clearImportSession();
      return;
    }
    const seq = ++fileLoadSeqRef.current;
    setLoadingFile(true);
    setParsedTable(null);
    setPendingDrafts([]);
    setMappingMode(false);
    setParseWarnings([]);
    setParseSkippedCount(0);
    setImportReport('正在读取 CSV 文件…');
    try {
      let text: string;
      let encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030' = 'utf-8';
      if (typeof file.arrayBuffer === 'function') {
        const buffer = await file.arrayBuffer();
        const decoded = decodeCsvBuffer(buffer);
        text = decoded.text;
        encoding = decoded.encoding;
      } else {
        text = await file.text();
      }
      if (!isOpenRef.current || seq !== fileLoadSeqRef.current) return;
      const table = parseCsvTable(text);
      if (table.headers.length === 0 || table.rows.length === 0) {
        message.error(table.warnings?.[0] || 'CSV 内容为空或格式无效');
        clearImportSession();
        return;
      }

      const activeVendor = vendorRef.current;
      setParsedTable(table);
      setColumnMapping(buildInitialMapping(table.headers));
      const encodingNote = encoding !== 'utf-8'
        ? `（已自动按 ${encoding.toUpperCase()} 编码解码）`
        : '';
      const vendorResult = activeVendor === 'mapped'
        ? null
        : parseVendorSleepCsvWithStats(activeVendor, table, dayStartHourRef.current);
      if (vendorResult && vendorResult.drafts.length > 0) {
        setPendingDrafts(vendorResult.drafts);
        setMappingMode(false);
        setParseSkippedCount(vendorResult.skippedCount);
        setParseWarnings([...(table.warnings ?? []), ...vendorResult.warnings]);
        const skippedSummary = vendorResult.skippedCount > 0
          ? `，已跳过 ${vendorResult.skippedCount} 行无效或未来日期记录`
          : '';
        setImportReport(
          `已按${activeVendor === 'huawei' ? '华为' : '小米'}格式自动识别出 ${vendorResult.drafts.length} 条记录${skippedSummary}。${encodingNote}`,
        );
        return;
      }

      if (vendorResult && vendorResult.drafts.length === 0) {
        setPendingDrafts([]);
        setMappingMode(false);
        setParseSkippedCount(vendorResult.skippedCount);
        setParseWarnings([...(table.warnings ?? []), ...vendorResult.warnings]);
        setImportReport(
          `已识别为${activeVendor === 'huawei' ? '华为' : '小米'}格式，但共 ${vendorResult.skippedCount} 行均因无效时间或未来日期被过滤，暂无可导入记录。${encodingNote}`,
        );
        return;
      }

      setPendingDrafts([]);
      setParseSkippedCount(0);
      setParseWarnings(table.warnings ?? []);
      setMappingMode(true);
      setImportReport(`未能自动识别格式，请手动对应各列后生成预览。${encodingNote}`);
    } catch (error) {
      if (!isOpenRef.current || seq !== fileLoadSeqRef.current) return;
      console.error('Failed to read sleep csv file', error);
      message.error('读取 CSV 文件失败');
      clearImportSession();
    } finally {
      if (seq === fileLoadSeqRef.current) {
        setLoadingFile(false);
      }
    }
  };

  const handleColumnMappingChange = <K extends keyof SleepImportColumnMapping>(
    key: K,
    value: SleepImportColumnMapping[K],
  ) => {
    setColumnMapping((current) => ({ ...current, [key]: value }));
    setPendingDrafts([]);
    setParseSkippedCount(0);
    setParseWarnings(parsedTable?.warnings ?? []);
    if (pendingDrafts.length > 0) {
      setImportReport('列对应已修改，请重新点击「生成预览」后再导入。');
    }
  };

  const buildMappedPreview = () => {
    if (!parsedTable || importingRef.current) {
      return;
    }

    if (!columnMapping.date || !columnMapping.bedTime || !columnMapping.wakeTime) {
      setPendingDrafts([]);
      setParseSkippedCount(0);
      setImportReport('请先完成日期、入睡时间、起床时间列的对应后再生成预览。');
      message.warning('请先完成日期、入睡时间、起床时间列的对应');
      return;
    }

    const mappedResult = parseMappedSleepCsvWithStats(parsedTable, columnMapping, dayStartHourRef.current);
    setParseWarnings([...(parsedTable.warnings ?? []), ...mappedResult.warnings]);
    if (mappedResult.drafts.length === 0) {
      setPendingDrafts([]);
      setParseSkippedCount(mappedResult.skippedCount);
      setImportReport(
        mappedResult.skippedCount > 0
          ? `按当前列对应没有识别到有效睡眠记录（已过滤 ${mappedResult.skippedCount} 行无效数据），请调整列对应后重试。`
          : '按当前列对应没有识别到有效睡眠记录，请调整列对应后重试。',
      );
      message.warning('按当前列对应没有识别到有效睡眠记录');
      return;
    }

    setPendingDrafts(mappedResult.drafts);
    setParseSkippedCount(mappedResult.skippedCount);
    setMappingMode(true);
    const skippedSummary = mappedResult.skippedCount > 0
      ? `（已过滤 ${mappedResult.skippedCount} 行无效或未来日期记录）`
      : '';
    setImportReport(`已按手动对应生成 ${mappedResult.drafts.length} 条预览记录${skippedSummary}。`);
  };

  const handleConfirmImport = async () => {
    if (!open || importingRef.current) return;
    if (pendingDrafts.length === 0) {
      message.warning('请先生成可导入的记录预览');
      return;
    }

    importingRef.current = true;
    try {
      setImporting(true);
      const nowIso = new Date().toISOString();
      const { savedRecords, result } = dayStartHourRef.current !== 0
        ? await importSleepCsvBatch(pendingDrafts, nowIso, { dayStartHour: dayStartHourRef.current })
        : await importSleepCsvBatch(pendingDrafts, nowIso);
      const totalSkipped = parseSkippedCount + result.skipped;

      if (savedRecords.length === 0 && result.created === 0 && result.updated === 0) {
        message.warning(
          totalSkipped > 0
            ? `没有可导入的新睡眠记录（已跳过 ${totalSkipped} 条无效或无需变更的记录）`
            : '没有可导入的新睡眠记录',
        );
        return;
      }

      const conflictNote = result.conflicts.length > 0 ? `（冲突合并 ${result.conflicts.length} 条）` : '';
      const skippedNote = totalSkipped > 0 ? `，跳过 ${totalSkipped}` : '';
      message.success(`导入完成：新增 ${result.created}，更新 ${result.updated}${skippedNote}${conflictNote}`);
      clearImportSession();
      await fetchRecords();
      onClose();
    } catch (error) {
      console.error('Failed to import sleep csv', error);
      message.error('导入失败');
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  };

  return (
    <PaperModal
      className="sleep-csv-paper-modal"
      title="导入手表 / 手环睡眠 CSV"
      open={open}
      onClose={handleClose}
      closeDisabled={importing}
      kind="form"
      size="compact"
      width={520}
      closeLabel="关闭 CSV 导入"
      dataTestId="sleep-csv-import-paper-modal"
      fixedFooter
      footer={[
        <DSButton key="cancel" mode="outlined" intent="solid" disabled={importing} onClick={handleClose}>
          取消
        </DSButton>,
        <DSButton
          key="confirm"
          icon={<FigmaIcon name="refresh" size={14} />}
          disabled={pendingDrafts.length === 0 || importing || loadingFile}
          loading={importing || loadingFile}
          onClick={() => void handleConfirmImport()}
          data-testid="sleep-csv-import-confirm"
        >
          {pendingDrafts.length > 0 ? `导入 ${pendingDrafts.length} 条记录` : '确认导入'}
        </DSButton>,
      ]}
    >
      <div className="paper-form-stack">
        <section className="paper-section-card sleep-csv-fields">
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            <div className="sleep-csv-field">
              <label className="sleep-csv-field__label" htmlFor="sleep-csv-vendor">设备来源</label>
              <Select<SleepImportVendor>
                id="sleep-csv-vendor"
                value={importVendor}
                disabled={importing || loadingFile}
                classNames={selectClassNames}
                style={{ width: '100%' }}
                onChange={(value) => {
                  setImportVendor(value);
                  clearImportSession();
                }}
                options={[
                  { label: '华为运动健康', value: 'huawei' },
                  { label: '小米运动健康', value: 'xiaomi' },
                  { label: '通用表格手动对应列', value: 'mapped' },
                ]}
              />
            </div>
            <div className="sleep-csv-field">
              <span className="sleep-csv-field__label" id="sleep-csv-file-label">选择 CSV 文件</span>
              {/* 原型 24735-24737 是原生文件选择控件（「选择文件｜未选择任何文件」组合样式）。
                  这里用可视组合控件 + 隐藏原生 input 复刻：原生控件按钮文案跟随浏览器语言，
                  Electron 下可能渲染成英文，为保中文界面文字改为自制组合样式。 */}
              <label className="sleep-csv-filepick" htmlFor="sleep-csv-file-input">
                <span className="sleep-csv-filepick__btn">选择文件</span>
                <span className="sleep-csv-filepick__name">{pickedFileName || '未选择任何文件'}</span>
                <input
                  id="sleep-csv-file-input"
                  className="sleep-csv-filepick__input"
                  type="file"
                  accept=".csv,text/csv"
                  disabled={importing || loadingFile}
                  aria-labelledby="sleep-csv-file-label"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) {
                      setPickedFileName(file.name);
                      void handleFileLoad(file);
                    }
                    // 允许重复选择同一文件：清掉 value 让 change 事件可再次触发。
                    event.target.value = '';
                  }}
                />
              </label>
            </div>

            {importReport ? <Alert type="info" showIcon title={importReport} /> : null}
            {parseWarnings.length > 0 ? (
              <Alert
                type="warning"
                showIcon
                title={parseWarnings.join('；')}
                data-testid="sleep-csv-parse-warning"
              />
            ) : null}

            {mappingMode && parsedTable ? (
              <div
                className={`sleep-csv-mapping ${mappingScrollbar.scrollbarClassName}`}
                onScroll={mappingScrollbar.handleScroll}
              >
                <div className="sleep-csv-mapping-grid">
                  <Select
                    allowClear
                    disabled={importing}
                    placeholder="日期列"
                    value={columnMapping.date || undefined}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => handleColumnMappingChange('date', value ?? '')}
                  />
                  <Select
                    allowClear
                    disabled={importing}
                    placeholder="入睡时间列"
                    value={columnMapping.bedTime || undefined}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => handleColumnMappingChange('bedTime', value ?? '')}
                  />
                  <Select
                    allowClear
                    disabled={importing}
                    placeholder="起床时间列"
                    value={columnMapping.wakeTime || undefined}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => handleColumnMappingChange('wakeTime', value ?? '')}
                  />
                  <Select
                    allowClear
                    disabled={importing}
                    placeholder="质量列"
                    value={columnMapping.quality}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => handleColumnMappingChange('quality', value)}
                  />
                  <Select
                    allowClear
                    disabled={importing}
                    placeholder="精力列"
                    value={columnMapping.wakeEnergy}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => handleColumnMappingChange('wakeEnergy', value)}
                  />
                  <Select
                    allowClear
                    disabled={importing}
                    placeholder="入睡耗时"
                    value={columnMapping.sleepLatencyMinutes}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => handleColumnMappingChange('sleepLatencyMinutes', value)}
                  />
                  <Select
                    allowClear
                    disabled={importing}
                    placeholder="夜醒次数"
                    value={columnMapping.nightAwakenings}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => handleColumnMappingChange('nightAwakenings', value)}
                  />
                  <Select
                    allowClear
                    disabled={importing}
                    placeholder="备注列"
                    value={columnMapping.memo}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => handleColumnMappingChange('memo', value)}
                  />
                </div>
                <DSButton
                  mode="outlined"
                  intent="solid"
                  disabled={importing || loadingFile}
                  onClick={buildMappedPreview}
                  data-testid="sleep-csv-build-preview"
                >
                  生成预览
                </DSButton>
              </div>
            ) : null}

            {pendingDrafts.length > 0 ? (
              <div
                data-testid="sleep-csv-import-preview"
                className={`sleep-csv-preview ${previewScrollbar.scrollbarClassName}`}
                onScroll={previewScrollbar.handleScroll}
              >
                {pendingDrafts.length > MAX_PREVIEW_ROWS ? (
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 8 }}
                    title={`共解析 ${pendingDrafts.length} 条记录，为保证流畅仅预览前 ${MAX_PREVIEW_ROWS} 条（确认导入时会处理全部记录）。`}
                  />
                ) : null}
                <Table<SleepImportRowDraft & { __rowKey: string }>
                  size="small"
                  rowKey="__rowKey"
                  pagination={{
                    pageSize: 50,
                    showSizeChanger: false,
                    hideOnSinglePage: true,
                  }}
                  dataSource={previewRows}
                  columns={[
                    { title: '日期', dataIndex: 'date', width: 110 },
                    { title: '入睡', dataIndex: 'bedTime', width: 82 },
                    { title: '起床', dataIndex: 'wakeTime', width: 82 },
                    {
                      title: '质量',
                      dataIndex: 'quality',
                      width: 70,
                      render: (value: SleepImportRowDraft['quality']) => value ?? '-',
                    },
                    {
                      title: '精力',
                      dataIndex: 'wakeEnergy',
                      width: 70,
                      render: (value: SleepImportRowDraft['wakeEnergy']) => value ?? '-',
                    },
                  ]}
                />
              </div>
            ) : null}
          </Space>
        </section>
      </div>
    </PaperModal>
  );
};

export default SleepCsvImportModal;
