import { KINOPOISK_ORIGIN, parseRatingsRoute } from "./ratings-route.ts";
import { isWorkId } from "./validation.ts";
import type { RatedWork } from "./database/models.ts";
import { readListFacts } from "./work-metadata.ts";

export function firstRatingsUrl(profileId: string): string {
    return `${KINOPOISK_ORIGIN}/user/${profileId}/votes/list/ord/date/vs/vote/perpage/200/`;
}

export function ratingsPageNumber(input: string, profileId: string): number | null {
    const route = parseRatingsRoute(input);
    if (route?.view !== "legacy" || route.profile.kind !== "id" || route.profile.value !== profileId) return null;
    const url = new URL(input);
    const match = /^\/user\/[^/]+\/votes\/list\/ord\/date\/vs\/vote(?:\/perpage\/[1-9]\d*)?(?:\/page\/([1-9]\d*))?(?:\/perpage\/[1-9]\d*)?\/?$/.exec(url.pathname);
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
    const match = /^(\d{2})\.(\d{2})\.(\d{4}),\s*(\d{2}):(\d{2})$/.exec(raw);
    if (!match) return null;
    const value = `${match[3]}-${match[2]}-${match[1]}T${match[4]}:${match[5]}:00`;
    return isLocalRatingDate(value) ? value : null;
}

function text(node: ParentNode, selector: string): string | null {
    return node.querySelector(selector)?.textContent?.trim() || null;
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
}

export function parseRatingsPage(doc: ParentNode, url: string, profileId: string, syncedAt: string): RatingsPage | null {
    const page = ratingsPageNumber(url, profileId);
    if (page === null) return null;
    const votes = new Map<number, number>();
    for (const script of doc.querySelectorAll("script")) {
        const pattern = /\bur_data\.push\s*\(\s*\{\s*film\s*:\s*["']?(\d+)["']?\s*,\s*rating\s*:\s*["']?(\d+)["']?/g;
        for (const match of (script.textContent ?? "").matchAll(pattern)) {
            const id = Number(match[1]);
            const rating = Number(match[2]);
            if (isWorkId(id) && isUserRating(rating)) votes.set(id, rating);
        }
    }

    const entries: RatedWork[] = [];
    for (const item of doc.querySelectorAll(".item")) {
        const anchor = item.querySelector(".nameRus a");
        const href = anchor?.getAttribute("href");
        if (!href) continue;
        const target = linkUrl(href, url);
        const match = target?.origin === KINOPOISK_ORIGIN
            ? /^\/(film|series)\/(\d+)\/?$/.exec(target.pathname)
            : null;
        const id = Number(match?.[2]);
        const type = match?.[1];
        const title = anchor?.textContent?.trim();
        if ((type !== "film" && type !== "series") || !isWorkId(id) || !title) return null;
        const rating = [
            Number(text(item, ".myVote")),
            Number(item.querySelector(".rateNow")?.getAttribute("vote")),
            votes.get(id),
        ].find(isUserRating);
        if (rating === undefined) return null;
        const ratedAtRaw = text(item, ".date");
        const position = Number(text(item, ".num"));
        const suffix = /\s+\((?:(?:мини-)?сериал,\s*|ТВ,\s*|видео,\s*)?(\d{4})(?:[–-][^)]*)?\)$/i.exec(title);
        const details = Array.from(item.querySelectorAll(".rating .text-grey"), (node) => node.textContent?.trim() ?? "");
        const listFacts = readListFacts({
            kinopoiskRating: text(item, ".rating b")?.replace(",", "."),
            ratingCount: details.find((detail) => /^\(\s*\d/.test(detail))?.replace(/\D/g, ""),
            durationMinutes: details.find((detail) => /\d+\s*мин\./i.test(detail))?.match(/\d+/)?.[0],
        });
        entries.push({
            work: {
                kinopoiskId: id, type, title: suffix ? title.slice(0, suffix.index) : title,
                originalTitle: text(item, ".nameEng"), year: suffix ? Number(suffix[1]) : null,
                ...(listFacts ? { listFacts } : {}),
            },
            rating: {
                kinopoiskId: id, userRating: rating, ratedAt: localDate(ratedAtRaw), ratedAtRaw,
                position: Number.isSafeInteger(position) && position > 0 ? position : null, syncedAt,
            },
        });
    }
    if (!entries.length) return null;

    let nextUrl: string | null = null;
    let hasLaterPage = false;
    for (const anchor of doc.querySelectorAll("a[href]")) {
        const next = linkUrl(anchor.getAttribute("href") ?? "", url);
        if (!next) continue;
        next.hash = "";
        const number = ratingsPageNumber(next.href, profileId);
        if (number === page + 1) nextUrl ??= next.href;
        else if (number !== null && number > page + 1) hasLaterPage = true;
    }
    return !nextUrl && hasLaterPage ? null : { entries, nextUrl };
}
