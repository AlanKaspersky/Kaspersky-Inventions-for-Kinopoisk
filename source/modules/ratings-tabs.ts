import { ERROR_TEXT } from "../core/text.ts";
import { sendRequest } from "../core/messaging.ts";
import type { PageTarget } from "../core/messaging.ts";
import type { CollectionStats } from "../core/collection-stats.ts";
import type { NativeTabs } from "./ratings-placement.ts";
import { createActivityCalendar } from "./activity-calendar.ts";
import { createCollectionCharts } from "./collection-charts.ts";
import { createCollectionBrowser } from "./collection-browser.ts";
import { createStatisticsImageExport } from "./statistics-image.ts";
import { hideSection, resizeSection, scrollToSection, stopSectionMotion } from "./section-motion.ts";

type View = "statistics" | "collection";

function viewButton(title: string, subtitle: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    const name = document.createElement("span");
    name.textContent = title;
    const hint = document.createElement("small");
    hint.textContent = subtitle;
    button.append(name, hint);
    return button;
}

function showStats(
    target: HTMLElement, stats: CollectionStats, period: string | undefined, onPeriod: (next: string) => void, onCollapse: () => void,
): void {
    if (!stats.count) {
        target.textContent = "Синхронизируй коллекцию, чтобы увидеть статистику оценок.";
        return;
    }
    const list = document.createElement("dl");
    const metrics = [
        ["Оценок", stats.count.toLocaleString("ru-RU")],
        ["Фильмы", stats.films.toLocaleString("ru-RU")],
        ["Сериалы", stats.series.toLocaleString("ru-RU")],
        ["Средняя оценка", stats.average?.toLocaleString("ru-RU", { maximumFractionDigits: 2 }) ?? "—"],
    ];
    for (const [label, value] of metrics) {
        const item = document.createElement("div");
        const name = document.createElement("dt");
        const number = document.createElement("dd");
        name.textContent = label ?? "";
        number.textContent = value ?? "";
        item.append(name, number);
        list.append(item);
    }
    const dated = stats.activity.reduce((total, day) => total + day.ratings.length, 0);
    const footer = document.createElement("div");
    footer.className = "cm-analysis-footer";
    const collapse = document.createElement("button");
    collapse.type = "button";
    collapse.className = "cm-analysis-pill";
    collapse.textContent = "Свернуть статистику";
    collapse.addEventListener("click", onCollapse);
    footer.append(collapse);
    target.replaceChildren(list, createStatisticsImageExport(stats), createActivityCalendar(stats.activity, stats.count - dated, period, onPeriod),
        ...createCollectionCharts(stats), footer);
}

export function attachRatingsTabs(slot: HTMLElement, native: NativeTabs, getTarget: () => PageTarget | null): {
    native: NativeTabs; isMounted(): boolean; close(): void; dispose(): void; refresh(): void;
} {
    const { strip, all, online } = native;
    const branches: HTMLElement[] = [];
    for (let parent = strip.parentElement; parent; parent = parent.parentElement) {
        branches.push(parent);
        if (parent === slot) break;
    }
    const tab = viewButton("Статистика", "Анализ коллекции");
    tab.dataset.cinemetricsStatsTab = "";
    const collectionTab = viewButton("Коллекция", "Фильтры и оценки");
    collectionTab.dataset.cinemetricsCollectionTab = "";
    const details = document.createElement("section");
    details.id = "cinemetrics-collection-statistics";
    details.dataset.cinemetricsStats = "";
    details.setAttribute("aria-label", "Статистика коллекции");
    tab.setAttribute("aria-controls", details.id);
    collectionTab.setAttribute("aria-controls", details.id);
    const listeners = new AbortController();
    let revision = 0;
    let period: string | undefined;
    let active: View | null = null;
    let screen: ReturnType<typeof createCollectionBrowser> | undefined;
    let screenProfile: string | undefined;

    const close = () => {
        revision++;
        active = null;
        stopSectionMotion(details);
        details.hidden = true;
        details.inert = false;
        tab.setAttribute("aria-expanded", "false");
        collectionTab.setAttribute("aria-expanded", "false");
        delete strip.dataset.cinemetricsStatisticsOpen;
        for (const branch of branches) delete branch.dataset.cinemetricsStatisticsBranch;
    };
    const collapse = (view: View) => {
        revision++;
        active = null;
        const button = view === "statistics" ? tab : collectionTab;
        button.setAttribute("aria-expanded", "false");
        button.focus({ preventScroll: true });
        scrollToSection(strip);
        hideSection(details, close);
    };
    const refresh = async () => {
        const view = active;
        if (!view) return;
        const requested = ++revision;
        const target = getTarget();
        if (!target) {
            details.textContent = "Определи числовой ID профиля, чтобы открыть локальные данные.";
            return;
        }
        if (view === "statistics") details.textContent = "Загрузка статистики…";
        else if (!screen || !details.contains(screen.element) || target.expectedProfileId !== screenProfile) {
            details.textContent = "Загрузка коллекции…";
        }
        try {
            const result = await sendRequest({ ...target, type: view === "statistics" ? "collection-stats" : "collection-works" });
            if (requested !== revision) return;
            if (result.type === "collection-stats") {
                resizeSection(details, () => showStats(details, result.stats, period,
                    (next) => { period = next; }, () => collapse("statistics")));
            }
            else if (result.type === "collection-works") {
                if (!screen || screenProfile !== target.expectedProfileId) {
                    screen = createCollectionBrowser();
                    screenProfile = target.expectedProfileId;
                }
                const nextScreen = screen;
                resizeSection(details, () => {
                    nextScreen.update(result.works);
                    if (!details.contains(nextScreen.element)) details.replaceChildren(nextScreen.element);
                });
            }
            else if (result.type === "error") details.textContent = ERROR_TEXT[result.code];
            else throw new Error("Unexpected statistics response");
        } catch (error) {
            if (requested !== revision) return;
            console.warn("Cinemetrics statistics could not load", error);
            details.textContent = ERROR_TEXT["storage-unavailable"];
        }
    };
    const open = (view: View) => {
        if (active === view) {
            collapse(view);
            return;
        }
        active = view;
        stopSectionMotion(details);
        details.hidden = false;
        details.inert = false;
        details.setAttribute("aria-label", view === "statistics" ? "Статистика коллекции" : "Локальная коллекция");
        tab.setAttribute("aria-expanded", String(view === "statistics"));
        collectionTab.setAttribute("aria-expanded", String(view === "collection"));
        strip.dataset.cinemetricsStatisticsOpen = "";
        for (const branch of branches) branch.dataset.cinemetricsStatisticsBranch = "";
        void refresh();
    };
    tab.addEventListener("click", () => open("statistics"), { signal: listeners.signal });
    collectionTab.addEventListener("click", () => open("collection"), { signal: listeners.signal });
    all.addEventListener("click", close, { signal: listeners.signal });
    online.addEventListener("click", close, { signal: listeners.signal });
    close();
    strip.dataset.cinemetricsTabStrip = "";
    all.after(collectionTab, tab);
    strip.after(details);
    return {
        native, close, refresh: () => void refresh(),
        isMounted: () => strip.nextElementSibling === details && tab.parentElement === strip && collectionTab.parentElement === strip &&
            branches.every((branch, index) => (index === 0 ? strip : branches[index - 1])?.parentElement === branch),
        dispose() {
            close();
            listeners.abort();
            tab.remove();
            collectionTab.remove();
            details.remove();
            delete strip.dataset.cinemetricsTabStrip;
        },
    };
}
