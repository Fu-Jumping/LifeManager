import React, { useEffect, useMemo, useState } from 'react';
import {
  Button,
  DatePicker,
  Segmented,
  Space,
  Typography,
} from 'antd';
import { CalendarOutlined, CoffeeOutlined, MoonOutlined, RobotOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import type {
  AIAssistantDietRecordSourceState,
  AIAssistantHealthRecordSourceState,
  AIAssistantLaunchRequest,
} from '../../types/ai';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import DietHealthSection from './components/DietHealthSection';
import SleepHealthSection from './components/SleepHealthSection';
import { buildHealthRecordAIContextSummary } from '../../shared/ai/entryContextSummary';
import { buildAIAssistantLaunchRequest } from '../../shared/ai/entrySourceUi';

dayjs.locale('zh-cn');

const { Title, Text } = Typography;

type HealthRecordSection = 'sleep' | 'diet';

const SECTION_STORAGE_KEY = 'health-record:last-section';

interface HealthRecordPageProps {
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  restoreState?: AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null;
  onRestoreStateApplied?: () => void;
  onAIContextStateChange?: (state: AIAssistantHealthRecordSourceState) => void;
}

const resolveSectionFromRestoreState = (
  restoreState?: AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null,
): HealthRecordSection | null => {
  if (!restoreState) {
    return null;
  }

  if ('activeSection' in restoreState) {
    return restoreState.activeSection;
  }

  return 'diet';
};

const resolveStoredSection = (): HealthRecordSection => {
  const stored = window.localStorage.getItem(SECTION_STORAGE_KEY);
  return stored === 'diet' ? 'diet' : 'sleep';
};

const resolveInitialSelectedDate = (
  restoreState?: AIAssistantHealthRecordSourceState | AIAssistantDietRecordSourceState | null,
) => {
  const parsed = dayjs(restoreState?.selectedDate);
  return parsed.isValid() ? parsed : dayjs();
};

const HealthRecordPage: React.FC<HealthRecordPageProps> = ({
  onOpenAIAssistant,
  restoreState,
  onRestoreStateApplied,
  onAIContextStateChange,
}) => {
  const restoredSection = resolveSectionFromRestoreState(restoreState);
  const [activeSection, setActiveSection] = useState<HealthRecordSection>(
    () => restoredSection ?? resolveStoredSection(),
  );
  const [selectedDate, setSelectedDate] = useState(() => resolveInitialSelectedDate(restoreState));
  const pageScrollbar = useTransientScrollbar();

  useEffect(() => {
    if (!restoreState?.selectedDate) {
      return;
    }

    const parsedRestoreDate = dayjs(restoreState.selectedDate);
    setSelectedDate(parsedRestoreDate.isValid() ? parsedRestoreDate : dayjs());
    if (restoredSection) {
      setActiveSection(restoredSection);
    }
    onRestoreStateApplied?.();
  }, [onRestoreStateApplied, restoreState, restoredSection]);

  useEffect(() => {
    window.localStorage.setItem(SECTION_STORAGE_KEY, activeSection);
  }, [activeSection]);

  const selectedDateText = selectedDate.format('YYYY-MM-DD');
  const isToday = selectedDate.isSame(dayjs(), 'day');
  const healthRecordAIContextSummary = useMemo(
    () => buildHealthRecordAIContextSummary({
      selectedDate: selectedDateText,
      activeSection,
    }),
    [activeSection, selectedDateText],
  );
  const handleOpenHealthRecordAIAssistant = () => {
    if (!onOpenAIAssistant) {
      return;
    }

    const sectionPrompt = activeSection === 'sleep'
      ? `请结合 ${selectedDateText} 的睡眠记录上下文，帮我补记、回看或分析睡眠和恢复感：\n\n`
      : `请结合 ${selectedDateText} 的饮食/饮水记录上下文，帮我补记、回看或分析健康线索：\n\n`;

    onOpenAIAssistant(buildAIAssistantLaunchRequest('health-record', {
      initialIntent: 'parse',
      activeDate: selectedDateText,
      suggestedInput: sectionPrompt,
      contextSummary: healthRecordAIContextSummary,
      sourceState: {
        selectedDate: selectedDateText,
        activeSection,
      },
    }));
  };
  const sectionIntro = useMemo(
    () => (
      activeSection === 'sleep'
        ? '围绕昨夜主睡眠与午睡补记，持续观察作息规律和恢复感。'
        : '延续原有饮食与饮水工作流，保持低阻力连续记录。'
    ),
    [activeSection],
  );

  useEffect(() => {
    onAIContextStateChange?.({
      selectedDate: selectedDateText,
      activeSection,
    });
  }, [activeSection, onAIContextStateChange, selectedDateText]);

  return (
    <div
      data-testid="health-record-scroll-container"
      className={pageScrollbar.scrollbarClassName}
      onScroll={pageScrollbar.handleScroll}
      style={{
        height: '100%',
        overflowY: 'auto',
        overflowX: 'hidden',
        padding: 'clamp(16px, 3vw, 24px)',
      }}
    >
      <div style={{ maxWidth: 1240, margin: '0 auto' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 16,
            marginBottom: 24,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <Title level={3} style={{ margin: 0 }}>健康记录</Title>
            <Text type="secondary">{sectionIntro}</Text>
            <div data-testid="health-record-restore-selected-date" style={{ display: 'none' }}>
              {selectedDateText}
            </div>
            <div data-testid="health-record-active-section" style={{ display: 'none' }}>
              {activeSection}
            </div>
          </div>

          <Space wrap>
            <Segmented<HealthRecordSection>
              value={activeSection}
              onChange={(value) => setActiveSection(value)}
              options={[
                {
                  value: 'sleep',
                  label: (
                    <Space size={4}>
                      <MoonOutlined />
                      睡眠
                    </Space>
                  ),
                },
                {
                  value: 'diet',
                  label: (
                    <Space size={4}>
                      <CoffeeOutlined />
                      饮食/饮水
                    </Space>
                  ),
                },
              ]}
            />

            <Button
              data-testid="health-record-ai-chat-entry"
              icon={<RobotOutlined />}
              disabled={!onOpenAIAssistant}
              onClick={handleOpenHealthRecordAIAssistant}
            >
              AI 助手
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
              onChange={(value) => {
                if (value) {
                  setSelectedDate(value);
                }
              }}
              allowClear={false}
              style={{ width: 140 }}
            />
          </Space>
        </div>

        {activeSection === 'sleep' ? (
          <SleepHealthSection selectedDate={selectedDate} />
        ) : (
          <DietHealthSection selectedDate={selectedDate} />
        )}
      </div>
    </div>
  );
};

export default HealthRecordPage;
