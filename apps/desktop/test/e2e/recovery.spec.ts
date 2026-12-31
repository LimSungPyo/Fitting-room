import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./app";
import type { TestApp } from "./app";

async function crashWithChange(app: TestApp): Promise<string> {
  await app.launch();
  const dir = app.createProject("shop");
  await app.openProject(dir);
  await app.pick("둘러보기");
  await app.applyStyle("알약");
  await expect(app.page.getByRole("button", { name: "되돌리기" })).toBeEnabled();
  await app.kill();
  await app.launch();
  return join(dir, "app/page.tsx");
}

const recoveryOf = (app: TestApp) => app.page.getByRole("region", { name: "지난번에 바꾼 코드가 남아 있습니다" });

test("앱이 갑자기 꺼지면 다음 실행에서 알리고 되돌릴 수 있다", async ({ app }) => {
  const file = await crashWithChange(app);
  await expect(recoveryOf(app)).toContainText("파일 2개");
  await app.screenshot("21-recovery");
  expect(readFileSync(file, "utf8")).toContain("pill-amber");
  await recoveryOf(app).getByRole("button", { name: "되돌리기" }).click();
  await expect(recoveryOf(app)).toBeHidden();
  await expect(app.page.getByRole("status")).toContainText("되돌렸습니다");
  expect(readFileSync(file, "utf8")).not.toContain("pill-amber");

  await app.electron.close();
  await app.launch();
  await expect(app.page.getByRole("heading", { name: "프로젝트 열기" })).toBeVisible();
  await expect(recoveryOf(app)).toHaveCount(0);
});

test("그대로 두면 알림만 사라지고 코드는 남는다", async ({ app }) => {
  const file = await crashWithChange(app);
  await recoveryOf(app).getByRole("button", { name: "그대로 두기" }).click();
  await expect(recoveryOf(app)).toBeHidden();
  expect(readFileSync(file, "utf8")).toContain("pill-amber");
});

test("정리에 실패한 채 답이 없어도 앱은 스스로 꺼진다", async ({ app }) => {
  await app.launch({ FITTING_ROOM_FAKE_CLOSE_FAILS: "1", FITTING_ROOM_AUTO_QUIT_MS: "2000" });
  await app.openProject(app.createProject("shop"));
  const closed = app.electron.waitForEvent("close");
  await app.electron.evaluate(({ app: electronApp }) => electronApp.quit());
  await expect(app.page.getByRole("alert")).toContainText("개발 서버를 끄지 못했습니다.");
  await closed;
  expect(existsSync(join(app.root, "data"))).toBe(false);
});
