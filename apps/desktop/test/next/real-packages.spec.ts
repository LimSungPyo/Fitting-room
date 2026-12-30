import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "../e2e/app";
import { startSampleShop } from "./sample-shop";

const MOD = process.platform === "darwin" ? "meta" : "control";

test("실제 picker·editor·catalog로 Next 화면의 버튼을 고르고, 바꾸고, 패치로 저장한다", async ({ app }) => {
  const shop = await startSampleShop(app.root);
  try {
    const pathMappings = ["app", "src"].map((name) => ({ container: join(shop.projectDir, name), project: name }));
    await app.launch({
      FITTING_ROOM_FAKES: "runner",
      FITTING_ROOM_FAKE_SESSION: JSON.stringify({ projectDir: shop.projectDir, url: shop.url, pathMappings }),
    });
    const { page, inspector } = app;
    const count = (selector: string) => () => app.inTarget<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
    await app.stubFolderDialog(shop.originalDir);
    await page.getByRole("button", { name: /^폴더 열기/ }).click();
    await expect(page.getByText("실행 중", { exact: true })).toBeVisible();
    await expect.poll(() => count("main button")().catch(() => 0), { timeout: 30_000 }).toBe(8);

    // 서버 컴포넌트에 있는 버튼
    await app.pick("둘러보기");
    await expect(inspector).toContainText("Button · secondary");
    await expect(inspector).toContainText("app/page.tsx:13");
    await app.applyStyle("헤어라인");
    await expect(inspector).toContainText("Button · hairline");
    await expect.poll(count("main button.tracking-wide"), { timeout: 15_000 }).toBe(1);

    // 다시 고르지 않고 이어서 바꾼다
    await app.applyStyle("서리 유리");
    await expect(inspector).toContainText("Button · frost");
    await expect.poll(count("main button.backdrop-blur-md"), { timeout: 15_000 }).toBe(1);

    // 클라이언트 컴포넌트에 있는 버튼. 앞의 수정으로 정의 줄이 밀린 뒤다
    await app.pick("결제하기");
    await expect(inspector).toContainText("src/sections/cart.tsx:25");
    await inspector.getByRole("radio", { name: /같은 종류 전부/ }).click();
    await inspector.getByRole("button", { name: "화면에 표시" }).click();
    await expect(inspector.getByText("이 화면에 2곳 표시")).toBeVisible();
    await app.screenshot("19-next-highlight");

    // 라이브러리(next/link)가 그린 링크를 키보드로 고른다
    await app.press("target", "c", [MOD, "shift"]);
    await app.waitForPicking();
    await app.inTarget("document.querySelector('main a').focus()");
    await app.press("target", "Enter");
    await expect(inspector.getByRole("heading", { level: 2 })).toContainText("‘매장 찾기’");
    await inspector.getByRole("radio", { name: /이 버튼만/ }).click();
    await app.applyStyle("모노");
    await expect.poll(count("main a.bg-stone-200"), { timeout: 15_000 }).toBe(1);
    await app.screenshot("20-next-link");

    const file = join(app.root, "result.patch");
    await app.stubSaveDialog(file);
    await page.getByRole("button", { name: "패치 저장" }).click();
    await expect(page.getByRole("status").filter({ hasText: "패치를 저장했습니다" })).toBeVisible();
    execFileSync("git", ["apply", file], { cwd: join(app.root, "repo") });
    for (const path of ["app/page.tsx", "src/ui/button.tsx"]) {
      expect(readFileSync(join(shop.originalDir, path), "utf8")).toBe(readFileSync(join(shop.projectDir, path), "utf8"));
    }

    const undo = page.getByRole("button", { name: "되돌리기" });
    await undo.click();
    await expect.poll(count("main a.bg-stone-200"), { timeout: 15_000 }).toBe(0);
    expect(app.consoleErrors).toEqual([]);
  } finally {
    await shop.stop();
  }
});
