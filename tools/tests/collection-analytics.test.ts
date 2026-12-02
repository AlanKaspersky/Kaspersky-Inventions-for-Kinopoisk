import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeRatings } from "../../source/core/collection-stats.ts";
import { readWorkMetadata } from "../../source/core/work-metadata.ts";
import type { RatedWork, WorkMetadata } from "../../source/core/database/models.ts";

function entry(id: number, userRating: number, ratedAt: string | null, kinopoiskRating: number | null, metadata?: WorkMetadata): RatedWork {
    return {
        work: { kinopoiskId: id, title: `Title ${id}`, type: "film", originalTitle: null, year: 2005,
            listFacts: { kinopoiskRating, ratingCount: null, durationMinutes: null } },
        rating: { kinopoiskId: id, userRating, ratedAt, ratedAtRaw: null, position: null, syncedAt: "2025-03-01T00:00:00Z" },
        ...(metadata ? { metadata } : {}),
    };
}

function metadata(kinopoiskId: number, fields: Record<string, unknown>): WorkMetadata {
    const parsed = readWorkMetadata({ kinopoiskId, status: "success", ...fields });
    assert.ok(parsed);
    return parsed;
}

test("counts coproductions once per country and once in coverage", () => {
    const { countries, countryCoverage } = summarizeRatings([
        entry(1, 10, null, null, metadata(1, { countries: ["Россия", "россия", "Франция"] })),
        entry(2, 6, null, null, metadata(2, { countries: ["Россия"] })),
        entry(3, 8, null, null),
    ]).analytics;
    assert.equal(countryCoverage, 2);
    assert.deepEqual(countries, [
        { name: "Россия", count: 2, average: 8, high: 1 }, { name: "Франция", count: 1, average: 10, high: 1 },
    ]);
});

test("builds score buckets, the even median, and dated yearly averages and growth", () => {
    const { average, analytics } = summarizeRatings([
        entry(1, 10, "2024-12-31T23:59:00", null),
        entry(2, 4, "2025-01-01T00:01:00", null),
        entry(3, 8, "2025-02-25T05:10:00", null),
        entry(4, 2, null, null),
    ]);
    assert.equal(average, 6);
    assert.equal(analytics.median, 6);
    assert.deepEqual(analytics.scores.map(({ works }) => works.length), [0, 1, 0, 1, 0, 0, 0, 1, 0, 1]);
    assert.deepEqual(analytics.scores[9]?.works.map(({ kinopoiskId }) => kinopoiskId), [1]);
    assert.deepEqual(analytics.annual, [
        { year: 2024, count: 1, average: 10, cumulative: 1 }, { year: 2025, count: 2, average: 6, cumulative: 3 },
    ]);
    assert.equal(summarizeRatings([]).analytics.median, null);
});

test("counts overlapping genres without duplicates and aggregates people by unique credits", () => {
    const { analytics } = summarizeRatings([
        entry(1, 10, null, null, metadata(1, { genres: ["Драма", "драма", "комедия"],
            directors: [{ name: "Первый режиссёр", kinopoiskPersonId: 12 }, { name: "Первый режиссёр" }],
            actors: [{ name: "Актёр", kinopoiskPersonId: 42 }] })),
        entry(2, 4, null, null, metadata(2, { genres: ["драма"],
            directors: [{ name: "Первый режиссёр" }], actors: [{ name: "Актёр", kinopoiskPersonId: 43 }] })),
        entry(3, 8, null, null, metadata(3, { actors: [{ name: "Актёр" }] })),
    ]);
    assert.equal(analytics.median, 8);
    assert.deepEqual(analytics.genres, [
        { name: "Драма", count: 2, average: 7, workIds: [1, 2] }, { name: "комедия", count: 1, average: 10, workIds: [1] },
    ]);
    assert.deepEqual(analytics.directors, [{ name: "Первый режиссёр", kinopoiskPersonId: 12, count: 2, average: 7 }]);
    assert.deepEqual(analytics.actors.map(({ kinopoiskPersonId, count, average }) => [kinopoiskPersonId, count, average]), [
        [42, 1, 10], [43, 1, 4],
    ]);
});

