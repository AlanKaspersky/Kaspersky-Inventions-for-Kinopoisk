import { sendRequest } from "../core/messaging.ts";
import type { PageTarget, Request } from "../core/messaging.ts";
import { parseRatingsRoute } from "../core/ratings-route.ts";
import type { RatingsRoute } from "../core/ratings-route.ts";
import type { CollectionSummary } from "../core/rating-sync.ts";
import { MAX_IMPORT_BYTES } from "../core/collection-file.ts";
import { ERROR_TEXT } from "../core/text.ts";
import { createPanel } from "./ratings-panel.ts";
import type { PanelNotice, PanelState, RatingsPanel } from "./ratings-panel.ts";
import { findNativeTabs, findRatingsSlot, nativeCollectionTotal, observedProfileId, setGridPlacement } from "./ratings-placement.ts";
import { attachRatingsTabs } from "./ratings-tabs.ts";
import { RatingsLoadError, synchronizeRatings } from "./ratings-loader.ts";

type ResolvedState = Extract<PanelState, { kind: "resolved" }>;

interface Page {
    route: RatingsRoute;
    observedId: string | undefined;
    slot: HTMLElement | null;
    requestNumber: number;
    binding: boolean;
    panel: RatingsPanel | null;
    state: PanelState | null;
    task: AbortController | null;
    tabs: ReturnType<typeof attachRatingsTabs> | null;
}

let page: Page | null = null;
let grid: HTMLElement | null = null;
const observer = new MutationObserver(placePanel);
const controllerKey = Symbol.for("cinemetrics.ratings-controller");

function target(current: Page): PageTarget {
    return current.observedId ? { pageUrl: location.href, observedProfileId: current.observedId } : { pageUrl: location.href };
}

function placePanel(): void {
    const current = page;
    if (!current) return;
    const host = current.panel?.host;
    if (current.route.view === "legacy") {
        if (host && host.parentElement !== document.body) document.body?.prepend(host);
        return;
    }

    if (!current.slot?.isConnected) current.slot = findRatingsSlot();
    const slot = current.slot;
    const nextGrid = host && slot ? slot.parentElement : null;
    setGridPlacement(grid, nextGrid);
    grid = nextGrid;
    if (host && slot && host.nextElementSibling !== slot) slot.before(host);
    if (current.tabs && (!slot || !host || !slot.contains(current.tabs.native.strip) ||
        !current.tabs.native.all.isConnected || !current.tabs.native.online.isConnected)) {
        current.tabs.dispose();
        current.tabs = null;
    }
    if (host && slot && !current.tabs) {
        const native = findNativeTabs(slot, current.route);
        if (native) {
            current.tabs = attachRatingsTabs(native, () => {
                const state = current.state;
                return current === page && state?.kind === "resolved"
                    ? { ...target(current), expectedProfileId: state.profileId }
                    : null;
            });
        }
    }
    host?.toggleAttribute("data-with-tabs", !!current.tabs);
    current.panel?.setTotal?.(current.tabs ? nativeCollectionTotal(current.tabs.native.all) : undefined);

    const reference = current.route.profile;
    if (reference.kind !== "alias" || current.task || current.binding) return;
    const identified = observedProfileId(slot, reference.value);
    if (identified !== current.observedId && (identified || slot)) {
        current.observedId = identified;
        void loadPage(current, { ...target(current), type: "page-profile" });
    }
}

function updateCollection(current: Page, state: ResolvedState, notice?: PanelNotice): void {
    if (current !== page) return;
    current.state = state;
    current.panel?.updateCollection?.(state.summary, notice);
}

function setPanel(current: Page, state: PanelState | null): void {
    const previous = current.state;
    if (state?.kind === "resolved" && previous?.kind === "resolved" && previous.profileId === state.profileId) {
        if (previous.summary.count !== state.summary.count || previous.summary.canResume !== state.summary.canResume) {
            updateCollection(current, state);
        }
        return;
    }
    if (state?.kind === "unresolved" && previous?.kind === "unresolved" &&
        state.alias === previous.alias && state.error === previous.error) return;
    if (state?.kind === "error" && previous?.kind === "error" && state.code === previous.code) return;

    current.panel?.host.remove();
    current.tabs?.close();
    current.state = state;
    current.panel = state ? createPanel(state, {
        bind: (id) => bindProfile(current, id),
        retry: refresh,
        sync: () => void runAction(current, "sync"),
        cancel: () => current.task?.abort(),
        importFile: (file) => void runAction(current, "import", file),
        exportFile: () => void runAction(current, "export"),
    }) : null;
    if (!state) observer.disconnect();
    placePanel();
}

