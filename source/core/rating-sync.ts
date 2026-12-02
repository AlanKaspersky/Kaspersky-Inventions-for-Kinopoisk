import { firstRatingsUrl, ratingsPageNumber } from "./rating-list.ts";
import { putRatings } from "./database/collections.ts";
import { RATINGS_BY_PROFILE, requestResult, STORES } from "./database/connection.ts";
import type { DatabaseConnection } from "./database/connection.ts";
import type { RatedWork, SyncState } from "./database/models.ts";

const LEASE_MS = 60_000;

export interface SyncProgress {
    token: string;
    nextUrl: string;
    pages: number;
    works: number;
}

export interface CollectionSummary {
    count: number;
    canResume: boolean;
}

interface Checkpoint extends Omit<SyncProgress, "nextUrl"> {
    profileId: string;
    kind: "ratings";
    status: SyncState["status"];
    updatedAt: string;
    nextUrl: string | null;
    availableAt: number;
    leaseUntil: number;
}

interface StagedPage {
    profileId: string;
    page: number;
    entries: RatedWork[];
}

export class CollectionOperationError extends Error {
    readonly code: "busy" | "changed-list" | "empty-collection" | "rate-limit";

    constructor(code: CollectionOperationError["code"]) {
        super(code);
        this.code = code;
    }
}

async function checkpoint(tx: IDBTransaction, profileId: string): Promise<Checkpoint | undefined> {
    const state = await requestResult<Checkpoint | SyncState | undefined>(
        tx.objectStore(STORES.sync).get([profileId, "ratings"]),
    );
    return state && "nextUrl" in state ? state : undefined;
}

function assertIdle(state: Checkpoint | undefined, now: number): void {
    if (state?.status === "running" && state.leaseUntil > now) throw new CollectionOperationError("busy");
}

async function countRatings(tx: IDBTransaction, profileId: string): Promise<number> {
    return requestResult(tx.objectStore(STORES.ratings).index(RATINGS_BY_PROFILE).count(profileId));
}

function pagesOf(profileId: string): IDBKeyRange {
    return IDBKeyRange.bound([profileId, 0], [profileId, Number.MAX_SAFE_INTEGER]);
}

export class RatingSync {
    private readonly db: DatabaseConnection;

    constructor(db: DatabaseConnection) {
        this.db = db;
    }

    summary(profileId: string): Promise<CollectionSummary> {
        return this.db.run([STORES.sync, STORES.ratings], "readonly", async (tx) => {
            const [state, count] = await Promise.all([checkpoint(tx, profileId), countRatings(tx, profileId)]);
            return { count, canResume: !!state?.nextUrl && state.pages > 0 };
        });
    }

    begin(profileId: string): Promise<SyncProgress> {
        return this.db.run([STORES.sync, STORES.ratingPages], "readwrite", async (tx) => {
            const state = await checkpoint(tx, profileId);
            const now = Date.now();
            assertIdle(state, now);
            if (state && state.availableAt > now) throw new CollectionOperationError("rate-limit");
            if (!state?.nextUrl) tx.objectStore(STORES.ratingPages).delete(pagesOf(profileId));
            const progress = {
                token: crypto.randomUUID(),
                nextUrl: state?.nextUrl ?? firstRatingsUrl(profileId),
                pages: state?.nextUrl ? state.pages : 0,
                works: state?.nextUrl ? state.works : 0,
            };
            const run: Checkpoint = {
                ...progress, profileId, kind: "ratings", status: "running",
                updatedAt: new Date(now).toISOString(), leaseUntil: now + LEASE_MS, availableAt: 0,
            };
            tx.objectStore(STORES.sync).put(run);
            return progress;
        });
    }

