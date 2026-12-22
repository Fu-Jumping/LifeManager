import React, { useEffect, useState } from 'react';
import { Form, Typography } from 'antd';
import type { FormInstance } from 'antd';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import { DSSwitch, FigmaIcon } from '../design-system';
import { useTheme } from '../../context/ThemeContext';
import { DEFAULT_UI_ZOOM_FACTOR, normalizeUiZoomFactor } from '../../shared/settings';
import { PAPER_ACCENT_TOKENS } from '../../shared/startupTheme';
import type { ColorModePreference, ResolvedThemeMode } from '../../types';

const { Title, Text } = Typography;

interface AppearanceModeOption {
  id: ColorModePreference;
  name: string;
  desc: string;
}

interface ThemeAccentOption {
  id: ResolvedThemeMode;
  name: string;
  shortSlot: string;
  slot: string;
}

const APPEARANCE_MODE_OPTIONS: readonly AppearanceModeOption[] = [
  { id: 'light', name: '浅色纸面', desc: '暖白纸感，日常清晰阅读' },
  { id: 'dark', name: '深色暖炭', desc: '温润低眩光，夜间久看护眼' },
  { id: 'schedule', name: '昼夜自动', desc: '07:00 浅色 / 19:00 暖炭' },
  { id: 'system', name: '跟随系统', desc: '同步操作系统深浅色' },
] as const;

const THEME_ACCENT_OPTIONS: readonly ThemeAccentOption[] = [
  { id: 'mist', name: '晨雾', shortSlot: '00:00', slot: '凌晨 00:00–06:59' },
  { id: 'sunrise', name: '朝阳', shortSlot: '07:00', slot: '上午 07:00–11:29' },
  { id: 'sky', name: '晴空', shortSlot: '11:30', slot: '中午 11:30–13:59' },
  { id: 'emerald', name: '翠叶', shortSlot: '14:00', slot: '下午 14:00–17:29' },
  { id: 'sunset', name: '暮光', shortSlot: '17:30', slot: '傍晚 17:30–20:29' },
  { id: 'soil', name: '沃土', shortSlot: '20:30', slot: '夜晚 20:30–23:59' },
] as const;

const UI_ZOOM_OPTIONS = [
  { factor: 0.9, label: '90%' },
  { factor: 1, label: '100%' },
  { factor: 1.1, label: '110%（默认）' },
  { factor: 1.2, label: '120%' },
] as const;

const CardCheckIcon: React.FC = () => (
  <FigmaIcon name="check" size={14} className="user-options-paper__card-check" aria-hidden={true} />
);

const ControlledHiddenField: React.FC<{ value?: string | number }> = ({ value }) => (
  <input type="hidden" value={value ?? ''} readOnly />
);

const ControlledHiddenCheckbox: React.FC<{ checked?: boolean }> = ({ checked }) => (
  <input type="checkbox" checked={Boolean(checked)} readOnly />
);

const dailySummaryBoardStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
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
  justifyContent: 'space-between',
  gap: 12,
  color: 'var(--lm-ds-label-primary, var(--lm-paper-text))',
  cursor: 'pointer',
};

const dailySummaryEmptyStateStyle: React.CSSProperties = {
  color: 'var(--lm-ds-label-tertiary, var(--lm-paper-text-tertiary))',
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
  onSyncBaselineFields?: (patch: Record<string, unknown>) => void;
}

