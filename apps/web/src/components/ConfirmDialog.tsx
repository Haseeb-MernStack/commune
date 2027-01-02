import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { answerConfirm, useCurrentConfirm } from "../lib/confirm";

/**
 * The app's confirmation dialog, mounted once next to the toasts. Built on the native <dialog>
 * like ImageViewer: focus moves in and stays inside, Escape and a click outside cancel, and
 * focus goes back to whatever asked. For a dangerous action, Cancel has the focus at first.
 */
export default function ConfirmDialog() {
  const request = useCurrentConfirm();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const [checked, setChecked] = useState(false);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!request || !dialog) return;
    setChecked(request.options.checkbox?.defaultChecked ?? false);
    // Older browsers and test environments may not have showModal().
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else dialog.setAttribute("open", "");
    (request.options.danger ? cancelRef : confirmRef).current?.focus();
  }, [request]);

  if (!request) return null;
  const { options } = request;

  const answer = (confirmed: boolean) => {
    const dialog = dialogRef.current;
    if (dialog?.open && typeof dialog.close === "function") dialog.close();
    else dialog?.removeAttribute("open");
    answerConfirm(request.id, { confirmed, checked: confirmed && checked });
    // Back to the button that asked, if it is still on the page.
    if (request.opener?.isConnected) request.opener.focus({ preventScroll: true });
  };

  return createPortal(
    // eslint-disable-next-line jsx-a11y-x/click-events-have-key-events, jsx-a11y-x/no-noninteractive-element-interactions -- Clicking the backdrop is a pointer shortcut; keyboard users cancel with Escape or the Cancel button.
    <dialog
      ref={dialogRef}
      className="confirm-dialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(e) => {
        e.preventDefault();
        answer(false);
      }}
      onClick={(e) => {
        // The dialog element itself is only hit outside its content box: the backdrop.
        if (e.target === e.currentTarget) answer(false);
      }}
    >
      <div className="confirm-dialog-content">
        <h2 id={titleId}>{options.title}</h2>
        <p id={bodyId}>{options.body}</p>
        {options.checkbox && (
          <label className="confirm-dialog-check">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            {options.checkbox.label}
          </label>
        )}
        <div className="confirm-dialog-actions">
          <button
            ref={cancelRef}
            type="button"
            className="btn btn-outline"
            onClick={() => answer(false)}
          >
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={options.danger ? "btn btn-danger" : "btn"}
            onClick={() => answer(true)}
          >
            {options.confirmLabel}
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
