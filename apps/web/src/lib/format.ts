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

type DateOptions = Readonly<Intl.DateTimeFormatOptions>;

const dateFormats = new Map<string, Intl.DateTimeFormat>();

// Building an Intl.DateTimeFormat is slow and a feed formats many dates, so each locale and
// set of options gets one, made on first use. The key is read from the options on every call,
// so an options object that changes later gets a formatter for what it says now.
function dateFormat(
  locale: string | undefined,
  options: DateOptions,
  optionsKey = JSON.stringify(options),
): Intl.DateTimeFormat {
  const key = `${locale ?? ""}|${optionsKey}`;
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    dateFormats.set(key, format);
  }
  return format;
}

const DATE_FIELDS = ["weekday", "year", "month", "day"] as const;
const TIME_FIELDS = ["dayPeriod", "hour", "minute", "second", "fractionalSecondDigits"] as const;
const NUMERIC_DATE = { year: "numeric", month: "numeric", day: "numeric" } as const;
const NUMERIC_TIME = { hour: "numeric", minute: "numeric", second: "numeric" } as const;

function names(options: DateOptions, fields: readonly (keyof Intl.DateTimeFormatOptions)[]) {
  return fields.some((field) => options[field] !== undefined);
}

/**
 * The options `toLocaleString` and `toLocaleDateString` really use. A bare `Intl.DateTimeFormat`
 * shows only the date when no field is named, while `toLocaleString` adds the date and time and
 * `toLocaleDateString` the date, so `{}` or `{ timeZone: "UTC" }` gets the same fields here.
 */
function withDefaults(options: DateOptions, dateOnly: boolean): DateOptions {
  if (options.dateStyle !== undefined || options.timeStyle !== undefined) return options;
  if (names(options, DATE_FIELDS)) return options;
  if (dateOnly) return { ...NUMERIC_DATE, ...options };
  if (names(options, TIME_FIELDS)) return options;
  return { ...NUMERIC_DATE, ...NUMERIC_TIME, ...options };
}

const DATE_TIME: DateOptions = { ...NUMERIC_DATE, ...NUMERIC_TIME };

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
  options?: DateOptions,
): string {
  const date = toDate(value);
  if (!date) return "Invalid Date";
  // Without options (a tooltip on every post) the key is fixed, so nothing is serialized per call.
  const format = options
    ? dateFormat(locale, withDefaults(options, false))
    : dateFormat(locale, DATE_TIME, "toLocaleString");
  return format.format(date);
}

/**
 * The same text as `new Date(value).toLocaleDateString(locale, ...)`: a `dateStyle` such as "medium",
 * or options such as `{ month: "long", year: "numeric" }`.
 */
export function formatDate(
  value: string | number | Date,
  style: NonNullable<Intl.DateTimeFormatOptions["dateStyle"]> | DateOptions = "medium",
  locale?: string,
): string {
  const date = toDate(value);
  if (!date) return "Invalid Date";
  const options = typeof style === "string" ? { dateStyle: style } : withDefaults(style, true);
  return dateFormat(locale, options).format(date);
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
