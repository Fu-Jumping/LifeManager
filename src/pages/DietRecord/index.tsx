import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  DatePicker,
  Typography,
  Space,
  Divider,
  Button,
  theme,
} from 'antd';
import { PlusOutlined, CalendarOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import WaterTracker from './components/WaterTracker';
import DietTimeline from './components/DietTimeline';
import 'dayjs/locale/zh-cn';
import type {
  AIAssistantDietRecordSourceState,
  AIAssistantLaunchRequest,
} from '../../types/ai';

const DietEntryModal = lazy(() => import('./components/DietEntryModal'));

const { Title, Text } = Typography;
const dialogFallback = null;

interface DietRecordPageProps {
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  restoreState?: AIAssistantDietRecordSourceState | null;
  onRestoreStateApplied?: () => void;
}

const DietRecordPage: React.FC<DietRecordPageProps> = ({
  restoreState,
  onRestoreStateApplied,
}) => {
  const [selectedDate, setSelectedDate] = useState(() => dayjs(restoreState?.selectedDate));
  const [isModalVisible, setIsModalVisible] = useState(false);
  const { token } = theme.useToken();
  const selectedDateText = selectedDate.format('YYYY-MM-DD');

  useEffect(() => {
    if (!restoreState?.selectedDate) {
      return;
    }

    setSelectedDate(dayjs(restoreState.selectedDate));
    onRestoreStateApplied?.();
  }, [onRestoreStateApplied, restoreState]);

  const handleDateChange = (date: dayjs.Dayjs | null) => {
    if (date) {
      setSelectedDate(date);
    }
  };

  const isToday = selectedDate.isSame(dayjs(), 'day');

  return (
    <div style={{ height: '100%', overflowY: 'auto', padding: 'clamp(16px, 3vw, 24px)' }}>
      <div style={{ maxWidth: 800, margin: '0 auto' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 24,
            gap: 16,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <Title level={3} style={{ margin: 0 }}>饮食日志 🥗</Title>
            <Text type="secondary">记录每一餐和饮水，把健康线索留在当天。</Text>
          </div>
          <Space wrap>
            <Button
              type="primary"
              shape="round"
              icon={<PlusOutlined />}
              onClick={() => setIsModalVisible(true)}
            >
              添加饮食记录
            </Button>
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
          <WaterTracker date={selectedDateText} />
        </div>

        <Divider titlePlacement="left" style={{ borderColor: token.colorBorder }}>
          <span style={{ color: token.colorTextSecondary, fontSize: 14 }}>
            {selectedDate.format('M月D日')} 饮食记录
          </span>
        </Divider>

        <DietTimeline date={selectedDateText} />
      </div>
      {isModalVisible ? (
        <Suspense fallback={dialogFallback}>
          <DietEntryModal
            visible={isModalVisible}
            onClose={() => setIsModalVisible(false)}
            defaultDate={selectedDateText}
          />
        </Suspense>
      ) : null}
    </div>
  );
};

export default DietRecordPage;
