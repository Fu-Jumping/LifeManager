import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  App,
  Form,
  TimePicker,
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

const MAX_NAP_DURATION_MINUTES = 8 * 60;

const resolveMainSleepDurationMinutes = (start: Dayjs, end: Dayjs): number => {
  const startMinutes = start.hour() * 60 + start.minute();
  const endMinutes = end.hour() * 60 + end.minute();
  const raw = endMinutes - startMinutes;
  return raw < 0 ? raw + 24 * 60 : raw;
};

const resolveNapDurationMinutes = (start: Dayjs, end: Dayjs): number => {
  const startMinutes = start.hour() * 60 + start.minute();
  const endMinutes = end.hour() * 60 + end.minute();
  return endMinutes - startMinutes;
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
    duration: resolveNapDurationMinutes(item.startTime, item.endTime),
    note: item.note?.trim() || undefined,
    source: 'manual',
  }];
});

const serializeFormSnapshot = (
  values: Partial<SleepFormValues>,
  tags: string[],
): string => JSON.stringify({
  bedTime: values.bedTime ? values.bedTime.format('HH:mm') : '',
  wakeTime: values.wakeTime ? values.wakeTime.format('HH:mm') : '',
  quality: values.quality ?? 3,
  wakeEnergy: normalizeOptionalNumber(values.wakeEnergy) ?? null,
  sleepLatencyMinutes: normalizeOptionalNumber(values.sleepLatencyMinutes) ?? null,
  nightAwakenings: normalizeOptionalNumber(values.nightAwakenings) ?? null,
  memo: (values.memo ?? '').trim(),
  tags: [...tags].sort(),
  naps: (values.naps ?? []).map((nap) => ({
    startTime: nap?.startTime ? nap.startTime.format('HH:mm') : '',
    endTime: nap?.endTime ? nap.endTime.format('HH:mm') : '',
    note: (nap?.note ?? '').trim(),
  })),
});

