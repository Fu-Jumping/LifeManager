import React from 'react';
import { Button, InputNumber, Popconfirm, Select } from 'antd';
import { DeleteOutlined, FolderOpenOutlined, PictureOutlined, UploadOutlined } from '@ant-design/icons';
import LocalMediaThumbnail from '../../components/media/LocalMediaThumbnail';
import GreenhouseSegmentedControl from '../../components/GreenhouseSegmentedControl';
import { greenhouseModalFloatingPanelClassNames } from '../../components/greenhouse-modal';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';

type BackgroundItem = {
  id: string;
  name: string;
  path: string;
  isCustom?: boolean;
};

type FocusTimerBackgroundPanelProps = {
  backgrounds: BackgroundItem[];
  currentBg: string | null;
  bgMode: 'static' | 'random_timer';
  bgTimerInterval: number;
  onBgModeChange: (mode: 'static' | 'random_timer') => void;
  onBgTimerIntervalChange: (value: number) => void;
  onImportFiles: () => void;
  onImportFolder: () => void;
  onClearBackground: () => void;
  onSelectBackground: (bgId: string) => void;
  onRemoveBackground: (bgId: string) => void;
  makeThumbUrl: (src: string, size?: number) => string;
};

type BackgroundGridItemProps = {
  background: BackgroundItem;
  isSelected: boolean;
  onSelect: (bgId: string) => void;
  onRemove: (bgId: string) => void;
};

const BackgroundGridItem: React.FC<BackgroundGridItemProps> = React.memo(({ background, isSelected, onSelect, onRemove }) => {
  return (
    <div
      className={`focus-background-panel__thumb${isSelected ? ' is-selected' : ''}`}
      title={background.name}
      onClick={() => onSelect(background.id)}
      data-focus-background-preset={background.isCustom ? 'false' : 'true'}
    >
      <div className="focus-background-panel__thumb-frame">
        <LocalMediaThumbnail
          source={background.path}
          alt={background.name}
          width="100%"
          height="100%"
          size={128}
          testId={`background-thumb-${background.id}`}
        />
        {isSelected ? <span className="focus-background-panel__thumb-selected" /> : null}
      </div>
      {background.isCustom ? (
        <Popconfirm
          title="移除这张背景图？"
          description="仅从素材库中移除，不会删除原文件。"
          okText="移除"
          cancelText="取消"
          okType="danger"
          onConfirm={(event) => {
            event?.stopPropagation();
            onRemove(background.id);
          }}
          onCancel={(event) => event?.stopPropagation()}
          classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
        >
          <Button
            type="text"
            size="small"
            icon={<DeleteOutlined />}
            onClick={(event) => event.stopPropagation()}
            className="focus-background-panel__thumb-remove"
          />
        </Popconfirm>
      ) : null}
    </div>
  );
});

type BackgroundGridProps = {
  backgrounds: BackgroundItem[];
  currentBg: string | null;
  onSelect: (bgId: string) => void;
  onRemove: (bgId: string) => void;
};

const BackgroundGrid: React.FC<BackgroundGridProps> = React.memo(({ backgrounds, currentBg, onSelect, onRemove }) => {
  const containerHeight = 300;
  const backgroundScrollbar = useTransientScrollbar();

  return (
    <div
      className={`${backgroundScrollbar.scrollbarClassName} focus-background-panel__thumb-scroll`}
      onScroll={backgroundScrollbar.handleScroll}
      style={{ height: containerHeight }}
    >
      {backgrounds.length === 0 ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-tertiary)', fontSize: 12 }}>暂无背景图，请导入</div>
      ) : (
        <div className="focus-background-panel__thumb-grid">
          {backgrounds.map((background) => (
            <BackgroundGridItem
              key={background.id}
              background={background}
              isSelected={currentBg === background.id}
              onSelect={onSelect}
              onRemove={onRemove}
            />
          ))}
        </div>
      )}
    </div>
  );
});

const FocusTimerBackgroundPanel: React.FC<FocusTimerBackgroundPanelProps> = ({
  backgrounds,
  currentBg,
  bgMode,
  bgTimerInterval,
  onBgModeChange,
  onBgTimerIntervalChange,
  onImportFiles,
  onImportFolder,
  onClearBackground,
  onSelectBackground,
  onRemoveBackground,
}) => {
  const bgTimerSelectValue =
    bgTimerInterval === 0.5
      ? '0.5'
      : bgTimerInterval === 1
        ? '1'
        : bgTimerInterval === 5
          ? '5'
          : bgTimerInterval === 10
            ? '10'
            : 'custom';

  return (
    <div
      className="focus-background-panel"
      style={{
        padding: 16,
        width: 320,
        color: 'var(--color-text-main)',
        background: 'var(--color-bg-container)',
        borderRadius: 20,
      }}
    >
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
            <PictureOutlined /> 背景设置
          </span>
        </div>
        <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
          <Button style={{ flex: 1 }} size="small" icon={<UploadOutlined />} onClick={onImportFiles}>
            导入文件
          </Button>
          <Button style={{ flex: 1 }} size="small" icon={<FolderOpenOutlined />} onClick={onImportFolder}>
            导入文件夹
          </Button>
          <Button style={{ flex: 1 }} size="small" onClick={onClearBackground}>
            清除背景
          </Button>
        </div>
      </div>

      <div style={{ marginBottom: 12 }}>
        <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>切换模式</div>
        <GreenhouseSegmentedControl
          options={[
            { value: 'static', label: '固定' },
            { value: 'random_timer', label: '定时随机' },
          ]}
          value={bgMode}
          onChange={(value) => onBgModeChange(value as 'static' | 'random_timer')}
          ariaLabel="背景切换模式"
          className="focus-settings-panel__segmented focus-background-panel__mode"
          testId="focus-background-mode-switch"
        />
      </div>

      {bgMode === 'random_timer' ? (
        <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12 }}>切换间隔：</span>
          <Select
            size="small"
            style={{ width: 120 }}
            value={bgTimerSelectValue}
            classNames={{ popup: { root: greenhouseModalFloatingPanelClassNames.select } }}
            onChange={(value) => {
              if (value !== 'custom') {
                onBgTimerIntervalChange(parseFloat(value));
              }
            }}
            options={[
              { label: '30s', value: '0.5' },
              { label: '1 分钟', value: '1' },
              { label: '5 分钟', value: '5' },
              { label: '10 分钟', value: '10' },
              { label: '自定义', value: 'custom' },
            ]}
          />
          {bgTimerSelectValue === 'custom' ? (
            <InputNumber
              size="small"
              min={0.1}
              max={60}
              step={0.5}
              value={bgTimerInterval}
              onChange={(value) => onBgTimerIntervalChange(value || 1)}
              style={{ width: 70 }}
              formatter={(value) => `${value} 分钟`}
              parser={(value) => parseFloat(value!.replace(' 分钟', ''))}
            />
          ) : null}
        </div>
      ) : null}

      <BackgroundGrid
        backgrounds={backgrounds}
        currentBg={currentBg}
        onSelect={onSelectBackground}
        onRemove={onRemoveBackground}
      />
    </div>
  );
};

export default FocusTimerBackgroundPanel;
