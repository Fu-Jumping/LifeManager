import React from 'react';
import { Popconfirm, Slider } from 'antd';
import { FigmaIcon } from '../../components/design-system';
import { paperFloatingPanelClassNames } from '../../components/paper';
import { FocusIconPlaySequence, FocusIconPlayShuffle, FocusIconPlaySingle, FocusIconSpeakerOff, FocusIconSpeakerOn } from './prototypeIcons';

type NoiseItem = {
  id: string;
  name: string;
  path: string;
  isCustom?: boolean;
};

type FocusTimerAudioPanelProps = {
  isPlayingNoise: boolean;
  isMuted?: boolean;
  audioMode: 'sequence' | 'random' | 'single';
  volume: number;
  noises: NoiseItem[];
  currentNoise: string | null;
  importDisabled?: boolean;
  importDisabledReason?: string;
  onTogglePlayback: (checked: boolean) => void;
  onToggleMute?: () => void;
  onImportFiles: () => void;
  onImportFolder: () => void;
  onNextTrack?: () => void;
  onAudioModeChange: (mode: 'sequence' | 'random' | 'single') => void;
  onVolumeChange: (value: number, options?: { dragging?: boolean }) => void;
  onVolumeCommit: (value: number) => void | Promise<void>;
  onSelectNoise: (noiseId: string) => void;
  onRemoveNoise: (noiseId: string) => void;
};

const PLAY_MODES: Array<{ value: 'sequence' | 'random' | 'single'; label: string; title: string; icon: 'sequence' | 'single' | 'shuffle' }> = [
  { value: 'sequence', label: '顺序', title: '按列表顺序循环播放', icon: 'sequence' },
  { value: 'single', label: '单曲', title: '单曲循环当前音频', icon: 'single' },
  { value: 'random', label: '随机', title: '随机切换音频', icon: 'shuffle' },
];

/**
 * 背景音浮层内容（原型 #focus-audio-pop 24273-24297 + 10890-11007）。
 * 容器外观由 .focus-timer-panel（focus-pop 形态）承载；导入（文件 + 文件夹）、删除、
 * 音量持久化与草稿-提交合同全部保留。
 */
const getSingleVolume = (nextValue: number | number[] | null): number | null => {
  if (typeof nextValue === 'number' && Number.isFinite(nextValue)) {
    return nextValue;
  }
  return null;
};

