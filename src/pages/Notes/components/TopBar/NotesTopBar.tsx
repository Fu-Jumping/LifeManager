import React from 'react';
import { Dropdown, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import {
  DSButton,
  DSGhostButton,
  DSInput,
  FigmaIcon,
} from '../../../../components/design-system';
import { paperFloatingPanelClassNames } from '../../../../components/paper';

type Props = {
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onRefresh: () => void;
  searchValue: string;
  onSearchChange: (value: string) => void;
  onCreateNote?: () => void;
  onImportMarkdown?: () => void;
  searchInputRef?: React.Ref<HTMLInputElement>;
  shareMenuItems?: MenuProps['items'];
  onShareMenuClick?: MenuProps['onClick'];
  shareDisabled?: boolean;
  moreMenuItems?: MenuProps['items'];
  onMoreMenuClick?: MenuProps['onClick'];
  extraActions?: React.ReactNode;
  showCreateAction?: boolean;
  showImportAction?: boolean;
  showShareAction?: boolean;
  showMoreAction?: boolean;
};

const NotesTopBar: React.FC<Props> = ({
  canBack,
  canForward,
  onBack,
  onForward,
  onRefresh,
  searchValue,
  onSearchChange,
  onCreateNote,
  onImportMarkdown,
  searchInputRef,
  shareMenuItems,
  onShareMenuClick,
  shareDisabled,
  moreMenuItems,
  onMoreMenuClick,
  extraActions,
  showCreateAction = true,
  showImportAction = true,
  showShareAction = true,
  showMoreAction = true,
}) => {
  const moreMenu: MenuProps | undefined = moreMenuItems
    ? { items: moreMenuItems, onClick: onMoreMenuClick }
    : undefined;

  const shareMenu: MenuProps | undefined = shareMenuItems
    ? { items: shareMenuItems, onClick: onShareMenuClick }
    : undefined;

  return (
    <div className="notes-topbar notes-figma-topbar">
      <div className="notes-topbar-left">
        <Tooltip title="后退">
          <DSGhostButton
            className="notes-topbar-btn"
            aria-label="后退"
            disabled={!canBack}
            onClick={onBack}
            icon={<FigmaIcon name="chevron-left" size={16} />}
          />
        </Tooltip>
        <Tooltip title="前进">
          <DSGhostButton
            className="notes-topbar-btn"
            aria-label="前进"
            disabled={!canForward}
            onClick={onForward}
            icon={<FigmaIcon name="chevron-right" size={16} />}
          />
        </Tooltip>
        <Tooltip title="刷新">
          <DSGhostButton
            className="notes-topbar-btn"
            aria-label="刷新"
            onClick={onRefresh}
            icon={<FigmaIcon name="refresh" size={16} />}
          />
        </Tooltip>
      </div>

      <div className="notes-topbar-center">
        <DSInput
          ref={searchInputRef}
          value={searchValue}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="搜索标题或正文"
          aria-label="搜索笔记"
          allowClear
          prefix={<FigmaIcon name="search" size={14} />}
          wrapperClassName="notes-topbar-search notes-figma-topbar__search"
        />
      </div>

      <div className="notes-topbar-right notes-figma-topbar__actions">
        {extraActions}

        {showCreateAction ? (
          <DSButton
            htmlType="button"
            mode="primary"
            className="notes-topbar-action notes-topbar-action--primary"
            icon={<FigmaIcon name="file-plus" size={16} />}
            onClick={onCreateNote}
          >
            新建笔记
          </DSButton>
        ) : null}

        {showImportAction ? (
          <DSButton
            htmlType="button"
            mode="secondary"
            className="notes-topbar-action"
            icon={<FigmaIcon name="file-up" size={16} />}
            onClick={onImportMarkdown}
          >
            导入 Markdown
          </DSButton>
        ) : null}

        {showShareAction ? (
          shareMenu ? (
            <Dropdown
              menu={shareMenu}
              trigger={['click']}
              classNames={{ root: paperFloatingPanelClassNames.dropdown }}
            >
              <Tooltip title="分享">
                <DSGhostButton
                  className="notes-topbar-btn"
                  aria-label="分享"
                  disabled={shareDisabled}
                  icon={<FigmaIcon name="share" size={16} />}
                />
              </Tooltip>
            </Dropdown>
          ) : (
            <Tooltip title="分享">
              <DSGhostButton
                className="notes-topbar-btn"
                aria-label="分享"
                disabled={shareDisabled}
                icon={<FigmaIcon name="share" size={16} />}
              />
            </Tooltip>
          )
        ) : null}

        {showMoreAction ? (
          moreMenu ? (
            <Dropdown
              menu={moreMenu}
              trigger={['click']}
              classNames={{ root: paperFloatingPanelClassNames.dropdown }}
            >
              <Tooltip title="更多">
                <DSGhostButton
                  className="notes-topbar-btn"
                  aria-label="更多"
                  icon={<FigmaIcon name="more" size={16} />}
                />
              </Tooltip>
            </Dropdown>
          ) : (
            <Tooltip title="更多">
              <DSGhostButton
                className="notes-topbar-btn"
                aria-label="更多"
                icon={<FigmaIcon name="more" size={16} />}
              />
            </Tooltip>
          )
        ) : null}
      </div>
    </div>
  );
};

export default NotesTopBar;
