import { KINOPOISK_ORIGIN } from "./ratings-route.ts";
import { isRecord, isWorkId } from "./validation.ts";
import { attribute, elements, textContent } from "./html.ts";
import type { HtmlParent } from "./html.ts";
import type { Person, WorkListFacts, WorkMetadata } from "./database/models.ts";

export interface WorkReference {
    kinopoiskId: number;
    type: "film" | "series";
}

export function readWorkReference(value: unknown): WorkReference | null {
    return isRecord(value) && typeof value.kinopoiskId === "number" && isWorkId(value.kinopoiskId) &&
        (value.type === "film" || value.type === "series")
        ? { kinopoiskId: value.kinopoiskId, type: value.type } : null;
}

export function workUrl(work: WorkReference): string {
    return `${KINOPOISK_ORIGIN}/${work.type}/${work.kinopoiskId}/`;
}

function url(value: unknown): URL | null {
    if (typeof value !== "string" || !value.trim()) return null;
    try {
        return new URL(value, KINOPOISK_ORIGIN);
    } catch (error) {
        if (error instanceof TypeError) return null;
        throw error;
    }
}

export function matchesWorkUrl(value: unknown, work: WorkReference): boolean {
    const parsed = url(value);
    return !!parsed && parsed.origin === KINOPOISK_ORIGIN && !parsed.username && !parsed.password &&
        parsed.pathname.replace(/\/$/, "") === `/${work.type}/${work.kinopoiskId}`;
}

function string(value: unknown): string | null {
    return typeof value === "string" && value.trim() ? value.trim() : null;
}

function numeric(value: unknown): number | null {
    if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
}

function count(value: unknown): number | null {
    const number = numeric(value);
    return number !== null && Number.isSafeInteger(number) ? number : null;
}

function aggregate(value: unknown): number | null {
    const number = numeric(value);
    return number !== null && number <= 10 ? number : null;
}

export function readListFacts(value: unknown): WorkListFacts | undefined {
    if (!isRecord(value)) return undefined;
    const facts = {
        kinopoiskRating: aggregate(value.kinopoiskRating),
        ratingCount: count(value.ratingCount),
        durationMinutes: count(value.durationMinutes),
    };
    return Object.values(facts).some((fact) => fact !== null) ? facts : undefined;
}

function array(value: unknown): unknown[] {
    return Array.isArray(value) ? value : value == null ? [] : [value];
}

function names(value: unknown): string[] | null {
    if (value == null) return null;
    return Array.from(new Set(array(value).flatMap((item) => {
        const name = string(isRecord(item) ? item.name : item);
        return name ? [name] : [];
    })));
}

function personList(value: unknown): Person[] | null {
    if (value == null) return null;
    return array(value).flatMap((item) => {
        const name = string(isRecord(item) ? item.name : item);
        if (!name) return [];
        const source = isRecord(item) ? url(item.url ?? item["@id"]) : null;
        const pathId = source?.origin === KINOPOISK_ORIGIN ? /^\/name\/(\d+)\/?$/.exec(source.pathname)?.[1] : null;
        const id = count(isRecord(item) ? item.kinopoiskPersonId ?? pathId : pathId);
        return [{ name, kinopoiskPersonId: id !== null && isWorkId(id) ? id : null }];
    });
}

function image(value: unknown): string | null {
    for (const candidate of array(value)) {
        const parsed = url(isRecord(candidate) ? candidate.url ?? candidate.contentUrl : candidate);
        if (parsed?.protocol === "https:" && !parsed.username && !parsed.password && !parsed.search && !parsed.hash) {
            return parsed.href;
        }
    }
    return null;
}

function minutes(value: unknown): number | null {
    if (typeof value !== "string") return null;
    const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
    if (!match) return null;
    const result = Math.round(Number(match[1] ?? 0) * 1440 + Number(match[2] ?? 0) * 60 +
        Number(match[3] ?? 0) + Number(match[4] ?? 0) / 60);
    return Number.isSafeInteger(result) && result > 0 ? result : null;
}

