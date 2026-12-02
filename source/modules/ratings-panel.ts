import panelCss from "../../styles/ratings-panel.css";
import { BRAND, ERROR_TEXT } from "../core/text.ts";
import { isProfileId } from "../core/validation.ts";
import type { ErrorCode } from "../core/messaging.ts";
import type { CollectionSummary } from "../core/rating-sync.ts";

const PANEL_ATTRIBUTE = "data-cinemetrics-ratings-panel";
let stylesheet: CSSStyleSheet | undefined;

export type PanelState =
  | { kind: "resolved"; profileId: string; summary: CollectionSummary }
  | { kind: "unresolved"; alias: string; error?: ErrorCode }
  | { kind: "error"; code: ErrorCode };

function paragraph(text: string): HTMLParagraphElement {
  const node = document.createElement("p");
  node.textContent = text;
  return node;
}

export interface PanelNotice {
    phase: "syncing" | "saving" | "done" | "error" | "idle";
    text: string;
}

interface PanelActions {
    bind(profileId: string): Promise<void>;
    retry(): void;
    sync(): void;
    cancel(): void;
    importFile(file: File): void;
    exportFile(): void;
}

export interface RatingsPanel {
    host: HTMLElement;
    updateCollection?(summary: CollectionSummary, notice?: PanelNotice): void;
    setTotal?(total: number | undefined): void;
}

const icons = {
    sync: "M20 7v5h-5M4 17v-5h5m-4.1-3a8 8 0 0 1 13.2-3.1L20 12m-16 0 1.9 6.1A8 8 0 0 0 19.1 15",
    import: "M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
    export: "M12 4v12m-4-4 4 4 4-4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
};

function button(label: string, action: () => void, icon?: keyof typeof icons): HTMLButtonElement {
    const node = document.createElement("button");
    node.type = "button";
    if (icon) {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", icons[icon]);
        svg.append(path);
        node.append(svg);
    }
    node.append(label);
    node.addEventListener("click", action);
    return node;
}

function collectionControls(
    section: HTMLElement, actions: PanelActions,
): Required<Pick<RatingsPanel, "updateCollection" | "setTotal">> {
    const line = document.createElement("div");
    line.className = "collection-heading";
    const heading = document.createElement("h2");
    heading.textContent = "Моя коллекция";
    const count = paragraph("");
    line.append(heading, count);
    const progress = document.createElement("progress");
    progress.max = 1;
    progress.setAttribute("aria-label", "Ход синхронизации");
    const status = paragraph("");
    status.className = "status";
    status.setAttribute("role", "status");
    const controls = document.createElement("div");
    controls.className = "controls";
    const sync = button("Синхронизировать", actions.sync, "sync");
    const syncLabel = sync.lastChild;
    sync.className = "accent";
    const stop = button("Остановить", actions.cancel);
    stop.hidden = true;
    const exportButton = button("Экспорт", actions.exportFile, "export");
    const file = document.createElement("input");
    file.type = "file";
    file.accept = ".json,application/json";
    file.hidden = true;
    const importButton = button("Импорт", () => file.click(), "import");
    file.addEventListener("change", () => {
        const selected = file.files?.item(0);
        file.value = "";
        if (selected) actions.importFile(selected);
    });
    const transfer = document.createElement("div");
    transfer.className = "transfer";
    transfer.append(importButton, exportButton);
    controls.append(sync, stop, transfer, file);
    section.append(line, progress, status, controls);

    let total: number | undefined;
    let summary: CollectionSummary = { count: 0, canResume: false };
    let notice: PanelNotice | undefined;
    function render() {
        const syncing = notice?.phase === "syncing";
        const busy = syncing || notice?.phase === "saving";
        const localCount = summary.count.toLocaleString("ru-RU");
        const siteCount = total?.toLocaleString("ru-RU");
        const suffix = total === undefined ? "" : `${summary.count > total ? " · на сайте: " : " из "}${siteCount}`;
        count.textContent = `В базе: ${localCount}${suffix}`;
        status.textContent = notice?.text ?? (summary.canResume ? "Есть незавершённая загрузка." :
            summary.count ? "Оценки сохранены локально." : "Для использования расширенных функций синхронизируй коллекцию.");
        status.dataset.phase = notice?.phase ?? "idle";
        if (syncing) progress.removeAttribute("value");
        else progress.value = total ? Math.min(summary.count / total, 1) : Number(summary.count > 0);
        if (syncLabel) syncLabel.textContent = summary.canResume ? "Продолжить" : "Синхронизировать";
        sync.disabled = busy;
        stop.hidden = !syncing;
        exportButton.disabled = importButton.disabled = !summary.count || busy;
    }
    return {
        updateCollection(next, nextNotice) {
            summary = next;
            notice = nextNotice;
            render();
        },
        setTotal(next) {
            if (next === total) return;
            total = next;
            render();
        },
    };
}

export function createPanel(
  state: PanelState,
  actions: PanelActions,
): RatingsPanel {
  const host = document.createElement("div");
  host.setAttribute(PANEL_ATTRIBUTE, "");
  const root = host.attachShadow({ mode: "open" });
  if (!stylesheet) {
    stylesheet = new CSSStyleSheet();
    stylesheet.replaceSync(panelCss);
  }
  root.adoptedStyleSheets = [stylesheet];

  const section = document.createElement("section");
  section.setAttribute("aria-label", BRAND);
  section.lang = "ru";
  root.append(section);

  if (state.kind === "resolved") {
    host.dataset.profileId = state.profileId;
    const controls = collectionControls(section, actions);
    controls.updateCollection(state.summary);
    return { host, ...controls };
  }
  const heading = document.createElement("h2");
  heading.textContent = "Моя коллекция";
  section.append(heading);
  if (state.kind === "unresolved") {
    section.append(paragraph(`Укажи числовой ID профиля «${state.alias}».`));
    const form = document.createElement("form");
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "numeric";
    input.pattern = "[1-9][0-9]*";
    input.setAttribute("aria-label", "Числовой ID профиля");
    input.placeholder = "ID профиля";
    input.required = true;
    const save = document.createElement("button");
    save.type = "submit";
    save.textContent = "Привязать";
    form.append(input, save);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const profileId = input.value.trim();
      if (!isProfileId(profileId) || save.disabled) return;
      input.disabled = save.disabled = true;
      section.setAttribute("aria-busy", "true");
      void actions.bind(profileId).finally(() => {
        input.disabled = save.disabled = false;
        section.removeAttribute("aria-busy");
      });
    });
    section.append(form);
    if (state.error) {
      const error = paragraph(ERROR_TEXT[state.error]);
      error.setAttribute("role", "alert");
      section.append(error);
    }
  } else {
    const error = paragraph(ERROR_TEXT[state.code]);
    error.setAttribute("role", "alert");
    section.append(error, button("Повторить", actions.retry));
  }
  return { host };
}
