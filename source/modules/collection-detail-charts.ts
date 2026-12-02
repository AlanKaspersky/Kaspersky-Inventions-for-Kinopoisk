import { EVENING_START_HOUR } from "../core/collection-details.ts";
import type { CollectionDetails } from "../core/collection-details.ts";
import type { CollectionStats } from "../core/collection-stats.ts";
import { workUrl } from "../core/work-metadata.ts";
import { card, column, columns, fixed, horizontalBar, integer, metrics, node, percent, ratingCount, svg } from "./collection-chart-elements.ts";

const ageLabels = ["Год выхода", "1–2 года", "3–5 лет", "6–10 лет", "11–20 лет", "Более 20 лет"];
const runtimeLabels = ["До 80 минут", "81–100 минут", "101–120 минут", "121–140 минут", "141–160 минут", "Более 160 минут"];
const hourFormatter = new Intl.NumberFormat("ru-RU", { style: "unit", unit: "hour", unitDisplay: "long" });
const dayFormatter = new Intl.NumberFormat("ru-RU", { style: "unit", unit: "day", unitDisplay: "short", maximumFractionDigits: 2 });
const pauseFormatter = new Intl.NumberFormat("ru-RU", { style: "unit", unit: "day", unitDisplay: "long" });

function ratingLabel(average: number | null): string {
    return average === null ? "—" : fixed.format(average);
}

function bar(label: string, value: string, ratio: number): HTMLElement {
    return horizontalBar(node("div", "cm-analysis-stat-bar"), label, node("strong", "", value), ratio);
}

function cinematicEras(eras: CollectionDetails["eras"], count: number): HTMLElement {
    const panel = card("Кинематографические эпохи", "eras");
    const known = eras.reduce((sum, era) => sum + era.count, 0);
    if (!known) {
        panel.append(node("p", "cm-analysis-muted", "В локальной коллекции пока нет произведений с известным годом выпуска."));
        return panel;
    }
    const controls = node("div", "cm-analysis-controls");
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", "Показатель по эпохам");
    const averageButton = node("button", "cm-analysis-pill", "Средняя оценка");
    const countButton = node("button", "cm-analysis-pill", "Количество");
    averageButton.type = countButton.type = "button";
    controls.append(averageButton, countButton);
    const chart = node("div", "cm-analysis-stat-bars cm-analysis-eras");
    const max = Math.max(...eras.map((era) => era.count));
    const year = new Date().getFullYear();
    const render = (byAverage: boolean) => {
        averageButton.setAttribute("aria-pressed", String(byAverage));
        countButton.setAttribute("aria-pressed", String(!byAverage));
        chart.replaceChildren(...eras.map(({ start, lastRelease, average, count: amount }) => {
            const end = start === null ? 0 : Math.min(start + 9, Math.max(year, lastRelease ?? start));
            const label = start === null ? "До 1990" : end === start ? String(start) : `${start}–${end}`;
            const row = bar(label, byAverage ? ratingLabel(average) : integer.format(amount), byAverage ? (average ?? 0) / 10 : amount / max);
            if (byAverage) row.title = ratingCount(amount);
            return row;
        }));
    };
    averageButton.addEventListener("click", () => render(true));
    countButton.addEventListener("click", () => render(false));
    render(true);
    panel.append(controls, chart);
    if (known < count) panel.append(node("p", "cm-analysis-muted", `Год выпуска известен для ${integer.format(known)} из ${integer.format(count)} произведений.`));
    return panel;
}

