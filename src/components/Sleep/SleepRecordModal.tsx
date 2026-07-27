import React, { useEffect, useRef, useState } from 'react';
import {
  Form,
  TimePicker,
  Input,
  Tag,
  Button,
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
import { GreenhouseModal, greenhouseModalFloatingPanelClassNames } from '../greenhouse-modal';

const { TextArea } = Input;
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
  const [hasUserInput, setHasUserInput] = useState(false);
  const applyingSystemValuesRef = useRef(false);
  const systemValuesTimerRef = useRef<number | null>(null);

  const applySystemValues = (values: Partial<SleepFormValues>) => {
    applyingSystemValuesRef.current = true;
    if (systemValuesTimerRef.current !== null) {
      window.clearTimeout(systemValuesTimerRef.current);
    }
    form.setFieldsValue(values);
    systemValuesTimerRef.current = window.setTimeout(() => {
      applyingSystemValuesRef.current = false;
      systemValuesTimerRef.current = null;
    }, 16);
  };

  useEffect(() => () => {
    if (systemValuesTimerRef.current !== null) {
      window.clearTimeout(systemValuesTimerRef.current);
      systemValuesTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      form.resetFields();
      setDuration('0h 0m');
      setSelectedTags([]);
      setQuality(3);
      setExistingRecord(null);
      setHasUserInput(false);
      return;
    }

    const loadData = async () => {
      try {
        const db = await getDB();
        const record = db.sleepRecords?.find((item) => (
          item.date === currentDate && isActiveSyncEntity(item)
        ));

        if (record) {
          const bedTime = dayjs(record.bedTime, 'HH:mm');
          const wakeTime = dayjs(record.wakeTime, 'HH:mm');
          setExistingRecord(record);
          setQuality(record.quality);
          setSelectedTags(record.tags || []);
          setHasUserInput(false);
          setDuration(formatDurationLabel(resolveDurationMinutes(bedTime, wakeTime)));
          applySystemValues({
            bedTime,
            wakeTime,
            quality: record.quality,
            wakeEnergy: record.wakeEnergy,
            sleepLatencyMinutes: record.sleepLatencyMinutes,
            nightAwakenings: record.nightAwakenings,
            memo: record.memo,
            naps: mapNapsToFormValues(record.naps),
          });
          return;
        }

        const defaultBed = dayjs('23:00', 'HH:mm');
        const defaultWake = dayjs('07:00', 'HH:mm');
        setExistingRecord(null);
        setQuality(3);
        setSelectedTags([]);
        setHasUserInput(false);
        setDuration(formatDurationLabel(resolveDurationMinutes(defaultBed, defaultWake)));
        applySystemValues({
          bedTime: defaultBed,
          wakeTime: defaultWake,
          quality: 3,
          wakeEnergy: 3,
          sleepLatencyMinutes: undefined,
          nightAwakenings: undefined,
          memo: '',
          naps: [],
        });
      } catch (error) {
        console.error('Failed to load sleep record', error);
      }
    };

      void loadData();
  }, [currentDate, form, visible]);

  const handleValuesChange = (changed: Partial<SleepFormValues>, all: SleepFormValues) => {
    if (!applyingSystemValuesRef.current || form.isFieldsTouched(true)) {
      setHasUserInput(true);
    }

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
    setHasUserInput(true);
    setSelectedTags((current) => (
      current.includes(tagValue)
        ? current.filter((item) => item !== tagValue)
        : [...current, tagValue]
    ));
  };

  const handleSubmit = async () => {
    if (!existingRecord && !hasUserInput) {
      message.warning('请先填写或调整睡眠信息后再保存');
      return;
    }

    try {
      setLoading(true);
      const values = await form.validateFields();
      const nowIso = new Date().toISOString();
      const naps = buildNapSessions(values.naps);
      const durationMinutes = resolveDurationMinutes(values.bedTime, values.wakeTime);

      const record: SleepRecord = {
        id: existingRecord?.id || uuidv4(),
        date: currentDate,
        bedTime: values.bedTime.format('HH:mm'),
        wakeTime: values.wakeTime.format('HH:mm'),
        duration: durationMinutes,
        quality: values.quality as SleepRecord['quality'],
        tags: selectedTags,
        memo: values.memo?.trim() || undefined,
        sleepLatencyMinutes: values.sleepLatencyMinutes,
        nightAwakenings: values.nightAwakenings,
        wakeEnergy: values.wakeEnergy as SleepRecord['wakeEnergy'],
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

  const canSave = existingRecord !== null || hasUserInput;
  const timePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };
  const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };

  return (
    <>
      <Form form={form} component={false} />
      <GreenhouseModal
        title={existingRecord ? '编辑睡眠' : '记录睡眠'}
        subtitle={currentDate}
        open={visible}
        onClose={onCancel}
        kind="form"
        size="standard"
        width={760}
        fixedFooter
        closeLabel="关闭睡眠记录"
        dataTestId="sleep-record-greenhouse-modal"
        className="sleep-record-greenhouse-modal"
        footer={[
          existingRecord ? (
            <Button
              key="delete"
              danger
              className="sleep-record-greenhouse-form__delete"
              onClick={() => void handleDelete()}
              loading={loading}
            >
              删除记录
            </Button>
          ) : null,
          <Button key="cancel" onClick={onCancel} disabled={loading}>
            取消
          </Button>,
          <Button
            key="save"
            type="primary"
            onClick={() => void handleSubmit()}
            loading={loading}
            disabled={!canSave || loading}
          >
            保存
          </Button>,
        ]}
      >
        <div
          data-testid="sleep-record-modal-scroll"
          className={`sleep-record-greenhouse-scroll ${modalBodyScrollbar.scrollbarClassName}`}
          onScroll={modalBodyScrollbar.handleScroll}
        >
          <Form<SleepFormValues>
            form={form}
            layout="vertical"
            className="sleep-record-greenhouse-form"
            onValuesChange={handleValuesChange}
          >
            <Form.Item label="夜间睡眠时间" required className="sleep-record-greenhouse-form__night-time" style={{ marginBottom: 0 }}>
              <Space align="baseline" className="sleep-record-greenhouse-form__time-row">
                <Form.Item name="bedTime" rules={[{ required: true, message: '请选择入睡时间' }]}>
                  <TimePicker
                    format="HH:mm"
                    placeholder="入睡时间"
                    minuteStep={5}
                    classNames={timePickerClassNames}
                  />
                </Form.Item>
                <span style={{ color: 'var(--color-text-secondary)' }}>至</span>
                <Form.Item name="wakeTime" rules={[{ required: true, message: '请选择起床时间' }]}>
                  <TimePicker
                    format="HH:mm"
                    placeholder="起床时间"
                    minuteStep={5}
                    classNames={timePickerClassNames}
                  />
                </Form.Item>
              </Space>
            </Form.Item>

            <div className="sleep-record-greenhouse-form__duration">
              <Text type="secondary">睡眠时长: </Text>
              <Text strong>{duration}</Text>
            </div>

            <Form.Item label="睡眠质量" name="quality" rules={[{ required: true }]} className="sleep-record-greenhouse-form__quality">
              <div className="sleep-record-greenhouse-form__quality-grid">
                {QUALITY_OPTIONS.map((option) => (
                  <div
                    key={option.value}
                    className={`sleep-record-greenhouse-form__quality-option${quality === option.value ? ' is-selected' : ''}`}
                    onClick={() => {
                      setHasUserInput(true);
                      setQuality(option.value);
                      form.setFieldsValue({ quality: option.value });
                    }}
                  >
                    <div style={{ fontSize: 24 }}>{option.emoji}</div>
                    <div style={{ fontSize: 12 }}>{option.label}</div>
                  </div>
                ))}
              </div>
            </Form.Item>

            <div className="sleep-record-greenhouse-form__metric-grid">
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
                    label: `${item.emoji} ${item.label}`,
                  }))}
                />
              </Form.Item>
            </div>

            <Form.Item label="影响因素">
              <div className="sleep-record-greenhouse-form__tag-group sleep-record-greenhouse-form__tag-group--negative">
                <div className="sleep-record-greenhouse-form__tag-label">
                  消极因素 (睡前/日间)
                </div>
                <div className="sleep-record-greenhouse-form__tag-list">
                  {SLEEP_TAGS.filter((item) => item.type === 'negative').map((tag) => (
                    <Tag.CheckableTag
                      key={tag.value}
                      checked={selectedTags.includes(tag.value)}
                      onChange={() => toggleTag(tag.value)}
                      style={{
                        border: selectedTags.includes(tag.value) ? '1px solid #ffccc7' : '1px solid #d9d9d9',
                        background: selectedTags.includes(tag.value) ? '#fff1f0' : 'transparent',
                        color: selectedTags.includes(tag.value) ? '#cf1322' : 'inherit',
                        padding: '4px 12px',
                      }}
                    >
                      {tag.label}
                    </Tag.CheckableTag>
                  ))}
                </div>
              </div>

              <div className="sleep-record-greenhouse-form__tag-group sleep-record-greenhouse-form__tag-group--positive">
                <div className="sleep-record-greenhouse-form__tag-label">
                  积极因素 (助眠/习惯)
                </div>
                <div className="sleep-record-greenhouse-form__tag-list">
                  {SLEEP_TAGS.filter((item) => item.type === 'positive').map((tag) => (
                    <Tag.CheckableTag
                      key={tag.value}
                      checked={selectedTags.includes(tag.value)}
                      onChange={() => toggleTag(tag.value)}
                      style={{
                        border: selectedTags.includes(tag.value) ? '1px solid #b7eb8f' : '1px solid #d9d9d9',
                        background: selectedTags.includes(tag.value) ? '#f6ffed' : 'transparent',
                        color: selectedTags.includes(tag.value) ? '#389e0d' : 'inherit',
                        padding: '4px 12px',
                      }}
                    >
                      {tag.label}
                    </Tag.CheckableTag>
                  ))}
                </div>
              </div>
            </Form.Item>

            <Divider style={{ margin: '8px 0 16px' }}>午睡补记（可选）</Divider>
            <Form.List name="naps">
              {(fields, { add, remove }) => (
                <Space orientation="vertical" size={12} className="sleep-record-greenhouse-form__nap-list">
                  {fields.map((field, index) => (
                    <div
                      key={field.key}
                      className="sleep-record-greenhouse-form__nap-card"
                    >
                      <div className="sleep-record-greenhouse-form__nap-grid">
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
                          <Input placeholder="例如：午饭后补眠" maxLength={60} />
                        </Form.Item>
                        <Button
                          danger
                          onClick={() => {
                            setHasUserInput(true);
                            remove(field.name);
                          }}
                          style={{ alignSelf: index === 0 ? 'end' : 'center' }}
                        >
                          删除
                        </Button>
                      </div>
                    </div>
                  ))}
                  <Button
                    type="dashed"
                    className="sleep-record-greenhouse-form__add-nap"
                    onClick={() => {
                      setHasUserInput(true);
                      add({ id: uuidv4() });
                    }}
                  >
                    新增午睡
                  </Button>
                </Space>
              )}
            </Form.List>

            <Form.Item label="备注" name="memo" className="sleep-record-greenhouse-form__memo">
              <TextArea rows={2} placeholder="例如：梦醒次数多，早起偏困。" maxLength={200} />
            </Form.Item>
          </Form>
        </div>
      </GreenhouseModal>
    </>
  );
};

export default SleepRecordModal;
