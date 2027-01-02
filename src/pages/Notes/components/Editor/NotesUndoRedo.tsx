import React from 'react';
import { mergeRegister } from '@lexical/utils';
import { useCellValue, useCellValues } from '@mdxeditor/gurx';
import {
  activeEditor$,
  iconComponentFor$,
  readOnly$,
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
import { paperFloatingPanelClassNames } from '../../../../components/paper';
import { useNotesHistoryState } from './NotesUndoRedoStore';

const isApplePlatform =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform);
const notesToolbarTooltipClassNames = { root: paperFloatingPanelClassNames.tooltip };

export const NotesUndoRedo: React.FC = () => {
  const [iconComponentFor, activeEditor] = useCellValues(iconComponentFor$, activeEditor$);
  const isReadOnly = Boolean(useCellValue(readOnly$));
  const t = useTranslation();
  const liftedHistoryState = useNotesHistoryState();
  const [localCanUndo, setLocalCanUndo] = React.useState(false);
  const [localCanRedo, setLocalCanRedo] = React.useState(false);

  React.useEffect(() => {
    if (liftedHistoryState) {
      return;
    }

    setLocalCanUndo(false);
    setLocalCanRedo(false);

    if (!activeEditor) {
      return;
    }

    return mergeRegister(
      activeEditor.registerCommand(
        CAN_UNDO_COMMAND,
        (payload: boolean) => {
          setLocalCanUndo(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
      activeEditor.registerCommand(
        CAN_REDO_COMMAND,
        (payload: boolean) => {
          setLocalCanRedo(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
  }, [activeEditor, liftedHistoryState]);

  const canUndo = !isReadOnly && (liftedHistoryState ? liftedHistoryState.canUndo : localCanUndo);
  const canRedo = !isReadOnly && (liftedHistoryState ? liftedHistoryState.canRedo : localCanRedo);
  const targetEditor = liftedHistoryState?.activeEditor ?? activeEditor;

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
              if (isReadOnly || !canUndo) return;
              targetEditor?.dispatchCommand(UNDO_COMMAND, undefined);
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
              if (isReadOnly || !canRedo) return;
              targetEditor?.dispatchCommand(REDO_COMMAND, undefined);
            }}
          >
            {iconComponentFor('redo')}
          </button>
        </span>
      </Tooltip>
    </>
  );
};
