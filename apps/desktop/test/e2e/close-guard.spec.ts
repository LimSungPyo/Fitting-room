import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./app";
import type { TestApp } from "./app";

async function openWithChange(app: TestApp): Promise<void> {
  await app.launch();
  await app.openProject(app.createProject("shop"));
  await app.pick("둘러보기");
  await app.applyStyle("알약");
  await expect(app.page.getByRole("list", { name: "바뀐 파일" }).getByRole("button")).toHaveCount(2);
}

const promptOf = (app: TestApp) => app.page.getByRole("alertdialog", { name: "적용한 변경을 저장할까요?" });

test("패치 파일로 저장하고 닫기: 저장을 취소하면 남고, 저장하면 앱이 꺼진다", async ({ app }) => {
  await openWithChange(app);
  const quit = () => app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  const save = promptOf(app).getByRole("button", { name: "패치 파일로 저장하고 닫기" });

  await app.stubSaveDialog(null);
  await quit();
  await expect(promptOf(app)).toContainText("앱을 끄면");
  await save.click();
  await expect(promptOf(app)).toBeHidden();
  expect(app.events).not.toContain("close:start");

  await app.stubSaveDialog(join(app.root, "없는 폴더", "a.patch"));
  await quit();
  await save.click();
  await expect(promptOf(app)).toBeHidden();
  await expect(app.page.getByRole("status")).toContainText("패치를 저장하지 못했습니다");
  expect(app.events).not.toContain("close:start");

  const file = join(app.root, "result.patch");
  await app.stubSaveDialog(file);
  await quit();
  const closed = app.electron.waitForEvent("close");
  await save.click();
  await closed;
  expect(app.events.at(-1)).toBe("close:done");
  const patch = readFileSync(file, "utf8");
  expect(patch).toContain("diff --git a/shop/src/ui/button.tsx b/shop/src/ui/button.tsx");
  expect(patch).toContain('+      <Button variant="pill-amber">둘러보기</Button>');
});

test("저장하지 않고 닫기: 다른 프로젝트를 열 때 묻고 이어서 연다", async ({ app }) => {
  await openWithChange(app);
  const { page } = app;
  await app.stubFolderDialog(app.createProject("second"));
  await app.press("app", "o", [process.platform === "darwin" ? "meta" : "control"]);
  await expect(promptOf(app)).toContainText("다른 프로젝트를 열면");
  await promptOf(app).getByRole("button", { name: "저장하지 않고 닫기" }).click();
  await expect(page.getByRole("banner")).toContainText("second");
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible();
  expect(app.events).toEqual(["cleanupLeftovers", "open", "close:start", "close:done", "open"]);
});

test("계속 작업: 프로젝트를 닫지 않고, 코드 변경 패널과 명령 팔레트에서 저장할 수 있다", async ({ app }) => {
  await openWithChange(app);
  const { page } = app;
  await page.getByRole("button", { name: "프로젝트 닫기" }).click();
  await expect(promptOf(app)).toContainText("프로젝트를 닫으면");
  await promptOf(app).getByRole("button", { name: "계속 작업" }).click();
  await expect(promptOf(app)).toBeHidden();
  await expect(app.inspector).toContainText("버튼 ‘둘러보기’");

  const first = join(app.root, "panel.patch");
  await app.stubSaveDialog(first);
  await page.getByRole("button", { name: "패치 저장" }).click();
  await expect(page.getByRole("status")).toContainText("패치를 저장했습니다");
  expect(await app.electron.evaluate(() => (globalThis as Record<string, unknown>)["savedDefaultPath"])).toBe(
    "shop-fitting-room.patch",
  );

  const second = join(app.root, "palette.patch");
  await app.stubSaveDialog(second);
  await app.press("app", "p", [process.platform === "darwin" ? "meta" : "control", "shift"]);
  await page.getByPlaceholder("명령 찾기").fill("패치");
  await page.keyboard.press("Enter");
  await expect.poll(() => existsSync(second)).toBe(true);
  expect(readFileSync(second, "utf8")).toBe(readFileSync(first, "utf8"));
});
