import { isRecord } from "../../../source/core/validation.ts";
import { assert } from "./support.ts";

interface Debuggee {
    tabId: number;
}
interface TestBrowser {
    runtime: {
        getURL(path: string): string;
    };
    tabs: {
        create(options: { url: string; active: boolean }): Promise<{ id?: number }>;
        remove(tabId: number): Promise<void>;
    };
    debugger: {
        attach(target: Debuggee, version: string): Promise<void>;
        sendCommand(target: Debuggee, method: string, parameters: Record<string, unknown>): Promise<unknown>;
        onEvent: {
            addListener(listener: (source: Debuggee, method: string, parameters: unknown) => void): void;
        };
    };
}

const testBrowser = (globalThis as typeof globalThis & { chrome: TestBrowser }).chrome;
const origin = "https://www.kinopoisk.ru";
const currentYear = new Date().getFullYear();
const previousYear = currentYear - 1;
const fixture = `<!doctype html><meta charset="utf-8">
<style>
:root { font-size: 10px; }
[class^="styles_mainContainer__"] { display: grid; grid-template-columns: 1fr 180px 24px minmax(0, 620px) 1fr;
  grid-template-areas: "topbar topbar topbar topbar topbar" ". . . . ." ". sidebar . main .";
  grid-template-rows: auto 40px auto; }
[class^="styles_topbarSlot__"] { grid-area: topbar; }
[class^="styles_sidebarSlot__"] { grid-area: sidebar; }
[class^="styles_contentSlot__"] { grid-area: main; }
.fixture-tabs { display: flex; align-items: flex-start; }
.fixture-tabs a { margin-right: 22px; display: flex; flex-direction: column; }
</style>
<div class="styles_mainContainer__KZs1G" id="fixture-grid">
  <div class="styles_topbarSlot__test"><h1 id="site-page">Ratings fixture</h1>
    <button class="styles_aliasButton__test">AutoViewer</button>
    <a class="styles_stat_linked__test" href="/user/51/movies/voted-watched/">Films and series</a>
    <a href="/user/59/votes/">Unrelated profile</a>
  </div>
  <aside class="styles_sidebarSlot__test">Native filters</aside>
  <div class="styles_contentSlot__EAQzw" id="fixture-slot"><span id="selections_content_start_anchor"></span>
    <main>
      <div class="styles_root__fixture">
      <div class="fixture-tabs">
        <a data-test-id="next-link" href="/user/41/movies/voted-watched/?ss_subscription=ANY"><span>Online</span><span class="styles_subtitle__test">1</span></a>
        <a data-test-id="next-link" href="/user/41/movies/voted-watched/"><span>All</span><span class="styles_subtitle__test">2 (2 watched)</span></a>
        <div id="fixture-sort"><button type="button" aria-label="Sort">Order</button></div>
      </div>
      <div id="fixture-posters" class="styles_root__MRRpX">Native collection</div>
      </div>
      <div id="fixture-pagination">Next page</div>
    </main>
  </div>
</div>`;
const panel = "document.querySelector('[data-cinemetrics-ratings-panel]')";
const panelText = `${panel}?.shadowRoot?.textContent`;
const profile = `${panel}?.dataset.profileId`;
const listPath = "/user/41/votes/list/ord/date/vs/vote/perpage/200/";
const nextPath = listPath + "page/2/";
const shortcutPath = "/user/43/votes/200";
const filmPath = "/film/1101/";
const seriesPath = "/series/1102/";
const firstList = `<body onload="document.body.dataset.inlineHandlerRan = 'yes'">
    <svg onload="document.body.dataset.inlineHandlerRan = 'yes'"></svg>
    <div class="pagesFromTo">1 &#1080;&#1079; 2</div>
    <div class="item"><div class="num">1</div><div class="nameRus"><a href="/film/1101/">Test film (2024)</a></div>
    <div class="date">01.12.${currentYear}, 12:45</div><div class="rating"><b>8.3</b><span class="text-grey">(23 456)</span>
    <span class="text-grey">105 &#1084;&#1080;&#1085;.</span></div></div>
    <script>ur_data.push({ film: 1101, rating: "8" });</script><a href="${nextPath}">Next</a>`;
