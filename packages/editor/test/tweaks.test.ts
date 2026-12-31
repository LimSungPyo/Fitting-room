import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { printRules, readRules, styles, fullRules } from "@fitting-room/catalog";
import { FULL_RADIUS, type PickedElement, type Tweaks } from "@fitting-room/contract";
import { __unstable__loadDesignSystem as loadDesignSystem } from "tailwindcss";
import { beforeAll, describe, expect, it } from "vitest";
import { parseToken } from "../src/classes";
import { createEditor } from "../src/index";
import { changedLines, sorted, Workspace } from "./helpers";

const BUTTON = "src/ui/button.tsx";
const PAGE = "app/page.tsx";
const wide = { rect: { x: 0, y: 0, width: 90, height: 36 }, text: "버튼" };

let toCss: (tokens: string[]) => (string | null)[];
beforeAll(async () => {
  const css = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/index.css"), "utf8");
  const system = await loadDesignSystem(css);
  toCss = (tokens) => system.candidatesToCss(tokens);
});

function sample() {
  const shop = new Workspace("sample");
  const editor = createEditor();
  const picked = (snippet: string) => shop.pick([BUTTON, "<button type={type}"], [PAGE, snippet]);
  return { shop, editor, picked, secondary: picked(`<Button variant="secondary"`), classOf: (v: string) => shop.run(BUTTON).buttonClassName(v) as string };
}
const ALL: Tweaks = {
  paddingX: 22, paddingY: 8, fontSize: 15, fontWeight: 700, borderWidth: 2, radius: 8,
  borderColor: "#112233", background: "#ffcc00", color: "#101010",
};