const FocusTimerAudioPanel: React.FC<FocusTimerAudioPanelProps> = ({
  isPlayingNoise,
  isMuted = false,
  audioMode,
  volume,
  noises,
  currentNoise,
  importDisabled = false,
  importDisabledReason = '离屏锁屏中暂不支持导入本地文件',
  onTogglePlayback,
  onToggleMute,
  onImportFiles,
  onImportFolder,
  onNextTrack,
  onAudioModeChange,
  onVolumeChange,
  onVolumeCommit,
  onSelectNoise,
  onRemoveNoise,
}) => {
  const isSlidingRef = React.useRef(false);
  const hasPendingSlideCommitRef = React.useRef(false);
  const draftVolumeRef = React.useRef(volume);
  const committedVolumeRef = React.useRef(volume);
  const onVolumeChangeRef = React.useRef(onVolumeChange);
  const onVolumeCommitRef = React.useRef(onVolumeCommit);

  React.useEffect(() => {
    onVolumeChangeRef.current = onVolumeChange;
    onVolumeCommitRef.current = onVolumeCommit;
  }, [onVolumeChange, onVolumeCommit]);

  React.useEffect(() => {
    if (!isSlidingRef.current) {
      hasPendingSlideCommitRef.current = false;
      draftVolumeRef.current = volume;
      committedVolumeRef.current = volume;
    }
  }, [volume]);

  React.useEffect(() => () => {
    if (isSlidingRef.current || hasPendingSlideCommitRef.current) {
      const nextVolume = draftVolumeRef.current;
      isSlidingRef.current = false;
      hasPendingSlideCommitRef.current = false;
      onVolumeChangeRef.current(nextVolume, { dragging: false });
      committedVolumeRef.current = nextVolume;
      void onVolumeCommitRef.current(nextVolume);
    }
  }, []);

  const commitDraftVolume = React.useCallback(() => {
    if (!isSlidingRef.current && !hasPendingSlideCommitRef.current) return;
    isSlidingRef.current = false;
    hasPendingSlideCommitRef.current = false;
    const nextVolume = draftVolumeRef.current;
    committedVolumeRef.current = nextVolume;
    void onVolumeCommit(nextVolume);
  }, [onVolumeCommit]);

  const handleSliderChange = (nextValue: number | number[]) => {
    const singleValue = getSingleVolume(nextValue);
    if (singleValue === null) return;
    isSlidingRef.current = true;
    hasPendingSlideCommitRef.current = true;
    draftVolumeRef.current = singleValue;
    onVolumeChange(singleValue, { dragging: true });
  };

  const handleSliderChangeComplete = (nextValue: number | number[]) => {
    const singleValue = getSingleVolume(nextValue);
    if (singleValue === null) {
      if (isSlidingRef.current || hasPendingSlideCommitRef.current) {
        isSlidingRef.current = false;
        hasPendingSlideCommitRef.current = false;
        onVolumeChange(draftVolumeRef.current, { dragging: false });
      }
      return;
    }
    if (hasPendingSlideCommitRef.current || isSlidingRef.current) {
      isSlidingRef.current = false;
      hasPendingSlideCommitRef.current = false;
      const nextVolume = draftVolumeRef.current;
      committedVolumeRef.current = nextVolume;
      void onVolumeCommit(nextVolume);
      return;
    }
    if (singleValue !== volume && singleValue !== committedVolumeRef.current) {
      draftVolumeRef.current = singleValue;
      committedVolumeRef.current = singleValue;
      void onVolumeCommit(singleValue);
    }
  };

  return (
    <div className="focus-audio-panel">
    <div className="focus-pop__head">
      <strong>背景音</strong>
      <span className="focus-audio-panel__imports">
        <button
          type="button"
          className="focus-link-btn"
          disabled={importDisabled}
          onClick={() => {
            if (!importDisabled) onImportFiles();
          }}
          title={importDisabled ? importDisabledReason : '导入音频文件'}
        >
          <FigmaIcon name="download" size={11} className="i" aria-hidden={true} />
          导入歌曲
        </button>
        <button
          type="button"
          className="focus-link-btn"
          disabled={importDisabled}
          onClick={() => {
            if (!importDisabled) onImportFolder();
          }}
          title={importDisabled ? importDisabledReason : '导入音频文件夹'}
        >
          <FigmaIcon name="folder-open" size={11} className="i" aria-hidden={true} />
          导入文件夹
        </button>
      </span>
    </div>
    {importDisabled ? (
      <div className="focus-pop__note" role="status" data-testid="focus-audio-import-locked-hint">
        {importDisabledReason}
      </div>
    ) : null}

    <div className="focus-track-list" id="focus-track-list" aria-label="背景音列表">
      {noises.length === 0 ? (
        <div className="focus-empty-line">暂无背景音，导入后可循环播放。</div>
      ) : (
        noises.map((item) => (
          <div
            key={item.id}
            className={`focus-track-row${currentNoise === item.id ? ' is-active' : ''}`}
          >
            <button
              type="button"
              className="focus-track-row__select"
              aria-pressed={currentNoise === item.id}
              onClick={() => onSelectNoise(item.id)}
            >
              <FigmaIcon name="music" size={13} className="i" aria-hidden={true} />
              <span className="focus-track-row__name" title={item.name}>{item.name}</span>
              {currentNoise === item.id && isPlayingNoise && !isMuted ? <FigmaIcon name="play" size={13} className="i" aria-hidden={true} /> : null}
              <span className="focus-track-row__tag">{item.isCustom ? '本地' : '内置'}</span>
            </button>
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
                classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
              >
                <button
                  type="button"
                  className="focus-track-row__remove"
                  title="移除该音频"
                  aria-label="移除该音频"
                  onClick={(event) => event.stopPropagation()}
                >
                  <FigmaIcon name="trash" size={12} className="i" aria-hidden={true} />
                </button>
              </Popconfirm>
            ) : null}
          </div>
        ))
      )}
    </div>

    <div className="focus-pop__divider" role="presentation" />
    <div className="focus-playmode-row">
      <div className="focus-playmode-group" role="group" aria-label="播放方式" data-testid="focus-audio-mode-switch">
        {PLAY_MODES.map((mode) => (
          <button
            key={mode.value}
            type="button"
            className={`focus-chip focus-chip--icon${audioMode === mode.value ? ' is-active' : ''}`}
            data-play-mode={mode.value}
            aria-pressed={audioMode === mode.value}
            title={mode.title}
            onClick={() => onAudioModeChange(mode.value)}
          >
            {mode.icon === 'sequence' ? <FocusIconPlaySequence /> : mode.icon === 'single' ? <FocusIconPlaySingle /> : <FocusIconPlayShuffle />}
            <span>{mode.label}</span>
          </button>
        ))}
      </div>
      {onNextTrack ? (
        <button type="button" className="focus-mini-btn" id="focus-track-next-btn" title="切到下一首" onClick={onNextTrack}>
          <span>下一首</span>
          <FigmaIcon name="skip-forward" size={11} className="i" aria-hidden={true} />
        </button>
      ) : null}
    </div>

    <div className="focus-pop__divider" role="presentation" />
    <div className="focus-volume-row">
      <button
        type="button"
        className="focus-volume-mute"
        id="focus-volume-mute"
        data-testid="focus-volume-mute"
        aria-pressed={isMuted}
        aria-label={isMuted ? '取消静音' : isPlayingNoise ? '静音背景音' : noises.length > 0 ? '开启背景音' : '暂无背景音'}
        onClick={() => {
          if (onToggleMute) {
            onToggleMute();
          } else {
            onTogglePlayback(!isPlayingNoise);
          }
        }}
      >
        {isMuted ? <FocusIconSpeakerOff /> : <FocusIconSpeakerOn />}
      </button>
      <div
        style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center' }}
        onPointerUpCapture={commitDraftVolume}
        onBlurCapture={commitDraftVolume}
        onKeyUpCapture={commitDraftVolume}
      >
        <Slider
          data-testid="focus-volume-slider"
          className="focus-volume-slider"
          min={0}
          max={100}
          value={volume}
          onChange={handleSliderChange}
          onChangeComplete={handleSliderChangeComplete}
        />
      </div>
      <span id="focus-volume-val">{volume}%</span>
    </div>
  </div>
  );
};

export default FocusTimerAudioPanel;
