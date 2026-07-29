import React, { useMemo } from 'react';
import { useCellValue, usePublisher } from '@mdxeditor/gurx';
import {
  applyBlockType$,
  currentBlockType$,
  type BlockType,
  useTranslation,
} from '@mdxeditor/editor';
import { Dropdown, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import {
  Heading,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Pilcrow,
  Quote,
} from 'lucide-react';
import { greenhouseModalFloatingPanelClassNames } from '../../../../components/greenhouse-modal';

const HEADING_LEVELS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;
const notesToolbarTooltipClassNames = { root: greenhouseModalFloatingPanelClassNames.tooltip };

const HEADING_ICON_MAP = {
  h1: Heading1,
  h2: Heading2,
  h3: Heading3,
  h4: Heading4,
  h5: Heading5,
  h6: Heading6,
} as const;

const getHeadingLevel = (blockType: BlockType | '') => {
  const match = /^h([1-6])$/.exec(blockType);
  return match?.[1] ?? null;
};

export const NotesBlockTypeControls: React.FC = () => {
  const currentBlockType = useCellValue(currentBlockType$) || 'paragraph';
  const applyBlockType = usePublisher(applyBlockType$);
  const t = useTranslation();
  const headingLevel = getHeadingLevel(currentBlockType);

  const setBlockType = (blockType: BlockType) => {
    applyBlockType(blockType);
  };

  const headingMenu = useMemo<MenuProps>(
    () => ({
      items: HEADING_LEVELS.map((level) => {
        const Icon = HEADING_ICON_MAP[level];
        return {
          key: level,
          icon: <Icon size={16} strokeWidth={1.6} />,
          label: t('toolbar.blockTypes.heading', 'Heading {{level}}', {
            level: level.slice(1),
          }),
        };
      }),
      onClick: ({ key }) => {
        setBlockType(key as BlockType);
      },
    }),
    [t, applyBlockType],
  );

  const paragraphLabel = t('toolbar.blockTypes.paragraph', 'Paragraph');
  const quoteLabel = t('toolbar.blockTypes.quote', 'Quote');
  const headingLabel = headingLevel
    ? t('toolbar.blockTypeSelect.headingLevelWithValue', 'Heading level: Heading {{level}}', {
        level: headingLevel,
      })
    : t('toolbar.blockTypeSelect.headingLevel', 'Heading level');

  const HeadingIcon = headingLevel ? HEADING_ICON_MAP[`h${headingLevel}` as keyof typeof HEADING_ICON_MAP] : Heading;

  return (
    <div className="notes-toolbar-blocktype-group" aria-label={t('toolbar.blockTypeSelect.placeholder', 'Block type')}>
      <Tooltip title={paragraphLabel} placement="top" classNames={notesToolbarTooltipClassNames}>
        <button
          type="button"
          data-toolbar-item
          className="notes-toolbar-blocktype-button"
          data-state={currentBlockType === 'paragraph' ? 'on' : 'off'}
          aria-label={paragraphLabel}
          onClick={() => setBlockType('paragraph')}
        >
          <Pilcrow size={16} strokeWidth={1.6} />
        </button>
      </Tooltip>

      <Tooltip title={quoteLabel} placement="top" classNames={notesToolbarTooltipClassNames}>
        <button
          type="button"
          data-toolbar-item
          className="notes-toolbar-blocktype-button"
          data-state={currentBlockType === 'quote' ? 'on' : 'off'}
          aria-label={quoteLabel}
          onClick={() => setBlockType('quote')}
        >
          <Quote size={16} strokeWidth={1.6} />
        </button>
      </Tooltip>

      <div className="notes-toolbar-heading-entry">
        <Dropdown
          menu={headingMenu}
          trigger={['click']}
          placement="bottomLeft"
          classNames={{ root: greenhouseModalFloatingPanelClassNames.dropdown }}
        >
          <Tooltip title={headingLabel} placement="top" classNames={notesToolbarTooltipClassNames}>
            <button
              type="button"
              data-toolbar-item
              className="notes-toolbar-blocktype-button notes-toolbar-heading-trigger"
              data-state={headingLevel ? 'on' : 'off'}
              aria-label={headingLabel}
              aria-haspopup="menu"
            >
              <span className="notes-heading-trigger-icon" aria-hidden="true">
                <HeadingIcon size={16} strokeWidth={1.6} />
              </span>
            </button>
          </Tooltip>
        </Dropdown>
      </div>
    </div>
  );
};
