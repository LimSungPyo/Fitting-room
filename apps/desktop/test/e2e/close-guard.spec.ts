import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./app";
import type { TestApp } from "./app";

const PAGE = "app/page.tsx";
const APPLIED = '<Button variant="pill-amber">둘러보기</Button>';

async function openWithChange(app: TestApp): Promise<string> {
  await app.launch();
  const dir = app.createProject("shop");
  await app.openProject(dir);
  await app.pick("둘러보기");
  await app.applyStyle("알약");
  await expect(app.page.getByRole("list", { name: "바뀐 파일" }).getByRole("button")).toHaveCount(2);
  expect(readFileSync(join(dir, PAGE), "utf8")).toContain(APPLIED);
  return dir;
}

const promptOf = (app: TestApp) => app.page.getByRole("alertdialog", { name: "바꾼 코드를 그대로 둘까요?" });

test("되돌리고 닫기: 되돌리지 못하면 남고, 직접 고친 코드는 두고 앱이 바꾼 줄만 되돌린다", async ({ app }) => {
  await app.launch({ FITTING_ROOM_FAKES: "runner,picker" });
  const dir = app.createProject("shop");
  await app.openProject(dir);
  await app.pick("둘러보기");
  await app.applyStyle("캡슐");
  await expect(app.inspector).toContainText("Button · capsule");
  const quit = () => app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  const revert = promptOf(app).getByRole("button", { name: "되돌리고 닫기" });
  const file = join(dir, PAGE);
  const applied = readFileSync(file, "utf8");

  writeFileSync(file, applied.replace('variant="capsule"', 'variant="capsule" disabled'));
  await quit();
  await expect(promptOf(app)).toContainText("앱을 끄면");
  await app.screenshot("24-close-prompt");
  await revert.click();
  await expect(promptOf(app)).toBeHidden();
  await expect(app.page.getByRole("status")).toContainText("되돌리지 못했습니다");
  expect(app.events).not.toContain("close:start");

  writeFileSync(file, applied.replace("오늘의 원두", "내일의 원두"));
  await quit();
  const closed = app.electron.waitForEvent("close");
  await revert.click();
  await closed;
  expect(app.events.at(-1)).toBe("close:done");
  const page = readFileSync(file, "utf8");
  expect(page).toContain("내일의 원두");
  expect(page).toContain('<Button variant="secondary">둘러보기</Button>');
  expect(readFileSync(join(dir, "src/ui/button.tsx"), "utf8")).not.toContain("capsule");
});

test("그대로 두고 닫기: 다른 프로젝트를 열 때 묻고 이어서 연다", async ({ app }) => {
  const dir = await openWithChange(app);
  const { page } = app;
  await app.stubFolderDialog(app.createProject("second"));
  await app.press("app", "o", [process.platform === "darwin" ? "meta" : "control"]);
  await expect(promptOf(app)).toContainText("다른 프로젝트를 열면");
  await promptOf(app).getByRole("button", { name: "그대로 두고 닫기" }).click();
  await expect(page.getByRole("banner")).toContainText("second");
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible();
  expect(app.events).toEqual(["cleanupLeftovers", "open", "close:start", "close:done", "open"]);
  expect(readFileSync(join(dir, PAGE), "utf8")).toContain(APPLIED);
});

test("계속 작업: 프로젝트를 닫지 않고 고른 요소도 그대로 둔다", async ({ app }) => {
  await openWithChange(app);
  await app.page.getByRole("button", { name: "프로젝트 닫기" }).click();
  await expect(promptOf(app)).toContainText("프로젝트를 닫으면");
  await promptOf(app).getByRole("button", { name: "계속 작업" }).click();
  await expect(promptOf(app)).toBeHidden();
  await expect(app.inspector).toContainText("버튼 ‘둘러보기’");
});
