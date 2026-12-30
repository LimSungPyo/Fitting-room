import { getStyle, styles } from "@fitting-room/catalog";
import { beforeEach, describe, expect, it } from "vitest";
import { roleOf } from "../src/classes";
import { createEditor } from "../src/index";
import { changedLines, readSample, sorted, Workspace } from "./helpers";

const BUTTON = "src/ui/button.tsx";
const PAGE = "app/page.tsx";
const CART = "src/sections/cart.tsx";
const HOST: [string, string] = [BUTTON, "<button type={type}"];
const VARIANTS = ["primary", "secondary", "ghost", "danger"];
const LAYOUT = ["inline-flex", "items-center", "justify-center", "gap-2"];

const original = readSample();
let shop: Workspace;
let editor: ReturnType<typeof createEditor>;
beforeEach(() => {
  shop = new Workspace("sample");
  editor = createEditor();
});

const secondary = () => shop.pick(HOST, [PAGE, `<Button variant="secondary"`]);
const primary = () => shop.pick(HOST, [PAGE, "<Button>주문하기"]);
const link = () => shop.pick(null, [PAGE, "<Link href"]);
const raw = () => shop.pick([CART, `<button type="button"`], [PAGE, "<Cart />"]);
const classOf = (variant: string) => sorted(shop.run(BUTTON).buttonClassName(variant));
const styleOf = (id: string) => sorted([...LAYOUT, getStyle(id)!.className].join(" "));

describe("분석", () => {
  it("공용 버튼의 정의·쓴 자리·종류와 범위별 사용처를 돌려준다", async () => {
    const result = await editor.analyze(shop.dir, secondary());
    expect(result).toMatchObject({
      componentName: "Button",
      definition: shop.at(BUTTON, "function Button("),
      usage: shop.at(PAGE, `<Button variant="secondary"`),
      currentVariant: "secondary",
    });
    expect(result.scopes.map((s) => [s.scope, s.available, s.usageCount])).toEqual([
      ["instance", true, 1],
      ["variant", true, 2],
      ["all", true, 5],
    ]);
    expect(result.scopes[1]!.usages).toEqual([shop.at(PAGE, `<Button variant="secondary"`), shop.at(PAGE, "<Link href")]);
  });

  it("종류를 적지 않은 버튼은 기본값으로 읽고 다른 파일의 사용처도 센다", async () => {
    const result = await editor.analyze(shop.dir, primary());
    expect(result.currentVariant).toBe("primary");
    expect(result.scopes[1]!.usages).toEqual([shop.at(PAGE, "<Button>주문하기"), shop.at(CART, `<Button className="flex-1"`)]);
  });

  it("buttonClassName을 쓴 링크를 알아본다", async () => {
    const result = await editor.analyze(shop.dir, link());
    expect(result).toMatchObject({ componentName: "buttonClassName", currentVariant: "secondary", usage: shop.at(PAGE, "<Link href") });
    expect(result.scopes.every((s) => s.available)).toBe(true);
  });

  it("직접 쓴 버튼은 종류 범위를 고를 수 없다고 이유와 함께 알린다", async () => {
    const result = await editor.analyze(shop.dir, raw());
    expect(result).toMatchObject({ componentName: null, definition: null, currentVariant: null });
    expect(result.scopes.map((s) => s.available)).toEqual([true, false, true]);
    expect(result.scopes[1]!.reason).toMatch(/종류 구분이 없습니다/);
  });

  it("분석만으로는 파일이 바뀌지 않는다", async () => {
    const before = shop.snapshot();
    for (const picked of [secondary(), link(), raw()]) await editor.analyze(shop.dir, picked);
    expect(shop.snapshot()).toEqual(before);
  });
});

describe("이 버튼만", () => {
  it.each(styles.map((s) => s.id))("%s를 새 종류로 넣고 고른 곳만 바꾼다", async (id) => {
    const before = Object.fromEntries(VARIANTS.map((v) => [v, classOf(v)]));
    const page = shop.read(PAGE);
    const result = await editor.apply(shop.dir, secondary(), id, "instance");

    expect(shop.read(PAGE)).toBe(page.replace(`<Button variant="secondary">`, `<Button variant="${id}">`));
    expect(result.files.map((f) => f.file).sort()).toEqual([PAGE, BUTTON].sort());
    // 실제로 실행한 결과가 스타일 그 자체라서, 남은 BASE 클래스와 CSS 순서로 다툴 일이 없다
    expect(classOf(id)).toEqual(sorted([...LAYOUT, getStyle(id)!.className].join(" ")));
    for (const v of VARIANTS) expect(classOf(v), v).toEqual(before[v]);
    expect(shop.read(BUTTON)).toContain(`"danger" | "${id}";`);
  });

  it("바뀐 줄 말고는 바이트 단위로 그대로다", async () => {
    const { files } = await editor.apply(shop.dir, secondary(), "brutal", "instance");
    const button = files.find((f) => f.file === BUTTON)!;
    const { removed, added } = changedLines(button.before, button.after);
    // 타입 1줄, BASE 2줄, 기존 종류 4줄
    expect(removed).toHaveLength(7);
    expect(added).toHaveLength(8);
    expect(removed.every((line) => /ButtonVariant =|^  "|^  \w+: "/.test(line))).toBe(true);
    expect(changedLines(files.find((f) => f.file === PAGE)!.before, files.find((f) => f.file === PAGE)!.after).removed).toHaveLength(1);
  });

  it("종류를 생략한 버튼에는 variant를 써 넣고 배치 className은 남긴다", async () => {
    await editor.apply(shop.dir, shop.pick(HOST, [CART, `<Button className="flex-1"`]), "neon", "instance");
    expect(shop.read(CART)).toContain(`<Button variant="neon" className="flex-1">결제하기</Button>`);
  });

  it("buttonClassName 링크는 넘기는 값만 바꾼다", async () => {
    await editor.apply(shop.dir, link(), "capsule", "instance");
    expect(shop.read(PAGE)).toContain(`<Link href="/" className={buttonClassName("capsule")}>`);
    expect(shop.read(PAGE)).toContain(`<Button variant="secondary">`);
  });

  it("이미 있는 종류면 정의를 건드리지 않고 다시 쓴다", async () => {
    await editor.apply(shop.dir, secondary(), "clay", "instance");
    const button = shop.read(BUTTON);
    const { files } = await editor.apply(shop.dir, primary(), "clay", "instance");
    expect(files.map((f) => f.file)).toEqual([PAGE]);
    expect(shop.read(BUTTON)).toBe(button);
  });

  it("이름은 같지만 모양이 달라진 종류는 덮어쓰지 않고 새 이름을 붙인다", async () => {
    await editor.apply(shop.dir, secondary(), "clay", "instance");
    await editor.apply(shop.dir, shop.pick(HOST, [PAGE, `<Button variant="clay"`]), "neon", "variant");
    await editor.apply(shop.dir, primary(), "clay", "instance");
    expect(shop.read(PAGE)).toContain(`<Button variant="clay2">주문하기`);
    expect(classOf("clay")).toEqual(styleOf("neon"));
    expect(classOf("clay2")).toEqual(styleOf("clay"));
  });
});

