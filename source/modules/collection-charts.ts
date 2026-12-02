import type { AnnualStats, AudienceStats, GenreStats, PersonStats, ScoredWork, ScoreBucket } from "../core/collection-analytics.ts";
import type { CollectionStats } from "../core/collection-stats.ts";
import { workUrl } from "../core/work-metadata.ts";
import { card, column, columns, decimal, fixed, horizontalBar, integer, metrics, node, percent, ratingCount, svg } from "./collection-chart-elements.ts";
import { createCollectionDetailCharts } from "./collection-detail-charts.ts";

const signed = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" });
const RESULTS_PAGE_SIZE = 40;

function workTitle(work: ScoredWork): HTMLElement {
    const title = work.type === "unknown" ? node("span") : node("a");
    title.textContent = work.title;
    if (title instanceof HTMLAnchorElement && work.type !== "unknown") {
        title.href = workUrl({ type: work.type, kinopoiskId: work.kinopoiskId });
    }
    return title;
}

function showResults(target: HTMLElement, label: string, works: readonly ScoredWork[]): void {
    const summary = node("h4", "", `${label} · ${integer.format(works.length)}`);
    summary.setAttribute("role", "status");
    target.hidden = false;
    target.replaceChildren(summary);
    if (!works.length) {
        target.append(node("p", "cm-analysis-muted", "В этой группе нет произведений."));
        return;
    }
    const sorted = [...works].sort((a, b) => a.title.localeCompare(b.title, "ru-RU") || a.kinopoiskId - b.kinopoiskId);
    const list = node("ul", "cm-analysis-list");
    const more = node("button", "cm-analysis-pill", "Показать ещё");
    more.type = "button";
    let offset = 0;
    const append = () => {
        const items = sorted.slice(offset, offset + RESULTS_PAGE_SIZE);
        for (const work of items) {
            const row = node("li");
            row.append(workTitle(work), node("strong", "", `${work.score}/10`));
            list.append(row);
        }
        offset += items.length;
        more.hidden = offset >= sorted.length;
    };
    more.addEventListener("click", append);
    target.append(list, more);
    append();
}

function distribution(stats: CollectionStats): HTMLElement {
    const panel = card("Распределение оценок", "distribution");
    const { scores, median } = stats.analytics;
    panel.append(metrics([
        ["Средняя оценка", stats.average === null ? "—" : decimal.format(stats.average)],
        ["Медиана", median === null ? "—" : decimal.format(median)],
        ["Оценок 10/10", integer.format(scores.at(-1)?.works.length ?? 0)],
    ]));
    const max = Math.max(1, ...scores.map(({ works }) => works.length));
    const { wrapper, chart } = columns(scores.length, "Личные оценки от 1 до 10");
    const results = node("div", "cm-analysis-results");
    results.hidden = true;
    let selected: HTMLButtonElement | undefined;
    for (const { score, works } of scores) {
        const mark = node("button");
        mark.type = "button";
        mark.dataset.score = String(score);
        mark.setAttribute("aria-pressed", "false");
        mark.title = `${score}/10 · ${integer.format(works.length)} из ${integer.format(stats.count)} · ${percent.format(works.length / stats.count)}`;
        mark.setAttribute("aria-label", mark.title);
        column(mark, String(score), works.length, max, 0.25 + 0.75 * (score - 1) / 9);
        mark.addEventListener("click", () => {
            selected?.setAttribute("aria-pressed", "false");
            if (selected === mark) {
                selected = undefined;
                results.hidden = true;
                return;
            }
            selected = mark;
            mark.setAttribute("aria-pressed", "true");
            showResults(results, `Оценка ${score}/10`, works);
        });
        chart.append(mark);
    }
    panel.append(wrapper, node("p", "cm-analysis-muted", "Нажми на столбец, чтобы открыть произведения с этой оценкой."), results);
    return panel;
}

