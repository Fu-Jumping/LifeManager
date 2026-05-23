import React from 'react';
import { Button, InputNumber, Popconfirm, Radio, Select } from 'antd';
import { DeleteOutlined, FolderOpenOutlined, PictureOutlined, UploadOutlined } from '@ant-design/icons';
import LocalMediaThumbnail from '../../components/media/LocalMediaThumbnail';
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
  const itemHeight = 48;

  return (
    <div
      title={background.name}
      onClick={() => onSelect(background.id)}
      style={{
        height: itemHeight,
        borderRadius: 4,
        background: 'var(--color-bg-subtle)',
        cursor: 'pointer',
        border: isSelected ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
        opacity: isSelected ? 1 : 0.7,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <LocalMediaThumbnail
        source={background.path}
        alt={background.name}
        width="100%"
        height="100%"
        size={128}
        testId={`background-thumb-${background.id}`}
      />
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
        >
          <Button
            type="text"
            size="small"
            icon={<DeleteOutlined />}
            onClick={(event) => event.stopPropagation()}
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              padding: 0,
              width: 22,
              height: 22,
              color: '#fff',
              background: 'rgba(0,0,0,0.35)',
            }}
          />
        </Popconfirm>
      ) : null}
      {isSelected ? (
        <div
          style={{ position: 'absolute', inset: 0, background: 'color-mix(in srgb, var(--color-primary), transparent 80%)', pointerEvents: 'none' }}
        />
      ) : null}
    </div>
  );
});

type BackgroundGridProps = {
  backgrounds: BackgroundItem[];
  currentBg: string | null;
  onSelect: (bgId: string) => void;
  onRemove: (bgId: string) => void;
  makeThumbUrl: (src: string, size?: number) => string;
};

const BackgroundGrid: React.FC<BackgroundGridProps> = React.memo(({ backgrounds, currentBg, onSelect, onRemove, makeThumbUrl }) => {
  const containerHeight = 300;
  const itemHeight = 48;
  const gap = 8;
  const backgroundScrollbar = useTransientScrollbar();

  return (
    <div
      className={backgroundScrollbar.scrollbarClassName}
      onScroll={backgroundScrollbar.handleScroll}
      style={{ height: containerHeight, overflowY: 'auto', borderRadius: 14 }}
    >
      {backgrounds.length === 0 ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-tertiary)', fontSize: 12 }}>暂无背景图，请导入</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap }}>
          {backgrounds.map((background) => (
            <BackgroundGridItem
              key={background.id}
              background={background}
              isSelected={currentBg === background.id}
              onSelect={onSelect}
              onRemove={onRemove}
            />
          ))}
          {currentBg === '__legacy_disabled__'
            ? backgrounds.map((background) => (
                <div
                  key={background.id}
                  title={background.name}
                  onClick={() => onSelect(background.id)}
                  style={{
                    height: itemHeight,
                    borderRadius: 4,
                    background: 'var(--color-bg-subtle)',
                    cursor: 'pointer',
                    border: currentBg === background.id ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                    opacity: currentBg === background.id ? 1 : 0.7,
                    position: 'relative',
                    overflow: 'hidden',
                  }}
                >
                  <img
                    src={makeThumbUrl(background.path, 128)}
                    alt={background.name}
                    loading="lazy"
                    decoding="async"
                    width={96}
                    height={48}
                    draggable={false}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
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
                    >
                      <Button
                        type="text"
                        size="small"
                        icon={<DeleteOutlined />}
                        onClick={(event) => event.stopPropagation()}
                        style={{
                          position: 'absolute',
                          top: 0,
                          right: 0,
                          padding: 0,
                          width: 22,
                          height: 22,
                          color: '#fff',
                          background: 'rgba(0,0,0,0.35)',
                        }}
                      />
                    </Popconfirm>
                  ) : null}
                  {currentBg === background.id ? (
                    <div
                      style={{ position: 'absolute', inset: 0, background: 'color-mix(in srgb, var(--color-primary), transparent 80%)', pointerEvents: 'none' }}
                    />
                  ) : null}
                </div>
              ))
            : null}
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
  makeThumbUrl,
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
        <Radio.Group
          value={bgMode}
          onChange={(event) => onBgModeChange(event.target.value as 'static' | 'random_timer')}
          size="small"
          style={{ width: '100%' }}
        >
          <Radio.Button value="static" style={{ width: '50%', textAlign: 'center' }}>
            固定
          </Radio.Button>
          <Radio.Button value="random_timer" style={{ width: '50%', textAlign: 'center' }}>
            定时随机
          </Radio.Button>
        </Radio.Group>
      </div>

      {bgMode === 'random_timer' ? (
        <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12 }}>切换间隔：</span>
          <Select
            size="small"
            style={{ width: 120 }}
            value={bgTimerSelectValue}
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
        makeThumbUrl={makeThumbUrl}
      />
    </div>
  );
};

export default FocusTimerBackgroundPanel;
