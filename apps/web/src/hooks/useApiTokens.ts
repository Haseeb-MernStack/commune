import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiTokenDTO, CreateApiTokenInput, CreatedApiTokenDTO } from "@commune/shared";
import { api } from "../lib/api";
import { queryKeys } from "../lib/queryKeys";

/** The signed-in person's working personal access tokens. */
export function useApiTokens() {
  return useQuery({
    queryKey: queryKeys.apiTokens(),
    queryFn: ({ signal }) => api<{ items: ApiTokenDTO[] }>("/users/me/tokens", { signal }),
    select: (data) => data.items,
    // Last-used times change outside this page, and nothing here should look stale.
    staleTime: 0,
  });
}

/** The answer holds the secret. It is kept by the component only, never put in the query cache. */
export function useCreateApiToken() {
  const qc = useQueryClient();
  return useMutation({
    meta: { failureTitle: "Could not create the token" },
    mutationFn: (input: CreateApiTokenInput) =>
      api<CreatedApiTokenDTO>("/users/me/tokens", { method: "POST", body: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.apiTokens() });
      // A new line appears in the security activity list.
      void qc.invalidateQueries({ queryKey: queryKeys.securityEvents() });
    },
  });
}

export function useRevokeApiToken() {
  const qc = useQueryClient();
  return useMutation({
    meta: { failureTitle: "Could not revoke the token" },
    mutationFn: (id: string) =>
      api<void>(`/users/me/tokens/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.apiTokens() });
      void qc.invalidateQueries({ queryKey: queryKeys.securityEvents() });
    },
  });
}
