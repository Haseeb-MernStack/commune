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

const dateFormats = new Map<string, Intl.DateTimeFormat>();
const optionKeys = new WeakMap<Intl.DateTimeFormatOptions, string>();

// Building an Intl.DateTimeFormat is slow and a feed formats many dates, so each locale and
// set of options gets one, made on first use. The key of an options object is kept too, so a
// module-level options constant is turned into a string only once.
function dateFormat(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  let optionsKey = optionKeys.get(options);
  if (optionsKey === undefined) {
    optionsKey = JSON.stringify(options);
    optionKeys.set(options, optionsKey);
  }
  const key = `${locale ?? ""}|${optionsKey}`;
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    dateFormats.set(key, format);
  }
  return format;
}

/** What `toLocaleString()` shows when it is given no options. */
const DATE_TIME: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
};

function toDate(value: string | number | Date): Date | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The same text as `new Date(value).toLocaleString(locale, options)`, with a shared formatter.
 * A value that is not a date gives "Invalid Date", as `toLocaleString` does.
 */
export function formatDateTime(
  value: string | number | Date,
  locale?: string,
  options: Intl.DateTimeFormatOptions = DATE_TIME,
): string {
  const date = toDate(value);
  return date ? dateFormat(locale, options).format(date) : "Invalid Date";
}

const DATE_STYLES: Record<
  NonNullable<Intl.DateTimeFormatOptions["dateStyle"]>,
  Intl.DateTimeFormatOptions
> = {
  full: { dateStyle: "full" },
  long: { dateStyle: "long" },
  medium: { dateStyle: "medium" },
  short: { dateStyle: "short" },
};

/**
 * The same text as `new Date(value).toLocaleDateString(locale, ...)`: a `dateStyle` such as "medium",
 * or options such as `{ month: "long", year: "numeric" }`.
 */
export function formatDate(
  value: string | number | Date,
  style:
    | NonNullable<Intl.DateTimeFormatOptions["dateStyle"]>
    | Intl.DateTimeFormatOptions = "medium",
  locale?: string,
): string {
  const date = toDate(value);
  if (!date) return "Invalid Date";
  return dateFormat(locale, typeof style === "string" ? DATE_STYLES[style] : style).format(date);
}

const priceFormats = new Map<string, Intl.NumberFormat>();

/** A price in cents as "$4.99", with one formatter per currency. */
export function formatCurrency(cents: number, currency = "USD"): string {
  let format = priceFormats.get(currency);
  if (!format) {
    format = new Intl.NumberFormat("en-US", { style: "currency", currency });
    priceFormats.set(currency, format);
  }
  return format.format(cents / 100);
}
