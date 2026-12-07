/** A time, `HH:MM`. In maghrib, isha and special times, `HH` may be 24 to 29: after midnight (SPEC §3.4). */
export type Time = string;
/** A date, `YYYY-MM-DD`. */
export type DateString = string;
/** Fields whose names start with `x-`: extensions, which a consumer ignores if it doesn't understand them. */
export type Extensions = { [name: `x-${string}`]: unknown };

export interface Congregation extends Extensions {
  iqamah: Time;
  location?: string;
  note?: string;
}

export interface Prayer extends Extensions {
  adhan?: Time;
  /** `null`: no congregation for this prayer on this date. */
  iqamah: Time | null;
  additional?: Congregation[];
}

export type PrayerName = 'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';
export const PRAYERS: readonly PrayerName[] = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

export interface Day extends Extensions {
  date: DateString;
  sunrise?: Time;
  fajr?: Prayer;
  dhuhr?: Prayer;
  asr?: Prayer;
  maghrib?: Prayer;
  isha?: Prayer;
  note?: string;
}

export interface Jumuah extends Extensions {
  /** Without a date, the entry is the regular weekly schedule. */
  date?: DateString;
  /** `null`: no Jumu'ah on `date`. */
  khutbah: Time | null;
  iqamah?: Time;
  khateeb?: string;
  language?: string;
  location?: string;
  note?: string;
}

export interface Special extends Extensions {
  date: DateString;
  name: string;
  times: Time[];
  location?: string;
  note?: string;
}

export interface Masjid extends Extensions {
  name: string;
  timezone: string;
  website?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
}

export interface Calculation extends Extensions {
  method?: string;
  asr?: 'standard' | 'hanafi';
}

export interface Feed extends Extensions {
  openiqamah: string;
  masjid: Masjid;
  updatedAt: string;
  days: Day[];
  jumuah?: Jumuah[];
  special?: Special[];
  calculation?: Calculation;
}

/** A rule broken by a document. `rule` is an ID from SPEC Appendix A; `path` a JSON Pointer into the document. */
export interface Problem {
  rule: string;
  path: string;
  message: string;
}

export interface CheckResult {
  /** True when the document can be used: it was not rejected. Items in `dropped` are still not to be used. */
  accepted: boolean;
  /** The `openiqamah` version the document declares, when it could be read. */
  version?: string;
  /** Why the document was rejected: the first check that failed (SPEC §4.3). */
  rejected?: Problem;
  /** Every schema error, when the schema rejected the document. */
  schemaErrors: Problem[];
  /** Items not to show. Paths point into the document as it was given. */
  dropped: Problem[];
  warnings: Problem[];
  /** The document, without the dropped items. Present when accepted. */
  feed?: Feed;
  /** Fridays the feed both cancels and schedules: show nothing for them, not the regular schedule. */
  unknownJumuahDates: DateString[];
}

/** A JSON Schema validator compiled by ajv. */
export interface SchemaError {
  instancePath: string;
  keyword: string;
  message?: string;
  params: Record<string, unknown>;
}
export type SchemaValidator = ((data: unknown) => boolean) & { errors?: SchemaError[] | null };
