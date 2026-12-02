import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarDays } from "../../source/core/rating-activity.ts";
import { summarizeRatings } from "../../source/core/collection-stats.ts";
import type { RatedWork } from "../../source/core/database/models.ts";

test("groups original local rating dates and keeps undated ratings in the collection summary", () => {
    function entry(kinopoiskId: number, ratedAt: string | null, userRating: number): RatedWork {
        return {
            work: { kinopoiskId, type: "film", title: `Film ${kinopoiskId}`, year: null, originalTitle: null },
            rating: { kinopoiskId, userRating, ratedAt, ratedAtRaw: null, position: null, syncedAt: "2025-01-01T00:00:00Z" },
        };
    }
    const stats = summarizeRatings([
        entry(1, "2024-12-31T23:59:59", 9), entry(2, "2024-12-31T01:00:00", 8),
        entry(3, "2025-01-01T00:01:00", 7), entry(4, null, 8), entry(5, "2023-02-29T12:00:00", 8),
    ]);
    assert.equal(stats.count, 5);
    assert.equal(stats.average, 8);
    assert.deepEqual(stats.activity.map(({ date, ratings }) => [date, ratings.map(({ time }) => time)]), [
        ["2024-12-31", ["01:00:00", "23:59:59"]], ["2025-01-01", ["00:01:00"]],
    ]);
});

test("lays out leap days and starts each calendar week on Monday", () => {
    const leap = Array.from(calendarDays(2024));
    const common = Array.from(calendarDays(2023));
    assert.equal(leap.length, 366);
    assert.equal(common.length, 365);
    assert.deepEqual(leap[0], { date: "2024-01-01", week: 1, weekday: 1, month: 0, monthStart: true });
    assert.equal(common[0]?.weekday, 7);
    assert.equal(common[1]?.week, 2);
    assert.equal(leap.find(({ date }) => date === "2024-02-29")?.weekday, 4);
});
