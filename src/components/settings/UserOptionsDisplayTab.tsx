import React from 'react';
import { Divider, Form, Select, Switch, Typography } from 'antd';
import type { FormInstance } from 'antd';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';

const { Title, Text } = Typography;
const { Option } = Select;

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
  { key: 'tasks', fieldName: 'showDailySummaryTasks', label: '待办清单' },
  { key: 'projectProgress', fieldName: 'showDailySummaryProjectProgress', label: '项目进度' },
  { key: 'habits', fieldName: 'showDailySummaryHabits', label: '习惯打卡' },
  { key: 'tomorrowTasks', fieldName: 'showDailySummaryTomorrowTasks', label: '明日计划' },
] as const;

interface UserOptionsDisplayTabProps {
  form: FormInstance;
  sectionTitleStyle: React.CSSProperties;
}

const UserOptionsDisplayTab: React.FC<UserOptionsDisplayTabProps> = ({
  form,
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
                  {droppableId === 'visible' ? '暂无显示中的板块' : '暂无隐藏中的板块'}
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
      <Title level={4} style={sectionTitleStyle}>显示设置</Title>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
        <Form.Item name="theme" label="主题">
          <Select>
            <Option value="emerald">翠叶</Option>
            <Option value="soil">深壤</Option>
            <Option value="mist">晨雾</Option>
            <Option value="sunrise">朝阳</Option>
            <Option value="sky">晴空</Option>
            <Option value="sunset">暮光</Option>
            <Option value="auto">自动切换</Option>
          </Select>
        </Form.Item>
        <Form.Item name="showSplashScreen" label="开屏动画" valuePropName="checked">
          <Switch checkedChildren="开启" unCheckedChildren="关闭" />
        </Form.Item>
      </div>

      <Form.Item shouldUpdate={(prev, curr) => prev.theme !== curr.theme} noStyle>
        {({ getFieldValue }) => getFieldValue('theme') === 'auto' ? (
          <Text type="secondary" style={{ display: 'block', marginBottom: 4 }}>
            自动切换：05:00-08:00 晨雾，08:00-11:00 朝阳，11:00-14:00 翠叶，14:00-16:00 晴空，16:00-19:00 暮光，19:00-05:00 深壤。
          </Text>
        ) : null}
      </Form.Item>

      <Divider style={{ margin: '24px 0 20px' }} />

      <Title level={5} style={{ marginTop: 0 }}>每日总结</Title>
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
                  '显示中',
                  '页面和导出图都会显示。',
                  visibleSections,
                )}
                {renderDailySummaryColumn(
                  'hidden',
                  '已隐藏',
                  '页面和导出图都会隐藏。',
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
