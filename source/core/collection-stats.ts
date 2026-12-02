import type { RatedWork } from "./database/models.ts";

export interface CollectionStats {
    count: number;
    films: number;
    series: number;
    average: number | null;
}

export function summarizeRatings(entries: readonly RatedWork[]): CollectionStats {
    let films = 0;
    let series = 0;
    let total = 0;
    for (const { work, rating } of entries) {
        if (work.type === "film") films++;
        if (work.type === "series") series++;
        total += rating.userRating;
    }
    return { count: entries.length, films, series, average: entries.length ? total / entries.length : null };
}
