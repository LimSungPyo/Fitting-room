import type { PickedElement, SourceLocation } from "@fitting-room/contract";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPicker, type Picker } from "../../src/index";
import { startShop, type Shop } from "./shop";

const PAGE = "app/page.tsx";
const CART = "src/sections/cart.tsx";
const BUTTON = "src/ui/button.tsx";
const LAB = "src/sections/lab.tsx";

let shop: Shop;
let browser: Browser;
let page: Page;
let picker: Picker;

beforeAll(async () => {
  [shop, browser] = await Promise.all([startShop(), chromium.launch({ channel: "chrome" })]);
}, 300_000);

afterAll(async () => {
  await Promise.all([browser?.close(), shop?.stop()]);
}, 60_000);

const hydrated = (selector: string) =>
  page.waitForFunction(
    (query) => Object.keys(document.querySelector(query) ?? {}).some((key) => key.startsWith("__reactProps$")),
    selector,
  );

async function open(path: string, ready: string) {
  await page.goto(shop.url + path);
  await hydrated(ready);
  picker = createPicker({ evaluate: (code) => page.evaluate(code), url: shop.url, pathMappings: shop.pathMappings });
  await picker.install();
}

beforeEach(async () => {
  page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
});
afterEach(async () => {
  await page.close();
});

/** 지금 파일 내용에서 위치를 직접 찾아 기대값으로 쓴다 */
async function at(file: string, code: string): Promise<SourceLocation> {
  const text = await shop.read(file);
  const index = text.indexOf(code);
  if (index < 0 || text.indexOf(code, index + 1) >= 0) throw new Error(`${file}에 "${code}"가 하나가 아닙니다.`);
  const before = text.slice(0, index).split("\n");
  return { file, line: before.length, column: before.at(-1)!.length + 1 };
}