describe("Tailwind 버튼 조절", () => {
  it("단계에 맞으면 단계 이름을, 아니면 px 값을 쓰고 나머지 줄은 그대로 둔다", async () => {
    const { shop, editor, secondary, classOf } = sample();
    const before = shop.read(BUTTON);
    await editor.adjust(shop.dir, secondary, { paddingX: 24 }, "all");
    expect(classOf("secondary")).toContain("px-6");
    expect(classOf("secondary")).not.toContain("px-5");
    // 위험 버튼은 원래 여백 그대로
    expect(classOf("danger").split(" ")).toContain("px-5");
    expect(classOf("danger").split(" ")).not.toContain("px-6");
    await editor.adjust(shop.dir, secondary, { paddingX: 22 }, "all");
    expect(classOf("primary")).toContain("px-[22px]");
    expect(classOf("primary")).not.toContain("px-6");
    await editor.undo(shop.dir);
    await editor.undo(shop.dir);
    expect(shop.read(BUTTON)).toBe(before);
  });

  it.each(["instance", "variant", "all"] as const)("%s: 모든 값을 조절해도 같은 속성을 다투는 클래스가 남지 않는다", async (scope) => {
    const { shop, editor, secondary, classOf } = sample();
    const untouched = ["primary", "ghost", "danger"].map((v) => sorted(classOf(v)));
    await editor.adjust(shop.dir, secondary, ALL, scope);
    expect(shop.typeErrors()).toEqual([]);
    const name = scope === "instance" ? "secondaryCustom" : "secondary";
    const tokens = sorted(classOf(name));
    expect(tokens).toEqual(expect.arrayContaining(["px-[22px]", "py-2", "font-bold", "border-2", "rounded-lg", "border-[#112233]", "bg-[#ffcc00]", "text-[#101010]"]));
    const seen = new Map<string, string>();
    for (const [index, css] of toCss(tokens).entries()) {
      expect(css, tokens[index]).not.toBeNull();
      const state = parseToken(tokens[index]!).modifiers.join(":");
      for (const [, property, value] of css!.replace(/@property[^{]*\{[^}]*\}/g, "").matchAll(/([\w-]+):\s*([^;{}]+);/g)) {
        if (value!.startsWith("var(--tw-")) continue;
        const key = `${state}|${property}`;
        expect(seen.get(key) ?? value, `${tokens[index]} ${property}`).toBe(value);
        seen.set(key, value!);
      }
    }
    if (scope !== "all") expect(["primary", "ghost", "danger"].map((v) => sorted(classOf(v)))).toEqual(untouched);
    else expect(sorted(classOf("danger"))).toEqual(untouched[2]);
  });

  it("이 버튼만 거듭 조절하면 종류를 늘리지 않고, 스타일을 누르면 조절한 값이 사라진다", async () => {
    const { shop, editor, picked, secondary, classOf } = sample();
    await editor.adjust(shop.dir, secondary, { radius: FULL_RADIUS }, "instance");
    await editor.adjust(shop.dir, picked(`<Button variant="secondaryCustom"`), { borderWidth: 4 }, "instance");
    expect(shop.read(PAGE)).toContain('variant="secondaryCustom"');
    expect(shop.read(BUTTON)).not.toContain("secondaryCustom2");
    expect(sorted(classOf("secondaryCustom"))).toEqual(expect.arrayContaining(["rounded-full", "border-4", "bg-white"]));
    await editor.apply(shop.dir, picked(`<Button variant="secondaryCustom"`), "neon", "instance");
    expect(shop.read(PAGE)).toContain('variant="neon"');
    expect(classOf("neon")).not.toMatch(/border-4/);
    await editor.adjust(shop.dir, picked(`<Button variant="neon"`), { fontWeight: 900 }, "instance");
    expect(shop.read(PAGE)).toContain('variant="neon"');
    expect(classOf("neon")).toContain("font-black");
  });

  it("공용 버튼이 아닌 버튼과 클래스가 없는 버튼", async () => {
    const shop = new Workspace({ "package.json": '{"dependencies":{"react":"19","tailwindcss":"4"}}', "src/a.tsx": 'export const A = () => <main><button className="p-4 bg-red-500 text-lg hover:bg-red-600">가</button><button>나</button></main>;\n' });
    const editor = createEditor();
    await editor.adjust(shop.dir, shop.pick(["src/a.tsx", "<button className"]), { paddingX: 20, background: "#00aa00" }, "instance");
    expect(shop.read("src/a.tsx")).toContain('className="text-lg py-4 px-5 bg-[#00aa00] hover:bg-[#009600]"');
    await editor.adjust(shop.dir, shop.pick(["src/a.tsx", "<button>나"]), { borderWidth: 1 }, "instance");
    expect(shop.read("src/a.tsx")).toContain('<button className="border">나');
  });

  it("크기 구분이 있으면 이 버튼만 여백을 조절하고, 아이콘 크기에는 여백을 넣지 않는다", async () => {
    const CVA = `import { cva } from "class-variance-authority";
const styles = cva("inline-flex rounded-md", { variants: { variant: { default: "bg-black text-white", outline: "border bg-white" }, size: { default: "h-9 px-4", sm: "h-8 px-3" } }, defaultVariants: { variant: "default", size: "default" } });
export function Button({ variant, size, ...props }: { variant?: "default" | "outline"; size?: "default" | "sm"; children?: React.ReactNode }) {
  return <button className={styles({ variant, size })} {...props} />;
}
`;
    const shop = new Workspace({ "package.json": '{"dependencies":{"react":"19","tailwindcss":"4"}}', "src/button.tsx": CVA, "src/a.tsx": 'import { Button } from "./button";\nexport const A = () => <main><Button variant="outline">가</Button><Button variant="outline">나</Button></main>;\n' });
    const editor = createEditor();
    const picked = shop.pick(["src/button.tsx", "<button className"], ["src/a.tsx", '<Button variant="outline">가']);
    const { scopes } = await editor.analyze(shop.dir, picked);
    expect(scopes.map((s) => Object.keys(s.locked ?? {}))).toEqual([[], ["paddingX", "paddingY"], ["paddingX", "paddingY"]]);
    await editor.adjust(shop.dir, picked, { paddingY: 12 }, "instance");
    expect(shop.read("src/button.tsx")).toMatch(/outlineCustom: "border bg-white !py-3 !h-auto"/);
    await expect(editor.adjust(shop.dir, picked, { paddingX: 12 }, "all")).rejects.toThrow("크기(size)");
  });

  it("같은 값이면 파일도 되돌릴 기록도 남기지 않는다", async () => {
    const { shop, editor, secondary } = sample();
    const { files } = await editor.adjust(shop.dir, secondary, { paddingX: 20 }, "variant");
    expect(files).toEqual([]);
    expect(await editor.edits(shop.dir)).toEqual([]);
  });
});

