import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { styles } from "@fitting-room/catalog";
import { __unstable__loadDesignSystem as loadDesignSystem } from "tailwindcss";
import { beforeAll, describe, expect, it } from "vitest";
import { parseToken } from "../src/classes";
import { createEditor } from "../src/index";
import { sorted, Workspace } from "./helpers";

let toCss: (tokens: string[]) => (string | null)[];
beforeAll(async () => {
  const css = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/index.css"), "utf8");
  const system = await loadDesignSystem(css);
  toCss = (tokens) => system.candidatesToCss(tokens);
});

/** 같은 상태에서 같은 속성에 다른 값을 주는 클래스 쌍. 이런 쌍은 CSS 생성 순서가 승자를 정한다 */
function conflicts(classes: string[]): string[] {
  const seen = new Map<string, { token: string; value: string }>();
  const found: string[] = [];
  for (const [index, css] of toCss(classes).entries()) {
    const token = classes[index]!;
    expect(css, `${token}은 Tailwind 클래스가 아니다`).not.toBeNull();
    const state = parseToken(token).modifiers.join(":");
    const own = new Map([...css!.replace(/@property[^{]*\{[^}]*\}/g, "").matchAll(/([\w-]+):\s*([^;{}]+);/g)].map((m) => [m[1]!, m[2]!]));
    for (const [property, value] of own) {
      // var(--tw-duration, 기본값)처럼 다른 클래스의 값을 받아 쓰는 속성은 다투는 것이 아니다
      if (value.startsWith("var(--tw-")) continue;
      const previous = seen.get(`${state}|${property}`);
      if (previous && previous.value !== value) found.push(`${previous.token} ↔ ${token} (${property})`);
      seen.set(`${state}|${property}`, { token, value });
    }
  }
  return found;
}

describe("실제 Tailwind가 만든 CSS로 확인한 충돌", () => {
  it("BASE에 스타일을 그냥 덧붙이면 충돌한다(검사기가 잡아내는지 확인)", () => {
    const shop = new Workspace("sample");
    const naive = sorted(`${shop.run("src/ui/button.tsx").buttonClassName("secondary")} ${styles.find((s) => s.id === "brutal")!.className}`);
    expect(conflicts(naive).join("\n")).toMatch(/border-radius/);
  });

  it.each(styles.map((s) => s.id))("%s는 세 범위 어디에 적용해도 충돌이 없다", async (id) => {
    for (const scope of ["instance", "variant", "all"] as const) {
      const shop = new Workspace("sample");
      const picked = shop.pick(["src/ui/button.tsx", "<button type={type}"], ["app/page.tsx", `<Button variant="secondary"`]);
      await createEditor().apply(shop.dir, picked, id, scope);
      const classes = shop.run("src/ui/button.tsx").buttonClassName(scope === "instance" ? id : "secondary");
      expect(conflicts(sorted(classes)), scope).toEqual([]);
    }
  });
});
