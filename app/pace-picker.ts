import { hexColor } from "../pace-colors";

// bb exposes string settings, but has no color field type. Keep its hex input
// as the source of truth, including the draft, validation and save errors.
const root = '[data-testid="plugin-detail-duo-rail-plus"]';
const field = 'input[type="text"][aria-label^="Pace color · "]';

export function mountPacePickers() {
  const style = document.createElement("style");
  style.textContent = `
    ${root} div:has(> [data-pace-picker]) {
      display: grid; grid-template-columns: minmax(0, 1fr) 44px;
      align-items: center; column-gap: 8px;
    }
    ${root} ${field}:has(~ [data-pace-picker]) { width: 100%; min-width: 0; margin: 0; }
    ${root} [data-pace-picker] {
      cursor: pointer; width: 44px; height: 40px; padding: 2px;
      background: transparent; border: 1px solid var(--border); border-radius: 8px;
      margin: 0; grid-row: 1; grid-column: 2;
    }
    ${root} div:has(> [data-pace-picker]) > [role="alert"] { grid-column: 1 / -1; }
  `;
  document.head.append(style);
  const pairs = new Map<HTMLInputElement, HTMLInputElement>();

  // Native color dialogs emit preview inputs before committing a change.
  // Only write to a swatch when the corresponding hex draft actually changes.
  const lastDraft = new WeakMap<HTMLInputElement, string>();
  function syncDraft(input: HTMLInputElement, picker: HTMLInputElement) {
    if (lastDraft.get(picker) === input.value) return;
    lastDraft.set(picker, input.value);
    if (hexColor.safeParse(input.value).success) picker.value = input.value;
  }

  function attach(input: HTMLInputElement) {
    const picker = document.createElement("input");
    picker.type = "color";
    picker.dataset.pacePicker = "";
    picker.setAttribute("aria-label", "Choose " + input.getAttribute("aria-label"));
    picker.onchange = () => {
      // Notify React's controlled input without opening the mobile keyboard.
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, picker.value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    };
    input.after(picker);
    pairs.set(input, picker);
    return picker;
  }

  function sync() {
    for (const [input, picker] of pairs) {
      if (!input.isConnected || !input.closest(root) || picker.parentNode !== input.parentNode) {
        picker.remove();
        pairs.delete(input);
      }
    }
    document.querySelector(root)?.querySelectorAll<HTMLInputElement>(field).forEach(input => {
      syncDraft(input, pairs.get(input) ?? attach(input));
    });
  }

  function onInput(event: Event) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const picker = pairs.get(input);
    if (picker) syncDraft(input, picker);
  }

  const observer = new MutationObserver(sync);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["value"] });
  document.addEventListener("input", onInput);
  sync();
  return () => {
    observer.disconnect();
    document.removeEventListener("input", onInput);
    for (const picker of pairs.values()) picker.remove();
    pairs.clear();
    style.remove();
  };
}
