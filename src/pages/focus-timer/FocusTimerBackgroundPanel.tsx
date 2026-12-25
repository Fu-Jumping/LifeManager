import React from 'react';
import { InputNumber, Popconfirm } from 'antd';
import { FigmaIcon } from '../../components/design-system';
import LocalMediaThumbnail from '../../components/media/LocalMediaThumbnail';
import { paperFloatingPanelClassNames } from '../../components/paper';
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
  onNextBackground?: () => void;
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
      className={`focus-bg-card focus-background-panel__thumb${isSelected ? ' is-selected' : ''}`}
      title={background.name}
      data-focus-background-preset={background.isCustom ? 'false' : 'true'}
    >
      <button
        type="button"
        className="focus-background-panel__thumb-select"
        aria-pressed={isSelected}
        aria-label={background.name}
        onClick={() => onSelect(background.id)}
      >
        <div className="focus-bg-thumb focus-background-panel__thumb-frame">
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
        <span className="focus-bg-name focus-background-panel__thumb-name">{background.name}</span>
      </button>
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
          classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
        >
          <button
            type="button"
            className="focus-background-panel__thumb-remove"
            title="移除这张背景图"
            aria-label="移除这张背景图"
            onClick={(event) => event.stopPropagation()}
          >
            <FigmaIcon name="trash" size={12} className="i" aria-hidden={true} />
          </button>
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
  const backgroundScrollbar = useTransientScrollbar();

  return (
    <div
      className={`${backgroundScrollbar.scrollbarClassName} focus-background-panel__thumb-scroll`}
      onScroll={backgroundScrollbar.handleScroll}
      style={{ maxHeight: 280, overflowY: 'auto' }}
    >
      {backgrounds.length === 0 ? (
        <div className="focus-empty-line">暂无背景图，请导入。</div>
      ) : (
        <div className="focus-bg-grid focus-background-panel__thumb-grid">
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

const ROTATE_OPTIONS: Array<{ value: number | 'off' | 'custom'; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: 0.5, label: '30秒' },
  { value: 1, label: '1分钟' },
  { value: 5, label: '5分钟' },
  { value: 10, label: '10分钟' },
  { value: 'custom', label: '自定义' },
];

/**
 * 专注背景浮层内容（原型 #focus-bg-pop 24300-24336 + 11009-11112）。
 * 轮播沿用 bgMode 语义映射（static=关闭，random_timer=间隔档）；清除背景回「纸面光影」链路保留。
 */
const KNOWN_ROTATE_INTERVALS = [0.5, 1, 5, 10];

const FocusTimerBackgroundPanel: React.FC<FocusTimerBackgroundPanelProps> = ({
  backgrounds,
  currentBg,
  bgMode,
  bgTimerInterval,
  onBgModeChange,
  onBgTimerIntervalChange,
  onImportFiles,
  onImportFolder,
  onNextBackground,
  onClearBackground,
  onSelectBackground,
  onRemoveBackground,
}) => {
  const [customRotateSelected, setCustomRotateSelected] = React.useState(
    () => bgMode === 'random_timer' && !KNOWN_ROTATE_INTERVALS.includes(bgTimerInterval),
  );

  React.useEffect(() => {
    if (bgMode === 'static') {
      setCustomRotateSelected(false);
    } else if (!KNOWN_ROTATE_INTERVALS.includes(bgTimerInterval)) {
      setCustomRotateSelected(true);
    }
  }, [bgMode, bgTimerInterval]);

  const isCustomRotate = bgMode === 'random_timer' && (customRotateSelected || !KNOWN_ROTATE_INTERVALS.includes(bgTimerInterval));

  const handleRotateChange = (value: number | 'off' | 'custom') => {
    if (value === 'off') {
      setCustomRotateSelected(false);
      onBgModeChange('static');
      return;
    }
    if (value === 'custom') {
      setCustomRotateSelected(true);
      onBgModeChange('random_timer');
      return;
    }
    setCustomRotateSelected(false);
    onBgModeChange('random_timer');
    onBgTimerIntervalChange(value);
  };

  return (
    <div className="focus-background-panel">
      <div className="focus-pop__head">
        <strong>专注背景</strong>
        <span className="focus-audio-panel__imports">
          <button type="button" className="focus-link-btn" onClick={onImportFiles} title="导入背景图片">
            <FigmaIcon name="download" size={11} className="i" aria-hidden={true} />
            导入
          </button>
          <button type="button" className="focus-link-btn" onClick={onImportFolder} title="导入背景文件夹">
            <FigmaIcon name="folder-open" size={11} className="i" aria-hidden={true} />
            文件夹
          </button>
          <button type="button" className="focus-link-btn" onClick={onClearBackground} title="清除背景">
            清除
          </button>
        </span>
      </div>

      <BackgroundGrid
        backgrounds={backgrounds}
        currentBg={currentBg}
        onSelect={onSelectBackground}
        onRemove={onRemoveBackground}
      />

      <div className="focus-pop__divider" role="presentation" />
      <div className="focus-bg-rotate-row" data-testid="focus-background-mode-switch">
        <div className="focus-bg-rotate-head">
          <span className="focus-field__label">自动轮播</span>
          {onNextBackground ? (
            <button type="button" className="focus-mini-btn" id="focus-bg-next-btn" title="立即切换到下一张背景" onClick={onNextBackground}>
              换一张
            </button>
          ) : null}
        </div>
        <div className="focus-chip-row focus-chip-row--sm focus-bg-rotate-chips" role="group" aria-label="背景自动轮播间隔">
          {ROTATE_OPTIONS.map((option) => {
            const active = option.value === 'off'
              ? bgMode === 'static'
              : option.value === 'custom'
                ? isCustomRotate
                : !isCustomRotate && bgMode === 'random_timer' && bgTimerInterval === option.value;
            return (
              <button
                key={String(option.value)}
                type="button"
                className={`focus-chip${active ? ' is-active' : ''}`}
                data-bg-rotate={String(option.value)}
                aria-pressed={active}
                onClick={() => handleRotateChange(option.value)}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <div className="focus-bg-rotate-custom" id="focus-bg-rotate-custom" hidden={!isCustomRotate}>
          <span className="focus-field__label">切换间隔（分钟）</span>
          <div className="focus-bg-rotate-custom__ctrl">
            <div className="focus-stepper focus-stepper--compact">
              <button
                type="button"
                className="focus-step-btn"
                aria-label="减少轮播间隔"
                disabled={bgTimerInterval <= 0.1}
                onClick={() => onBgTimerIntervalChange(Math.max(0.1, Math.round((bgTimerInterval - 0.5) * 10) / 10))}
              >
                <FigmaIcon name="minus" size={11} className="i" aria-hidden={true} />
              </button>
              <InputNumber
                className="focus-bg-rotate-input"
                min={0.1}
                max={60}
                step={0.5}
                value={bgTimerInterval}
                aria-label="自定义轮播间隔"
                controls={false}
                onChange={(value) => {
                  const raw = typeof value === 'number' && Number.isFinite(value) ? value : 1;
                  onBgTimerIntervalChange(Math.max(0.1, Math.min(60, raw)));
                }}
              />
              <button
                type="button"
                className="focus-step-btn"
                aria-label="增加轮播间隔"
                disabled={bgTimerInterval >= 60}
                onClick={() => onBgTimerIntervalChange(Math.min(60, Math.round((bgTimerInterval + 0.5) * 10) / 10))}
              >
                <FigmaIcon name="plus" size={11} className="i" aria-hidden={true} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default FocusTimerBackgroundPanel;