describe("같은 종류 전부", () => {
  it.each(styles.map((s) => s.id))("%s로 그 종류만 바꾸고 나머지는 그대로 둔다", async (id) => {
    const before = Object.fromEntries(VARIANTS.map((v) => [v, classOf(v)]));
    const { files } = await editor.apply(shop.dir, secondary(), id, "variant");
    expect(files.map((f) => f.file)).toEqual([BUTTON]);
    expect(classOf("secondary")).toEqual(styleOf(id));
    for (const v of ["primary", "ghost", "danger"]) expect(classOf(v), v).toEqual(before[v]);
  });
});

describe("모든 버튼", () => {
  it.each(styles.map((s) => s.id))("%s를 입히되 danger의 최종 모양은 그대로다", async (id) => {
    const danger = classOf("danger");
    await editor.apply(shop.dir, primary(), id, "all");
    for (const v of ["primary", "secondary", "ghost"]) expect(classOf(v), v).toEqual(styleOf(id));
    expect(classOf("danger")).toEqual(danger);
  });
});

describe("직접 쓴 버튼", () => {
  it("모양 클래스만 바꾸고 배치 클래스는 남긴다", async () => {
    shop.write(CART, shop.read(CART).replace(`className="rounded-lg bg-amber-500`, `className="mt-2 w-full flex-1 md:w-auto rounded-lg bg-amber-500`));
    const before = shop.read(CART);
    await editor.apply(shop.dir, raw(), "sunset", "instance");
    const { removed, added } = changedLines(before, shop.read(CART));
    expect([removed.length, added.length]).toEqual([1, 1]);
    const className = /className="([^"]*)"/.exec(added[0]!)![1]!;
    expect(sorted(className)).toEqual(sorted(`mt-2 w-full flex-1 md:w-auto ${getStyle("sunset")!.className}`));
    expect(className.startsWith("mt-2 w-full flex-1 md:w-auto ")).toBe(true);
  });

  it("모든 버튼은 className이 똑같은 것만 함께 바꾼다", async () => {
    const same = `rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-white`;
    shop.write("src/sections/extra.tsx", `export const Extra = () => (\n  <>\n    <button className="${same}">같음</button>\n    <button className="${same} mt-1">다름</button>\n  </>\n);\n`);
    const analysis = await editor.analyze(shop.dir, raw());
    expect(analysis.scopes[2]!.usageCount).toBe(2);
    const { files } = await editor.apply(shop.dir, raw(), "mono", "all");
    expect(files.map((f) => f.file).sort()).toEqual([CART, "src/sections/extra.tsx"].sort());
    expect(shop.read("src/sections/extra.tsx")).toContain(`<button className="${getStyle("mono")!.className}">같음`);
    expect(shop.read("src/sections/extra.tsx")).toContain(`<button className="${same} mt-1">다름`);
    expect(shop.typeErrors()).toEqual([]);
  });
});

describe("타입 검사", () => {
  it("원본이 통과하고, 타입에 없는 종류를 쓰면 실패한다", () => {
    expect(shop.typeErrors()).toEqual([]);
    shop.write(PAGE, shop.read(PAGE).replace(`variant="ghost"`, `variant="neon"`));
    expect(shop.typeErrors()).toHaveLength(1);
  });

  it("세 범위와 링크·직접 쓴 버튼을 차례로 바꾼 결과가 통과한다", async () => {
    await editor.apply(shop.dir, secondary(), "brutal", "instance");
    await editor.apply(shop.dir, link(), "keycap", "instance");
    await editor.apply(shop.dir, primary(), "hairline", "variant");
    await editor.apply(shop.dir, raw(), "frost", "instance");
    expect(shop.typeErrors()).toEqual([]);
    await editor.apply(shop.dir, primary(), "neon", "all");
    expect(shop.typeErrors()).toEqual([]);
  });
});

it("카탈로그의 모든 클래스를 모양 클래스로 분류한다", () => {
  for (const { id, className } of styles) {
    expect(className.split(" ").filter((t) => roleOf(t) !== "look"), id).toEqual([]);
  }
});

it("원본 샘플은 그대로다", () => {
  expect(readSample()).toEqual(original);
});
