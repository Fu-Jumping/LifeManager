import React, { useEffect, useState } from 'react';
import {
  Form,
  TimePicker,
  message,
  Space,
  Typography,
  InputNumber,
  Select,
  Divider,
} from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { SleepNapSession, SleepRecord } from '../../types';
import {
  saveSleepRecord,
  softDeleteSleepRecord,
} from '../../commands/wellness';
import { getDB } from '../../services/db';
import { SLEEP_TAGS, QUALITY_OPTIONS, WAKE_ENERGY_OPTIONS } from './constants';
import { isActiveSyncEntity } from '../../utils/syncFilters';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';

import { PaperModal, paperFloatingPanelClassNames } from '../paper';
import { DSButton, DSGhostButton, DSInput, DSTextarea } from '../design-system';
import { GeneratedIcon } from '../generated-icons/GeneratedIcon';
import { IconLabel } from '../generated-icons/IconLabel';

const { Text } = Typography;

interface SleepRecordModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  currentDate: string;
}

interface NapFormValue {
  id?: string;
  startTime?: Dayjs;
  endTime?: Dayjs;
  note?: string;
}

interface SleepFormValues {
  bedTime: Dayjs;
  wakeTime: Dayjs;
  quality: number;
  wakeEnergy?: number;
  sleepLatencyMinutes?: number;
  nightAwakenings?: number;
  memo?: string;
  naps?: NapFormValue[];
}

const resolveDurationMinutes = (start: Dayjs, end: Dayjs): number => {
  const startMinutes = start.hour() * 60 + start.minute();
  const endMinutes = end.hour() * 60 + end.minute();
  const raw = endMinutes - startMinutes;
  return raw < 0 ? raw + 24 * 60 : raw;
};

const normalizeOptionalNumber = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === '') {
    return undefined;
  }
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
};

