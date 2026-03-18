import React from 'react';
import { Button, Dropdown, Input, Tooltip } from 'antd';
import type { InputRef, MenuProps } from 'antd';
import {
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  FileUp,
  MoreHorizontal,
  RefreshCw,
  Search,
  Share,
} from 'lucide-react';

type Props = {
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onRefresh: () => void;
  searchValue: string;
  onSearchChange: (value: string) => void;
  onCreateNote: () => void;
  onImportMarkdown: () => void;
  searchInputRef?: React.Ref<InputRef>;
  shareMenuItems?: MenuProps['items'];
  onShareMenuClick?: MenuProps['onClick'];
  shareDisabled?: boolean;
  moreMenuItems?: MenuProps['items'];
  onMoreMenuClick?: MenuProps['onClick'];
  extraActions?: React.ReactNode;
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
}) => {
  const moreMenu: MenuProps | undefined = moreMenuItems
    ? { items: moreMenuItems, onClick: onMoreMenuClick }
    : undefined;

  const shareMenu: MenuProps | undefined = shareMenuItems
    ? { items: shareMenuItems, onClick: onShareMenuClick }
    : undefined;

  return (
    <div className="notes-topbar">
      <div className="notes-topbar-left">
        <Tooltip title="后退">
          <Button
            className="notes-topbar-btn"
            type="text"
            aria-label="后退"
            disabled={!canBack}
            onClick={onBack}
            icon={<ChevronLeft size={16} strokeWidth={1.6} />}
          />
        </Tooltip>
        <Tooltip title="前进">
          <Button
            className="notes-topbar-btn"
            type="text"
            aria-label="前进"
            disabled={!canForward}
            onClick={onForward}
            icon={<ChevronRight size={16} strokeWidth={1.6} />}
          />
        </Tooltip>
        <Tooltip title="刷新">
          <Button
            className="notes-topbar-btn"
            type="text"
            aria-label="刷新"
            onClick={onRefresh}
            icon={<RefreshCw size={16} strokeWidth={1.6} />}
          />
        </Tooltip>
      </div>

      <div className="notes-topbar-center">
        <Input
          ref={searchInputRef}
          value={searchValue}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="搜索标题或正文"
          aria-label="搜索笔记"
          allowClear
          prefix={<Search size={14} strokeWidth={1.6} />}
          className="notes-topbar-search"
        />
      </div>

      <div className="notes-topbar-right">
        {extraActions}
        <Button
          className="notes-topbar-action notes-topbar-action--primary"
          icon={<FilePlus2 size={16} strokeWidth={1.7} />}
          onClick={onCreateNote}
        >
          新建笔记
        </Button>
        <Button
          className="notes-topbar-action"
          icon={<FileUp size={16} strokeWidth={1.7} />}
          onClick={onImportMarkdown}
        >
          导入 Markdown
        </Button>

        {shareMenu ? (
          <Dropdown menu={shareMenu} trigger={['click']}>
            <Tooltip title="分享">
              <Button
                className="notes-topbar-btn"
                type="text"
                aria-label="分享"
                disabled={shareDisabled}
                icon={<Share size={16} strokeWidth={1.6} />}
              />
            </Tooltip>
          </Dropdown>
        ) : (
          <Tooltip title="分享">
            <Button
              className="notes-topbar-btn"
              type="text"
              aria-label="分享"
              disabled={shareDisabled}
              icon={<Share size={16} strokeWidth={1.6} />}
            />
          </Tooltip>
        )}

        {moreMenu ? (
          <Dropdown menu={moreMenu} trigger={['click']}>
            <Tooltip title="更多">
              <Button
                className="notes-topbar-btn"
                type="text"
                aria-label="更多"
                icon={<MoreHorizontal size={16} strokeWidth={1.6} />}
              />
            </Tooltip>
          </Dropdown>
        ) : (
          <Tooltip title="更多">
            <Button
              className="notes-topbar-btn"
              type="text"
              aria-label="更多"
              icon={<MoreHorizontal size={16} strokeWidth={1.6} />}
            />
          </Tooltip>
        )}
      </div>
    </div>
  );
};

export default NotesTopBar;
