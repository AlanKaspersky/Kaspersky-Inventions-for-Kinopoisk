import { isProfileId, isWorkId } from "../validation.ts";
import { RATINGS_BY_PROFILE, requestResult, STORES } from "./connection.ts";
import type { DatabaseConnection } from "./connection.ts";
import type { RatedWork, SyncState, UserRating, Work, WorkMetadata } from "./models.ts";

async function ensureProfile(transaction: IDBTransaction, profileId: string): Promise<void> {
  const key: unknown = await requestResult(transaction.objectStore(STORES.profiles).getKey(profileId));
  if (key === undefined) throw new RangeError("Profile does not exist");
}

export function putRatings(tx: IDBTransaction, profileId: string, entries: readonly RatedWork[]): void {
  const works = tx.objectStore(STORES.works);
  const ratings = tx.objectStore(STORES.ratings);
  for (const { work, rating } of entries) {
    works.put(work);
    ratings.put({ ...rating, profileId } satisfies UserRating);
  }
}

export class Collections {
  private readonly db: DatabaseConnection;

  constructor(db: DatabaseConnection) {
    this.db = db;
  }

  async saveRatingBatch(profileId: string, entries: readonly RatedWork[]): Promise<void> {
    if (!isProfileId(profileId)) throw new TypeError("Invalid profile ID");
    const ids = new Set<number>();
    for (const { work, rating } of entries) {
      if (!isWorkId(work.kinopoiskId) || work.kinopoiskId !== rating.kinopoiskId ||
        !Number.isInteger(rating.userRating) || rating.userRating < 1 || rating.userRating > 10 ||
        ids.has(work.kinopoiskId)) {
        throw new TypeError("Invalid or duplicate rating in batch");
      }
      ids.add(work.kinopoiskId);
    }
    return this.db.run([STORES.profiles, STORES.works, STORES.ratings], "readwrite", async (tx) => {
      await ensureProfile(tx, profileId);
      putRatings(tx, profileId, entries);
    });
  }

  listRatings(profileId: string): Promise<UserRating[]> {
    return this.db.run([STORES.ratings], "readonly", (tx) =>
      requestResult<UserRating[]>(tx.objectStore(STORES.ratings).index(RATINGS_BY_PROFILE).getAll(profileId)));
  }

  listRatedWorks(profileId: string): Promise<RatedWork[]> {
    return this.db.run([STORES.works, STORES.ratings], "readonly", async (tx) => {
      const works = tx.objectStore(STORES.works);
      const ratings = await requestResult<UserRating[]>(tx.objectStore(STORES.ratings).index(RATINGS_BY_PROFILE).getAll(profileId));
      return Promise.all(ratings.map(async ({ profileId: _profileId, ...rating }) => {
        const work = await requestResult<Work | undefined>(works.get(rating.kinopoiskId));
        if (!work) throw new Error("Missing work for a rating");
        return { work, rating };
      }));
    });
  }

  readWork(kinopoiskId: number): Promise<Work | undefined> {
    return this.db.run([STORES.works], "readonly", (tx) =>
      requestResult<Work | undefined>(tx.objectStore(STORES.works).get(kinopoiskId)));
  }

  async saveMetadata(metadata: WorkMetadata): Promise<void> {
    if (!isWorkId(metadata.kinopoiskId)) throw new TypeError("Invalid work ID");
    return this.db.run([STORES.works, STORES.metadata], "readwrite", async (tx) => {
      const work = await requestResult(tx.objectStore(STORES.works).getKey(metadata.kinopoiskId));
      if (work === undefined) throw new RangeError("Work does not exist");
      tx.objectStore(STORES.metadata).put(metadata);
    });
  }

  readMetadata(kinopoiskId: number): Promise<WorkMetadata | undefined> {
    return this.db.run([STORES.metadata], "readonly", (tx) =>
      requestResult<WorkMetadata | undefined>(tx.objectStore(STORES.metadata).get(kinopoiskId)));
  }

  saveSyncState(state: SyncState): Promise<void> {
    return this.db.run([STORES.profiles, STORES.sync], "readwrite", async (tx) => {
      await ensureProfile(tx, state.profileId);
      tx.objectStore(STORES.sync).put(state);
    });
  }

  readSyncState(profileId: string, kind: SyncState["kind"]): Promise<SyncState | undefined> {
    return this.db.run([STORES.sync], "readonly", (tx) =>
      requestResult<SyncState | undefined>(tx.objectStore(STORES.sync).get([profileId, kind])));
  }
}
