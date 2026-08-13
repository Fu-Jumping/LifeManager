import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Empty,
  Select,
  Space,
  Table,
  Typography,
  Upload,
} from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import {
  figmaGreenhouseAssetGroups,
  figmaGreenhouseAssets,
} from '../../../assets/figma-greenhouse/figmaAssetManifest';
import { saveSleepRecord } from '../../../commands/wellness';
import { GeneratedEmptyState } from '../../../components/generated-ui-assets/GeneratedEmptyState';
import { greenhouseModalFloatingPanelClassNames } from '../../../components/greenhouse-modal';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import {
  mergeSleepImportBatch,
  parseCsvTable,
  parseMappedSleepCsv,
  parseVendorSleepCsv,
  type ParsedCsvTable,
  type SleepImportColumnMapping,
} from '../../../services/sleepImport';
import { summarizeSleepTrend } from '../../../services/wellnessTrends';
import type {
  SleepImportRowDraft,
  SleepImportVendor,
  SleepRecord,
} from '../../../types';
import { isActiveSyncEntity } from '../../../utils/syncFilters';
import SleepRecordModal from '../../../components/Sleep/SleepRecordModal';
import HealthRecordRangeSwitch from './HealthRecordRangeSwitch';

const { Text, Paragraph } = Typography;
const healthAssets = figmaGreenhouseAssets.health;
const sleepAssets = figmaGreenhouseAssetGroups.health.sleep;

const getHealthAssetUrl = (assetName: keyof typeof healthAssets): string => healthAssets[assetName];

interface SleepHealthSectionProps {
  selectedDate: Dayjs;
  onSelectDate?: (date: Dayjs) => void;
}

