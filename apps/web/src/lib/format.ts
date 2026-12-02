const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const exact = new Intl.NumberFormat("en");

/** Short form of a count: 999 stays "999", 1000 becomes "1K", 1534 becomes "1.5K", 2100000 becomes "2.1M". */
export function formatCount(n: number): string {
  return compact.format(n);
}

/** The full number with thousands separators ("1,534"), for tooltips and screen readers. */
export function formatExactCount(n: number): string {
  return exact.format(n);
}
