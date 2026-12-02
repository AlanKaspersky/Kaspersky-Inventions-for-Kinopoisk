import type { AnnualStats, GenreStats } from "./collection-analytics.ts";
import type { RatedWork } from "./database/models.ts";
import type { ActivityDay } from "./rating-activity.ts";

export const AGE_LIMITS = [0, 2, 5, 10, 20, Infinity] as const;
export const FILM_MINUTE_LIMITS = [80, 100, 120, 140, 160, Infinity] as const;
export const EVENING_START_HOUR = 18;
export const GENRE_MATRIX_LIMIT = 6;
const MILLISECONDS_PER_DAY = 86_400_000;

export interface RatingAggregate {
    count: number;
    average: number | null;
}

interface ReleaseEra extends RatingAggregate {
    start: number | null;
    lastRelease: number | null;
}

interface PeriodRecord {
    period: string;
    count: number;
}

export interface CollectionRecords {
    day: PeriodRecord | null;
    month: PeriodRecord | null;
    year: { year: number; count: number } | null;
    longestPause: number | null;
    oldestFilm: { kinopoiskId: number; year: number; title: string } | null;
}

export interface CollectionDetails {
    eras: ReleaseEra[];
    matrix: { genres: string[]; cells: RatingAggregate[][] };
    hours: number[];
    ages: number[];
    runtime: { totalMinutes: number; groups: RatingAggregate[] };
    records: CollectionRecords;
}

interface Totals {
    count: number;
    sum: number;
}

function addScore(totals: Totals, score: number): void {
    totals.count++;
    totals.sum += score;
}

function aggregate({ count, sum }: Totals): RatingAggregate {
    return { count, average: count ? sum / count : null };
}

function validYear(value: number | null | undefined): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 9999;
}

function releaseYear({ work, metadata }: RatedWork): number | null {
    if (validYear(work.year)) return work.year;
    return metadata?.status === "success" && validYear(metadata.year) ? metadata.year : null;
}

function filmMinutes({ work, metadata }: RatedWork): number {
    const duration = metadata?.status === "success" ? metadata.duration : null;
    if (duration?.scope === "work" && Number.isSafeInteger(duration.minutes) && duration.minutes > 0) return duration.minutes;
    const fromList = work.listFacts?.durationMinutes ?? 0;
    return Number.isSafeInteger(fromList) && fromList > 0 ? fromList : 0;
}

function genreMatrix(genres: readonly GenreStats[], scores: ReadonlyMap<number, number>): CollectionDetails["matrix"] {
    const selected = [...genres].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ru-RU")).slice(0, GENRE_MATRIX_LIMIT);
    const memberships = selected.map(({ workIds }) => new Set(workIds));
    return {
        genres: selected.map(({ name }) => name),
        cells: selected.map(({ workIds, count, average }, row) => memberships.map((membership, column) => {
            if (row === column) return { count, average };
            const totals = { count: 0, sum: 0 };
            for (const id of workIds) {
                const score = scores.get(id);
                if (score !== undefined && membership.has(id)) addScore(totals, score);
            }
            return aggregate(totals);
        })),
    };
}

function summarizeActivity(
    activity: readonly ActivityDay[], releaseYears: ReadonlyMap<number, number>, annual: readonly AnnualStats[],
): Pick<CollectionDetails, "hours" | "ages"> & Omit<CollectionRecords, "oldestFilm"> {
    const hours = Array.from({ length: 24 }, () => 0);
    const ages: number[] = AGE_LIMITS.map(() => 0);
    const months = new Map<string, number>();
    let day: PeriodRecord | null = null;
    let month: PeriodRecord | null = null;
    let year: CollectionRecords["year"] = null;
    let longestPause: number | null = null;
    let previousDay: number | undefined;
    for (const { date, ratings } of activity) {
        // Compare calendar dates without converting the recorded local rating times.
        const calendarDay = Date.parse(date);
        if (previousDay !== undefined) {
            const gap = (calendarDay - previousDay) / MILLISECONDS_PER_DAY - 1;
            longestPause = Math.max(longestPause ?? 0, gap);
        }
        previousDay = calendarDay;
        if (day === null || ratings.length > day.count) day = { period: date, count: ratings.length };
        const monthKey = date.slice(0, 7);
        months.set(monthKey, (months.get(monthKey) ?? 0) + ratings.length);
        const ratingYear = Number(date.slice(0, 4));
        for (const { time, kinopoiskId } of ratings) {
            const hour = Number(time.slice(0, 2));
            hours[hour] = (hours[hour] ?? 0) + 1;
            const released = releaseYears.get(kinopoiskId);
            if (released === undefined || released > ratingYear) continue;
            const index = AGE_LIMITS.findIndex((limit) => ratingYear - released <= limit);
            ages[index] = (ages[index] ?? 0) + 1;
        }
    }
    for (const [period, count] of months) if (month === null || count > month.count) month = { period, count };
    for (const item of annual) if (year === null || item.count > year.count) year = { year: item.year, count: item.count };
    return { hours, ages, day, month, year, longestPause };
}

export function summarizeCollectionDetails(
    entries: readonly RatedWork[], activity: readonly ActivityDay[], genres: readonly GenreStats[], annual: readonly AnnualStats[],
): CollectionDetails {
    const releaseYears = new Map<number, number>();
    const scores = new Map<number, number>();
    const eras = new Map<number | null, Totals & { lastRelease: number | null }>();
    for (const start of [null, 1990, 2000, 2010, 2020]) eras.set(start, { count: 0, sum: 0, lastRelease: null });
    const runtimes = FILM_MINUTE_LIMITS.map(() => ({ count: 0, sum: 0 }));
    let totalMinutes = 0;
    let oldestFilm: CollectionRecords["oldestFilm"] = null;
    for (const entry of entries) {
        const { work, rating } = entry;
        const { kinopoiskId, title } = work;
        const score = rating.userRating;
        scores.set(kinopoiskId, score);
        const year = releaseYear(entry);
        if (year !== null) {
            releaseYears.set(kinopoiskId, year);
            const start = year < 1990 ? null : Math.floor(year / 10) * 10;
            const era = eras.get(start) ?? { count: 0, sum: 0, lastRelease: null };
            addScore(era, score);
            era.lastRelease = Math.max(era.lastRelease ?? year, year);
            eras.set(start, era);
        }
        if (work.type !== "film") continue;
        if (year !== null && (!oldestFilm || year < oldestFilm.year || (year === oldestFilm.year && kinopoiskId < oldestFilm.kinopoiskId))) {
            oldestFilm = { kinopoiskId, year, title };
        }
        const minutes = filmMinutes(entry);
        if (!minutes) continue;
        totalMinutes += minutes;
        const group = runtimes[FILM_MINUTE_LIMITS.findIndex((limit) => minutes <= limit)];
        if (group) addScore(group, score);
    }
    const { hours, ages, ...records } = summarizeActivity(activity, releaseYears, annual);
    return {
        eras: [...eras].sort(([a], [b]) => (a ?? 0) - (b ?? 0)).map(([start, totals]) => ({
            start, lastRelease: totals.lastRelease, ...aggregate(totals),
        })),
        matrix: genreMatrix(genres, scores), hours, ages,
        runtime: { totalMinutes, groups: runtimes.map(aggregate) }, records: { ...records, oldestFilm },
    };
}
