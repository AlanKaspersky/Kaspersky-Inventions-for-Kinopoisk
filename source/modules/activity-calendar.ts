import { calendarDays } from "../core/rating-activity.ts";
import type { ActivityDay, ActivityRating } from "../core/rating-activity.ts";
import { resizeSection, scrollToSection } from "./section-motion.ts";

const months = ["Янв", "Фев", "Мар", "Апр", "Май", "Июн", "Июл", "Авг", "Сен", "Окт", "Ноя", "Дек"];
const weekdays = ["Пн", "Ср", "Пт", "Вс"];
const number = new Intl.NumberFormat("ru-RU");
const average = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const plural = new Intl.PluralRules("ru-RU");

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function dateLabel(date: string): string {
    return date.split("-").reverse().join(".");
}

function countLabel(count: number, labels: readonly [string, string, string]): string {
    const form = plural.select(count);
    return `${number.format(count)} ${labels[form === "one" ? 0 : form === "few" ? 1 : 2]}`;
}

function ratingCount(count: number): string {
    return countLabel(count, ["оценка", "оценки", "оценок"]);
}

function activityLevel(count: number): number {
    if (count < 3) return count;
    return count < 5 ? 3 : 4;
}

function renderDay(detail: HTMLElement, date: string, ratings: readonly ActivityRating[]): void {
    detail.replaceChildren(node("h4", "", `${dateLabel(date)} · ${ratingCount(ratings.length)}`));
    if (!ratings.length) {
        detail.append(node("p", "cm-activity-muted", "В этот день оценки не выставлялись."));
        return;
    }
    const list = node("ul", "cm-activity-ratings");
    for (const rating of ratings) {
        const row = node("li", "");
        const time = node("time", "", rating.time.slice(0, 5));
        time.dateTime = `${date}T${rating.time}`;
        const title = rating.type === "unknown" ? node("span", "", rating.title) : node("a", "", rating.title);
        if (title instanceof HTMLAnchorElement) title.href = `/${rating.type}/${rating.kinopoiskId}/`;
        row.append(time, title, node("strong", "", `${rating.score}/10`));
        list.append(row);
    }
    detail.append(list);
}

function yearChart(
    year: number, ratings: ReadonlyMap<string, ActivityRating[]>, firstDate: string | undefined, lastDate: string | undefined,
    onDay: (day: HTMLButtonElement, date: string) => void,
): HTMLElement {
    const chart = node("section", "cm-activity-year");
    const dates = String(year).padStart(4, "0");
    const counts = [...ratings].filter(([date]) => date.startsWith(dates)).map(([, entries]) => entries.length);
    const header = node("div", "cm-activity-year-header");
    header.append(node("h4", "", String(year)), node("p", "cm-activity-muted",
        `${ratingCount(counts.reduce((sum, count) => sum + count, 0))} · ${countLabel(counts.length, ["активный день", "активных дня", "активных дней"])}`));
    const scroll = node("div", "cm-activity-scroll");
    const grid = node("div", "cm-activity-grid");
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", `Календарь оценок за ${year} год`);
    const buttons: HTMLButtonElement[] = [];
    for (const [index, day] of weekdays.entries()) {
        const label = node("span", "cm-activity-label", day);
        label.style.gridRow = String(index * 2 + 2);
        label.style.gridColumn = "1";
        grid.append(label);
    }
    let columns = 0;
    for (const day of calendarDays(year)) {
        columns = day.week;
        const column = String(day.week + 1);
        if (day.monthStart) {
            const label = node("span", "cm-activity-label", months[day.month]);
            label.style.gridRow = "1";
            label.style.gridColumn = column;
            grid.append(label);
        }
        const observed = firstDate !== undefined && lastDate !== undefined && day.date >= firstDate && day.date <= lastDate;
        const cell = node(observed ? "button" : "span", "cm-activity-cell");
        cell.style.gridColumn = column;
        cell.style.gridRow = String(day.weekday + 1);
        if (cell instanceof HTMLButtonElement) {
            const entries = ratings.get(day.date) ?? [];
            const score = entries.length ? ` · средняя ${average.format(entries.reduce((sum, rating) => sum + rating.score, 0) / entries.length)}` : "";
            cell.type = "button";
            cell.dataset.cinemetricsActivityDay = day.date;
            cell.dataset.level = String(activityLevel(entries.length));
            cell.title = `${dateLabel(day.date)} · ${ratingCount(entries.length)}${score}`;
            cell.setAttribute("aria-label", cell.title);
            cell.setAttribute("aria-pressed", "false");
            cell.tabIndex = -1;
            buttons.push(cell);
        } else {
            cell.setAttribute("aria-hidden", "true");
        }
        grid.append(cell);
    }
    grid.style.setProperty("--cm-weeks", String(columns));
    let tabbable = buttons.find((button) => button.dataset.level !== "0") ?? buttons[0];
    if (tabbable) tabbable.tabIndex = 0;
    grid.addEventListener("focusin", ({ target }) => {
        if (!(target instanceof HTMLButtonElement) || target === tabbable) return;
        if (tabbable) tabbable.tabIndex = -1;
        target.tabIndex = 0;
        tabbable = target;
    });
    grid.addEventListener("keydown", (event) => {
        const { target, key } = event;
        if (!(target instanceof HTMLButtonElement)) return;
        const offset = key === "ArrowLeft" ? -7 : key === "ArrowRight" ? 7 : key === "ArrowUp" ? -1 : key === "ArrowDown" ? 1 : 0;
        if (!offset) return;
        event.preventDefault();
        buttons[buttons.indexOf(target) + offset]?.focus();
    });
    grid.addEventListener("click", ({ target }) => {
        if (!(target instanceof HTMLButtonElement)) return;
        const date = target.dataset.cinemetricsActivityDay;
        if (date) onDay(target, date);
    });
    scroll.append(grid);
    chart.append(header, scroll);
    return chart;
}

