import { expect, test } from "./app";

const MOD = process.platform === "darwin" ? "meta" : "control";

test("키보드만으로 열고, 고르고, 적용하고, 되돌린다", async ({ app }) => {
  await app.launch();
  const { page, inspector } = app;
  await app.stubFolderDialog(app.createProject("shop"));
  await app.press("app", "o", [MOD]);
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible();
  await expect.poll(() => app.inTarget("document.readyState").catch(() => "")).toBe("complete");

  await app.press("app", "c", [MOD, "shift"]);
  await expect(page.getByText("Tab으로 옮기고 Enter로 고릅니다")).toBeVisible();
  await app.waitForPicking();
  await app.press("target", "Tab");
  await app.press("target", "Tab");
  await expect.poll(() => app.inTarget("document.activeElement.textContent")).toBe("둘러보기");
  await app.screenshot("11-selecting-keyboard");
  await app.press("target", "Enter");
  await expect(inspector).toContainText("버튼 ‘둘러보기’");
  await expect(inspector).toBeFocused();

  await inspector.getByRole("radio", { name: /이 버튼만/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(inspector.getByRole("radio", { name: /같은 종류 전부/ })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(inspector.getByRole("button", { name: /^세부 조절/ })).toBeFocused();
  // 조건 묶음은 Tab으로 하나씩만 거친다.
  await page.keyboard.press("Tab");
  await expect(inspector.getByRole("textbox", { name: "스타일 이름" })).toBeFocused();
  for (let index = 0; index < 4; index += 1) await page.keyboard.press("Tab");
  await expect(inspector.getByRole("button", { name: "잉크 외곽선 적용" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => app.inTarget("document.querySelectorAll('.rounded-none').length")).toBe(2);
  // 화면이 먼저 바뀌고 적용 작업은 조금 뒤에 끝난다. 그 전의 되돌리기는 받지 않는다.
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeEnabled();
  // 상태가 바뀔 때마다 패널 맨 위로 초점을 되돌리면 하던 자리를 잃는다.
  await expect(inspector.getByRole("button", { name: "잉크 외곽선 적용" })).toBeFocused();
  await app.press("app", "z", [MOD]);
  await expect.poll(() => app.inTarget("document.querySelectorAll('.rounded-none').length")).toBe(0);

  await app.press("app", "F6");
  await app.press("target", "F6");
  await expect(page.locator('[data-region="bottom"]')).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("tab", { name: /코드 변경/ })).toBeFocused();

  const separator = page.getByRole("separator", { name: "왼쪽 패널 크기" });
  const width = () => inspector.boundingBox().then((box) => box!.width);
  const before = await width();
  await separator.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(width).toBeGreaterThan(before);
});

test("명령 팔레트가 열리면 대상 화면이 비켜나고, 닫으면 돌아온다", async ({ app }) => {
  await app.launch();
  await app.openProject(app.createProject("shop"));
  const { page } = app;
  await expect.poll(() => app.targetView().then((view) => view.visible)).toBe(true);
  await app.press("target", "p", [MOD, "shift"]);
  const input = page.getByPlaceholder("명령 찾기");
  await expect(input).toBeFocused();
  expect((await app.targetView()).visible).toBe(false);
  await expect(page.locator('[data-region="target"] img')).toBeVisible();
  await app.screenshot("12-palette");

  await input.fill("모바일");
  await page.keyboard.press("Enter");
  await expect.poll(() => app.targetView()).toEqual({ visible: true, width: 390, zoom: 1 });
  await expect(page.locator('[data-region="target"] img')).toHaveCount(0);
  await app.screenshot("13-mobile");
});

test("닫기 확인은 '계속 작업'에 초점이 있고, Enter와 Esc 모두 닫지 않는다", async ({ app }) => {
  await app.launch();
  await app.openProject(app.createProject("shop"));
  const { page } = app;
  await app.pick("둘러보기");
  await app.applyStyle("알약");
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeEnabled();

  const prompt = page.getByRole("alertdialog", { name: "바꾼 코드를 그대로 둘까요?" });
  for (const key of ["Enter", "Escape"]) {
    await app.electron.evaluate(({ app: electronApp }) => electronApp.quit());
    await expect(prompt.getByRole("button", { name: "계속 작업" })).toBeFocused();
    expect((await app.targetView()).visible).toBe(false);
    if (key === "Enter") await app.screenshot("15-close-prompt");
    await page.keyboard.press(key);
    await expect(prompt).toBeHidden();
    await expect.poll(() => app.targetView().then((view) => view.visible)).toBe(true);
  }
  expect(app.events).toEqual(["cleanupLeftovers", "open"]);
});
