import { SEARCH_SINCE, type SearchSince } from "@commune/shared";

/** The post search filters, as the person set them. */
export interface SearchFilters {
  since: SearchSince | undefined;
  hasImage: boolean;
  following: boolean;
}

export const NO_FILTERS: SearchFilters = { since: undefined, hasImage: false, following: false };

/** URL values. The first of each list is the default and is left out of the URL. */
export const SINCE_VALUES = ["any", ...SEARCH_SINCE] as const;
export const MEDIA_VALUES = ["any", "image"] as const;
export const FROM_VALUES = ["anyone", "following"] as const;

export const SINCE_LABELS: Record<(typeof SINCE_VALUES)[number], string> = {
  any: "Any time",
  day: "Past day",
  week: "Past week",
  month: "Past month",
  year: "Past year",
};

/** Query parameters for the API: only the filters that are on. */
export function filterParams(f: SearchFilters): Record<string, string | undefined> {
  return {
    since: f.since,
    hasImage: f.hasImage ? "true" : undefined,
    following: f.following ? "true" : undefined,
  };
}

export function activeFilterCount(f: SearchFilters): number {
  return Number(Boolean(f.since)) + Number(f.hasImage) + Number(f.following);
}