export function readWorkMetadata(value: unknown): WorkMetadata | null {
    if (!isRecord(value) || typeof value.kinopoiskId !== "number" || !isWorkId(value.kinopoiskId)) return null;
    const status = value.status;
    if (status !== "pending" && status !== "success" && status !== "error" && status !== "unavailable") return null;
    const duration = isRecord(value.duration) ? value.duration : null;
    const length = count(duration?.minutes);
    const scope = duration?.scope;
    const fetchedAt = string(value.fetchedAt);
    return {
        kinopoiskId: value.kinopoiskId,
        status,
        title: string(value.title),
        originalTitle: string(value.originalTitle),
        year: count(value.year),
        description: string(value.description),
        poster: image(value.poster),
        genres: names(value.genres),
        countries: names(value.countries),
        directors: personList(value.directors),
        actors: personList(value.actors),
        producers: personList(value.producers),
        writers: personList(value.writers),
        kinopoiskRating: aggregate(value.kinopoiskRating),
        ratingCount: count(value.ratingCount),
        duration: length !== null && (scope === "work" || scope === "episode" || scope === "unknown")
            ? { minutes: length, scope } : null,
        contentRating: string(value.contentRating),
        numberOfEpisodes: count(value.numberOfEpisodes),
        numberOfSeasons: count(value.numberOfSeasons),
        languages: names(value.languages),
        productionCompanies: names(value.productionCompanies),
        isFamilyFriendly: typeof value.isFamilyFriendly === "boolean" ? value.isFamilyFriendly : null,
        fetchedAt: fetchedAt && Number.isFinite(Date.parse(fetchedAt)) ? fetchedAt : null,
    };
}

function schemaType(value: unknown, type: WorkReference["type"]): boolean {
    const accepted = type === "film" ? ["Movie", "TVMovie"] : ["TVSeries", "TVMiniSeries"];
    return array(value).some((item) => typeof item === "string" && accepted.includes(item.split("/").at(-1) ?? ""));
}

export function normalizeWorkMetadata(
    node: Record<string, unknown>, work: WorkReference, fetchedAt: string | null,
): WorkMetadata | null {
    if (!schemaType(node["@type"], work.type)) return null;
    const link = node.url ?? node["@id"];
    if (link != null && !matchesWorkUrl(link, work)) return null;
    const rating = isRecord(node.aggregateRating) ? node.aggregateRating : {};
    const duration = minutes(node.duration ?? node.timeRequired);
    return readWorkMetadata({
        kinopoiskId: work.kinopoiskId, status: "success", fetchedAt,
        title: node.name, originalTitle: node.alternateName ?? node.alternativeHeadline,
        year: /^(\d{4})(?:-|$)/.exec(string(node.datePublished) ?? "")?.[1],
        description: node.description, poster: node.image, genres: node.genre, countries: node.countryOfOrigin,
        directors: node.director, actors: node.actor, producers: node.producer, writers: node.author ?? node.creator,
        kinopoiskRating: rating.ratingValue, ratingCount: rating.ratingCount,
        duration: duration === null ? null : { minutes: duration, scope: work.type === "film" ? "work" : "unknown" },
        contentRating: node.contentRating, numberOfEpisodes: node.numberOfEpisodes, numberOfSeasons: node.numberOfSeasons,
        languages: node.inLanguage, productionCompanies: node.productionCompany, isFamilyFriendly: node.isFamilyFriendly,
    });
}

export function parseWorkMetadata(doc: HtmlParent, work: WorkReference, fetchedAt: string): WorkMetadata | null {
    const withoutLink: Record<string, unknown>[] = [];
    let candidates = 0;
    for (const script of elements(doc, (element) => element.tagName === "script" &&
        attribute(element, "type") === "application/ld+json")) {
        const nodes: unknown[] = [];
        try {
            nodes.push(JSON.parse(textContent(script)));
        } catch (error) {
            if (error instanceof SyntaxError) continue;
            throw error;
        }
        while (nodes.length) {
            const node = nodes.pop();
            if (Array.isArray(node)) {
                for (const entry of node as unknown[]) nodes.push(entry);
            } else if (isRecord(node)) {
                nodes.push(node["@graph"], node.mainEntity);
                if (!schemaType(node["@type"], work.type)) continue;
                candidates++;
                const link = node.url ?? node["@id"];
                if (matchesWorkUrl(link, work)) return normalizeWorkMetadata(node, work, fetchedAt);
                if (link == null) withoutLink.push(node);
            }
        }
    }
    const sole = candidates === 1 ? withoutLink[0] : undefined;
    return sole ? normalizeWorkMetadata(sole, work, fetchedAt) : null;
}