const UserOptionsDisplayTab: React.FC<UserOptionsDisplayTabProps> = ({
  form,
  sectionTitleStyle,
  enableDailySummaryDrag = true,
  onSyncBaselineFields,
}) => {
  const {
    colorModePref,
    resolvedColorMode,
    resolvedTheme,
    themeAccent,
    themeTimeAuto,
    setAppearanceMode,
    setThemeAccent,
    setThemeTimeAuto,
  } = useTheme();
  const [liveZoomFactor, setLiveZoomFactor] = useState<number>(() =>
    normalizeUiZoomFactor(form.getFieldValue('uiZoomFactor') ?? DEFAULT_UI_ZOOM_FACTOR),
  );

  useEffect(() => {
    const api = (window as unknown as { electronAPI?: Window['electronAPI'] }).electronAPI;
    let mounted = true;

    if (api?.getZoomFactor) {
      void api.getZoomFactor().then((factor) => {
        if (!mounted || typeof factor !== 'number') return;
        const normalized = normalizeUiZoomFactor(factor);
        setLiveZoomFactor(normalized);
        onSyncBaselineFields?.({ uiZoomFactor: normalized });
        form.setFieldsValue({ uiZoomFactor: normalized });
      }).catch(() => undefined);
    }

    const dispose = api?.onZoomChanged?.(({ factor }) => {
      const normalized = normalizeUiZoomFactor(factor);
      setLiveZoomFactor(normalized);
      onSyncBaselineFields?.({ uiZoomFactor: normalized });
      form.setFieldsValue({ uiZoomFactor: normalized });
    });

    return () => {
      mounted = false;
      if (typeof dispose === 'function') {
        dispose();
      }
    };
  }, [form, onSyncBaselineFields]);

  const applyZoomFactor = (nextFactor: number) => {
    const normalized = normalizeUiZoomFactor(nextFactor);
    setLiveZoomFactor(normalized);
    onSyncBaselineFields?.({ uiZoomFactor: normalized });
    form.setFieldsValue({ uiZoomFactor: normalized });
    const api = (window as unknown as { electronAPI?: Window['electronAPI'] }).electronAPI;
    void api?.setZoomFactor?.(normalized, { silent: true });
  };

  const toggleDailySummarySection = (item: DailySummarySectionItem, nextVisible: boolean) => {
    form.setFields([{ name: item.fieldName, value: nextVisible, touched: true }]);
  };

  const handleDailySummaryDragEnd = (result: DropResult) => {
    const { destination, source, draggableId } = result;
    if (!destination || destination.droppableId === source.droppableId) {
      return;
    }

    const targetSection = DAILY_SUMMARY_SECTION_ITEMS.find((item) => item.key === draggableId);
    if (!targetSection) {
      return;
    }

    toggleDailySummarySection(targetSection, destination.droppableId === 'visible');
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
          className="user-options-paper__daily-column"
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
                    title={`点击或按回车${droppableId === 'visible' ? '隐藏' : '显示'}，也可拖拽调整`}
                    onClick={() => {
                      if (!dragSnapshot.isDragging) {
                        toggleDailySummarySection(item, droppableId !== 'visible');
                      }
                    }}
                    onKeyDown={(event) => {
                      const handleKeyDown = (
                        dragProvided.dragHandleProps as {
                          onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
                        } | null
                      )?.onKeyDown;
                      handleKeyDown?.(event);
                      if (!event.repeat && !event.defaultPrevented && event.key === 'Enter') {
                        event.preventDefault();
                        toggleDailySummarySection(item, droppableId !== 'visible');
                      }
                    }}
                    className="user-options-paper__daily-card"
                    style={{
                      ...dailySummaryCardStyle,
                      ...(dragSnapshot.isDragging ? { transform: 'translateY(-2px)' } : {}),
                      ...dragProvided.draggableProps.style,
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                      <span
                        aria-hidden="true"
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: droppableId === 'visible'
                            ? 'var(--lm-ds-theme-base, var(--lm-paper-accent))'
                            : 'var(--lm-ds-label-tertiary, var(--lm-paper-text-tertiary))',
                          flexShrink: 0,
                        }}
                      />
                      <Text strong style={{ color: 'var(--lm-ds-label-primary, var(--lm-paper-text))' }}>{item.label}</Text>
                    </span>
                    <FigmaIcon
                      name={droppableId === 'visible' ? 'eye' : 'eye-off'}
                      size={14}
                      aria-hidden={true}
                      style={{ color: 'var(--lm-paper-text-tertiary)', flexShrink: 0 }}
                    />
                  </div>
                )}
              </Draggable>
            ))}
            {items.length === 0 ? (
              <div className="user-options-paper__empty-state" style={dailySummaryEmptyStateStyle}>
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
      className="user-options-paper__daily-column"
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
            role="button"
            tabIndex={0}
            data-testid={`daily-summary-section-card-${item.key}`}
            aria-label={`每日总结板块 ${item.label}`}
            onClick={() => toggleDailySummarySection(item, droppableId !== 'visible')}
            onKeyDown={(event) => {
              if (event.repeat) return;
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                toggleDailySummarySection(item, droppableId !== 'visible');
              }
            }}
            className="user-options-paper__daily-card"
            style={dailySummaryCardStyle}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <span
                aria-hidden="true"
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: droppableId === 'visible'
                    ? 'var(--lm-ds-theme-base, var(--lm-paper-accent))'
                    : 'var(--lm-ds-label-tertiary, var(--lm-paper-text-tertiary))',
                  flexShrink: 0,
                }}
              />
              <Text strong style={{ color: 'var(--lm-ds-label-primary, var(--lm-paper-text))' }}>{item.label}</Text>
            </span>
            <FigmaIcon
              name={droppableId === 'visible' ? 'eye' : 'eye-off'}
              size={14}
              aria-hidden={true}
              style={{ color: 'var(--lm-paper-text-tertiary)', flexShrink: 0 }}
            />
          </div>
        ))}
        {items.length === 0 ? (
          <div className="user-options-paper__empty-state" style={dailySummaryEmptyStateStyle}>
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

      <div className="user-options-paper__card-stack">
        <section className="user-options-paper__section-card">
          <Title level={5} style={{ marginTop: 0 }}>主题与外观</Title>
          <Form.Item name="colorModePref" hidden>
            <ControlledHiddenField />
          </Form.Item>
          <Form.Item name="themeAccent" hidden>
            <ControlledHiddenField />
          </Form.Item>
          <Form.Item name="themeTimeAuto" valuePropName="checked" hidden>
            <ControlledHiddenCheckbox />
          </Form.Item>
          <Form.Item name="uiZoomFactor" hidden>
            <ControlledHiddenField />
          </Form.Item>

          <Form.Item shouldUpdate noStyle>
            {({ getFieldsValue }) => {
              const values = getFieldsValue(true);
              const activeColorModePref: ColorModePreference = values.colorModePref ?? colorModePref;
              const activeThemeTimeAuto = typeof values.themeTimeAuto === 'boolean'
                ? values.themeTimeAuto
                : themeTimeAuto;
              const activeThemeAccent: ResolvedThemeMode = activeThemeTimeAuto
                ? resolvedTheme
                : (values.themeAccent ?? themeAccent);
              const activeZoomFactor = normalizeUiZoomFactor(
                typeof values.uiZoomFactor === 'number' ? values.uiZoomFactor : liveZoomFactor,
              );
              const activeZoomPercent = Math.round(activeZoomFactor * 100);
              const isPresetZoom = UI_ZOOM_OPTIONS.some(
                (item) => Math.abs(item.factor - activeZoomFactor) < 0.001,
              );

              return (
                <div className="user-options-paper__appearance-stack">
                  <div className="user-options-paper__appearance-block">
                    <div className="user-options-paper__appearance-head">
                      <span className="user-options-paper__appearance-label">外观模式</span>
                      <span className="user-options-paper__appearance-desc">
                        控制暖白纸面与深色暖炭切换规则，与下方 6 套主题色独立组合
                      </span>
                    </div>
                    <div
                      className="user-options-paper__mode-grid"
                      role="group"
                      aria-label="选择外观模式"
                    >
                      {APPEARANCE_MODE_OPTIONS.map((mode) => {
                        const selected = activeColorModePref === mode.id;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            className="user-options-paper__mode-card"
                            data-color-mode-option={mode.id}
                            aria-pressed={selected}
                            onClick={() => {
                              onSyncBaselineFields?.({ colorModePref: mode.id });
                              form.setFieldsValue({ colorModePref: mode.id });
                              void setAppearanceMode(mode.id);
                            }}
                          >
                            <span
                              className={`user-options-paper__mode-swatch user-options-paper__mode-swatch--${mode.id}`}
                              aria-hidden="true"
                            />
                            <span className="user-options-paper__mode-copy">
                              <strong>{mode.name}</strong>
                              <span>{mode.desc}</span>
                            </span>
                            <CardCheckIcon />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="user-options-paper__appearance-block">
                    <div className="user-options-paper__appearance-head">
                      <span className="user-options-paper__appearance-label">主题强调色</span>
                      <span className="user-options-paper__appearance-desc">
                        按凌晨到夜晚排布的 6 套纸面主题色，点选任意色卡即固定该色
                      </span>
                    </div>
                    <div
                      className={`user-options-paper__theme-auto-bar${activeThemeTimeAuto ? ' is-on' : ''}`}
                    >
                      <div className="user-options-paper__theme-auto-copy">
                        <strong>随一天时间流转</strong>
                        <span>开启后将按晨雾 → 朝阳 → 晴空 → 翠叶 → 暮光 → 沃土随钟点柔和流转</span>
                      </div>
                      <DSSwitch
                        aria-label="随一天时间流转"
                        data-testid="theme-time-auto-switch"
                        checked={activeThemeTimeAuto}
                        onChange={(checked) => {
                          onSyncBaselineFields?.({ themeTimeAuto: checked });
                          form.setFieldsValue({ themeTimeAuto: checked });
                          void setThemeTimeAuto(checked);
                        }}
                      />
                    </div>
                    <div
                      className="user-options-paper__theme-grid"
                      role="group"
                      aria-label="选择主题强调色"
                    >
                      {THEME_ACCENT_OPTIONS.map((item) => {
                        const selected = activeThemeAccent === item.id;
                        const dotColor = (
                          PAPER_ACCENT_TOKENS[resolvedColorMode][item.id]
                          || PAPER_ACCENT_TOKENS.light[item.id]
                        ).accent;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className="user-options-paper__theme-card"
                            data-theme-option={item.id}
                            aria-pressed={selected}
                            title={item.slot}
                            onClick={() => {
                              onSyncBaselineFields?.({
                                themeAccent: item.id,
                                themeTimeAuto: false,
                              });
                              form.setFieldsValue({
                                themeAccent: item.id,
                                themeTimeAuto: false,
                              });
                              void setThemeAccent(item.id);
                            }}
                          >
                            <span className="user-options-paper__theme-card-top">
                              <span
                                className="user-options-paper__theme-dot"
                                style={{ backgroundColor: dotColor }}
                              />
                              <CardCheckIcon />
                            </span>
                            <span className="user-options-paper__theme-card-meta">
                              <span className="user-options-paper__theme-name">{item.name}</span>
                              <span className="user-options-paper__theme-slot">{item.shortSlot}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="user-options-paper__appearance-block">
                    <div className="user-options-paper__appearance-head">
                      <span className="user-options-paper__appearance-label">界面缩放</span>
                      {!isPresetZoom ? (
                        <div className="user-options-paper__zoom-custom-status">
                          <span className="user-options-paper__zoom-custom-badge">
                            当前 {activeZoomPercent}%
                          </span>
                          <button
                            type="button"
                            className="user-options-paper__zoom-reset-btn"
                            onClick={() => applyZoomFactor(DEFAULT_UI_ZOOM_FACTOR)}
                          >
                            恢复 110%
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <div
                      className="user-options-paper__zoom-grid"
                      role="group"
                      aria-label="选择界面缩放比例"
                    >
                      {UI_ZOOM_OPTIONS.map((item) => {
                        const selected = Math.abs(activeZoomFactor - item.factor) < 0.001;
                        return (
                          <button
                            key={item.factor}
                            type="button"
                            className="user-options-paper__zoom-btn"
                            data-zoom-option={String(item.factor)}
                            aria-pressed={selected}
                            onClick={() => applyZoomFactor(item.factor)}
                          >
                            <span>{item.label}</span>
                            <CardCheckIcon />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            }}
          </Form.Item>

          <div className="user-options-paper__splash-row">
            <Form.Item name="showSplashScreen" label="开屏动画" valuePropName="checked">
              <DSSwitch />
            </Form.Item>
          </div>
        </section>

        <section className="user-options-paper__section-card">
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
