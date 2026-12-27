import { useMutation, useQuery } from "@tanstack/react-query";
import type { CheckoutResponse, EarningsDTO } from "@commune/shared";
import { api } from "../lib/api";
import { goToBillingPage } from "../lib/billingUrl";
import { formatCurrency } from "../lib/format";

/** Starts a purchase and sends the browser to the payment page. */
export function useCheckout() {
  return useMutation({
    mutationFn: (postId: string) =>
      api<CheckoutResponse>(`/posts/${postId}/checkout`, { method: "POST" }),
    onSuccess: goToBillingPage,
  });
}

export function useEarnings(enabled: boolean) {
  return useQuery({
    queryKey: ["earnings"],
    queryFn: ({ signal }) => api<EarningsDTO>("/users/me/earnings", { signal }),
    enabled,
  });
}

export const formatPrice = formatCurrency;
