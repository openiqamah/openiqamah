// Open Iqamah: read and validate masjid iqamah feeds. See https://openiqamah.org and SPEC.md.
// This entry point runs in browsers and in Node. Fetching from the network, for Node, is in 'openiqamah/fetch'.

export { checkFeed, DRAFTS, MAX_BYTES, plainText, SCHEMAS } from './check.js';
export type { CheckOptions } from './check.js';
export { congregationsOn, jumuahOn, nextCongregation, oldestVersion } from './schedule.js';
export type { JumuahStatus, Occurrence } from './schedule.js';
export { addDays, dateIn, isRealDate, minutes, resolveTime, weekday } from './time.js';
export { JsonError, MAX_DEPTH, decodeUtf8, parseIJson } from './json.js';
export { fromSalahApi, parseCsv } from './salahapi.js';
export type { DateFormat, SalahApiOptions, SalahApiResult } from './salahapi.js';
export { TIMEZONES, TZDB_VERSION } from './generated/timezones.js';
export { PRAYERS } from './types.js';
export type * from './types.js';
