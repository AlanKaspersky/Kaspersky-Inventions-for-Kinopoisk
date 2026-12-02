import { parseRatingsRoute } from "./ratings-route.ts";
import { isProfileAlias, isProfileId, isRecord, isWorkId } from "./validation.ts";
import type { PageProfile } from "./profile.ts";
import type { SettingsSnapshot } from "./settings.ts";
import { MAX_IMPORT_BYTES, readRatingEntries } from "./collection-file.ts";
import type { RatedWork } from "./database/models.ts";
import type { CollectionSummary, SyncProgress } from "./rating-sync.ts";
import type { CollectionStats } from "./collection-stats.ts";
import type { CollectionWork } from "./collection-filter.ts";
import type { CollectionAnalytics } from "./collection-analytics.ts";
import { AGE_LIMITS, FILM_MINUTE_LIMITS, GENRE_MATRIX_LIMIT } from "./collection-details.ts";
import type { CollectionDetails } from "./collection-details.ts";
import type { MetadataProgress, MetadataRun } from "./metadata-sync.ts";
import type { WorkMetadata } from "./database/models.ts";
import { readWorkMetadata, readWorkReference } from "./work-metadata.ts";
import type { RatingRange } from "./rating-list.ts";
import { isLocalRatingDate, isUserRating } from "./rating-list.ts";

export interface PageTarget {
    pageUrl: string;
    observedProfileId?: string;
    expectedProfileId?: string;
}

export type Request =
    | (PageTarget & { type: "page-profile" | "sync-start" | "export-ratings" | "collection-stats" | "collection-works" | "metadata-start" })
    | { type: "bind-page-profile"; pageUrl: string; profileId: string }
    | (PageTarget & { type: "sync-page"; token: string; url: string; nextUrl: string | null; entries: RatedWork[]; range: RatingRange | null })
    | (PageTarget & { type: "sync-renew"; token: string })
    | (PageTarget & { type: "sync-pause"; token: string; availableAt: number; reset: boolean })
    | (PageTarget & { type: "metadata-save"; token: string; index: number; metadata: WorkMetadata })
    | (PageTarget & { type: "metadata-pause"; token: string; availableAt: number })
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
    | { type: "sync-start"; progress: SyncProgress | null }
    | { type: "sync-page"; summary: CollectionSummary | null }
    | { type: "sync-renew" }
    | { type: "sync-pause"; summary: CollectionSummary }
    | { type: "metadata-start"; run: MetadataRun }
    | { type: "metadata-save"; progress: MetadataProgress }
    | { type: "metadata-pause"; summary: CollectionSummary }
    | { type: "export-ratings"; json: string }
    | { type: "collection-stats"; stats: CollectionStats }
    | { type: "collection-works"; works: CollectionWork[] }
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

function isRatingRange(value: unknown): value is RatingRange {
    return isRecord(value) && isCount(value.first) && isCount(value.last) && isCount(value.total);
}