const nextList = `<div class="pagesFromTo">2 &#1080;&#1079; 2</div>
    <div class="item"><div class="num">2</div><div class="nameRus"><a href="/series/1102/">Test series</a></div>
    <div class="rateNow" vote="9"></div><div class="date">01.12.${previousYear}, 12:54</div></div>`;
const filmMetadata = `<script type="application/ld+json">{"@graph":[
    {"@type":"Movie","url":"/film/999/","genre":"Unrelated"},
    {"@type":"Movie","url":"/film/1101/","description":"Example","genre":["Drama"],"duration":"PT1H45M",
    "actor":{"name":"Test Actor","url":"/name/123/"},"director":{"name":"Test Director","url":"/name/456/"},
    "aggregateRating":{"ratingValue":8.3,"ratingCount":23456},"video":{"contentUrl":"https://example.net/private"}}]}</script>`;
const seriesMetadata = `<script type="application/ld+json">{"@type":"TVSeries","url":"/series/1102/","timeRequired":"PT48M",
    "numberOfSeasons":2,"numberOfEpisodes":12,"genre":"Comedy","aggregateRating":{"ratingValue":8}}</script>`;

function buttons(...labels: string[]): string {
    return `Array.from(${panel}.shadowRoot.querySelectorAll('button')).filter(button => ${JSON.stringify(labels)}.includes(button.textContent))`;
}

function importFile(json: string): string {
    return `(() => {
        const file = ${panel}.shadowRoot.querySelector('input[type=file]');
        const data = new DataTransfer();
        data.items.add(new File([${JSON.stringify(json)}], 'test.json', { type: 'application/json' }));
        file.files = data.files;
        file.dispatchEvent(new Event('change'));
    })()`;
}

class FixtureTab {
    readonly target: Debuggee;

    constructor(tabId: number) {
        this.target = { tabId };
    }

    send(method: string, parameters: Record<string, unknown> = {}): Promise<unknown> {
        return testBrowser.debugger.sendCommand(this.target, method, parameters);
    }

    async evaluate(expression: string): Promise<unknown> {
        const message = await this.send("Runtime.evaluate", { expression, returnByValue: true });
        assert(
            isRecord(message) && isRecord(message.result) && !message.exceptionDetails,
            `Browser script failed: ${expression}`,
        );
        return message.result.value;
    }

    async waitFor(expression: string, description: string, timeout = 5000): Promise<void> {
        const deadline = Date.now() + timeout;
        while (Date.now() < deadline) {
            if (await this.evaluate(expression)) return;
            await new Promise<void>((resolve) => setTimeout(resolve, 30));
        }
        throw new Error(
            `${description}. DOM: ${String(await this.evaluate(`document.body?.textContent + ' ' + (${panelText} ?? '')`))}`,
        );
    }
}

async function openTab(): Promise<FixtureTab> {
    const { id } = await testBrowser.tabs.create({ url: "about:blank", active: true });
    assert(typeof id === "number", "Browser did not return a tab ID");
    const tab = new FixtureTab(id);
    await testBrowser.debugger.attach(tab.target, "1.3");
    return tab;
}

