import { CronValidationError } from "@/domain/errors";

const CRON_FIELD_RANGES = {
  minute: { min: 0, max: 59 },
  hour: { min: 0, max: 23 },
  dayOfMonth: { min: 1, max: 31 },
  month: { min: 1, max: 12 },
  dayOfWeek: { min: 0, max: 6 },
} as const;

const MILLISECONDS_PER_MINUTE = 60_000;
const MILLISECONDS_PER_DAY = 24 * 60 * MILLISECONDS_PER_MINUTE;

/**
 * Default search horizon, in minutes (1500 days).
 *
 * The search skips whole non-matching days and hours, so the loop visits
 * roughly one entry per day in the horizon plus the matching day's hours
 * and minutes — not one entry per minute. Sized for the longest possible
 * gap between two runs of a valid expression (29 February in a non-leap
 * year: a little over four years).
 */
const DEFAULT_SEARCH_MINUTES = 1500 * 24 * 60;

type CronField = keyof typeof CRON_FIELD_RANGES;

interface ParsedCron {
  minute: number[];
  hour: number[];
  dayOfMonth: number[];
  month: number[];
  dayOfWeek: number[];
}

/**
 * A parsed expression ready for matching. Day fields are `undefined` when
 * unrestricted, which is what distinguishes "every day" from a restriction
 * and therefore drives the standard cron day-matching rule below.
 */
interface CronSchedule {
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  months: ReadonlySet<number>;
  daysOfMonth: ReadonlySet<number> | undefined;
  daysOfWeek: ReadonlySet<number> | undefined;
}

function parseCronField(field: string, fieldName: CronField): number[] {
  const { min, max } = CRON_FIELD_RANGES[fieldName];
  const values = new Set<number>();

  if (field === "*") {
    for (let i = min; i <= max; i++) {
      values.add(i);
    }
    return Array.from(values).sort((a, b) => a - b);
  }

  const parts = field.split(",");
  for (const part of parts) {
    if (part.includes("/")) {
      const splitResult = part.split("/");
      const range = splitResult[0];
      const stepStr = splitResult[1];
      if (!range || !stepStr) {
        throw new CronValidationError(`Invalid step format in ${fieldName}: ${part}`);
      }
      const step = parseInt(stepStr, 10);
      if (isNaN(step) || step <= 0) {
        throw new CronValidationError(`Invalid step value in ${fieldName}: ${stepStr}`);
      }

      let rangeMin: number = min;
      let rangeMax: number = max;
      if (range !== "*") {
        if (range.includes("-")) {
          const rangeParts = range.split("-");
          const rMin = parseInt(rangeParts[0] || "", 10);
          const rMax = parseInt(rangeParts[1] || "", 10);
          if (isNaN(rMin) || isNaN(rMax)) {
            throw new CronValidationError(`Invalid range in ${fieldName}: ${part}`);
          }
          rangeMin = rMin;
          rangeMax = rMax;
        } else {
          const single = parseInt(range, 10);
          if (isNaN(single)) {
            throw new CronValidationError(`Invalid value in ${fieldName}: ${range}`);
          }
          rangeMin = single;
          rangeMax = single;
        }
      }

      for (let i = rangeMin; i <= rangeMax; i += step) {
        if (i >= min && i <= max) {
          values.add(i);
        }
      }
    } else if (part.includes("-")) {
      const rangeParts = part.split("-");
      const rMin = parseInt(rangeParts[0] || "", 10);
      const rMax = parseInt(rangeParts[1] || "", 10);
      if (isNaN(rMin) || isNaN(rMax)) {
        throw new CronValidationError(`Invalid range in ${fieldName}: ${part}`);
      }
      for (let i = rMin; i <= rMax; i++) {
        if (i >= min && i <= max) {
          values.add(i);
        }
      }
    } else {
      const val = parseInt(part, 10);
      if (isNaN(val)) {
        throw new CronValidationError(`Invalid value in ${fieldName}: ${val}`);
      }
      if (val < min || val > max) {
        throw new CronValidationError(
          `Value out of range in ${fieldName}: ${val} (valid: ${min}-${max})`,
        );
      }
      values.add(val);
    }
  }

  return Array.from(values).sort((a, b) => a - b);
}

