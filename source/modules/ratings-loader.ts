import { sendRequest } from "../core/messaging.ts";
import type { PageTarget, Response as ExtensionResponse } from "../core/messaging.ts";
import { parseRatingsPage, ratingsPageNumber } from "../core/rating-list.ts";
import type { RatingsPage } from "../core/rating-list.ts";
import type { CollectionSummary } from "../core/rating-sync.ts";
import { ERROR_TEXT } from "../core/text.ts";

const INTERVAL_MS = 2500;
const REQUEST_TIMEOUT_MS = 15000;
const RETRY_DELAY_MS = 2000;

export class RatingsLoadError extends Error {
    readonly availableAt: number;
    readonly reset: boolean;
    summary: CollectionSummary | undefined;

    constructor(message: string, availableAt = 0, reset = false) {
        super(message);
        this.availableAt = availableAt;
        this.reset = reset;
    }
}

function failure(response: ExtensionResponse): RatingsLoadError {
    return response.type === "error"
        ? new RatingsLoadError(ERROR_TEXT[response.code], 0, response.code === "changed-list")
        : new RatingsLoadError(ERROR_TEXT["invalid-request"]);
}

function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const abort = () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        const timer = setTimeout(() => {
            signal.removeEventListener("abort", abort);
            resolve();
        }, milliseconds);
        signal.addEventListener("abort", abort, { once: true });
    });
}

function retryAt(header: string | null): number {
    const now = Date.now();
    if (header && /^\d+$/.test(header)) {
        const until = now + Number(header) * 1000;
        if (Number.isSafeInteger(until)) return until;
    }
    const date = header ? Date.parse(header) : NaN;
    return Number.isFinite(date) ? Math.max(now, date) : now + 60_000;
}

function httpFailure(response: Response): RatingsLoadError {
    switch (response.status) {
        case 400: return new RatingsLoadError("Кинопоиск отклонил запрос (400). Повтори попытку позже.");
        case 401: return new RatingsLoadError("Войди в Кинопоиск и продолжи загрузку.");
        case 403: return new RatingsLoadError("Кинопоиск запретил доступ к оценкам (403).");
        case 404: return new RatingsLoadError("Страница оценок недоступна (404).");
        case 429: return new RatingsLoadError(ERROR_TEXT["rate-limit"], retryAt(response.headers.get("Retry-After")));
        default: return new RatingsLoadError(`Кинопоиск вернул ошибку HTTP ${response.status}. Повтори попытку позже.`);
    }
}

async function fetchPage(url: string, profileId: string, signal: AbortSignal): Promise<RatingsPage> {
    if (ratingsPageNumber(url, profileId) === null) throw new RatingsLoadError(ERROR_TEXT["changed-list"], 0, true);
    const request = async () => {
        try {
            return await fetch(url, {
                credentials: "same-origin", redirect: "manual", cache: "no-store",
                signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
            });
        } catch {
            signal.throwIfAborted();
            throw new RatingsLoadError("Ошибка подключения к Кинопоиску. Попробуй ещё раз.");
        }
    };
    let response = await request();
    if (response.status >= 500) {
        await delay(RETRY_DELAY_MS, signal);
        response = await request();
    }
    if (response.type === "opaqueredirect" || response.redirected) {
        throw new RatingsLoadError("Кинопоиск перенаправил запрос. Проверь доступ к странице оценок.");
    }
    if (!response.ok) throw httpFailure(response);
    if (ratingsPageNumber(response.url, profileId) !== ratingsPageNumber(url, profileId)) {
        throw new RatingsLoadError(ERROR_TEXT["changed-list"], 0, true);
    }
    const template = document.createElement("template");
    // Keep site markup inert. Only normalized text and numeric fields leave this fragment.
    template.innerHTML = await response.text();
    if (/captcha|капча|вы не робот|подтвердите, что вы человек/i.test(template.content.querySelector("title")?.textContent ?? "") ||
        template.content.querySelector('form[action*="showcaptcha"], input[name="rep"], .CheckboxCaptcha')) {
        throw new RatingsLoadError("Кинопоиск показал CAPTCHA. Загрузка приостановлена.");
    }
    const page = parseRatingsPage(template.content, response.url, profileId, new Date().toISOString());
    if (!page) throw new RatingsLoadError(ERROR_TEXT["changed-list"], 0, true);
    return page;
}

export async function synchronizeRatings(
    target: PageTarget,
    profileId: string,
    signal: AbortSignal,
    report: (pages: number, works: number) => void,
): Promise<CollectionSummary> {
    const started = await sendRequest({ ...target, type: "sync-start" });
    if (started.type !== "sync-start") throw failure(started);
    const { token } = started.progress;
    let { nextUrl, pages, works } = started.progress;
    try {
        for (;;) {
            signal.throwIfAborted();
            report(pages, works);
            const page = await fetchPage(nextUrl, profileId, signal);
            signal.throwIfAborted();
            const saved = await sendRequest({ ...target, type: "sync-page", token, url: nextUrl, ...page });
            if (saved.type !== "sync-page") throw failure(saved);
            if (saved.summary) return saved.summary;
            if (!page.nextUrl) throw new RatingsLoadError(ERROR_TEXT["changed-list"], 0, true);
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
