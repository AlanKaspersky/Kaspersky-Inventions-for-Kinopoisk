import type { CollectionStats } from "../core/collection-stats.ts";
import { EVENING_START_HOUR } from "../core/collection-details.ts";
import { fixed, integer, node, percent } from "./collection-chart-elements.ts";
import { downloadBlob } from "./download.ts";

interface ImageCard {
    id: string;
    title: string;
    subtitle: string;
    metrics: [string, string][];
    series: { label: string; value: number }[];
    layout: "columns" | "rows";
}

const width = 1200;
const height = 800;
const ink = "#221b19";
const muted = "#75625b";
const accent = "#df4600";

function imageCards(stats: CollectionStats): ImageCard[] {
    const { genres, countries, countryCoverage, audience, details, scores } = stats.analytics;
    const cards: ImageCard[] = [{
        id: "collection", title: "Моя коллекция", subtitle: "Распределение личных оценок от 1 до 10",
        metrics: [["Оценки", integer.format(stats.count)], ["Фильмы", integer.format(stats.films)],
            ["Сериалы", integer.format(stats.series)], ["Средний балл", stats.average === null ? "—" : fixed.format(stats.average)]],
        series: scores.map(({ score, works }) => ({ label: String(score), value: works.length })), layout: "columns",
    }];
    const mostFrequent = (items: readonly { name: string; count: number }[]) => [...items]
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ru-RU")).slice(0, 6)
        .map(({ name, count }) => ({ label: name.charAt(0).toLocaleUpperCase("ru-RU") + name.slice(1), value: count }));
    if (genres.length) cards.push({
        id: "genres", title: "Жанровые предпочтения", subtitle: "Самые частые жанры по количеству оценённых произведений",
        metrics: [["Жанров", integer.format(genres.length)], ["В коллекции", integer.format(stats.count)]],
        series: mostFrequent(genres), layout: "rows",
    });
    if (countries.length) cards.push({
        id: "countries", title: "Страны производства", subtitle: "Совместное производство учитывается в каждой указанной стране",
        metrics: [["Стран", integer.format(countries.length)], ["С известной страной", integer.format(countryCoverage)],
            ["В коллекции", integer.format(stats.count)]], series: mostFrequent(countries), layout: "rows",
    });
    const dated = details.hours.reduce((sum, count) => sum + count, 0);
    if (dated) {
        const evening = details.hours.slice(EVENING_START_HOUR).reduce((sum, count) => sum + count, 0);
        const peak = details.hours.indexOf(Math.max(...details.hours));
        cards.push({
            id: "activity", title: "Когда я ставлю оценки", subtitle: "Почасовая активность по сохранённому местному времени",
            metrics: [["Оценок с датой", integer.format(dated)], ["Пиковый час", `${String(peak).padStart(2, "0")}:00`],
                ["Вечером · 18–23 ч", percent.format(evening / dated)]],
            series: details.hours.map((value, hour) => ({ label: hour % 3 === 0 ? String(hour).padStart(2, "0") : "", value })), layout: "columns",
        });
    }
    if (audience) cards.push({
        id: "audience", title: "Мои оценки и Кинопоиск", subtitle: `Сопоставлено ${integer.format(audience.count)} из ${integer.format(stats.count)} оценок`,
        metrics: [["Личная оценка", fixed.format(audience.personalAverage)], ["Кинопоиск", fixed.format(audience.audienceAverage)],
            ["Пирсон", audience.pearson === null ? "—" : fixed.format(audience.pearson)],
            ["Спирмен", audience.spearman === null ? "—" : fixed.format(audience.spearman)]],
        series: [{ label: "Выше рейтинга сайта", value: audience.above }, { label: "Совпадает", value: audience.equal },
            { label: "Ниже рейтинга сайта", value: audience.below }], layout: "rows",
    });
    return cards;
}

function rectangle(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, w: number, h: number, radius: number): void {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(radius, w / 2, h / 2));
    ctx.fill();
}

function text(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, color: string, size: number, weight = 400, max = 1032): void {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.fillStyle = color;
    ctx.textBaseline = "middle";
    if (ctx.measureText(value).width > max) {
        while (value.length > 1 && ctx.measureText(`${value}…`).width > max) value = value.slice(0, -1);
        value += "…";
    }
    ctx.fillText(value, x, y);
}

