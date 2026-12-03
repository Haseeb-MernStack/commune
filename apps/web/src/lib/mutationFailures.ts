import { MutationCache, type Mutation, type QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";
import { dismissToast, isToastShown, showToast } from "./toast";

/**
 * Per-mutation wording for the shared failure banner. A hook sets `meta: { failureTitle }` to get
 * a banner with Retry when the action fails; `silent: true` opts out for errors the screen
 * already explains. Mutations without a `failureTitle` show nothing, as before.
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

/** Statuses the screen already handles: validation messages and the sign-in flow. */
const EXPLAINED_STATUSES = new Set([400, 401, 422]);

/** The failure banner currently shown for each action, so one action never stacks banners. */
const shownByTitle = new Map<string, number>();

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
  if (error instanceof ApiError && EXPLAINED_STATUSES.has(error.status)) return;

  const previous = shownByTitle.get(title);
  if (previous !== undefined && isToastShown(previous)) dismissToast(previous);

  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const rateLimited = error instanceof ApiError && error.status === 429;
  const id = showToast({
    title,
    body: offline ? OFFLINE_BODY : rateLimited ? RATE_LIMITED_BODY : GENERIC_BODY,
    ...(offline
      ? {}
      : { action: { label: "Retry", onClick: () => retry(client, mutation, variables) } }),
  });
  shownByTitle.set(title, id);
}

/** The app's mutation cache: every failed action with a `failureTitle` gets the shared banner. */
export function createMutationCache(getClient: () => QueryClient): MutationCache {
  return new MutationCache({
    onError: (error, variables, _context, mutation) =>
      reportMutationFailure(getClient(), error, variables, mutation),
  });
}
