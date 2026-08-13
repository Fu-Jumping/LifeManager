import React from 'react';
import { mergeRegister } from '@lexical/utils';
import { useCellValues } from '@mdxeditor/gurx';
import {
  activeEditor$,
  iconComponentFor$,
  useTranslation,
} from '@mdxeditor/editor';
import { Tooltip } from 'antd';
import {
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_CRITICAL,
  REDO_COMMAND,
  UNDO_COMMAND,
} from 'lexical';
import { greenhouseModalFloatingPanelClassNames } from '../../../../components/greenhouse-modal';

const isApplePlatform =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform);
const notesToolbarTooltipClassNames = { root: greenhouseModalFloatingPanelClassNames.tooltip };

export const NotesUndoRedo: React.FC = () => {
  const [iconComponentFor, activeEditor] = useCellValues(iconComponentFor$, activeEditor$);
  const t = useTranslation();
  const [canUndo, setCanUndo] = React.useState(false);
  const [canRedo, setCanRedo] = React.useState(false);

  React.useEffect(() => {
    setCanUndo(false);
    setCanRedo(false);

    if (!activeEditor) {
      return;
    }

    return mergeRegister(
      activeEditor.registerCommand(
        CAN_UNDO_COMMAND,
        (payload: boolean) => {
          setCanUndo(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
      activeEditor.registerCommand(
        CAN_REDO_COMMAND,
        (payload: boolean) => {
          setCanRedo(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
  }, [activeEditor]);

  const undoTitle = t('toolbar.undo', 'Undo {{shortcut}}', {
    shortcut: isApplePlatform ? '⌘Z' : 'Ctrl+Z',
  });
  const redoTitle = t('toolbar.redo', 'Redo {{shortcut}}', {
    shortcut: isApplePlatform ? '⇧⌘Z' : 'Ctrl+Y',
  });

  return (
    <>
      <Tooltip title={undoTitle} placement="top" classNames={notesToolbarTooltipClassNames}>
        <span className="notes-toolbar-tooltip-anchor">
          <button
            type="button"
            data-toolbar-item
            disabled={!canUndo}
            aria-disabled={!canUndo}
            aria-label={undoTitle}
            onClick={() => {
              activeEditor?.dispatchCommand(UNDO_COMMAND, undefined);
            }}
          >
            {iconComponentFor('undo')}
          </button>
        </span>
      </Tooltip>

      <Tooltip title={redoTitle} placement="top" classNames={notesToolbarTooltipClassNames}>
        <span className="notes-toolbar-tooltip-anchor">
          <button
            type="button"
            data-toolbar-item
            disabled={!canRedo}
            aria-disabled={!canRedo}
            aria-label={redoTitle}
            onClick={() => {
              activeEditor?.dispatchCommand(REDO_COMMAND, undefined);
            }}
          >
            {iconComponentFor('redo')}
          </button>
        </span>
      </Tooltip>
    </>
  );
};
