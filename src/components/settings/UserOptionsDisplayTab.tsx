import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Select } from 'antd';
import { useTheme } from '../../context/ThemeContext';
import { isExternalAgentWriteBlocked } from '../../services/externalAgentLeaseState';
import {
  dispatchJournalTemplatesChanged,
  getVisibleJournalTemplates,
  loadJournalTemplateStore,
  setAutoApplyOnNewDay,
  setDefaultTemplateId,
  toPersistedJournalTemplateStore,
} from '../../services/dailyJournalTemplates';
import { DEFAULT_UI_ZOOM_FACTOR, normalizeUiZoomFactor } from '../../shared/settings';
import type { AppSettings, AppSettingsPatch, ColorModePreference, ResolvedThemeMode } from '../../types';
import { DSButton, DSGhostButton, DSSwitch, FigmaIcon } from '../design-system';
import { paperFloatingPanelClassNames } from '../paper';
import {
  AppearanceModePreviewSvg,
  DaylightThemeRail,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from './SettingsControls';
import type { SettingsSearchMatchState } from './settingsSearch';
import type { CommitSettingsOptions } from './useSettingsAutosave';

const SELECT_POPUP_CLASS_NAMES = {
  popup: { root: `${paperFloatingPanelClassNames.select} settings-paper-floating` },
};

interface AppearanceModeOption {
  id: ColorModePreference;
  name: string;
  desc: string;
  searchId: string;
}

const APPEARANCE_MODE_OPTIONS: readonly AppearanceModeOption[] = [
  { id: 'light', name: '浅色纸面', desc: '暖白纸面，明亮清晰', searchId: 'mode-light' },
  { id: 'dark', name: '深色暖炭', desc: '深色炭底，夜间柔和', searchId: 'mode-dark' },
  { id: 'schedule', name: '昼夜自动', desc: '07:00 浅 · 19:00 深', searchId: 'mode-schedule' },
  { id: 'system', name: '跟随系统', desc: '随系统外观自动切换', searchId: 'mode-system' },
] as const;

type DailySummarySectionKey =
  | 'sleep'
  | 'focus'
  | 'diet'
  | 'journal'
  | 'tasks'
  | 'projectProgress'
  | 'habits'
  | 'tomorrowTasks';

interface DailySummarySectionItem {
  key: DailySummarySectionKey;
  label: string;
  searchId: string;
}

const DAILY_SUMMARY_SECTION_ITEMS: readonly DailySummarySectionItem[] = [
  { key: 'sleep', label: '昨日睡眠', searchId: 'sum-sleep' },
  { key: 'focus', label: '今日专注', searchId: 'sum-focus' },
  { key: 'diet', label: '今日饮食', searchId: 'sum-diet' },
  { key: 'journal', label: '今日记录', searchId: 'sum-journal' },
  { key: 'tasks', label: '待办清单', searchId: 'sum-tasks' },
  { key: 'projectProgress', label: '项目进度', searchId: 'sum-progress' },
  { key: 'habits', label: '习惯打卡', searchId: 'sum-habits' },
  { key: 'tomorrowTasks', label: '明日计划', searchId: 'sum-tomorrow' },
] as const;

const MIN_ZOOM_FACTOR = 0.5;
const MAX_ZOOM_FACTOR = 2.0;
const ZOOM_STEP = 0.1;

interface UserOptionsDisplayTabProps {
  settings: AppSettings;
  search: SettingsSearchMatchState;
  sectionRef?: (node: HTMLElement | null) => void;
  onCommit: (patch: AppSettingsPatch | null, options?: CommitSettingsOptions) => void;
  onExternalZoomChange?: (factor: number) => void;
  onOpenTemplateStudio?: () => void;
}

const UserOptionsDisplayTab: React.FC<UserOptionsDisplayTabProps> = ({
  settings,
  search,
  sectionRef,
  onCommit,
  onExternalZoomChange,
  onOpenTemplateStudio,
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
    normalizeUiZoomFactor(settings.interface.uiZoomFactor ?? DEFAULT_UI_ZOOM_FACTOR),
  );
  const confirmedZoomFactorRef = useRef<number>(
    normalizeUiZoomFactor(settings.interface.uiZoomFactor ?? DEFAULT_UI_ZOOM_FACTOR),
  );
  const inFlightZoomCountRef = useRef(0);
  const latestConfirmedZoomSeqRef = useRef(0);
  const isMountedRef = useRef(true);
  const zoomRequestSeqRef = useRef(0);
  const onExternalZoomChangeRef = useRef(onExternalZoomChange);

  useEffect(() => {
    onExternalZoomChangeRef.current = onExternalZoomChange;
  }, [onExternalZoomChange]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (inFlightZoomCountRef.current > 0) {
      return;
    }
    const normalized = normalizeUiZoomFactor(
      settings.interface.uiZoomFactor ?? DEFAULT_UI_ZOOM_FACTOR,
    );
    confirmedZoomFactorRef.current = normalized;
    setLiveZoomFactor(normalized);
  }, [settings.interface.uiZoomFactor]);

  useEffect(() => {
    const api = (window as unknown as { electronAPI?: Window['electronAPI'] }).electronAPI;
    let mounted = true;
    const initSeq = zoomRequestSeqRef.current;

    if (api?.getZoomFactor) {
      void api.getZoomFactor().then((factor) => {
        if (!mounted || zoomRequestSeqRef.current !== initSeq || typeof factor !== 'number') return;
        const normalized = normalizeUiZoomFactor(factor);
        latestConfirmedZoomSeqRef.current = initSeq;
        confirmedZoomFactorRef.current = normalized;
        setLiveZoomFactor(normalized);
        onExternalZoomChangeRef.current?.(normalized);
      }).catch(() => undefined);
    }

    const dispose = api?.onZoomChanged?.(({ factor }) => {
      const nextSeq = ++zoomRequestSeqRef.current;
      const normalized = normalizeUiZoomFactor(factor);
      latestConfirmedZoomSeqRef.current = nextSeq;
      confirmedZoomFactorRef.current = normalized;
      setLiveZoomFactor(normalized);
      onExternalZoomChangeRef.current?.(normalized);
    });

    return () => {
      mounted = false;
      if (typeof dispose === 'function') {
        dispose();
      }
    };
  }, []);

  const applyZoomFactor = (nextFactor: number) => {
    const normalized = normalizeUiZoomFactor(
      Math.round(Math.max(MIN_ZOOM_FACTOR, Math.min(MAX_ZOOM_FACTOR, nextFactor)) * 100) / 100,
    );
    const reqSeq = ++zoomRequestSeqRef.current;
    setLiveZoomFactor(normalized);
    onExternalZoomChangeRef.current?.(normalized);
    const api = (window as unknown as { electronAPI?: Window['electronAPI'] }).electronAPI;
    const promise = api?.setZoomFactor?.(normalized, { silent: true });
    if (promise && typeof promise.then === 'function') {
      inFlightZoomCountRef.current += 1;
      void promise.then(
        (resolvedFactor) => {
          inFlightZoomCountRef.current = Math.max(0, inFlightZoomCountRef.current - 1);
          if (!isMountedRef.current) return;
          const appliedFactor =
            typeof resolvedFactor === 'number' && Number.isFinite(resolvedFactor)
              ? normalizeUiZoomFactor(resolvedFactor)
              : normalized;
          if (reqSeq > latestConfirmedZoomSeqRef.current) {
            latestConfirmedZoomSeqRef.current = reqSeq;
            confirmedZoomFactorRef.current = appliedFactor;
          }
          if (zoomRequestSeqRef.current === reqSeq && Math.abs(appliedFactor - normalized) >= 0.005) {
            setLiveZoomFactor(appliedFactor);
            onExternalZoomChangeRef.current?.(appliedFactor);
          }
        },
        () => {
          inFlightZoomCountRef.current = Math.max(0, inFlightZoomCountRef.current - 1);
          if (!isMountedRef.current || zoomRequestSeqRef.current !== reqSeq) return;
          const fallbackFactor = confirmedZoomFactorRef.current;
          setLiveZoomFactor(fallbackFactor);
          onExternalZoomChangeRef.current?.(fallbackFactor);
        },
      );
    } else {
      latestConfirmedZoomSeqRef.current = reqSeq;
      confirmedZoomFactorRef.current = normalized;
    }
  };

  const activeColorModePref: ColorModePreference = settings.interface.colorModePref ?? colorModePref;
  const activeThemeTimeAuto = typeof settings.interface.themeTimeAuto === 'boolean'
    ? settings.interface.themeTimeAuto
    : themeTimeAuto;
  const activeThemeAccent: ResolvedThemeMode = activeThemeTimeAuto
    ? resolvedTheme
    : (settings.interface.themeAccent ?? themeAccent);

  const activeZoomPercent = Math.round(liveZoomFactor * 100);
  const isDefaultZoom = Math.abs(liveZoomFactor - DEFAULT_UI_ZOOM_FACTOR) < 0.005;

  const sectionsMap = settings.dailySummary?.sections ?? {
    sleep: true,
    focus: true,
    diet: true,
    journal: true,
    tasks: true,
    projectProgress: true,
    habits: true,
    tomorrowTasks: true,
  };
  const visibleCount = DAILY_SUMMARY_SECTION_ITEMS.filter(
    (item) => sectionsMap[item.key] !== false,
  ).length;

  const handleToggleSection = (key: DailySummarySectionKey, nextVisible: boolean) => {
    onCommit({
      dailySummary: {
        sections: { [key]: nextVisible },
      },
    }, { immediate: true });
  };

  const handleShowAllSections = () => {
    onCommit({
      dailySummary: {
        sections: {
          sleep: true,
          focus: true,
          diet: true,
          journal: true,
          tasks: true,
          projectProgress: true,
          habits: true,
          tomorrowTasks: true,
        },
      },
    }, { immediate: true });
  };

  const templateStore = useMemo(
    () => loadJournalTemplateStore(settings.dailySummary?.journalTemplates),
    [settings.dailySummary?.journalTemplates],
  );
  const visibleTemplates = useMemo(
    () => getVisibleJournalTemplates(templateStore),
    [templateStore],
  );

  const commitTemplateStore = (nextStore: typeof templateStore) => {
    const persisted = toPersistedJournalTemplateStore(nextStore);
    dispatchJournalTemplatesChanged(nextStore);
    onCommit({
      dailySummary: {
        journalTemplates: {
          ...persisted,
          migratedFromLegacy: true,
        },
      },
    }, { immediate: true });
  };

  const modeStatusNote = (activeColorModePref === 'schedule' || activeColorModePref === 'system')
    ? `当前生效：${resolvedColorMode === 'dark' ? '深色暖炭' : '浅色纸面'}`
    : null;

  return (
    <SettingsSection
      id="display"
      title="外观"
      hidden={!search.matchesSection('display')}
      sectionRef={sectionRef}
    >
      <SettingsGroup
        title="外观模式"
        bare
        hidden={!search.matchesGroup('appearance-mode')}
        headRight={modeStatusNote ? <span className="set-group__meta">{modeStatusNote}</span> : null}
      >
        <div className="mode-grid" role="group" aria-label="选择外观模式">
          {APPEARANCE_MODE_OPTIONS.map((mode) => {
            const selected = activeColorModePref === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                className="mode-card"
                data-color-mode-option={mode.id}
                aria-pressed={selected}
                hidden={!search.matchesItem(mode.searchId)}
                onClick={() => {
                  if (isExternalAgentWriteBlocked()) {
                    void setAppearanceMode(mode.id);
                    return;
                  }
                  void setAppearanceMode(mode.id, { persist: false });
                  onCommit(
                    { interface: { colorModePref: mode.id } },
                    {
                      immediate: true,
                      onError: (reverted) => {
                        void setAppearanceMode(reverted.interface.colorModePref ?? 'light', { persist: false });
                      },
                    },
                  );
                }}
              >
                <span className="mode-card__check-dot" aria-hidden="true">
                  <FigmaIcon name="check" size={12} />
                </span>
                <span className="mode-preview">
                  <AppearanceModePreviewSvg mode={mode.id} />
                </span>
                <span className="mode-card__meta">
                  <strong>{mode.name}</strong>
                  <span>{mode.desc}</span>
                </span>
              </button>
            );
          })}
        </div>
      </SettingsGroup>

      <SettingsGroup title="主题强调色" hidden={!search.matchesGroup('theme-accent')}>
        <SettingsRow
          name="随一天时间流转"
          description="按一天中的不同时段自动切换 6 套主题色"
          htmlFor="settings-sw-theme-auto"
          hidden={!search.matchesItem('theme-time-auto')}
          control={(
            <DSSwitch
              id="settings-sw-theme-auto"
              aria-label="随一天时间流转"
              data-testid="theme-time-auto-switch"
              checked={activeThemeTimeAuto}
              onChange={(checked) => {
                if (isExternalAgentWriteBlocked()) {
                  void setThemeTimeAuto(checked);
                  return;
                }
                void setThemeTimeAuto(checked, { persist: false });
                onCommit(
                  { interface: { themeTimeAuto: checked } },
                  {
                    immediate: true,
                    onError: (reverted) => {
                      void setThemeTimeAuto(reverted.interface.themeTimeAuto ?? false, { persist: false });
                    },
                  },
                );
              }}
            />
          )}
        />
        <div className="set-block" hidden={!search.matchesItem('theme-daylight-rail')}>
          <DaylightThemeRail
            value={activeThemeAccent}
            autoMode={activeThemeTimeAuto}
            onChange={(nextTheme) => {
              if (isExternalAgentWriteBlocked()) {
                void setThemeAccent(nextTheme);
                return;
              }
              void setThemeAccent(nextTheme, { persist: false });
              onCommit(
                {
                  general: { theme: nextTheme },
                  interface: {
                    themeAccent: nextTheme,
                    themeTimeAuto: false,
                  },
                },
                {
                  immediate: true,
                  onError: (reverted) => {
                    void setThemeAccent(reverted.interface.themeAccent ?? 'emerald', { persist: false });
                    if (reverted.interface.themeTimeAuto) {
                      void setThemeTimeAuto(true, { persist: false });
                    }
                  },
                },
              );
            }}
          />
        </div>
      </SettingsGroup>

      <SettingsGroup title="界面缩放" hidden={!search.matchesGroup('ui-zoom')}>
        <SettingsRow
          name="显示比例"
          description="默认 110%，支持 50%–200%（也可按 Ctrl + / - / 0 调整）"
          stackNarrow
          controlClassName="zoom-control"
          control={(
            <>
              {!isDefaultZoom ? (
                <DSButton
                  intent="solid"
                  mode="outlined"
                  size="sm"
                  onClick={() => applyZoomFactor(DEFAULT_UI_ZOOM_FACTOR)}
                >
                  恢复默认
                </DSButton>
              ) : null}
              <div className="zoom-stepper" role="group" aria-label="界面缩放调节">
                <DSGhostButton
                  size="sm"
                  iconOnly
                  className="zoom-stepper__btn"
                  aria-label="缩小界面"
                  disabled={liveZoomFactor <= MIN_ZOOM_FACTOR + 0.005}
                  icon={<FigmaIcon name="minus" size={12} />}
                  onClick={() => applyZoomFactor(liveZoomFactor - ZOOM_STEP)}
                />
                <span
                  className="zoom-stepper__value"
                  aria-live="polite"
                  data-testid="zoom-value-display"
                >
                  {activeZoomPercent}%
                </span>
                <DSGhostButton
                  size="sm"
                  iconOnly
                  className="zoom-stepper__btn"
                  aria-label="放大界面"
                  disabled={liveZoomFactor >= MAX_ZOOM_FACTOR - 0.005}
                  icon={<FigmaIcon name="plus" size={12} />}
                  onClick={() => applyZoomFactor(liveZoomFactor + ZOOM_STEP)}
                />
              </div>
            </>
          )}
        />
      </SettingsGroup>

      <SettingsGroup
        title="每日总结显示板块"
        hidden={!search.matchesGroup('daily-summary')}
        headRight={(
          <>
            <span className="set-group__meta" data-testid="daily-summary-count">
              已显示 {visibleCount} / {DAILY_SUMMARY_SECTION_ITEMS.length}
            </span>
            {visibleCount < DAILY_SUMMARY_SECTION_ITEMS.length ? (
              <DSButton
                intent="solid"
                mode="outlined"
                size="sm"
                onClick={handleShowAllSections}
              >
                全部显示
              </DSButton>
            ) : null}
          </>
        )}
      >
        <div className="summary-toggle-grid" data-testid="daily-summary-toggle-grid">
          {DAILY_SUMMARY_SECTION_ITEMS.map((item) => {
            const isVisible = sectionsMap[item.key] !== false;
            const labelId = `daily-summary-label-${item.key}`;
            return (
              <div
                key={item.key}
                className="mini-toggle-row"
                data-testid={`daily-summary-section-card-${item.key}`}
                hidden={!search.matchesItem(item.searchId)}
                onClick={(event) => {
                  if ((event.target as HTMLElement | null)?.closest('button[role="switch"]')) {
                    return;
                  }
                  handleToggleSection(item.key, !isVisible);
                }}
              >
                <span id={labelId}>{item.label}</span>
                <DSSwitch
                  aria-labelledby={labelId}
                  checked={isVisible}
                  onChange={(checked) => handleToggleSection(item.key, checked)}
                />
              </div>
            );
          })}
        </div>
      </SettingsGroup>
      <SettingsGroup
        title="每日记录模板"
        hidden={!search.matchesGroup('daily-summary-templates')}
        headRight={onOpenTemplateStudio ? (
          <DSButton
            intent="solid"
            mode="outlined"
            size="sm"
            icon="file-text"
            data-testid="settings-open-template-studio-btn"
            onClick={onOpenTemplateStudio}
          >
            管理模板库
          </DSButton>
        ) : null}
      >
        <SettingsRow
          name="新的一天自动套用"
          description="关闭时新的一天默认空白开始，不自动填入模板"
          htmlFor="settings-sw-template-auto"
          hidden={!search.matchesItem('sum-template-auto')}
          control={(
            <DSSwitch
              id="settings-sw-template-auto"
              aria-label="新的一天自动套用"
              data-testid="settings-journal-template-auto-switch"
              checked={templateStore.autoApplyOnNewDay}
              disabled={visibleTemplates.length === 0 && !templateStore.autoApplyOnNewDay}
              onChange={(checked) => {
                const nextStore = setAutoApplyOnNewDay(templateStore, checked);
                commitTemplateStore(nextStore);
              }}
            />
          )}
        />
        <SettingsRow
          name="默认模板"
          description="开启自动套用后，每天首次打开记录区将自动填入该模板"
          hidden={!search.matchesItem('sum-template-default')}
          control={(
            <Select
              size="small"
              style={{ minWidth: 168 }}
              aria-label="默认记录模板"
              data-testid="settings-journal-template-default-select"
              classNames={SELECT_POPUP_CLASS_NAMES}
              value={templateStore.defaultTemplateId ?? '__none__'}
              options={[
                { value: '__none__', label: '无（空白开始）' },
                ...visibleTemplates.map((tpl) => ({
                  value: tpl.id,
                  label: tpl.name,
                })),
              ]}
              onChange={(nextVal) => {
                const nextStore = setDefaultTemplateId(
                  templateStore,
                  nextVal === '__none__' ? null : nextVal,
                );
                commitTemplateStore(nextStore);
              }}
            />
          )}
        />
      </SettingsGroup>
    </SettingsSection>
  );
};

export default UserOptionsDisplayTab;
