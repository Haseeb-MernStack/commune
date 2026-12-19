import { useEffect, useRef } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { BillingDTO, CheckoutResponse, InsightsDTO, SelfUser } from "@commune/shared";
import { api } from "../lib/api";
import { useAuth } from "../store/auth";

/**
 * Billing state. With `waitForActivation` (right after returning from checkout) it re-checks
 * every 2 seconds until Plus is active, because the payment webhook arrives a moment later.
 */
export const ACTIVATION_WAIT_MS = 60_000;

export function useBilling(waitForActivation = false) {
  const { user, setUser } = useAuth();
  const started = useRef(Date.now());
  const query = useQuery({
    queryKey: ["billing"],
    queryFn: ({ signal }) => api<BillingDTO>("/billing", { signal }),
    // Check every 2s for up to a minute after paying; the webhook normally lands within seconds.
    refetchInterval: (q) =>
      waitForActivation && !q.state.data?.plus && Date.now() - started.current < ACTIVATION_WAIT_MS
        ? 2000
        : false,
    // A returning customer should see their real plan, not a copy from before they paid.
    staleTime: 0,
  });

  // Keep the logged-in user (and so every badge and limit in the UI) in step with the server.
  const plus = query.data?.plus;
  useEffect(() => {
    if (plus === undefined || !user || user.plus === plus) return;
    void api<SelfUser>("/users/me")
      .then(setUser)
      .catch(() => undefined);
  }, [plus, user, setUser]);

  return query;
}

/** Sends the browser to a hosted page (checkout or customer portal) returned by the API. */
const goTo = ({ url }: CheckoutResponse) => {
  window.location.assign(url);
};

export function useUpgrade() {
  return useMutation({
    mutationFn: () => api<CheckoutResponse>("/billing/checkout", { method: "POST" }),
    onSuccess: goTo,
  });
}

export function useBillingPortal() {
  return useMutation({
    mutationFn: () => api<CheckoutResponse>("/billing/portal", { method: "POST" }),
    onSuccess: goTo,
  });
}

export function useInsights(enabled: boolean) {
  return useQuery({
    queryKey: ["insights"],
    queryFn: ({ signal }) => api<InsightsDTO>("/insights", { signal }),
    enabled,
    staleTime: 60_000,
  });
}

/** Records that the current user opened a post (once per day on the server side). */
export function useTrackView(postId: string) {
  useEffect(() => {
    if (!postId) return;
    void api(`/posts/${postId}/view`, { method: "POST" }).catch(() => undefined);
  }, [postId]);
}
