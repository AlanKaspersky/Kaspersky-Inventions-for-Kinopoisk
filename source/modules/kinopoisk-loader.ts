import { parse } from "parse5";
import type { CollectionSummary } from "../core/rating-sync.ts";
import { attribute, firstElement, hasClass, textContent } from "../core/html.ts";
import type { HtmlParent } from "../core/html.ts";
import { ERROR_TEXT } from "../core/text.ts";

export const INTERVAL_MS = 2500;
const REQUEST_TIMEOUT_MS = 15000;
const ATTEMPTS = 3;

interface LoadErrorOptions {
    availableAt?: number;
    reset?: boolean;
    transient?: boolean;
    status?: number;
}

export class RatingsLoadError extends Error {
    readonly availableAt: number;
    readonly reset: boolean;
    readonly transient: boolean;
    readonly status: number | undefined;
    summary: CollectionSummary | undefined;

    constructor(message: string, options: LoadErrorOptions = {}) {
        super(message);
        this.availableAt = options.availableAt ?? 0;
        this.reset = options.reset ?? false;
        this.transient = options.transient ?? false;
        this.status = options.status;
    }
}

export function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const abort = () => {
            clearTimeout(timer);
            reject(signal.reason);
        };
        const timer = setTimeout(() => {
            signal.removeEventListener("abort", abort);
            resolve();
        }, milliseconds);
        signal.addEventListener("abort", abort, { once: true });
    });
}

export async function retryTransient<T>(
    operation: (finalAttempt: boolean) => Promise<T>,
    signal: AbortSignal,
    report: (seconds: number, reason: string) => void,
): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        signal.throwIfAborted();
        const finalAttempt = attempt >= ATTEMPTS;
        try {
            return await operation(finalAttempt);
        } catch (error) {
            if (finalAttempt || !(error instanceof RatingsLoadError) || !error.transient) throw error;
            const wait = INTERVAL_MS * 2 ** (attempt - 1);
            report(Math.ceil(wait / 1000), error.message);
            await delay(wait, signal);
        }
    }
}

function retryAt(header: string | null): number | undefined {
    if (!header) return undefined;
    const now = Date.now();
    if (/^\d+$/.test(header)) {
        const until = now + Number(header) * 1000;
        return Number.isSafeInteger(until) ? until : undefined;
    }
    const date = Date.parse(header);
    return Number.isFinite(date) ? Math.max(now, date) : undefined;
}

function httpFailure(response: Response): RatingsLoadError {
    const status = response.status;
    const availableAt = retryAt(response.headers.get("Retry-After"));
    switch (status) {
        case 400: return new RatingsLoadError("Кинопоиск отклонил запрос (400).", {
            status, ...(availableAt !== undefined ? { availableAt } : {}),
        });
        case 401: return new RatingsLoadError("Войди в Кинопоиск и продолжи загрузку.", { status });
        case 403: return new RatingsLoadError("Кинопоиск запретил доступ (403).", { status });
        case 404:
        case 410: return new RatingsLoadError(`Страница недоступна (${status}).`, { status });
        case 429: return new RatingsLoadError(ERROR_TEXT["rate-limit"], { availableAt: availableAt ?? Date.now() + 60_000, status });
        default: return new RatingsLoadError(`Кинопоиск вернул HTTP ${status}.`, {
            status, ...(availableAt !== undefined ? { availableAt } : {}),
            transient: status >= 500 && availableAt === undefined,
        });
    }
}

export async function loadDocument(url: string, signal: AbortSignal): Promise<{ document: HtmlParent; url: string }> {
    let response: Response;
    let markup: string;
    try {
        response = await fetch(url, {
            credentials: "same-origin", redirect: "manual", cache: "no-store",
            signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        });
        if (response.type === "opaqueredirect" || response.redirected) {
            throw new RatingsLoadError("Кинопоиск перенаправил запрос. Проверь доступ к странице.");
        }
        if (!response.ok && response.status < 500 && response.status !== 400) throw httpFailure(response);
        markup = await response.text();
    } catch (error) {
        signal.throwIfAborted();
        if (error instanceof RatingsLoadError) throw error;
        throw new RatingsLoadError("Ошибка подключения к Кинопоиску.", { transient: true });
    }
    const parsed = parse(markup);
    const title = firstElement(parsed, (element) => element.tagName === "title");
    if ((title && /captcha|капча|вы не робот|подтвердите, что вы человек/i.test(textContent(title))) ||
        firstElement(parsed, (element) => hasClass(element, "CheckboxCaptcha") ||
            (element.tagName === "form" && attribute(element, "action")?.includes("showcaptcha") === true) ||
            (element.tagName === "input" && attribute(element, "name") === "rep"))) {
        throw new RatingsLoadError("Кинопоиск показал CAPTCHA. Загрузка приостановлена.");
    }
    if (!response.ok) throw httpFailure(response);
    return { document: parsed, url: response.url };
}
