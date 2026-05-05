import React from 'react';
import { Alert, Divider, Form, Input, Select, Switch, Typography } from 'antd';
import type { FormInstance } from 'antd';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import type { AppSettings } from '../../types';
import { getGreetingMessage } from '../../utils/timeUtils';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

const previewCardStyle: React.CSSProperties = {
  background: 'var(--color-bg-subtle)',
  borderRadius: 14,
  border: '1px solid var(--color-border-light)',
  padding: 16,
  minHeight: 148,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
};

const dailySummaryBoardStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
  gap: 20,
  alignItems: 'start',
};

const dailySummaryColumnStyle: React.CSSProperties = {
  background: 'var(--color-bg-subtle)',
  border: '1px solid var(--color-border-light)',
  borderRadius: 18,
  padding: 16,
  minHeight: 360,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};

const dailySummaryCardStyle: React.CSSProperties = {
  background: 'var(--color-bg-container)',
  border: '1px solid var(--color-border)',
  borderRadius: 14,
  padding: '14px 16px',
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  color: 'var(--color-text-main)',
  cursor: 'grab',
  boxShadow: '0 4px 12px var(--color-shadow)',
};

const dailySummaryEmptyStateStyle: React.CSSProperties = {
  color: 'var(--color-text-tertiary)',
  textAlign: 'center',
  padding: '24px 12px',
  borderRadius: 12,
  border: '1px dashed var(--color-border-light)',
};

type DailySummarySectionItem = {
  key: 'sleep' | 'focus' | 'diet' | 'journal' | 'tasks' | 'projectProgress' | 'habits' | 'tomorrowTasks';
  fieldName:
    | 'showDailySummarySleep'
    | 'showDailySummaryFocus'
    | 'showDailySummaryDiet'
    | 'showDailySummaryJournal'
    | 'showDailySummaryTasks'
    | 'showDailySummaryProjectProgress'
    | 'showDailySummaryHabits'
    | 'showDailySummaryTomorrowTasks';
  label: string;
};

const DAILY_SUMMARY_SECTION_ITEMS: readonly DailySummarySectionItem[] = [
  { key: 'sleep', fieldName: 'showDailySummarySleep', label: '昨日睡眠' },
  { key: 'focus', fieldName: 'showDailySummaryFocus', label: '今日专注' },
  { key: 'diet', fieldName: 'showDailySummaryDiet', label: '今日饮食' },
  { key: 'journal', fieldName: 'showDailySummaryJournal', label: '今日记录' },
  { key: 'tasks', fieldName: 'showDailySummaryTasks', label: '任务板块' },
  { key: 'projectProgress', fieldName: 'showDailySummaryProjectProgress', label: '项目进度' },
  { key: 'habits', fieldName: 'showDailySummaryHabits', label: '习惯打卡' },
  { key: 'tomorrowTasks', fieldName: 'showDailySummaryTomorrowTasks', label: '明天任务' },
] as const;

interface UserOptionsDisplayTabProps {
  form: FormInstance;
  buildSettingsFromValues: (values: Record<string, any>) => AppSettings;
  sectionTitleStyle: React.CSSProperties;
}

