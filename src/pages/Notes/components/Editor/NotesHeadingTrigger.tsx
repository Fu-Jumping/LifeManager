import React from 'react';
import { useCellValue } from '@mdxeditor/gurx';
import { currentBlockType$, useTranslation } from '@mdxeditor/editor';
import { FigmaIcon, type FigmaIconName } from '../../../../components/design-system';

interface NotesHeadingTriggerProps {
  onOpen: () => void;
}

const HEADING_ICON_MAP: Record<'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6', FigmaIconName> = {
  h1: 'heading-1',
  h2: 'heading-2',
  h3: 'heading-3',
  h4: 'heading-4',
  h5: 'heading-5',
  h6: 'heading-6',
};

const getHeadingLevel = (blockType: string) => {
  const match = /^h([1-6])$/.exec(blockType);
  return match?.[1] ?? null;
};

export const NotesHeadingTrigger: React.FC<NotesHeadingTriggerProps> = ({ onOpen }) => {
  const currentBlockType = useCellValue(currentBlockType$) || 'paragraph';
  const t = useTranslation();
  const headingLevel = getHeadingLevel(currentBlockType);

  let blockLabel = t('toolbar.blockTypes.paragraph', 'Paragraph');
  if (currentBlockType === 'quote') {
    blockLabel = t('toolbar.blockTypes.quote', 'Quote');
  } else if (headingLevel) {
    blockLabel = t('toolbar.blockTypes.heading', 'Heading {{level}}', { level: headingLevel });
  }

  const triggerLabel = `${t('toolbar.blockTypeSelect.placeholder', 'Block type')}: ${blockLabel}`;
  const headingIconName: FigmaIconName = headingLevel ? HEADING_ICON_MAP[`h${headingLevel}` as keyof typeof HEADING_ICON_MAP] : 'heading';

  return (
    <button
      type="button"
      data-toolbar-item
      className="notes-toolbar-heading-trigger"
      data-state={headingLevel ? 'on' : 'off'}
      aria-label={triggerLabel}
      title={triggerLabel}
      onClick={onOpen}
    >
      <span className="notes-heading-trigger-icon" aria-hidden="true">
        <FigmaIcon name={headingIconName} size={16} />
      </span>
    </button>
  );
};
