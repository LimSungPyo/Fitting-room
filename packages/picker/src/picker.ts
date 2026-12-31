import { randomUUID } from "node:crypto";
import type { PickedElement } from "@fitting-room/contract";
import { lightnessOf } from "@fitting-room/contract";
import { classify } from "./kind";
import { installPage, PAGE_GLOBAL, type PageApi } from "./page";
import { createResolver, type StackResult } from "./resolver";
import type { Measured, Picker, PickerOptions, PollResult, RawMeasure, RawPick, Spot } from "./types";
import { resolveVue, VUE_PREFIX } from "./vue";

const POLL_MS = 60;
const RELOAD_LIMIT_MS = 15_000;

// esbuild의 keepNames가 함수 안에 넣는 __name 호출이 페이지에는 없다
const INSTALL = `(() => { const __name = (value) => value; (${installPage.toString()})(${JSON.stringify(PAGE_GLOBAL)}); })()`;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const toMeasured = ({ shape, backdrop, borderStyle, height, radius, rgb }: RawMeasure): Measured => ({
  shape,
  backdrop,
  borderStyle,
  look: { radius: Math.round(Math.min(radius, height / 2)), height: Math.round(height), fontWeight: shape.fontWeight, lightness: lightnessOf(rgb) },
});

export function createPicker({ evaluate, url, pathMappings, readSource }: PickerOptions): Picker {
  async function call<Name extends keyof PageApi>(
    name: Name,
    ...args: Parameters<PageApi[Name]>
  ): Promise<Awaited<ReturnType<PageApi[Name]>>> {
    const code = `(() => { ${INSTALL}; return window.${PAGE_GLOBAL}.${name}(...${JSON.stringify(args)}); })()`;
    return (await evaluate(code)) as Awaited<ReturnType<PageApi[Name]>>;
  }

  const resolveReact = createResolver({
    url,
    pathMappings,
    readChunkLines: (requests) => call("chunkLines", requests).catch(() => []),
  });

  async function resolveStacks(stacks: string[]): Promise<StackResult[]> {
    const isVue = (stack: string) => stack.startsWith(VUE_PREFIX);
    const sources = new Map<string, Promise<string | null>>();
    const read = (file: string) => {
      if (!sources.has(file)) sources.set(file, readSource ? readSource(file) : Promise.resolve(null));
      return sources.get(file)!;
    };
    const react = stacks.filter((stack) => !isVue(stack));
    const [fromReact, fromVue] = await Promise.all([
      react.length > 0 ? resolveReact(react) : [],
      Promise.all(stacks.filter(isVue).map((stack) => resolveVue(stack, pathMappings, read))),
    ]);
    return stacks.map((stack) => (isVue(stack) ? fromVue : fromReact).shift()!);
  }

  let spot: Spot | null = null;

  async function toPicked(raw: RawPick): Promise<PickedElement> {
    spot = raw.spot;
    const results = await resolveStacks(raw.hops.map((hop) => hop.stack));
    const chain = raw.hops.flatMap(({ name }, index) => {
      const result = results[index]!;
      if (result.type === "library") return [];
      return [{ name, location: result.type === "found" ? result.location : null }];
    });
    return {
      tag: raw.tag,
      text: raw.text,
      className: raw.className,
      rect: raw.rect,
      ...toMeasured(raw.measure),
      ...classify(raw),
      chain: chain.length > 0 ? chain : [{ name: raw.tag, location: null }],
    };
  }

  let current: string | null = null;
  let highlightTurn = 0;

  async function waitForPick(id: string): Promise<RawPick | null> {
    let failingSince: number | null = null;
    while (current === id) {
      let state: PollResult | null = null;
      try {
        state = await call("poll", id);
        // 페이지가 새로 열리면 선택 모드가 사라지므로 다시 켠다
        if (state.status === "missing") {
          await call("ready");
          if (current === id) await call("start", id);
        }
        failingSince = null;
      } catch (error) {
        failingSince ??= Date.now();
        if (Date.now() - failingSince > RELOAD_LIMIT_MS) throw error;
      }
      if (state?.status === "picked") return state.picked;
      if (state?.status === "cancelled") return null;
      await wait(POLL_MS);
    }
    return null;
  }

  const picker: Picker = {
    async install() {
      await evaluate(INSTALL);
    },
    async pick() {
      const id = randomUUID();
      current = id;
      try {
        const raw = await waitForPick(id);
        return raw && (await toPicked(raw));
      } finally {
        if (current === id) current = null;
      }
    },
    async cancel() {
      current = null;
      await call("cancel");
    },
    async highlight(locations) {
      const turn = ++highlightTurn;
      await call("ready");
      const { scanId, stacks } = await call("scan");
      const found = await resolveStacks(stacks);
      if (turn !== highlightTurn) return 0;
      const ids = locations.flatMap((wanted) => {
        const sameLine = found.flatMap((result, id) =>
          result.type === "found" && result.location.file === wanted.file && result.location.line === wanted.line
            ? [{ id, column: result.location.column }]
            : [],
        );
        const exact = sameLine.filter((item) => item.column === wanted.column);
        return (exact.length > 0 ? exact : sameLine).map((item) => item.id);
      });
      return call("show", scanId, ids);
    },
    async clearHighlight() {
      highlightTurn++;
      await call("clear");
    },
    async identify(point) {
      await call("ready");
      const raw = await call("identify", point);
      return raw && toPicked(raw);
    },
    async preview(tweaks) {
      return spot !== null && (await call("preview", spot, tweaks));
    },
    async measure() {
      const raw = spot && (await call("measure", spot));
      return raw && toMeasured(raw);
    },
  };

  // 페이지가 아직 열리지 않았으면 다음 호출에서 넣는다
  picker.install().catch(() => {});
  return picker;
}