function genreCompatibility({ genres, cells }: CollectionDetails["matrix"]): HTMLElement {
    const panel = card("Совместимость жанров", "genre-matrix");
    if (!genres.length) {
        panel.append(node("p", "cm-analysis-muted", "В локальной коллекции пока нет данных о жанрах."));
        return panel;
    }
    const names = genres.map((name) => name.charAt(0).toLocaleUpperCase("ru-RU") + name.slice(1));
    const values = cells.flatMap((row) => row.flatMap(({ average }) => average === null ? [] : [average]));
    const min = Math.min(...values);
    const max = Math.max(...values);
    const scroll = node("div", "cm-analysis-scroll cm-analysis-matrix-scroll");
    scroll.tabIndex = 0;
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", "Матрица жанров");
    const table = node("table", "cm-analysis-matrix");
    table.setAttribute("aria-label", "Средние оценки сочетаний наиболее частых жанров");
    const head = node("thead");
    const header = node("tr");
    header.append(node("td"));
    for (const name of names) {
        const label = node("th");
        label.scope = "col";
        label.title = name;
        label.append(node("span", "", name));
        header.append(label);
    }
    head.append(header);
    const body = node("tbody");
    for (const [index, row] of cells.entries()) {
        const line = node("tr");
        const label = node("th", "", names[index]);
        label.scope = "row";
        line.append(label);
        for (const { count, average } of row) {
            const cell = node("td", "cm-analysis-matrix-cell", ratingLabel(average));
            cell.title = ratingCount(count);
            cell.setAttribute("aria-label", `${ratingLabel(average)} · ${ratingCount(count)}`);
            if (average !== null) {
                const intensity = max > min ? (average - min) / (max - min) : 0.5;
                cell.style.backgroundColor = `rgba(255, 85, 0, ${0.32 + 0.46 * intensity})`;
            }
            line.append(cell);
        }
        body.append(line);
    }
    table.append(head, body);
    scroll.append(table);
    panel.append(scroll, node("p", "cm-analysis-muted",
        "Средняя оценка произведений с обоими жанрами. Диагональ показывает среднюю по одному жанру. Чем темнее ячейка, тем выше оценка."));
    return panel;
}

function ratingHours(hours: readonly number[], count: number): HTMLElement {
    const panel = card("Время выставления оценок", "hours");
    const known = hours.reduce((sum, hourCount) => sum + hourCount, 0);
    if (!known) {
        panel.append(node("p", "cm-analysis-muted", "Время выставления оценок пока неизвестно."));
        return panel;
    }
    const max = Math.max(...hours);
    const peak = `${String(hours.indexOf(max)).padStart(2, "0")}:00`;
    const evening = hours.slice(EVENING_START_HOUR).reduce((sum, hourCount) => sum + hourCount, 0);
    const { wrapper, chart } = columns(24, "Количество выставленных оценок по часам");
    wrapper.tabIndex = 0;
    wrapper.setAttribute("role", "region");
    wrapper.setAttribute("aria-label", "График оценок по часам");
    chart.classList.add("cm-analysis-hours");
    for (const [hour, value] of hours.entries()) {
        const mark = node("div");
        const label = String(hour).padStart(2, "0");
        column(mark, hour % 3 === 0 ? label : "", value, max, 0.3 + 0.7 * value / max);
        mark.title = `${label}:00 · ${ratingCount(value)}`;
        mark.setAttribute("role", "img");
        mark.setAttribute("aria-label", mark.title);
        chart.append(mark);
    }
    panel.append(wrapper, metrics([["Пиковый час", peak], ["Вечерние оценки", percent.format(evening / known)]]),
        node("p", "cm-analysis-muted", `Вечерние часы — 18:00–23:59.${known < count ? ` Время известно для ${integer.format(known)} из ${integer.format(count)} оценок.` : ""}`));
    return panel;
}

function ageAtRating(ages: readonly number[], count: number): HTMLElement {
    const panel = card("Новинки или классика?", "release-age");
    const known = ages.reduce((sum, ageCount) => sum + ageCount, 0);
    if (!known) {
        panel.append(node("p", "cm-analysis-muted", "Для расчёта нужны год выпуска и дата выставления оценки."));
        return panel;
    }
    const max = Math.max(...ages);
    const chart = node("div", "cm-analysis-stat-bars");
    for (const [index, amount] of ages.entries()) {
        const row = bar(ageLabels[index] ?? "", percent.format(amount / known), amount / max);
        row.title = ratingCount(amount);
        chart.append(row);
    }
    panel.append(chart, node("p", "cm-analysis-muted", `Разница между годом выпуска и годом оценки. Учтено ${integer.format(known)} из ${integer.format(count)} произведений.`));
    return panel;
}