const SleepRecordModal: React.FC<SleepRecordModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  currentDate,
}) => {
  const { message: appMessage, modal: appModal } = App.useApp();
  const safeMessage = {
    success: (content: string) => appMessage?.success?.(content),
    error: (content: string) => appMessage?.error?.(content),
  };
  const safeModalConfirm = appModal?.confirm;
  const [form] = Form.useForm<SleepFormValues>();
  const modalBodyScrollbar = useTransientScrollbar();
  const [loading, setLoading] = useState(false);
  const [duration, setDuration] = useState('0h 0m');
  const [durationMinutesState, setDurationMinutesState] = useState(0);
  const [latencyMinutesState, setLatencyMinutesState] = useState<number | undefined>(undefined);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [quality, setQuality] = useState<number>(3);
  const [existingRecord, setExistingRecord] = useState<SleepRecord | null>(null);
  const [isFormReady, setIsFormReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const initialSnapshotRef = useRef<string | null>(null);
  const qualityOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const submittingRef = useRef(false);
  const discardConfirmOpenRef = useRef(false);
  const discardConfirmRef = useRef<{ destroy: () => void } | null>(null);

  useEffect(() => () => {
    discardConfirmRef.current?.destroy();
    discardConfirmRef.current = null;
    discardConfirmOpenRef.current = false;
  }, []);

  useEffect(() => {
    if (!visible) {
      form.resetFields();
      setDuration('0h 0m');
      setDurationMinutesState(0);
      discardConfirmOpenRef.current = false;
      discardConfirmRef.current?.destroy();
      discardConfirmRef.current = null;
      setLatencyMinutesState(undefined);
      setSelectedTags([]);
      setQuality(3);
      setExistingRecord(null);
      setIsFormReady(false);
      setLoadError(null);
      initialSnapshotRef.current = null;
      return;
    }

    let cancelled = false;
    const loadData = async () => {
      setIsFormReady(false);
      setLoadError(null);
      initialSnapshotRef.current = null;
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
          const initialNaps = mapNapsToFormValues(record.naps);
          const initialTags = record.tags || [];
          const initialValues: SleepFormValues = {
            bedTime,
            wakeTime,
            quality: record.quality,
            wakeEnergy: record.wakeEnergy,
            sleepLatencyMinutes: record.sleepLatencyMinutes,
            nightAwakenings: record.nightAwakenings,
            memo: record.memo,
            naps: initialNaps,
          };
          const resolvedDuration = resolveMainSleepDurationMinutes(bedTime, wakeTime);
          setExistingRecord(record);
          setQuality(record.quality);
          setSelectedTags(initialTags);
          setDurationMinutesState(resolvedDuration);
          setLatencyMinutesState(normalizeOptionalNumber(record.sleepLatencyMinutes));
          setDuration(formatDurationLabel(resolvedDuration));
          form.setFieldsValue(initialValues);
          initialSnapshotRef.current = serializeFormSnapshot(initialValues, initialTags);
          setIsFormReady(true);
          return;
        }

        const defaultBed = dayjs('23:00', 'HH:mm');
        const defaultWake = dayjs('07:00', 'HH:mm');
        const defaultValues: SleepFormValues = {
          bedTime: defaultBed,
          wakeTime: defaultWake,
          quality: 3,
          wakeEnergy: 3,
          sleepLatencyMinutes: undefined,
          nightAwakenings: undefined,
          memo: '',
          naps: [],
        };
        const defaultDuration = resolveMainSleepDurationMinutes(defaultBed, defaultWake);
        setExistingRecord(null);
        setQuality(3);
        setSelectedTags([]);
        setDurationMinutesState(defaultDuration);
        setLatencyMinutesState(undefined);
        setDuration(formatDurationLabel(defaultDuration));
        form.setFieldsValue(defaultValues);
        initialSnapshotRef.current = serializeFormSnapshot(defaultValues, []);
        setIsFormReady(true);
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to load sleep record', error);
          setLoadError('加载睡眠记录失败，请检查后重试');
        }
      }
    };

    void loadData();
    return () => {
      cancelled = true;
    };
  }, [currentDate, form, reloadTick, visible]);

  const handleValuesChange = (changed: Partial<SleepFormValues>, all: SleepFormValues) => {
    if (changed.bedTime || changed.wakeTime) {
      if (all.bedTime && all.wakeTime) {
        const nextMinutes = resolveMainSleepDurationMinutes(all.bedTime, all.wakeTime);
        setDurationMinutesState(nextMinutes);
        setDuration(formatDurationLabel(nextMinutes));
      }
    }
    if ('sleepLatencyMinutes' in changed) {
      setLatencyMinutesState(normalizeOptionalNumber(all.sleepLatencyMinutes));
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
    if (!visible || submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);
    let succeeded = false;
    try {
      const values = await form.validateFields();
      const bedTimeText = values.bedTime.format('HH:mm');
      const wakeTimeText = values.wakeTime.format('HH:mm');
      if (bedTimeText === wakeTimeText) {
        safeMessage.error('入睡时间与起床时间不能相同');
        return;
      }

      const nowIso = new Date().toISOString();
      const durationMinutes = resolveMainSleepDurationMinutes(values.bedTime, values.wakeTime);
      const normalizedLatency = normalizeOptionalNumber(values.sleepLatencyMinutes);
      if (normalizedLatency !== undefined) {
        if (normalizedLatency < 0) {
          safeMessage.error('入睡耗时不能为负数');
          return;
        }
        if (normalizedLatency >= durationMinutes) {
          safeMessage.error('入睡耗时必须小于在床总时长');
          return;
        }
      }
      for (const nap of values.naps ?? []) {
        if (!nap?.startTime || !nap?.endTime) {
          safeMessage.error('请补全午睡的开始和结束时间，或删除空白午睡项');
          return;
        }
        const napDuration = resolveNapDurationMinutes(nap.startTime, nap.endTime);
        if (napDuration <= 0) {
          safeMessage.error('午睡结束时间必须晚于开始时间');
          return;
        }
        if (napDuration > MAX_NAP_DURATION_MINUTES) {
          safeMessage.error('午睡时长不能超过 8 小时，请检查起止时间');
          return;
        }
      }
      const naps = buildNapSessions(values.naps);

      const record: SleepRecord = {
        id: existingRecord?.id || uuidv4(),
        date: currentDate,
        bedTime: bedTimeText,
        wakeTime: wakeTimeText,
        duration: durationMinutes,
        quality: (values.quality ?? quality ?? 3) as SleepRecord['quality'],
        tags: selectedTags,
        memo: values.memo?.trim() || undefined,
        sleepLatencyMinutes: normalizedLatency,
        nightAwakenings: normalizeOptionalNumber(values.nightAwakenings),
        wakeEnergy: normalizeOptionalNumber(values.wakeEnergy) as SleepRecord['wakeEnergy'],
        naps,
        source: existingRecord?.source ?? 'manual',
        sourceUpdatedAt: nowIso,
        createdAt: existingRecord?.createdAt || nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      };

      if (existingRecord) {
        await saveSleepRecord(record, nowIso, { rejectIfDeleted: true });
      } else {
        await saveSleepRecord(record, nowIso);
      }
      succeeded = true;
      safeMessage.success('睡眠记录已保存');
      onSuccess();
    } catch (error) {
      if (typeof error === 'object' && error && 'errorFields' in error) {
        return;
      }
      console.error(error);
      safeMessage.error('保存失败');
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setLoading(false);
      }
    }
  };

  const handleDelete = async () => {
    if (!visible || !existingRecord || submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    let succeeded = false;
    try {
      const result = await softDeleteSleepRecord(existingRecord.id);
      succeeded = true;
      if (result.changed) {
        safeMessage.success('睡眠记录已删除');
      }
      onSuccess();
    } catch (error) {
      console.error(error);
      safeMessage.error('删除失败');
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setLoading(false);
      }
    }
  };

  const isDirty = useCallback((): boolean => {
    if (!isFormReady || Boolean(loadError) || !initialSnapshotRef.current) {
      return false;
    }
    const currentValues = form.getFieldsValue(true) as Partial<SleepFormValues>;
    return serializeFormSnapshot(currentValues, selectedTags) !== initialSnapshotRef.current;
  }, [form, isFormReady, loadError, selectedTags]);

  const handleBeforeClose = useCallback((): boolean => {
    if (submittingRef.current || loading) {
      return false;
    }
    if (!isDirty()) {
      return true;
    }
    if (typeof safeModalConfirm !== 'function') {
      return true;
    }
    if (discardConfirmOpenRef.current) {
      return false;
    }
    discardConfirmOpenRef.current = true;
    const handle = safeModalConfirm({
      title: '放弃未保存的修改？',
      content: '当前睡眠记录有未保存的内容，关闭后将不会保留。',
      okText: '放弃修改',
      okType: 'danger',
      cancelText: '继续编辑',
      onOk: () => {
        discardConfirmOpenRef.current = false;
        discardConfirmRef.current = null;
        onCancel();
      },
      onCancel: () => {
        discardConfirmOpenRef.current = false;
        discardConfirmRef.current = null;
      },
      afterClose: () => {
        discardConfirmOpenRef.current = false;
        discardConfirmRef.current = null;
      },
    });
    if (handle && typeof (handle as { destroy?: unknown }).destroy === 'function') {
      discardConfirmRef.current = handle as { destroy: () => void };
    }
    return false;
  }, [isDirty, loading, onCancel, safeModalConfirm]);

  const handleRequestCancel = useCallback(() => {
    if (handleBeforeClose()) {
      onCancel();
    }
  }, [handleBeforeClose, onCancel]);

  const handleQualityKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % QUALITY_OPTIONS.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + QUALITY_OPTIONS.length) % QUALITY_OPTIONS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = QUALITY_OPTIONS.length - 1;
    }
    if (nextIndex < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const nextOption = QUALITY_OPTIONS[nextIndex];
    setQuality(nextOption.value);
    form.setFieldsValue({ quality: nextOption.value });
    qualityOptionRefs.current[nextIndex]?.focus();
  };

  const canSave = isFormReady && !loadError;
  const timePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };
  const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };

  return (
    <>
      <Form form={form} component={false} />
      <PaperModal
        title={existingRecord ? '编辑睡眠' : '记录睡眠'}
        subtitle={currentDate}
        open={visible}
        onBeforeClose={handleBeforeClose}
        onClose={onCancel}
        closeDisabled={loading}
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
              disabled={loading}
            >
              删除记录
            </DSButton>
          ) : null,
          <DSButton key="cancel" mode="outlined" intent="solid" onClick={handleRequestCancel} disabled={loading}>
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
          {loadError ? (
            <Alert
              type="error"
              showIcon
              data-testid="sleep-record-load-error"
              title={loadError}
              action={(
                <DSButton
                  size="sm"
                  mode="outlined"
                  intent="solid"
                  onClick={() => setReloadTick((tick) => tick + 1)}
                >
                  重试
                </DSButton>
              )}
            />
          ) : (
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
              <Text type="secondary">在床时长: </Text>
              <Text strong>{duration}</Text>
              {durationMinutesState > 0 ? (() => {
                const safeLatency = latencyMinutesState !== undefined && latencyMinutesState > 0
                  ? latencyMinutesState
                  : 0;
                const invalidLatency = safeLatency >= durationMinutesState;
                return (
                  <Text
                    type={invalidLatency ? 'danger' : 'secondary'}
                    data-testid="sleep-record-net-duration"
                  >
                    {invalidLatency
                      ? '（入睡耗时须小于在床总时长）'
                      : `（净睡眠 ${formatDurationLabel(Math.max(0, durationMinutesState - safeLatency))}）`}
                  </Text>
                );
              })() : null}
            </div>

            <Form.Item label="睡眠质量" name="quality" rules={[{ required: true }]} className="sleep-record-paper-form__quality">
              <div
                className="sleep-record-paper-form__quality-grid"
                role="radiogroup"
                aria-label="睡眠质量"
              >
                {QUALITY_OPTIONS.map((option, index) => {
                  const selected = quality === option.value;
                  return (
                    <button
                      key={option.value}
                      ref={(el) => {
                        qualityOptionRefs.current[index] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      className={`sleep-record-paper-form__quality-option${selected ? ' is-selected' : ''}`}
                      onClick={() => {
                        setQuality(option.value);
                        form.setFieldsValue({ quality: option.value });
                      }}
                      onKeyDown={(event) => handleQualityKeyDown(event, index)}
                    >
                      <GeneratedIcon name={option.iconName} size={24} label={option.label} decorative />
                      <span className="sleep-record-paper-form__quality-label">{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </Form.Item>

            <div className="sleep-record-paper-form__metric-grid">
              <Form.Item
                label="入睡耗时(分钟)"
                name="sleepLatencyMinutes"
                dependencies={['bedTime', 'wakeTime']}
                rules={[
                  {
                    validator: async (_, value: unknown) => {
                      const numeric = normalizeOptionalNumber(value);
                      if (numeric === undefined) return;
                      if (numeric < 0) {
                        throw new Error('入睡耗时不能为负数');
                      }
                      const bed = form.getFieldValue('bedTime') as Dayjs | undefined;
                      const wake = form.getFieldValue('wakeTime') as Dayjs | undefined;
                      if (!bed || !wake) return;
                      const inBedMinutes = resolveMainSleepDurationMinutes(bed, wake);
                      if (inBedMinutes > 0 && numeric >= inBedMinutes) {
                        throw new Error('入睡耗时必须小于在床总时长');
                      }
                    },
                  },
                ]}
              >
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
                          rules={[{ required: true, message: '请选择开始时间' }]}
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
                          dependencies={[['naps', field.name, 'startTime']]}
                          rules={[
                            { required: true, message: '请选择结束时间' },
                            {
                              validator: async (_, value: Dayjs | undefined) => {
                                const start = form.getFieldValue(['naps', field.name, 'startTime']) as Dayjs | undefined;
                                if (!start || !value) return;
                                const napDuration = resolveNapDurationMinutes(start, value);
                                if (napDuration <= 0) {
                                  throw new Error('午睡结束时间必须晚于开始时间');
                                }
                                if (napDuration > MAX_NAP_DURATION_MINUTES) {
                                  throw new Error('午睡时长不能超过 8 小时，请检查起止时间');
                                }
                              },
                            },
                          ]}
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
                          aria-label={`删除第 ${index + 1} 条午睡记录`}
                          onClick={() => {
                            remove(field.name);
                          }}
                          style={{ alignSelf: index === 0 ? 'end' : 'center' }}
                        >
                          删除
                        </DSButton>
                      </div>
                      <Form.Item
                        noStyle
                        shouldUpdate={(prev, curr) => (
                          prev?.naps?.[field.name]?.startTime !== curr?.naps?.[field.name]?.startTime
                          || prev?.naps?.[field.name]?.endTime !== curr?.naps?.[field.name]?.endTime
                        )}
                      >
                        {({ getFieldValue }) => {
                          const start = getFieldValue(['naps', field.name, 'startTime']) as Dayjs | undefined;
                          const end = getFieldValue(['naps', field.name, 'endTime']) as Dayjs | undefined;
                          if (!start || !end) return null;
                          const napMinutes = resolveNapDurationMinutes(start, end);
                          const isInvalid = napMinutes <= 0 || napMinutes > MAX_NAP_DURATION_MINUTES;
                          const previewText = napMinutes <= 0
                            ? '时间无效（结束须晚于开始）'
                            : napMinutes > MAX_NAP_DURATION_MINUTES
                              ? `时长 ${formatDurationLabel(napMinutes)}（超过 8 小时上限）`
                              : `午睡时长 ${formatDurationLabel(napMinutes)}`;
                          return (
                            <div
                              className="sleep-record-paper-form__nap-duration"
                              data-testid={`sleep-nap-duration-${index}`}
                              style={{ marginTop: 6, fontSize: 12 }}
                            >
                              <Text type={isInvalid ? 'danger' : 'secondary'}>{previewText}</Text>
                            </div>
                          );
                        }}
                      </Form.Item>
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
          )}
        </div>
      </PaperModal>
    </>
  );
};

export default SleepRecordModal;
