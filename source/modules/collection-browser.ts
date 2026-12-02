import { filterCollection, labelKey } from "../core/collection-filter.ts";
import type { CollectionWork } from "../core/collection-filter.ts";
import { workUrl } from "../core/work-metadata.ts";
import { integer, node } from "./collection-chart-elements.ts";
import { resizeSection } from "./section-motion.ts";

const PAGE_SIZE = 30;

function ratingSelect(label: string, initial: number): HTMLSelectElement {
    const select = node("select");
    select.setAttribute("aria-label", label);
    for (let score = 1; score <= 10; score++) select.add(new Option(String(score)));
    select.value = String(initial);
    return select;
}

function collectionRow(work: CollectionWork): HTMLLIElement {
    const row = node("li", "cm-collection-row");
    const description = node("div", "cm-collection-description");
    const { kinopoiskId, type, title, ratedAt } = work;
    const name = type === "unknown" ? node("span", "", title) : node("a", "", title);
    if (name instanceof HTMLAnchorElement && type !== "unknown") name.href = workUrl({ type, kinopoiskId });
    description.append(name);
    if (work.genres.length) description.append(node("small", "cm-collection-muted", work.genres.join(", ")));
    if (ratedAt) {
        const time = node("time", "cm-collection-muted", `${ratedAt.slice(0, 10).split("-").reverse().join(".")} · ${ratedAt.slice(11)}`);
        time.dateTime = ratedAt;
        description.append(time);
    } else description.append(node("small", "cm-collection-muted", "Дата оценки неизвестна"));
    const score = node("strong", "cm-collection-score", `${work.score}/10`);
    row.append(description, score);
    return row;
}