export function parseRequest(value: unknown): Request | null {
    if (!isRecord(value)) return null;
    switch (value.type) {
        case "page-profile":
        case "sync-start":
        case "metadata-start":
        case "export-ratings":
        case "collection-stats":
        case "collection-works": {
            const target = pageTarget(value);
            return target ? { ...target, type: value.type } : null;
        }
        case "sync-page": {
            const target = pageTarget(value);
            const entries = readRatingEntries(value.entries);
            return target && entries && isToken(value.token) && typeof value.url === "string" &&
                (value.nextUrl === null || typeof value.nextUrl === "string") &&
                (value.range === null || isRatingRange(value.range))
                ? { ...target, type: value.type, entries, token: value.token, url: value.url, nextUrl: value.nextUrl, range: value.range }
                : null;
        }
        case "sync-renew": {
            const target = pageTarget(value);
            return target && isToken(value.token) ? { ...target, type: value.type, token: value.token } : null;
        }
        case "metadata-save": {
            const target = pageTarget(value);
            const metadata = readWorkMetadata(value.metadata);
            return target && metadata && metadata.status !== "pending" && isToken(value.token) && isCount(value.index)
                ? { ...target, type: value.type, metadata, token: value.token, index: value.index } : null;
        }
        case "metadata-pause": {
            const target = pageTarget(value);
            return target && isToken(value.token) && isCount(value.availableAt)
                ? { ...target, type: value.type, token: value.token, availableAt: value.availableAt } : null;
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
    return isRecord(value) && isCount(value.count) && typeof value.canResume === "boolean" &&
        (value.missingDates === undefined || isCount(value.missingDates)) &&
        (value.removed === undefined || isCount(value.removed)) &&
        (value.reconciled === undefined || typeof value.reconciled === "boolean") &&
        (value.metadata === undefined || isMetadataProgress(value.metadata));
}

function isMetadataProgress(value: unknown): value is MetadataProgress {
    return isRecord(value) && isCount(value.total) && isCount(value.processed) && isCount(value.errors) &&
        value.processed <= value.total && value.errors <= value.processed;
}

function isMetadataRun(value: unknown): value is MetadataRun {
    return isRecord(value) && isToken(value.token) && Array.isArray(value.pending) &&
        value.pending.every((work: unknown) => !!readWorkReference(work)) && isMetadataProgress(value);
}

function isProgress(value: unknown): value is SyncProgress {
    return isRecord(value) && isToken(value.token) && typeof value.nextUrl === "string" &&
        isCount(value.pages) && isCount(value.works);
}

function isAverage(value: unknown): value is number {
    return typeof value === "number" && value > 0 && value <= 10;
}

function isScoredWork(value: unknown): boolean {
    return isRecord(value) && typeof value.kinopoiskId === "number" && isWorkId(value.kinopoiskId) &&
        (value.type === "film" || value.type === "series" || value.type === "unknown") &&
        typeof value.title === "string" && isUserRating(value.score);
}

function isNamedStats(value: Record<string, unknown>): boolean {
    return typeof value.name === "string" && isCount(value.count) && value.count > 0 && isAverage(value.average);
}

function isCollectionWork(value: unknown): value is CollectionWork {
    return isRecord(value) && isScoredWork(value) && (value.ratedAt === null ||
        (typeof value.ratedAt === "string" && isLocalRatingDate(value.ratedAt))) &&
        Array.isArray(value.genres) && value.genres.every((genre: unknown) => typeof genre === "string");
}

function isCorrelation(value: unknown): boolean {
    return value === null || (typeof value === "number" && Math.abs(value) <= 1);
}

function isPeopleStats(value: unknown): boolean {
    return Array.isArray(value) && value.every((person: unknown) => isRecord(person) && isNamedStats(person) &&
        (person.kinopoiskPersonId === null || (typeof person.kinopoiskPersonId === "number" && isWorkId(person.kinopoiskPersonId))));
}

function isAudienceStats(value: unknown): boolean {
    return isRecord(value) && isCount(value.count) && value.count > 0 && isCount(value.above) &&
        isCount(value.below) && isCount(value.equal) && value.above + value.below + value.equal === value.count &&
        isAverage(value.personalAverage) && isAverage(value.audienceAverage) &&
        isCorrelation(value.pearson) && isCorrelation(value.spearman) &&
        typeof value.difference === "number" && Math.abs(value.difference) <= 10 && Array.isArray(value.extremes) &&
        value.extremes.every((entry: unknown) => isRecord(entry) && isScoredWork(entry) && isAverage(entry.audience) &&
            typeof entry.delta === "number" && Math.abs(entry.delta) <= 10);
}

function isRatingAggregate(value: unknown): value is Record<string, unknown> & { count: number } {
    return isRecord(value) && isCount(value.count) && (value.count === 0 ? value.average === null : isAverage(value.average));
}

function isRecordPeriod(value: unknown, dateSuffix: string): boolean {
    return value === null || (isRecord(value) && isCount(value.count) && value.count > 0 &&
        typeof value.period === "string" && isLocalRatingDate(`${value.period}${dateSuffix}T00:00:00`));
}

function isCollectionRecords(value: unknown): boolean {
    return isRecord(value) && isRecordPeriod(value.day, "") && isRecordPeriod(value.month, "-01") &&
        (value.year === null || (isRecord(value.year) && isCount(value.year.year) && value.year.year > 0 &&
            value.year.year <= 9999 && isCount(value.year.count) && value.year.count > 0)) &&
        (value.longestPause === null || isCount(value.longestPause)) &&
        (value.oldestFilm === null || (isRecord(value.oldestFilm) && typeof value.oldestFilm.kinopoiskId === "number" &&
            isWorkId(value.oldestFilm.kinopoiskId) && isCount(value.oldestFilm.year) && value.oldestFilm.year > 0 &&
            value.oldestFilm.year <= 9999 && typeof value.oldestFilm.title === "string"));
}

function isCollectionDetails(value: unknown): value is CollectionDetails {
    if (!isRecord(value) || !isRecord(value.matrix) || !isRecord(value.runtime)) return false;
    const { genres, cells } = value.matrix;
    return Array.isArray(value.eras) && value.eras.every((era: unknown) => isRatingAggregate(era) &&
        (era.start === null || (isCount(era.start) && era.start >= 1990 && era.start <= 9990 && era.start % 10 === 0)) &&
        (era.count ? isCount(era.lastRelease) && era.lastRelease > 0 && era.lastRelease <= 9999 : era.lastRelease === null)) &&
        Array.isArray(genres) && genres.length <= GENRE_MATRIX_LIMIT && genres.every((name: unknown) => typeof name === "string") &&
        Array.isArray(cells) && cells.length === genres.length && cells.every((row: unknown) =>
            Array.isArray(row) && row.length === genres.length && row.every(isRatingAggregate)) &&
        Array.isArray(value.hours) && value.hours.length === 24 && value.hours.every(isCount) &&
        Array.isArray(value.ages) && value.ages.length === AGE_LIMITS.length && value.ages.every(isCount) &&
        typeof value.runtime.totalMinutes === "number" && Number.isFinite(value.runtime.totalMinutes) && value.runtime.totalMinutes >= 0 &&
        Array.isArray(value.runtime.groups) && value.runtime.groups.length === FILM_MINUTE_LIMITS.length &&
        value.runtime.groups.every(isRatingAggregate) && isCollectionRecords(value.records);
}

function isAnalytics(value: unknown): value is CollectionAnalytics {
    return isRecord(value) && (value.median === null || isAverage(value.median)) &&
        isCount(value.countryCoverage) && Array.isArray(value.countries) && value.countries.every((country: unknown) =>
            isRecord(country) && isNamedStats(country) && isCount(country.count) && isCount(country.high) && country.high <= country.count) &&
        Array.isArray(value.scores) && value.scores.length === 10 && value.scores.every((bucket: unknown, index: number) =>
            isRecord(bucket) && bucket.score === index + 1 && Array.isArray(bucket.works) && bucket.works.every(isScoredWork)) &&
        Array.isArray(value.genres) && value.genres.every((genre: unknown) => isRecord(genre) && isNamedStats(genre) &&
            Array.isArray(genre.workIds) && genre.workIds.length === genre.count &&
            genre.workIds.every((id: unknown) => typeof id === "number" && isWorkId(id))) &&
        Array.isArray(value.annual) && value.annual.every((year: unknown) => isRecord(year) && isCount(year.year) &&
            year.year > 0 && year.year <= 9999 && isCount(year.count) && year.count > 0 &&
            isCount(year.cumulative) && year.cumulative >= year.count && isAverage(year.average)) &&
        isPeopleStats(value.directors) && isPeopleStats(value.actors) && (value.audience === null || isAudienceStats(value.audience)) &&
        isCollectionDetails(value.details);
}

function isStats(value: unknown): value is CollectionStats {
    return isRecord(value) && isCount(value.count) && isCount(value.films) && isCount(value.series) &&
        (value.average === null || (typeof value.average === "number" && value.average >= 1 && value.average <= 10)) &&
        isAnalytics(value.analytics) &&
        Array.isArray(value.activity) && value.activity.every((day: unknown) =>
            isRecord(day) && typeof day.date === "string" && isLocalRatingDate(`${day.date}T00:00:00`) &&
            Array.isArray(day.ratings) && day.ratings.length > 0 && day.ratings.every((rating: unknown) =>
                isRecord(rating) && isScoredWork(rating) && typeof rating.time === "string" &&
                isLocalRatingDate(`${day.date}T${rating.time}`)));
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
        if (value.type === "sync-start" && (value.progress === null || isProgress(value.progress))) {
            return { type: value.type, progress: value.progress };
        }
        if (value.type === "sync-page" && (value.summary === null || isSummary(value.summary))) {
            return { type: value.type, summary: value.summary };
        }
        if (value.type === "sync-renew") return { type: value.type };
        if (value.type === "sync-pause" && isSummary(value.summary)) return { type: value.type, summary: value.summary };
        if (value.type === "metadata-start" && isMetadataRun(value.run)) return { type: value.type, run: value.run };
        if (value.type === "metadata-save" && isMetadataProgress(value.progress)) return { type: value.type, progress: value.progress };
        if (value.type === "metadata-pause" && isSummary(value.summary)) return { type: value.type, summary: value.summary };
        if (value.type === "export-ratings" && typeof value.json === "string") return { type: value.type, json: value.json };
        if (value.type === "collection-stats" && isStats(value.stats)) return { type: value.type, stats: value.stats };
        if (value.type === "collection-works" && Array.isArray(value.works) && value.works.every(isCollectionWork)) {
            return { type: value.type, works: value.works };
        }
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
