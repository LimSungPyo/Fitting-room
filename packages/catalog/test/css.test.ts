import { describe, expect, it } from "vitest";
import generated from "../src/css.generated.json" with { type: "json" };
import { cssText, parseStyleClass, styleClass, styles } from "../src/index";
import { toCss } from "../tools/to-css";

describe("일반 CSS", () => {
  it.each(styles)("$id: 저장해 둔 것이 지금 Tailwind 클래스와 같다(다르면 build:css)", async ({ id, className }) => {
    expect((generated as Record<string, unknown>)[id]).toEqual({ className, rules: await toCss(className) });
  });

  it.each(styles)("$id: 변수나 Tailwind 문법이 남지 않고, 모든 상태가 있다", ({ id }) => {
    const css = cssText(id);
    expect(css).not.toMatch(/var\(|--tw|oklch|color-mix|theme\(|undefined/);
    for (const state of [":hover", ":active", ":focus-visible", ":disabled"]) expect(css).toContain(state);
    // Sass와 Less 파일에도 넣으므로 나눗셈으로 읽힐 빗금이 없어야 한다
    expect(css.replace(/\/\*.*?\*\//g, "")).not.toContain("/");
  });

  it("클래스 이름에서 범위와 크기 유지를 다시 읽는다", () => {
    for (const reach of ["all", "kind", "this"] as const) {
      for (const fit of [true, false]) expect(parseStyleClass(styleClass("neon", { reach, fit }))).toEqual({ id: "neon", reach, fit });
    }
    expect(parseStyleClass("fr-only")).toBeNull();
    expect(cssText("neon", { fit: true })).not.toMatch(/padding|height|font-size/);
  });
});
