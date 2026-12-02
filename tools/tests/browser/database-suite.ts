import { Collections } from "../../../source/core/database/collections.ts";
import { DatabaseConnection, STORES } from "../../../source/core/database/connection.ts";
import type { RatedWork, WorkMetadata } from "../../../source/core/database/models.ts";
import { resolvePageProfile } from "../../../source/core/profile.ts";
import { Settings } from "../../../source/core/settings.ts";
import { RatingSync } from "../../../source/core/rating-sync.ts";
import { assert } from "./support.ts";

const now = "2026-01-02T03:04:05.000Z";
const ratedAt = "2025-03-04T20:30:00";

function entry(kinopoiskId: number, userRating: number): RatedWork {
    return {
        work: { kinopoiskId, title: "Test work", type: "film", originalTitle: null, year: null },
        rating: { kinopoiskId, userRating, ratedAt, ratedAtRaw: "04.03.2025, 20:30", position: null, syncedAt: now },
    };
}

export async function testDatabase(): Promise<void> {
    const db = new DatabaseConnection(indexedDB, "cinemetrics-browser-test");
    const settings = new Settings(db);
    const collections = new Collections(db);
    try {
        assert((await settings.read()).showRatingsPanel, "Default panel visibility");
        const alias = { kind: "alias", value: "SampleViewer" } as const;
        assert((await resolvePageProfile(alias, settings)).kind === "unresolved", "Unmapped alias");
        await settings.bindProfile(alias.value, "41");
        await settings.registerProfile("42");
        const resolution = await resolvePageProfile(alias, settings);
        assert(resolution.kind === "resolved" && resolution.profileId === "41", "Resolved manual alias");
        const conflict = await Promise.allSettled([settings.bindProfile(alias.value, "42")]);
        assert(conflict[0]?.status === "rejected", "Conflicting alias writes must fail");

        await Promise.all([
            collections.saveRatingBatch("41", [entry(100, 6), entry(101, 9)]),
            collections.saveRatingBatch("42", [entry(100, 10)]),
        ]);
        const primary = await collections.listRatings("41");
        const secondary = await collections.listRatings("42");
        assert(primary.length === 2 && primary[0]?.userRating === 6, "First profile is isolated");
        assert(secondary.length === 1 && secondary[0]?.userRating === 10, "Second profile is isolated");
        assert(primary[0]?.ratedAt === ratedAt, "Local rating date preserved without timezone");
        assert((await collections.readWork(100))?.title === "Test work", "Shared work is available");

        const metadata: WorkMetadata = {
            kinopoiskId: 100,
            status: "success",
            description: null,
            poster: null,
            genres: [],
            countries: null,
            directors: null,
            actors: null,
            producers: null,
            writers: null,
            kinopoiskRating: null,
            ratingCount: 0,
            duration: null,
            contentRating: null,
            numberOfEpisodes: null,
            fetchedAt: now,
        };
        await collections.saveMetadata(metadata);
        await collections.saveRatingBatch("41", [entry(100, 7)]);
        const storedMetadata = await collections.readMetadata(100);
        assert(
            storedMetadata?.ratingCount === 0 &&
                storedMetadata.countries === null &&
                storedMetadata.genres?.length === 0,
            "Rating writes preserve metadata and its missing-value semantics",
        );
        assert((await collections.listRatings("42"))[0]?.userRating === 10, "Updating one profile preserves the other");
        await Promise.all([
            collections.saveSyncState({ profileId: "41", kind: "ratings", status: "paused", updatedAt: now }),
            collections.saveSyncState({ profileId: "41", kind: "metadata", status: "completed", updatedAt: now }),
        ]);

        const aborted = await Promise.allSettled([
            db.run([STORES.works, STORES.ratings], "readwrite", (tx) => {
                const { work, rating } = entry(333, 2);
                tx.objectStore(STORES.works).put(work);
                tx.objectStore(STORES.ratings).put({ ...rating, profileId: "41" });
                throw new Error("Abort test transaction");
            }),
        ]);
        assert(
            aborted[0]?.status === "rejected" &&
                !(await collections.readWork(333)) &&
                (await collections.listRatings("41")).length === 2,
            "A failed transaction rolls back both stores",
        );

        await settings.setPanelVisibility(false);
        await db.close();
        assert(!(await settings.read()).showRatingsPanel, "Settings persist when the connection is reopened");
        assert(
            (await collections.listRatings("41"))[0]?.userRating === 7,
            "Ratings persist when the connection is reopened",
        );
        assert(
            (await collections.readSyncState("41", "ratings"))?.status === "paused" &&
                (await collections.readSyncState("41", "metadata"))?.status === "completed" &&
                (await collections.readSyncState("42", "ratings")) === undefined,
            "Sync states are persistent and isolated",
        );

        await settings.removeBinding(alias.value);
        assert(
            (await settings.readBinding(alias.value)) === null && (await collections.listRatings("41")).length === 2,
            "Removing a binding preserves the profile collection",
        );

        const largeBatch = Array.from({ length: 1200 }, (_, index) => entry(1000 + index, 6));
        await collections.saveRatingBatch("42", largeBatch);
        assert(
            (await collections.listRatings("42")).length === largeBatch.length + 1 &&
                (await collections.listRatings("41")).length === 2,
            "A large write and its indexed reads remain scoped to the intended profile",
        );

        const sync = new RatingSync(db);
        const unverified = await sync.begin("41");
        const unverifiedResult = await sync.append("41", unverified.token, unverified.nextUrl, null, [entry(101, 9)], null);
        assert(unverifiedResult?.count === 2 && unverifiedResult.reconciled === false,
            "An unverified snapshot preserves ratings missing from the response");

        const partial = await sync.begin("41");
        const nextUrl = partial.nextUrl + "page/2/";
        assert(await sync.append("41", partial.token, partial.nextUrl, nextUrl, [entry(101, 9)],
            { first: 1, last: 1, total: 3 }) === null, "A partial scan is staged");
        const truncated = await Promise.allSettled([
            sync.append("41", partial.token, nextUrl, null, [entry(102, 8)], { first: 2, last: 2, total: 3 }),
        ]);
        assert(truncated[0]?.status === "rejected" && (await collections.listRatings("41")).length === 2,
            "A truncated confirmed range cannot overwrite the previous collection");
        await sync.pause("41", partial.token, 0, true);

        const complete = await sync.begin("41");
        const result = await sync.append("41", complete.token, complete.nextUrl, null, [entry(101, 9)],
            { first: 1, last: 1, total: 1 });
        assert(result?.removed === 1 && result.count === 1, "A verified list deletes only missing ratings");
        assert(await collections.readMetadata(100) && (await collections.listRatings("42")).some((rating) => rating.kinopoiskId === 100),
            "Removing a rating leaves shared metadata and other profiles intact");
        const empty = await sync.begin("41");
        const cleared = await sync.append("41", empty.token, empty.nextUrl, null, [], { first: 0, last: 0, total: 0 });
        assert(cleared?.removed === 1 && cleared.count === 0, "A verified empty list removes the final rating");
    } finally {
        await db.close();
    }
}
