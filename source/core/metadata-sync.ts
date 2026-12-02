import { RATINGS_BY_PROFILE, requestResult, STORES } from "./database/connection.ts";
import type { DatabaseConnection } from "./database/connection.ts";
import type { SyncState, UserRating, Work, WorkMetadata } from "./database/models.ts";
import { CollectionOperationError } from "./rating-sync.ts";
import { readWorkReference } from "./work-metadata.ts";
import type { WorkReference } from "./work-metadata.ts";

const LEASE_MS = 60_000;

export interface MetadataProgress {
    processed: number;
    total: number;
    errors: number;
}

export interface MetadataRun extends MetadataProgress {
    token: string;
    pending: WorkReference[];
}

export interface MetadataCheckpoint extends MetadataProgress, SyncState {
    kind: "metadata";
    token: string;
    leaseUntil: number;
    availableAt: number;
}

async function checkpoint(tx: IDBTransaction, profileId: string): Promise<MetadataCheckpoint | undefined> {
    const state = await requestResult<MetadataCheckpoint | SyncState | undefined>(
        tx.objectStore(STORES.sync).get([profileId, "metadata"]),
    );
    return state && "token" in state ? state : undefined;
}

export class MetadataSync {
    private readonly db: DatabaseConnection;

    constructor(db: DatabaseConnection) {
        this.db = db;
    }

    read(profileId: string): Promise<MetadataCheckpoint | undefined> {
        return this.db.run([STORES.sync], "readonly", (tx) => checkpoint(tx, profileId));
    }

    begin(profileId: string): Promise<MetadataRun> {
        return this.db.run([STORES.ratings, STORES.works, STORES.metadata, STORES.sync], "readwrite", async (tx) => {
            const state = await checkpoint(tx, profileId);
            const now = Date.now();
            if (state?.status === "running" && state.leaseUntil > now) throw new CollectionOperationError("busy");
            if (state && state.availableAt > now) throw new CollectionOperationError("rate-limit");
            const sync = tx.objectStore(STORES.sync);
            const ratingsRun = await requestResult<(SyncState & { leaseUntil?: number }) | undefined>(
                sync.get([profileId, "ratings"]),
            );
            if (ratingsRun?.status === "running" && (ratingsRun.leaseUntil ?? 0) > now) {
                throw new CollectionOperationError("busy");
            }

            const ratings = await requestResult<UserRating[]>(tx.objectStore(STORES.ratings)
                .index(RATINGS_BY_PROFILE).getAll(profileId));
            const works = tx.objectStore(STORES.works);
            const metadata = tx.objectStore(STORES.metadata);
            const candidates = await Promise.all(ratings.map(async ({ kinopoiskId }) => {
                const [work, current] = await Promise.all([
                    requestResult<Work | undefined>(works.get(kinopoiskId)),
                    requestResult<WorkMetadata | undefined>(metadata.get(kinopoiskId)),
                ]);
                return { work: readWorkReference(work), status: current?.status };
            }));
            const pending: WorkReference[] = [];
            const retry: WorkReference[] = [];
            let total = 0;
            for (const { work, status } of candidates) {
                if (!work) continue;
                total++;
                if (status === "error") retry.push(work);
                else if (status !== "success" && status !== "unavailable") pending.push(work);
            }
            pending.push(...retry);
            const progress = { token: crypto.randomUUID(), total, processed: total - pending.length, errors: 0 };
            sync.put({
                ...progress, profileId, kind: "metadata", status: pending.length ? "running" : "completed",
                updatedAt: new Date().toISOString(), leaseUntil: now + LEASE_MS, availableAt: 0,
            } satisfies MetadataCheckpoint);
            return { ...progress, pending };
        });
    }

    record(profileId: string, token: string, index: number, entry: WorkMetadata): Promise<MetadataProgress> {
        return this.db.run([STORES.sync, STORES.ratings, STORES.metadata], "readwrite", async (tx) => {
            const state = await checkpoint(tx, profileId);
            if (!state || state.token !== token || state.status !== "running" || state.processed !== index) {
                throw new CollectionOperationError("busy");
            }
            const key = await requestResult(tx.objectStore(STORES.ratings).getKey([profileId, entry.kinopoiskId]));
            if (key === undefined) throw new CollectionOperationError("changed-list");
            const store = tx.objectStore(STORES.metadata);
            const current = await requestResult<WorkMetadata | undefined>(store.get(entry.kinopoiskId));
            if (current?.status !== "success") store.put(entry);
            const processed = index + 1;
            const errors = state.errors + Number(entry.status === "error" && current?.status !== "success");
            tx.objectStore(STORES.sync).put({
                ...state, processed, errors, status: processed === state.total ? "completed" : "running",
                leaseUntil: Date.now() + LEASE_MS, updatedAt: new Date().toISOString(),
            } satisfies MetadataCheckpoint);
            return { processed, total: state.total, errors };
        });
    }

    pause(profileId: string, token: string, availableAt: number): Promise<void> {
        return this.db.run([STORES.sync], "readwrite", async (tx) => {
            const state = await checkpoint(tx, profileId);
            if (state?.token === token && state.status === "running") {
                tx.objectStore(STORES.sync).put({
                    ...state, status: "paused", leaseUntil: 0, availableAt, updatedAt: new Date().toISOString(),
                } satisfies MetadataCheckpoint);
            }
        });
    }
}
