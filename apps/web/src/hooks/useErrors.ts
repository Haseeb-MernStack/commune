import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ErrorEventDTO, SlowInteractionDTO } from "@commune/shared";
import { api } from "../lib/api";

export function useErrorEvents(enabled: boolean) {
  return useQuery({
    queryKey: ["admin-errors"],
    queryFn: ({ signal }) => api<ErrorEventDTO[]>("/admin/errors", { signal }),
    enabled,
    refetchInterval: 60_000,
  });
}

export function useResolveError() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/admin/errors/${id}/resolve`, { method: "POST" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin-errors"] }),
  });
}

export function useSlowInteractions(enabled: boolean) {
  return useQuery({
    queryKey: ["admin-slow-interactions"],
    queryFn: ({ signal }) => api<SlowInteractionDTO[]>("/admin/slow-interactions", { signal }),
    enabled,
    staleTime: 5 * 60_000,
  });
}
