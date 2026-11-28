import React from 'react';
import { Form, Select, Switch, Typography } from 'antd';
import type { FormInstance } from 'antd';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import { greenhouseModalFloatingPanelClassNames } from '../greenhouse-modal';

const { Title, Text } = Typography;
const { Option } = Select;

const dailySummaryBoardStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
  gap: 20,
  alignItems: 'start',
};

const dailySummaryColumnStyle: React.CSSProperties = {
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};

const dailySummaryCardStyle: React.CSSProperties = {
  padding: '14px 16px',
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  color: 'var(--color-text-main)',
  cursor: 'grab',
};

const dailySummaryEmptyStateStyle: React.CSSProperties = {
  color: 'var(--color-text-tertiary)',
  textAlign: 'center',
  padding: '24px 12px',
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
  enableDailySummaryDrag?: boolean;
}

const UserOptionsDisplayTab: React.FC<UserOptionsDisplayTabProps> = ({
  form,
  sectionTitleStyle,
  enableDailySummaryDrag = true,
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
          className="user-options-greenhouse__daily-column"
          style={dailySummaryColumnStyle}
          data-dragging-over={snapshot.isDraggingOver ? 'true' : 'false'}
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
                    className="user-options-greenhouse__daily-card"
                    style={{
                      ...dailySummaryCardStyle,
                      ...(dragSnapshot.isDragging ? { transform: 'translateY(-2px)' } : {}),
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
              <div className="user-options-greenhouse__empty-state" style={dailySummaryEmptyStateStyle}>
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

  const renderStaticDailySummaryColumn = (
    droppableId: 'visible' | 'hidden',
    title: string,
    description: string,
    items: readonly DailySummarySectionItem[],
  ) => (
    <div
      data-testid={`daily-summary-dropzone-${droppableId}`}
      className="user-options-greenhouse__daily-column"
      style={dailySummaryColumnStyle}
      data-dragging-over="false"
    >
      <div>
        <Title level={5} style={{ marginTop: 0, marginBottom: 6 }}>{title}</Title>
        <Text type="secondary">{description}</Text>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
        {items.map((item) => (
          <div
            key={item.key}
            data-testid={`daily-summary-section-card-${item.key}`}
            aria-label={`每日总结板块 ${item.label}`}
            className="user-options-greenhouse__daily-card"
            style={dailySummaryCardStyle}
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
        ))}
        {items.length === 0 ? (
          <div className="user-options-greenhouse__empty-state" style={dailySummaryEmptyStateStyle}>
            <Text type="secondary">
              {droppableId === 'visible' ? '暂无显示中的板块' : '暂无隐藏中的板块'}
            </Text>
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <>
      <Title level={4} style={sectionTitleStyle}>显示设置</Title>

      <div className="user-options-greenhouse__card-stack">
        <section className="user-options-greenhouse__section-card">
          <Title level={5} style={{ marginTop: 0 }}>界面显示</Title>
          <div className="user-options-greenhouse__form-grid user-options-greenhouse__form-grid--two">
            <Form.Item name="theme" label="强调色">
              <Select classNames={{ popup: { root: `${greenhouseModalFloatingPanelClassNames.select} settings-paper-floating` } }}>
                <Option value="emerald">翠叶</Option>
                <Option value="sunrise">朝阳</Option>
                <Option value="sky">晴空</Option>
                <Option value="sunset">暮光</Option>
                <Option value="mist">晨雾</Option>
              </Select>
            </Form.Item>
            <Form.Item name="showSplashScreen" label="开屏动画" valuePropName="checked">
              <Switch checkedChildren="开启" unCheckedChildren="关闭" />
            </Form.Item>
          </div>
        </section>

        <section className="user-options-greenhouse__section-card">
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

              if (!enableDailySummaryDrag) {
                return (
                  <div style={dailySummaryBoardStyle}>
                    {renderStaticDailySummaryColumn(
                      'visible',
                      '显示中',
                      '页面和导出图都会显示。',
                      visibleSections,
                    )}
                    {renderStaticDailySummaryColumn(
                      'hidden',
                      '已隐藏',
                      '页面和导出图都会隐藏。',
                      hiddenSections,
                    )}
                  </div>
                );
              }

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
        </section>
      </div>
    </>
  );
};

export default UserOptionsDisplayTab;
