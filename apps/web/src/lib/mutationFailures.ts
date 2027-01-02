import { MutationCache, type Mutation, type QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";
import { dismissToast, isToastShown, showToast } from "./toast";

/**
 * Per-mutation wording for the shared failure banner. A hook sets `meta: { failureTitle }` to get
 * a banner whenever the action fails; `silent: true` opts out for a form that explains its own
 * errors on screen. Mutations without a `failureTitle` show nothing, as before.
 */
export interface MutationFailureMeta extends Record<string, unknown> {
  failureTitle?: string;
  silent?: boolean;
}

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: MutationFailureMeta;
  }
}

const GENERIC_BODY = "Check your connection and try again.";
const OFFLINE_BODY = "You are offline. We will not be able to do that until you reconnect.";
const RATE_LIMITED_BODY = "Slow down for a moment, then try again.";
const SIGNED_OUT_BODY = "Your session has ended. Sign in again to do that.";
const REFUSED_BODY = "That could not be done. Reload the page and try again.";

/**
 * Failures that the same request would hit again: no Retry, but still a message. The optimistic
 * change has already been rolled back, so without one nothing would say why it undid itself.
 */
const NOT_RETRYABLE = new Map([
  [400, REFUSED_BODY],
  [401, SIGNED_OUT_BODY],
  [422, REFUSED_BODY],
]);

/**
 * The failure banner currently shown for each action instance (title and variables), so a
 * repeated failure replaces its own banner without hiding another post's Retry.
 */
const shownByAction = new Map<string, number>();

function actionKey(title: string, variables: unknown): string {
  try {
    return `${title}|${JSON.stringify(variables) ?? ""}`;
  } catch {
    return title;
  }
}

/** Runs the same action again, once, with the options the hook gave it. */
function retry(
  client: QueryClient,
  mutation: Mutation<unknown, unknown, unknown>,
  variables: unknown,
) {
  void client
    .getMutationCache()
    .build(client, mutation.options)
    .execute(variables)
    .catch(() => {
      /* A failed retry shows its own banner through the same handler. */
    });
}

/**
 * Shows a short banner when a mutation with a `failureTitle` fails. The body is always our own
 * wording, never the server's text. Offline, it explains why instead of offering Retry.
 */
export function reportMutationFailure(
  client: QueryClient,
  error: unknown,
  variables: unknown,
  mutation: Mutation<unknown, unknown, unknown>,
): void {
  const meta = mutation.options.meta;
  const title = meta?.failureTitle;
  if (!title || meta?.silent) return;

  const key = actionKey(title, variables);
  const previous = shownByAction.get(key);
  if (previous !== undefined && isToastShown(previous)) dismissToast(previous);

  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const status = error instanceof ApiError ? error.status : undefined;
  const notRetryable = status !== undefined ? NOT_RETRYABLE.get(status) : undefined;
  const body = offline
    ? OFFLINE_BODY
    : (notRetryable ?? (status === 429 ? RATE_LIMITED_BODY : GENERIC_BODY));
  const canRetry = !offline && notRetryable === undefined;
  const id = showToast({
    title,
    body,
    ...(canRetry
      ? { action: { label: "Retry", onClick: () => retry(client, mutation, variables) } }
      : {}),
  });
  shownByAction.set(key, id);
}

/** The app's mutation cache: every failed action with a `failureTitle` gets the shared banner. */
export function createMutationCache(getClient: () => QueryClient): MutationCache {
  return new MutationCache({
    onError: (error, variables, _context, mutation) =>
      reportMutationFailure(getClient(), error, variables, mutation),
  });
}