export function createActivityCalendar(
    activity: readonly ActivityDay[], missingDates: number, preferredPeriod: string | undefined, onPeriod: (period: string) => void,
): HTMLElement {
    const calendar = node("section", "cm-activity");
    const controls = node("div", "cm-activity-heading");
    const title = node("h3", "", "История выставления оценок");
    const period = node("select", "");
    period.setAttribute("aria-label", "Год выставления оценок");
    const currentYear = new Date().getFullYear();
    const years = [...new Set([currentYear, ...activity.map(({ date }) => Number(date.slice(0, 4)))])].sort((a, b) => b - a);
    for (const year of years) period.add(new Option(String(year)));
    if (years.length > 1) period.add(new Option("Все годы", "all"));
    period.value = preferredPeriod && [...period.options].some((option) => option.value === preferredPeriod)
        ? preferredPeriod : String(currentYear);
    controls.append(title, period);
    const summary = node("dl", "cm-activity-summary");
    const detail = node("section", "cm-activity-detail");
    detail.setAttribute("aria-live", "polite");
    const charts = node("div", "cm-activity-charts");
    const collapse = node("button", "cm-analysis-pill cm-activity-collapse", "Свернуть все годы");
    collapse.type = "button";
    const legend = node("div", "cm-activity-legend");
    legend.append(node("span", "", "Оценок за день"));
    for (const [level, label] of ["0", "1", "2", "3–4", "5+"].entries()) {
        const key = node("span", "cm-activity-key");
        const swatch = node("span", "cm-activity-cell");
        swatch.dataset.level = String(level);
        key.append(swatch, label);
        legend.append(key);
    }
    const notes = node("p", "cm-activity-muted");
    notes.textContent = "Контуром отмечены дни вне периода известных дат." +
        (missingDates ? ` Без даты выставления — ${ratingCount(missingDates)}.` : "");
    calendar.append(controls, summary, detail, charts, legend, notes, collapse);

    const byDate = new Map(activity.map(({ date, ratings }) => [date, ratings]));
    let selected: HTMLButtonElement | undefined;
    const showDay = (button: HTMLButtonElement, date: string) => {
        selected?.setAttribute("aria-pressed", "false");
        selected = button;
        selected.setAttribute("aria-pressed", "true");
        resizeSection(detail, () => renderDay(detail, date, byDate.get(date) ?? []));
        if (detail.getBoundingClientRect().bottom < 0 && period.value === "all") scrollToSection(detail);
    };
    const render = () => {
        selected = undefined;
        const view = period.value;
        collapse.hidden = view !== "all";
        const entries = view === "all" ? activity : activity.filter(({ date }) => Number(date.slice(0, 4)) === Number(view));
        const total = entries.reduce((sum, day) => sum + day.ratings.length, 0);
        const peak = entries.reduce<ActivityDay | undefined>((best, day) =>
            !best || best.ratings.length < day.ratings.length ? day : best, undefined);
        const metrics = [
            ["Выставлено оценок", number.format(total)],
            ["Активных дней", number.format(entries.length)],
            ["Рекорд за день", peak ? number.format(peak.ratings.length) : "—"],
            ["Дата рекорда", peak ? dateLabel(peak.date) : "—"],
        ];
        summary.replaceChildren(...metrics.map(([label, value]) => {
            const group = node("div", "");
            group.append(node("dt", "", label), node("dd", "", value));
            return group;
        }));
        detail.replaceChildren(node("p", "cm-activity-muted", entries.length
            ? "Выбери день, чтобы увидеть оценки." : "За этот период нет оценок с известной датой."));
        const displayYears = view === "all" ? years : [Number(view)];
        charts.replaceChildren(...displayYears.map((year) => yearChart(year, byDate, activity[0]?.date, activity.at(-1)?.date, showDay)));
    };
    let singleYear = period.value === "all" ? String(currentYear) : period.value;
    const changePeriod = () => {
        if (period.value !== "all") singleYear = period.value;
        onPeriod(period.value);
        resizeSection(calendar, render);
    };
    period.addEventListener("change", changePeriod);
    collapse.addEventListener("click", () => {
        period.value = singleYear;
        period.focus({ preventScroll: true });
        scrollToSection(calendar);
        changePeriod();
    });
    render();
    return calendar;
}
