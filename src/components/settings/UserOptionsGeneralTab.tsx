import React, { useEffect, useRef, useState } from 'react';
import type { UploadProps } from 'antd';
import { DEFAULT_AVATAR } from '../../constants/assets';
import { formatDate } from '../../utils/dateFormatting';
import { resolveLogicalDate } from '../../utils/logicalDate';
import { clampAudioVolume } from '../../utils/audioVolume';
import { resolveAppAssetUrl } from '../../utils/urlUtils';
import type { AppSettings, AppSettingsPatch } from '../../types';
import { DSAvatar, DSButton, DSInput, DSSwitch, FigmaIcon } from '../design-system';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsSegmentedRadio,
} from './SettingsControls';
import type { SettingsSearchMatchState } from './settingsSearch';
import type { CommitSettingsOptions } from './useSettingsAutosave';

interface UserOptionsGeneralTabProps {
  settings: AppSettings;
  search: SettingsSearchMatchState;
  sectionRef?: (node: HTMLElement | null) => void;
  onCommit: (patch: AppSettingsPatch | null, options?: CommitSettingsOptions) => void;
  onAvatarUpload: UploadProps['beforeUpload'];
}

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

const getFallbackGreetingByHour = (hour: number, name: string): { greeting: string; supportingText: string } => {
  if (hour >= 5 && hour < 11) {
    return { greeting: `早上好，${name}。新的一天慢慢开始。`, supportingText: '先挑一件今天最想做完的事。' };
  }
  if (hour >= 11 && hour < 14) {
    return { greeting: `中午好，${name}。记得好好吃顿饭。`, supportingText: '歇口气，再接着安排下午。' };
  }
  if (hour >= 14 && hour < 18) {
    return { greeting: `下午好，${name}。保持自己的节奏就行。`, supportingText: '顺手把眼前的事往前推一点。' };
  }
  if (hour >= 18 && hour < 23) {
    return { greeting: `晚上好，${name}。今天就到这里，早点歇着。`, supportingText: '先把今天收一收，心里会清楚些。' };
  }
  return { greeting: `夜深了，${name}。早点休息，明天再接着来。`, supportingText: '剩下的事可以留给明天。' };
};

const COMPANION_TONE_OPTIONS = [
  { value: 'gentle', label: '温柔' },
  { value: 'calm', label: '克制' },
  { value: 'light', label: '轻松' },
] as const;

const COMPANION_NAME_USAGE_OPTIONS = [
  { value: 'always', label: '经常' },
  { value: 'balanced', label: '自然' },
  { value: 'minimal', label: '尽量少' },
] as const;

const CLOSE_ACTION_OPTIONS = [
  { value: 'ask', label: '每次询问' },
  { value: 'tray', label: '隐藏到托盘' },
  { value: 'quit', label: '直接退出' },
] as const;

