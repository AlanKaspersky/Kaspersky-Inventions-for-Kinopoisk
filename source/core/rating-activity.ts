import type { RatedWork, Work } from "./database/models.ts";
import { isLocalRatingDate } from "./rating-list.ts";

export interface ActivityRating {
    kinopoiskId: number;
    type: Work["type"];
    title: string;
    time: string;
    score: number;
}

export interface ActivityDay {
    date: string;
    ratings: ActivityRating[];
}

export function groupRatingActivity(entries: readonly RatedWork[]): ActivityDay[] {
    const days = new Map<string, ActivityRating[]>();
    for (const { work, rating } of entries) {
        const time = rating.ratedAt;
        if (!time || !isLocalRatingDate(time)) continue;
        const date = time.slice(0, 10);
        const item: ActivityRating = {
            kinopoiskId: work.kinopoiskId, type: work.type, title: work.title,
            time: time.slice(11), score: rating.userRating,
        };
        const ratings = days.get(date);
        if (ratings) ratings.push(item);
        else days.set(date, [item]);
    }
    return Array.from(days, ([date, ratings]) => ({
        date, ratings: ratings.sort((left, right) => left.time.localeCompare(right.time) || left.kinopoiskId - right.kinopoiskId),
    })).sort((left, right) => left.date.localeCompare(right.date));
}

export function* calendarDays(year: number) {
    const date = new Date(`${String(year).padStart(4, "0")}-01-01T00:00:00Z`);
    let week = 1;
    while (date.getUTCFullYear() === year) {
        const weekday = (date.getUTCDay() + 6) % 7 + 1;
        yield { date: date.toISOString().slice(0, 10), week, weekday, month: date.getUTCMonth(), monthStart: date.getUTCDate() === 1 };
        if (weekday === 7) week++;
        date.setUTCDate(date.getUTCDate() + 1);
    }
}
