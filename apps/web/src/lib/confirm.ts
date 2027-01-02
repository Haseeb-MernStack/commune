import { useSyncExternalStore } from "react";

/** What a confirmation asks. Say what happens and to whom; `danger` for irreversible actions. */
export interface ConfirmOptions {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  /** An extra choice shown as a checkbox, such as "Also delete all of their posts". */
  checkbox?: { label: string; defaultChecked?: boolean };
}

export interface ConfirmAnswer {
  confirmed: boolean;
  checked: boolean;
}

export interface ConfirmRequest {
  id: number;
  options: ConfirmOptions;
  /** The element that had focus when the question was asked, focused again afterwards. */
  opener: HTMLElement | null;
  resolve: (answer: ConfirmAnswer) => void;
}

/**
 * Pending questions, oldest first. The dialog shows the first one; a second question asked
 * while one is open waits its turn, so two never overlap or answer each other.
 */
let queue: ConfirmRequest[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * Asks for confirmation in the app's own dialog. Resolves `true` for Confirm and `false` for
 * Cancel, Escape or a click outside. With a `checkbox`, resolves both answers.
 */
export function confirm(
  options: ConfirmOptions & { checkbox: NonNullable<ConfirmOptions["checkbox"]> },
): Promise<ConfirmAnswer>;
export function confirm(options: Omit<ConfirmOptions, "checkbox">): Promise<boolean>;
export function confirm(options: ConfirmOptions): Promise<boolean | ConfirmAnswer> {
  return new Promise((resolve) => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    queue = [
      ...queue,
      {
        id: nextId++,
        options,
        opener,
        resolve: (answer) => resolve(options.checkbox ? answer : answer.confirmed),
      },
    ];
    emit();
  });
}

/** Answers the question on screen and moves on to the next one, if any. */
export function answerConfirm(id: number, answer: ConfirmAnswer): void {
  const request = queue.find((r) => r.id === id);
  if (!request) return;
  queue = queue.filter((r) => r.id !== id);
  emit();
  request.resolve(answer);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The question the dialog should show now, or null. */
export function useCurrentConfirm(): ConfirmRequest | null {
  return useSyncExternalStore(
    subscribe,
    () => queue[0] ?? null,
    () => null,
  );
}
