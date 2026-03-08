import React, { useState, useEffect } from 'react';
import { Modal, Form, TimePicker, Rate, Input, Tag, Button, message, Space, Typography } from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { SleepRecord, SleepQuality } from '../../types';
import { getDB, updateDB } from '../../services/db';
import { SLEEP_TAGS, QUALITY_OPTIONS } from './constants';

const { TextArea } = Input;
const { Text } = Typography;

interface SleepRecordModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  currentDate: string; // The date this record belongs to
}

const SleepRecordModal: React.FC<SleepRecordModalProps> = ({ visible, onCancel, onSuccess, currentDate }) => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [duration, setDuration] = useState('0h 0m');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [quality, setQuality] = useState<number>(3);

  useEffect(() => {
    if (visible) {
      loadData();
    } else {
      form.resetFields();
      setDuration('0h 0m');
      setSelectedTags([]);
      setQuality(3);
    }
  }, [visible, currentDate]);

  const loadData = async () => {
    try {
      const db = await getDB();
      const record = db.sleepRecords?.find(r => r.date === currentDate);
      
      if (record) {
        const bedTime = dayjs(record.bedTime, 'HH:mm');
        const wakeTime = dayjs(record.wakeTime, 'HH:mm');
        form.setFieldsValue({
          bedTime,
          wakeTime,
          quality: record.quality,
          memo: record.memo,
        });
        setQuality(record.quality);
        setSelectedTags(record.tags || []);
        calculateDuration(bedTime, wakeTime);
      } else {
        // Defaults: 23:00 - 07:00
        const defaultBed = dayjs('23:00', 'HH:mm');
        const defaultWake = dayjs('07:00', 'HH:mm');
        form.setFieldsValue({
          bedTime: defaultBed,
          wakeTime: defaultWake,
          quality: 3,
          memo: '',
        });
        setQuality(3);
        setSelectedTags([]);
        calculateDuration(defaultBed, defaultWake);
      }
    } catch (error) {
      console.error('Failed to load sleep record', error);
    }
  };

  const calculateDuration = (start: Dayjs, end: Dayjs) => {
    if (!start || !end) return;
    
    const startH = start.hour();
    const startM = start.minute();
    const endH = end.hour();
    const endM = end.minute();
    
    const startMinutes = startH * 60 + startM;
    const endMinutes = endH * 60 + endM;
    
    let diff = endMinutes - startMinutes;
    if (diff < 0) diff += 24 * 60;
    
    const h = Math.floor(diff / 60);
    const m = diff % 60;
    setDuration(`${h}h ${m}m`);
  };

  const handleValuesChange = (changed: any, all: any) => {
    if (changed.bedTime || changed.wakeTime) {
      if (all.bedTime && all.wakeTime) {
        calculateDuration(all.bedTime, all.wakeTime);
      }
    }
    if (changed.quality) {
      setQuality(changed.quality);
    }
  };

  const toggleTag = (tagValue: string) => {
    const newTags = selectedTags.includes(tagValue)
      ? selectedTags.filter(t => t !== tagValue)
      : [...selectedTags, tagValue];
    setSelectedTags(newTags);
  };

  const handleSubmit = async () => {
    try {
      setLoading(true);
      const values = await form.validateFields();
      const start = values.bedTime;
      const end = values.wakeTime;
      
      const bedTime = start.format('HH:mm');
      const wakeTime = end.format('HH:mm');
      
      // Calculate minutes manually to be safe
      const startH = start.hour();
      const startM = start.minute();
      const endH = end.hour();
      const endM = end.minute();
      
      const startMinutes = startH * 60 + startM;
      const endMinutes = endH * 60 + endM;
      let diffMinutes = endMinutes - startMinutes;
      if (diffMinutes < 0) diffMinutes += 24 * 60;

      const db = await getDB();
      const existingIndex = db.sleepRecords?.findIndex(r => r.date === currentDate);
      
      const newRecord: SleepRecord = {
        id: existingIndex >= 0 ? db.sleepRecords[existingIndex].id : uuidv4(),
        date: currentDate,
        bedTime,
        wakeTime,
        duration: diffMinutes,
        quality: values.quality,
        tags: selectedTags,
        memo: values.memo,
        createdAt: existingIndex >= 0 ? db.sleepRecords[existingIndex].createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const newRecords = [...(db.sleepRecords || [])];
      if (existingIndex >= 0) {
        newRecords[existingIndex] = newRecord;
      } else {
        newRecords.push(newRecord);
      }

      await updateDB('sleepRecords', newRecords);
      message.success('睡眠记录已保存');
      onSuccess();
    } catch (error) {
      console.error(error);
      message.error('保存失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
    <Form form={form} component={false} />
    <Modal
      title={`记录睡眠 (${currentDate})`}
      open={visible}
      onCancel={onCancel}
      onOk={handleSubmit}
      confirmLoading={loading}
      width={600}
    >
      <Form
        form={form}
        layout="vertical"
        onValuesChange={handleValuesChange}
      >
        <Form.Item label="睡眠时间" required style={{ marginBottom: 0 }}>
          <Space align="baseline">
            <Form.Item name="bedTime" rules={[{ required: true, message: '请选择入睡时间' }]}>
              <TimePicker format="HH:mm" placeholder="入睡时间" minuteStep={5} />
            </Form.Item>
            <span style={{ color: 'var(--color-text-secondary)' }}>至</span>
            <Form.Item name="wakeTime" rules={[{ required: true, message: '请选择起床时间' }]}>
              <TimePicker format="HH:mm" placeholder="起床时间" minuteStep={5} />
            </Form.Item>
          </Space>
        </Form.Item>
        
        <div style={{ textAlign: 'center', marginBottom: 24, marginTop: -12 }}>
          <Text type="secondary">睡眠时长: </Text>
          <Text strong style={{ fontSize: 18, color: 'var(--color-primary)' }}>{duration}</Text>
        </div>

        <Form.Item label="睡眠质量" name="quality" rules={[{ required: true }]}>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 12px' }}>
            {QUALITY_OPTIONS.map(opt => (
              <div 
                key={opt.value} 
                onClick={() => {
                  setQuality(opt.value);
                  form.setFieldsValue({ quality: opt.value });
                }}
                style={{ 
                  cursor: 'pointer', 
                  textAlign: 'center',
                  opacity: quality === opt.value ? 1 : 0.4,
                  transform: quality === opt.value ? 'scale(1.1)' : 'scale(1)',
                  transition: 'all 0.2s'
                }}
              >
                <div style={{ fontSize: 24 }}>{opt.emoji}</div>
                <div style={{ fontSize: 12 }}>{opt.label}</div>
              </div>
            ))}
          </div>
        </Form.Item>

        <Form.Item label="影响因素">
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 4 }}>消极因素 (睡前/日间)</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {SLEEP_TAGS.filter(t => t.type === 'negative').map(tag => (
                <Tag.CheckableTag
                  key={tag.value}
                  checked={selectedTags.includes(tag.value)}
                  onChange={() => toggleTag(tag.value)}
                  style={{ 
                    border: selectedTags.includes(tag.value) ? '1px solid #ffccc7' : '1px solid #d9d9d9',
                    background: selectedTags.includes(tag.value) ? '#fff1f0' : 'transparent',
                    color: selectedTags.includes(tag.value) ? '#cf1322' : 'inherit',
                    padding: '4px 12px'
                  }}
                >
                  {tag.label}
                </Tag.CheckableTag>
              ))}
            </div>
          </div>

          <div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 4 }}>积极因素 (助眠/习惯)</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {SLEEP_TAGS.filter(t => t.type === 'positive').map(tag => (
                <Tag.CheckableTag
                  key={tag.value}
                  checked={selectedTags.includes(tag.value)}
                  onChange={() => toggleTag(tag.value)}
                  style={{ 
                    border: selectedTags.includes(tag.value) ? '1px solid #b7eb8f' : '1px solid #d9d9d9',
                    background: selectedTags.includes(tag.value) ? '#f6ffed' : 'transparent',
                    color: selectedTags.includes(tag.value) ? '#389e0d' : 'inherit',
                    padding: '4px 12px'
                  }}
                >
                  {tag.label}
                </Tag.CheckableTag>
              ))}
            </div>
          </div>
        </Form.Item>

        <Form.Item label="备注" name="memo">
          <TextArea rows={2} placeholder="做了个好梦？还是..." maxLength={100} />
        </Form.Item>
      </Form>
    </Modal>
    </>
  );
};

export default SleepRecordModal;
