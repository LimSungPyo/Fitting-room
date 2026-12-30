import { expect, test } from "./app";

const MOD = process.platform === "darwin" ? "meta" : "control";

test("폴더 열기부터 스타일 적용, 되돌리기, 종료까지 이어진다", async ({ app }) => {
  await app.launch({ FITTING_ROOM_FAKE_STEP_MS: "1200", FITTING_ROOM_FAKE_NOTICE: "3000번 포트를 다른 프로그램이 쓰고 있어 3001번으로 열었습니다." });
  const { page, inspector } = app;
  expect(app.events).toEqual(["cleanupLeftovers"]);
  await expect(page.getByText("아직 연 프로젝트가 없습니다.")).toBeVisible();
  await app.screenshot("01-start");

  await app.stubFolderDialog(app.createProject("coffee-shop"));
  await page.getByRole("button", { name: /^폴더 열기/ }).click();
  await expect(page.getByRole("heading", { name: "coffee-shop 여는 중" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "개발 서버 시작" })).toContainText("진행 중");
  await expect(page.getByText("▲ Next.js")).toBeVisible();
  await app.screenshot("02-opening");

  await expect(page.getByText("실행 중", { exact: true })).toBeVisible();
  await expect(page.getByText(/^http:\/\/localhost:46\d{3}$/)).toBeVisible();
  await expect(page.getByText("3000번 포트를 다른 프로그램이")).toBeVisible();
  await expect.poll(() => app.targetView().then((view) => view.visible)).toBe(true);
  await expect.poll(() => app.inTarget("document.querySelector('h1')?.textContent").catch(() => "")).toBe("오늘의 원두");
  await app.screenshot("03-ready-empty");

  await app.pick("둘러보기");
  await expect(inspector).toContainText("src/ui/button.tsx:12");
  await expect(inspector).toContainText("app/page.tsx:8");
  await expect(inspector.getByRole("radio")).toHaveCount(3);
  await expect(inspector.getByRole("radio", { name: /이 버튼만/ })).toBeChecked();
  await expect(inspector).toContainText("같은 종류 전부2곳");
  await expect(inspector.getByRole("button", { name: / 적용$/ })).toHaveCount(3);
  await app.screenshot("04-picked");

  await app.applyStyle("눌리는 버튼");
  await expect(page.getByRole("list", { name: "바뀐 파일" }).getByRole("button")).toHaveCount(2);
  await expect(page.locator(".monaco-diff-editor .view-line").filter({ hasText: "press-3d" }).first()).toBeVisible();
  await expect
    .poll(() => app.inTarget("document.querySelectorAll('[data-variant=\"press-3d\"]').length"))
    .toBe(1);
  await expect(page.locator(".monaco-diff-editor .line-insert").first()).toBeVisible();
  await app.screenshot("05-applied-diff");

  // 코드가 바뀐 뒤에도 고른 요소를 그대로 이어서 고칠 수 있어야 한다.
  await expect(inspector).toContainText("Button · press-3d");
  await expect(inspector).toContainText("src/ui/button.tsx:13");
  await inspector.getByRole("radio", { name: /모든 버튼/ }).click();
  await app.applyStyle("알약");
  await expect.poll(() => app.inTarget("document.querySelectorAll('.rounded-full').length")).toBe(2);

  await app.press("target", "z", [MOD]);
  await expect.poll(() => app.inTarget("document.querySelectorAll('.rounded-full').length")).toBe(0);
  await app.press("app", "z", [MOD, "shift"]);
  await expect.poll(() => app.inTarget("document.querySelectorAll('.rounded-full').length")).toBe(2);
  await page.getByRole("button", { name: "되돌리기" }).click();
  await expect.poll(() => app.inTarget("document.querySelectorAll('.rounded-full').length")).toBe(0);
  await page.getByRole("button", { name: "되돌리기" }).click();
  await expect(page.getByText("아직 바뀐 코드가 없습니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeDisabled();

  expect(app.consoleErrors).toEqual([]);
  const closed = app.electron.waitForEvent("close");
  await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect(page.getByRole("heading", { name: "정리 중" })).toBeVisible();
  expect(app.events.at(-1)).toBe("close:start");
  await app.screenshot("06-shutting-down");
  await closed;
  expect(app.events).toEqual(["cleanupLeftovers", "open", "close:start", "close:done"]);
});