function isRestricted(values: number[], fieldName: CronField): boolean {
  const { min, max } = CRON_FIELD_RANGES[fieldName];
  return values.length !== max - min + 1;
}

function toSchedule(cron: ParsedCron): CronSchedule {
  return {
    minutes: new Set(cron.minute),
    hours: new Set(cron.hour),
    months: new Set(cron.month),
    daysOfMonth: isRestricted(cron.dayOfMonth, "dayOfMonth") ? new Set(cron.dayOfMonth) : undefined,
    daysOfWeek: isRestricted(cron.dayOfWeek, "dayOfWeek") ? new Set(cron.dayOfWeek) : undefined,
  };
}

export function parseCronExpression(expression: string): ParsedCron {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new CronValidationError(
      `Cron expression must have exactly 5 fields (got ${fields.length}): ${expression}`,
    );
  }

  const minute = fields[0];
  const hour = fields[1];
  const dayOfMonth = fields[2];
  const month = fields[3];
  const dayOfWeek = fields[4];

  if (!minute || !hour || !dayOfMonth || !month || !dayOfWeek) {
    throw new CronValidationError(`Cron expression must have exactly 5 fields: ${expression}`);
  }

  return {
    minute: parseCronField(minute, "minute"),
    hour: parseCronField(hour, "hour"),
    dayOfMonth: parseCronField(dayOfMonth, "dayOfMonth"),
    month: parseCronField(month, "month"),
    dayOfWeek: parseCronField(dayOfWeek, "dayOfWeek"),
  };
}

export function validateCronExpression(expression: string): { valid: boolean; error?: string } {
  try {
    parseCronExpression(expression);
    return { valid: true };
  } catch (error) {
    if (error instanceof CronValidationError) {
      return { valid: false, error: error.message };
    }
    return { valid: false, error: "Invalid cron expression" };
  }
}

/**
 * Standard cron day matching: when both day fields are restricted, a day
 * matches if **either** matches ("the 1st, or any Monday"). When only one is
 * restricted, only that one applies; an unrestricted field matches every day.
 */
function dayCanMatch(date: Date, schedule: CronSchedule): boolean {
  if (!schedule.months.has(date.getUTCMonth() + 1)) return false;

  const dayOfMonth = date.getUTCDate();
  const dayOfWeek = date.getUTCDay();
  const domMatches = schedule.daysOfMonth?.has(dayOfMonth) ?? true;
  const dowMatches = schedule.daysOfWeek?.has(dayOfWeek) ?? true;

  if (schedule.daysOfMonth !== undefined && schedule.daysOfWeek !== undefined) {
    return domMatches || dowMatches;
  }
  return domMatches && dowMatches;
}

function nextDayStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
}

function nextHourStart(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours() + 1),
  );
}

/**
 * Finds the first minute at or after `from` that matches `schedule`.
 *
 * Days that cannot match are skipped whole and hours inside a matching day
 * are skipped when the hour itself cannot match, so the loop count stays
 * proportional to the days in the horizon instead of the minutes. That is
 * what lets weekly, monthly, yearly and leap-day cadences resolve instead
 * of exhausting the budget and returning `null`.
 */
function findNextMatchingMinute(
  schedule: CronSchedule,
  from: Date,
  searchMinutes: number,
): Date | null {
  const deadline = from.getTime() + searchMinutes * MILLISECONDS_PER_MINUTE;
  let current = new Date(from.getTime());

  while (current.getTime() <= deadline) {
    if (!dayCanMatch(current, schedule)) {
      current = nextDayStart(current);
      continue;
    }
    if (!schedule.hours.has(current.getUTCHours())) {
      current = nextHourStart(current);
      continue;
    }
    if (schedule.minutes.has(current.getUTCMinutes())) {
      return new Date(current);
    }
    current = new Date(current.getTime() + MILLISECONDS_PER_MINUTE);
  }

  return null;
}

