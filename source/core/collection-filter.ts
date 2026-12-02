import type { RatedWork, Work } from "./database/models.ts";
import { isLocalRatingDate } from "./rating-list.ts";

export interface CollectionWork extends Pick<Work, "kinopoiskId" | "type" | "title"> {
    score: number;
    ratedAt: string | null;
    genres: string[];
}

export interface CollectionFilter {
    scores: ReadonlySet<number>;
    minimum: number;
    maximum: number;
    include: ReadonlySet<string>;
    exclude: ReadonlySet<string>;
    genreMode: "any" | "all";
    order: "newest" | "oldest";
}

export function labelKey(value: string): string {
    return value.trim().replace(/\s+/gu, " ").normalize("NFC").toLocaleLowerCase("ru-RU");
}

export function collectionWorks(entries: readonly RatedWork[]): CollectionWork[] {
    return entries.map(({ work, rating, metadata }) => ({
        kinopoiskId: work.kinopoiskId, type: work.type, title: work.title, score: rating.userRating,
        ratedAt: rating.ratedAt && isLocalRatingDate(rating.ratedAt) ? rating.ratedAt : null,
        genres: metadata?.status === "success" ? metadata.genres ?? [] : [],
    }));
}

export function filterCollection(works: readonly CollectionWork[], filter: CollectionFilter): CollectionWork[] {
    const { scores, minimum, maximum, include, exclude, genreMode, order } = filter;
    const required = [...include];
    return works.filter(({ score, genres }) => {
        if (score < minimum || score > maximum || (scores.size && !scores.has(score))) return false;
        if (!required.length && !exclude.size) return true;
        const keys = new Set(genres.map(labelKey));
        for (const key of exclude) if (keys.has(key)) return false;
        if (!required.length) return true;
        return genreMode === "all" ? required.every((key) => keys.has(key)) : required.some((key) => keys.has(key));
    }).sort((left, right) => {
        if (left.ratedAt === right.ratedAt) return left.kinopoiskId - right.kinopoiskId;
        if (!left.ratedAt) return 1;
        if (!right.ratedAt) return -1;
        const direction = left.ratedAt < right.ratedAt ? -1 : 1;
        return order === "oldest" ? direction : -direction;
    });
}
