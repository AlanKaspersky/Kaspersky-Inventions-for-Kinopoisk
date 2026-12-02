export const integer = new Intl.NumberFormat("ru-RU");
export const decimal = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
export const fixed = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const percent = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });
const plural = new Intl.PluralRules("ru-RU");

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

export function card(title: string, section: string): HTMLElement {
    const panel = node("section", "cm-analysis-card");
    panel.dataset.cinemetricsAnalysis = section;
    panel.append(node("h3", "", title));
    return panel;
}

export function ratingCount(count: number): string {
    const form = plural.select(count);
    const label = form === "one" ? "оценка" : form === "few" ? "оценки" : "оценок";
    return `${integer.format(count)} ${label}`;
}

export function metrics(values: readonly (readonly [string, string, string?])[]): HTMLElement {
    const list = node("dl", "cm-analysis-metrics");
    for (const [label, value, tone] of values) {
        const group = node("div");
        group.append(node("dt", "", label), node("dd", tone, value));
        list.append(group);
    }
    return list;
}

export function columns(count: number, label: string) {
    const wrapper = node("div", "cm-analysis-scroll");
    const chart = node("div", "cm-analysis-columns");
    chart.style.setProperty("--cm-columns", String(count));
    chart.setAttribute("role", "group");
    chart.setAttribute("aria-label", label);
    wrapper.append(chart);
    return { wrapper, chart };
}

export function column(mark: HTMLElement, label: string, value: number, max: number, intensity: number): void {
    mark.className = "cm-analysis-column";
    const plot = node("span", "cm-analysis-column-plot");
    const bar = node("span", "cm-analysis-column-bar");
    bar.style.height = `${value / max * 100}%`;
    bar.style.backgroundColor = `rgba(255, 85, 0, ${intensity})`;
    plot.append(node("span", "cm-analysis-column-value", integer.format(value)), bar);
    mark.append(plot, node("span", "cm-analysis-column-label", label));
}

export function horizontalBar(row: HTMLElement, label: string, value: HTMLElement, ratio: number): HTMLElement {
    const caption = node("span", "cm-analysis-genre-caption");
    caption.append(node("span", "", label), value);
    const track = node("span", "cm-analysis-genre-track");
    const fill = node("span");
    fill.style.width = `${ratio * 100}%`;
    track.append(fill);
    row.append(caption, track);
    return row;
}

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>, text?: string): SVGElementTagNameMap[K] {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    if (text !== undefined) element.textContent = text;
    return element;
}
