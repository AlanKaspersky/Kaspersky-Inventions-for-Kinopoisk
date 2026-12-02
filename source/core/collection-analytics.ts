import type { Person, RatedWork, Work } from "./database/models.ts";
import type { ActivityDay } from "./rating-activity.ts";
import { summarizeCollectionDetails } from "./collection-details.ts";
import type { CollectionDetails } from "./collection-details.ts";
import { labelKey } from "./collection-filter.ts";
import { ratingCorrelations } from "./rating-correlation.ts";
import type { RatingPair } from "./rating-correlation.ts";

export interface ScoredWork extends Pick<Work, "kinopoiskId" | "type" | "title"> {
    score: number;
}

export interface ScoreBucket {
    score: number;
    works: ScoredWork[];
}

interface NamedStats {
    name: string;
    count: number;
    average: number;
}

export interface GenreStats extends NamedStats {
    workIds: number[];
}

export interface CountryStats extends NamedStats {
    high: number;
}

export interface PersonStats extends NamedStats {
    kinopoiskPersonId: number | null;
}

export interface AnnualStats {
    year: number;
    count: number;
    average: number;
    cumulative: number;
}

export interface AudienceDifference extends ScoredWork {
    audience: number;
    delta: number;
}

export interface AudienceStats {
    count: number;
    personalAverage: number;
    audienceAverage: number;
    difference: number;
    above: number;
    equal: number;
    below: number;
    extremes: AudienceDifference[];
    pearson: number | null;
    spearman: number | null;
}

export interface CollectionAnalytics {
    scores: ScoreBucket[];
    median: number | null;
    genres: GenreStats[];
    countries: CountryStats[];
    countryCoverage: number;
    annual: AnnualStats[];
    audience: AudienceStats | null;
    directors: PersonStats[];
    actors: PersonStats[];
    details: CollectionDetails;
}

function scoreAt(scores: readonly ScoreBucket[], rank: number): number {
    for (const { score, works } of scores) {
        if (rank < works.length) return score;
        rank -= works.length;
    }
    throw new RangeError("Rating rank exceeds the collection size");
}

function summarizeAnnual(activity: readonly ActivityDay[]): AnnualStats[] {
    const years = new Map<number, { count: number; total: number }>();
    for (const { date, ratings } of activity) {
        const year = Number(date.slice(0, 4));
        const stats = years.get(year) ?? { count: 0, total: 0 };
        stats.count += ratings.length;
        for (const rating of ratings) stats.total += rating.score;
        years.set(year, stats);
    }
    let cumulative = 0;
    return [...years].sort(([left], [right]) => left - right).map(([year, { count, total }]) => {
        cumulative += count;
        return { year, count, average: total / count, cumulative };
    });
}

function summarizePeople(entries: readonly RatedWork[], role: "directors" | "actors"): PersonStats[] {
    const idsByName = new Map<string, Set<number>>();
    const credits: { score: number; people: Person[] }[] = [];
    for (const { metadata, rating } of entries) {
        const people = metadata?.status === "success" ? metadata[role] : null;
        if (!people?.length) continue;
        credits.push({ score: rating.userRating, people });
        for (const { kinopoiskPersonId, name } of people) {
            if (kinopoiskPersonId === null) continue;
            const key = labelKey(name);
            const ids = idsByName.get(key) ?? new Set<number>();
            ids.add(kinopoiskPersonId);
            idsByName.set(key, ids);
        }
    }
    const totals = new Map<number | string, { person: Person; count: number; total: number }>();
    for (const { score, people } of credits) {
        const counted = new Set<number | string>();
        for (const { kinopoiskPersonId, name } of people) {
            const normalized = labelKey(name);
            const ids = idsByName.get(normalized);
            if (!normalized || (kinopoiskPersonId === null && ids && ids.size > 1)) continue;
            const id = kinopoiskPersonId ?? ids?.values().next().value ?? null;
            const key = id ?? normalized;
            if (counted.has(key)) continue;
            counted.add(key);
            const stats = totals.get(key) ?? { person: { name, kinopoiskPersonId: id }, count: 0, total: 0 };
            stats.count++;
            stats.total += score;
            totals.set(key, stats);
        }
    }
    return [...totals.values()].map(({ person, count, total }) => ({ ...person, count, average: total / count }))
        .sort((left, right) => right.average - left.average || right.count - left.count || left.name.localeCompare(right.name, "ru-RU"));
}

