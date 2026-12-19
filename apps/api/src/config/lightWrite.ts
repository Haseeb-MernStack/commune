/**
 * Write options for data that is harmless to lose. The cluster default (`w: majority` on Atlas)
 * makes a write wait until most replica set members have it. With `w: 1` the primary confirms
 * as soon as it has the write, which is faster, but the write can be lost if the primary fails
 * over right then.
 *
 * Use it only for the writes listed in docs/DATABASE.md ("Writes that may be lost"). Money,
 * accounts, posts and everything a person would notice missing stay on the default.
 *
 * The result is typed by what it is passed to, so it fits any model write that takes options.
 */
export function lightWrite<T = never>(): T {
  return { writeConcern: { w: 1 } } as unknown as T;
}
