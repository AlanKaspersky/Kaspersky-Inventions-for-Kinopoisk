import type { RatedWork } from "./database/models.ts";
import { groupRatingActivity } from "./rating-activity.ts";
import type { ActivityDay } from "./rating-activity.ts";
import { summarizeAnalytics } from "./collection-analytics.ts";
import type { CollectionAnalytics } from "./collection-analytics.ts";

export interface CollectionStats {
    count: number;
    films: number;
    series: number;
    average: number | null;
    activity: ActivityDay[];
    analytics: CollectionAnalytics;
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
    const activity = groupRatingActivity(entries);
    return { count: entries.length, films, series, average: entries.length ? total / entries.length : null,
        activity, analytics: summarizeAnalytics(entries, activity) };
}