test("compares ratings only with valid matching audience scores", () => {
    const { analytics } = summarizeRatings([
        entry(1, 10, null, 6, metadata(1, { kinopoiskRating: 8 })),
        entry(2, 4, null, 4), entry(3, 8, null, 9.5), entry(4, 2, null, 0), entry(5, 6, null, null),
    ]);
    const audience = analytics.audience;
    assert.ok(audience);
    assert.deepEqual([audience.count, audience.above, audience.equal, audience.below], [3, 1, 1, 1]);
    assert.equal(audience.personalAverage, 22 / 3);
    assert.equal(audience.audienceAverage, 21.5 / 3);
    assert.equal(audience.difference, 0.5 / 3);
    assert.deepEqual(audience.extremes.map(({ kinopoiskId, delta }) => [kinopoiskId, delta]), [[1, 2], [3, -1.5]]);
    assert.equal(summarizeRatings([entry(1, 7, null, null)]).analytics.audience, null);
});

test("uses release years, excludes future releases from age groups, and sums only film runtimes", () => {
    const classic = entry(1, 8, "2025-03-08T23:59:00", null);
    classic.work.year = 1985;
    if (classic.work.listFacts) classic.work.listFacts.durationMinutes = 80;
    const newFilm = entry(2, 10, "2025-03-08T18:00:00", null, metadata(2, { year: 2025,
        duration: { scope: "work", minutes: 101 } }));
    newFilm.work.year = null;
    if (newFilm.work.listFacts) newFilm.work.listFacts.durationMinutes = 99;
    const upcoming = entry(3, 5, "2025-03-10T00:01:00", null, metadata(3, { duration: { scope: "episode", minutes: 52 } }));
    upcoming.work.year = 2026;
    const series = entry(4, 7, "2025-03-10T18:00:00", null, metadata(4, { duration: { scope: "episode", minutes: 45 } }));
    series.work.type = "series";
    series.work.year = 1975;
    if (series.work.listFacts) series.work.listFacts.durationMinutes = 60;
    const undated = entry(5, 6, null, null);
    undated.work.year = 2014;
    const { details } = summarizeRatings([classic, newFilm, upcoming, series, undated]).analytics;
    assert.deepEqual(details.eras.map(({ start, count, average }) => [start, count, average]), [
        [null, 2, 7.5], [1990, 0, null], [2000, 0, null], [2010, 1, 6], [2020, 2, 7.5],
    ]);
    assert.deepEqual(details.ages, [1, 0, 0, 0, 0, 2]);
    assert.equal(details.runtime.totalMinutes, 181);
    assert.deepEqual(details.runtime.groups.map(({ count, average }) => [count, average]), [
        [1, 8], [0, null], [1, 10], [0, null], [0, null], [0, null],
    ]);
    assert.equal(details.hours.length, 24);
    assert.equal(details.hours[0], 1);
    assert.equal(details.hours[18], 2);
    assert.equal(details.hours[23], 1);
    assert.equal(details.records.day?.period, "2025-03-08");
    assert.deepEqual(details.records.month, { period: "2025-03", count: 4 });
    assert.deepEqual(details.records.year, { year: 2025, count: 4 });
    assert.equal(details.records.longestPause, 1);
    assert.deepEqual(details.records.oldestFilm, { kinopoiskId: 1, title: "Title 1", year: 1985 });
});

test("counts both genres in each intersection and keeps missing pairs empty", () => {
    const { matrix, records } = summarizeRatings([
        entry(1, 10, null, null, metadata(1, { genres: ["Drama", "drama", "Comedy"] })),
        entry(2, 4, null, null, metadata(2, { genres: ["Drama"] })),
        entry(3, 7, null, null, metadata(3, { genres: ["Thriller"] })),
    ]).analytics.details;
    assert.deepEqual(matrix.genres, ["Drama", "Comedy", "Thriller"]);
    assert.deepEqual(matrix.cells.map((row) => row.map(({ count, average }) => [count, average])), [
        [[2, 7], [1, 10], [0, null]], [[1, 10], [1, 10], [0, null]], [[0, null], [0, null], [1, 7]],
    ]);
    assert.equal(records.day, null);
    assert.equal(records.longestPause, null);
});
