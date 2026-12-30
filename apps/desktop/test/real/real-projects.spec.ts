import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "../e2e/app";
import type { TestApp } from "../e2e/app";
import { createMonorepo } from "./shop";
import { dragTweak, styleOf } from "./tweak";

const MOD = process.platform === "darwin" ? "meta" : "control";
const SLOW = { timeout: 90_000 };

/** 가짜 없이 폴더를 열고, 고른 화면이 뜰 때까지 간다 */
async function openReal(app: TestApp, dir: string, path: string): Promise<void> {
  await app.launch({ FITTING_ROOM_FAKES: "" });
  const { page } = app;
  await app.stubFolderDialog(dir);
  await page.getByRole("button", { name: /^폴더 열기/ }).click();
  await page.getByRole("region", { name: "어느 화면을 열까요?" }).getByRole("button", { name: new RegExp(path) }).click();
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible(SLOW);
}

const count = (app: TestApp, selector: string) => () =>
  app.inTarget<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`).catch(() => -1);

const isUp = (port: number) => fetch(`http://localhost:${port}`).then(() => true, () => false);

test("Next: 원본을 바로 고쳐 화면에 반영하고, 닫으면 서버를 끈다", async ({ app }) => {
  const shop = await createMonorepo(app.root);
  await openReal(app, shop.dir, "apps/next");
  const { page, inspector } = app;
  await expect(page.getByRole("banner")).toContainText(`http://localhost:${shop.ports.next}/`);
  await expect.poll(count(app, "main button"), SLOW).toBe(8);
  const pageFile = join(shop.next, "app/page.tsx");
  const original = readFileSync(pageFile, "utf8");

  // 서버 컴포넌트에 있는 버튼
  await app.pick("둘러보기");
  await expect(inspector).toContainText("Button · secondary");
  await expect(inspector).toContainText("app/page.tsx:13");
  await app.applyStyle("헤어라인");
  await expect(inspector).toContainText("Button · hairline");
  await expect.poll(count(app, "main button.tracking-wide"), SLOW).toBe(1);
  expect(readFileSync(pageFile, "utf8")).toContain('<Button variant="hairline">둘러보기</Button>');

  // 다시 고르지 않고 이어서 바꾼다
  await app.applyStyle("서리 유리");
  await expect(inspector).toContainText("Button · frost");
  await expect.poll(count(app, "main button.backdrop-blur-md"), SLOW).toBe(1);

  // 클라이언트 컴포넌트에 있는 버튼. 앞의 수정으로 정의 줄이 밀린 뒤다
  await app.pick("결제하기");
  await expect(inspector).toContainText("src/sections/cart.tsx:25");
  await inspector.getByRole("radio", { name: /같은 종류 전부/ }).click();
  await inspector.getByRole("button", { name: "화면에 표시" }).click();
  await expect(inspector.getByText("이 화면에 2곳 표시")).toBeVisible();
  await app.screenshot("19-next-highlight");

  // 세부 조절은 Tailwind 클래스를 고친다
  const button = () => readFileSync(join(shop.next, "src/ui/button.tsx"), "utf8");
  await dragTweak(app, { label: "좌우 여백", text: "결제하기", prop: "paddingLeft", readCode: button });
  await app.screenshot("33-next-tweak");
  await page.getByRole("button", { name: "되돌리기" }).click();
  await expect.poll(styleOf(app, "결제하기", "paddingLeft"), SLOW).toBe("20px");

  // 라이브러리(next/link)가 그린 링크를 키보드로 고른다
  await app.press("target", "c", [MOD, "shift"]);
  await app.waitForPicking();
  await app.inTarget("document.querySelector('main a').focus()");
  await app.press("target", "Enter");
  await expect(inspector.getByRole("heading", { level: 2 })).toContainText("‘매장 찾기’");
  await inspector.getByRole("radio", { name: /이 버튼만/ }).click();
  await app.applyStyle("모노");
  await expect.poll(count(app, "main a.bg-stone-200"), SLOW).toBe(1);
  await app.screenshot("20-next-link");

  await page.getByRole("button", { name: "되돌리기" }).click();
  await expect.poll(count(app, "main a.bg-stone-200"), SLOW).toBe(0);
  expect(app.consoleErrors).toEqual([]);

  await page.getByRole("button", { name: "프로젝트 닫기" }).click();
  await page.getByRole("button", { name: "되돌리고 닫기" }).click();
  await expect(page.getByRole("heading", { name: "프로젝트 열기" })).toBeVisible(SLOW);
  expect(readFileSync(pageFile, "utf8")).toBe(original);
  expect(await isUp(shop.ports.next)).toBe(false);
});

test("Vite: 직접 고친 코드는 두고 되돌리며, 앱이 갑자기 꺼져도 서버가 남지 않는다", async ({ app }) => {
  const shop = await createMonorepo(app.root);
  await openReal(app, shop.dir, "apps/vite");
  const { page, inspector } = app;
  await expect.poll(count(app, "main button"), SLOW).toBe(7);
  const file = join(shop.vite, "src/app.tsx");

  await app.pick("둘러보기");
  await expect(inspector).toContainText("src/app.tsx:9");
  await app.applyStyle("헤어라인");
  await expect.poll(count(app, "main button.tracking-wide"), SLOW).toBe(1);
  await expect(inspector).toContainText("Button · hairline");
  await app.screenshot("25-vite");

  // 사용자가 에디터에서 같은 파일을 고친 뒤에도 이어서 고르고 되돌릴 수 있다
  writeFileSync(file, readFileSync(file, "utf8").replace("      <h1>오늘의 원두</h1>\n", "      <p>새 줄</p>\n      <h1>내일의 원두</h1>\n"));
  await expect.poll(count(app, "main p"), SLOW).toBeGreaterThan(0);
  await app.pick("결제하기");
  await expect(inspector).toContainText("src/sections/cart.tsx:25");
  await app.pick("둘러보기");
  await expect(inspector).toContainText("src/app.tsx:10");
  await page.getByRole("button", { name: "되돌리기" }).click();
  await expect.poll(count(app, "main button.tracking-wide"), SLOW).toBe(0);
  const text = readFileSync(file, "utf8");
  expect(text).toContain("내일의 원두");
  expect(text).toContain('<Button variant="secondary">둘러보기</Button>');

  await app.kill();
  await app.launch({ FITTING_ROOM_FAKES: "" });
  await expect.poll(() => isUp(shop.ports.vite), { timeout: 15_000 }).toBe(false);
});
