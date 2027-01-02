import React, { useMemo } from 'react';
import { useCellValue, usePublisher } from '@mdxeditor/gurx';
import {
  applyBlockType$,
  currentBlockType$,
  readOnly$,
  type BlockType,
  useTranslation,
} from '@mdxeditor/editor';
import { Dropdown, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import { FigmaIcon, type FigmaIconName } from '../../../../components/design-system';
import { paperFloatingPanelClassNames } from '../../../../components/paper';

const HEADING_LEVELS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;
const notesToolbarTooltipClassNames = { root: paperFloatingPanelClassNames.tooltip };

const HEADING_ICON_MAP: Record<(typeof HEADING_LEVELS)[number], FigmaIconName> = {
  h1: 'heading-1',
  h2: 'heading-2',
  h3: 'heading-3',
  h4: 'heading-4',
  h5: 'heading-5',
  h6: 'heading-6',
};

const getHeadingLevel = (blockType: BlockType | '') => {
  const match = /^h([1-6])$/.exec(blockType);
  return match?.[1] ?? null;
};

export const NotesBlockTypeControls: React.FC = () => {
  const currentBlockType = useCellValue(currentBlockType$) || 'paragraph';
  const isReadOnly = Boolean(useCellValue(readOnly$));
  const applyBlockType = usePublisher(applyBlockType$);
  const t = useTranslation();
  const headingLevel = getHeadingLevel(currentBlockType);

  const setBlockType = (blockType: BlockType) => {
    if (isReadOnly) return;
    applyBlockType(blockType);
  };

  const headingMenu = useMemo<MenuProps>(
    () => ({
      items: HEADING_LEVELS.map((level) => {
        const iconName = HEADING_ICON_MAP[level];
        return {
          key: level,
          disabled: isReadOnly,
          icon: <FigmaIcon name={iconName} size={16} />,
          label: t('toolbar.blockTypes.heading', 'Heading {{level}}', {
            level: level.slice(1),
          }),
        };
      }),
      onClick: ({ key }) => {
        if (isReadOnly) return;
        applyBlockType(key as BlockType);
      },
    }),
    [t, applyBlockType, isReadOnly],
  );

  const paragraphLabel = t('toolbar.blockTypes.paragraph', 'Paragraph');
  const quoteLabel = t('toolbar.blockTypes.quote', 'Quote');
  const headingLabel = headingLevel
    ? t('toolbar.blockTypeSelect.headingLevelWithValue', 'Heading level: Heading {{level}}', {
        level: headingLevel,
      })
    : t('toolbar.blockTypeSelect.headingLevel', 'Heading level');

  const headingIconName: FigmaIconName = headingLevel ? HEADING_ICON_MAP[`h${headingLevel}` as keyof typeof HEADING_ICON_MAP] : 'heading';

  return (
    <div className="notes-toolbar-blocktype-group" aria-label={t('toolbar.blockTypeSelect.placeholder', 'Block type')}>
      <Tooltip title={paragraphLabel} placement="top" classNames={notesToolbarTooltipClassNames}>
        <button
          type="button"
          data-toolbar-item
          className="notes-toolbar-blocktype-button"
          data-state={currentBlockType === 'paragraph' ? 'on' : 'off'}
          disabled={isReadOnly}
          aria-disabled={isReadOnly}
          aria-label={paragraphLabel}
          onClick={() => setBlockType('paragraph')}
        >
          <FigmaIcon name="pilcrow" size={16} />
        </button>
      </Tooltip>

      <Tooltip title={quoteLabel} placement="top" classNames={notesToolbarTooltipClassNames}>
        <button
          type="button"
          data-toolbar-item
          className="notes-toolbar-blocktype-button"
          data-state={currentBlockType === 'quote' ? 'on' : 'off'}
          disabled={isReadOnly}
          aria-disabled={isReadOnly}
          aria-label={quoteLabel}
          onClick={() => setBlockType('quote')}
        >
          <FigmaIcon name="quote" size={16} />
        </button>
      </Tooltip>

      <div className="notes-toolbar-heading-entry">
        <Dropdown
          menu={headingMenu}
          disabled={isReadOnly}
          trigger={['click']}
          placement="bottomLeft"
          classNames={{ root: paperFloatingPanelClassNames.dropdown }}
        >
          <Tooltip title={headingLabel} placement="top" classNames={notesToolbarTooltipClassNames}>
            <button
              type="button"
              data-toolbar-item
              className="notes-toolbar-blocktype-button notes-toolbar-heading-trigger"
              data-state={headingLevel ? 'on' : 'off'}
              disabled={isReadOnly}
              aria-disabled={isReadOnly}
              aria-label={headingLabel}
              aria-haspopup="menu"
            >
              <span className="notes-heading-trigger-icon" aria-hidden="true">
                <FigmaIcon name={headingIconName} size={16} />
              </span>
            </button>
          </Tooltip>
        </Dropdown>
      </div>
    </div>
  );
};
