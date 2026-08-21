import React from 'react';
import { Button, Popconfirm, Slider, Space, Switch, Tooltip } from 'antd';
import { DeleteOutlined, FolderOpenOutlined, RetweetOutlined, SoundOutlined, SwapOutlined, UploadOutlined } from '@ant-design/icons';
import GreenhouseSegmentedControl from '../../components/GreenhouseSegmentedControl';
import { greenhouseModalFloatingPanelClassNames } from '../../components/greenhouse-modal';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';

type NoiseItem = {
  id: string;
  name: string;
  path: string;
  isCustom?: boolean;
};

type FocusTimerAudioPanelProps = {
  isPlayingNoise: boolean;
  audioMode: 'sequence' | 'random' | 'single';
  volume: number;
  noises: NoiseItem[];
  currentNoise: string | null;
  onTogglePlayback: (checked: boolean) => void;
  onImportFiles: () => void;
  onImportFolder: () => void;
  onAudioModeChange: (mode: 'sequence' | 'random' | 'single') => void;
  onVolumeChange: (value: number) => void;
  onVolumeCommit: (value: number) => void | Promise<void>;
  onSelectNoise: (noiseId: string) => void;
  onRemoveNoise: (noiseId: string) => void;
};

const FocusTimerAudioPanel: React.FC<FocusTimerAudioPanelProps> = ({
  isPlayingNoise,
  audioMode,
  volume,
  noises,
  currentNoise,
  onTogglePlayback,
  onImportFiles,
  onImportFolder,
  onAudioModeChange,
  onVolumeChange,
  onVolumeCommit,
  onSelectNoise,
  onRemoveNoise,
}) => {
  const audioScrollbar = useTransientScrollbar();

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
          <SoundOutlined /> 背景音设置
        </span>
        <Switch checked={isPlayingNoise} onChange={onTogglePlayback} checkedChildren="开" unCheckedChildren="关" />
      </div>
      <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
        <Button style={{ flex: 1 }} size="small" icon={<UploadOutlined />} onClick={onImportFiles}>
          导入文件
        </Button>
        <Button style={{ flex: 1 }} size="small" icon={<FolderOpenOutlined />} onClick={onImportFolder}>
          导入文件夹
        </Button>
      </div>
    </div>

    <div style={{ marginBottom: 12 }}>
      <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-secondary)' }}>播放模式</div>
      <GreenhouseSegmentedControl
        options={[
          {
            value: 'sequence',
            label: (
              <Tooltip title="顺序播放" classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}>
                <Space><SwapOutlined /> 顺序</Space>
              </Tooltip>
            ),
          },
          {
            value: 'random',
            label: (
              <Tooltip title="随机播放" classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}>
                <Space><RetweetOutlined /> 随机</Space>
              </Tooltip>
            ),
          },
          {
            value: 'single',
            label: (
              <Tooltip title="单曲循环" classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}>
                <Space>
                  <span role="img" aria-label="单曲循环" className="anticon anticon-repeat-one">
                    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true">
                      <path d="M7,7H17V10L21,6L17,2V5H5V11H7V7M17,17H7V14L3,18L7,22V19H19V13H17V17M13,15V9H12L10,10V11.5L11.5,10.5H12V15H13Z" />
                    </svg>
                  </span>
                  单曲循环
                </Space>
              </Tooltip>
            ),
          },
        ]}
        value={audioMode}
        onChange={(value) => onAudioModeChange(value as 'sequence' | 'random' | 'single')}
        ariaLabel="播放模式"
        className="focus-settings-panel__segmented focus-audio-panel__mode"
        testId="focus-audio-mode-switch"
      />
    </div>

    <div style={{ marginBottom: 16 }}>
      <Slider
        data-testid="focus-volume-slider"
        min={0}
        max={100}
        value={volume}
        onChange={(value) => onVolumeChange(Array.isArray(value) ? value[0] : value)}
        onAfterChange={(value) => void onVolumeCommit(Array.isArray(value) ? value[0] : value)}
      />
    </div>

    <div
      className={audioScrollbar.scrollbarClassName}
      onScroll={audioScrollbar.handleScroll}
      style={{ maxHeight: 200, overflowY: 'auto', border: '1px solid var(--color-border-light)', borderRadius: 14 }}
    >
      {noises.length === 0 ? (
        <div style={{ padding: 12, color: 'var(--color-text-tertiary)', fontSize: 12 }}>暂无背景音</div>
      ) : (
        noises.map((item) => (
          <div
            key={item.id}
            onClick={() => onSelectNoise(item.id)}
            style={{
              cursor: 'pointer',
              padding: '8px 12px',
              display: 'flex',
              alignItems: 'center',
              background: currentNoise === item.id ? 'var(--color-item-hover)' : 'transparent',
              color: currentNoise === item.id ? 'var(--color-primary)' : 'inherit',
            }}
          >
            <div style={{ flex: 1, overflow: 'hidden', whiteSpace: 'nowrap', position: 'relative' }}>
              <div
                className={currentNoise === item.id ? 'scrolling-text' : ''}
                style={{
                  display: 'inline-block',
                  paddingRight: currentNoise === item.id ? 20 : 0,
                }}
              >
                {item.name}
              </div>
              <style>{`
                @keyframes scrollText {
                  0% { transform: translateX(0); }
                  100% { transform: translateX(-50%); }
                }
                .scrolling-text {
                  animation: scrollText 10s linear infinite;
                  min-width: 100%;
                  white-space: nowrap;
                }
              `}</style>
            </div>
            {currentNoise === item.id && isPlayingNoise ? <SoundOutlined /> : null}
            {item.isCustom ? (
              <Popconfirm
                title="移除该音频？"
                description="仅从素材库中移除，不会删除原文件。"
                okText="移除"
                cancelText="取消"
                okType="danger"
                onConfirm={(event) => {
                  event?.stopPropagation();
                  onRemoveNoise(item.id);
                }}
                onCancel={(event) => event?.stopPropagation()}
                classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
              >
                <Button type="text" size="small" icon={<DeleteOutlined />} onClick={(event) => event.stopPropagation()} />
              </Popconfirm>
            ) : null}
          </div>
        ))
      )}
    </div>
  </div>
  );
};

export default FocusTimerAudioPanel;
