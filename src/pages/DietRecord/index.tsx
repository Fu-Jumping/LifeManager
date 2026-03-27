import React, { Suspense, lazy, useState } from 'react';
import { Layout, DatePicker, FloatButton, Typography, Space, Divider, Button, theme } from 'antd';
import { PlusOutlined, CalendarOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import WaterTracker from './components/WaterTracker';
import DietTimeline from './components/DietTimeline';
import 'dayjs/locale/zh-cn';

const DietEntryModal = lazy(() => import('./components/DietEntryModal'));

const { Content } = Layout;
const { Title, Text } = Typography;
const dialogFallback = null;

const DietRecordPage: React.FC = () => {
  const [selectedDate, setSelectedDate] = useState(dayjs());
  const [isModalVisible, setIsModalVisible] = useState(false);
  const { token } = theme.useToken();

  const handleDateChange = (date: dayjs.Dayjs | null) => {
    if (date) {
      setSelectedDate(date);
    }
  };

  const isToday = selectedDate.isSame(dayjs(), 'day');

  return (
    <div style={{ height: '100%', overflowY: 'auto', padding: '24px' }}>
      <div style={{ maxWidth: 800, margin: '0 auto' }}>
        <div style={{ 
          display: 'flex', 
          justifyContent: 'space-between', 
          alignItems: 'center', 
          marginBottom: 24
        }}>
          <div>
            <Title level={3} style={{ margin: 0 }}>饮食日志 🥗</Title>
            <Text type="secondary">记录每一餐，照顾好身体</Text>
          </div>
          <Space>
            <Button 
              icon={<CalendarOutlined />} 
              onClick={() => setSelectedDate(dayjs())}
              disabled={isToday}
            >
              今天
            </Button>
            <DatePicker 
              value={selectedDate} 
              onChange={handleDateChange} 
              allowClear={false}
              style={{ width: 140 }}
            />
          </Space>
        </div>

        <div style={{ marginBottom: 32 }}>
          <WaterTracker date={selectedDate.format('YYYY-MM-DD')} />
        </div>

        <Divider titlePlacement="left" style={{ borderColor: token.colorBorder }}>
          <span style={{ color: token.colorTextSecondary, fontSize: 14 }}>
            {selectedDate.format('M月D日')} 饮食记录
          </span>
        </Divider>

        <DietTimeline date={selectedDate.format('YYYY-MM-DD')} />
      </div>

      <FloatButton 
        type="primary" 
        icon={<PlusOutlined />} 
        tooltip="记一笔"
        onClick={() => setIsModalVisible(true)}
        style={{ right: 48, bottom: 48 }}
      />

      {isModalVisible ? (
        <Suspense fallback={dialogFallback}>
          <DietEntryModal
            visible={isModalVisible}
            onClose={() => setIsModalVisible(false)}
            defaultDate={selectedDate.format('YYYY-MM-DD')}
          />
        </Suspense>
      ) : null}
    </div>
  );
};

export default DietRecordPage;
