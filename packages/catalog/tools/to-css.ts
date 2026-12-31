import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import postcss, { type Declaration } from "postcss";
import { __unstable__loadDesignSystem as loadDesignSystem } from "tailwindcss";
import type { CssRule } from "../src/css.ts";

const theme = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/index.css"), "utf8");

/** 뒤의 상태는 앞의 상태가 함께 걸린 채로 나타난다 */
const STATES = [
  { state: "", on: [""] },
  { state: ":hover", on: ["", "hover"] },
  { state: ":active", on: ["", "hover", "active"] },
  { state: ":focus-visible", on: ["", "focus-visible"] },
  { state: ":disabled", on: ["", "disabled"] },
];
const REDUCED = "motion-reduce";

type Vars = Map<string, string>;

const round = (value: number, digits = 4) => String(Number(value.toFixed(digits)));

function toHex(L: number, C: number, H: number, alpha = 1): string {
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channels = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => {
    const c = Math.min(1, Math.max(0, v));
    return Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
  });
  return hex([...channels, ...(alpha < 1 ? [Math.round(alpha * 255)] : [])]);
}
const hex = (bytes: number[]) => `#${bytes.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** 짝이 맞는 괄호까지 한 번에 바꾼다. 안쪽부터 푼다 */
function replaceCalls(text: string, name: string, change: (args: string) => string): string {
  for (let at = text.lastIndexOf(`${name}(`); at >= 0; at = text.lastIndexOf(`${name}(`, at - 1)) {
    let depth = 0;
    let end = at + name.length;
    do {
      if (text[end] === "(") depth++;
      if (text[end] === ")") depth--;
      end++;
    } while (depth > 0);
    text = text.slice(0, at) + change(text.slice(at + name.length + 1, end - 1)) + text.slice(end);
    if (at === 0) break;
  }
  return text;
}

function splitComma(text: string): [string, string | undefined] {
  const at = text.indexOf(",");
  return at < 0 ? [text.trim(), undefined] : [text.slice(0, at).trim(), text.slice(at + 1).trim()];
}

function substitute(text: string, vars: Vars, depth = 0): string {
  if (depth > 20) throw new Error(`변수가 끝없이 이어진다: ${text}`);
  const at = text.indexOf("var(");
  if (at < 0) return text;
  let level = 0;
  let end = at + 3;
  do {
    if (text[end] === "(") level++;
    if (text[end] === ")") level--;
    end++;
  } while (level > 0);
  const [name, fallback] = splitComma(text.slice(at + 4, end - 1));
  const value = vars.get(name) ?? fallback;
  if (value === undefined) throw new Error(`값을 알 수 없는 변수: ${name}`);
  return substitute(text.slice(0, at) + value + text.slice(end), vars, depth + 1);
}

function compute(property: string, raw: string, vars: Vars): string {
  let value = substitute(raw, vars);
  value = value.replace(/oklch\(([\d.]+)% ([\d.]+) ([\d.]+|none)\)/g, (_, l, c, h) => toHex(Number(l) / 100, Number(c), h === "none" ? 0 : Number(h)));
  // Less는 "/"를 나눗셈으로 볼 수 있어 색은 모두 16진수로 적는다
  value = value.replace(/rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/g, (_, r, g, b, a) => hex([Number(r), Number(g), Number(b), Math.round(Number(a) * 255)]));
  value = value.replace(/([\d.]+)rem/g, (_, n) => `${round(Number(n) * 16)}px`);
  value = replaceCalls(value, "calc", (args) => {
    if (args.includes("infinity")) return "9999px";
    const sum = /^(-?[\d.]+)px \+ (-?[\d.]+)px$/.exec(args.trim());
    if (sum) return `${round(Number(sum[1]) + Number(sum[2]))}px`;
    const found = /^(-?[\d.]+)(px|em)? ([*/]) (-?[\d.]+)(px)?$/.exec(args.trim());
    if (!found) throw new Error(`계산할 수 없는 식: ${args}`);
    const [, left, unit = "", operator, right, tail = ""] = found;
    return round(operator === "*" ? Number(left) * Number(right) : Number(left) / Number(right)) + (unit || tail);
  });
  value = replaceCalls(value, "color-mix", (args) => {
    const found = /^in oklab,\s*(#[0-9a-f]{3,8})\s+([\d.]+)%,\s*transparent$/i.exec(args.trim());
    if (!found) throw new Error(`섞을 수 없는 색: ${args}`);
    let digits = found[1]!.slice(1);
    if (digits.length < 6) digits = [...digits].map((c) => c + c).join("");
    const alpha = digits.length === 8 ? Number.parseInt(digits.slice(6), 16) / 255 : 1;
    const rgb = [0, 2, 4].map((i) => Number.parseInt(digits.slice(i, i + 2), 16));
    const mixed = (alpha * Number(found[2])) / 100;
    return hex(mixed >= 1 ? rgb : [...rgb, Math.round(mixed * 255)]);
  });
  if (property === "transition-property") value = value.split(/,\s*/).filter((name) => !name.startsWith("--")).join(", ");
  if (/var\(|oklch|color-mix/.test(value)) throw new Error(`다 풀지 못한 값: ${property}: ${value}`);
  // 아무것도 그리지 않는 그림자 층은 뺀다
  if (property === "box-shadow") value = value.split(/,\s*(?![^(]*\))/).filter((layer) => layer !== "0 0 #0000").join(", ") || "none";
  return value.replace(/\s+/g, " ").trim();
}

/** Tailwind 클래스로 적은 모양을, Tailwind가 없는 프로젝트에서도 똑같이 보이는 일반 CSS로 바꾼다 */
export async function toCss(className: string): Promise<CssRule[]> {
  const system = await loadDesignSystem(theme);
  const vars: Vars = new Map();
  postcss.parse(theme).walkDecls(/^--/, (decl) => void vars.set(decl.prop, decl.value.replace(/\s+/g, " ")));
  const groups = new Map<string, Declaration[]>();
  const tokens = className.split(" ");
  const ordered = system.getClassOrder(tokens).toSorted((a, b) => Number((a[1] ?? 0n) - (b[1] ?? 0n))).map(([token]) => token);
  for (const [index, css] of system.candidatesToCss(ordered).entries()) {
    if (!css) throw new Error(`Tailwind 클래스가 아니다: ${ordered[index]}`);
    const root = postcss.parse(css);
    root.walkAtRules("property", (rule) => {
      rule.walkDecls("initial-value", (decl) => void vars.set(rule.params, decl.value));
      rule.remove();
    });
    // 새 문법을 쓸 수 있을 때만 거는 값은 버리고, 어디서나 되는 값을 쓴다
    root.walkAtRules("supports", (rule) => void rule.remove());
    // 토큰의 대괄호 안에도 콜론이 있을 수 있어 앞에서부터 아는 상태만 뗀다
    const modifiers: string[] = [];
    for (let rest = ordered[index]!, m; (m = /^(hover|active|focus-visible|disabled|motion-reduce):/.exec(rest)); rest = rest.slice(m[0].length)) modifiers.push(m[1]!);
    const key = modifiers.toSorted((a, b) => Number(b === REDUCED) - Number(a === REDUCED)).join(":");
    root.walkDecls((decl) => void groups.set(key, [...(groups.get(key) ?? []), decl]));
  }

  const known = new Set<string>();
  function resolve(keys: string[]): Map<string, string> {
    const local = new Map(vars);
    const props = new Map<string, string>();
    for (const key of keys) {
      if (groups.has(key)) known.add(key);
      for (const { prop, value } of groups.get(key) ?? []) (prop.startsWith("--") ? local : props).set(prop, value);
    }
    return new Map([...props].map(([prop, value]) => [prop, compute(prop, value, local)]));
  }

  const rules: CssRule[] = [];
  const add = (state: string, motion: boolean, now: Map<string, string>, before: Map<string, string>) => {
    const css = Object.fromEntries([...now].filter(([prop, value]) => before.get(prop) !== value));
    if (Object.keys(css).length > 0) rules.push({ state, ...(motion ? { reducedMotion: true } : {}), css });
  };
  for (const { state, on } of STATES) add(state, false, resolve(on), resolve(on.slice(0, -1)));
  for (const { state, on } of STATES) {
    const reduced = on.map((key) => (key ? `${REDUCED}:${key}` : REDUCED));
    add(state, true, resolve([...on, ...reduced]), resolve([...on, ...reduced.slice(0, -1)]));
  }
  const missed = [...groups.keys()].filter((key) => !known.has(key));
  if (missed.length > 0) throw new Error(`옮길 수 없는 상태: ${missed.join(", ")}`);
  return rules;
}
