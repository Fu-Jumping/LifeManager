import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  DatePicker,
  FloatButton,
  Typography,
  Space,
  Divider,
  Button,
  theme,
} from 'antd';
import { PlusOutlined, CalendarOutlined, RobotOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import WaterTracker from './components/WaterTracker';
import DietTimeline from './components/DietTimeline';
import 'dayjs/locale/zh-cn';
import {
  buildAIAssistantLaunchRequest,
  getAIAssistantEntrySourceUi,
} from '../../shared/ai/entrySourceUi';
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
  onOpenAIAssistant,
  restoreState,
  onRestoreStateApplied,
}) => {
  const [selectedDate, setSelectedDate] = useState(() => dayjs(restoreState?.selectedDate));
  const [isModalVisible, setIsModalVisible] = useState(false);
  const { token } = theme.useToken();
  const dietRecordSourceUi = getAIAssistantEntrySourceUi('diet-record');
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

  const handleOpenAIAssistant = (intent: 'parse' | 'recall') => {
    const suggestedInput = intent === 'recall'
      ? [
        `请围绕 ${selectedDateText} 这一天往前 7 天的饮食、饮水和作息记录，帮我做一次健康回看：`,
        '',
      ].join('\n')
      : [
        dietRecordSourceUi.defaultSuggestedInput.trimEnd(),
        `默认日期：${selectedDateText}`,
      ].join('\n');
    const contextSummary = [
      `所选日期：${selectedDateText}`,
      intent === 'parse'
        ? '未明确日期时默认记到这一天'
        : '本次健康回看默认围绕这一天往前 7 天',
      `当前入口：${intent === 'parse' ? 'AI 补记' : '健康回看'}`,
    ].join('; ');

    onOpenAIAssistant?.(buildAIAssistantLaunchRequest('diet-record', {
      initialIntent: intent,
      suggestedInput,
      contextSummary,
      activeDate: selectedDateText,
      sourceState: {
        selectedDate: selectedDateText,
      },
    }));
  };

  const isToday = selectedDate.isSame(dayjs(), 'day');

  return (
    <div style={{ height: '100%', overflowY: 'auto', padding: '24px' }}>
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
            {onOpenAIAssistant ? (
              <>
                <Button
                  icon={<RobotOutlined />}
                  data-testid="diet-record-ai-parse-entry"
                  onClick={() => handleOpenAIAssistant('parse')}
                >
                  AI 补记
                </Button>
                <Button
                  icon={<RobotOutlined />}
                  data-testid="diet-record-ai-recall-entry"
                  onClick={() => handleOpenAIAssistant('recall')}
                >
                  AI 回看
                </Button>
              </>
            ) : null}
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
            defaultDate={selectedDateText}
          />
        </Suspense>
      ) : null}
    </div>
  );
};

export default DietRecordPage;
