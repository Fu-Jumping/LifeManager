import React from 'react';
import { useCellValue } from '@mdxeditor/gurx';
import { currentBlockType$, useTranslation } from '@mdxeditor/editor';
import {
  Heading,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
} from 'lucide-react';

interface NotesHeadingTriggerProps {
  onOpen: () => void;
}

const HEADING_ICON_MAP = {
  h1: Heading1,
  h2: Heading2,
  h3: Heading3,
  h4: Heading4,
  h5: Heading5,
  h6: Heading6,
} as const;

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
  const HeadingIcon = headingLevel ? HEADING_ICON_MAP[`h${headingLevel}` as keyof typeof HEADING_ICON_MAP] : Heading;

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
        <HeadingIcon size={16} strokeWidth={1.6} />
      </span>
    </button>
  );
};