function genrePreferences(genres: readonly GenreStats[], buckets: readonly ScoreBucket[]): HTMLElement {
    const panel = card("Жанровые предпочтения", "genres");
    if (!genres.length) {
        panel.append(node("p", "cm-analysis-muted", "В локальной базе пока нет данных о жанрах."));
        return panel;
    }
    const works = new Map<number, ScoredWork>();
    for (const bucket of buckets) for (const work of bucket.works) works.set(work.kinopoiskId, work);
    const controls = node("div", "cm-analysis-controls");
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", "Сортировка жанров");
    const countButton = node("button", "cm-analysis-pill", "Количество");
    const averageButton = node("button", "cm-analysis-pill", "Средняя оценка");
    countButton.type = averageButton.type = "button";
    controls.append(countButton, averageButton);
    const ranked = node("div", "cm-analysis-genres");
    const results = node("div", "cm-analysis-results");
    let selected: HTMLButtonElement | undefined;
    const render = (byAverage: boolean) => {
        countButton.setAttribute("aria-pressed", String(!byAverage));
        averageButton.setAttribute("aria-pressed", String(byAverage));
        results.hidden = true;
        selected = undefined;
        const order = [...genres].sort((a, b) => (byAverage ? b.average - a.average : 0) ||
            b.count - a.count || a.name.localeCompare(b.name, "ru-RU"));
        const max = byAverage ? 10 : order[0]?.count ?? 1;
        ranked.replaceChildren(...order.slice(0, 10).map(({ name, count, average, workIds }) => {
            const row = node("button", "cm-analysis-genre");
            row.type = "button";
            row.setAttribute("aria-pressed", "false");
            const label = `${name.charAt(0).toLocaleUpperCase("ru-RU")}${name.slice(1)}`;
            const value = node("strong", "", byAverage ? fixed.format(average) : integer.format(count));
            if (byAverage) value.append(node("small", "cm-analysis-muted", ` · ${ratingCount(count)}`));
            horizontalBar(row, label, value, (byAverage ? average : count) / max);
            row.addEventListener("click", () => {
                selected?.setAttribute("aria-pressed", "false");
                if (selected === row) {
                    selected = undefined;
                    results.hidden = true;
                    return;
                }
                selected = row;
                row.setAttribute("aria-pressed", "true");
                showResults(results, label, workIds.flatMap((id) => works.get(id) ?? []));
            });
            return row;
        }));
    };
    countButton.addEventListener("click", () => render(false));
    averageButton.addEventListener("click", () => render(true));
    render(false);
    panel.append(controls, ranked, results);
    const withGenre = new Set(genres.flatMap(({ workIds }) => workIds)).size;
    if (withGenre < works.size) {
        panel.append(node("p", "cm-analysis-muted", `Жанры известны для ${integer.format(withGenre)} из ${integer.format(works.size)} произведений.`));
    }
    return panel;
}

function averageTrend(years: readonly AnnualStats[]): HTMLElement {
    const panel = card("Динамика средней оценки", "average");
    if (!years.length) {
        panel.append(node("p", "cm-analysis-muted", "Нет оценок с известной датой."));
        return panel;
    }
    const lowest = Math.min(...years.map(({ average }) => average));
    const highest = Math.max(...years.map(({ average }) => average));
    const range = highest - lowest;
    const step = range <= 2 ? 0.5 : range <= 5 ? 1 : 2;
    const low = Math.max(step === 2 ? 0 : 1, Math.floor((lowest - 0.2) / step) * step);
    const high = Math.min(10, Math.ceil((highest + 0.2) / step) * step);
    const left = 40, top = 33, bottom = 236;
    const width = Math.max(620, years.length * 68 + 76);
    const right = width - 32;
    const y = (value: number) => bottom - (bottom - top) * (value - low) / (high - low);
    const graphic = svg("svg", { viewBox: `0 0 ${width} 275`, role: "img", "aria-label": "Средняя личная оценка по годам выставления" });
    graphic.style.minWidth = `${Math.max(450, years.length * 59 + 50)}px`;
    graphic.append(svg("desc", {}, years.map(({ year, average, count }) => `${year} · ${decimal.format(average)} (${ratingCount(count)})`).join("\n")));
    for (let tick = low; tick <= high; tick += step) {
        const position = y(tick);
        graphic.append(svg("line", { x1: left, x2: right, y1: position, y2: position, class: "cm-analysis-gridline" }),
            svg("text", { x: left - 10, y: position, "text-anchor": "end", "dominant-baseline": "middle", class: "cm-analysis-axis" }, decimal.format(tick)));
    }
    const segments: { x: number; y: number; year: AnnualStats }[][] = [];
    const points = years.map((year, index) => {
        const point = { x: years.length === 1 ? (left + right) / 2 : left + (right - left) * index / (years.length - 1), y: y(year.average), year };
        const segment = segments.at(-1);
        if (segment && year.year === (years[index - 1]?.year ?? 0) + 1) segment.push(point);
        else segments.push([point]);
        return point;
    });
    for (const segment of segments) {
        const first = segment[0];
        const last = segment.at(-1);
        if (!first || !last || first === last) continue;
        const positions = segment.map(({ x, y: pointY }) => `${x},${pointY}`).join(" ");
        graphic.append(svg("polygon", { points: `${first.x},${bottom} ${positions} ${last.x},${bottom}`, class: "cm-analysis-area" }),
            svg("polyline", { points: positions, class: "cm-analysis-line" }));
    }
    for (const { x, y: pointY, year } of points) {
        const dot = svg("circle", { cx: x, cy: pointY, r: 5.3, class: "cm-analysis-dot" });
        dot.append(svg("title", {}, `${year.year} · ${decimal.format(year.average)} · ${ratingCount(year.count)}`));
        graphic.append(dot, svg("text", { x, y: pointY - 14, "text-anchor": "middle" }, decimal.format(year.average)),
            svg("text", { x, y: bottom + 25, "text-anchor": "middle", class: "cm-analysis-axis" }, String(year.year)));
    }
    const wrapper = node("div", "cm-analysis-scroll cm-analysis-trend");
    wrapper.append(graphic);
    panel.append(wrapper, node("p", "cm-analysis-muted", "По году выставления оценки."));
    return panel;
}

