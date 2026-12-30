import { styles } from "@fitting-room/catalog";
import { expect, it } from "vitest";
import { COMPARISONS, filterStyles, NO_FILTER } from "../../src/shared/style-filter";

const now = { radius: 8, height: 40, fontWeight: 500, lightness: 0.6 };

it("조건이 없으면 모두 순서대로 보여 준다", () => {
  expect(filterStyles(styles, NO_FILTER, now)).toEqual(styles);
});

it("견주는 조건은 지금보다 확실히 다른 것만, 가까운 것부터 준다", () => {
  const radii = filterStyles(styles, { ...NO_FILTER, comparisons: ["rounder"] }, now).map((style) => style.traits!.radius);
  expect(radii.length).toBeGreaterThan(10);
  expect(Math.min(...radii)).toBeGreaterThan(9);
  expect(radii).toEqual(radii.toSorted((a, b) => a - b));
  for (const comparison of COMPARISONS) expect(filterStyles(styles, { ...NO_FILTER, comparisons: [comparison] }, now).length, comparison).toBeGreaterThan(3);
});

it("묶음 안에서는 하나라도, 묶음끼리는 모두 맞아야 한다", () => {
  const found = filterStyles(styles, { ...NO_FILTER, hues: ["blue", "green"], shapes: ["outline"] }, now);
  expect(found.length).toBeGreaterThan(1);
  expect(found.every(({ traits }) => traits!.look === "outline" && ["blue", "green"].includes(traits!.hue))).toBe(true);
});

it("이름, 설명, 분류의 낱말을 모두 담은 것을 찾는다", () => {
  const found = filterStyles(styles, { ...NO_FILTER, text: " 네온  알약형 " }, now);
  expect(found.map((style) => style.id)).toEqual(["neonpink"]);
});
