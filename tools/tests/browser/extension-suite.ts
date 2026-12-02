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
const fixture = `<!doctype html><meta charset="utf-8">
<style>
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
      <div class="fixture-tabs">
        <a data-test-id="next-link" href="/user/41/movies/voted-watched/?ss_subscription=ANY"><span>Online</span><span class="styles_subtitle__test">1</span></a>
        <a data-test-id="next-link" href="/user/41/movies/voted-watched/"><span>All</span><span class="styles_subtitle__test">2 (2 watched)</span></a>
        <div id="fixture-sort"><button type="button" aria-label="Sort">Order</button></div>
      </div>
      <div>Native collection</div>
    </main>
  </div>
</div>`;
const panel = "document.querySelector('[data-cinemetrics-ratings-panel]')";
const panelText = `${panel}?.shadowRoot?.textContent`;
const profile = `${panel}?.dataset.profileId`;
const listPath = "/user/41/votes/list/ord/date/vs/vote/";
const nextPath = listPath + "page/2/";
const firstList = `<div class="item"><div class="num">1</div><div class="nameRus"><a href="/film/1101/">Test film (2024)</a></div>
    <div class="date">01.12.2026, 12:45</div></div>
    <script>ur_data.push({ film: 1101, rating: "8" });</script><a href="${nextPath}">Next</a>`;
const nextList = `<div class="item"><div class="num">2</div><div class="nameRus"><a href="/series/1102/">Test series</a></div>
    <div class="rateNow" vote="9"></div></div>`;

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

    async waitFor(expression: string, description: string): Promise<void> {
        const deadline = Date.now() + 5000;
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

async function loadFixture(site: FixtureTab): Promise<string[]> {
    let interceptionFailure: unknown;
    const requests: string[] = [];
    testBrowser.debugger.onEvent.addListener((source, method, params) => {
        if (
            source.tabId !== site.target.tabId ||
            method !== "Fetch.requestPaused" ||
            !isRecord(params) || !isRecord(params.request) || typeof params.request.url !== "string" ||
            typeof params.requestId !== "string"
        )
            return;
        const path = new URL(params.request.url).pathname;
        if (path === listPath || path === nextPath) requests.push(path);
        const shouldThrottle = path === nextPath && requests.filter((request) => request === nextPath).length === 1;
        const body = path === listPath ? firstList : path === nextPath ? nextList : fixture;
        void site
            .send("Fetch.fulfillRequest", {
                requestId: params.requestId,
                responseCode: shouldThrottle ? 429 : 200,
                responseHeaders: [
                    { name: "Content-Type", value: "text/html; charset=utf-8" },
                    { name: "Content-Security-Policy", value: "default-src 'none'; connect-src 'self' blob:; style-src 'unsafe-inline'; base-uri 'none'" },
                    ...(shouldThrottle ? [{ name: "Retry-After", value: "1" }] : []),
                ],
                body: btoa(body),
            })
            .catch((error: unknown) => {
                interceptionFailure = error;
            });
    });
    await site.send("Fetch.enable", { patterns: [{ urlPattern: `${origin}/*` }] });
    await site.send("Page.navigate", { url: origin + "/" });
    await site.waitFor("document.querySelector('#site-page')", "The local HTTPS fixture did not load");
    assert(interceptionFailure === undefined, String(interceptionFailure));
    return requests;
}

export async function testExtension(): Promise<void> {
    const site = await openTab();
    const options = await openTab();
    try {
        const requests = await loadFixture(site);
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
        assert(await site.evaluate(`${transfers}.length === 2 && ${transfers}.every(button => button.disabled)`),
            "Empty collection disables import and export");
        assert(await site.evaluate(`${panelText}?.includes('Моя коллекция') && ${panelText}?.includes('В базе: 0 из 2')`),
            "Panel starts with the live total from the native All tab");
        assert(await site.evaluate("document.querySelector('[data-cinemetrics-stats-tab]')?.nextElementSibling?.id === 'fixture-sort'"),
            "Statistics tab appears after All and before the original sort control");
        const primary = `${buttons("Синхронизировать")}[0]`;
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
            `getComputedStyle(${primary}).backgroundImage.includes('linear-gradient(135deg') &&
             getComputedStyle(${primary}).transform.startsWith('matrix(1.05,')`,
            "The primary button applies the requested gradient and hover scale",
        );
        await site.evaluate(`${primary}.click()`);
        await site.waitFor(`${panelText}?.includes('Загружено страниц: 1')`, "First page progress is visible");
        await site.waitFor(`${panelText}?.includes('ограничил частоту')`, "429 pauses the scan");
        assert(await site.evaluate(`${transfers}.every(button => button.disabled)`), "Partial scan leaves collection unavailable");
        await site.evaluate(`${buttons("Продолжить")}[0].click()`);
        await site.waitFor(`${panelText}?.includes('Продолжи позже')`, "Retry-After survives the first retry");
        assert(requests.length === 2, "No request while Retry-After is active");
        await new Promise<void>((resolve) => setTimeout(resolve, 1100));
        await site.evaluate(`${buttons("Продолжить")}[0].click()`);
        await site.waitFor(`${panelText}?.includes('В базе: 2')`, "Resumed collection is committed");
        assert(requests.join(",") === [listPath, nextPath, nextPath].join(","), "Resume starts at the saved page");
        assert(await site.evaluate(`${transfers}.every(button => !button.disabled)`), "Saved collection enables import and export");

        await site.evaluate(`document.addEventListener('click', event => {
            if (!(event.target instanceof HTMLAnchorElement) || !event.target.download) return;
            event.preventDefault();
            fetch(event.target.href).then(response => response.text()).then(text => { document.body.dataset.exported = text; });
        }, { capture: true })`);
        await site.evaluate(`${buttons("Экспорт")}[0].click()`);
        await site.waitFor("document.body.dataset.exported", "Export produces a JSON download");
        assert(await site.evaluate(`(() => {
            const file = JSON.parse(document.body.dataset.exported);
            return file.profileId === '41' && file.entries.length === 2 &&
                file.entries[0].rating.ratedAt === '2026-12-01T12:45:00';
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
        await site.evaluate("document.querySelector('[data-cinemetrics-stats-tab]').click()");
        assert(await site.evaluate("document.querySelector('[data-cinemetrics-stats]').hidden"), "Statistics can be closed");
        await site.evaluate(`${primary}.click()`);
        await site.waitFor(`${panelText}?.includes('Загружено страниц: 1')`, "Collection update reaches the first checkpoint");
        await site.evaluate(`${buttons("Остановить")}[0].click()`);
        await site.waitFor(`${panelText}?.includes('Синхронизация остановлена') && ${panelText}?.includes('В базе: 3')`,
            "Cancellation leaves the previous collection intact");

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
        await site.waitFor(`${profile} === '41' && ${panelText}?.includes('В базе: 3')`,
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
    } finally {
        await testBrowser.tabs.remove(site.target.tabId);
        await testBrowser.tabs.remove(options.target.tabId);
    }
}
