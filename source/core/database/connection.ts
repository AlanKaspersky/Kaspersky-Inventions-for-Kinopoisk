export const DATABASE_NAME = "cinemetrics";
export const DATABASE_VERSION = 2;

export const STORES = {
  profiles: "profiles",
  works: "works",
  ratings: "userRatings",
  metadata: "workMetadata",
  sync: "syncStates",
  ratingPages: "ratingPages",
  settings: "settings",
} as const;

export const RATINGS_BY_PROFILE = "byProfile";
type StoreName = (typeof STORES)[keyof typeof STORES];

export class DatabaseBlockedError extends Error {
  override name = "DatabaseBlockedError";
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DATABASE_VERSION);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new DatabaseBlockedError("Database upgrade is blocked by another connection"));
    };
    request.onerror = () => reject(request.error ?? new Error("Unable to open IndexedDB"));
    request.onupgradeneeded = ({ oldVersion }) => {
      if (blocked) {
        request.transaction?.abort();
        return;
      }
      if (oldVersion < 1) {
        const db = request.result;
        db.createObjectStore(STORES.profiles, { keyPath: "profileId" });
        db.createObjectStore(STORES.works, { keyPath: "kinopoiskId" });
        db.createObjectStore(STORES.ratings, { keyPath: ["profileId", "kinopoiskId"] })
          .createIndex(RATINGS_BY_PROFILE, "profileId");
        db.createObjectStore(STORES.metadata, { keyPath: "kinopoiskId" });
        db.createObjectStore(STORES.sync, { keyPath: ["profileId", "kind"] });
        db.createObjectStore(STORES.settings, { keyPath: "key" });
      }
      if (oldVersion < 2) {
        request.result.createObjectStore(STORES.ratingPages, { keyPath: ["profileId", "page"] });
      }
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

export class DatabaseConnection {
  private readonly factory: IDBFactory;
  private readonly name: string;
  private opening: Promise<IDBDatabase> | undefined;

  constructor(factory = indexedDB, name = DATABASE_NAME) {
    this.factory = factory;
    this.name = name;
  }

  private getDatabase(): Promise<IDBDatabase> {
    if (this.opening) return this.opening;
    const opening = openDatabase(this.factory, this.name).then((db) => {
      const release = () => {
        db.close();
        if (this.opening === opening) this.opening = undefined;
      };
      db.onversionchange = release;
      db.onclose = release;
      return db;
    }, (error: unknown) => {
      if (this.opening === opening) this.opening = undefined;
      throw error;
    });
    this.opening = opening;
    return opening;
  }

  async close(): Promise<void> {
    const opening = this.opening;
    if (!opening) return;
    const db = await opening;
    if (this.opening === opening) this.opening = undefined;
    db.close();
  }

  async run<T>(
    stores: readonly StoreName[],
    mode: IDBTransactionMode,
    operation: (transaction: IDBTransaction) => T | Promise<T>,
  ): Promise<T> {
    const db = await this.getDatabase();
    const tx = db.transaction(stores, mode);
    const committed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new DOMException("IndexedDB transaction aborted", "AbortError"));
    });
    try {
      const [result] = await Promise.all([operation(tx), committed]);
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch (abortError) {
        if (!(abortError instanceof DOMException) || abortError.name !== "InvalidStateError") throw abortError;
      }
      // The transaction may have rejected before the operation returned a promise.
      await committed.catch(() => undefined);
      throw error;
    }
  }
}