const UserOptionsGeneralTab: React.FC<UserOptionsGeneralTabProps> = ({
  settings,
  search,
  sectionRef,
  onCommit,
  onAvatarUpload,
}) => {
  const [volumeDraft, setVolumeDraft] = useState<number>(
    () => Math.round(settings.focus.sounds.volume ?? 50),
  );
  const [isSlidingVolume, setIsSlidingVolume] = useState(false);
  const volumeCommittedRef = useRef<number>(Math.round(settings.focus.sounds.volume ?? 50));
  const hasPendingSliderCommitRef = useRef(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => {
    const audio = previewAudioRef.current;
    previewAudioRef.current = null;
    if (!audio) return;
    try {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    } catch {
      // 忽略无音频设备或 JSDOM 环境异常
    }
  }, []);
  const [greetingPreview, setGreetingPreview] = useState<{
    greeting: string;
    supportingText: string;
  }>(() => {
    const displayName = (settings.companion.useCustomName && settings.companion.customName?.trim())
      || settings.general.username
      || '你';
    return getFallbackGreetingByHour(new Date().getHours(), displayName);
  });

  useEffect(() => {
    if (!isSlidingVolume) {
      const nextVol = Math.round(settings.focus.sounds.volume ?? 50);
      setVolumeDraft(nextVol);
      if (!hasPendingSliderCommitRef.current) {
        volumeCommittedRef.current = nextVol;
      }
    }
  }, [isSlidingVolume, settings.focus.sounds.volume]);

  const usernameForGreeting = settings.general.username || '用户';
  const useCustomNameForGreeting = Boolean(settings.companion.useCustomName);
  const customNameForGreeting = settings.companion.customName ?? '';
  const companionToneForGreeting = settings.companion.tone ?? 'gentle';
  const nameUsageForGreeting = settings.companion.nameUsage ?? 'balanced';
  const lateNightCareForGreeting = settings.companion.lateNightCare ?? true;
  const focusCareForGreeting = settings.companion.focusCare ?? true;
  const dayStartHourForGreeting = settings.schedule.dayStartHour ?? 0;

  // 动态按需加载 timeUtils，避免未渲染问候模块时拖入完整模块（满足 lazyTimeUtils 守卫）
  useEffect(() => {
    let cancelled = false;
    void import('../../utils/timeUtils')
      .then(({ getGreetingMessage }) => {
        if (cancelled) return;
        const previewDate = new Date();
        const greetingSettings = {
          general: { username: usernameForGreeting },
          companion: {
            useCustomName: useCustomNameForGreeting,
            customName: customNameForGreeting,
            tone: companionToneForGreeting,
            nameUsage: nameUsageForGreeting,
            lateNightCare: lateNightCareForGreeting,
            focusCare: focusCareForGreeting,
          },
          schedule: { dayStartHour: dayStartHourForGreeting },
        } as AppSettings;
        const result = getGreetingMessage(
          usernameForGreeting,
          greetingSettings,
          { now: previewDate, plannedCount: 3, focusMinutes: 60 },
        );
        setGreetingPreview({
          greeting: result.greeting,
          supportingText: result.supportingText,
        });
      })
      .catch(() => {
        // 测试或异常环境中静默回退本地轻量文案
      });
    return () => {
      cancelled = true;
    };
  }, [
    companionToneForGreeting,
    customNameForGreeting,
    dayStartHourForGreeting,
    focusCareForGreeting,
    lateNightCareForGreeting,
    nameUsageForGreeting,
    useCustomNameForGreeting,
    usernameForGreeting,
  ]);

  const previewNow = resolveLogicalDate(new Date(), dayStartHourForGreeting).toDate();
  const previewDateText = `${formatDate(previewNow, settings)} · ${WEEKDAY_NAMES[previewNow.getDay()]}`;
  const buttonSfxEnabled = settings.interface.buttonSfxEnabled ?? true;
  const focusSfxEnabled = settings.focus.sounds.enabled ?? true;
  const isVolumeDisabled = !buttonSfxEnabled && !focusSfxEnabled;
  const signatureValue = settings.general.signature ?? '';

  const commitVolume = (nextValue: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextValue)));
    if (!hasPendingSliderCommitRef.current && volumeCommittedRef.current === clamped) {
      return;
    }
    hasPendingSliderCommitRef.current = false;
    volumeCommittedRef.current = clamped;
    onCommit({
      focus: {
        sounds: { volume: clamped },
      },
    }, {
      immediate: true,
      onError: (reverted) => {
        hasPendingSliderCommitRef.current = false;
        const revertedVol = Math.round(reverted.focus.sounds.volume ?? 50);
        volumeCommittedRef.current = revertedVol;
        setVolumeDraft(revertedVol);
      },
    });
  };

  const handlePreviewSound = () => {
    if (isVolumeDisabled) return;
    try {
      let audio = previewAudioRef.current;
      if (!audio) {
        audio = new Audio(resolveAppAssetUrl('sounds/bell.wav'));
        previewAudioRef.current = audio;
      } else {
        audio.pause();
      }
      audio.volume = clampAudioVolume(volumeDraft, 50);
      audio.currentTime = 0;
      audio.play().catch(() => void 0);
    } catch {
      // 忽略无音频设备或 JSDOM 环境异常
    }
  };

  return (
    <SettingsSection
      id="profile"
      title="通用"
      hidden={!search.matchesSection('profile')}
      sectionRef={sectionRef}
    >
      <SettingsGroup title="个人资料" hidden={!search.matchesGroup('profile-card')}>
        <div className="set-row profile-row" hidden={!search.matchesItem('profile-info')}>
          <input
            ref={avatarInputRef}
            type="file"
            name="avatar"
            accept="image/*"
            aria-hidden="true"
            tabIndex={-1}
            style={{ display: 'none' }}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file || !onAvatarUpload) return;
              const rcFile = file as Parameters<NonNullable<UploadProps['beforeUpload']>>[0];
              if (!rcFile.uid) {
                try {
                  rcFile.uid = `avatar-${Date.now()}`;
                } catch {
                  // Ignore if File instance is non-extensible in test mocks
                }
              }
              void onAvatarUpload(rcFile, [rcFile]);
            }}
          />
          <button
            type="button"
            aria-label="更换头像"
            className="avatar-picker"
            onClick={() => avatarInputRef.current?.click()}
          >
            <span className="avatar-picker__circle">
              <DSAvatar
                variant="image"
                size="large"
                src={settings.general.avatar || DEFAULT_AVATAR}
                style={{ width: 68, height: 68, backgroundColor: 'var(--lm-paper-accent)' }}
              />
            </span>
            <span className="avatar-picker__badge" aria-hidden="true">
              <FigmaIcon name="camera" size={12} />
            </span>
          </button>

          <div className="profile-fields">
            <div className="field-group">
              <label className="field-label" htmlFor="settings-username">昵称</label>
              <DSInput
                id="settings-username"
                aria-label="昵称"
                value={settings.general.username ?? ''}
                maxLength={20}
                placeholder="例如：小满"
                onChange={(event) => {
                  const nextName = event.target.value;
                  onCommit({ general: { username: nextName } });
                }}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="settings-signature">个性签名</label>
              <div className="input-with-counter">
                <DSInput
                  id="settings-signature"
                  aria-label="个性签名"
                  value={signatureValue}
                  maxLength={40}
                  placeholder="一句短签名"
                  onChange={(event) => {
                    const nextSig = event.target.value;
                    onCommit({ general: { signature: nextSig } });
                  }}
                />
                <span className="char-counter" aria-hidden="true">{signatureValue.length}/40</span>
              </div>
            </div>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="首页问候语" hidden={!search.matchesGroup('greeting-card')}>
        {!search.isSearching ? (
          <div className="greeting-preview" aria-live="polite" data-testid="greeting-preview-stage">
            <div className="greeting-stage">
              <div className="greeting-stage__date">{previewDateText}</div>
              <p className="greeting-stage__main">{greetingPreview.greeting}</p>
              <p className="greeting-stage__sub">{greetingPreview.supportingText}</p>
            </div>
          </div>
        ) : null}

        <SettingsRow
          name="语气风格"
          description="决定每日总结顶部问候语的说话风格"
          stackNarrow
          hidden={!search.matchesItem('greeting-tone')}
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-companion-tone"
              ariaLabel="问候语气风格"
              options={COMPANION_TONE_OPTIONS}
              value={settings.companion.tone ?? 'gentle'}
              onChange={(tone) => onCommit({ companion: { tone } }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="称呼频率"
          description="控制问候语里带上你名字的次数"
          stackNarrow
          hidden={!search.matchesItem('greeting-name-usage')}
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-companion-name-usage"
              ariaLabel="称呼频率"
              options={COMPANION_NAME_USAGE_OPTIONS}
              value={settings.companion.nameUsage ?? 'balanced'}
              onChange={(nameUsage) => onCommit({ companion: { nameUsage } }, { immediate: true })}
            />
          )}
        />

        <div className="set-row-group" hidden={!search.matchesItem('greeting-custom-name')}>
          <SettingsRow
            name="使用自定义称呼"
            description="开启后问候语改用专属称呼，不影响侧栏昵称"
            htmlFor="settings-sw-custom-name"
            control={(
              <DSSwitch
                id="settings-sw-custom-name"
                aria-label="自定义称呼"
                checked={Boolean(settings.companion.useCustomName)}
                onChange={(checked) => onCommit({ companion: { useCustomName: checked } }, { immediate: true })}
              />
            )}
          />
          {settings.companion.useCustomName ? (
            <div className="sub-row">
              <label className="sub-row__label" htmlFor="settings-custom-name">自定义名称</label>
              <div style={{ width: '100%', maxWidth: 220 }}>
                <DSInput
                  id="settings-custom-name"
                  aria-label="自定义名称"
                  maxLength={20}
                  value={settings.companion.customName ?? ''}
                  placeholder="例如：小满"
                  onChange={(event) => {
                    const nextCustom = event.target.value;
                    onCommit({ companion: { customName: nextCustom } });
                  }}
                />
              </div>
            </div>
          ) : null}
        </div>

        <SettingsRow
          name="深夜关怀语"
          description="22:00 后在首页显示夜间问候，不发系统通知"
          htmlFor="settings-sw-late-night"
          hidden={!search.matchesItem('greeting-late-night')}
          control={(
            <DSSwitch
              id="settings-sw-late-night"
              aria-label="深夜关怀语"
              checked={settings.companion.lateNightCare ?? true}
              onChange={(checked) => onCommit({ companion: { lateNightCare: checked } }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="专注鼓励语"
          description="当日专注满 45 分钟后，首页显示专注鼓励语"
          htmlFor="settings-sw-focus-care"
          hidden={!search.matchesItem('greeting-focus-care')}
          control={(
            <DSSwitch
              id="settings-sw-focus-care"
              aria-label="专注鼓励语"
              checked={settings.companion.focusCare ?? true}
              onChange={(checked) => onCommit({ companion: { focusCare: checked } }, { immediate: true })}
            />
          )}
        />
      </SettingsGroup>

      <SettingsGroup title="应用行为与声音" hidden={!search.matchesGroup('behavior-card')}>
        <SettingsRow
          name="关闭主窗口时"
          description="点击窗口关闭按钮时的操作"
          stackNarrow
          hidden={!search.matchesItem('app-close-action')}
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-close-action"
              ariaLabel="关闭主窗口时"
              options={CLOSE_ACTION_OPTIONS}
              value={settings.interface.closeAction ?? 'ask'}
              onChange={(closeAction) => onCommit({ interface: { closeAction } }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="启动开屏动画"
          description="打开软件时显示启动开屏动画"
          htmlFor="settings-sw-splash"
          hidden={!search.matchesItem('app-splash')}
          control={(
            <DSSwitch
              id="settings-sw-splash"
              aria-label="启动开屏动画"
              checked={settings.interface.showSplashScreen ?? true}
              onChange={(checked) => onCommit({ interface: { showSplashScreen: checked } }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="按钮点击提示音"
          description="点击界面按钮时播放轻柔提示音"
          htmlFor="settings-sw-button-sfx"
          hidden={!search.matchesItem('app-button-sfx')}
          control={(
            <DSSwitch
              id="settings-sw-button-sfx"
              aria-label="按钮点击提示音"
              checked={buttonSfxEnabled}
              onChange={(checked) => onCommit({ interface: { buttonSfxEnabled: checked } }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="专注计时提示音"
          description="专注或休息阶段结束时播放提示音"
          htmlFor="settings-sw-focus-sfx"
          hidden={!search.matchesItem('app-focus-sfx')}
          control={(
            <DSSwitch
              id="settings-sw-focus-sfx"
              aria-label="专注计时提示音"
              checked={focusSfxEnabled}
              onChange={(checked) => onCommit({ focus: { sounds: { enabled: checked } } }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="提示音音量"
          description={isVolumeDisabled ? '已关闭全部提示音，开启后可调节' : '按钮提示音与专注提示音共用此音量'}
          htmlFor="settings-range-volume"
          stackNarrow
          disabled={isVolumeDisabled}
          hidden={!search.matchesItem('app-sound-volume')}
          controlClassName="volume-control"
          control={(
            <>
              <input
                id="settings-range-volume"
                type="range"
                min={0}
                max={100}
                value={volumeDraft}
                disabled={isVolumeDisabled}
                aria-label="提示音音量"
                className="paper-slider settings-volume-slider"
                style={{ '--control-value': String(volumeDraft) } as React.CSSProperties}
                onPointerDown={() => setIsSlidingVolume(true)}
                onChange={(event) => {
                  const clamped = Math.max(0, Math.min(100, Math.round(Number(event.target.value))));
                  const shouldAttachErrorRollback = !hasPendingSliderCommitRef.current;
                  hasPendingSliderCommitRef.current = true;
                  setVolumeDraft(clamped);
                  onCommit({
                    focus: {
                      sounds: { volume: clamped },
                    },
                  }, shouldAttachErrorRollback
                    ? {
                        onError: (reverted) => {
                          hasPendingSliderCommitRef.current = false;
                          const revertedVol = Math.round(reverted.focus.sounds.volume ?? 50);
                          volumeCommittedRef.current = revertedVol;
                          setVolumeDraft(revertedVol);
                        },
                      }
                    : undefined);
                }}
                onPointerUp={(event) => {
                  setIsSlidingVolume(false);
                  commitVolume(Number((event.target as HTMLInputElement).value));
                }}
                onPointerCancel={(event) => {
                  setIsSlidingVolume(false);
                  commitVolume(Number((event.target as HTMLInputElement).value));
                }}
                onMouseUp={(event) => {
                  setIsSlidingVolume(false);
                  commitVolume(Number((event.target as HTMLInputElement).value));
                }}
                onKeyUp={(event) => {
                  setIsSlidingVolume(false);
                  commitVolume(Number((event.target as HTMLInputElement).value));
                }}
                onBlur={(event) => {
                  setIsSlidingVolume(false);
                  commitVolume(Number((event.target as HTMLInputElement).value));
                }}
              />
              <span className="volume-value">{volumeDraft}%</span>
              <DSButton
                intent="solid"
                mode="outlined"
                size="sm"
                icon="bell"
                disabled={isVolumeDisabled}
                onClick={handlePreviewSound}
              >
                试听
              </DSButton>
            </>
          )}
        />
      </SettingsGroup>
    </SettingsSection>
  );
};

export default UserOptionsGeneralTab;