function catalogueRuntime(runtime: CollectionDetails["runtime"], films: number): HTMLElement {
    const panel = card("Хронометраж коллекции", "runtime");
    if (!runtime.totalMinutes) {
        panel.append(node("p", "cm-analysis-muted", "В локальной базе пока нет полного хронометража фильмов."));
        return panel;
    }
    const total = runtime.totalMinutes;
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    const duration = [hours ? hourFormatter.format(hours) : "", minutes ? `${integer.format(minutes)} мин` : ""].filter(Boolean).join(" ");
    const known = runtime.groups.reduce((sum, group) => sum + group.count, 0);
    const equivalent = total >= 1440 ? ` · ${dayFormatter.format(total / 1440)}` : "";
    const chart = node("div", "cm-analysis-stat-bars cm-analysis-runtime-bars");
    for (const [index, { average, count }] of runtime.groups.entries()) {
        const row = bar(runtimeLabels[index] ?? "", ratingLabel(average), (average ?? 0) / 10);
        row.title = ratingCount(count);
        chart.append(row);
    }
    panel.append(node("strong", "cm-analysis-runtime-total", duration),
        node("p", "cm-analysis-muted", `Каталожная длительность ${integer.format(known)} из ${integer.format(films)} оценённых фильмов${equivalent}.`),
        chart, node("p", "cm-analysis-muted", "Средняя личная оценка по длительности фильма."));
    return panel;
}

const recordIcons = {
    day: "M4 3v4m8-4v4M2 7h12M3 5h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM5 10h.5m2.5 0h.5m2.5 0h.5M5 12h.5m2.5 0h.5",
    month: "M4 3v4m8-4v4M2 8h12M3 5h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
    year: "M3 13V9m5 4V3m5 10V6",
    gap: "M5 2h6m-6 12h6M5 2v3l3 3-3 3v3m6-12v3L8 8l3 3v3",
    film: "M2 7h12v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7zm0 0-1-3 12-2 1 3L2 7zm3-4 2 3m2-4 2 3",
    star: "m8 2 1.8 3.8 4.2.6-3 2.9.7 4.2L8 11.6l-3.7 1.9.7-4.2-3-2.9 4.2-.6L8 2z",
};

function personalRecords(stats: CollectionStats): HTMLElement {
    const panel = card("Личные рекорды", "records");
    const { day, month, year, longestPause, oldestFilm } = stats.analytics.details.records;
    const grid = node("dl", "cm-analysis-records");
    const days = longestPause === null ? "—" : pauseFormatter.format(longestPause);
    const rows = [
        ["day", "Оценок за один день", day ? integer.format(day.count) : "—", day?.period.split("-").reverse().join(".")],
        ["month", "Оценок за месяц", month ? integer.format(month.count) : "—", month?.period.split("-").reverse().join(".")],
        ["year", "Оценок за год", year ? integer.format(year.count) : "—", year?.year.toString()],
        ["gap", "Самое долгое затишье", days, undefined],
        ["film", "Самый старый фильм", oldestFilm?.year.toString() ?? "—", oldestFilm?.title],
        ["star", "Максимальных оценок", integer.format(stats.analytics.scores.at(-1)?.works.length ?? 0), undefined],
    ] as const;
    for (const [key, label, value, context] of rows) {
        const block = node("div", "cm-analysis-record");
        const icon = svg("svg", { viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": "true" });
        icon.append(svg("path", { d: recordIcons[key], fill: "none", stroke: "currentColor", "stroke-width": 1.3, "stroke-linecap": "round", "stroke-linejoin": "round" }));
        const labelNode = node("dt", "", label);
        const valueNode = node("dd", "", value);
        block.append(icon, labelNode, valueNode);
        if (context) {
            const subtitle = node("small", "cm-analysis-muted");
            if (key === "film" && oldestFilm) {
                const link = node("a", "", context);
                link.href = workUrl({ type: "film", kinopoiskId: oldestFilm.kinopoiskId });
                subtitle.append(link);
            } else subtitle.textContent = context;
            valueNode.append(subtitle);
        }
        grid.append(block);
    }
    panel.append(grid);
    return panel;
}

export function createCollectionDetailCharts(stats: CollectionStats): HTMLElement[] {
    const { eras, matrix, hours, ages, runtime } = stats.analytics.details;
    return [cinematicEras(eras, stats.count), genreCompatibility(matrix), ratingHours(hours, stats.count), ageAtRating(ages, stats.count),
        catalogueRuntime(runtime, stats.films), personalRecords(stats)];
}