async function loadFixture(site: FixtureTab): Promise<{ requests: string[]; violations: string[] }> {
    let interceptionFailure: unknown;
    const requests: string[] = [];
    const violations: string[] = [];
    testBrowser.debugger.onEvent.addListener((source, method, params) => {
        if (source.tabId === site.target.tabId && method === "Log.entryAdded" && isRecord(params) &&
            isRecord(params.entry) && typeof params.entry.text === "string" &&
            params.entry.text.includes("inline event handler")) violations.push(params.entry.text);
        if (
            source.tabId !== site.target.tabId ||
            method !== "Fetch.requestPaused" ||
            !isRecord(params) || !isRecord(params.request) || typeof params.request.url !== "string" ||
            typeof params.requestId !== "string"
        )
            return;
        const path = new URL(params.request.url).pathname;
        const tracked = [listPath, nextPath, shortcutPath, filmPath, seriesPath].includes(path);
        if (tracked) requests.push(path);
        const firstAttempt = tracked && requests.filter((request) => request === path).length === 1;
        const nextAttempts = requests.filter((request) => request === nextPath).length;
        const badRequest = (path === nextPath && nextAttempts === 1) || path === shortcutPath;
        const shouldThrottle = path === nextPath && nextAttempts === 2;
        const captcha = path === seriesPath && firstAttempt;
        const body = path === listPath ? (firstAttempt ? firstList.replace(/<div class="date">[^<]+<\/div>/, "") : firstList)
            : path === nextPath ? nextList : path === filmPath ? filmMetadata
            : path === seriesPath ? (captcha ? "<title>CAPTCHA</title>" : seriesMetadata)
            : path === shortcutPath ? "<title>Bad Request</title>" : fixture;
        void site
            .send("Fetch.fulfillRequest", {
                requestId: params.requestId,
                responseCode: badRequest ? 400 : shouldThrottle ? 429 : captcha ? 503 : 200,
                responseHeaders: [
                    { name: "Content-Type", value: "text/html; charset=utf-8" },
                    { name: "Content-Security-Policy", value: "default-src 'none'; connect-src 'self' blob:; style-src 'unsafe-inline'; base-uri 'none'" },
                    ...(shouldThrottle ? [{ name: "Retry-After", value: "1" }] : []),
                    ...(path === shortcutPath ? [{ name: "Retry-After", value: "20" }] : []),
                ],
                body: btoa(body),
            })
            .catch((error: unknown) => {
                interceptionFailure = error;
            });
    });
    await site.send("Fetch.enable", { patterns: [{ urlPattern: `${origin}/*` }] });
    await site.send("Log.enable");
    await site.send("Page.navigate", { url: origin + "/" });
    await site.waitFor("document.querySelector('#site-page')", "The local HTTPS fixture did not load");
    assert(interceptionFailure === undefined, String(interceptionFailure));
    return { requests, violations };
}