async function loadPage(current: Page, request: Request): Promise<void> {
    const requestNumber = ++current.requestNumber;
    const isCurrent = () => current === page && requestNumber === current.requestNumber && !current.task;
    try {
        const result = await sendRequest(request);
        if (!isCurrent()) return;
        if (result.type === "page-profile") {
            if (result.profile.kind === "resolved" && result.summary) {
                setPanel(current, { ...result.profile, summary: result.summary });
            } else if (result.profile.kind === "unresolved") {
                setPanel(current, result.profile);
            } else {
                setPanel(current, null);
            }
        } else if (result.type === "error") {
            const reference = current.route.profile;
            setPanel(current, request.type === "bind-page-profile" && reference.kind === "alias"
                ? { kind: "unresolved", alias: reference.value, error: result.code }
                : { kind: "error", code: result.code });
        }
    } catch (error) {
        if (!isCurrent()) return;
        console.warn("Cinemetrics page integration failed", error);
        setPanel(current, { kind: "error", code: "storage-unavailable" });
    }
}

async function bindProfile(current: Page, profileId: string): Promise<void> {
    if (current !== page || current.binding) return;
    current.binding = true;
    try {
        await loadPage(current, { type: "bind-page-profile", pageUrl: location.href, profileId });
    } finally {
        current.binding = false;
        placePanel();
    }
}

function download(json: string, profileId: string): void {
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `cinemetrics-ratings-${profileId}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
}

async function runAction(current: Page, action: "sync" | "import" | "export", file?: File): Promise<void> {
    const state = current.state;
    if (current !== page || current.task || state?.kind !== "resolved") return;
    const controller = new AbortController();
    current.task = controller;
    const scope = { ...target(current), expectedProfileId: state.profileId };
    const show = (notice: PanelNotice, summary: CollectionSummary = state.summary) =>
        updateCollection(current, { ...state, summary }, notice);
    show(action === "sync"
        ? { phase: "syncing", text: "Подключение к Кинопоиску…" }
        : { phase: "saving", text: action === "export" ? "Подготовка файла…" : "Проверка файла…" });
    try {
        if (action === "sync") {
            const summary = await synchronizeRatings(scope, state.profileId, controller.signal, (pages, works) => {
                if (pages) show({ phase: "syncing", text: `Загружено страниц: ${pages} · оценок: ${works}` });
            });
            show({ phase: "done", text: "Оценки успешно сохранены." }, summary);
            current.tabs?.refresh();
        } else if (action === "export") {
            const result = await sendRequest({ ...scope, type: "export-ratings" });
            if (result.type === "error") throw new RatingsLoadError(ERROR_TEXT[result.code]);
            if (result.type !== "export-ratings") throw new Error("Unexpected export result");
            if (current !== page) return;
            download(result.json, state.profileId);
            show({ phase: "done", text: "Файл оценок подготовлен." });
        } else {
            if (!file || file.size > MAX_IMPORT_BYTES) throw new RatingsLoadError("Выбери JSON-файл размером до 24 МБ.");
            const json = await file.text();
            if (current !== page) return;
            const result = await sendRequest({ ...scope, type: "import-ratings", json });
            if (result.type === "error") throw new RatingsLoadError(ERROR_TEXT[result.code]);
            if (result.type !== "import-ratings") throw new Error("Unexpected import result");
            show({ phase: "done", text: `Импорт завершён. Добавлено оценок: ${result.added}.` }, result.summary);
            current.tabs?.refresh();
        }
    } catch (error) {
        if (!(error instanceof RatingsLoadError)) console.warn("Cinemetrics collection operation failed", error);
        show({
            phase: controller.signal.aborted ? "idle" : "error",
            text: error instanceof RatingsLoadError ? error.message : ERROR_TEXT["storage-unavailable"],
        }, error instanceof RatingsLoadError ? error.summary : undefined);
    } finally {
        current.task = null;
        placePanel();
    }
}

function refresh(): void {
    const route = parseRatingsRoute(location.href);
    if (!route || (page && (page.route.view !== route.view ||
        page.route.profile.kind !== route.profile.kind || page.route.profile.value !== route.profile.value))) {
        page?.task?.abort();
        page?.panel?.host.remove();
        page?.tabs?.dispose();
        page = null;
        observer.disconnect();
        setGridPlacement(grid, null);
        grid = null;
    }
    if (!route) return;
    page ??= {
        route, observedId: undefined, slot: null, requestNumber: 0, binding: false,
        panel: null, state: null, task: null, tabs: null,
    };
    observer.observe(document, { childList: true, subtree: route.view === "modern" });
    if (route.view === "legacy" && document.documentElement) {
        observer.observe(document.documentElement, { childList: true });
        if (document.body) observer.observe(document.body, { childList: true });
    }
    placePanel();
    if (!page.binding && !page.task) void loadPage(page, { ...target(page), type: "page-profile" });
}

const extensionWindow: Window & { navigation?: EventTarget; [controllerKey]?: true } = window;
if (!extensionWindow[controllerKey]) {
    extensionWindow[controllerKey] = true;
    extensionWindow.navigation?.addEventListener("currententrychange", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pagehide", () => page?.task?.abort());
    refresh();
}