const formatDuration = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${m}m`;
};

const getColumnOptions = (headers: string[]) =>
  headers.map((header) => ({ label: header, value: header }));

const buildInitialMapping = (headers: string[]): SleepImportColumnMapping => ({
  date: headers.find((item) => /日期|date/i.test(item)) ?? '',
  bedTime: headers.find((item) => /入睡|开始|bed|start/i.test(item)) ?? '',
  wakeTime: headers.find((item) => /起床|醒|结束|wake|end/i.test(item)) ?? '',
  quality: headers.find((item) => /质量|评分|score|quality/i.test(item)),
  memo: headers.find((item) => /备注|memo|note/i.test(item)),
  sleepLatencyMinutes: headers.find((item) => /入睡耗时|latency/i.test(item)),
  nightAwakenings: headers.find((item) => /夜醒|清醒|awaken/i.test(item)),
  wakeEnergy: headers.find((item) => /精力|energy/i.test(item)),
});

const SleepHealthSection: React.FC<SleepHealthSectionProps> = ({
  selectedDate,
  onSelectDate,
}) => {
  const selectedDateText = selectedDate.format('YYYY-MM-DD');
  const { message } = App.useApp();
  const [records, setRecords] = useState<SleepRecord[]>([]);
  const [editorVisible, setEditorVisible] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);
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
  const [importReport, setImportReport] = useState<string>('');
  const historyScrollbar = useTransientScrollbar();
  const importMappingScrollbar = useTransientScrollbar();
  const importPreviewScrollbar = useTransientScrollbar();
  const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };

  const fetchSleepRecords = useCallback(async () => {
    try {
      const db = await getDB();
      setRecords((db.sleepRecords ?? []).filter(isActiveSyncEntity));
    } catch (error) {
      console.error('Failed to fetch sleep records', error);
    }
  }, []);

  useEffect(() => {
    void fetchSleepRecords();
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as
        | { key?: string; value?: unknown }
        | undefined;
      if (detail?.key !== 'sleepRecords') {
        return;
      }

      if (Array.isArray(detail.value)) {
        setRecords((detail.value as SleepRecord[]).filter(isActiveSyncEntity));
        return;
      }

      void fetchSleepRecords();
    };
    window.addEventListener(DB_UPDATED_EVENT, handler);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler);
  }, [fetchSleepRecords]);

  const selectedRecord = useMemo(
    () => records.find((item) => item.date === selectedDateText) ?? null,
    [records, selectedDateText],
  );

  const trend = useMemo(
    () => summarizeSleepTrend(records, selectedDateText, selectedDateText),
    [records, selectedDateText],
  );

  const historyRecords = useMemo(() => {
    const sorted = records
      .slice()
      .sort((left, right) => right.date.localeCompare(left.date));
    return showAllHistory ? sorted : sorted.slice(0, 14);
  }, [records, showAllHistory]);

  const trendRecords = useMemo(() => records
    .filter((item) => item.date <= selectedDateText)
    .slice()
    .sort((left, right) => left.date.localeCompare(right.date))
    .slice(-7), [records, selectedDateText]);

  const clearImportSession = () => {
    setParsedTable(null);
    setPendingDrafts([]);
    setMappingMode(false);
    setImportReport('');
  };

  const handleFileLoad = async (file: File) => {
    const text = await file.text();
    const table = parseCsvTable(text);
    if (table.headers.length === 0 || table.rows.length === 0) {
      message.error('CSV 内容为空或格式无效');
      clearImportSession();
      return;
    }

    setParsedTable(table);
    setColumnMapping(buildInitialMapping(table.headers));
    const vendorDrafts = importVendor === 'mapped'
      ? []
      : parseVendorSleepCsv(importVendor, table);
    if (vendorDrafts && vendorDrafts.length > 0) {
      setPendingDrafts(vendorDrafts);
      setMappingMode(false);
      setImportReport(`已按 ${importVendor} 固定解析识别 ${vendorDrafts.length} 条记录。`);
      return;
    }

    setPendingDrafts([]);
    setMappingMode(true);
    setImportReport('固定解析失败，请手动映射列后生成预览。');
  };

  const buildMappedPreview = () => {
    if (!parsedTable) {
      return;
    }

    if (!columnMapping.date || !columnMapping.bedTime || !columnMapping.wakeTime) {
      message.warning('请先完成日期、入睡时间、起床时间列映射');
      return;
    }

    const drafts = parseMappedSleepCsv(parsedTable, columnMapping);
    if (drafts.length === 0) {
      message.warning('映射后没有识别到有效睡眠记录');
      return;
    }

    setPendingDrafts(drafts);
    setImportReport(`已通过映射生成 ${drafts.length} 条预览记录。`);
  };

  const handleConfirmImport = async () => {
    if (pendingDrafts.length === 0) {
      message.warning('请先生成可导入的记录预览');
      return;
    }

    try {
      setImporting(true);
      const nowIso = new Date().toISOString();
      const { records: toSave, result } = mergeSleepImportBatch(records, pendingDrafts, nowIso);

      if (toSave.length === 0) {
        message.warning('没有可写入的记录');
        return;
      }

      await Promise.all(toSave.map((record) => saveSleepRecord(record, nowIso)));
      const conflictNote = result.conflicts.length > 0 ? `（冲突合并 ${result.conflicts.length} 条）` : '';
      message.success(`导入完成：新增 ${result.created}，更新 ${result.updated}${conflictNote}`);
      clearImportSession();
      await fetchSleepRecords();
    } catch (error) {
      console.error('Failed to import sleep csv', error);
      message.error('导入失败');
    } finally {
      setImporting(false);
    }
  };

  return (
    <>
      <section className="health-sleep-layout" data-testid="health-sleep-layout">
      <aside
        className="health-record-glass-panel health-sleep-history-panel"
        data-testid="health-sleep-history-panel"
      >
        <div className="health-record-panel-header">
          <div className="health-record-panel-title">
            <img src={getHealthAssetUrl(sleepAssets.history.titleIcon)} alt="" draggable={false} />
            <span>{showAllHistory ? '历史记录(全部)' : '历史记录(最近14天)'}</span>
          </div>
        </div>
        <div
          data-testid="health-sleep-history-scroll"
          className={`health-sleep-history-list ${historyScrollbar.scrollbarClassName}`}
          onScroll={historyScrollbar.handleScroll}
        >
          {historyRecords.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无睡眠历史记录" />
          ) : (
            historyRecords.map((record, index) => {
              const isSelected = record.date === selectedDateText;
              const firstUnselectedIndex = historyRecords.findIndex(
                (item) => item.date !== selectedDateText,
              );
              const moonAsset = isSelected
                ? sleepAssets.history.activeMoon
                : index === firstUnselectedIndex
                  ? sleepAssets.history.inactiveMoon
                  : sleepAssets.history.alternateMoon;
              const recordIconAsset = isSelected
                ? sleepAssets.history.activeRecordIcon
                : index === firstUnselectedIndex
                  ? sleepAssets.history.inactiveRecordIcon
                  : sleepAssets.history.alternateRecordIcon;
              return (
                <button
                  key={record.id}
                  type="button"
                  className={`health-sleep-history-item${isSelected ? ' is-selected' : ''}`}
                  onClick={() => onSelectDate?.(dayjs(record.date))}
                >
                  <img
                    src={getHealthAssetUrl(moonAsset)}
                    alt=""
                    draggable={false}
                  />
                  <span>{record.date}</span>
                  <span>{dayjs(record.date).locale('zh-cn').format('ddd')}</span>
                  <span className="health-sleep-history-item__type">
                    <img
                      src={getHealthAssetUrl(recordIconAsset)}
                      alt=""
                      draggable={false}
                    />
                    睡眠记录
                  </span>
                  {isSelected ? (
                    <img
                      src={getHealthAssetUrl(sleepAssets.panelDecoration)}
                      alt=""
                      className="health-sleep-history-item__chevron"
                      draggable={false}
                    />
                  ) : null}
                </button>
              );
            })
          )}
        </div>
        <div className="health-sleep-history-footer">
          <HealthRecordRangeSwitch
            ariaLabel="睡眠历史显示范围"
            className="health-sleep-history-range"
            value={showAllHistory ? 'all' : 'recent'}
            options={[
              { value: 'recent', label: '近14天' },
              { value: 'all', label: '全部' },
            ]}
            onChange={(value) => setShowAllHistory(value === 'all')}
          />
          <img
            src={getHealthAssetUrl(sleepAssets.history.wateringCan)}
            alt=""
            className="health-sleep-history-panel__decor"
            draggable={false}
          />
        </div>
      </aside>

      <div className="health-sleep-main-column">
        <section
          className="health-record-glass-panel health-sleep-main-panel"
          data-testid="health-sleep-main-panel"
        >
          <div className="health-record-panel-header">
            <div className="health-record-panel-title">
              <img src={getHealthAssetUrl(sleepAssets.mainRecord.titleIcon)} alt="" draggable={false} />
              <span>睡眠主记录</span>
            </div>
          </div>
          <div
            className={`health-sleep-main-card ${
              selectedRecord
                ? 'health-sleep-main-card--has-record'
                : 'health-sleep-main-card--empty'
            }`}
            data-has-record={selectedRecord ? 'true' : 'false'}
            data-density="compact-record"
          >
            <div
              className="health-sleep-main-card__bed-shell"
              data-testid="health-sleep-main-card-bed-fade"
              aria-hidden="true"
            >
              <img
                src={getHealthAssetUrl(sleepAssets.mainRecord.bedBackground)}
                alt=""
                className="health-sleep-main-card__bed"
                draggable={false}
              />
            </div>
            {selectedRecord ? (
              <div className="health-sleep-main-card__content">
                <strong>{`${selectedRecord.bedTime} - ${selectedRecord.wakeTime}`}</strong>
                <div className="health-sleep-main-card__metrics">
                  <span>时长</span>
                  <b>{formatDuration(selectedRecord.duration)}</b>
                  <span>/ 质量</span>
                  <b className="health-sleep-quality">{selectedRecord.quality}</b>
                </div>
                <p>
                  {`起床精力 ${selectedRecord.wakeEnergy ?? '-'}，夜醒 ${selectedRecord.nightAwakenings ?? '-'} 次，入睡耗时 ${selectedRecord.sleepLatencyMinutes ?? '-'} 分钟`}
                </p>
                {(selectedRecord.naps ?? []).length > 0 ? (
                  <p>{`午睡 ${(selectedRecord.naps ?? []).length} 次`}</p>
                ) : null}
              </div>
            ) : (
              <GeneratedEmptyState
                assetName="prop-health-sleep-empty-bed"
                description="当天还没有睡眠记录"
                density="compact"
                className="health-sleep-main-card__empty-state"
              />
            )}
            <Button
              type="primary"
              className={`health-sleep-main-card__edit-button ${
                selectedRecord
                  ? 'health-sleep-main-card__edit-button--record'
                  : 'health-sleep-main-card__edit-button--empty'
              }`}
              onClick={() => setEditorVisible(true)}
            >
              <img
                src={getHealthAssetUrl(sleepAssets.mainRecord.editIcon)}
                alt=""
                draggable={false}
              />
              {selectedRecord ? '编辑睡眠' : '记录睡眠'}
            </Button>
          </div>
        </section>

        <section
          className="health-record-glass-panel health-sleep-import-panel"
          data-testid="health-sleep-import-panel"
        >
          <div className="health-record-panel-header">
            <div className="health-record-panel-title">
              <img src={getHealthAssetUrl(sleepAssets.importPanel.titleIcon)} alt="" draggable={false} />
              <span>手动导入设备CSV</span>
            </div>
          </div>
          <Space orientation="vertical" size={12} className="health-sleep-import-panel__content">
            <Space.Compact className="health-sleep-import-panel__controls">
              <Select<SleepImportVendor>
                value={importVendor}
                classNames={selectClassNames}
                onChange={(value) => {
                  setImportVendor(value);
                  clearImportSession();
                }}
                options={[
                  { label: '华为', value: 'huawei' },
                  { label: '小米', value: 'xiaomi' },
                ]}
              />
              <Upload
                showUploadList={false}
                accept=".csv,text/csv"
                beforeUpload={(file) => {
                  void handleFileLoad(file);
                  return false;
                }}
              >
                <Button icon={<UploadOutlined />}>选择 CSV</Button>
              </Upload>
            </Space.Compact>
            <div className="health-sleep-import-panel__confirm-row">
              <Button
                type="primary"
                block
                className="health-sleep-import-confirm"
                disabled={pendingDrafts.length === 0}
                loading={importing}
                onClick={() => void handleConfirmImport()}
              >
                确认导入
              </Button>
            </div>

            {importReport ? <Alert type="info" showIcon message={importReport} /> : null}

            {mappingMode && parsedTable ? (
              <div
                className={`health-sleep-import-mapping ${importMappingScrollbar.scrollbarClassName}`}
                onScroll={importMappingScrollbar.handleScroll}
              >
                <div className="health-sleep-import-mapping__grid">
                  <Select
                    placeholder="日期列"
                    value={columnMapping.date || undefined}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, date: value }))}
                  />
                  <Select
                    placeholder="入睡时间列"
                    value={columnMapping.bedTime || undefined}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, bedTime: value }))}
                  />
                  <Select
                    placeholder="起床时间列"
                    value={columnMapping.wakeTime || undefined}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, wakeTime: value }))}
                  />
                  <Select
                    allowClear
                    placeholder="质量列"
                    value={columnMapping.quality}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, quality: value }))}
                  />
                  <Select
                    allowClear
                    placeholder="精力列"
                    value={columnMapping.wakeEnergy}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, wakeEnergy: value }))}
                  />
                  <Select
                    allowClear
                    placeholder="入睡耗时"
                    value={columnMapping.sleepLatencyMinutes}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, sleepLatencyMinutes: value }))}
                  />
                  <Select
                    allowClear
                    placeholder="夜醒次数"
                    value={columnMapping.nightAwakenings}
                    options={getColumnOptions(parsedTable.headers)}
                    classNames={selectClassNames}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, nightAwakenings: value }))}
                  />
                </div>
                <Button onClick={buildMappedPreview}>生成预览</Button>
              </div>
            ) : null}

            {pendingDrafts.length > 0 ? (
              <div
                data-testid="health-sleep-import-preview-scroll"
                className={`health-sleep-import-preview ${importPreviewScrollbar.scrollbarClassName}`}
                onScroll={importPreviewScrollbar.handleScroll}
              >
                <Table<SleepImportRowDraft>
                  size="small"
                  rowKey={(item, index) => `${item.date}:${item.bedTime}:${item.wakeTime}:${index}`}
                  pagination={false}
                  dataSource={pendingDrafts}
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
          <img
            src={getHealthAssetUrl(sleepAssets.importPanel.bottomGarden)}
            alt=""
            className="health-sleep-import-panel__garden-decor"
            draggable={false}
          />
          <img
            src={getHealthAssetUrl(sleepAssets.importPanel.lowerDecor)}
            alt=""
            className="health-sleep-import-panel__lower-decor"
            draggable={false}
          />
        </section>
      </div>

      <aside className="health-sleep-side-column">
        <section
          className="health-record-glass-panel health-sleep-trend-panel"
          data-testid="health-sleep-trend-panel"
        >
          <div className="health-record-panel-header">
            <div className="health-record-panel-title">
              <img src={getHealthAssetUrl(sleepAssets.trend.titleIcon)} alt="" draggable={false} />
              <span>睡眠趋势洞察（近七天）</span>
            </div>
          </div>
          <div className="health-sleep-trend-body">
            <div className="health-sleep-trend-copy">
              <Text>{`平均睡眠时长：${trend.averageDurationMinutes !== null ? formatDuration(Math.round(trend.averageDurationMinutes)) : '-'}`}</Text>
              <Text>{`规律性波动：入睡 ±${trend.bedTimeRegularityDeltaMinutes !== null ? Math.round(trend.bedTimeRegularityDeltaMinutes) : '-'} 分钟，起床 ±${trend.wakeTimeRegularityDeltaMinutes !== null ? Math.round(trend.wakeTimeRegularityDeltaMinutes) : '-'} 分钟`}</Text>
              <Text>{`恢复感均值：${trend.wakeEnergyAverage !== null ? trend.wakeEnergyAverage.toFixed(1) : '-'} / 5`}</Text>
              <Text>{`结构总览：夜间 ${(trend.totalNightMinutes / 60).toFixed(1)}h，午睡 ${(trend.totalNapMinutes / 60).toFixed(1)}h`}</Text>
              <Paragraph type="secondary">{`建议：${trend.suggestion}`}</Paragraph>
            </div>
            <div className="health-sleep-trend-chart" aria-label="近七天睡眠时长">
              {[12, 8, 4, 0].map((tick) => (
                <span key={tick} className={`health-sleep-trend-chart__tick health-sleep-trend-chart__tick--${tick}`}>
                  {tick}h
                </span>
              ))}
              <div className="health-sleep-trend-chart__bars">
                {trendRecords.map((record) => (
                  <div key={record.id} className="health-sleep-trend-chart__bar-cell">
                    <span
                      className="health-sleep-trend-chart__bar"
                      style={{ height: `${Math.min(100, Math.max(10, (record.duration / 720) * 100))}%` }}
                    />
                    <small>{dayjs(record.date).format('M/D')}</small>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <img src={getHealthAssetUrl(sleepAssets.trend.leftVine)} alt="" className="health-sleep-trend-panel__left-decor" draggable={false} />
          <img src={getHealthAssetUrl(sleepAssets.trend.fenceDecor)} alt="" className="health-sleep-trend-panel__fence-decor" draggable={false} />
          <img src={getHealthAssetUrl(sleepAssets.trend.rightPlant)} alt="" className="health-sleep-trend-panel__right-decor" draggable={false} />
        </section>
      </aside>
    </section>

      <SleepRecordModal
        visible={editorVisible}
        currentDate={selectedDateText}
        onCancel={() => setEditorVisible(false)}
        onSuccess={() => {
          setEditorVisible(false);
          void fetchSleepRecords();
        }}
      />
    </>
  );
};

export default SleepHealthSection;