export async function testExtension(): Promise<void> {
    const site = await openTab();
    const options = await openTab();
    try {
        const { requests, violations } = await loadFixture(site);
        assert(!(await site.evaluate(panel)), "Panel stays off unrelated pages");
        await site.evaluate("history.pushState(null, '', '/user/41/movies/voted-watched/')");
        await site.waitFor(`${profile} === '41'`, "Numeric profile did not mount after SPA navigation");
        assert(
            await site.evaluate(`
                ${panel}.nextElementSibling?.id === 'fixture-slot' &&
                getComputedStyle(${panel}).gridArea === 'cinemetrics' &&
                ${panel}.getBoundingClientRect().bottom <= document.querySelector('#fixture-slot').getBoundingClientRect().top &&
                ${panel}.getBoundingClientRect().top === document.querySelector('aside').getBoundingClientRect().top &&
                getComputedStyle(${panel}).fontFamily.includes('Graphik Kinopoisk LC Web')`),
            "Panel stays above the native slot and aligned with the sidebar",
        );
        const transfers = buttons("Импорт", "Экспорт");
        const exportButton = `${buttons("Экспорт")}[0]`;
        const importButton = `${buttons("Импорт")}[0]`;
        const bar = `${panel}.shadowRoot.querySelector('progress')`;
        assert(await site.evaluate(`${transfers}.length === 2 && ${importButton}.disabled && !${exportButton}.disabled`),
            "An empty collection can be exported");
        await site.evaluate(`document.addEventListener('click', event => {
            if (!(event.target instanceof HTMLAnchorElement) || !event.target.download) return;
            event.preventDefault();
            fetch(event.target.href).then(response => response.text()).then(text => { document.body.dataset.exported = text; });
        }, { capture: true })`);
        await site.evaluate(`${exportButton}.click()`);
        await site.waitFor("document.body.dataset.exported && JSON.parse(document.body.dataset.exported).entries.length === 0",
            "Empty export is a valid JSON collection");
        assert(await site.evaluate(`${panelText}?.includes('Моя коллекция') && ${panelText}?.includes('В базе: 0 из 2')`),
            "Panel starts with the live total from the native All tab");
        assert(await site.evaluate("document.querySelector('[data-cinemetrics-stats-tab]')?.nextElementSibling?.id === 'fixture-sort'"),
            "Statistics tab appears after All and before the original sort control");
        const primary = `${buttons("Синхронизировать")}[0]`;
        assert(await site.evaluate(`(() => {
            const style = getComputedStyle(${primary});
            return style.minWidth === '52px' && style.minHeight === '52px' && style.maxHeight === '52px' &&
                style.paddingBlockStart === '17px' && style.paddingBlockEnd === '17px' &&
                style.paddingInlineStart === '26px' && style.paddingInlineEnd === '26px' &&
                style.fontSize === '16px' && style.lineHeight === '18px' &&
                !${panel}.shadowRoot.querySelector('button svg');
        })()`), "Buttons use the requested sizing and have no icons");
        await site.send("Page.bringToFront");
        await site.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
        await site.send("DOM.enable");
        await site.send("DOM.getDocument");
        await site.send("CSS.enable");
        const button = await site.send("Runtime.evaluate", { expression: primary });
        assert(isRecord(button) && isRecord(button.result) && typeof button.result.objectId === "string", "Primary button");
        const node = await site.send("DOM.requestNode", { objectId: button.result.objectId });
        assert(isRecord(node) && typeof node.nodeId === "number" && node.nodeId > 0, "Primary button node ID");
        await site.send("CSS.forcePseudoState", { nodeId: node.nodeId, forcedPseudoClasses: ["hover"] });
        await site.waitFor(
            `getComputedStyle(${primary}, '::before').backgroundImage.includes('linear-gradient(135deg') &&
             getComputedStyle(${primary}, '::before').opacity === '1' &&
             getComputedStyle(${primary}).transform.startsWith('matrix(1.05,')`,
            "The primary button applies the requested gradient and hover scale",
        );
        await site.send("CSS.forcePseudoState", { nodeId: node.nodeId, forcedPseudoClasses: [] });
        assert(await site.evaluate(`getComputedStyle(${primary}).backgroundColor === 'rgb(255, 85, 0)' &&
            getComputedStyle(${primary}, '::before').transitionProperty === 'opacity'`),
            "The solid orange stays in place while the gradient fades on pointer exit");
        await site.waitFor(`getComputedStyle(${primary}, '::before').opacity === '0' &&
            getComputedStyle(${primary}).transform === 'none'`, "The hover returns to its initial state");
        await site.evaluate(`${primary}.click()`);
        await site.waitFor(`${panelText}?.includes('страницу без части дат') && ${bar}.value === 0`,
            "A missing timestamp triggers a retry without filling the metadata bar");
        await site.waitFor(`${panelText}?.includes('Загружено страниц: 1')`, "First page progress is visible");
        await site.waitFor(`${panelText}?.includes('(400)') && ${panelText}?.includes('Повтор через')`,
            "HTTP 400 schedules an automatic retry");
        await site.waitFor(`${panelText}?.includes('ограничил частоту')`, "Automatic retry continues until the server rate-limits", 8000);
        assert(await site.evaluate(`${importButton}.disabled && !${exportButton}.disabled && ${bar}.value === 0`),
            "Partial scan leaves the previous snapshot exportable");
        await site.evaluate(`${buttons("Продолжить")}[0].click()`);
        await site.waitFor(`${panelText}?.includes('Продолжи позже')`, "Retry-After survives the first retry");
        assert(requests.length === 4, "No request while Retry-After is active");
        await new Promise<void>((resolve) => setTimeout(resolve, 1100));
        await site.evaluate(`${buttons("Продолжить")}[0].click()`);
        await site.waitFor(`${panelText}?.includes('В базе: 2')`, "Resumed collection is committed");
        assert(requests.slice(0, 5).join(",") === [listPath, listPath, nextPath, nextPath, nextPath].join(","),
            "Missing dates and HTTP 400 are retried and the run resumes from the saved page");
        assert(!await site.evaluate("document.body.dataset.inlineHandlerRan"), "Ratings HTML executed an inline handler");
        assert(violations.length === 0, `Ratings HTML triggered a CSP violation: ${violations[0]}`);
        await site.waitFor(`${panelText}?.includes('Карточки: 1 из 2') && ${bar}.value === 0.5 && !${exportButton}.disabled`,
            "The progress bar fills after each metadata write and export remains enabled");
        await site.evaluate(`delete document.body.dataset.exported; ${exportButton}.click()`);
        await site.waitFor(`(() => {
            const text = document.body.dataset.exported;
            if (!text) return false;
            const { entries } = JSON.parse(text);
            return entries.length === 2 && entries[0].metadata?.status === 'success' && !entries[1].metadata;
        })()`, "Export during metadata sync contains all committed data");
        await site.waitFor(`${panelText}?.includes('CAPTCHA') && ${bar}.value === 0.5`, "CAPTCHA pauses the metadata run");
        assert(requests.slice(5).join(",") === [filmPath, seriesPath].join(","), "A CAPTCHA response is not retried automatically");
        await site.evaluate(`${buttons("Продолжить")}[0].click()`);
        await site.waitFor(`${panelText}?.includes('Коллекция синхронизирована') && ${bar}.value === 1`,
            "Resumed metadata reaches 100%");
        assert(requests.slice(5).join(",") === [filmPath, seriesPath, seriesPath].join(","),
            "Metadata resume skips the completed work and does not reload the rating pages");
        assert(await site.evaluate(`${transfers}.every(button => !button.disabled)`), "Collection enables import and export");

        await site.evaluate(`delete document.body.dataset.exported; ${exportButton}.click()`);
        await site.waitFor("document.body.dataset.exported", "Export produces a JSON download");
        assert(await site.evaluate(`(() => {
            const file = JSON.parse(document.body.dataset.exported);
            return file.profileId === '41' && file.entries.length === 2 &&
                file.entries[0].rating.ratedAt === '${currentYear}-12-01T12:45:00' &&
                file.entries[0].work.listFacts.ratingCount === 23456 &&
                file.entries[0].metadata.actors[0].kinopoiskPersonId === 123 &&
                file.entries[0].metadata.genres[0] === 'Drama' &&
                file.entries[0].metadata.duration.scope === 'work' &&
                !('video' in file.entries[0].metadata) &&
                file.entries[1].metadata.duration.scope === 'unknown';
        })()`), "Export uses real values and preserves the local rating date");
        await site.evaluate(importFile(JSON.stringify({ format: "cinemetrics-ratings", version: 1, profileId: "42" })));
        await site.waitFor(`${panelText}?.includes('другого профиля')`, "Reject a backup from another profile");
        await site.evaluate(importFile(JSON.stringify([
            { kinopoiskId: 1101, type: "film", title: "Test film", userRating: 1 },
            { kinopoiskId: 1103, type: "film", title: "Imported film", userRating: 7 },
        ])));
        await site.waitFor(`${panelText}?.includes('В базе: 3')`, "Import merges only new entries");
        assert(await site.evaluate(`${panelText}?.includes('Добавлено оценок: 1')`), "Import reports how many entries were added");
        await site.evaluate("document.querySelector('[data-cinemetrics-stats-tab]').click()");
        await site.waitFor("document.querySelector('[data-cinemetrics-stats]')?.textContent.includes('Средняя оценка8')",
            "Statistics uses the local profile's actual ratings");
        const analysis = (section: string) => `document.querySelector('[data-cinemetrics-analysis="${section}"]')`;
        const distribution = analysis("distribution");
        assert(await site.evaluate(`${distribution}.querySelectorAll('button[data-score]').length === 10 &&
            getComputedStyle(${distribution}).borderRadius === '14px' &&
            ${distribution}.querySelector('[data-score="9"]').ariaLabel.includes('%')`),
            "Distribution renders ten styled columns with percentages");
        await site.evaluate(`${distribution}.querySelector('[data-score="9"]').click()`);
        assert(await site.evaluate(`${distribution}.querySelector('.cm-analysis-results a').pathname === '/series/1102/' &&
            ${distribution}.querySelectorAll('.cm-analysis-results li').length === 1`),
            "A score column filters the complete local collection");
        await site.evaluate(`${distribution}.querySelector('[data-score="10"]').click()`);
        assert(await site.evaluate(`${distribution}.querySelector('.cm-analysis-results').textContent.includes('нет произведений')`),
            "An empty score column reports an empty result");

        const genres = analysis("genres");
        await site.evaluate(`${genres}.querySelectorAll('.cm-analysis-pill')[1].click()`);
        assert(await site.evaluate(`${genres}.querySelector('.cm-analysis-genre').textContent.includes('Comedy9,00')`),
            "Genre toggle ranks genres using average personal scores from the metadata");
        await site.evaluate(`${genres}.querySelector('.cm-analysis-genre').click()`);
        assert(await site.evaluate(`${genres}.querySelector('.cm-analysis-results a').pathname === '/series/1102/'`),
            "A genre row filters titles with matching local metadata");

        assert(await site.evaluate(`${analysis("average")}.querySelectorAll('svg circle').length === 2 &&
            ${analysis("growth")}.querySelector('.cm-analysis-column:last-child .cm-analysis-column-value').textContent === '2' &&
            ${analysis("audience")}.querySelector('dd.cm-analysis-positive').textContent === '+0,35' &&
            ${analysis("audience")}.textContent.includes('Сопоставлено 2 из 3 оценок')`),
            "Year charts use dated ratings and comparison uses only aligned pairs");

        for (const [section, person] of [["directors", "Test Director"], ["actors", "Test Actor"]] as const) {
            const people = analysis(section);
            assert(await site.evaluate(`${people}.querySelector('ol').children.length === 0`), "Default threshold hides small samples");
            await site.evaluate(`(() => {
                const threshold = ${people}.querySelector('input');
                threshold.value = '1';
                threshold.dispatchEvent(new Event('input'));
            })()`);
            assert(await site.evaluate(`${people}.querySelector('ol li a').textContent === '${person}'`),
                "A valid minimum updates the person ranking");
        }
        const eras = analysis("eras");
        const recentEra = `${eras}.querySelector('.cm-analysis-stat-bar:last-child')`;
        assert(await site.evaluate(`${eras}.querySelectorAll('button')[0].ariaPressed === 'true' &&
            ${recentEra}.querySelector('strong').textContent === '8,00'`), "Release eras default to personal averages");
        await site.evaluate(`${eras}.querySelectorAll('button')[1].click()`);
        assert(await site.evaluate(`${eras}.querySelectorAll('button')[1].ariaPressed === 'true' &&
            ${recentEra}.querySelector('strong').textContent === '1'`), "Release eras switch to title counts");

        const matrix = analysis("genre-matrix");
        assert(await site.evaluate(`${matrix}.querySelectorAll('tbody td').length === 4 &&
            ${matrix}.querySelector('tbody tr:first-child td').textContent === '9,00' &&
            ${matrix}.querySelector('tbody tr:first-child td:last-child').textContent === '—'`),
            "The genre matrix distinguishes the diagonal from empty intersections");
        const hours = analysis("hours");
        assert(await site.evaluate(`${hours}.querySelectorAll('.cm-analysis-hours > div').length === 24 &&
            ${hours}.querySelectorAll('dd')[0].textContent === '12:00' && ${hours}.querySelectorAll('dd')[1].textContent.includes('0')`),
            "Hourly activity renders 24 local hours with peak and evening share");
        assert(await site.evaluate(`${analysis("release-age")}.querySelectorAll('.cm-analysis-stat-bar').length === 6 &&
            ${analysis("release-age")}.textContent.includes('Учтено 1 из 3 произведений')`),
            "Release age uses only titles with release and rating dates");
        assert(await site.evaluate(`${analysis("runtime")}.querySelector('.cm-analysis-runtime-total').textContent.includes('45 мин') &&
            ${analysis("runtime")}.textContent.includes('1 из 2 оценённых фильмов')`),
            "Catalogue runtime excludes series and uses known whole-film minutes");
        assert(await site.evaluate(`${analysis("records")}.querySelectorAll('.cm-analysis-record').length === 6 &&
            ${analysis("records")}.querySelector('a').pathname === '/film/1101/'`),
            "Personal records include the oldest rated film and link to it");
        const calendarPeriod = "document.querySelector('.cm-activity select')";
        const day = (year: number) => `document.querySelector('[data-cinemetrics-activity-day="${year}-12-01"]')`;
        const nativeVisibility = (operator: "===" | "!==") => `['#fixture-posters', '#fixture-pagination', '#fixture-sort', 'aside']
            .every(selector => getComputedStyle(document.querySelector(selector)).display ${operator} 'none')`;
        const hiddenNative = nativeVisibility("===");
        assert(await site.evaluate(`${hiddenNative} && ${calendarPeriod}.value === '${currentYear}' &&
            document.querySelectorAll('.cm-activity-year').length === 1 &&
            document.querySelector('.cm-activity').textContent.includes('Без даты выставления — 1 оценка')`),
            "Statistics replaces the collection, starts with the current year, and excludes undated ratings from the calendar");
        await site.evaluate(`${day(currentYear)}.click()`);
        assert(await site.evaluate(`document.querySelector('.cm-activity-ratings time').textContent === '12:45' &&
            document.querySelector('.cm-activity-ratings a').getAttribute('href') === '/film/1101/' &&
            document.querySelector('.cm-activity-ratings strong').textContent === '8/10'`),
            "A calendar day shows the saved film, time, and personal score");
        await site.evaluate(`${calendarPeriod}.value = '${previousYear}'; ${calendarPeriod}.dispatchEvent(new Event('change'));`);
        await site.evaluate(`${day(previousYear)}.click()`);
        assert(await site.evaluate(`${day(currentYear)} === null &&
            document.querySelector('.cm-activity-ratings a').textContent === 'Test series' &&
            document.querySelector('.cm-activity-ratings time').textContent === '12:54'`), "A past year shows its own ratings");
        await site.evaluate(`${calendarPeriod}.value = 'all'; ${calendarPeriod}.dispatchEvent(new Event('change'));`);
        assert(await site.evaluate("document.querySelectorAll('.cm-activity-year').length === 2"), "All years shows both calendars");
        await site.evaluate(`(() => {
            const previous = document.querySelector('#fixture-posters');
            const replacement = document.createElement('div');
            replacement.id = previous.id;
            replacement.className = 'styles_root__changed';
            previous.replaceWith(replacement);
        })()`);
        assert(await site.evaluate(hiddenNative), "Native collection stays hidden when Kinopoisk replaces its wrapper");
        await site.evaluate(`(() => {
            const online = document.querySelector('.fixture-tabs a:first-child');
            online.addEventListener('click', event => event.preventDefault(), { once: true });
            online.click();
        })()`);
        await site.waitFor(`document.querySelector('[data-cinemetrics-stats]')?.hidden && ${nativeVisibility("!==")}`,
            "The native Online tab restores the original content");
        await site.evaluate(`${primary}.click()`);
        await site.waitFor(`${panelText}?.includes('Загружено страниц: 1')`, "Collection update reaches the first checkpoint");
        await site.evaluate(`${buttons("Остановить")}[0].click()`);
        await site.waitFor(`${panelText}?.includes('Синхронизация остановлена') && ${panelText}?.includes('В базе: 3')`,
            "Cancellation leaves the previous collection intact");
        await site.evaluate(`${buttons("Продолжить")}[0].click()`);
        await site.waitFor(`${panelText}?.includes('Удалено оценок: 1') && ${panelText}?.includes('В базе: 2')`,
            "A complete scan removes the old rating from the local collection");

        await site.evaluate("history.pushState(null, '', '/user/SampleViewer/movies/voted-watched/')");
        await site.waitFor(
            `${panelText}?.includes('SampleViewer')`,
            "Alias without a binding did not open the manual form",
        );
        await site.evaluate(`(() => {
      const root = ${panel}.shadowRoot;
      root.querySelector('input').value = '42';
      root.querySelector('form').requestSubmit();
    })()`);
        await site.waitFor(`${profile} === '42'`, "The manual binding did not persist through messaging");
        await site.evaluate(`(() => {
            const grid = document.querySelector('#fixture-grid').cloneNode(true);
            grid.querySelector('[data-cinemetrics-ratings-panel]')?.remove();
            grid.querySelector('[data-cinemetrics-stats-tab]')?.remove();
            grid.querySelector('[data-cinemetrics-stats]')?.remove();
            grid.className = 'styles_mainContainer__newHash';
            grid.querySelector('#fixture-slot').className = 'styles_contentSlot__newHash';
            const body = document.createElement('body');
            body.append(grid);
            document.body.replaceWith(body);
        })()`);
        await site.waitFor(`${profile} === '42' && ${panel}.nextElementSibling?.id === 'fixture-slot'`,
            "Panel did not recover after body replacement with new CSS hashes");
        assert(
            await site.evaluate("document.querySelectorAll('[data-cinemetrics-ratings-panel]').length === 1"),
            "Panel is mounted exactly once",
        );
        await site.evaluate("history.back()");
        await site.waitFor(`${profile} === '41' && ${panelText}?.includes('В базе: 2')`,
            "Back navigation did not restore the numeric profile and its saved collection");
        await site.evaluate("history.forward()");
        await site.waitFor(`${profile} === '42'`, "Forward navigation did not restore the bound profile");
        await site.evaluate("history.pushState(null, '', '/user/AutoViewer/movies/voted-watched/')");
        await site.waitFor(`${profile} === '51'`, "The matching profile header can identify a public alias");
        await site.evaluate("history.back()");
        await site.waitFor(`${profile} === '42'`, "The next profile does not inherit the previous header binding");

        const optionsPage = chrome.runtime.getManifest().options_ui?.page;
        assert(optionsPage, "The root manifest must declare the options page");
        await options.send("Page.navigate", { url: testBrowser.runtime.getURL(optionsPage) });
        await options.waitFor(
            "document.querySelector('#profile-bindings')?.textContent.includes('SampleViewer')",
            "Options did not read the saved binding",
        );
        assert(
            await options.evaluate("getComputedStyle(document.querySelector('main')).maxWidth === '620px'"),
            "Options stylesheet did not load from the package",
        );
        await options.evaluate("document.querySelector('#show-panel').click()");
        await options.waitFor(
            "!document.querySelector('fieldset')?.disabled && !document.querySelector('#show-panel')?.checked",
            "Options did not save visibility",
        );
        await site.evaluate("window.dispatchEvent(new Event('focus'))");
        await site.waitFor(`!${panel}`, "The disabled panel should disappear when revisiting the tab");

        await options.send("Page.reload");
        await options.waitFor(
            "document.querySelector('fieldset')?.disabled === false && !document.querySelector('#show-panel')?.checked",
            "Options did not persist through reload",
        );
        await options.evaluate("document.querySelector('#profile-bindings button').click()");
        await options.waitFor(
            "document.querySelector('#empty-bindings')?.hidden === false",
            "Could not remove the manual binding",
        );
        await options.evaluate("document.querySelector('#show-panel').click()");
        await options.waitFor(
            "document.querySelector('fieldset')?.disabled === false && document.querySelector('#show-panel')?.checked",
            "Could not enable the panel again",
        );
        await site.evaluate("window.dispatchEvent(new Event('focus'))");
        await site.waitFor(`${panelText}?.includes('SampleViewer')`, "Removed alias must be unresolved after revisit");
        await site.evaluate("history.pushState(null, '', '/user/41/movies/')");
        await site.waitFor(`!${panel}`, "Panel did not unmount on leaving ratings");

        await site.evaluate(`history.pushState(null, '', '${shortcutPath}')`);
        await site.waitFor(`${profile} === '43'`, "Panel mounts on the legacy shortcut route");
        await site.evaluate(`${buttons("Синхронизировать")}[0].click()`);
        await site.waitFor(
            `Number(${panelText}?.match(/Повтор через (\\d+) с\./)?.[1]) > 5`,
            "The shortcut retries its HTTP 400 and uses the longer Retry-After delay",
        );
        assert(requests.at(-1) === shortcutPath, "Synchronization uses the exact shortcut URL");
        await site.evaluate(`${buttons("Остановить")}[0].click()`);
        await site.waitFor(`${panelText}?.includes('Синхронизация остановлена')`, "Stopping cancels a scheduled HTTP 400 retry");
        await site.evaluate(`${buttons("Синхронизировать")}[0].click()`);
        await site.waitFor(`${panelText}?.includes('Продолжи позже')`, "Retry-After is preserved on cancel");
        assert(requests.filter((request) => request === shortcutPath).length === 1, "No request precedes the server deadline");
    } finally {
        await testBrowser.tabs.remove(site.target.tabId);
        await testBrowser.tabs.remove(options.target.tabId);
    }
}
