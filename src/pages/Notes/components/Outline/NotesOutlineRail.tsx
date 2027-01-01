import React, { useEffect, useMemo, useState } from 'react';
import { FigmaIcon } from '../../../../components/design-system';
import { useTransientScrollbar } from '../../../../hooks/useTransientScrollbar';
import {
  countNotesCharacters,
  parseNotesOutline,
  type NotesOutlineItem,
} from '../../utils/outline';

type NotesOutlineRailProps = {
  markdown: string;
  onSelectHeading: (heading: NotesOutlineItem) => void;
  onClose?: () => void;
  updatedText?: string;
  documentKey?: string | number | null;
};

const LARGE_DOC_DEBOUNCE_THRESHOLD = 16_384;
const LARGE_DOC_STATS_DEBOUNCE_MS = 200;

const NotesOutlineRail: React.FC<NotesOutlineRailProps> = ({
  markdown,
  onSelectHeading,
  onClose,
  updatedText = '刚刚',
  documentKey,
}) => {
  const scrollbar = useTransientScrollbar();
  const [settledInput, setSettledInput] = useState<{
    documentKey: string | number | null | undefined;
    markdown: string;
  }>(() => ({ documentKey, markdown }));

  const shouldEvaluateSync =
    markdown.length <= LARGE_DOC_DEBOUNCE_THRESHOLD
    || settledInput.documentKey !== documentKey;
  const effectiveMarkdown = shouldEvaluateSync ? markdown : settledInput.markdown;

  useEffect(() => {
    if (
      markdown.length <= LARGE_DOC_DEBOUNCE_THRESHOLD
      || settledInput.documentKey !== documentKey
    ) {
      setSettledInput((prev) => (
        prev.documentKey === documentKey && prev.markdown === markdown
          ? prev
          : { documentKey, markdown }
      ));
      return;
    }
    if (settledInput.markdown === markdown) {
      return;
    }
    const timer = window.setTimeout(() => {
      setSettledInput({ documentKey, markdown });
    }, LARGE_DOC_STATS_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [documentKey, markdown, settledInput.documentKey, settledInput.markdown]);

  const headings = useMemo(() => parseNotesOutline(effectiveMarkdown), [effectiveMarkdown]);
  const charCount = useMemo(() => countNotesCharacters(effectiveMarkdown), [effectiveMarkdown]);
  const paragraphCount = useMemo(() => (
    String(effectiveMarkdown || '').split(/\n\s*\n/).filter((paragraph) => paragraph.trim()).length
  ), [effectiveMarkdown]);
  const readMinutes = Math.max(1, Math.ceil(charCount / 320));
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  useEffect(() => {
    setActiveIndex(null);
  }, [documentKey]);

  return (
    <aside
      id="notes-right-rail"
      className="wb-right-rail notes-right-rail scroll-hint-y"
      data-testid="notes-outline-rail"
      aria-label="文档大纲"
    >
      <div className="notes-outline-head">
        <FigmaIcon name="list-unordered" size={15} className="i" />
        <h3>文档大纲</h3>
        <span>{headings.length} 节</span>
        {onClose ? (
          <button
            type="button"
            className="notes-head-icon-btn"
            aria-label="收起目录大纲"
            title="收起目录大纲"
            style={{ inlineSize: 22, blockSize: 22 }}
            onClick={onClose}
          >
            <FigmaIcon name="close" size={12} />
          </button>
        ) : null}
      </div>

      <div className={`${scrollbar.scrollbarClassName} notes-outline-list`} onScroll={scrollbar.handleScroll}>
        {headings.length === 0 ? (
          <p className="notes-outline-empty">添加标题后，大纲将自动出现在这里。</p>
        ) : headings.map((heading, index) => (
          <button
            key={`${heading.level}-${heading.text}-${index}`}
            type="button"
            className={`notes-outline-link${activeIndex === index ? ' is-active' : ''}`}
            data-level={heading.level}
            data-testid="notes-outline-link"
            title={heading.text}
            onClick={() => {
              setActiveIndex(index);
              onSelectHeading(heading);
            }}
          >
            {heading.text}
          </button>
        ))}
      </div>

      <div className="notes-doc-stats">
        <div className="notes-doc-stats__row"><span>更新时间</span><strong>{updatedText}</strong></div>
        <div className="notes-doc-stats__row"><span>正文字数</span><strong>{charCount} 字</strong></div>
        <div className="notes-doc-stats__row"><span>段落数量</span><strong>{paragraphCount} 段</strong></div>
        <div className="notes-doc-stats__row"><span>预计阅读</span><strong>约 {readMinutes} 分钟</strong></div>
      </div>
    </aside>
  );
};

export default NotesOutlineRail;