const formatDurationLabel = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${m}m`;
};

const toTimeValue = (value?: string): Dayjs | undefined => {
  if (!value) {
    return undefined;
  }
  const parsed = dayjs(value, 'HH:mm', true);
  return parsed.isValid() ? parsed : undefined;
};

const mapNapsToFormValues = (naps?: SleepRecord['naps']): NapFormValue[] => {
  if (!naps || naps.length === 0) {
    return [];
  }
  return naps.map((nap) => ({
    id: nap.id,
    startTime: toTimeValue(nap.startTime),
    endTime: toTimeValue(nap.endTime),
    note: nap.note,
  }));
};

const buildNapSessions = (values: NapFormValue[] | undefined): SleepNapSession[] => (
  values ?? []
).flatMap((item) => {
  if (!item.startTime || !item.endTime) {
    return [];
  }

  const startTime = item.startTime.format('HH:mm');
  const endTime = item.endTime.format('HH:mm');
  return [{
    id: item.id ?? uuidv4(),
    startTime,
    endTime,
    duration: resolveDurationMinutes(item.startTime, item.endTime),
    note: item.note?.trim() || undefined,
    source: 'manual',
  }];
});

const SleepRecordModal: React.FC<SleepRecordModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  currentDate,
}) => {
  const [form] = Form.useForm<SleepFormValues>();
  const modalBodyScrollbar = useTransientScrollbar();
  const [loading, setLoading] = useState(false);
  const [duration, setDuration] = useState('0h 0m');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [quality, setQuality] = useState<number>(3);
  const [existingRecord, setExistingRecord] = useState<SleepRecord | null>(null);
  const [isFormReady, setIsFormReady] = useState(false);

  useEffect(() => {
    if (!visible) {
      form.resetFields();
      setDuration('0h 0m');
      setSelectedTags([]);
      setQuality(3);
      setExistingRecord(null);
      setIsFormReady(false);
      return;
    }

    let cancelled = false;
    const loadData = async () => {
      setIsFormReady(false);
      try {
        const db = await getDB();
        if (cancelled) {
          return;
        }

        const record = db.sleepRecords?.find((item) => (
          item.date === currentDate && isActiveSyncEntity(item)
        ));

        if (record) {
          const bedTime = dayjs(record.bedTime, 'HH:mm');
          const wakeTime = dayjs(record.wakeTime, 'HH:mm');
          setExistingRecord(record);
          setQuality(record.quality);
          setSelectedTags(record.tags || []);
          setDuration(formatDurationLabel(resolveDurationMinutes(bedTime, wakeTime)));
          form.setFieldsValue({
            bedTime,
            wakeTime,
            quality: record.quality,
            wakeEnergy: record.wakeEnergy,
            sleepLatencyMinutes: record.sleepLatencyMinutes,
            nightAwakenings: record.nightAwakenings,
            memo: record.memo,
            naps: mapNapsToFormValues(record.naps),
          });
          setIsFormReady(true);
          return;
        }

        const defaultBed = dayjs('23:00', 'HH:mm');
        const defaultWake = dayjs('07:00', 'HH:mm');
        setExistingRecord(null);
        setQuality(3);
        setSelectedTags([]);
        setDuration(formatDurationLabel(resolveDurationMinutes(defaultBed, defaultWake)));
        form.setFieldsValue({
          bedTime: defaultBed,
          wakeTime: defaultWake,
          quality: 3,
          wakeEnergy: 3,
          sleepLatencyMinutes: undefined,
          nightAwakenings: undefined,
          memo: '',
          naps: [],
        });
        setIsFormReady(true);
      } catch (error) {
        console.error('Failed to load sleep record', error);
      }
    };

    void loadData();
    return () => {
      cancelled = true;
    };
  }, [currentDate, form, visible]);

  const handleValuesChange = (changed: Partial<SleepFormValues>, all: SleepFormValues) => {
    if (changed.bedTime || changed.wakeTime) {
      if (all.bedTime && all.wakeTime) {
        setDuration(formatDurationLabel(resolveDurationMinutes(all.bedTime, all.wakeTime)));
      }
    }
    if (changed.quality) {
      setQuality(changed.quality);
    }
  };

  const toggleTag = (tagValue: string) => {
    setSelectedTags((current) => (
      current.includes(tagValue)
        ? current.filter((item) => item !== tagValue)
        : [...current, tagValue]
    ));
  };

  const handleSubmit = async () => {
    try {
      setLoading(true);
      const values = await form.validateFields();
      const bedTimeText = values.bedTime.format('HH:mm');
      const wakeTimeText = values.wakeTime.format('HH:mm');
      if (bedTimeText === wakeTimeText) {
        message.error('入睡时间与起床时间不能相同');
        return;
      }

      const nowIso = new Date().toISOString();
      const naps = buildNapSessions(values.naps);
      const durationMinutes = resolveDurationMinutes(values.bedTime, values.wakeTime);

      const record: SleepRecord = {
        id: existingRecord?.id || uuidv4(),
        date: currentDate,
        bedTime: bedTimeText,
        wakeTime: wakeTimeText,
        duration: durationMinutes,
        quality: (values.quality ?? quality ?? 3) as SleepRecord['quality'],
        tags: selectedTags,
        memo: values.memo?.trim() || undefined,
        sleepLatencyMinutes: normalizeOptionalNumber(values.sleepLatencyMinutes),
        nightAwakenings: normalizeOptionalNumber(values.nightAwakenings),
        wakeEnergy: normalizeOptionalNumber(values.wakeEnergy) as SleepRecord['wakeEnergy'],
        naps,
        source: existingRecord?.source ?? 'manual',
        sourceUpdatedAt: nowIso,
        createdAt: existingRecord?.createdAt || nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      };

      await saveSleepRecord(record, nowIso);
      message.success('睡眠记录已保存');
      onSuccess();
    } catch (error) {
      if (typeof error === 'object' && error && 'errorFields' in error) {
        return;
      }
      console.error(error);
      message.error('保存失败');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!existingRecord) {
      return;
    }

    try {
      setLoading(true);
      await softDeleteSleepRecord(existingRecord.id);
      message.success('睡眠记录已删除');
      onSuccess();
    } catch (error) {
      console.error(error);
      message.error('删除失败');
    } finally {
      setLoading(false);
    }
  };

  const canSave = isFormReady;
  const timePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };
  const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };

  return (
    <>
      <Form form={form} component={false} />
      <PaperModal
        title={existingRecord ? '编辑睡眠' : '记录睡眠'}
        subtitle={currentDate}
        open={visible}
        onClose={onCancel}
        kind="form"
        size="standard"
        width={760}
        fixedFooter
        closeLabel="关闭睡眠记录"
        dataTestId="sleep-record-paper-modal"
        className="sleep-record-paper-modal"
        footer={[
          existingRecord ? (
            <DSButton
              key="delete"
              mode="outlined"
              intent="danger"
              className="sleep-record-paper-form__delete"
              onClick={() => void handleDelete()}
              loading={loading}
            >
              删除记录
            </DSButton>
          ) : null,
          <DSButton key="cancel" mode="outlined" intent="solid" onClick={onCancel} disabled={loading}>
            取消
          </DSButton>,
          <DSButton
            key="save"
            onClick={() => void handleSubmit()}
            loading={loading}
            disabled={!canSave || loading}
          >
            保存
          </DSButton>,
        ]}
      >
        <div
          data-testid="sleep-record-modal-scroll"
          className={`sleep-record-paper-scroll ${modalBodyScrollbar.scrollbarClassName}`}
          onScroll={modalBodyScrollbar.handleScroll}
        >
          <Form<SleepFormValues>
            form={form}
            layout="vertical"
            className="sleep-record-paper-form"
            onValuesChange={handleValuesChange}
          >
            <Form.Item label="夜间睡眠时间" required className="sleep-record-paper-form__night-time" style={{ marginBottom: 0 }}>
              <Space align="baseline" className="sleep-record-paper-form__time-row">
                <Form.Item name="bedTime" rules={[{ required: true, message: '请选择入睡时间' }]}>
                  <TimePicker
                    format="HH:mm"
                    placeholder="入睡时间"
                    minuteStep={5}
                    classNames={timePickerClassNames}
                  />
                </Form.Item>
                <span className="sleep-record-paper-form__time-sep">至</span>
                <Form.Item
                  name="wakeTime"
                  dependencies={['bedTime']}
                  rules={[
                    { required: true, message: '请选择起床时间' },
                    {
                      validator: async (_, value: Dayjs | undefined) => {
                        const bed = form.getFieldValue('bedTime') as Dayjs | undefined;
                        if (bed && value && bed.format('HH:mm') === value.format('HH:mm')) {
                          throw new Error('入睡时间与起床时间不能相同');
                        }
                      },
                    },
                  ]}
                >
                  <TimePicker
                    format="HH:mm"
                    placeholder="起床时间"
                    minuteStep={5}
                    classNames={timePickerClassNames}
                  />
                </Form.Item>
              </Space>
            </Form.Item>

            <div className="sleep-record-paper-form__duration">
              <Text type="secondary">睡眠时长: </Text>
              <Text strong>{duration}</Text>
            </div>

            <Form.Item label="睡眠质量" name="quality" rules={[{ required: true }]} className="sleep-record-paper-form__quality">
              <div className="sleep-record-paper-form__quality-grid">
                {QUALITY_OPTIONS.map((option) => (
                  <div
                    key={option.value}
                    className={`sleep-record-paper-form__quality-option${quality === option.value ? ' is-selected' : ''}`}
                    onClick={() => {
                      setQuality(option.value);
                      form.setFieldsValue({ quality: option.value });
                    }}
                  >
                    <GeneratedIcon name={option.iconName} size={24} label={option.label} decorative />
                    <div style={{ fontSize: 12 }}>{option.label}</div>
                  </div>
                ))}
              </div>
            </Form.Item>

            <div className="sleep-record-paper-form__metric-grid">
              <Form.Item label="入睡耗时(分钟)" name="sleepLatencyMinutes">
                <InputNumber min={0} max={360} precision={0} style={{ width: '100%' }} placeholder="选填" />
              </Form.Item>
              <Form.Item label="夜醒次数" name="nightAwakenings">
                <InputNumber min={0} max={20} precision={0} style={{ width: '100%' }} placeholder="选填" />
              </Form.Item>
              <Form.Item label="起床精力" name="wakeEnergy">
                <Select
                  allowClear
                  placeholder="选填"
                  classNames={selectClassNames}
                  options={WAKE_ENERGY_OPTIONS.map((item) => ({
                    value: item.value,
                    label: <IconLabel name={item.iconName} label={item.label} size={14} />,
                  }))}
                />
              </Form.Item>
            </div>

            <Form.Item label="影响因素">
              <div className="sleep-record-paper-form__tag-group sleep-record-paper-form__tag-group--negative">
                <div className="sleep-record-paper-form__tag-label">
                  消极因素 (睡前/日间)
                </div>
                <div className="sleep-record-paper-form__tag-list">
                  {SLEEP_TAGS.filter((item) => item.type === 'negative').map((tag) => (
                    <DSGhostButton
                      key={tag.value}
                      size="sm"
                      active={selectedTags.includes(tag.value)}
                      className="sleep-factor-tag sleep-factor-tag--negative"
                      onClick={() => toggleTag(tag.value)}
                    >
                      {/* 原型 #page-health 的因素标签不带小图标（截图对比 #8），只保留文字 */}
                      {tag.label}
                    </DSGhostButton>
                  ))}
                </div>
              </div>

              <div className="sleep-record-paper-form__tag-group sleep-record-paper-form__tag-group--positive">
                <div className="sleep-record-paper-form__tag-label">
                  积极因素 (助眠/习惯)
                </div>
                <div className="sleep-record-paper-form__tag-list">
                  {SLEEP_TAGS.filter((item) => item.type === 'positive').map((tag) => (
                    <DSGhostButton
                      key={tag.value}
                      size="sm"
                      active={selectedTags.includes(tag.value)}
                      className="sleep-factor-tag sleep-factor-tag--positive"
                      onClick={() => toggleTag(tag.value)}
                    >
                      {/* 原型 #page-health 的因素标签不带小图标（截图对比 #8），只保留文字 */}
                      {tag.label}
                    </DSGhostButton>
                  ))}
                </div>
              </div>
            </Form.Item>

            <Divider style={{ margin: '8px 0 16px' }}>午睡补记（可选）</Divider>
            <Form.List name="naps">
              {(fields, { add, remove }) => (
                <Space orientation="vertical" size={12} className="sleep-record-paper-form__nap-list">
                  {fields.map((field, index) => (
                    <div
                      key={field.key}
                      className="sleep-record-paper-form__nap-card"
                    >
                      <div className="sleep-record-paper-form__nap-grid">
                        <Form.Item
                          name={[field.name, 'startTime']}
                          label={index === 0 ? '开始' : undefined}
                          style={{ marginBottom: 0 }}
                        >
                          <TimePicker
                            format="HH:mm"
                            minuteStep={5}
                            style={{ width: '100%' }}
                            classNames={timePickerClassNames}
                          />
                        </Form.Item>
                        <Form.Item
                          name={[field.name, 'endTime']}
                          label={index === 0 ? '结束' : undefined}
                          style={{ marginBottom: 0 }}
                        >
                          <TimePicker
                            format="HH:mm"
                            minuteStep={5}
                            style={{ width: '100%' }}
                            classNames={timePickerClassNames}
                          />
                        </Form.Item>
                        <Form.Item
                          name={[field.name, 'note']}
                          label={index === 0 ? '备注' : undefined}
                          style={{ marginBottom: 0 }}
                        >
                          <DSInput placeholder="例如：午饭后补眠" maxLength={60} />
                        </Form.Item>
                        <DSButton
                          mode="outlined"
                          intent="danger"
                          onClick={() => {
                            remove(field.name);
                          }}
                          style={{ alignSelf: index === 0 ? 'end' : 'center' }}
                        >
                          删除
                        </DSButton>
                      </div>
                    </div>
                  ))}
                  <DSButton
                    mode="outlined"
                    intent="solid"
                    className="sleep-record-paper-form__add-nap"
                    onClick={() => {
                      add({ id: uuidv4() });
                    }}
                  >
                    新增午睡
                  </DSButton>
                </Space>
              )}
            </Form.List>

            <Form.Item label="备注" name="memo" className="sleep-record-paper-form__memo">
              <DSTextarea rows={2} placeholder="例如：梦醒次数多，早起偏困。" maxLength={200} />
            </Form.Item>
          </Form>
        </div>
      </PaperModal>
    </>
  );
};

export default SleepRecordModal;
