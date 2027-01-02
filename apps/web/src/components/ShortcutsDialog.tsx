import { useEffect, useRef } from "react";
import { SHORTCUTS } from "../lib/shortcuts";

/**
 * A modal dialog listing the global keyboard shortcuts, opened with "?".
 * Uses the native <dialog>, which traps focus while open. Focus returns to
 * the element that opened the dialog when it closes.
 */
export default function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const restoreFocus = () => {
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target?.isConnected) target.focus();
  };

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      // Older browsers and test environments may not have showModal().
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    return () => {
      if (dialog.open && typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
      restoreFocus();
    };
  }, [open]);

  if (!open) return null;

  const closeDialog = () => {
    const dialog = dialogRef.current;
    if (dialog?.open && typeof dialog.close === "function") dialog.close();
    else dialog?.removeAttribute("open");
    onClose();
    restoreFocus();
  };

  return (
    <dialog
      ref={dialogRef}
      className="shortcuts-dialog"
      aria-label="Keyboard shortcuts"
      onCancel={(e) => {
        e.preventDefault();
        closeDialog();
      }}
    >
      <h2>Keyboard shortcuts</h2>
      <ul className="shortcuts-list">
        {SHORTCUTS.map((s) => (
          <li key={s.key}>
            <kbd>{s.key}</kbd>
            <span>{s.description}</span>
          </li>
        ))}
      </ul>
      <p className="muted">Shortcuts do not work while you are typing.</p>
      <button type="button" className="btn" onClick={closeDialog}>
        Close
      </button>
    </dialog>
  );
}
