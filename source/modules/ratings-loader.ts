import { sendRequest } from "../core/messaging.ts";
import type { PageTarget, Response as ExtensionResponse } from "../core/messaging.ts";
import { parseRatingsPage, ratingsPageNumber } from "../core/rating-list.ts";
import { RATINGS_LEASE_MS } from "../core/rating-sync.ts";
import type { CollectionSummary } from "../core/rating-sync.ts";
import { ERROR_TEXT } from "../core/text.ts";
import { delay, INTERVAL_MS, loadDocument, RatingsLoadError, retryTransient } from "./kinopoisk-loader.ts";

const FIRST_BAD_REQUEST_DELAY_MS = 5_000;
const MAX_BAD_REQUEST_DELAY_MS = 120_000;

function failure(response: ExtensionResponse): RatingsLoadError {
    return response.type === "error"
        ? new RatingsLoadError(ERROR_TEXT[response.code], { reset: response.code === "changed-list" })
        : new RatingsLoadError(ERROR_TEXT["invalid-request"]);
}

async function fetchPage(
    url: string, profileId: string, signal: AbortSignal, report: (seconds: number, reason: string) => void,
    renew: () => Promise<void>,
) {
    const number = ratingsPageNumber(url, profileId);
    if (number === null) throw new RatingsLoadError(ERROR_TEXT["changed-list"], { reset: true });
    let backoff = FIRST_BAD_REQUEST_DELAY_MS;
    for (;;) {
        try {
            return await retryTransient(async (finalAttempt) => {
                const result = await loadDocument(url, signal);
                const page = ratingsPageNumber(result.url, profileId) === number
                    ? parseRatingsPage(result.document, result.url, profileId, new Date().toISOString()) : null;
                if (!page) throw new RatingsLoadError(ERROR_TEXT["changed-list"], { reset: true });
                if (!finalAttempt && page.entries.some(({ rating }) => rating.ratedAt === null)) {
                    throw new RatingsLoadError("Кинопоиск вернул страницу без части дат.", { transient: true });
                }
                return page;
            }, signal, report);
        } catch (error) {
            if (!(error instanceof RatingsLoadError) || error.status !== 400) throw error;
            const now = Date.now();
            const deadline = Math.max(now + backoff, error.availableAt);
            report(Math.ceil((deadline - now) / 1000), error.message);
            try {
                let remaining = deadline - Date.now();
                while (remaining > 0) {
                    signal.throwIfAborted();
                    await renew();
                    await delay(Math.min(remaining, RATINGS_LEASE_MS / 3), signal);
                    remaining = deadline - Date.now();
                }
                await renew();
            } catch (waitError) {
                if (!signal.aborted) throw waitError;
                throw new RatingsLoadError("Синхронизация остановлена.", { availableAt: error.availableAt });
            }
            backoff = Math.min(backoff * 2, MAX_BAD_REQUEST_DELAY_MS);
        }
    }
}

export async function synchronizeRatings(
    target: PageTarget,
    profileId: string,
    signal: AbortSignal,
    report: (pages: number, works: number) => void,
    reportRetry: (seconds: number, reason: string) => void,
): Promise<CollectionSummary | null> {
    const started = await sendRequest({ ...target, type: "sync-start" });
    if (started.type !== "sync-start") throw failure(started);
    if (!started.progress) return null;
    const { token } = started.progress;
    let { nextUrl, pages, works } = started.progress;
    try {
        for (;;) {
            signal.throwIfAborted();
            report(pages, works);
            const page = await fetchPage(nextUrl, profileId, signal, reportRetry, async () => {
                const renewed = await sendRequest({ ...target, type: "sync-renew", token });
                if (renewed.type !== "sync-renew") throw failure(renewed);
            });
            signal.throwIfAborted();
            const saved = await sendRequest({ ...target, type: "sync-page", token, url: nextUrl, ...page });
            if (saved.type !== "sync-page") throw failure(saved);
            if (saved.summary) return saved.summary;
            if (!page.nextUrl) throw new RatingsLoadError(ERROR_TEXT["changed-list"], { reset: true });
            nextUrl = page.nextUrl;
            pages++;
            works += page.entries.length;
            report(pages, works);
            await delay(INTERVAL_MS, signal);
        }
    } catch (error) {
        const aborted = signal.aborted;
        const message = aborted ? "Синхронизация остановлена." : "Не удалось завершить синхронизацию.";
        const issue = error instanceof RatingsLoadError ? error : new RatingsLoadError(message);
        try {
            const paused = await sendRequest({
                ...target, type: "sync-pause", token, availableAt: issue.availableAt, reset: issue.reset,
            });
            if (paused.type === "sync-pause") issue.summary = paused.summary;
        } catch (pauseError) {
            console.warn("Cinemetrics could not pause the rating scan", pauseError);
        }
        throw issue;
    }
}
