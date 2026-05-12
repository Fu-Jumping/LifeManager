import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { MoonOutlined, UploadOutlined } from '@ant-design/icons';
import type { UploadFile } from 'antd/es/upload/interface';
import type { Dayjs } from 'dayjs';
import { saveSleepRecord } from '../../../commands/wellness';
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

const { Text, Paragraph } = Typography;

interface SleepHealthSectionProps {
  selectedDate: Dayjs;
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
}) => {
  const selectedDateText = selectedDate.format('YYYY-MM-DD');
  const { message } = App.useApp();
  const [records, setRecords] = useState<SleepRecord[]>([]);
  const [editorVisible, setEditorVisible] = useState(false);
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

  const historyRecords = useMemo(() => records
    .slice()
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 14), [records]);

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
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <Card
        title={(
          <Space>
            <MoonOutlined style={{ color: '#1677ff' }} />
            <span>睡眠主记录</span>
          </Space>
        )}
        extra={(
          <Button type="primary" onClick={() => setEditorVisible(true)}>
            {selectedRecord ? '编辑睡眠' : '记录睡眠'}
          </Button>
        )}
      >
        {selectedRecord ? (
          <Space orientation="vertical" size={8}>
            <Text>{`${selectedRecord.bedTime} - ${selectedRecord.wakeTime}`}</Text>
            <Text strong>{`时长 ${formatDuration(selectedRecord.duration)} / 质量 ${selectedRecord.quality}`}</Text>
            <Text type="secondary">
              {`起床精力 ${selectedRecord.wakeEnergy ?? '-'}，夜醒 ${selectedRecord.nightAwakenings ?? '-'} 次，入睡耗时 ${selectedRecord.sleepLatencyMinutes ?? '-'} 分钟`}
            </Text>
            {(selectedRecord.naps ?? []).length > 0 ? (
              <Text type="secondary">{`午睡 ${(selectedRecord.naps ?? []).length} 次`}</Text>
            ) : null}
          </Space>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当天还没有睡眠记录" />
        )}
      </Card>

      <Card title="睡眠趋势洞察（近 7 天）">
        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
          <Text>{`平均睡眠时长：${trend.averageDurationMinutes !== null ? formatDuration(Math.round(trend.averageDurationMinutes)) : '-'}`}</Text>
          <Text>{`规律性波动：入睡 ±${trend.bedTimeRegularityDeltaMinutes !== null ? Math.round(trend.bedTimeRegularityDeltaMinutes) : '-'} 分钟，起床 ±${trend.wakeTimeRegularityDeltaMinutes !== null ? Math.round(trend.wakeTimeRegularityDeltaMinutes) : '-'} 分钟`}</Text>
          <Text>{`恢复感均值：${trend.wakeEnergyAverage !== null ? trend.wakeEnergyAverage.toFixed(1) : '-'} / 5`}</Text>
          <Text>{`结构总览：夜间 ${(trend.totalNightMinutes / 60).toFixed(1)}h，午睡 ${(trend.totalNapMinutes / 60).toFixed(1)}h`}</Text>
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>{`建议：${trend.suggestion}`}</Paragraph>
        </Space>
      </Card>

      <Card title="手动导入设备 CSV">
        <Space orientation="vertical" size={12} style={{ width: '100%' }}>
          <Space wrap>
            <Select<SleepImportVendor>
              value={importVendor}
              onChange={(value) => {
                setImportVendor(value);
                clearImportSession();
              }}
              options={[
                { label: '华为', value: 'huawei' },
                { label: '小米', value: 'xiaomi' },
              ]}
              style={{ width: 140 }}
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
            <Button
              type="primary"
              disabled={pendingDrafts.length === 0}
              loading={importing}
              onClick={() => void handleConfirmImport()}
            >
              确认导入
            </Button>
          </Space>

          {importReport ? <Alert type="info" showIcon message={importReport} /> : null}

          {mappingMode && parsedTable ? (
            <Card size="small" title="字段映射兜底">
              <Space orientation="vertical" size={10} style={{ width: '100%' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
                  <Select
                    placeholder="日期列"
                    value={columnMapping.date || undefined}
                    options={getColumnOptions(parsedTable.headers)}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, date: value }))}
                  />
                  <Select
                    placeholder="入睡时间列"
                    value={columnMapping.bedTime || undefined}
                    options={getColumnOptions(parsedTable.headers)}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, bedTime: value }))}
                  />
                  <Select
                    placeholder="起床时间列"
                    value={columnMapping.wakeTime || undefined}
                    options={getColumnOptions(parsedTable.headers)}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, wakeTime: value }))}
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
                  <Select
                    allowClear
                    placeholder="质量列（选填）"
                    value={columnMapping.quality}
                    options={getColumnOptions(parsedTable.headers)}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, quality: value }))}
                  />
                  <Select
                    allowClear
                    placeholder="精力列（选填）"
                    value={columnMapping.wakeEnergy}
                    options={getColumnOptions(parsedTable.headers)}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, wakeEnergy: value }))}
                  />
                  <Select
                    allowClear
                    placeholder="入睡耗时列（选填）"
                    value={columnMapping.sleepLatencyMinutes}
                    options={getColumnOptions(parsedTable.headers)}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, sleepLatencyMinutes: value }))}
                  />
                  <Select
                    allowClear
                    placeholder="夜醒次数列（选填）"
                    value={columnMapping.nightAwakenings}
                    options={getColumnOptions(parsedTable.headers)}
                    onChange={(value) => setColumnMapping((current) => ({ ...current, nightAwakenings: value }))}
                  />
                </div>
                <Button onClick={buildMappedPreview}>生成预览</Button>
              </Space>
            </Card>
          ) : null}

          {pendingDrafts.length > 0 ? (
            <Table<SleepImportRowDraft>
              size="small"
              rowKey={(item, index) => `${item.date}:${item.bedTime}:${item.wakeTime}:${index}`}
              pagination={{ pageSize: 6 }}
              dataSource={pendingDrafts}
              columns={[
                { title: '日期', dataIndex: 'date', width: 120 },
                { title: '入睡', dataIndex: 'bedTime', width: 90 },
                { title: '起床', dataIndex: 'wakeTime', width: 90 },
                {
                  title: '质量',
                  dataIndex: 'quality',
                  width: 80,
                  render: (value: SleepImportRowDraft['quality']) => value ?? '-',
                },
                {
                  title: '精力',
                  dataIndex: 'wakeEnergy',
                  width: 80,
                  render: (value: SleepImportRowDraft['wakeEnergy']) => value ?? '-',
                },
                {
                  title: '备注',
                  dataIndex: 'memo',
                  ellipsis: true,
                  render: (value: string | undefined) => value || '-',
                },
              ]}
            />
          ) : null}
        </Space>
      </Card>

      <Card title="历史记录（最近 14 天）">
        {historyRecords.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无睡眠历史记录" />
        ) : (
          <Space orientation="vertical" size={10} style={{ width: '100%' }}>
            {historyRecords.map((record) => (
              <div
                key={record.id}
                style={{
                  border: '1px solid var(--color-border-light)',
                  borderRadius: 12,
                  padding: '10px 12px',
                }}
              >
                <Space wrap size={8}>
                  <Tag color="blue">{record.date}</Tag>
                  <Tag>{`${record.bedTime}-${record.wakeTime}`}</Tag>
                  <Tag>{`时长 ${formatDuration(record.duration)}`}</Tag>
                  <Tag>{`质量 ${record.quality}`}</Tag>
                  <Tag>{`精力 ${record.wakeEnergy ?? '-'}`}</Tag>
                  <Tag>{`午睡 ${(record.naps ?? []).length}`}</Tag>
                  <Tag>{`来源 ${record.source ?? 'manual'}`}</Tag>
                </Space>
              </div>
            ))}
          </Space>
        )}
      </Card>

      <SleepRecordModal
        visible={editorVisible}
        currentDate={selectedDateText}
        onCancel={() => setEditorVisible(false)}
        onSuccess={() => {
          setEditorVisible(false);
          void fetchSleepRecords();
        }}
      />
    </Space>
  );
};

export default SleepHealthSection;
