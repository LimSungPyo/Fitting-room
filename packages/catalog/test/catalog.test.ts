import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { twMerge } from "tailwind-merge";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import { getStyle, styles } from "../src/index";

const theme = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/index.css"), "utf8");
const LAYOUT =
  /^-?(m[trblxyse]?-|w-|min-w-|max-w-|size-|flex|inline|block$|hidden$|grid|gap-|space-|basis-|grow|shrink|self-|justify-|items-|place-|order-|col-|row-|absolute$|relative$|fixed$|sticky$|static$|inset-[\dxy]|top-|right-|bottom-|left-|z-|float-)/;

type Rgb = [number, number, number];
const WHITE: Rgb = [1, 1, 1];
const BLACK: Rgb = [0, 0, 0];

function themeColor(name: string): Rgb {
  if (name === "white") return WHITE;
  if (name === "black") return BLACK;
  const digits = /^\[?#([0-9a-f]{6})\]?$/.exec(name)?.[1];
  if (digits) return digits.match(/../g)!.map((part) => Number.parseInt(part, 16) / 255) as Rgb;
  const found = theme.match(new RegExp(`--color-${name}: oklch\\(([\\d.]+)% ([\\d.]+) ([\\d.]+|none)\\)`));
  if (!found) throw new Error(`테마에 없는 색: ${name}`);
  const L = Number(found[1]) / 100;
  const hue = ((found[3] === "none" ? 0 : Number(found[3])) * Math.PI) / 180;
  const a = Number(found[2]) * Math.cos(hue);
  const b = Number(found[2]) * Math.sin(hue);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map((v) => {
    const c = Math.min(1, Math.max(0, v));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  }) as Rgb;
}

function contrast(x: Rgb, y: Rgb): number {
  const luminance = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [low, high] = [luminance(x), luminance(y)].sort((p, q) => p - q) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** 한 상태에서 글자가 놓일 수 있는 모든 바탕색과의 대비 중 가장 낮은 값 */
function worstContrast(className: string, state: "" | "hover:" | "active:"): number {
  const tokens = className.split(" ");
  // active 중에는 hover도 함께 걸려 있다
  const states = state === "active:" ? ["", "hover:", "active:"] : state ? ["", state] : [""];
  const pick = (pattern: RegExp) =>
    states
      .flatMap((prefix) => tokens.filter((t) => t.startsWith(prefix)).map((t) => t.slice(prefix.length)))
      .filter((t) => pattern.test(t))
      .at(-1);
  const color = "(?:white|black|transparent|[a-z]+-\\d+|\\[#[0-9a-f]{6}\\])(?:\\/\\d+)?$";
  const text = themeColor(pick(new RegExp(`^text-${color}`))!.slice("text-".length));
  const gradient = pick(/^bg-\[linear-gradient/)?.match(/#[0-9a-f]{6}/g) ?? [];
  const surfaces = [...gradient, ...["bg", "from", "to"].flatMap((p) => pick(new RegExp(`^${p}-${color}`))?.slice(p.length + 1) ?? [])];
  const results = surfaces.flatMap((surface) => {
    if (surface === "transparent") return [contrast(text, WHITE)];
    const [name, alpha] = surface.split("/") as [string, string?];
    if (!alpha) return [contrast(text, themeColor(name))];
    const ratio = Number(alpha) / 100;
    return [WHITE, BLACK].map((backdrop) =>
      contrast(text, themeColor(name).map((c, i) => c * ratio + backdrop[i]! * (1 - ratio)) as Rgb),
    );
  });
  if (results.length === 0) throw new Error("바탕색을 찾지 못했습니다");
  return Math.min(...results);
}

describe("스타일 모음", () => {
  it("버튼 스타일이 100개 넘게 있고 id와 모양이 겹치지 않는다", () => {
    expect(styles.length).toBeGreaterThan(100);
    expect(new Set(styles.map((s) => s.id)).size).toBe(styles.length);
    expect(new Set(styles.map((s) => s.className)).size).toBe(styles.length);
    expect(new Set(styles.map((s) => s.name)).size).toBe(styles.length);
    // 클래스 이름 끝의 -kind, -this, -fit과 헷갈리지 않게 한 낱말로만 짓는다
    expect(styles.filter((s) => !/^[a-z0-9]+$/.test(s.id))).toEqual([]);
    expect(styles.every((s) => s.kind === "button")).toBe(true);
  });

  it("id로 찾고, 없는 id에는 undefined를 돌려준다", () => {
    for (const style of styles) expect(getStyle(style.id)).toBe(style);
    expect(getStyle("없는-스타일")).toBeUndefined();
  });

  it("가져온 것은 출처와 라이선스를 밝히고 고지 문서에 담는다", () => {
    const notices = readFileSync(new URL("../THIRD-PARTY-NOTICES.md", import.meta.url), "utf8");
    for (const { source } of styles) {
      if (source.origin === "adapted") expect(notices).toContain(source.url.split("/").slice(0, 5).join("/"));
    }
  });

  describe.each(styles)("$id", ({ className }) => {
    const tokens = className.split(" ");

    it("배치 클래스가 없다", () => {
      expect(tokens.filter((t) => LAYOUT.test(t.split(":").at(-1)!))).toEqual([]);
    });

    it("hover·active·focus-visible·disabled·motion-reduce를 모두 챙긴다", () => {
      for (const state of ["hover:", "active:", "focus-visible:", "disabled:", "motion-reduce:"]) {
        expect(tokens.some((t) => t.startsWith(state)), state).toBe(true);
      }
    });

    it("중복되거나 서로 충돌하는 클래스가 없다", () => {
      expect(new Set(tokens).size).toBe(tokens.length);
      expect(twMerge(className)).toBe(className);
    });

    it("추가 설정 없는 Tailwind 4가 모든 클래스를 만들어 낸다", async () => {
      const empty = (await compile(theme)).build([]);
      for (const token of tokens) {
        expect((await compile(theme)).build([token]).length, token).toBeGreaterThan(empty.length);
      }
    });

    it("기본·hover·active에서 글자 대비가 4.5:1 이상이다", () => {
      for (const state of ["", "hover:", "active:"] as const) {
        expect(worstContrast(className, state), state || "기본").toBeGreaterThanOrEqual(4.5);
      }
    });
  });
});
