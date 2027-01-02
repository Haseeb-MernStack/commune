import { useNow } from "../lib/clock";
import { timeAgo } from "../lib/time";

const EXACT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The exact local date and time, or nothing for a value that is not a date. */
export function exactTime(value: string): string | undefined {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : EXACT.format(date);
}

/**
 * "5m", kept up to date while the page is open, as a `<time>` element: `dateTime` holds the
 * machine-readable value and `title` the exact local date and time, shown on hover.
 */
export default function RelativeTime({
  value,
  suffix = "",
  className,
}: {
  value: string;
  /** Text after the relative time, such as " ago". */
  suffix?: string;
  className?: string;
}) {
  const now = useNow();
  return (
    <time dateTime={value} title={exactTime(value)} className={className}>
      {timeAgo(value, now)}
      {suffix}
    </time>
  );
}
