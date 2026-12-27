import { CloseIcon, UndoIcon } from './aiWorkbenchIcons';

export interface ChatToastProps {
  message: string;
  undoLabel?: string;
  busy?: boolean;
  onUndo?: () => void;
  onDismiss: () => void;
}

/** 底部轻量可撤销提示条（#ai-toast），用于删除会话等可逆动作后的快速撤回。 */
export const ChatToast = ({
  message,
  undoLabel = '撤销',
  busy = false,
  onUndo,
  onDismiss,
}: ChatToastProps) => (
  <div
    id="ai-toast"
    className="aiwb-toast"
    data-testid="ai-toast"
    role="status"
    aria-live="polite"
  >
    <span className="aiwb-toast__text">{message}</span>
    {onUndo ? (
      <button
        type="button"
        className="aiwb-toast__undo"
        data-testid="ai-toast-undo"
        disabled={busy}
        onClick={onUndo}
      >
        <UndoIcon size={12} strokeWidth={2.2} />
        <span>{undoLabel}</span>
      </button>
    ) : null}
    <button
      type="button"
      className="aiwb-toast__close"
      aria-label="关闭提示"
      onClick={onDismiss}
    >
      <CloseIcon size={12} strokeWidth={2.2} />
    </button>
  </div>
);