async function identify(selector: string, nth = 0): Promise<PickedElement> {
  const box = (await page.locator(selector).nth(nth).boundingBox())!;
  const picked = await picker.identify({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(picked).not.toBeNull();
  return picked!;
}

async function center(selector: string) {
  const box = (await page.locator(selector).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** pick()은 고를 때까지 끝나지 않으므로 Promise를 감싸서 돌려준다 */
async function picking() {
  const result = picker.pick();
  result.catch(() => {});
  await page.waitForFunction(() => document.querySelector<HTMLElement>("[data-fitting-room]")?.style.cursor === "crosshair");
  return { result };
}

async function expectAll() {
  const definition = await at(BUTTON, "<button type={type}");
  const [remove, reload, pay] = await Promise.all([
    at(CART, '<Button variant="danger"'), at(CART, '<button type="button"'), at(CART, '<Button className="flex-1"'),
  ]);
  const cart = await at(PAGE, "<Cart />");
  const expected: [string, SourceLocation, SourceLocation | undefined][] = [
    ["주문하기", definition, await at(PAGE, "<Button>")],
    ["둘러보기", definition, await at(PAGE, '<Button variant="secondary"')],
    ["더 보기", definition, await at(PAGE, '<Button variant="ghost"')],
    ["매장 찾기", await at(PAGE, "<Link href"), undefined],
    ["빼기", definition, remove],
    ["빼기", definition, remove],
    ["빼기", definition, remove],
    ["다시 담기", reload, cart],
    ["결제하기", definition, pay],
  ];
  const actual: unknown[] = [];
  for (let index = 0; index < expected.length; index++) {
    const picked = await identify("main button, main a", index);
    actual.push([picked.text, picked.kind, picked.chain[0]?.location, picked.chain[1]?.location]);
  }
  expect(actual).toEqual(expected.map(([text, own, usage]) => [text, "button", own, usage]));
}

async function edit(file: string, change: (text: string) => string, applied: () => Promise<unknown>) {
  const before = await shop.read(file);
  const after = change(before);
  expect(after).not.toBe(before);
  await shop.write(file, after);
  await applied();
}
const textAppears = (text: string) => page.waitForFunction((value) => document.body.innerText.includes(value), text);

describe("위치 찾기", () => {
  it("버튼·링크 9개의 정의와 사용 위치, 종류가 맞는다", async () => {
    await open("/", "main section button");
    await expectAll();
    const link = await identify("main a");
    expect(link.tag).toBe("a");
    expect(link.confidence).toBeGreaterThanOrEqual(0.5);
    const [first] = (await identify("main button")).chain;
    expect(first?.name).toBe("button");
  });

  it("대괄호가 든 경로의 서버 컴포넌트도 찾는다", async () => {
    await open("/lab/one", "#icon");
    const picked = await identify("#icon");
    expect(picked.chain.map((item) => item.location)).toEqual([
      await at(BUTTON, "<button type={type}"),
      await at(LAB, '<Button id="icon"'),
      await at("app/lab/[slug]/page.tsx", "<Lab />"),
    ]);
  });
});

describe("선택 모드", () => {
  const count = () => page.locator("#count").textContent();
  beforeEach(() => open("/lab/one", "#icon"));

  it("고르는 동안 onClick과 제출이 일어나지 않고, 아이콘을 눌러도 버튼이 선택된다", async () => {
    for (const [selector, tag, text] of [["#path", "button", "담기"], ["#caption", "button", "담기"], ["#submit", "button", "보내기"]] as const) {
      const point = await center(selector);
      const { result } = await picking();
      await page.mouse.dblclick(point.x, point.y);
      expect(await result).toMatchObject({ tag, text, kind: "button" });
      expect(await count()).toBe("0");
    }
    expect(page.url()).toBe(`${shop.url}/lab/one`);
    await page.waitForSelector("[data-fitting-room]", { state: "detached" });
    await page.click("#caption");
    expect(await count()).toBe("1");
  });

  it("링크를 골라도 이동하지 않는다", async () => {
    const point = await center("#move");
    const { result } = await picking();
    await page.mouse.click(point.x, point.y);
    expect(await result).toMatchObject({ tag: "a", text: "이동", kind: "link" });
    await page.waitForTimeout(500);
    expect(page.url()).toBe(`${shop.url}/lab/one`);
    await page.click("#move");
    await page.waitForURL(`${shop.url}/`);
  });

  it("비활성 버튼도 고를 수 있다", async () => {
    const point = await center("#disabled");
    const { result } = await picking();
    await page.mouse.click(point.x, point.y);
    expect(await result).toMatchObject({ tag: "button", text: "품절" });
  });

  it("Esc와 cancel()은 null을 돌려주고, 키보드로도 눌리지 않는다", async () => {
    await page.focus("#icon");
    const first = await picking();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await page.keyboard.press("Escape");
    expect(await first.result).toBeNull();
    const second = await picking();
    await picker.cancel();
    expect(await second.result).toBeNull();
    expect(await count()).toBe("0");
  });

  it("고르는 동안 Tab으로 포커스를 옮길 수 있지만 Enter와 Space로 눌리지는 않는다", async () => {
    const focused = () => page.evaluate(() => document.activeElement?.id);
    await page.focus("#icon");
    const { result } = await picking();
    await page.keyboard.press("Tab");
    expect(await focused()).toBe("submit");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    expect(await focused()).toBe("fixed");
    await page.keyboard.press("Tab");
    expect(await focused()).toBe("move");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    expect(await focused()).toBe("icon");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    // 앱은 포커스된 요소의 가운데 좌표로 identify를 부른다
    expect(await picker.identify(await center("#icon"))).toMatchObject({ tag: "button", text: "담기", kind: "button" });
    await picker.cancel();
    expect(await result).toBeNull();
    expect(await count()).toBe("0");
    expect(page.url()).toBe(`${shop.url}/lab/one`);
  });

  it("테두리와 이름표를 Shadow DOM 안에 그린다", async () => {
    const point = await center("#caption");
    const { result } = await picking();
    await page.mouse.move(point.x, point.y);
    await page.waitForFunction(() => {
      const root = document.querySelector("[data-fitting-room]")?.shadowRoot;
      return root?.querySelector("[data-part=label]")?.textContent === "Button <button>";
    });
    const [hover, button] = await page.evaluate(() => {
      const root = document.querySelector("[data-fitting-room]")!.shadowRoot!;
      return [root.querySelector("[data-part=hover]")!, document.querySelector("#icon")!].map((item) => {
        const { x, y, width, height } = item.getBoundingClientRect();
        return { x, y, width, height };
      });
    });
    expect(hover).toEqual(button);
    await picker.cancel();
    await result;
  });

  it("여러 번 넣거나 표시가 지워지거나 새로고침해도 이어진다", async () => {
    await Promise.all([picker.install(), picker.install()]);
    const { result } = await picking();
    await page.evaluate(() => document.querySelector("[data-fitting-room]")!.remove());
    await page.waitForSelector("[data-fitting-room]", { state: "attached" });
    expect(await page.locator("[data-fitting-room]").count()).toBe(1);
    await page.reload();
    await hydrated("#icon");
    await page.waitForFunction(() => document.querySelector<HTMLElement>("[data-fitting-room]")?.style.cursor === "crosshair");
    const point = await center("#caption");
    await page.mouse.click(point.x, point.y);
    expect(await result).toMatchObject({ text: "담기" });
  });
});

describe("사용된 곳 강조", () => {
  const boxes = () =>
    page.evaluate(() => document.querySelector("[data-fitting-room]")?.shadowRoot?.querySelectorAll("[data-part=highlight]").length ?? 0);

  it("위치마다 그려진 요소를 모두 강조하고 지운다", async () => {
    await open("/", "main section button");
    const remove = await at(CART, '<Button variant="danger"');
    const order = await at(PAGE, "<Button>");
    expect(await picker.highlight([remove, order])).toBe(4);
    expect(await boxes()).toBe(4);
    expect(await picker.highlight([await at(PAGE, "<Cart />")])).toBe(1);
    expect(await picker.highlight([await at(PAGE, "<Link href")])).toBe(1);
    expect(await boxes()).toBe(1);
    await picker.clearHighlight();
    expect(await boxes()).toBe(0);
  });
});

// 파일을 고치므로 마지막에 둔다
describe("코드 수정 뒤", () => {
  // 앞 테스트에서 되돌린 코드가 아직 반영되지 않았을 수 있다
  const settled = () => textAppears("장바구니");
  let originals: Map<string, string>;
  beforeEach(async () => {
    originals = new Map(await Promise.all([PAGE, CART, BUTTON].map(async (file) => [file, await shop.read(file)] as const)));
  });
  afterEach(async () => {
    for (const [file, text] of originals) if ((await shop.read(file)) !== text) await shop.write(file, text);
  });

  it("코드가 바뀐 다음 늦게 설치해도 옛 위치를 주지 않고 화면 상태도 유지한다", async () => {
    await page.goto(shop.url);
    await hydrated("main section button");
    await page.getByText("빼기").first().click();
    await edit(CART, (text) => text.replace("export function Cart", "void ITEMS;\nvoid useState;\n\nexport function Cart").replace("장바구니", "바뀐 목록"), () => textAppears("바뀐 목록"));
    await page.waitForFunction(() => performance.now() > 4000 + (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).loadEventEnd);
    picker = createPicker({ evaluate: (code) => page.evaluate(code), url: shop.url, pathMappings: shop.pathMappings });
    const removes = page.getByText("빼기");
    const count = await removes.count();
    const picked = await identify("main section button");
    expect(picked.chain[1]?.location).toEqual(await at(CART, '<Button variant="danger"'));
    expect(await removes.count()).toBe(count);
  });

  it("화면을 새로 열지 않아도 바뀐 줄을 찾는다", async () => {
    await open("/", "main section button");
    await settled();
    await expectAll();

    await edit(PAGE, (text) => text.replace("export default", "// 하나\n// 둘\nconst title = 1;\nvoid title;\n\nexport default").replace("오늘의 원두", "내일의 원두"), () => textAppears("내일의 원두"));
    await expectAll();

    await edit(CART, (text) => text.replace("export function Cart", "// 하나\nvoid ITEMS;\nvoid useState;\n\nexport function Cart").replace("장바구니", "담은 원두"), () => textAppears("담은 원두"));
    await expectAll();

    await edit(BUTTON, (text) => text.replace("const BASE", "// 하나\nvoid 0;\n\nconst BASE").replaceAll("text-white", "text-lime-300"), () =>
      page.waitForFunction(() => document.querySelectorAll("main .text-lime-300").length === 5));
    await expectAll();
    expect(await picker.highlight([await at(CART, '<Button variant="danger"')])).toBe(3);

    // 고친 뒤 새로 생긴 요소
    await page.getByText("빼기").first().click();
    await page.getByText("다시 담기").click();
    await expectAll();

    await page.reload();
    await hydrated("main section button");
    await expectAll();
  });
});

describe("세부 조절", () => {
  it("지금 모양을 재고, 미리 입혀 보고, 걷으면 원래대로다", async () => {
    await open("/", "main button");
    const button = page.getByRole("button", { name: "둘러보기" });
    const box = (await button.boundingBox())!;
    const picked = (await picker.identify({ x: box.x + 5, y: box.y + 5 }))!;
    // min-h-11(44px)에 글자 줄 높이 20px, 테두리 1px
    expect(picked.shape).toEqual({
      paddingX: 20, paddingY: 11, fontSize: 14, fontWeight: 600, borderWidth: 1, radius: 12,
      borderColor: expect.stringMatching(/^#d[0-9a-f]{5}$/), background: "#ffffff", color: expect.stringMatching(/^#1[0-9a-f]{5}$/),
    });
    expect(picked.borderStyle).toBe("solid");

    expect(await picker.preview({ paddingX: 40, background: "#123456", radius: 9999, borderWidth: 3 })).toBe(true);
    const css = () => button.evaluate((element) => {
      const { paddingLeft, backgroundColor, borderTopWidth } = getComputedStyle(element);
      return [paddingLeft, backgroundColor, borderTopWidth];
    });
    expect(await css()).toEqual(["40px", "rgb(18, 52, 86)", "3px"]);
    // 미리보기 중에도 코드가 준 모양을 잰다
    expect((await picker.measure())!.shape).toEqual(picked.shape);
    expect(await css()).toEqual(["40px", "rgb(18, 52, 86)", "3px"]);
    await picker.preview(null);
    expect(await button.getAttribute("style")).toBeNull();
    // 버튼에 걸린 전환 효과가 끝나면 원래 모양이다
    await expect.poll(css).toEqual(["20px", "rgb(255, 255, 255)", "1px"]);
  });

  it("요소가 새로 그려져도 찾고, 다른 것으로 바뀌면 모른다고 한다", async () => {
    await open("/", "main button");
    const button = page.getByRole("button", { name: "둘러보기" });
    const box = (await button.boundingBox())!;
    await picker.identify({ x: box.x + 5, y: box.y + 5 });
    await button.evaluate((element) => element.replaceWith(Object.assign(document.createElement("button"), { textContent: "둘러보기", style: "padding: 3px 7px; border: 0" })));
    expect((await picker.measure())!.shape).toMatchObject({ paddingX: 7, borderWidth: 0, background: null });
    await button.evaluate((element) => element.replaceWith(Object.assign(document.createElement("button"), { textContent: "다른 것" })));
    expect(await picker.measure()).toBeNull();
    expect(await picker.preview({ paddingX: 1 })).toBe(false);
  });
});
