import { sendRequest } from "../core/messaging.ts";
import type { Request } from "../core/messaging.ts";
import type { SettingsSnapshot } from "../core/settings.ts";
import { ERROR_TEXT } from "../core/text.ts";

function getControl<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Options template is missing ${selector}`);
  return element;
}

const panelCheckbox = getControl<HTMLInputElement>("#show-panel");
const bindingsList = getControl<HTMLUListElement>("#profile-bindings");
const emptyBindings = getControl<HTMLParagraphElement>("#empty-bindings");
const notice = getControl<HTMLParagraphElement>("#status");
const controls = getControl<HTMLFieldSetElement>("fieldset");
const retry = getControl<HTMLButtonElement>("#retry");

let current: SettingsSnapshot | undefined;

function render(settings: SettingsSnapshot): void {
  panelCheckbox.checked = settings.showRatingsPanel;
  emptyBindings.hidden = settings.bindings.length > 0;
  bindingsList.replaceChildren(...settings.bindings.map(({ alias, profileId }) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = `${alias} · №${profileId}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Удалить привязку";
    remove.setAttribute("aria-label", `Удалить привязку «${alias}»`);
    remove.addEventListener("click", () => void load({ type: "remove-profile-binding", alias }));
    item.append(name, remove);
    return item;
  }));
}

async function load(request: Request): Promise<void> {
  controls.disabled = retry.disabled = true;
  retry.hidden = true;
  notice.textContent = request.type === "settings" ? "Загрузка…" : "Сохранение…";

  try {
    const response = await sendRequest(request);
    if (response.type === "error") {
      notice.textContent = ERROR_TEXT[response.code];
      retry.hidden = false;
    } else if (response.type === "settings") {
      current = response.settings;
      render(current);
      notice.textContent = request.type === "settings" ? "" : "Сохранено.";
    } else {
      throw new Error("Unexpected settings response");
    }
  } catch (error) {
    console.warn("Cinemetrics settings failed to load", error);
    notice.textContent = ERROR_TEXT["storage-unavailable"];
    retry.hidden = false;
  } finally {
    if (current) panelCheckbox.checked = current.showRatingsPanel;
    controls.disabled = current === undefined;
    retry.disabled = false;
  }
}

panelCheckbox.addEventListener("change", () =>
  void load({ type: "set-panel-visibility", visible: panelCheckbox.checked }));
retry.addEventListener("click", () => void load({ type: "settings" }));
void load({ type: "settings" });
