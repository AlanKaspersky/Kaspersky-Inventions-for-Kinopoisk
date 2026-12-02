import { ERROR_TEXT } from "../core/text.ts";
import { sendRequest } from "../core/messaging.ts";
import type { PageTarget } from "../core/messaging.ts";
import type { CollectionStats } from "../core/collection-stats.ts";
import type { NativeTabs } from "./ratings-placement.ts";

function showStats(target: HTMLElement, stats: CollectionStats): void {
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
    target.replaceChildren(list);
}

export function attachRatingsTabs(native: NativeTabs, getTarget: () => PageTarget | null): {
    native: NativeTabs; close(): void; dispose(): void; refresh(): void;
} {
    const { strip, all, online } = native;
    const tab = document.createElement("button");
    tab.type = "button";
    tab.dataset.cinemetricsStatsTab = "";
    const title = document.createElement("span");
    title.textContent = "Статистика";
    const subtitle = document.createElement("small");
    subtitle.textContent = "Анализ коллекции";
    tab.append(title, subtitle);
    const details = document.createElement("section");
    details.id = "cinemetrics-collection-statistics";
    details.dataset.cinemetricsStats = "";
    details.setAttribute("aria-label", "Статистика коллекции");
    details.setAttribute("aria-live", "polite");
    tab.setAttribute("aria-controls", details.id);
    const listeners = new AbortController();
    let revision = 0;

    const close = () => {
        revision++;
        details.hidden = true;
        tab.setAttribute("aria-expanded", "false");
        delete strip.dataset.cinemetricsStatisticsOpen;
    };
    const refresh = async () => {
        if (details.hidden) return;
        const target = getTarget();
        if (!target) {
            details.textContent = "Определи числовой ID профиля, чтобы увидеть статистику.";
            return;
        }
        const requested = ++revision;
        details.textContent = "Загрузка статистики…";
        try {
            const result = await sendRequest({ ...target, type: "collection-stats" });
            if (requested !== revision) return;
            if (result.type === "collection-stats") showStats(details, result.stats);
            else if (result.type === "error") details.textContent = ERROR_TEXT[result.code];
            else throw new Error("Unexpected statistics response");
        } catch (error) {
            if (requested !== revision) return;
            console.warn("Cinemetrics statistics could not load", error);
            details.textContent = ERROR_TEXT["storage-unavailable"];
        }
    };
    tab.addEventListener("click", () => {
        if (!details.hidden) {
            close();
            return;
        }
        details.hidden = false;
        tab.setAttribute("aria-expanded", "true");
        strip.dataset.cinemetricsStatisticsOpen = "";
        void refresh();
    }, { signal: listeners.signal });
    all.addEventListener("click", close, { signal: listeners.signal });
    online.addEventListener("click", close, { signal: listeners.signal });
    close();
    strip.dataset.cinemetricsTabStrip = "";
    all.after(tab);
    strip.after(details);
    return {
        native, close, refresh: () => void refresh(),
        dispose() {
            close();
            listeners.abort();
            tab.remove();
            details.remove();
            delete strip.dataset.cinemetricsTabStrip;
        },
    };
}
