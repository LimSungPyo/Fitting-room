import type { CssRule } from "@fitting-room/catalog";
import { ACTIVE_SHADE, FULL_RADIUS, HOVER_SHADE, shade, TWEAK_PROPS, type TweakProp, type Tweaks } from "@fitting-room/contract";
import { fixedSizeTokens, parseToken, unique } from "./classes";
import { Refusal } from "./errors";
import type { Project } from "./project";

export const SIZED = "크기(size) 구분이 있는 버튼이라 ‘이 버튼만’에서 조절할 수 있습니다.";
export const SQUARE = "가로세로 크기가 정해진 버튼이라 여백을 조절할 수 없습니다.";
const CONDITIONAL = "상태나 조건에 따라 바뀌는 값이라 안전하게 조절할 수 없습니다.";

const isBox = (prop: TweakProp) => prop === "paddingX" || prop === "paddingY" || prop === "fontSize";
export const isPadding = (prop: TweakProp) => prop === "paddingX" || prop === "paddingY";
export const propsOf = (tweaks: Tweaks) => TWEAK_PROPS.filter((prop) => tweaks[prop] !== undefined);

const SAMPLE = { paddingX: 13, paddingY: 7, fontSize: 13, fontWeight: 600, borderWidth: 3, radius: 5, borderColor: "#123456", background: "#234567", color: "#345678" };

/** 값마다 한 번씩 고쳐 보고 안 되는 것의 이유를 모은다 */
export function lockedProps(attempt: (tweaks: Tweaks) => unknown): Partial<Record<TweakProp, string>> {
  const locked: Partial<Record<TweakProp, string>> = {};
  for (const prop of TWEAK_PROPS) {
    try {
      attempt({ [prop]: SAMPLE[prop] });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      locked[prop] = error.message;
    }
  }
  return locked;
}

