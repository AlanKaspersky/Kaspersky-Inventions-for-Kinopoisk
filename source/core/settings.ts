import { isProfileAlias, isProfileId, isRecord } from "./validation.ts";
import { requestResult, STORES } from "./database/connection.ts";
import type { DatabaseConnection } from "./database/connection.ts";
import type { Profile } from "./database/models.ts";

const SHOW_PANEL_KEY = "showRatingsPanel";
const BINDING_PREFIX = "profileAlias:";

export interface ProfileBinding {
  alias: string;
  profileId: string;
}

export interface SettingsSnapshot {
  showRatingsPanel: boolean;
  bindings: ProfileBinding[];
}

export class ProfileBindingConflictError extends Error {
  override name = "ProfileBindingConflictError";
}

function readPanelVisibility(record: unknown): boolean {
  return isRecord(record) && record.key === SHOW_PANEL_KEY && typeof record.value === "boolean"
    ? record.value
    : true;
}

function parseBinding(record: unknown): ProfileBinding | null {
  if (!isRecord(record) || typeof record.key !== "string" ||
    !record.key.startsWith(BINDING_PREFIX) || !isProfileId(record.value)) return null;
  const alias = record.key.slice(BINDING_PREFIX.length);
  return isProfileAlias(alias) ? { alias, profileId: record.value } : null;
}

async function registerProfile(store: IDBObjectStore, profileId: string): Promise<void> {
  const existing = await requestResult(store.getKey(profileId));
  if (existing === undefined) store.add({ profileId } satisfies Profile);
}

export class Settings {
  private readonly db: DatabaseConnection;

  constructor(db: DatabaseConnection) {
    this.db = db;
  }

  read(): Promise<SettingsSnapshot> {
    return this.db.run([STORES.settings], "readonly", async (tx) => {
      const records = await requestResult<unknown[]>(tx.objectStore(STORES.settings).getAll());
      const panel = records.find((record) => isRecord(record) && record.key === SHOW_PANEL_KEY);
      return {
        showRatingsPanel: readPanelVisibility(panel),
        bindings: records.flatMap((record) => {
          const binding = parseBinding(record);
          return binding ? [binding] : [];
        }),
      };
    });
  }

  isPanelVisible(): Promise<boolean> {
    return this.db.run([STORES.settings], "readonly", async (tx) => {
      const record = await requestResult<unknown>(tx.objectStore(STORES.settings).get(SHOW_PANEL_KEY));
      return readPanelVisibility(record);
    });
  }

  setPanelVisibility(visible: boolean): Promise<void> {
    return this.db.run([STORES.settings], "readwrite", (tx) => {
      tx.objectStore(STORES.settings).put({ key: SHOW_PANEL_KEY, value: visible });
    });
  }

  readBinding(alias: string): Promise<ProfileBinding | null> {
    return this.db.run([STORES.settings], "readonly", async (tx) => {
      const record = await requestResult<unknown>(tx.objectStore(STORES.settings).get(BINDING_PREFIX + alias));
      return parseBinding(record);
    });
  }

  async registerProfile(profileId: string): Promise<void> {
    if (!isProfileId(profileId)) throw new TypeError("Invalid profile ID");
    return this.db.run([STORES.profiles], "readwrite", (tx) =>
      registerProfile(tx.objectStore(STORES.profiles), profileId));
  }

  async bindProfile(alias: string, profileId: string): Promise<void> {
    if (!isProfileAlias(alias) || !isProfileId(profileId)) throw new TypeError("Invalid profile binding");
    return this.db.run([STORES.profiles, STORES.settings], "readwrite", async (tx) => {
      const store = tx.objectStore(STORES.settings);
      const key = BINDING_PREFIX + alias;
      const existing = parseBinding(await requestResult<unknown>(store.get(key)));
      if (existing && existing.profileId !== profileId) {
        throw new ProfileBindingConflictError("Alias already bound to another profile");
      }
      await registerProfile(tx.objectStore(STORES.profiles), profileId);
      if (!existing) store.put({ key, value: profileId });
    });
  }

  async removeBinding(alias: string): Promise<void> {
    if (!isProfileAlias(alias)) throw new TypeError("Invalid profile alias");
    return this.db.run([STORES.settings], "readwrite", (tx) => {
      tx.objectStore(STORES.settings).delete(BINDING_PREFIX + alias);
    });
  }
}
