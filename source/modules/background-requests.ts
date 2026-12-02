import { DatabaseBlockedError } from "../core/database/connection.ts";
import { parseRequest } from "../core/messaging.ts";
import type { Response } from "../core/messaging.ts";
import { resolvePageProfile } from "../core/profile.ts";
import { ProfileBindingConflictError } from "../core/settings.ts";
import type { Settings } from "../core/settings.ts";
import { KINOPOISK_ORIGIN, parseRatingsRoute } from "../core/ratings-route.ts";
import { CollectionOperationError } from "../core/rating-sync.ts";
import type { CollectionSummary, RatingSync } from "../core/rating-sync.ts";
import type { MetadataSync } from "../core/metadata-sync.ts";
import type { Collections } from "../core/database/collections.ts";
import { exportCollection, importCollection } from "../core/collection-file.ts";
import { summarizeRatings } from "../core/collection-stats.ts";
import { collectionWorks } from "../core/collection-filter.ts";

const INVALID_REQUEST = { type: "error", code: "invalid-request" } as const;

async function collectionSummary(sync: RatingSync, metadata: MetadataSync, profileId: string): Promise<CollectionSummary> {
    const [summary, state] = await Promise.all([sync.summary(profileId), metadata.read(profileId)]);
    if (!state) return summary;
    return {
        ...summary,
        canResume: summary.canResume || state.status === "running" || state.status === "paused",
        metadata: { processed: state.processed, total: state.total, errors: state.errors },
    };
}

export async function handleRequest(
    message: unknown,
    sender: ExtensionMessageSender,
    settings: Settings,
    sync: RatingSync,
    collections: Collections,
    metadata: MetadataSync,
): Promise<Response> {
    if (sender.id !== chrome.runtime.id || !sender.url) return INVALID_REQUEST;
    const request = parseRequest(message);
    if (!request) return INVALID_REQUEST;

    try {
        if ("pageUrl" in request) {
            // The sender URL can retain the original document path after pushState.
            if (sender.frameId !== 0 || new URL(sender.url).origin !== KINOPOISK_ORIGIN) return INVALID_REQUEST;
            const route = parseRatingsRoute(request.pageUrl);
            if (!route) return INVALID_REQUEST;
            if (request.type === "bind-page-profile") {
                if (route.profile.kind !== "alias") return INVALID_REQUEST;
                if (await settings.isPanelVisible()) await settings.bindProfile(route.profile.value, request.profileId);
            }
            const observed = "observedProfileId" in request ? request.observedProfileId : undefined;
            const profile = await resolvePageProfile(
                route.profile, settings, observed, request.type !== "sync-pause" && request.type !== "metadata-pause",
            );
            if (request.type === "page-profile" || request.type === "bind-page-profile") {
                return {
                    type: "page-profile", profile,
                    summary: profile.kind === "resolved" ? await collectionSummary(sync, metadata, profile.profileId) : null,
                };
            }
            if (profile.kind !== "resolved" || request.expectedProfileId !== profile.profileId) return INVALID_REQUEST;
            const { profileId } = profile;
            switch (request.type) {
                case "sync-start": {
                    const state = await metadata.read(profileId);
                    const resume = state?.status === "running" || state?.status === "paused";
                    return { type: request.type, progress: resume ? null : await sync.begin(profileId, request.pageUrl) };
                }
                case "sync-page":
                    return {
                        type: request.type,
                        summary: await sync.append(profileId, request.token, request.url, request.nextUrl, request.entries, request.range),
                    };
                case "sync-renew":
                    await sync.renew(profileId, request.token);
                    return { type: request.type };
                case "sync-pause":
                    await sync.pause(profileId, request.token, request.availableAt, request.reset);
                    return { type: request.type, summary: await collectionSummary(sync, metadata, profileId) };
                case "metadata-start":
                    return { type: request.type, run: await metadata.begin(profileId) };
                case "metadata-save":
                    return { type: request.type, progress: await metadata.record(profileId, request.token, request.index, request.metadata) };
                case "metadata-pause":
                    await metadata.pause(profileId, request.token, request.availableAt);
                    return { type: request.type, summary: await collectionSummary(sync, metadata, profileId) };
                case "export-ratings": {
                    const entries = await collections.listRatedWorks(profileId, true);
                    return { type: request.type, json: exportCollection(profileId, entries) };
                }
                case "collection-stats":
                    return { type: request.type, stats: summarizeRatings(await collections.listRatedWorks(profileId, true)) };
                case "collection-works":
                    return { type: request.type, works: collectionWorks(await collections.listRatedWorks(profileId, true)) };
                case "import-ratings": {
                    const entries = importCollection(request.json, profileId);
                    if (!entries || entries === "wrong-profile") {
                        return { type: "error", code: entries === "wrong-profile" ? entries : "invalid-file" };
                    }
                    const { added } = await sync.import(profileId, entries);
                    return { type: request.type, added, summary: await collectionSummary(sync, metadata, profileId) };
                }
            }
        }

        const optionsPage = chrome.runtime.getManifest().options_ui?.page;
        if (!optionsPage || sender.url !== chrome.runtime.getURL(optionsPage)) return INVALID_REQUEST;
        if (request.type === "set-panel-visibility") await settings.setPanelVisibility(request.visible);
        if (request.type === "remove-profile-binding") await settings.removeBinding(request.alias);
        return { type: "settings", settings: await settings.read() };
    } catch (error) {
        if (error instanceof CollectionOperationError) return { type: "error", code: error.code };
        if (error instanceof ProfileBindingConflictError) return { type: "error", code: "binding-conflict" };
        if (error instanceof DatabaseBlockedError) return { type: "error", code: "storage-blocked" };
        if (error instanceof DOMException && error.name === "QuotaExceededError") {
            return { type: "error", code: "storage-full" };
        }
        console.error("Cinemetrics request failed", error);
        return { type: "error", code: "storage-unavailable" };
    }
}
