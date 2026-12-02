import { isLocalRatingDate, isUserRating } from "./rating-list.ts";
import { isRecord, isWorkId } from "./validation.ts";
import type { RatedWork } from "./database/models.ts";
import { normalizeWorkMetadata, readListFacts, readWorkMetadata, readWorkReference } from "./work-metadata.ts";

const FORMAT = "cinemetrics-ratings";
export const MAX_IMPORT_BYTES = 24 * 1024 * 1024;

export function readRatingEntries(input: unknown, legacySyncedAt?: string): RatedWork[] | null {
    if (!Array.isArray(input)) return null;
    const entries: RatedWork[] = [];
    const seen = new Set<number>();
    for (const candidate of input as unknown[]) {
        if (!isRecord(candidate)) return null;
        const work = legacySyncedAt === undefined ? candidate.work : candidate;
        const rating = legacySyncedAt === undefined ? candidate.rating : candidate;
        if (!isRecord(work) || !isRecord(rating)) return null;
        const id = work.kinopoiskId;
        const type = work.type;
        const title = work.title;
        const syncedAt = legacySyncedAt ?? rating.syncedAt;
        if (typeof id !== "number" || !isWorkId(id) || id !== rating.kinopoiskId || seen.has(id) ||
            (type !== "film" && type !== "series" && type !== "unknown") ||
            typeof title !== "string" || !title.trim() || !isUserRating(rating.userRating) ||
            typeof syncedAt !== "string" || !Number.isFinite(Date.parse(syncedAt))) return null;
        const date = rating.ratedAt;
        if (date != null && (typeof date !== "string" || !isLocalRatingDate(date))) return null;
        const position = rating.position ?? (isRecord(rating.votePageData) ? rating.votePageData.position : undefined);
        const year = work.year;
        const listFacts = readListFacts(work.listFacts ?? work.votePageData ?? (legacySyncedAt !== undefined ? work : undefined));
        const reference = readWorkReference(work);
        const metadata = legacySyncedAt !== undefined && reference && isRecord(candidate.metadata)
            ? normalizeWorkMetadata(candidate.metadata, reference,
                typeof candidate.metadataFetchedAt === "string" ? candidate.metadataFetchedAt : null)
            : readWorkMetadata(candidate.metadata);
        seen.add(id);
        entries.push({
            work: {
                kinopoiskId: id,
                type,
                title: title.trim(),
                originalTitle: typeof work.originalTitle === "string" ? work.originalTitle : null,
                year: typeof year === "number" && Number.isInteger(year) && year > 0 ? year : null,
                ...(listFacts ? { listFacts } : {}),
            },
            rating: {
                kinopoiskId: id,
                userRating: rating.userRating,
                ratedAt: typeof date === "string" ? date : null,
                ratedAtRaw: typeof rating.ratedAtRaw === "string" ? rating.ratedAtRaw : null,
                position: typeof position === "number" && isWorkId(position) ? position : null,
                syncedAt,
            },
            ...(metadata?.kinopoiskId === id ? { metadata } : {}),
        });
    }
    return entries;
}

export function exportCollection(profileId: string, entries: readonly RatedWork[]): string {
    return JSON.stringify({ format: FORMAT, version: 1, profileId, entries }, null, 2);
}

export function importCollection(
    text: string, profileId: string,
): RatedWork[] | "wrong-profile" | null {
    let input: unknown;
    try {
        input = JSON.parse(text);
    } catch (error) {
        if (error instanceof SyntaxError) return null;
        throw error;
    }
    if (Array.isArray(input)) return readRatingEntries(input, new Date().toISOString());
    if (!isRecord(input) || input.format !== FORMAT || input.version !== 1) return null;
    return input.profileId === profileId ? readRatingEntries(input.entries) : "wrong-profile";
}
