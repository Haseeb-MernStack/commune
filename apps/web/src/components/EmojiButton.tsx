import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from "react";
import { insertAtCaret, pushRecent } from "../lib/emoji";
import Icon from "./Icon";

// The picker and its data are only downloaded the first time someone opens it.
const EmojiPicker = lazy(() => import("./EmojiPicker"));

/**
 * A button that opens the emoji picker and puts the chosen emoji into `textareaRef` at the caret
 * (or in place of the selection). `value` and `onChange` are the textarea's controlled state;
 * `max` is its length limit, which an emoji may not exceed.
 */
export default function EmojiButton({
  textareaRef,
  value,
  max,
  onChange,
  disabled,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  max: number;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const wrapper = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [caret, setCaret] = useState<{ at: number; n: number } | null>(null);

  // Closes on a press outside the picker.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  // After the new text is rendered, put the caret behind the emoji and give the field focus back.
  useEffect(() => {
    const el = textareaRef.current;
    if (!caret || !el) return;
    el.focus();
    el.setSelectionRange(caret.at, caret.at);
  }, [caret, textareaRef]);

  const pick = (emoji: string) => {
    const el = textareaRef.current;
    const result = insertAtCaret(
      value,
      el?.selectionStart ?? value.length,
      el?.selectionEnd ?? value.length,
      emoji,
      max,
    );
    if (!result) {
      setFull(true);
      return;
    }
    setFull(false);
    pushRecent(emoji);
    onChange(result.value);
    setCaret((c) => ({ at: result.caret, n: (c?.n ?? 0) + 1 }));
    setOpen(false);
  };

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <span className="emoji-wrap" ref={wrapper}>
      <button
        ref={button}
        type="button"
        className="btn btn-ghost"
        aria-label="Add an emoji"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setFull(false);
          setOpen((o) => !o);
        }}
      >
        <Icon name="smile" size={20} />
      </button>
      {open && (
        <Suspense fallback={null}>
          <EmojiPicker onPick={pick} onClose={close} />
        </Suspense>
      )}
      {full && (
        <span className="error small emoji-full" role="status">
          No room for that emoji.
        </span>
      )}
    </span>
  );
}