describe("일반 CSS와 Vue 조절", () => {
  const VIEW = "src/views/BoardView.vue";
  const BASE = "src/components/BaseButton.vue";
  const block = (text: string, name: string) => new RegExp(`/\\* fitting-room ${name}:[\\s\\S]*?/\\* /fitting-room \\*/`).exec(text)?.[0] ?? "";
  function vue() {
    const shop = new Workspace("vue");
    const pick = (...chain: [string, string][]): PickedElement => ({ ...shop.pick(...chain), ...wide });
    return { shop, editor: createEditor(), pick, shared: (snippet: string) => pick([BASE, '<button type="button"'], [VIEW, snippet]) };
  }

  it("모든 스타일의 CSS를 적었다가 다시 읽어도 같다", () => {
    for (const { id } of styles) {
      const rules = fullRules(id).filter(({ css }) => Object.keys(css).length > 0);
      const byKind = [...rules.filter((r) => !r.reducedMotion), ...rules.filter((r) => r.reducedMotion)];
      expect(readRules(printRules("fr-x", "this", rules)).map((r) => ({ reducedMotion: undefined, ...r })), id).toEqual(byKind.map((r) => ({ reducedMotion: undefined, ...r })));
    }
  });

  it("원래 버튼에는 조절한 값만 적고, 이어서 조절하면 합친다", async () => {
    const { shop, editor, pick } = vue();
    const before = shop.read(VIEW);
    const picked = pick([VIEW, '<button class="board-button">새로']);
    await editor.adjust(shop.dir, picked, { borderWidth: 3 }, "instance");
    expect(changedLines(before, shop.read(VIEW)).removed).toHaveLength(1);
    expect(block(shop.read(VIEW), "fr-tuned1")).toContain("  border-style: solid;\n  border-width: 3px;\n}\n");
    await editor.adjust(shop.dir, picked, { paddingX: 30 }, "instance");
    const after = shop.read(VIEW);
    expect(after).toContain('class="board-button fr-tuned2"');
    expect(after).not.toContain("fr-tuned1");
    expect(block(after, "fr-tuned2")).toMatch(/border-width: 3px;[\s\S]*padding-inline: 30px;/);
    // 앱을 새로 켠 것처럼 기억이 없어도 이어서 조절한다
    await createEditor().adjust(shop.dir, picked, { borderWidth: 1 }, "instance");
    expect(shop.read(VIEW)).toMatch(/border-width: 1px;/);
    expect(shop.read(VIEW)).toMatch(/padding-inline: 30px;/);
  });

  it("입힌 스타일을 조절해도 같은 스타일을 쓰는 다른 버튼은 그대로다", async () => {
    const { shop, editor, shared } = vue();
    const picked = shared("<BaseButton>글쓰기");
    await editor.apply(shop.dir, picked, "neon", "instance");
    await editor.apply(shop.dir, shared('<BaseButton variant="outline">내보'), "neon", "instance");
    const neon = block(shop.read(VIEW), "fr-neon-this");
    await editor.adjust(shop.dir, picked, { background: "#ffffff", radius: 4 }, "instance");
    const after = shop.read(VIEW);
    expect(block(after, "fr-neon-this")).toBe(neon);
    const own = block(after, "fr-tuned1-this");
    expect(own).toContain("네온, 세부 조절");
    expect(own).toMatch(/background-color: #ffffff;/);
    expect(own).toMatch(/:hover \{[^}]*background-color: #e0e0e0;/);
    expect(own.match(/border-radius/g)).toHaveLength(1);
    // 스타일을 다시 누르면 조절한 값이 사라진다
    await editor.apply(shop.dir, picked, "clay", "instance");
    expect(shop.read(VIEW)).not.toContain("tuned");
  });

  it("모든 버튼과 같은 종류는 공용 컴포넌트에 적고 위험 버튼은 뺀다", async () => {
    const { shop, editor, shared } = vue();
    const before = shop.snapshot();
    const picked = shared("<BaseButton>글쓰기");
    await editor.adjust(shop.dir, picked, { radius: 20 }, "all");
    expect(shop.read(BASE)).toContain(`{ 'fr-tuned1': variant !== 'danger' }`);
    await editor.adjust(shop.dir, picked, { fontWeight: 800 }, "variant");
    expect(shop.read(BASE)).toContain(`{ 'fr-tuned2-kind': variant === 'primary' }`);
    expect(shop.read(BASE)).toContain(`{ 'fr-tuned1': variant !== 'danger' }`);
    await editor.adjust(shop.dir, picked, { radius: 6 }, "all");
    const after = shop.read(BASE);
    expect(after.match(/border-radius: 6px/g)?.length).toBeGreaterThan(0);
    expect(after).not.toContain("border-radius: 20px");
    for (let i = 0; i < 3; i++) await editor.undo(shop.dir);
    expect(shop.snapshot()).toEqual(before);
  });

  it("React에서는 className과 CSS 파일을 함께 고친다", async () => {
    const shop = new Workspace({ "package.json": '{"dependencies":{"react":"19"}}', "src/app.css": ".plain { color: red }\n", "src/app.tsx": 'import "./app.css";\nexport const App = () => <main><button className="plain">가</button></main>;\n' });
    const editor = createEditor();
    const picked = { ...shop.pick(["src/app.tsx", "<button className"]), ...wide };
    await editor.adjust(shop.dir, picked, { color: "#00ff00" }, "instance");
    expect(shop.read("src/app.tsx")).toContain('className="plain fr-tuned1"');
    expect(shop.read("src/app.css")).toMatch(/\.fr-tuned1:not\(#fr\) \{\n {2}color: #00ff00;\n\}/);
    await editor.adjust(shop.dir, picked, { color: "#0000ff" }, "instance");
    expect(shop.read("src/app.tsx")).toContain('className="plain fr-tuned2"');
    expect(shop.read("src/app.css")).not.toContain("#00ff00");
  });
});
