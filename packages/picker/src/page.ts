/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import type { Point, RawPick, RawScan, PollResult, ChunkLine } from "./types";

export interface PageApi {
  start(id: string): void;
  poll(id: string): PollResult;
  cancel(id?: string): void;
  identify(point: Point): RawPick | null;
  /** 늦게 설치돼 다시 그리는 중이면 끝날 때까지 기다린다 */
  ready(): Promise<void>;
  /** 화면의 모든 React 요소가 어떤 스택에서 만들어졌는지 모은다 */
  scan(): RawScan;
  show(scanId: number, stackIds: number[]): number;
  clear(): void;
  /** 브라우저가 실제로 실행한 chunk에서 해당 줄이 어느 모듈의 몇 번째 줄인지 읽는다 */
  chunkLines(requests: { url: string; line: number }[]): Promise<(ChunkLine | null)[]>;
}

export const PAGE_GLOBAL = "__fittingRoomPicker";

/**
 * 대상 페이지에서 실행된다. toString()으로 보내므로 바깥 변수를 참조하면 안 된다.
 */
export function installPage(globalName: string): void {
  type AnyRecord = Record<string, any>;
  interface Recorder {
    byProps: WeakMap<object, { element: AnyRecord; order: number }>;
    waiting: AnyRecord[];
    order: number;
  }
  interface Hop {
    owner: object;
    name: string;
    stack: string;
  }

  const win = window as unknown as AnyRecord;
  if (win[globalName]) return;

  const define = Object.defineProperty;
  const STALE = "stale";

  // React는 fiber의 _debugStack을 처음 mount할 때만 넣고 HMR로 다시 그려도 갱신하지 않는다.
  // 새 JSX 요소가 만들어질 때의 스택을 props 기준으로 기록해 두어야 수정 뒤의 줄 번호가 맞는다.
  const recorder: Recorder = { byProps: new WeakMap(), waiting: [], order: 0 };
  const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;
  const remember = (element: AnyRecord) => {
    recorder.byProps.set(element.props, { element, order: ++recorder.order });
  };
  Object.defineProperty = function defineProperty(target: any, key: PropertyKey, descriptor: any) {
    const result = define(target, key, descriptor);
    if (key === "_debugStack" && target.$$typeof) {
      if (isObject(target.props)) remember(target);
      else if (recorder.waiting.length < 5000) recorder.waiting.push(target);
    }
    return result;
  } as typeof Object.defineProperty;

  // 화면이 열리고 한참 뒤에 설치됐다면 그사이 코드가 바뀌었을 수 있고, mount 때 스택은 옛 줄 번호다.
  // Next라면 상태를 유지한 채 다시 그려 새 스택을 얻는다.
  const loadedAt = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.loadEventEnd ?? 0;
  const installedLate = loadedAt > 0 && performance.now() - loadedAt > 1000;
  const flushWaiting = () => {
    recorder.waiting = recorder.waiting.filter((element) => {
      if (!isObject(element.props)) return true;
      remember(element);
      return false;
    });
  };

  // ── React 정보 읽기 ────────────────────────────────
  const fiberOf = (element: Element): AnyRecord | null => {
    for (const key in element) {
      if (key.startsWith("__reactFiber$")) return (element as unknown as AnyRecord)[key];
    }
    return null;
  };

  const nameOf = (node: AnyRecord): string => {
    const type = node.type;
    if (typeof type === "string") return type;
    const name =
      type?.displayName || type?.name || type?.render?.displayName || type?.render?.name ||
      type?.type?.displayName || type?.type?.name || node.name;
    return typeof name === "string" && name ? name : "Anonymous";
  };

  const latestElement = (fiber: AnyRecord): AnyRecord | null => {
    let best: { element: AnyRecord; order: number } | undefined;
    for (const candidate of [fiber, fiber.alternate]) {
      const found = isObject(candidate?.memoizedProps)
        ? recorder.byProps.get(candidate.memoizedProps)
        : undefined;
      if (found && (!best || found.order > best.order)) best = found;
    }
    return best?.element ?? null;
  };

  const canonical = new WeakMap<object, object>();
  const identityOf = (node: AnyRecord): object => {
    const known = canonical.get(node) ?? (node.alternate && canonical.get(node.alternate)) ?? node;
    canonical.set(node, known);
    if (node.alternate) canonical.set(node.alternate, known);
    return known;
  };

  const hopsOf = (element: Element): Hop[] => {
    const hops: Hop[] = [];
    const seen = new Set<object>();
    let node = fiberOf(element);
    let doubtful = false;
    while (node && hops.length < 60) {
      const owner = identityOf(node);
      if (seen.has(owner)) break;
      seen.add(owner);
      const latest = latestElement(node);
      // 설치 전에 다시 그려진 적이 있는데 기록이 없으면 지금 코드의 위치라고 볼 수 없다
      doubtful = !latest && (doubtful || (installedLate && Boolean(node.alternate)));
      const trace = latest?._debugStack ?? node._debugStack ?? node.debugStack;
      const stack = typeof trace === "string" ? trace : trace?.stack;
      hops.push({ owner, name: nameOf(node), stack: doubtful ? STALE : typeof stack === "string" ? stack : "" });
      node = latest?._owner ?? node._debugOwner ?? node.owner ?? null;
    }
    return hops;
  };

  const hasStale = () => {
    flushWaiting();
    return [...document.querySelectorAll("body *")].some((element) => hopsOf(element).some((hop) => hop.stack === STALE));
  };
  const refreshed = (async () => {
    const router = win.next?.router;
    if (!installedLate || typeof router?.refresh !== "function" || !hasStale()) return;
    router.refresh();
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline && hasStale()) await new Promise((done) => setTimeout(done, 100));
  })().catch(() => {});

  const parentWithFiber = (element: Element): Element | null => {
    let parent = element.parentElement;
    while (parent && !fiberOf(parent)) parent = parent.parentElement;
    return parent;
  };

  /** 이 요소를 최상위로 그린 컴포넌트 이름. 바깥 요소도 그린 컴포넌트는 뺀다 */
  const rootComponentsOf = (element: Element, hops: Hop[]): string[] => {
    const parent = parentWithFiber(element);
    const outer = new Set(parent ? hopsOf(parent).map((hop) => hop.owner) : []);
    const names: string[] = [];
    for (const hop of hops.slice(1)) {
      if (outer.has(hop.owner)) break;
      names.push(hop.name);
    }
    return names;
  };

  const describe = (element: Element): RawPick => {
    flushWaiting();
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const hops = hopsOf(element);
    const text = (element.textContent || element.getAttribute("aria-label") ||
      (element as HTMLInputElement).value || (element as HTMLInputElement).placeholder || "");
    const px = (value: string) => Number.parseFloat(value) || 0;
    const isTransparent = /^(transparent|rgba\(.*, 0\)|.*\/ 0\))$/.test(style.backgroundColor);
    return {
      tag: element.tagName.toLowerCase(),
      text: String(text).replace(/\s+/g, " ").trim().slice(0, 200),
      className: element.getAttribute("class") ?? "",
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      hops: hops.map(({ name, stack }) => ({ name, stack })),
      features: {
        role: element.getAttribute("role"),
        inputType: element.tagName === "INPUT" ? (element as HTMLInputElement).type : null,
        hasHref: element.hasAttribute("href"),
        editable: (element as HTMLElement).isContentEditable === true,
        components: rootComponentsOf(element, hops),
        childElements: element.childElementCount,
        filled: !isTransparent || style.backgroundImage !== "none",
        bordered: px(style.borderTopWidth) > 0 && px(style.borderLeftWidth) > 0 && style.borderTopStyle !== "none",
        shadow: style.boxShadow !== "none" && !/^(rgba\(0, 0, 0, 0\) 0px 0px 0px 0px(, )?)+$/.test(style.boxShadow),
        radius: px(style.borderTopLeftRadius),
        paddingX: Math.min(px(style.paddingLeft), px(style.paddingRight)),
        paddingY: Math.min(px(style.paddingTop), px(style.paddingBottom)),
        centered: /flex|grid/.test(style.display)
          ? style.alignItems === "center" && style.justifyContent === "center"
          : style.textAlign === "center",
      },
    };
  };

  // ── 표시 ────────────────────────────────────────────
  const host = document.createElement("div");
  host.setAttribute("data-fitting-room", "");
  host.setAttribute("popover", "manual");
  const setStyle = (element: HTMLElement, style: Record<string, string>) => {
    for (const key in style) element.style.setProperty(key, style[key]!, "important");
  };
  setStyle(host, {
    all: "initial", position: "fixed", inset: "0", width: "100vw", height: "100vh", margin: "0",
    padding: "0", border: "0", background: "transparent", overflow: "hidden",
    "z-index": "2147483647", "pointer-events": "none",
  });
  const root = host.attachShadow({ mode: "open" });
  const layer = document.createElement("div");
  const hover = document.createElement("div");
  const label = document.createElement("div");
  hover.setAttribute("data-part", "hover");
  label.setAttribute("data-part", "label");
  const boxStyle = { position: "fixed", "box-sizing": "border-box", "pointer-events": "none", display: "none" };
  setStyle(hover, { ...boxStyle, border: "2px solid #0a84ff", background: "rgb(10 132 255 / 0.12)", "border-radius": "3px" });
  setStyle(label, {
    ...boxStyle, padding: "3px 7px", background: "#0a5fc2", color: "#fff", "border-radius": "4px",
    font: "500 12px/1.4 system-ui, sans-serif", "white-space": "nowrap",
  });
  root.append(layer, hover, label);

  const attach = () => {
    if (!host.isConnected) document.documentElement.append(host);
    try {
      if (!host.matches(":popover-open")) host.showPopover();
    } catch {
      // popover를 쓸 수 없으면 z-index만으로 표시한다
    }
  };

  let selecting: { id: string } | null = null;
  let finished: { id: string; picked: RawPick | null } | null = null;
  let pointer: Point | null = null;
  let target: Element | null = null;
  let highlights: { element: Element; box: HTMLElement }[] = [];
  let guardTimer = 0;
  let frame = 0;

  const INTERACTIVE =
    "button, a, input, select, textarea, summary, [role=button], [role=link], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=menuitem]";

  const elementAt = (point: Point): Element | null => {
    const hit = document.elementsFromPoint(point.x, point.y).find((element) => element !== host);
    if (!hit) return null;
    const direct = hit.closest(INTERACTIVE);
    if (direct) return direct;
    // pointer-events: none인 비활성 버튼은 elementsFromPoint에 나오지 않는다
    for (const candidate of hit.querySelectorAll(INTERACTIVE)) {
      const rect = candidate.getBoundingClientRect();
      const inside = point.x >= rect.left && point.x < rect.right && point.y >= rect.top && point.y < rect.bottom;
      if (!inside) continue;
      const style = getComputedStyle(candidate);
      if (style.pointerEvents === "none" && style.visibility === "visible" && style.opacity !== "0") return candidate;
    }
    return hit instanceof SVGElement ? (hit.ownerSVGElement ?? hit) : hit;
  };

  const place = (box: HTMLElement, element: Element): DOMRect | null => {
    const rect = element.isConnected ? element.getBoundingClientRect() : null;
    if (!rect || rect.width === 0 || rect.height === 0) {
      setStyle(box, { display: "none" });
      return null;
    }
    setStyle(box, {
      display: "block", left: `${rect.left}px`, top: `${rect.top}px`,
      width: `${rect.width}px`, height: `${rect.height}px`,
    });
    return rect;
  };

  const labelText = (element: Element): string => {
    const hops = hopsOf(element);
    const component = rootComponentsOf(element, hops)[0];
    const tag = element.tagName.toLowerCase();
    return component ? `${component} <${tag}>` : `<${tag}>`;
  };

  const draw = () => {
    frame = 0;
    if (!selecting && highlights.length === 0) return;
    attach();
    for (const { element, box } of highlights) place(box, element);
    if (selecting && pointer) {
      const next = elementAt(pointer);
      if (next !== target) {
        target = next;
        label.textContent = next ? labelText(next) : "";
      }
      const rect = target && place(hover, target);
      if (rect) {
        setStyle(label, { display: "block" });
        const size = label.getBoundingClientRect();
        const top = rect.top >= size.height + 4 ? rect.top - size.height - 4 : Math.min(rect.bottom + 4, innerHeight - size.height);
        const left = Math.max(0, Math.min(rect.left, innerWidth - size.width));
        setStyle(label, { top: `${top}px`, left: `${left}px` });
      } else {
        setStyle(hover, { display: "none" });
        setStyle(label, { display: "none" });
      }
    }
    frame = requestAnimationFrame(draw);
  };
  const redraw = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };

  // ── 선택 모드 ───────────────────────────────────────
  const BLOCKED = [
    "pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu",
    "touchstart", "touchend", "submit", "dragstart", "keydown", "keyup", "keypress", "beforeinput",
  ];

  const onMove = (event: Event) => {
    const { clientX, clientY } = event as PointerEvent;
    pointer = { x: clientX, y: clientY };
    event.stopImmediatePropagation();
    redraw();
  };

  // 화면 전체를 덮으므로 안쪽 스크롤 영역은 직접 굴려 줘야 한다
  const onWheel = (event: Event) => {
    const { clientX, clientY, deltaX, deltaY } = event as WheelEvent;
    event.preventDefault();
    event.stopImmediatePropagation();
    let element: Element | null = document.elementsFromPoint(clientX, clientY).find((item) => item !== host) ?? null;
    for (; element; element = element.parentElement) {
      const style = getComputedStyle(element);
      const canY = deltaY !== 0 && /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight;
      const canX = deltaX !== 0 && /auto|scroll/.test(style.overflowX) && element.scrollWidth > element.clientWidth;
      if (!canY && !canX) continue;
      const before = [element.scrollLeft, element.scrollTop];
      element.scrollBy({ left: deltaX, top: deltaY, behavior: "instant" });
      if (element.scrollLeft !== before[0] || element.scrollTop !== before[1]) return;
    }
    window.scrollBy({ left: deltaX, top: deltaY, behavior: "instant" });
  };

  const release = () => {
    clearTimeout(guardTimer);
    guardTimer = 0;
    for (const type of BLOCKED) window.removeEventListener(type, onBlocked, true);
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("wheel", onWheel, true);
    setStyle(host, { "pointer-events": "none", cursor: "auto" });
    if (highlights.length === 0) host.remove();
  };

  const finish = (picked: RawPick | null) => {
    if (!selecting) return;
    finished = { id: selecting.id, picked };
    selecting = null;
    target = null;
    pointer = null;
    setStyle(hover, { display: "none" });
    setStyle(label, { display: "none" });
    setStyle(host, { cursor: "auto" });
    // 더블클릭의 두 번째 클릭이나 Esc의 keyup이 페이지로 새지 않게 잠깐 더 막는다
    guardTimer = window.setTimeout(release, 300);
  };

  function onBlocked(event: Event) {
    // Tab으로 포커스를 옮겨 고르는 것과 새로고침 같은 앱 단축키는 그대로 둔다
    if (event instanceof KeyboardEvent && (event.key === "Tab" || ((event.metaKey || event.ctrlKey) && event.key !== "Enter"))) return;
    if (event.cancelable) event.preventDefault();
    event.stopImmediatePropagation();
    if (!selecting) return;
    if (event.type === "keydown" && (event as KeyboardEvent).key === "Escape") {
      finish(null);
    } else if (event.type === "click" && (event as MouseEvent).detail > 0) {
      const { clientX: x, clientY: y } = event as MouseEvent;
      const element = elementAt({ x, y });
      if (element) finish(describe(element));
    }
  }

  // ── 사용된 곳 강조 ──────────────────────────────────
  let scanned: { id: number; items: { element: Element; hops: { owner: object; stack: number }[] }[] } | null = null;
  let scanCount = 0;

  const clear = () => {
    for (const { box } of highlights) box.remove();
    highlights = [];
    scanned = null;
    if (!selecting && !guardTimer) host.remove();
  };

  const api: PageApi = {
    start(id) {
      release();
      finished = null;
      selecting = { id };
      attach();
      setStyle(host, { "pointer-events": "auto", cursor: "crosshair" });
      for (const type of BLOCKED) window.addEventListener(type, onBlocked, { capture: true, passive: false });
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("wheel", onWheel, { capture: true, passive: false });
      redraw();
    },
    poll(id) {
      if (selecting?.id === id) return { status: "waiting" };
      if (finished?.id !== id) return { status: "missing" };
      return finished.picked ? { status: "picked", picked: finished.picked } : { status: "cancelled" };
    },
    cancel(id) {
      if (!id || selecting?.id === id) finish(null);
    },
    identify(point) {
      const element = elementAt(point);
      return element ? describe(element) : null;
    },
    scan() {
      flushWaiting();
      const ids = new Map<string, number>();
      const items: NonNullable<typeof scanned>["items"] = [];
      for (const element of document.querySelectorAll("body *")) {
        const hops = hopsOf(element).map(({ owner, stack }) => {
          if (!ids.has(stack)) ids.set(stack, ids.size);
          return { owner, stack: ids.get(stack)! };
        });
        if (hops.length > 0) items.push({ element, hops });
      }
      scanned = { id: ++scanCount, items };
      return { scanId: scanCount, stacks: [...ids.keys()] };
    },
    show(scanId, stackIds) {
      if (scanned?.id !== scanId) return 0;
      const wanted = new Set(stackIds);
      const ownersOf = new Map(scanned.items.map((item) => [
        item.element,
        new Set(item.hops.filter((hop) => wanted.has(hop.stack)).map((hop) => hop.owner)),
      ]));
      clear();
      for (const [element, owners] of ownersOf) {
        const parent = parentWithFiber(element);
        const outer = parent ? ownersOf.get(parent) : undefined;
        // 같은 컴포넌트가 그린 요소 가운데 가장 바깥쪽만 표시한다
        if (![...owners].some((owner) => !outer?.has(owner))) continue;
        const box = document.createElement("div");
        box.setAttribute("data-part", "highlight");
        setStyle(box, { ...boxStyle, border: "2px dashed #ff9f0a", background: "rgb(255 159 10 / 0.14)", "border-radius": "3px" });
        layer.append(box);
        highlights.push({ element, box });
      }
      cancelAnimationFrame(frame);
      draw();
      return highlights.length;
    },
    clear,
    ready: () => refreshed,
    async chunkLines(requests) {
      const texts = new Map<string, Promise<string[] | null>>();
      const load = (url: string) => {
        if (!texts.has(url)) {
          texts.set(url, (async () => {
            if (new URL(url, location.href).origin !== location.origin) return null;
            const response = await fetch(url, { cache: "only-if-cached", mode: "same-origin" });
            return response.ok ? (await response.text()).split("\n") : null;
          })().catch(() => null));
        }
        return texts.get(url)!;
      };
      return Promise.all(requests.map(async ({ url, line }) => {
        const lines = await load(url);
        const text = lines?.[line - 1];
        if (!lines || text === undefined) return null;
        for (let index = line - 1; index >= 0; index--) {
          const module = /^"((?:[^"\\]|\\.)+)", \(\(/.exec(lines[index]!)?.[1];
          if (module) return { text, module, offset: line - 1 - index };
        }
        return { text, module: null, offset: line - 1 };
      }));
    },
  };

  define(win, globalName, { value: api, configurable: true });
}