function collectionGrowth(years: readonly AnnualStats[], count: number): HTMLElement {
    const panel = card("Рост коллекции", "growth");
    const max = years.at(-1)?.cumulative;
    if (!max) {
        panel.append(node("p", "cm-analysis-muted", "Нет оценок с известной датой."));
        return panel;
    }
    const { wrapper, chart } = columns(years.length, "Накопительное количество оценок к концу года");
    for (const [index, { year, cumulative }] of years.entries()) {
        const mark = node("div");
        column(mark, String(year), cumulative, max, 0.42 + 0.58 * (index + 1) / years.length);
        chart.append(mark);
    }
    panel.append(wrapper, node("p", "cm-analysis-muted", count > max
        ? `Оценки с известной датой · ${integer.format(max)} из ${integer.format(count)}.` : "Накопительное количество оценок по годам."));
    return panel;
}

function tone(delta: number): string {
    return delta > 0 ? "cm-analysis-positive" : delta < 0 ? "cm-analysis-negative" : "";
}

function audienceComparison(stats: AudienceStats | null, count: number): HTMLElement {
    const panel = card("Ты и Кинопоиск", "audience");
    if (!stats) {
        panel.append(node("p", "cm-analysis-muted", "В локальной базе пока нет общественных рейтингов для сравнения."));
        return panel;
    }
    panel.append(metrics([
        ["Твоя оценка", fixed.format(stats.personalAverage)], ["Кинопоиск", fixed.format(stats.audienceAverage)],
        ["Разница", signed.format(stats.difference), tone(stats.difference)],
    ]));
    const bar = node("div", "cm-analysis-audience-bar");
    bar.setAttribute("aria-hidden", "true");
    const legend = node("ul", "cm-analysis-audience-legend cm-analysis-muted");
    const buckets = [["Выше общественного рейтинга", stats.above, "above"], ["Совпадает", stats.equal, "equal"],
        ["Ниже", stats.below, "below"]] as const;
    for (const [label, total, key] of buckets) {
        const segment = node("span");
        segment.dataset.comparison = key;
        segment.style.width = `${total / stats.count * 100}%`;
        bar.append(segment);
        if (key !== "equal" || total) legend.append(node("li", "", `${label} — ${integer.format(total)}`));
    }
    panel.append(bar, legend, node("p", "cm-analysis-muted", `Сопоставлено ${integer.format(stats.count)} из ${integer.format(count)} оценок.`));
    if (stats.extremes.length) {
        const list = node("ul", "cm-analysis-list cm-analysis-extremes");
        for (const entry of stats.extremes) {
            const row = node("li");
            const details = node("div");
            details.append(workTitle(entry), node("small", "cm-analysis-muted", `Кинопоиск ${fixed.format(entry.audience)}`));
            const score = node("div", `cm-analysis-difference ${tone(entry.delta)}`);
            score.append(node("strong", "", `${entry.score}/10`), node("small", "", signed.format(entry.delta)));
            row.append(details, score);
            list.append(row);
        }
        panel.append(node("h4", "", "Наибольшие расхождения"), list);
    }
    return panel;
}

function topPeople(title: string, role: "directors" | "actors", people: readonly PersonStats[], minimum: number): HTMLElement {
    const panel = card(title, role);
    if (!people.length) {
        panel.append(node("p", "cm-analysis-muted", "В локальной базе пока нет данных об этих участниках."));
        return panel;
    }
    const label = node("label", "cm-analysis-minimum cm-analysis-muted", "Минимум оценённых произведений");
    const input = node("input");
    input.type = "number";
    input.min = "1";
    input.step = "1";
    input.value = String(minimum);
    label.append(input);
    const list = node("ol", "cm-analysis-people");
    const empty = node("p", "cm-analysis-muted", "Никто не достиг этого порога.");
    empty.setAttribute("role", "status");
    const render = () => {
        if (!input.validity.valid || !Number.isSafeInteger(input.valueAsNumber)) return;
        const leaders = people.filter(({ count }) => count >= input.valueAsNumber).slice(0, 5);
        list.replaceChildren(...leaders.map(({ name, kinopoiskPersonId, count, average }) => {
            const item = node("li");
            const details = node("div");
            const person = kinopoiskPersonId === null ? node("span") : node("a");
            person.textContent = name;
            if (person instanceof HTMLAnchorElement) person.href = `/name/${kinopoiskPersonId}/`;
            details.append(person, node("small", "cm-analysis-muted", `Оценённых произведений · ${integer.format(count)}`));
            item.append(details, node("strong", "cm-analysis-positive", fixed.format(average)));
            return item;
        }));
        empty.hidden = leaders.length !== 0;
    };
    input.required = true;
    input.addEventListener("input", render);
    render();
    panel.append(label, list, empty);
    return panel;
}

export function createCollectionCharts(stats: CollectionStats): HTMLElement[] {
    const { genres, scores, annual, audience, directors, actors } = stats.analytics;
    return [distribution(stats), genrePreferences(genres, scores), averageTrend(annual), collectionGrowth(annual, stats.count),
        audienceComparison(audience, stats.count), topPeople("Топ режиссёров", "directors", directors, 5),
        topPeople("Топ актёров", "actors", actors, 10), ...createCollectionDetailCharts(stats)];
}
