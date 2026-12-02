import assert from "node:assert/strict";
import { test } from "node:test";
import { filterCollection } from "../../source/core/collection-filter.ts";
import type { CollectionFilter, CollectionWork } from "../../source/core/collection-filter.ts";
import { ratingCorrelations } from "../../source/core/rating-correlation.ts";

const defaults: CollectionFilter = {
    scores: new Set(), minimum: 1, maximum: 10, include: new Set(), exclude: new Set(), genreMode: "any", order: "newest",
};

const works: CollectionWork[] = [
    { kinopoiskId: 1, type: "film", title: "First", score: 9, ratedAt: "2026-03-16T18:12:34", genres: ["Драма", " Комедия "] },
    { kinopoiskId: 2, type: "series", title: "Second", score: 8, ratedAt: "2026-03-16T18:12:33", genres: ["драма", "Фантастика"] },
    { kinopoiskId: 3, type: "series", title: "Third", score: 7, ratedAt: null, genres: [] },
    { kinopoiskId: 4, type: "film", title: "Fourth", score: 10, ratedAt: "2025-03-16T10:20:30", genres: ["Комедия"] },
];

test("combines the score selection, range, and genre inclusion and exclusion", () => {
    const filter: CollectionFilter = { ...defaults, scores: new Set([8, 9, 10]), maximum: 9,
        include: new Set(["драма", "комедия"]) };
    const ids = (options: CollectionFilter) => filterCollection(works, options).map(({ kinopoiskId }) => kinopoiskId);
    assert.deepEqual(ids(filter), [1, 2]);
    assert.deepEqual(ids({ ...filter, genreMode: "all" }), [1]);
    assert.deepEqual(ids({ ...filter, exclude: new Set(["фантастика"]) }), [1]);
    assert.deepEqual(ids({ ...defaults, exclude: new Set(["комедия"]) }), [2, 3]);
});

test("sorts local timestamps to the second and keeps missing dates last in both directions", () => {
    assert.deepEqual(filterCollection(works, defaults).map(({ kinopoiskId }) => kinopoiskId), [1, 2, 4, 3]);
    assert.deepEqual(filterCollection(works, { ...defaults, order: "oldest" }).map(({ kinopoiskId }) => kinopoiskId), [4, 2, 1, 3]);
});

test("computes Pearson and tie-adjusted Spearman and omits constant or insufficient samples", () => {
    const values = ratingCorrelations([
        { personal: 1, audience: 1 }, { personal: 2, audience: 2 }, { personal: 2, audience: 3 }, { personal: 4, audience: 4 },
    ]);
    assert.ok(values.pearson !== null && Math.abs(values.pearson - 4.5 / Math.sqrt(23.75)) < 1e-12);
    assert.ok(values.spearman !== null && Math.abs(values.spearman - Math.sqrt(0.9)) < 1e-12);
    assert.deepEqual(ratingCorrelations([1, 2, 3, 4].map((personal) => ({ personal, audience: 7.1 }))), { pearson: null, spearman: null });
    assert.deepEqual(ratingCorrelations([{ personal: 3, audience: 7 }]), { pearson: null, spearman: null });
    assert.deepEqual(ratingCorrelations([1, 2, 3].map((personal) => ({ personal, audience: 4 - personal }))), { pearson: -1, spearman: -1 });
});
