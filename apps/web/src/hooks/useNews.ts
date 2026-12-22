import { useQuery } from "@tanstack/react-query";
import type { NewsItemDTO, NewsTopic } from "@commune/shared";
import { api } from "../lib/api";
import { queryPolicy } from "../lib/queryKeys";

/** Live headlines. The API caches for 10 minutes, so `queryPolicy.news` matches it. */
export function useNews(topic: NewsTopic = "top") {
  return useQuery({
    queryKey: ["news", topic],
    queryFn: ({ signal }) => api<NewsItemDTO[]>(`/news?topic=${topic}`, { signal }),
    ...queryPolicy.news,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
  });
}