export function createCollectionBrowser(): { element: HTMLElement; update(works: CollectionWork[]): void } {
    const element = node("section", "cm-analysis-card cm-collection-browser");
    element.dataset.cinemetricsCollection = "";
    const heading = node("div", "cm-collection-heading");
    const reset = node("button", "cm-analysis-pill", "Сбросить фильтры");
    reset.type = "button";
    heading.append(node("h3", "", "Локальная коллекция"), reset);

    const scores = new Set<number>();
    const scoresField = node("fieldset", "cm-collection-filters");
    const scoreChoices = node("div", "cm-collection-scores");
    const scoreInputs: HTMLInputElement[] = [];
    for (let score = 1; score <= 10; score++) {
        const choice = node("label");
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.addEventListener("change", () => {
            if (checkbox.checked) scores.add(score);
            else scores.delete(score);
            render();
        });
        scoreInputs.push(checkbox);
        choice.append(checkbox, node("span", "", String(score)));
        scoreChoices.append(choice);
    }
    const minimum = ratingSelect("Минимальная личная оценка", 1);
    const maximum = ratingSelect("Максимальная личная оценка", 10);
    const range = node("div", "cm-collection-controls");
    const minLabel = node("label", "", "От");
    minLabel.append(minimum);
    const maxLabel = node("label", "", "До");
    maxLabel.append(maximum);
    range.append(minLabel, maxLabel);
    scoresField.append(node("legend", "", "Личная оценка"), scoreChoices, range);

    const include = new Set<string>();
    const exclude = new Set<string>();
    const genres = node("details", "cm-collection-filters");
    const genreSummary = node("summary", "", "Жанры");
    const genreMode = node("select");
    genreMode.setAttribute("aria-label", "Совпадение жанров");
    genreMode.add(new Option("Любой из выбранных", "any"));
    genreMode.add(new Option("Все выбранные", "all"));
    const genreChoices = node("div", "cm-collection-genres");
    genres.append(genreSummary, genreMode, genreChoices);
    genreSummary.addEventListener("click", (event) => {
        event.preventDefault();
        resizeSection(genres, () => { genres.open = !genres.open; });
    });

    const results = node("div", "cm-collection-results");
    const resultsHeader = node("div", "cm-collection-heading");
    const count = node("p", "cm-collection-muted");
    count.setAttribute("role", "status");
    const order = node("select");
    order.setAttribute("aria-label", "Сортировка по дате оценки");
    order.add(new Option("Сначала новые оценки", "newest"));
    order.add(new Option("Сначала старые оценки", "oldest"));
    resultsHeader.append(count, order);
    const list = node("ul", "cm-collection-list");
    const empty = node("p", "cm-collection-muted");
    const pager = node("div", "cm-collection-controls cm-collection-pager");
    const previous = node("button", "cm-analysis-pill", "Назад");
    const next = node("button", "cm-analysis-pill", "Далее");
    previous.type = next.type = "button";
    const pageStatus = node("span", "cm-collection-muted");
    pageStatus.setAttribute("aria-live", "polite");
    pager.append(previous, pageStatus, next);
    results.append(resultsHeader, list, empty, pager);
    element.append(heading, scoresField, genres, results);

    let works: CollectionWork[] = [];
    let filtered: CollectionWork[] = [];
    let page = 0;
    const showPage = () => {
        const pageCount = Math.ceil(filtered.length / PAGE_SIZE);
        const startedAt = page * PAGE_SIZE;
        list.replaceChildren(...filtered.slice(startedAt, startedAt + PAGE_SIZE).map(collectionRow));
        pager.hidden = pageCount <= 1;
        previous.disabled = page === 0;
        next.disabled = page >= pageCount - 1;
        pageStatus.textContent = `Страница ${page + 1} из ${pageCount}`;
    };
    function render() {
        filtered = filterCollection(works, {
            scores, minimum: Number(minimum.value), maximum: Number(maximum.value), include, exclude,
            genreMode: genreMode.value === "all" ? "all" : "any", order: order.value === "oldest" ? "oldest" : "newest",
        });
        page = 0;
        showPage();
        count.textContent = `Найдено ${integer.format(filtered.length)} из ${integer.format(works.length)}`;
        empty.hidden = filtered.length !== 0;
        empty.textContent = works.length ? "По выбранным условиям ничего нет." : "Синхронизируй коллекцию, чтобы увидеть оценки.";
        const selected = include.size + exclude.size;
        genreSummary.textContent = selected ? `Жанры · ${selected}` : "Жанры";
        reset.disabled = !scores.size && !selected && minimum.value === "1" && maximum.value === "10";
    }
    minimum.addEventListener("change", () => {
        if (Number(minimum.value) > Number(maximum.value)) maximum.value = minimum.value;
        render();
    });
    maximum.addEventListener("change", () => {
        if (Number(maximum.value) < Number(minimum.value)) minimum.value = maximum.value;
        render();
    });
    genreMode.addEventListener("change", render);
    order.addEventListener("change", render);
    previous.addEventListener("click", () => { if (page > 0) { page--; showPage(); } });
    next.addEventListener("click", () => { if ((page + 1) * PAGE_SIZE < filtered.length) { page++; showPage(); } });
    reset.addEventListener("click", () => {
        scores.clear();
        for (const input of scoreInputs) input.checked = false;
        minimum.value = "1";
        maximum.value = "10";
        include.clear();
        exclude.clear();
        genreMode.value = "any";
        for (const input of genreChoices.querySelectorAll("input")) input.checked = false;
        render();
    });

    return {
        element,
        update(nextWorks) {
            works = nextWorks;
            const names = new Map<string, string>();
            for (const work of works) for (const name of work.genres) {
                const key = labelKey(name);
                if (key && !names.has(key)) names.set(key, name);
            }
            for (const key of include) if (!names.has(key)) include.delete(key);
            for (const key of exclude) if (!names.has(key)) exclude.delete(key);
            genreChoices.replaceChildren(...[...names].sort((a, b) => a[1].localeCompare(b[1], "ru-RU")).map(([key, name]) => {
                const item = node("div", "cm-collection-genre");
                const add = node("input");
                const omit = node("input");
                add.type = omit.type = "checkbox";
                add.checked = include.has(key);
                omit.checked = exclude.has(key);
                add.setAttribute("aria-label", `Включить жанр ${name}`);
                omit.setAttribute("aria-label", `Исключить жанр ${name}`);
                add.addEventListener("change", () => {
                    if (add.checked) { include.add(key); exclude.delete(key); omit.checked = false; }
                    else include.delete(key);
                    render();
                });
                omit.addEventListener("change", () => {
                    if (omit.checked) { exclude.add(key); include.delete(key); add.checked = false; }
                    else exclude.delete(key);
                    render();
                });
                const includeLabel = node("label");
                includeLabel.append(add, "Включить");
                const excludeLabel = node("label");
                excludeLabel.append(omit, "Исключить");
                item.append(node("span", "", name), includeLabel, excludeLabel);
                return item;
            }));
            if (!names.size) genreChoices.append(node("p", "cm-collection-muted", "В локальной коллекции пока нет данных о жанрах."));
            genreMode.disabled = names.size === 0;
            render();
        },
    };
}