/**
 * Re-expresses an instant as that zone's wall clock, read as UTC. The cron
 * fields are then matched against these wall-clock values, which is why the
 * rest of the search can work in UTC arithmetic.
 *
 * An unknown zone falls back to UTC with a warning, matching the documented
 * DST policy (S3.2). The input is never mutated.
 */
function toWallClockInZone(date: Date, timeZone: string): Date {
  if (timeZone === "UTC") {
    return new Date(date.getTime());
  }

  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    const parts = formatter.formatToParts(date);
    const read = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || "0", 10);

    return new Date(
      Date.UTC(read("year"), read("month") - 1, read("day"), read("hour"), read("minute")),
    );
  } catch {
    console.warn(`[cron] Invalid timezone "${timeZone}", falling back to UTC`);
    return new Date(date.getTime());
  }
}

export function getNextRunTime(
  cronExpression: string,
  after: Date,
  timeZone: string = "UTC",
  searchMinutes: number = DEFAULT_SEARCH_MINUTES,
): Date | null {
  const schedule = toSchedule(parseCronExpression(cronExpression));

  const tz = timeZone || "UTC";
  const current = toWallClockInZone(after, tz);

  current.setUTCSeconds(0, 0);
  const from = new Date(current.getTime() + MILLISECONDS_PER_MINUTE);

  return findNextMatchingMinute(schedule, from, searchMinutes);
}

/**
 * The wall clock of `instantMs` in `timeZone`, expressed as UTC milliseconds.
 * Used to measure the zone offset at a given instant.
 */
function zoneWallClockMs(instantMs: number, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = formatter.formatToParts(new Date(instantMs));
  const read = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || "0", 10);

  return Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    read("hour"),
    read("minute"),
    read("second"),
  );
}

/**
 * Converts a wall clock (UTC fields read as the zone's local time) back to the
 * instant it denotes. Two offsets are probed a day either side of the wall
 * clock, which covers a daylight-saving transition:
 *
 * - a normal time has exactly one matching instant;
 * - an overlapping time (clocks fall back) has two — the **first** is used;
 * - a skipped time (clocks spring forward) has none — the instant is shifted
 *   forward past the transition, so `02:30` becomes `03:30` local.
 */
function wallClockToInstant(wallClock: Date, timeZone: string): Date {
  const target = wallClock.getTime();
  const offsetBefore =
    zoneWallClockMs(target - MILLISECONDS_PER_DAY, timeZone) - (target - MILLISECONDS_PER_DAY);
  const offsetAfter =
    zoneWallClockMs(target + MILLISECONDS_PER_DAY, timeZone) - (target + MILLISECONDS_PER_DAY);

  const candidates = [target - offsetBefore, target - offsetAfter];
  const exact = candidates.filter((candidate) => zoneWallClockMs(candidate, timeZone) === target);
  if (exact.length > 0) {
    return new Date(Math.min(...exact));
  }

  return new Date(target - offsetBefore);
}

/**
 * The next run as a real UTC instant — what belongs in `nextRunAt` and what a
 * cron comparison against "now" needs. `getNextRunTime` returns the matching
 * wall clock instead, which is only the same value in UTC.
 */
export function getNextRunInstant(
  cronExpression: string,
  after: Date,
  timeZone: string = "UTC",
  searchMinutes: number = DEFAULT_SEARCH_MINUTES,
): Date | null {
  const tz = timeZone || "UTC";
  const wallClock = getNextRunTime(cronExpression, after, tz, searchMinutes);
  if (!wallClock) return null;
  if (tz === "UTC") return wallClock;

  try {
    return wallClockToInstant(wallClock, tz);
  } catch {
    console.warn(`[cron] Invalid timezone "${tz}", falling back to UTC`);
    return wallClock;
  }
}

export function getNextRunTimes(
  cronExpression: string,
  after: Date,
  count: number,
  timeZone: string = "UTC",
): Date[] {
  const results: Date[] = [];
  let current = after;

  for (let i = 0; i < count; i++) {
    const next = getNextRunTime(cronExpression, current, timeZone);
    if (!next) break;
    results.push(next);
    current = next;
  }

  return results;
}
