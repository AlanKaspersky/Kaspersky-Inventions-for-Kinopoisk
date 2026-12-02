import { parseRatingsRoute } from "../core/ratings-route.ts";
import type { RatingsRoute } from "../core/ratings-route.ts";
import tabsCss from "../../styles/ratings-tabs.css";

const GRID_ATTRIBUTE = "data-cinemetrics-ratings-grid";
const GRID = ':is(.styles_mainContainer__KZs1G,[class^="styles_mainContainer__"],[class*=" styles_mainContainer__"])';
const SLOT = ':is(.styles_contentSlot__EAQzw,[class^="styles_contentSlot__"],[class*=" styles_contentSlot__"])';
const stylesheet = new CSSStyleSheet();
stylesheet.replaceSync(`
    [${GRID_ATTRIBUTE}] {
        grid-template-areas:
            "topbar topbar topbar topbar topbar"
            ". . . . ."
            ". sidebar . cinemetrics ."
            ". sidebar . main .";
        grid-template-rows: auto 40px max-content auto;
    }
    [${GRID_ATTRIBUTE}] > [data-cinemetrics-ratings-panel] { grid-area: cinemetrics; }
    ${tabsCss}
`);

export function findRatingsSlot(): HTMLElement | null {
    const known = document.querySelector<HTMLElement>(`${GRID} > ${SLOT}`);
    if (known) return known;
    const slot = document.getElementById("selections_content_start_anchor")?.parentElement;
    const layout = slot?.parentElement;
    if (slot && layout && getComputedStyle(slot).gridArea === "main" &&
        /\btopbar\b.*\bsidebar\b.*\bmain\b/.test(getComputedStyle(layout).gridTemplateAreas)) return slot;
    return null;
}

export interface NativeTabs {
    strip: HTMLElement;
    all: HTMLAnchorElement;
    online: HTMLAnchorElement;
}

export function findNativeTabs(slot: HTMLElement, route: RatingsRoute): NativeTabs | null {
    for (const online of slot.querySelectorAll<HTMLAnchorElement>('a[data-test-id="next-link"][href]')) {
        const onlineRoute = parseRatingsRoute(online.href);
        const strip = online.parentElement;
        if (!strip || onlineRoute?.view !== "modern") continue;
        const onlineUrl = new URL(online.href);
        if (onlineUrl.searchParams.get("ss_subscription") !== "ANY") continue;
        const native = onlineRoute.profile;
        const current = route.profile;
        if (native.kind === current.kind) {
            if (native.value !== current.value) continue;
        } else {
            const alias = native.kind === "alias" ? native.value : current.value;
            const id = native.kind === "id" ? native.value : current.value;
            if (observedProfileId(slot, alias) !== id) continue;
        }
        const all = Array.from(strip.querySelectorAll<HTMLAnchorElement>(':scope > a[data-test-id="next-link"][href]'))
            .find((link) => {
                if (!parseRatingsRoute(link.href)) return false;
                const url = new URL(link.href);
                return url.origin === onlineUrl.origin && url.pathname === onlineUrl.pathname && !url.search;
            });
        if (all) return { strip, all, online };
    }
    return null;
}

export function nativeCollectionTotal(all: HTMLAnchorElement): number | undefined {
    const text = all.querySelector('[class*="styles_subtitle__"]')?.textContent?.trim() ?? "";
    const count = /^([0-9][0-9\s]*)/.exec(text)?.[1];
    if (count === undefined) return undefined;
    const total = Number(count.replace(/\s/g, ""));
    return Number.isSafeInteger(total) ? total : undefined;
}

export function observedProfileId(slot: HTMLElement | null, alias: string): string | undefined {
    const header = slot?.parentElement?.querySelector(':scope > [class*="styles_topbarSlot__"]');
    const label = header?.querySelector('[class*="styles_aliasButton__"]')?.textContent?.trim().split("·")[0]?.trim();
    if (label !== alias || !header) return undefined;
    const matches = new Set<string>();
    for (const link of header.querySelectorAll<HTMLAnchorElement>('a[class*="styles_stat_linked__"][href]')) {
        const route = parseRatingsRoute(link.href);
        if (route?.view === "modern" && route.profile.kind === "id") matches.add(route.profile.value);
    }
    return matches.size === 1 ? matches.values().next().value : undefined;
}

export function setGridPlacement(previous: HTMLElement | null, next: HTMLElement | null): void {
    if (previous === next) return;
    previous?.removeAttribute(GRID_ATTRIBUTE);
    if (next) {
        next.setAttribute(GRID_ATTRIBUTE, "");
        if (!document.adoptedStyleSheets.includes(stylesheet)) {
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet];
        }
    } else {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== stylesheet);
    }
}
