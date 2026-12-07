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
  audioMode: 'sequence' | 'random' | 'single';
  volume: number;
  noises: NoiseItem[];
  currentNoise: string | null;
  onTogglePlayback: (checked: boolean) => void;
  onImportFiles: () => void;
  onImportFolder: () => void;
  onNextTrack?: () => void;
  onAudioModeChange: (mode: 'sequence' | 'random' | 'single') => void;
  onVolumeChange: (value: number) => void;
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
const FocusTimerAudioPanel: React.FC<FocusTimerAudioPanelProps> = ({
  isPlayingNoise,
  audioMode,
  volume,
  noises,
  currentNoise,
  onTogglePlayback,
  onImportFiles,
  onImportFolder,
  onNextTrack,
  onAudioModeChange,
  onVolumeChange,
  onVolumeCommit,
  onSelectNoise,
  onRemoveNoise,
}) => (
  <div className="focus-audio-panel">
    <div className="focus-pop__head">
      <strong>背景音</strong>
      <span className="focus-audio-panel__imports">
        <button type="button" className="focus-link-btn" onClick={onImportFiles} title="导入音频文件">
          <FigmaIcon name="download" size={11} className="i" aria-hidden={true} />
          导入歌曲
        </button>
        <button type="button" className="focus-link-btn" onClick={onImportFolder} title="导入音频文件夹">
          <FigmaIcon name="folder-open" size={11} className="i" aria-hidden={true} />
          导入文件夹
        </button>
      </span>
    </div>

    <div className="focus-track-list" id="focus-track-list" aria-label="背景音列表">
      {noises.length === 0 ? (
        <div className="focus-empty-line">暂无背景音，导入后可循环播放。</div>
      ) : (
        noises.map((item) => (
          <div
            key={item.id}
            role="button"
            tabIndex={0}
            className={`focus-track-row${currentNoise === item.id ? ' is-active' : ''}`}
            aria-pressed={currentNoise === item.id}
            onClick={() => onSelectNoise(item.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onSelectNoise(item.id);
            }}
          >
            <FigmaIcon name="music" size={13} className="i" aria-hidden={true} />
            <span className="focus-track-row__name">{item.name}</span>
            {currentNoise === item.id && isPlayingNoise ? <FigmaIcon name="play" size={13} className="i" aria-hidden={true} /> : null}
            <span className="focus-track-row__tag">{item.isCustom ? '本地' : '内置'}</span>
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
        aria-pressed={!isPlayingNoise}
        aria-label={isPlayingNoise ? '静音背景音' : '开启背景音'}
        onClick={() => onTogglePlayback(!isPlayingNoise)}
      >
        {isPlayingNoise ? <FocusIconSpeakerOn /> : <FocusIconSpeakerOff />}
      </button>
      <Slider
        data-testid="focus-volume-slider"
        className="focus-volume-slider"
        min={0}
        max={100}
        value={volume}
        onChange={(value) => onVolumeChange(Array.isArray(value) ? value[0] : value)}
        onAfterChange={(value) => void onVolumeCommit(Array.isArray(value) ? value[0] : value)}
      />
      <span id="focus-volume-val">{volume}%</span>
    </div>
  </div>
);

export default FocusTimerAudioPanel;
