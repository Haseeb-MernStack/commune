import { useState } from "react";
import type { KeyboardEvent } from "react";

/**
 * Whether Caps Lock is on while typing in a field, for a "Caps Lock is on" hint under passwords.
 * The state is only known after a key is pressed in the field, and is forgotten on blur so the
 * hint shows only in the field being typed in.
 */
export function useCapsLock() {
  const [capsLock, setCapsLock] = useState(false);
  const read = (e: KeyboardEvent<HTMLInputElement>) =>
    setCapsLock(Boolean(e.getModifierState?.("CapsLock")));
  return {
    capsLock,
    capsLockHandlers: { onKeyDown: read, onKeyUp: read },
    clearCapsLock: () => setCapsLock(false),
  };
}