    append(
        profileId: string, token: string, url: string, nextUrl: string | null, entries: RatedWork[],
    ): Promise<CollectionSummary | null> {
        const stores = [STORES.sync, STORES.ratingPages, STORES.works, STORES.ratings] as const;
        return this.db.run(stores, "readwrite", async (tx) => {
            const state = await checkpoint(tx, profileId);
            if (!state || state.token !== token || state.status !== "running" || state.nextUrl !== url) {
                throw new CollectionOperationError("busy");
            }
            const page = state.pages + 1;
            if (ratingsPageNumber(url, profileId) !== page ||
                (nextUrl !== null && ratingsPageNumber(nextUrl, profileId) !== page + 1) ||
                entries.some(({ rating }, i) => rating.position !== null && rating.position !== state.works + i + 1)) {
                throw new CollectionOperationError("changed-list");
            }
            const stage = tx.objectStore(STORES.ratingPages);
            if (state.pages) {
                const prior = await requestResult<StagedPage | undefined>(stage.get([profileId, state.pages]));
                const ids = new Set(prior?.entries.map(({ work }) => work.kinopoiskId));
                if (!prior || entries.some(({ work }) => ids.has(work.kinopoiskId))) {
                    throw new CollectionOperationError("changed-list");
                }
            }
            const now = Date.now();
            const updated: Checkpoint = {
                ...state, pages: page, works: state.works + entries.length, nextUrl,
                updatedAt: new Date(now).toISOString(), leaseUntil: now + LEASE_MS,
            };
            const sync = tx.objectStore(STORES.sync);
            if (nextUrl) {
                stage.put({ profileId, page, entries } satisfies StagedPage);
                sync.put(updated);
                return null;
            }
            const previous = await requestResult<StagedPage[]>(stage.getAll(pagesOf(profileId)));
            const all = [...previous.flatMap((item) => item.entries), ...entries];
            if (previous.length !== state.pages || all.length !== updated.works ||
                new Set(all.map(({ work }) => work.kinopoiskId)).size !== all.length) {
                throw new CollectionOperationError("changed-list");
            }
            putRatings(tx, profileId, all);
            sync.put({ ...updated, status: "completed", leaseUntil: 0 } satisfies Checkpoint);
            stage.delete(pagesOf(profileId));
            return { count: await countRatings(tx, profileId), canResume: false };
        });
    }

    pause(profileId: string, token: string, availableAt: number, reset: boolean): Promise<CollectionSummary> {
        return this.db.run([STORES.sync, STORES.ratingPages, STORES.ratings], "readwrite", async (tx) => {
            const state = await checkpoint(tx, profileId);
            const count = await countRatings(tx, profileId);
            if (!state || state.token !== token || state.status !== "running") return { count, canResume: !!state?.nextUrl };
            if (reset) tx.objectStore(STORES.ratingPages).delete(pagesOf(profileId));
            tx.objectStore(STORES.sync).put({
                ...state, status: "paused", leaseUntil: 0, availableAt,
                nextUrl: reset ? null : state.nextUrl, updatedAt: new Date().toISOString(),
            } satisfies Checkpoint);
            return { count, canResume: !reset && !!state.nextUrl && state.pages > 0 };
        });
    }

    import(profileId: string, entries: readonly RatedWork[]): Promise<{ added: number; summary: CollectionSummary }> {
        return this.db.run([STORES.sync, STORES.works, STORES.ratings], "readwrite", async (tx) => {
            const state = await checkpoint(tx, profileId);
            assertIdle(state, Date.now());
            const keys = await requestResult<IDBValidKey[]>(tx.objectStore(STORES.ratings)
                .index(RATINGS_BY_PROFILE).getAllKeys(profileId));
            if (!keys.length) throw new CollectionOperationError("empty-collection");
            const ids = new Set(keys.map((key) => Array.isArray(key) ? key[1] : undefined));
            const added = entries.filter(({ work }) => !ids.has(work.kinopoiskId));
            putRatings(tx, profileId, added);
            return {
                added: added.length,
                summary: { count: keys.length + added.length, canResume: !!state?.nextUrl && state.pages > 0 },
            };
        });
    }
}