function drawColumns(ctx: CanvasRenderingContext2D, card: ImageCard): void {
    const left = 92, bottom = 656, top = 411;
    const step = (width - left * 2) / card.series.length;
    const max = Math.max(1, ...card.series.map(({ value }) => value));
    for (let index = 0; index < 4; index++) {
        ctx.fillStyle = "#f0e2d9";
        ctx.fillRect(left, bottom - index * 64, width - left * 2, 1);
    }
    ctx.textAlign = "center";
    for (const [index, { label, value }] of card.series.entries()) {
        const barHeight = Math.max(3, (bottom - top) * value / max);
        const x = left + step * (index + 0.5);
        const barWidth = step * 0.74;
        const color = `rgba(226, 76, 8, ${value ? 0.32 + value / max * 0.68 : 0.17})`;
        rectangle(ctx, color, x - barWidth / 2, bottom - barHeight, barWidth, barHeight, 9);
        if (card.series.length <= 12) text(ctx, integer.format(value), x, bottom - barHeight - 15, ink, 19, 650, step - 4);
        if (label) text(ctx, label, x, bottom + 22, muted, 19, 500, step - 2);
    }
    ctx.textAlign = "left";
}

function drawRows(ctx: CanvasRenderingContext2D, card: ImageCard): void {
    const max = Math.max(1, ...card.series.map(({ value }) => value));
    const step = card.series.length <= 3 ? 87 : 51;
    for (const [index, { label, value }] of card.series.entries()) {
        const y = 392 + step * index;
        text(ctx, label, 87, y, ink, 21, 650, 860);
        ctx.textAlign = "right";
        text(ctx, integer.format(value), 1113, y, ink, 21, 650, 160);
        ctx.textAlign = "left";
        rectangle(ctx, "#f3e7df", 87, y + 17, 1026, 9, 6);
        if (value) rectangle(ctx, accent, 87, y + 17, 1026 * value / max, 9, 6);
    }
}

function drawCard(card: ImageCard): HTMLCanvasElement {
    const canvas = node("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    ctx.fillStyle = "#f5e8de";
    ctx.fillRect(0, 0, width, height);
    rectangle(ctx, "#fffcf8", 26, 26, width - 52, height - 52, 32);
    rectangle(ctx, accent, 84, 74, 46, 42, 12);
    text(ctx, "KI", 96, 95, "#fff8ef", 19, 750);
    text(ctx, "KINOPOISK KI", 144, 95, accent, 19, 750);
    text(ctx, card.title, 84, 164, ink, 53, 740);
    text(ctx, card.subtitle, 86, 215, muted, 22, 400);
    const tile = (1032 - 12 * (card.metrics.length - 1)) / card.metrics.length;
    for (const [index, [label, value]] of card.metrics.entries()) {
        const x = 84 + (tile + 12) * index;
        rectangle(ctx, "#f8ede5", x, 255, tile, 94, 13);
        text(ctx, label, x + 17, 280, muted, 17, 500, tile - 34);
        text(ctx, value, x + 17, 316, ink, 31, 720, tile - 34);
    }
    if (card.layout === "columns") drawColumns(ctx, card);
    else drawRows(ctx, card);
    text(ctx, "Личная статистика оценок", 86, 733, muted, 17, 550);
    ctx.textAlign = "right";
    text(ctx, "Kaspersky's Inventions", 1114, 733, muted, 17, 550);
    return canvas;
}

export function createStatisticsImageExport(stats: CollectionStats): HTMLElement {
    const panel = node("section", "cm-analysis-card cm-analysis-png");
    const choices = node("select");
    choices.setAttribute("aria-label", "Статистическая карточка");
    const cards = new Map(imageCards(stats).map((card) => [card.id, card]));
    for (const { id, title } of cards.values()) choices.add(new Option(title, id));
    const save = node("button", "cm-analysis-pill", "Скачать PNG");
    save.type = "button";
    const status = node("span", "cm-analysis-muted");
    status.setAttribute("role", "status");
    status.hidden = true;
    save.addEventListener("click", async () => {
        const selected = cards.get(choices.value);
        if (!selected || save.disabled) return;
        save.disabled = true;
        status.hidden = true;
        try {
            const canvas = drawCard(selected);
            const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
            if (!blob) throw new Error("PNG encoding failed");
            downloadBlob(blob, `kinopoisk-ki-${selected.id}.png`);
        } catch (error) {
            console.warn("Statistics PNG export failed", error);
            status.textContent = "Не удалось сохранить карточку PNG.";
            status.hidden = false;
        } finally {
            save.disabled = false;
        }
    });
    const controls = node("div", "cm-analysis-controls");
    controls.append(choices, save);
    panel.append(node("h3", "", "Экспорт статистики"), controls, status);
    return panel;
}
