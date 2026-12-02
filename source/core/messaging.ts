import { parseRatingsRoute } from "./ratings-route.ts";
import { isProfileAlias, isProfileId, isRecord } from "./validation.ts";
import type { PageProfile } from "./profile.ts";
import type { SettingsSnapshot } from "./settings.ts";
import { MAX_IMPORT_BYTES, readRatingEntries } from "./collection-file.ts";
import type { RatedWork } from "./database/models.ts";
import type { CollectionSummary, SyncProgress } from "./rating-sync.ts";
import type { CollectionStats } from "./collection-stats.ts";

export interface PageTarget {
    pageUrl: string;
    observedProfileId?: string;
    expectedProfileId?: string;
}

export type Request =
    | (PageTarget & { type: "page-profile" | "sync-start" | "export-ratings" | "collection-stats" })
    | { type: "bind-page-profile"; pageUrl: string; profileId: string }
    | (PageTarget & { type: "sync-page"; token: string; url: string; nextUrl: string | null; entries: RatedWork[] })
    | (PageTarget & { type: "sync-pause"; token: string; availableAt: number; reset: boolean })
    | (PageTarget & { type: "import-ratings"; json: string })
    | { type: "settings" }
    | { type: "set-panel-visibility"; visible: boolean }
    | { type: "remove-profile-binding"; alias: string };

export type ErrorCode =
    | "invalid-request"
    | "binding-conflict"
    | "storage-blocked"
    | "storage-full"
    | "storage-unavailable"
    | "invalid-file"
    | "wrong-profile"
    | "empty-collection"
    | "changed-list"
    | "rate-limit"
    | "busy";

export type Response =
    | { type: "page-profile"; profile: PageProfile; summary: CollectionSummary | null }
    | { type: "settings"; settings: SettingsSnapshot }
    | { type: "sync-start"; progress: SyncProgress }
    | { type: "sync-page"; summary: CollectionSummary | null }
    | { type: "sync-pause"; summary: CollectionSummary }
    | { type: "export-ratings"; json: string }
    | { type: "collection-stats"; stats: CollectionStats }
    | { type: "import-ratings"; added: number; summary: CollectionSummary }
    | { type: "error"; code: ErrorCode };

function pageTarget(value: Record<string, unknown>): PageTarget | null {
    if (typeof value.pageUrl !== "string" || !parseRatingsRoute(value.pageUrl)) return null;
    const target: PageTarget = { pageUrl: value.pageUrl };
    if (isProfileId(value.observedProfileId)) target.observedProfileId = value.observedProfileId;
    if (isProfileId(value.expectedProfileId)) target.expectedProfileId = value.expectedProfileId;
    return target;
}

function isCount(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isToken(value: unknown): value is string {
    return typeof value === "string" && /^[0-9a-f-]{36}$/.test(value);
}

export function parseRequest(value: unknown): Request | null {
    if (!isRecord(value)) return null;
    switch (value.type) {
        case "page-profile":
        case "sync-start":
        case "export-ratings": {
            const target = pageTarget(value);
            return target ? { ...target, type: value.type } : null;
        }
        case "collection-stats": {
            const target = pageTarget(value);
            return target ? { ...target, type: value.type } : null;
        }
        case "sync-page": {
            const target = pageTarget(value);
            const entries = readRatingEntries(value.entries);
            return target && entries && isToken(value.token) && typeof value.url === "string" &&
                (value.nextUrl === null || typeof value.nextUrl === "string")
                ? { ...target, type: value.type, entries, token: value.token, url: value.url, nextUrl: value.nextUrl }
                : null;
        }
        case "sync-pause": {
            const target = pageTarget(value);
            return target && isToken(value.token) && isCount(value.availableAt) && typeof value.reset === "boolean"
                ? { ...target, type: value.type, token: value.token, availableAt: value.availableAt, reset: value.reset }
                : null;
        }
        case "import-ratings": {
            const target = pageTarget(value);
            return target && typeof value.json === "string" && value.json.length <= MAX_IMPORT_BYTES
                ? { ...target, type: value.type, json: value.json }
                : null;
        }
        case "bind-page-profile": {
            if (typeof value.pageUrl !== "string") return null;
            const route = parseRatingsRoute(value.pageUrl);
            if (!route) return null;
            return route.profile.kind === "alias" && isProfileId(value.profileId)
                ? { type: value.type, pageUrl: value.pageUrl, profileId: value.profileId }
                : null;
        }
        case "settings":
            return { type: value.type };
        case "set-panel-visibility":
            return typeof value.visible === "boolean" ? { type: value.type, visible: value.visible } : null;
        case "remove-profile-binding":
            return isProfileAlias(value.alias) ? { type: value.type, alias: value.alias } : null;
        default:
            return null;
    }
}

function isSummary(value: unknown): value is CollectionSummary {
    return isRecord(value) && isCount(value.count) && typeof value.canResume === "boolean";
}

function isProgress(value: unknown): value is SyncProgress {
    return isRecord(value) && isToken(value.token) && typeof value.nextUrl === "string" &&
        isCount(value.pages) && isCount(value.works);
}

function isStats(value: unknown): value is CollectionStats {
    return isRecord(value) && isCount(value.count) && isCount(value.films) && isCount(value.series) &&
        (value.average === null || (typeof value.average === "number" && value.average >= 1 && value.average <= 10));
}

function isPageProfile(value: unknown): value is PageProfile {
    return (
        isRecord(value) &&
        (value.kind === "hidden" ||
            (value.kind === "resolved" && isProfileId(value.profileId)) ||
            (value.kind === "unresolved" && isProfileAlias(value.alias)))
    );
}

function isSettingsSnapshot(value: unknown): value is SettingsSnapshot {
    return (
        isRecord(value) &&
        typeof value.showRatingsPanel === "boolean" &&
        Array.isArray(value.bindings) &&
        value.bindings.every(
            (binding: unknown) => isRecord(binding) && isProfileAlias(binding.alias) && isProfileId(binding.profileId),
        )
    );
}

export async function sendRequest(request: Request): Promise<Response> {
    const value = await chrome.runtime.sendMessage(request);
    if (isRecord(value)) {
        if (value.type === "page-profile" && isPageProfile(value.profile) &&
            (value.summary === null || isSummary(value.summary))) {
            return { type: value.type, profile: value.profile, summary: value.summary };
        }
        if (value.type === "settings" && isSettingsSnapshot(value.settings)) {
            return { type: value.type, settings: value.settings };
        }
        if (value.type === "sync-start" && isProgress(value.progress)) return { type: value.type, progress: value.progress };
        if (value.type === "sync-page" && (value.summary === null || isSummary(value.summary))) {
            return { type: value.type, summary: value.summary };
        }
        if (value.type === "sync-pause" && isSummary(value.summary)) return { type: value.type, summary: value.summary };
        if (value.type === "export-ratings" && typeof value.json === "string") return { type: value.type, json: value.json };
        if (value.type === "collection-stats" && isStats(value.stats)) return { type: value.type, stats: value.stats };
        if (value.type === "import-ratings" && isCount(value.added) && isSummary(value.summary)) {
            return { type: value.type, added: value.added, summary: value.summary };
        }
        if (value.type === "error") {
            switch (value.code) {
                case "invalid-request":
                case "binding-conflict":
                case "storage-blocked":
                case "storage-full":
                case "storage-unavailable":
                case "invalid-file":
                case "wrong-profile":
                case "empty-collection":
                case "changed-list":
                case "rate-limit":
                case "busy":
                    return { type: value.type, code: value.code };
            }
        }
    }
    throw new Error("Unexpected response from the extension");
}