function isAudienceScore(value: number | null | undefined): value is number {
    return typeof value === "number" && value > 0 && value <= 10;
}

function compareAudience(entries: readonly RatedWork[]): AudienceStats | null {
    let personalTotal = 0;
    let audienceTotal = 0;
    let equal = 0;
    const above: AudienceDifference[] = [];
    const below: AudienceDifference[] = [];
    const pairs: RatingPair[] = [];
    for (const { work, rating, metadata } of entries) {
        const stored = metadata?.status === "success" ? metadata.kinopoiskRating : null;
        const audience = isAudienceScore(stored) ? stored : work.listFacts?.kinopoiskRating;
        if (!isAudienceScore(audience)) continue;
        const score = rating.userRating;
        pairs.push({ personal: score, audience });
        personalTotal += score;
        audienceTotal += audience;
        if (score === audience) {
            equal++;
            continue;
        }
        const difference = { kinopoiskId: work.kinopoiskId, type: work.type, title: work.title, score, audience, delta: score - audience };
        (score > audience ? above : below).push(difference);
    }
    const count = above.length + equal + below.length;
    if (!count) return null;
    const byDistance = (left: AudienceDifference, right: AudienceDifference) =>
        Math.abs(right.delta) - Math.abs(left.delta) || left.kinopoiskId - right.kinopoiskId;
    return {
        count, personalAverage: personalTotal / count, audienceAverage: audienceTotal / count,
        difference: (personalTotal - audienceTotal) / count, above: above.length, equal, below: below.length,
        extremes: [...above.sort(byDistance).slice(0, 2), ...below.sort(byDistance).slice(0, 2)],
        ...ratingCorrelations(pairs),
    };
}

export function summarizeAnalytics(entries: readonly RatedWork[], activity: readonly ActivityDay[]): CollectionAnalytics {
    const scores: ScoreBucket[] = Array.from({ length: 10 }, (_, index) => ({ score: index + 1, works: [] }));
    const genres = new Map<string, { name: string; total: number; workIds: number[] }>();
    const countries = new Map<string, { name: string; total: number; count: number; high: number }>();
    let countryCoverage = 0;
    for (const { work, rating, metadata } of entries) {
        const { kinopoiskId, type, title } = work;
        const score = rating.userRating;
        scores[score - 1]?.works.push({ kinopoiskId, type, title, score });
        if (metadata?.status !== "success") continue;
        const knownCountries = new Set<string>();
        for (const name of metadata.countries ?? []) {
            const key = labelKey(name);
            if (!key || knownCountries.has(key)) continue;
            knownCountries.add(key);
            const stats = countries.get(key) ?? { name: name.trim(), total: 0, count: 0, high: 0 };
            stats.count++;
            stats.total += score;
            if (score >= 8) stats.high++;
            countries.set(key, stats);
        }
        if (knownCountries.size) countryCoverage++;
        const counted = new Set<string>();
        for (const name of metadata.genres ?? []) {
            const key = labelKey(name);
            if (!key || counted.has(key)) continue;
            counted.add(key);
            const stats = genres.get(key) ?? { name: name.trim(), total: 0, workIds: [] };
            stats.total += score;
            stats.workIds.push(kinopoiskId);
            genres.set(key, stats);
        }
    }
    const center = (entries.length - 1) / 2;
    const genreStats = [...genres.values()].map(({ name, total, workIds }) => ({
        name, count: workIds.length, average: total / workIds.length, workIds,
    }));
    const annual = summarizeAnnual(activity);
    return {
        scores, median: entries.length ? (scoreAt(scores, Math.floor(center)) + scoreAt(scores, Math.ceil(center))) / 2 : null,
        genres: genreStats, annual, audience: compareAudience(entries),
        countries: [...countries.values()].map(({ name, total, count, high }) => ({ name, count, high, average: total / count })),
        countryCoverage,
        directors: summarizePeople(entries, "directors"), actors: summarizePeople(entries, "actors"),
        details: summarizeCollectionDetails(entries, activity, genreStats, annual),
    };
}
