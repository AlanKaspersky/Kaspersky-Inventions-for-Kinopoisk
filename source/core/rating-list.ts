import { KINOPOISK_ORIGIN, parseRatingsRoute } from "./ratings-route.ts";
import { isWorkId } from "./validation.ts";
import type { RatedWork } from "./database/models.ts";
import { readListFacts } from "./work-metadata.ts";
import { attribute, elements, firstElement, hasClass, textContent } from "./html.ts";
import type { HtmlElement, HtmlParent } from "./html.ts";

export function firstRatingsUrl(profileId: string, currentPage?: string): string {
    const shortcut = currentPage && /\/votes\/200(\/?)$/.exec(new URL(currentPage).pathname);
    if (shortcut) {
        return `${KINOPOISK_ORIGIN}/user/${profileId}/votes/200${shortcut[1] ?? ""}`;
    }
    return `${KINOPOISK_ORIGIN}/user/${profileId}/votes/list/ord/date/vs/vote/perpage/200/`;
}

export function ratingsPageNumber(input: string, profileId: string): number | null {
    const route = parseRatingsRoute(input);
    if (route?.view !== "legacy" || route.profile.kind !== "id" || route.profile.value !== profileId) return null;
    const url = new URL(input);
    const match = /^\/user\/[^/]+\/votes\/(?:200|list(?:\/ord\/date)?\/vs\/vote(?:\/perpage\/[1-9]\d*)?(?:\/page\/([1-9]\d*))?(?:\/perpage\/[1-9]\d*)?)\/?$/.exec(url.pathname);
    const number = Number(match?.[1] ?? 1);
    return match && !url.search && !url.hash && Number.isSafeInteger(number) ? number : null;
}

export function isUserRating(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 10;
}

export function isLocalRatingDate(value: string): boolean {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(value);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return year > 0 && day > 0 && day <= (days[month - 1] ?? 0) &&
        Number(match[4]) < 24 && Number(match[5]) < 60 && Number(match[6]) < 60;
}

function localDate(raw: string | null): string | null {
    if (!raw) return null;
    const match = /^(\d{2})\.(\d{2})\.(\d{4})\s*,\s*(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
    if (!match) return null;
    const value = `${match[3]}-${match[2]}-${match[1]}T${match[4]}:${match[5]}:${match[6] ?? "00"}`;
    return isLocalRatingDate(value) ? value : null;
}

function withClass(node: HtmlParent, name: string): HtmlElement | undefined {
    return firstElement(node, (element) => hasClass(element, name));
}

function text(node: HtmlElement | undefined): string | null {
    return node ? textContent(node).trim() || null : null;
}

function linkUrl(href: string, base: string): URL | null {
    try {
        return new URL(href, base);
    } catch (error) {
        if (error instanceof TypeError) return null;
        throw error;
    }
}

export interface RatingsPage {
    entries: RatedWork[];
    nextUrl: string | null;
    range: RatingRange | null;
}

export interface RatingRange {
    first: number;
    last: number;
    total: number;
}

function readRange(doc: HtmlParent): RatingRange | null {
    let range: RatingRange | null = null;
    for (const element of elements(doc, (item) => hasClass(item, "pagesFromTo"))) {
        const label = textContent(element).trim();
        const match = /^(\d[\d\s]*)(?:[-–—]\s*(\d[\d\s]*))?\s+из\s+(\d[\d\s]*)$/i.exec(label);
        if (!match) continue;
        const values = [match[1], match[2] ?? match[1], match[3]].map((part) => Number(part?.replace(/\s/g, "")));
        const [first, last, total] = values;
        if (first === undefined || last === undefined || total === undefined ||
            values.some((value) => !Number.isSafeInteger(value))) return null;
        if (range && (range.first !== first || range.last !== last || range.total !== total)) return null;
        range = { first, last, total };
    }
    return range;
}

export function parseRatingsPage(doc: HtmlParent, url: string, profileId: string, syncedAt: string): RatingsPage | null {
    const page = ratingsPageNumber(url, profileId);
    if (page === null) return null;
    const votes = new Map<number, number>();
    for (const script of elements(doc, (element) => element.tagName === "script")) {
        const pattern = /\bur_data\.push\s*\(\s*\{\s*film\s*:\s*["']?(\d+)["']?\s*,\s*rating\s*:\s*["']?(\d+)["']?/g;
        for (const match of textContent(script).matchAll(pattern)) {
            const id = Number(match[1]);
            const rating = Number(match[2]);
            if (isWorkId(id) && isUserRating(rating)) votes.set(id, rating);
        }
    }

    const entries: RatedWork[] = [];
    for (const item of elements(doc, (element) => hasClass(element, "item"))) {
        const name = withClass(item, "nameRus");
        const anchor = name && firstElement(name, (element) => element.tagName === "a");
        const href = anchor && attribute(anchor, "href");
        if (!anchor || !href) continue;
        const target = linkUrl(href, url);
        const match = target?.origin === KINOPOISK_ORIGIN
            ? /^\/(film|series)\/(\d+)\/?$/.exec(target.pathname)
            : null;
        const id = Number(match?.[2]);
        const type = match?.[1];
        const title = text(anchor);
        if ((type !== "film" && type !== "series") || !isWorkId(id) || !title) return null;
        const vote = withClass(item, "rateNow");
        const rating = [
            Number(text(withClass(item, "myVote"))),
            Number(vote && attribute(vote, "vote")),
            votes.get(id),
        ].find(isUserRating);
        if (rating === undefined) return null;
        const ratedAtRaw = text(withClass(item, "date"));
        const position = Number(text(withClass(item, "num")));
        const suffix = /\s+\((?:(?:мини-)?сериал,\s*|ТВ,\s*|видео,\s*)?(\d{4})(?:[–-][^)]*)?\)$/i.exec(title);
        const listRating = withClass(item, "rating");
        const details = listRating
            ? Array.from(elements(listRating, (element) => hasClass(element, "text-grey")), (element) => textContent(element).trim())
            : [];
        const listFacts = readListFacts({
            kinopoiskRating: text(listRating && firstElement(listRating, (element) => element.tagName === "b"))?.replace(",", "."),
            ratingCount: details.find((detail) => /^\(\s*\d/.test(detail))?.replace(/\D/g, ""),
            durationMinutes: details.find((detail) => /\d+\s*мин\./i.test(detail))?.match(/\d+/)?.[0],
        });
        entries.push({
            work: {
                kinopoiskId: id, type, title: suffix ? title.slice(0, suffix.index) : title,
                originalTitle: text(withClass(item, "nameEng")), year: suffix ? Number(suffix[1]) : null,
                ...(listFacts ? { listFacts } : {}),
            },
            rating: {
                kinopoiskId: id, userRating: rating, ratedAt: localDate(ratedAtRaw), ratedAtRaw,
                position: Number.isSafeInteger(position) && position > 0 ? position : null, syncedAt,
            },
        });
    }
    const range = readRange(doc);
    const provenEmpty = range?.first === 0 && range.last === 0 && range.total === 0;
    if (!entries.length && !(page === 1 && provenEmpty)) return null;

    let nextUrl: string | null = null;
    let hasLaterPage = false;
    for (const anchor of elements(doc, (element) => element.tagName === "a")) {
        const href = attribute(anchor, "href");
        const next = href && linkUrl(href, url);
        if (!next) continue;
        next.hash = "";
        const number = ratingsPageNumber(next.href, profileId);
        if (number === page + 1) nextUrl ??= next.href;
        else if (number !== null && number > page + 1) hasLaterPage = true;
    }
    return !nextUrl && hasLaterPage ? null : { entries, nextUrl, range };
}
