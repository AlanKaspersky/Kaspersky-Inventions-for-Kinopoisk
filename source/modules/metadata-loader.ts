import { sendRequest } from "../core/messaging.ts";
import type { PageTarget, Response } from "../core/messaging.ts";
import { matchesWorkUrl, parseWorkMetadata, readWorkMetadata, workUrl } from "../core/work-metadata.ts";
import type { WorkReference } from "../core/work-metadata.ts";
import type { MetadataProgress } from "../core/metadata-sync.ts";
import { ERROR_TEXT } from "../core/text.ts";
import { delay, INTERVAL_MS, loadDocument, RatingsLoadError, retryTransient } from "./kinopoisk-loader.ts";

function failure(response: Response): RatingsLoadError {
    return new RatingsLoadError(ERROR_TEXT[response.type === "error" ? response.code : "invalid-request"]);
}

function unavailable(work: WorkReference, status: "unavailable" | "error") {
    const result = readWorkMetadata({ kinopoiskId: work.kinopoiskId, status, fetchedAt: new Date().toISOString() });
    if (!result) throw new Error("Invalid work identifier");
    return result;
}

async function fetchMetadata(
    work: WorkReference, signal: AbortSignal, reportRetry: (seconds: number, reason: string) => void,
) {
    try {
        const result = await retryTransient(() => loadDocument(workUrl(work), signal), signal, reportRetry);
        if (!matchesWorkUrl(result.url, work)) throw new RatingsLoadError("Кинопоиск вернул карточку другого произведения.");
        return parseWorkMetadata(result.document, work, new Date().toISOString()) ?? unavailable(work, "error");
    } catch (error) {
        if (error instanceof RatingsLoadError && (error.status === 404 || error.status === 410)) {
            return unavailable(work, "unavailable");
        }
        throw error;
    }
}

export async function synchronizeMetadata(
    target: PageTarget,
    signal: AbortSignal,
    report: (progress: MetadataProgress) => void,
    reportRetry: (seconds: number, reason: string) => void,
): Promise<MetadataProgress> {
    signal.throwIfAborted();
    const response = await sendRequest({ ...target, type: "metadata-start" });
    if (response.type !== "metadata-start") throw failure(response);
    const { token, pending, processed, total, errors } = response.run;
    let progress = { processed, total, errors };
    let consecutiveErrors = 0;
    report(progress);
    try {
        for (const work of pending) {
            await delay(INTERVAL_MS, signal);
            const entry = await fetchMetadata(work, signal, reportRetry);
            signal.throwIfAborted();
            const saved = await sendRequest({ ...target, type: "metadata-save", token, index: progress.processed, metadata: entry });
            if (saved.type !== "metadata-save") throw failure(saved);
            progress = saved.progress;
            report(progress);
            consecutiveErrors = entry.status === "error" ? consecutiveErrors + 1 : 0;
            if (consecutiveErrors >= 3 && progress.processed < progress.total) {
                throw new RatingsLoadError("На нескольких карточках подряд не удалось прочитать данные. Загрузка приостановлена.");
            }
        }
        return progress;
    } catch (error) {
        const issue = error instanceof RatingsLoadError
            ? error
            : new RatingsLoadError(signal.aborted ? "Синхронизация остановлена." : "Не удалось загрузить данные произведений.");
        try {
            const paused = await sendRequest({ ...target, type: "metadata-pause", token, availableAt: issue.availableAt });
            if (paused.type === "metadata-pause") issue.summary = paused.summary;
        } catch (pauseError) {
            console.warn("Cinemetrics could not pause metadata sync", pauseError);
        }
        throw issue;
    }
}
