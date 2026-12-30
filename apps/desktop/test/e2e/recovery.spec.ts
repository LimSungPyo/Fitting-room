import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./app";
import type { TestApp } from "./app";

async function crashWithChange(app: TestApp): Promise<void> {
  await app.launch();
  await app.openProject(app.createProject("shop"));
  await app.pick("둘러보기");
  await app.applyStyle("알약");
  await expect(app.page.getByRole("button", { name: "되돌리기" })).toBeEnabled();
  await app.kill();
  await app.launch();
}

const recoveryOf = (app: TestApp) => app.page.getByRole("region", { name: "지난번에 저장하지 않은 변경이 있습니다" });

test("앱이 갑자기 꺼지면 다음 실행에서 변경을 알리고 파일로 저장할 수 있다", async ({ app }) => {
  await crashWithChange(app);
  await expect(recoveryOf(app)).toContainText("파일 2개");
  await app.screenshot("21-recovery");
  const file = join(app.root, "recovered.patch");
  await app.stubSaveDialog(file);
  await recoveryOf(app).getByRole("button", { name: "파일로 저장" }).click();
  await expect(recoveryOf(app)).toBeHidden();
  await expect(app.page.getByRole("status")).toContainText("패치를 저장했습니다");
  expect(readFileSync(file, "utf8")).toContain('+      <Button variant="pill-amber">둘러보기</Button>');

  await app.electron.close();
  await app.launch();
  await expect(app.page.getByRole("heading", { name: "프로젝트 열기" })).toBeVisible();
  await expect(recoveryOf(app)).toHaveCount(0);
});

test("남은 변경은 한 번 더 확인한 뒤에 버린다", async ({ app }) => {
  await crashWithChange(app);
  const dialog = app.page.getByRole("alertdialog", { name: "남겨 둔 변경을 버릴까요?" });
  await recoveryOf(app).getByRole("button", { name: "버리기" }).click();
  await dialog.getByRole("button", { name: "남겨 두기" }).click();
  await expect(recoveryOf(app)).toBeVisible();
  await recoveryOf(app).getByRole("button", { name: "버리기" }).click();
  await dialog.getByRole("button", { name: "변경 버리기" }).click();
  await expect(recoveryOf(app)).toBeHidden();
});

test("정리에 실패한 채 답이 없어도 앱은 스스로 꺼진다", async ({ app }) => {
  await app.launch({ FITTING_ROOM_FAKE_CLOSE_FAILS: "1", FITTING_ROOM_AUTO_QUIT_MS: "2000" });
  await app.openProject(app.createProject("shop"));
  const closed = app.electron.waitForEvent("close");
  await app.electron.evaluate(({ app: electronApp }) => electronApp.quit());
  await expect(app.page.getByRole("alert")).toContainText("Docker가 응답하지 않습니다.");
  await closed;
  expect(existsSync(join(app.root, "data"))).toBe(false);
});