const UserOptionsDisplayTab: React.FC<UserOptionsDisplayTabProps> = ({
  form,
  buildSettingsFromValues,
  sectionTitleStyle,
}) => {
  const handleDailySummaryDragEnd = (result: DropResult) => {
    const { destination, source, draggableId } = result;
    if (!destination || destination.droppableId === source.droppableId) {
      return;
    }

    const targetSection = DAILY_SUMMARY_SECTION_ITEMS.find((item) => item.key === draggableId);
    if (!targetSection) {
      return;
    }

    form.setFieldValue(targetSection.fieldName, destination.droppableId === 'visible');
  };

  const renderDailySummaryColumn = (
    droppableId: 'visible' | 'hidden',
    title: string,
    description: string,
    items: readonly DailySummarySectionItem[],
  ) => (
    <Droppable droppableId={droppableId}>
      {(provided, snapshot) => (
        <div
          data-testid={`daily-summary-dropzone-${droppableId}`}
          ref={provided.innerRef}
          {...provided.droppableProps}
          style={{
            ...dailySummaryColumnStyle,
            background: snapshot.isDraggingOver ? 'var(--color-bg-item-hover)' : dailySummaryColumnStyle.background,
          }}
        >
          <div>
            <Title level={5} style={{ marginTop: 0, marginBottom: 6 }}>{title}</Title>
            <Text type="secondary">{description}</Text>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
            {items.map((item, index) => (
              <Draggable key={item.key} draggableId={item.key} index={index}>
                {(dragProvided, dragSnapshot) => (
                  <div
                    ref={dragProvided.innerRef}
                    {...dragProvided.draggableProps}
                    {...dragProvided.dragHandleProps}
                    data-testid={`daily-summary-section-card-${item.key}`}
                    aria-label={`每日总结板块 ${item.label}`}
                    style={{
                      ...dailySummaryCardStyle,
                      boxShadow: dragSnapshot.isDragging
                        ? '0 10px 24px var(--color-shadow)'
                        : dailySummaryCardStyle.boxShadow,
                      ...dragProvided.draggableProps.style,
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: droppableId === 'visible'
                          ? 'var(--color-primary)'
                          : 'var(--color-text-tertiary)',
                        flexShrink: 0,
                      }}
                    />
                    <Text strong style={{ color: 'var(--color-text-main)' }}>{item.label}</Text>
                  </div>
                )}
              </Draggable>
            ))}
            {items.length === 0 ? (
              <div style={dailySummaryEmptyStateStyle}>
                <Text type="secondary">
                  {droppableId === 'visible' ? '当前没有显示中的板块' : '当前没有隐藏中的板块'}
                </Text>
              </div>
            ) : null}
            {provided.placeholder}
          </div>
        </div>
      )}
    </Droppable>
  );

  return (
    <Form form={form} layout="vertical">
      <Title level={4} style={sectionTitleStyle}>陪伴与欢迎</Title>
      <Alert
        title="系统会根据时间、当天安排和专注状态自动生成欢迎语"
        description="这里不需要自己写早安午安晚安。你只需要告诉我，你更喜欢被怎样称呼，以及整体彩度和温度。"
        type="info"
        showIcon
        style={{ marginBottom: 20 }}
      />

      <Form.Item name="companionUseCustomName" label="使用自定义称呼" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item shouldUpdate={(prev, curr) => prev.companionUseCustomName !== curr.companionUseCustomName} noStyle>
        {({ getFieldValue }) => getFieldValue('companionUseCustomName') ? (
          <Form.Item name="companionCustomName" label="自定义称呼">
            <Input placeholder="比如：阿满、小满同学、小朋友" maxLength={20} />
          </Form.Item>
        ) : null}
      </Form.Item>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <Form.Item name="companionTone" label="陪伴风格" style={{ flex: '1 1 260px' }}>
          <Select>
            <Option value="gentle">温柔陪伴</Option>
            <Option value="calm">安静克制</Option>
            <Option value="light">轻松明亮</Option>
          </Select>
        </Form.Item>
        <Form.Item name="companionNameUsage" label="名字出现方式" style={{ flex: '1 1 260px' }}>
          <Select>
            <Option value="balanced">自然出现（推荐）</Option>
            <Option value="always">每次都带上称呼</Option>
            <Option value="minimal">尽量少直接点名</Option>
          </Select>
        </Form.Item>
      </div>

      <Form.Item name="companionLateNightCare" label="深夜时更温柔地提醒我" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item name="companionFocusCare" label="当天已有专注时，优先给我一点肯定和松弛感" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>

      <Form.Item shouldUpdate noStyle>
        {({ getFieldsValue }) => {
          const draftSettings = buildSettingsFromValues(getFieldsValue(true));
          const previewItems = [
            {
              title: '清晨打开',
              context: { now: new Date('2026-03-20T08:30:00'), plannedCount: 2, focusMinutes: 0 },
            },
            {
              title: '晚上收尾',
              context: { now: new Date('2026-03-20T19:30:00'), plannedCount: 3, focusMinutes: 60 },
            },
            {
              title: '深夜使用',
              context: { now: new Date('2026-03-20T23:20:00'), plannedCount: 5, focusMinutes: 90 },
            },
          ] as const;

          return (
            <div style={{ marginTop: 24 }}>
              <Title level={5} style={{ marginTop: 0, marginBottom: 12 }}>效果预览</Title>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                {previewItems.map((item) => {
                  const greeting = getGreetingMessage(
                    draftSettings.general.username,
                    draftSettings,
                    item.context,
                  );

                  return (
                    <div key={item.title} style={previewCardStyle}>
                      <Text type="secondary" style={{ fontSize: 12 }}>{item.title}</Text>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontSize: 26 }}>{greeting.icon}</span>
                        <Text strong style={{ color: 'var(--color-text-main)' }}>{greeting.greeting}</Text>
                      </div>
                      <Text type="secondary" style={{ lineHeight: 1.7 }}>{greeting.supportingText}</Text>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        }}
      </Form.Item>

      <Divider style={{ margin: '28px 0 24px' }} />

      <Title level={4} style={sectionTitleStyle}>主题与界面</Title>
      <Form.Item name="theme" label="主题模式">
        <Select>
          <Option value="emerald">翠叶</Option>
          <Option value="soil">深壤</Option>
          <Option value="mist">晨雾</Option>
          <Option value="sunrise">朝阳</Option>
          <Option value="sky">晴空</Option>
          <Option value="sunset">暮光</Option>
          <Option value="auto">跟随时间自动切换</Option>
        </Select>
      </Form.Item>
      <Form.Item shouldUpdate={(prev, curr) => prev.theme !== curr.theme} noStyle>
        {({ getFieldValue }) => getFieldValue('theme') === 'auto' ? (
          <Alert
            title="自动切换时间表"
            description="05:00-08:00 晨雾，08:00-11:00 朝阳，11:00-14:00 翠叶，14:00-16:00 晴空，16:00-19:00 暮光，19:00-05:00 深壤。"
            type="info"
            showIcon
            style={{ marginBottom: 20 }}
          />
        ) : null}
      </Form.Item>
      <Form.Item name="showSplashScreen" label="显示开屏动画" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item name="closeAction" label="关闭窗口时">
        <Select>
          <Option value="ask">每次询问</Option>
          <Option value="quit">直接退出</Option>
          <Option value="tray">隐藏到系统托盘</Option>
        </Select>
      </Form.Item>

      <Divider style={{ margin: '28px 0 24px' }} />

      <Title level={4} style={sectionTitleStyle}>每日总结</Title>
      <Alert
        description="拖动卡片决定哪些板块显示在每日总结页面和导出图中。隐藏只会影响展示，不会删除底层数据。"
        type="info"
        showIcon
        style={{ marginBottom: 20 }}
      />
      <Paragraph type="secondary" style={{ marginTop: 0 }}>
        任务板块在页面里对应“待办清单”，在导出图里对应“完成任务”。
      </Paragraph>

      <Form.Item shouldUpdate noStyle>
        {({ getFieldsValue }) => {
          const values = getFieldsValue(true);
          const visibleSections = DAILY_SUMMARY_SECTION_ITEMS.filter(
            (item) => values[item.fieldName] !== false,
          );
          const hiddenSections = DAILY_SUMMARY_SECTION_ITEMS.filter(
            (item) => values[item.fieldName] === false,
          );

          return (
            <DragDropContext onDragEnd={handleDailySummaryDragEnd}>
              <div style={dailySummaryBoardStyle}>
                {renderDailySummaryColumn(
                  'visible',
                  '显示中的板块',
                  '这些板块会出现在每日总结页面和导出图中。',
                  visibleSections,
                )}
                {renderDailySummaryColumn(
                  'hidden',
                  '隐藏中的板块',
                  '拖到这里的板块会从页面和导出图中一起隐藏。',
                  hiddenSections,
                )}
              </div>
            </DragDropContext>
          );
        }}
      </Form.Item>
    </Form>
  );
};

export default UserOptionsDisplayTab;
