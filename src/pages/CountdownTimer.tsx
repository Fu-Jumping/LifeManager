import React, { useState, useEffect } from 'react';
import {
  Typography, Card, Button, Form, Input, DatePicker,
  Select, Tag, Row, Col, Progress, Space, Empty, Popconfirm,
  TimePicker, Checkbox, App
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration';
import { v4 as uuidv4 } from 'uuid';
import { DB_UPDATED_EVENT, getDB, updateDB } from '../services/db';
import type { AppSettings, Countdown, DBData } from '../types';
import { formatDate, formatTime } from '../utils/dateFormatting';
import { GreenhouseModal, greenhouseModalFloatingPanelClassNames } from '../components/greenhouse-modal';

dayjs.extend(duration);

const { Title, Text } = Typography;
const { Option } = Select;

const CATEGORIES = [
  { label: '重要日', value: 'Anniversary', color: '#f50' },
  { label: '学习/工作', value: 'Work', color: '#108ee9' },
  { label: '生活', value: 'Life', color: '#10b981' },
  { label: '考试', value: 'Exam', color: '#722ed1' },
  { label: '旅行', value: 'Trip', color: '#fa8c16' },
  { label: '纪念日', value: 'Memorial', color: '#eb2f96' },
  { label: '生日', value: 'Birthday', color: '#fadb14' },
  { label: '节日', value: 'Festival', color: '#ff4d4f' },
  { label: '其他', value: 'Other', color: '#bfbfbf' },
];

const CountdownTimer: React.FC = () => {
  const { message } = App.useApp();
  const [countdowns, setCountdowns] = useState<Countdown[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [isAllDay, setIsAllDay] = useState(true);
  const [form] = Form.useForm();
  const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };
  const datePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };

  // Refresh trigger for timer
  const [, setTick] = useState(0);

  const fetchCountdowns = async () => {
    const db = await getDB();
    if (db.countdowns) {
      // Sort by target date (nearest first)
      const sorted = [...db.countdowns].sort((a, b) => dayjs(a.targetDate).diff(dayjs(b.targetDate)));
      setCountdowns(sorted);
    }
    if (db.settings) setSettings(db.settings);
  };

  useEffect(() => {
    fetchCountdowns();
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (detail.key === 'settings' && detail.value) setSettings(detail.value as AppSettings);
      if (detail.key === 'countdowns' && Array.isArray(detail.value)) setCountdowns(detail.value as Countdown[]);
    };
    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  // Timer effect
  useEffect(() => {
    const timer = setInterval(() => {
      setTick(t => t + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleAdd = () => {
    setEditingId(null);
    form.resetFields();
    setIsAllDay(true);
    
    // Default to tomorrow
    form.setFieldsValue({
      date: dayjs().add(1, 'day'),
      time: dayjs().startOf('day'),
      isAllDay: true,
      category: 'Life',
      customCategory: ''
    });
    setIsModalVisible(true);
  };

  const handleEdit = (item: Countdown) => {
    setEditingId(item.id);
    const target = dayjs(item.targetDate);
    const isAllDayCheck = target.hour() === 0 && target.minute() === 0 && target.second() === 0;
    
    setIsAllDay(isAllDayCheck);
    
    // Check if category is standard
    const isStandard = CATEGORIES.some(c => c.value === item.category);
    const categoryValue = isStandard ? item.category : 'Other';
    const customVal = isStandard ? '' : item.category;
    
    form.setFieldsValue({
      title: item.title,
      date: target,
      time: target,
      isAllDay: isAllDayCheck,
      category: categoryValue,
      customCategory: customVal,
      color: item.color
    });
    setIsModalVisible(true);
  };

  const handleDelete = async (id: string) => {
    const newList = countdowns.filter(c => c.id !== id);
    setCountdowns(newList);
    await updateDB('countdowns', newList);
    message.success('已删除');
  };

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      
      let targetDate = dayjs(values.date);
      if (isAllDay) {
        targetDate = targetDate.startOf('day');
      } else {
        const time = dayjs(values.time);
        targetDate = targetDate.hour(time.hour()).minute(time.minute()).second(time.second());
      }
      
      const targetDateStr = targetDate.format('YYYY-MM-DD HH:mm:ss');
      
      let finalCategory = values.category;
      if (values.category === 'Other' && values.customCategory) {
          finalCategory = values.customCategory;
      }
      
      let newList = [...countdowns];
      
      if (editingId) {
        newList = newList.map(c => c.id === editingId ? {
          ...c,
          title: values.title,
          targetDate: targetDateStr,
          category: finalCategory,
          color: values.color
        } : c);
        message.success('已更新');
      } else {
        const newItem: Countdown = {
          id: uuidv4(),
          title: values.title,
          targetDate: targetDateStr,
          category: finalCategory,
          color: values.color,
          createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
        };
        newList.push(newItem);
        message.success('已添加');
      }
      
      // Re-sort
      newList.sort((a, b) => dayjs(a.targetDate).diff(dayjs(b.targetDate)));
      
      setCountdowns(newList);
      await updateDB('countdowns', newList);
      setIsModalVisible(false);
    } catch (info) {
      console.log('Validate Failed:', info);
    }
  };

  const getTimeRemaining = (targetDate: string) => {
    const now = dayjs();
    const target = dayjs(targetDate);
    
    // For all-day events (00:00:00), "past" calculation should be based on end of that day (23:59:59)
    // but "remaining" calculation is based on 00:00:00
    
    const isAllDayEvent = target.hour() === 0 && target.minute() === 0 && target.second() === 0;
    
    let diff = target.diff(now);
    let isPast = diff <= 0;
    
    if (isAllDayEvent) {
        // If it's today, it's not past until tomorrow
        if (now.isSame(target, 'day')) {
            isPast = false;
        } else if (now.isAfter(target, 'day')) {
            isPast = true;
        }
    }

    if (isPast) {
        // Calculate time passed since target (or end of target day for all-day events?)
        // Requirement: "已过去时间按该天24点算" -> End of day
        let pastBase = target;
        if (isAllDayEvent) {
            pastBase = target.endOf('day');
        }
        
        diff = now.diff(pastBase);
        // If diff is negative (e.g. it's today for all-day event), it's not really past in the "passed time" sense
        // but we treat it as 0 or handle logic above.
        
        if (diff < 0) diff = 0; 
    } else {
        // Remaining time
        // Requirement: "相距时间按该天0点算" -> Target is already 00:00:00
    }
    
    const duration = dayjs.duration(Math.abs(diff));
    
    return {
      days: Math.floor(duration.asDays()),
      hours: duration.hours(),
      minutes: duration.minutes(),
      seconds: duration.seconds(),
      isPast
    };
  };

  const getProgress = (createdAt: string, targetDate: string) => {
    const start = dayjs(createdAt);
    const end = dayjs(targetDate);
    const now = dayjs();
    
    // For progress, if it's past, it's 100%
    if (now.isAfter(end)) return 100;
    
    const total = end.diff(start);
    const current = now.diff(start);
    
    if (total <= 0) return 100;
    const percent = Math.floor((current / total) * 100);
    return Math.min(100, Math.max(0, percent));
  };
  
  const filteredCountdowns = countdowns.filter(item => {
      if (selectedCategory === 'All') return true;
      if (selectedCategory === 'Other') {
          // Check if it's not in standard categories
          return !CATEGORIES.some(c => c.value === item.category);
      }
      return item.category === selectedCategory;
  });

  return (
    <div style={{ padding: 24, maxWidth: 1200, margin: '0 auto' }}>
      <Form form={form} component={false} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
        <Space wrap>
            <Button 
                type={selectedCategory === 'All' ? 'primary' : 'default'} 
                onClick={() => setSelectedCategory('All')}
                shape="round"
            >
                全部
            </Button>
            {CATEGORIES.map(c => (
                <Button
                    key={c.value}
                    type={selectedCategory === c.value ? 'primary' : 'default'}
                    onClick={() => setSelectedCategory(c.value)}
                    shape="round"
                    style={selectedCategory === c.value ? { background: c.color, borderColor: c.color } : {}}
                >
                    {c.label}
                </Button>
            ))}
        </Space>
        <Button type="primary" icon={<PlusOutlined />} onClick={handleAdd} size="large" shape="round">
          新建倒计时
        </Button>
      </div>

      {filteredCountdowns.length === 0 ? (
        <Empty description="还没有倒计时，创建一个吧！" style={{ marginTop: 100 }} />
      ) : (
        <Row gutter={[24, 24]}>
          {filteredCountdowns.map(item => {
            const { days, hours, minutes, seconds, isPast } = getTimeRemaining(item.targetDate);
            const categoryConfig = CATEGORIES.find(c => c.value === item.category) || { 
                label: item.category, // Show custom category name if not found
                value: 'Other', 
                color: '#bfbfbf' 
            };
            const percent = getProgress(item.createdAt, item.targetDate);
            
            return (
              <Col xs={24} sm={12} md={8} lg={6} key={item.id}>
                <Card
                  hoverable
                  actions={[
                    <EditOutlined key="edit" onClick={() => handleEdit(item)} />,
                    <Popconfirm
                      key="delete"
                      title="确定删除吗?"
                      onConfirm={() => handleDelete(item.id)}
                      classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
                    >
                      <DeleteOutlined style={{ color: '#ff4d4f' }} />
                    </Popconfirm>
                  ]}
                  style={{ 
                    height: '100%', 
                    display: 'flex', 
                    flexDirection: 'column',
                    borderRadius: 16,
                    overflow: 'hidden',
                    borderTop: `6px solid ${item.color || categoryConfig.color}`,
                    opacity: isPast ? 0.8 : 1,
                    background: 'var(--color-bg-container)'
                  }}
                  bodyStyle={{ flex: 1, padding: '20px 24px' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
                    <Tag color={item.color || categoryConfig.color} style={{ marginRight: 0 }}>
                      {categoryConfig.label}
                    </Tag>
                    <Text type="secondary" style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                       {(() => {
                          const target = dayjs(item.targetDate);
                          const isAllDayEvent = target.hour() === 0 && target.minute() === 0 && target.second() === 0;
                          const d = formatDate(target, settings || undefined);
                          if (isAllDayEvent) return d;
                          return `${d} ${formatTime(target.format('HH:mm'), settings || undefined)}`;
                       })()}
                    </Text>
                  </div>
                  
                  <Title level={4} style={{ marginBottom: 24, marginTop: 0, color: 'var(--color-text-main)' }} ellipsis={{ tooltip: item.title }}>
                    {item.title}
                  </Title>
                  
                  <div style={{ textAlign: 'center', marginBottom: 20 }}>
                    {isPast ? (
                      <div>
                        <div style={{ color: 'var(--color-text-tertiary)', fontSize: 14, marginBottom: 4 }}>已过去</div>
                        <div style={{ color: '#ff4d4f', fontSize: 24, fontWeight: 'bold' }}>
                            {days > 0 && `${days}天 `}
                            {hours.toString().padStart(2, '0')}:
                            {minutes.toString().padStart(2, '0')}:
                            {seconds.toString().padStart(2, '0')}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <div style={{ color: 'var(--color-text-tertiary)', fontSize: 14, marginBottom: 4 }}>还有</div>
                        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: 4 }}>
                          {days > 0 && (
                            <>
                              <span style={{ fontSize: 32, fontWeight: 'bold', color: 'var(--color-primary)' }}>{days}</span>
                              <span style={{ fontSize: 14, color: 'var(--color-text-tertiary)', marginRight: 8 }}>天</span>
                            </>
                          )}
                          <span style={{ fontSize: 24, fontWeight: 600, color: 'var(--color-text-main)' }}>{hours.toString().padStart(2, '0')}</span>
                          <span style={{ fontSize: 14, color: 'var(--color-text-tertiary)' }}>:</span>
                          <span style={{ fontSize: 24, fontWeight: 600, color: 'var(--color-text-main)' }}>{minutes.toString().padStart(2, '0')}</span>
                          <span style={{ fontSize: 14, color: 'var(--color-text-tertiary)' }}>:</span>
                          <span style={{ fontSize: 24, fontWeight: 600, color: 'var(--color-text-main)' }}>{seconds.toString().padStart(2, '0')}</span>
                        </div>
                      </div>
                    )}
                  </div>
                  
                  <div style={{ marginTop: 'auto' }}>
                     <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 4 }}>
                        <span>进度</span>
                        <span>{isPast ? '100%' : `${percent}%`}</span>
                     </div>
                     <Progress percent={isPast ? 100 : percent} showInfo={false} status={isPast ? 'exception' : 'active'} strokeColor={item.color || categoryConfig.color} size="small" />
                  </div>
                </Card>
              </Col>
            );
          })}
        </Row>
      )}

      <GreenhouseModal
        title={editingId ? "编辑倒计时" : "新建倒计时"}
        open={isModalVisible}
        onClose={() => setIsModalVisible(false)}
        kind="form"
        size="compact"
        fixedFooter
        footer={
          <div className="greenhouse-modal-compact-actions">
            <Button onClick={() => setIsModalVisible(false)}>取消</Button>
            <Button type="primary" onClick={() => void handleSave()}>保存</Button>
          </div>
        }
        destroyOnHidden
      >
        <Form form={form} layout="vertical" className="greenhouse-modal-form-stack">
          <Form.Item name="title" label="标题" rules={[{ required: true, message: '请输入标题' }]}>
            <Input placeholder="例如：期末考试、纪念日" maxLength={20} />
          </Form.Item>
          
          <Form.Item label="目标时间" required className="greenhouse-modal-section-card">
              <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                  <Form.Item name="date" noStyle rules={[{ required: true, message: '请选择日期' }]}>
                    <DatePicker classNames={datePickerClassNames} style={{ flex: 1 }} />
                  </Form.Item>
                  <Form.Item name="time" noStyle rules={[{ required: !isAllDay, message: '请选择时间' }]}>
                    <TimePicker classNames={datePickerClassNames} style={{ flex: 1 }} disabled={isAllDay} />
                  </Form.Item>
              </div>
              <Form.Item name="isAllDay" valuePropName="checked" noStyle>
                <Checkbox onChange={e => setIsAllDay(e.target.checked)}>全天 (相距时间按该天0点算，已过去时间按该天24点算)</Checkbox>
              </Form.Item>
          </Form.Item>
          
          <Form.Item label="分类" required style={{ marginBottom: 0 }}>
              <Form.Item name="category" rules={[{ required: true }]}>
                <Select classNames={selectClassNames}>
                  {CATEGORIES.map(c => (
                    <Option key={c.value} value={c.value}>{c.label}</Option>
                  ))}
                </Select>
              </Form.Item>
              
              <Form.Item
                noStyle
                shouldUpdate={(prev, current) => prev.category !== current.category}
              >
                {({ getFieldValue }) => 
                  getFieldValue('category') === 'Other' ? (
                    <Form.Item name="customCategory" label="自定义分类名称">
                      <Input placeholder="请输入自定义分类" />
                    </Form.Item>
                  ) : null
                }
              </Form.Item>
          </Form.Item>
        </Form>
      </GreenhouseModal>
    </div>
  );
};

export default CountdownTimer;
