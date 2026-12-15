import type { BoardController } from "../hooks/use-board.js";
import { IconClose } from "./icons.js";

export function Toasts({ board }: { board: BoardController }) {
  if (!board.toasts.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {board.toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.kind}`}>
          <span className="toast-message">{toast.message}</span>
          {toast.actionLabel ? (
            <button
              className="toast-action"
              onClick={() => {
                toast.onAction?.();
                board.dismissToast(toast.id);
              }}
            >
              {toast.actionLabel}
            </button>
          ) : null}
          <button className="toast-close" onClick={() => board.dismissToast(toast.id)} aria-label="关闭提示">
            <IconClose />
          </button>
        </div>
      ))}
    </div>
  );
}