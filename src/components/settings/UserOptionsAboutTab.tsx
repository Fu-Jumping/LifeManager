import React, { useEffect, useState } from 'react';
import { FigmaIcon } from '../design-system';
import { SettingsGroup, SettingsSection } from './SettingsControls';
import type { SettingsSearchMatchState } from './settingsSearch';

interface UserOptionsAboutTabProps {
  appIconUrl: string;
  appVersion: string;
  coreSpirit: string;
  search: SettingsSearchMatchState;
  sectionRef?: (node: HTMLElement | null) => void;
}

const SHORTCUT_ITEMS: ReadonlyArray<{ action: string; keys: string[] }> = [
  { action: '打开设置中心', keys: ['Ctrl', ','] },
  { action: '搜索设置项（设置内）', keys: ['/'] },
  { action: '放大 / 缩小界面', keys: ['Ctrl', '+', '-'] },
  { action: '恢复默认缩放（110%）', keys: ['Ctrl', '0'] },
  { action: '关闭当前弹窗', keys: ['Esc'] },
];

const UserOptionsAboutTab: React.FC<UserOptionsAboutTabProps> = ({
  appIconUrl,
  appVersion,
  coreSpirit,
  search,
  sectionRef,
}) => {
  const [shortcutsExpanded, setShortcutsExpanded] = useState(false);
  const [expandedDuringSearch, setExpandedDuringSearch] = useState(true);
  const isForceExpanded = search.isSearching && search.matchesItem('about-shortcuts');

  useEffect(() => {
    if (isForceExpanded) {
      setExpandedDuringSearch(true);
    }
  }, [isForceExpanded]);

  return (
    <SettingsSection
      id="about"
      title="关于"
      hidden={!search.matchesSection('about')}
      sectionRef={sectionRef}
    >
      <SettingsGroup title="应用信息" hidden={!search.matchesGroup('about-info')}>
        <div className="about-card">
          <div className="about-brand">
            <img src={appIconUrl} alt="LifeManager 应用图标" className="about-brand__logo" />
            <div>
              <div className="about-brand__name">LifeManager</div>
              <div className="about-brand__version">
                版本 v{appVersion} · 个人成长与日常管理桌面应用
              </div>
            </div>
          </div>

          <blockquote className="about-quote">“{coreSpirit}”</blockquote>

          <div className="about-footer">
            <span>陪伴你的个人成长与日常记录 · © 2026 付jumping</span>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="常用快捷键" hidden={!search.matchesGroup('about-shortcuts')}>
        <details
          className="set-disclosure"
          open={isForceExpanded ? expandedDuringSearch : shortcutsExpanded}
          onToggle={(event) => {
            const nextOpen = (event.currentTarget as HTMLDetailsElement).open;
            if (isForceExpanded) {
              setExpandedDuringSearch(nextOpen);
            } else {
              setShortcutsExpanded(nextOpen);
            }
          }}
        >
          <summary className="set-disclosure__summary">
            <FigmaIcon name="chevron-right" size={14} className="set-disclosure__chevron" />
            <span className="set-disclosure__title">查看全部常用快捷键</span>
          </summary>
          <div className="set-disclosure__body">
            <dl className="shortcut-list">
              {SHORTCUT_ITEMS.map((item) => (
                <div key={item.action} className="shortcut-row">
                  <dt>{item.action}</dt>
                  <dd>
                    {item.keys.map((keyLabel, idx) => (
                      <React.Fragment key={`${item.action}-${keyLabel}`}>
                        {idx > 0 ? (
                          <span>{keyLabel === '-' ? '/' : '+'}</span>
                        ) : null}
                        <kbd>{keyLabel}</kbd>
                      </React.Fragment>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </details>
      </SettingsGroup>
    </SettingsSection>
  );
};

export default UserOptionsAboutTab;