// ── Tailwind 클래스 ──────────────────────────────────
const TEXT_SIZE = /^text-(xs|sm|base|lg|\d?xl|\[(?!#|rgb|hsl|hwb|lab|lch|okl|color|var).+\])(\/.+)?$/;
const NOT_COLOR = /^text-(left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|shadow(-.*)?)$/;
const BORDER_WIDTH = /^border(-[xytrblse])?(-(\d+|\[[\d.]+(px|rem|em)\]))?$/;
const BORDER_OTHER = /^border-(solid|dashed|dotted|double|hidden|none|collapse|separate|spacing-.*)$/;
const BG_PLACE = /^bg-(clip|origin|blend|repeat|no-repeat|cover|contain|auto|center|top|bottom|left|right|fixed|local|scroll|size|position)(-|$)/;

const TOUCHES: Record<TweakProp, (utility: string) => boolean> = {
  paddingX: (u) => /^p[xlrse]?-/.test(u),
  paddingY: (u) => /^(p[ytb]?|h|min-h|max-h)-/.test(u),
  fontSize: (u) => TEXT_SIZE.test(u),
  fontWeight: (u) => /^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\d+|\[\d+\])$/.test(u),
  borderWidth: (u) => BORDER_WIDTH.test(u),
  radius: (u) => /^rounded(-|$)/.test(u),
  borderColor: (u) => /^border-/.test(u) && !BORDER_WIDTH.test(u) && !BORDER_OTHER.test(u),
  background: (u) => (/^bg-/.test(u) && !BG_PLACE.test(u)) || /^(from|via|to)-/.test(u),
  color: (u) => /^text-/.test(u) && !TEXT_SIZE.test(u) && !NOT_COLOR.test(u),
};
/** 자식이나 aria·data 상태에 거는 것과 끈 상태의 모양은 그대로 둔다 */
const REPLACEABLE = /^(hover|active|focus|focus-visible|focus-within|dark|sm|md|lg|xl|2xl|max-.*|min-\[.*|group-hover|group-active)$/;

const touches = (prop: TweakProp, token: string): boolean => {
  const { modifiers, utility } = parseToken(token);
  return modifiers.every((m) => REPLACEABLE.test(m)) && TOUCHES[prop](utility);
};

export interface Scale {
  spacing: boolean;
  text: boolean;
  radius: boolean;
}
const scales = new WeakMap<Project, Scale>();

/** Tailwind의 기본 단계를 그대로 쓰는지. 프로젝트가 바꿨으면 px-6이 24px이 아닐 수 있다 */
function scaleOf(project: Project): Scale {
  let scale = scales.get(project);
  if (!scale) {
    const text = project.names().filter((name) => /\.css$|(^|\/)tailwind\.config\.\w+$/.test(name)).map((name) => project.text(name) ?? "").join("\n");
    const root = /(^|[\s,}])(html|:root)[^{}]*\{[^}]*font-size\s*:/.test(text);
    scale = {
      spacing: !root && !/--spacing|\bspacing\s*:/.test(text),
      text: !root && !/--text-(xs|sm|base|lg|\d?xl)|\bfontSize\s*:/.test(text),
      radius: !root && !/--radius|\bborderRadius\s*:/.test(text),
    };
    scales.set(project, scale);
  }
  return scale;
}

const STEPS = new Set([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16]);
const TEXT: Record<number, string> = { 12: "xs", 14: "sm", 16: "base", 18: "lg", 20: "xl", 24: "2xl" };
// 2px과 4px은 Tailwind 3과 4에서 이름이 서로 다르다
const RADIUS: Record<number, string> = { 6: "md", 8: "lg", 12: "xl", 16: "2xl", 24: "3xl" };
const WEIGHT = ["thin", "extralight", "light", "normal", "medium", "semibold", "bold", "extrabold", "black"];

function utilityFor(prop: TweakProp, tweaks: Tweaks, scale: Scale): string {
  const value = tweaks[prop]!;
  const spacing = (px: number) => (scale.spacing && STEPS.has(px / 4) ? String(px / 4) : `[${px}px]`);
  switch (prop) {
    case "paddingX":
      return `px-${spacing(value as number)}`;
    case "paddingY":
      return `py-${spacing(value as number)}`;
    case "fontSize":
      return scale.text && TEXT[value as number] ? `text-${TEXT[value as number]}` : `text-[${value}px]/[1.5]`;
    case "fontWeight":
      return `font-${WEIGHT[(value as number) / 100 - 1]}`;
    case "borderWidth":
      return value === 1 ? "border" : [0, 2, 4, 8].includes(value as number) ? `border-${value}` : `border-[${value}px]`;
    case "radius":
      if (value === 0) return "rounded-none";
      if (value === FULL_RADIUS) return "rounded-full";
      return scale.radius && RADIUS[value as number] ? `rounded-${RADIUS[value as number]}` : `rounded-[${value}px]`;
    case "borderColor":
      return `border-[${value}]`;
    case "background":
      return `bg-[${value}]`;
    case "color":
      return `text-[${value}]`;
  }
}

/** 조절한 속성을 정하던 클래스만 갈아 끼운다. others는 이 문자열 밖에서 함께 붙는 클래스다 */
export function retouch(project: Project, tokens: string[], tweaks: Tweaks, others: string[], single: boolean): string[] {
  let result = tokens;
  for (const prop of propsOf(tweaks)) {
    if (isPadding(prop) && fixedSizeTokens([...tokens, ...others]).length > 0) throw new Refusal(SQUARE);
    const rivals = others.filter((token) => touches(prop, token));
    if (rivals.length > 0 && !isBox(prop)) throw new Refusal(CONDITIONAL);
    if (rivals.length > 0 && !single) throw new Refusal(SIZED);
    // 크기 구분이 준 클래스와 함께 붙으므로 순서와 상관없이 이겨야 한다
    const mark = rivals.length > 0 ? "!" : "";
    const old = result.filter((token) => touches(prop, token));
    const added = [mark + utilityFor(prop, tweaks, scaleOf(project))];
    if (prop === "paddingY") {
      if (rivals.some((t) => /^h-/.test(parseToken(t).utility))) added.push("!h-auto");
      if (rivals.some((t) => /^min-h-/.test(parseToken(t).utility))) added.push("!min-h-0");
    }
    if (prop === "background") {
      if (old.some((t) => t.startsWith("hover:"))) added.push(`hover:bg-[${shade(tweaks.background!, HOVER_SHADE)}]`);
      if (old.some((t) => t.startsWith("active:"))) added.push(`active:bg-[${shade(tweaks.background!, ACTIVE_SHADE)}]`);
    }
    // 바탕이 바뀌면 그 바탕에 맞춰 뒤집던 글자색은 맞지 않는다. 글자색만 바꿀 때는 뒤집는 짝을 그대로 둔다
    const flips = (token: string) => /^(hover|active):/.test(token) && touches("color", token);
    const paired = (token: string) => result.some((t) => t.startsWith(token.slice(0, token.indexOf(":") + 1)) && touches("background", t));
    const next = result.flatMap((token): string[] => {
      if (prop === "background" && flips(token)) return [];
      if (prop === "color" && flips(token) && paired(token)) return [token];
      if (!old.includes(token)) return [token];
      // p-4 하나가 가로와 세로를 함께 정하면 조절하지 않은 쪽은 남긴다
      const both = isPadding(prop) && /^((?:.*:)?!?)p-(.+)$/.exec(token);
      return both ? [`${both[1]}${prop === "paddingX" ? "py" : "px"}-${both[2]}`] : [];
    });
    result = unique([...next, ...added]);
  }
  return result;
}

// ── 일반 CSS ─────────────────────────────────────────
const CSS_PROPS: Record<TweakProp, RegExp> = {
  paddingX: /^padding-(inline|left|right)/,
  paddingY: /^(padding-(block|top|bottom).*|height|min-height|max-height)$/,
  fontSize: /^font-size$/,
  fontWeight: /^font-weight$/,
  borderWidth: /^border(-\w+)?-width$/,
  radius: /^border-(\w+-\w+-)?radius$/,
  borderColor: /^border(-\w+)?-color$/,
  background: /^background(-color|-image)?$/,
  color: /^color$/,
};

function cssFor(prop: TweakProp, tweaks: Tweaks, base: Record<string, string>): Record<string, string> {
  const px = `${tweaks[prop]}px`;
  const value = String(tweaks[prop]);
  switch (prop) {
    case "paddingX":
      return { "padding-inline": px };
    case "paddingY":
      return { height: "auto", "min-height": "0", "padding-block": px };
    case "fontSize":
      return { "font-size": px };
    case "fontWeight":
      return { "font-weight": value };
    case "borderWidth":
      return { ...(base["border-style"] || base["border"] ? {} : { "border-style": "solid" }), "border-width": px };
    case "radius":
      return { "border-radius": px };
    case "borderColor":
      return { "border-color": value };
    case "background":
      return { "background-color": value, "background-image": "none" };
    case "color":
      return { color: value };
  }
}

const ORDER = ["", ":hover", ":active", ":focus-visible", ":disabled"];

/** 앱이 적은 규칙에 조절한 값을 덮어쓴다. 규칙이 없으면 조절한 값만 담는다 */
export function retuneRules(rules: CssRule[], tweaks: Tweaks, borderStyle: string | null): CssRule[] {
  let next = rules.map((rule) => ({ ...rule, css: { ...rule.css } }));
  const ruleOf = (state: string) => {
    let rule = next.find((r) => r.state === state && !r.reducedMotion);
    if (!rule) next.push((rule = { state, css: {} }));
    return rule;
  };
  for (const prop of propsOf(tweaks)) {
    for (const rule of next) {
      if (rule.state === ":disabled") continue;
      const flipped = prop === "color" && /^:(hover|active)$/.test(rule.state) && Object.keys(rule.css).some((key) => CSS_PROPS.background.test(key));
      const gone = (key: string) => (CSS_PROPS[prop].test(key) && !flipped) || (prop === "background" && rule.state !== "" && key === "color");
      rule.css = Object.fromEntries(Object.entries(rule.css).filter(([key]) => !gone(key)));
    }
    const base = ruleOf("");
    Object.assign(base.css, cssFor(prop, tweaks, borderStyle ? { "border-style": borderStyle, ...base.css } : base.css));
    if (prop === "background") {
      ruleOf(":hover").css["background-color"] = shade(tweaks.background!, HOVER_SHADE);
      ruleOf(":active").css["background-color"] = shade(tweaks.background!, ACTIVE_SHADE);
    }
  }
  next = next.filter(({ css }) => Object.keys(css).length > 0);
  return next.toSorted((a, b) => Number(!!a.reducedMotion) - Number(!!b.reducedMotion) || ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
}
