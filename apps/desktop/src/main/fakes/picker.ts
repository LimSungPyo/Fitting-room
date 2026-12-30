import type { PickedElement } from "@fitting-room/contract";
import type { Measured, Picker, PickerOptions } from "@fitting-room/picker";
import { BUTTON_FILE, PAGE_FILE } from "./project";

const PAGE_SCRIPT = `(() => {
  if (window.__fakePicker) return;
  const make = (color, fill) => {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:2px solid " + color + ";background:" + fill;
    document.documentElement.append(box);
    return box;
  };
  const place = (box, element) => {
    const rect = element.getBoundingClientRect();
    Object.assign(box.style, { left: rect.x - 3 + "px", top: rect.y - 3 + "px", width: rect.width + 2 + "px", height: rect.height + 2 + "px" });
  };
  const describe = (element) => {
    last = element.dataset.line;
    const rect = element.getBoundingClientRect();
    return {
      tag: element.localName, text: element.textContent.trim(), className: element.className,
      shape: shapeOf(element), backdrop: "#ffffff",
      look: { radius: 6, height: Math.round(rect.height), fontWeight: 500, lightness: 0.9 },
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      line: Number(element.dataset.line), variant: element.dataset.variant || null,
    };
  };
  const find = (target) => target instanceof Element ? target.closest("[data-line]") : null;
  let stop = null;
  let marks = [];
  const shapeOf = (element) => {
    const style = getComputedStyle(element);
    const hex = (color) => "#" + color.match(/\\d+/g).slice(0, 3).map((v) => Number(v).toString(16).padStart(2, "0")).join("");
    const round = (value) => Math.round(Number.parseFloat(value));
    return {
      paddingX: round(style.paddingLeft), paddingY: round(style.paddingTop), fontSize: round(style.fontSize), fontWeight: round(style.fontWeight),
      borderWidth: round(style.borderTopWidth), radius: Math.min(30, round(style.borderTopLeftRadius)), borderColor: hex(style.borderTopColor),
      background: style.backgroundColor === "rgba(0, 0, 0, 0)" ? null : hex(style.backgroundColor), color: hex(style.color),
    };
  };
  let last = null;
  window.__fakePicker = {
    get picking() { return stop !== null; },
    pick() {
      stop?.(null);
      return new Promise((resolve) => {
        const box = make("#0284c7", "rgb(2 132 199 / 0.12)");
        const move = (event) => { const element = find(event.target); box.hidden = !element; if (element) place(box, element); };
        const block = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
        const click = (event) => { block(event); const element = find(event.target); if (element) stop(describe(element)); };
        const key = (event) => { if (event.key === "Escape") { block(event); stop(null); } };
        const events = [["mousemove", move], ["focusin", move], ["mousedown", block], ["mouseup", block], ["click", click], ["keydown", key]];
        for (const [name, handler] of events) document.addEventListener(name, handler, true);
        stop = (result) => {
          for (const [name, handler] of events) document.removeEventListener(name, handler, true);
          box.remove(); stop = null; resolve(result);
        };
      });
    },
    cancel() { stop?.(null); },
    identify({ x, y }) { const element = find(document.elementFromPoint(x, y)); return element && describe(element); },
    preview(tweaks) {
      const element = document.querySelector('[data-line="' + last + '"]');
      if (!element) return false;
      element.style.cssText = tweaks ? "padding-inline:" + tweaks.paddingX + "px" : "";
      return true;
    },
    measure() {
      const element = document.querySelector('[data-line="' + last + '"]');
      if (!element) return null;
      const worn = element.style.cssText;
      element.style.cssText = "";
      const shape = shapeOf(element);
      element.style.cssText = worn;
      return { shape, backdrop: "#ffffff", borderStyle: null, look: describe(element).look };
    },
    clear() { marks.forEach((mark) => mark.remove()); marks = []; },
    highlight(lines) {
      this.clear();
      for (const line of lines) {
        const element = document.querySelector('[data-line="' + line + '"]');
        if (!element) continue;
        const mark = make("#ea580c", "rgb(234 88 12 / 0.1)");
        place(mark, element);
        marks.push(mark);
      }
      return marks.length;
    },
  };
})();`;

interface RawPick {
  tag: string;
  text: string;
  className: string;
  rect: PickedElement["rect"];
  line: number;
  variant: string | null;
}

function toPicked({ line, variant, ...raw }: RawPick): PickedElement {
  const usage = { file: PAGE_FILE, line, column: 7 };
  const chain = variant
    ? [
        { name: "Button", location: { file: BUTTON_FILE, line: 12, column: 10 } },
        { name: "HomePage", location: usage },
      ]
    : [{ name: "HomePage", location: usage }];
  const isButton = raw.tag === "button";
  return { ...raw, kind: isButton ? "button" : "unknown", confidence: isButton ? 1 : 0.3, chain };
}

export function createFakePicker({ evaluate }: PickerOptions): Picker {
  const call = async (method: string, argument?: unknown) =>
    evaluate(`${PAGE_SCRIPT} window.__fakePicker.${method}(${argument === undefined ? "" : JSON.stringify(argument)})`);
  const pickedFrom = async (result: Promise<unknown>) => {
    const raw = (await result) as RawPick | null;
    return raw && toPicked(raw);
  };
  return {
    install: async () => void (await evaluate(PAGE_SCRIPT)),
    pick: () => pickedFrom(call("pick")),
    cancel: async () => void (await call("cancel")),
    highlight: async (locations) => (await call("highlight", locations.map((item) => item.line))) as number,
    clearHighlight: async () => void (await call("clear")),
    preview: async (tweaks) => (await call("preview", tweaks)) as boolean,
    measure: async () => (await call("measure")) as Measured | null,
    identify: (point) => pickedFrom(call("identify", point)),
  };
}
