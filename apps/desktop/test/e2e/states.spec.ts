import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./app";

const MOD = process.platform === "darwin" ? "meta" : "control";

test("열지 못하면 이유를 보여 주고 다시 시도할 수 있다", async ({ app }) => {
  await app.launch();
  const { page } = app;
  const dir = app.createProject("no-frontend", false);
  await app.stubFolderDialog(dir);
  await app.press("app", "o", [MOD]);
  await expect(page.getByRole("heading", { name: "프로젝트를 열지 못했습니다" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("React 프론트엔드를 찾지 못했습니다");
  await app.screenshot("07-open-failed");

  writeFileSync(join(dir, "package.json"), "{}\n");
  await page.getByRole("button", { name: "다시 시도" }).click();
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible();
});

test("프론트엔드가 여러 개면 고르게 하고, 다음에는 고른 것을 바로 연다", async ({ app }) => {
  await app.launch();
  const { page } = app;
  const root = app.createProject("mono", false);
  for (const name of ["admin", "web"]) {
    mkdirSync(join(root, "apps", name), { recursive: true });
    writeFileSync(join(root, "apps", name, "package.json"), "{}\n");
  }
  await app.stubFolderDialog(root);
  await page.getByRole("button", { name: /^폴더 열기/ }).click();
  const question = page.getByRole("region", { name: "어느 화면을 열까요?" });
  await expect(question.getByRole("button")).toHaveCount(2);
  await app.screenshot("22-choose-frontend");
  await question.getByRole("button", { name: /apps\/web/ }).click();
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("web");
  await page.getByRole("button", { name: "프로젝트 닫기" }).click();
  await page.getByRole("button", { name: new RegExp(`${root}/apps/web`) }).first().click();
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible();
});

test("패키지가 없으면 설치할지 묻고, 취소하면 시작 화면으로 돌아온다", async ({ app }) => {
  await app.launch();
  const { page } = app;
  await app.stubFolderDialog(app.createProject("not-installed"));
  await page.getByRole("button", { name: /^폴더 열기/ }).click();
  const question = page.getByRole("region", { name: "패키지를 설치할까요?" });
  await expect(question).toContainText("npm install");
  await app.screenshot("23-install");
  await page.getByRole("button", { name: "취소" }).click();
  await expect(page.getByRole("heading", { name: "프로젝트 열기" })).toBeVisible();
  expect(app.events.at(-1)).toBe("open:aborted");
  await page.getByRole("button", { name: /^폴더 열기/ }).click();
  await question.getByRole("button", { name: "설치하고 열기" }).click();
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible();
});

test("고를 수 없는 범위는 이유를 보여 주고, 버튼이 아니면 적용을 막는다", async ({ app }) => {
  await app.launch({}, "light");
  await app.openProject(app.createProject("shop"));
  const { inspector } = app;

  await app.pick("다시 담기");
  await expect(inspector.getByRole("radio", { name: /같은 종류 전부/ })).toBeDisabled();
  await expect(inspector).toContainText("공용 버튼을 쓰지 않고 직접 만든 버튼이라 같은 종류를 알 수 없습니다.");
  await app.screenshot("08-scope-unavailable-light");
  await app.applyStyle("알약");
  await expect.poll(() => app.inTarget("document.querySelectorAll('.rounded-full').length")).toBe(1);
  await expect(app.page.locator(".monaco-diff-editor .line-insert").first()).toBeVisible();
  await expect(app.page.locator(".monaco-diff-editor")).not.toContainText("hidden lines");
  await app.screenshot("09-applied-light");

  // 넓은 범위를 고른 뒤 그 범위를 못 쓰는 요소를 고르면, 다른 범위로 바꾸지 않고 다시 묻는다.
  await app.pick("둘러보기");
  await inspector.getByRole("radio", { name: /같은 종류 전부/ }).click();
  await app.pick("다시 담기");
  await expect(inspector).toContainText("위에서 적용 범위를 먼저 고르세요.");
  await expect(inspector.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "잉크 외곽선 적용" })).toBeDisabled();

  await app.pick("오늘의 원두");
  await expect(inspector).toContainText("무엇인지 알 수 없는 요소");
  await expect(inspector.getByRole("button", { name: / 적용$/ })).toHaveCount(0);
  await expect(inspector.getByText("버튼이 아니라서 바꿀 수 있는 스타일이 없습니다.")).toHaveCount(1);
  await app.screenshot("10-unknown-light");
});

test("선택 모드는 대상 화면의 Esc로 끝난다", async ({ app }) => {
  await app.launch();
  await app.openProject(app.createProject("shop"));
  const button = app.page.getByRole("button", { name: "고르는 중" });
  await app.press("target", "c", [MOD, "shift"]);
  await expect(button).toBeVisible();
  await app.waitForPicking();
  await app.press("target", "Escape");
  await expect(button).toBeHidden();
});

test("폭 전환, 패널 접기, 최근 프로젝트가 다음 실행까지 남는다", async ({ app }) => {
  await app.launch();
  const dir = app.createProject("shop");
  await app.openProject(dir);
  const { page } = app;
  await page.getByRole("radio", { name: "태블릿" }).click();
  await expect.poll(() => app.targetView().then((view) => view.width)).toBe(768);
  await expect.poll(() => app.inTarget("innerWidth")).toBe(768);
  await page.getByRole("button", { name: "왼쪽 패널 보이기/숨기기" }).click();
  await expect(app.inspector).toBeHidden();
  await app.press("target", "j", [MOD]);
  await expect(page.getByRole("tab", { name: "실행 로그" })).toBeHidden();
  await page.waitForTimeout(500);
  await app.electron.close();

  await app.launch();
  await app.page.getByRole("button", { name: new RegExp(`^shop.*${dir}`) }).click();
  await expect(app.page.getByText("실행 중", { exact: true })).toBeVisible();
  await expect(app.page.getByRole("radio", { name: "태블릿" })).toBeChecked();
  await expect(app.inspector).toBeHidden();
  await expect(app.page.getByRole("tab", { name: "실행 로그" })).toBeHidden();

  await app.page.getByRole("button", { name: "프로젝트 닫기" }).click();
  rmSync(dir, { recursive: true });
  await expect(app.page.getByRole("heading", { name: "프로젝트 열기" })).toBeVisible();
});

test("대상 화면은 격리되고 프로젝트 밖으로 나가지 못한다", async ({ app }) => {
  await app.launch();
  await app.openProject(app.createProject("shop"));
  const { page } = app;
  const home = await app.inTarget<string>("location.href");

  expect(await app.inTarget("[typeof window.fittingRoom, typeof require, typeof process].join()")).toBe(
    "undefined,undefined,undefined",
  );
  await app.clickInTarget("원두 이야기");
  await expect(page.getByRole("status")).toContainText("프로젝트 밖으로 이동하려 해서 막았습니다");
  expect(await app.inTarget("window.open('https://example.com/') === null")).toBe(true);
  await expect(page.getByRole("status")).toContainText("새 창을 열려 해서 막았습니다");
  expect(await app.inTarget("location.href")).toBe(home);
  expect(await app.inTarget("Notification.requestPermission()")).toBe("denied");
  expect(await app.inTarget("navigator.permissions.query({ name: 'geolocation' }).then((result) => result.state)")).toBe("denied");
  expect(await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
});

test("앱 화면은 CSP로 바깥 스크립트를 막고 잘못된 입력을 거절한다", async ({ app }) => {
  await app.launch();
  const { page } = app;
  const policy = await page.evaluate(async () => (await fetch(location.href)).headers.get("content-security-policy"));
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("script-src 'self';");
  const inlineRan = await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.injected = true";
    document.head.append(script);
    return "injected" in window;
  });
  expect(inlineRan).toBe(false);
  const rejected = await page.evaluate(() => {
    const { fittingRoom } = window as unknown as { fittingRoom: Record<string, (input: unknown) => Promise<void>> };
    const inputs: [string, unknown][] = [
      ["openRecent", "../상대/경로"],
      ["setDevice", "watch"],
      ["applyStyle", { styleId: "x", scope: "everything" }],
      ["setTargetBounds", { x: -1, y: 0, width: 1, height: 1 }],
    ];
    return Promise.all(inputs.map(([method, input]) => fittingRoom[method]!(input).then(() => false, () => true)));
  });
  expect(rejected).toEqual([true, true, true, true]);
});

test("여는 도중 앱을 끄면 하던 일을 멈추고 정리한 뒤 끝난다", async ({ app }) => {
  await app.launch();
  await app.stubFolderDialog(app.createProject("shop"));
  await app.page.getByRole("button", { name: /^폴더 열기/ }).click();
  await expect(app.page.getByRole("heading", { name: "shop 여는 중" })).toBeVisible();
  const closed = app.electron.waitForEvent("close");
  await app.electron.evaluate(({ app: electronApp }) => electronApp.quit());
  await expect(app.page.getByRole("heading", { name: "정리 중" })).toBeVisible();
  await closed;
  expect(app.events).toEqual(["cleanupLeftovers", "open", "open:aborted"]);
});

test("여는 도중 취소하면 시작 화면으로 돌아오고 다시 열 수 있다", async ({ app }) => {
  await app.launch({ FITTING_ROOM_FAKE_STEP_MS: "600" });
  const { page } = app;
  await app.stubFolderDialog(app.createProject("shop"));
  await page.getByRole("button", { name: /^폴더 열기/ }).click();
  await page.getByRole("button", { name: "취소" }).click();
  await expect(page.getByRole("heading", { name: "개발 서버를 끄고 있습니다" })).toBeVisible();
  await app.screenshot("14-canceling");
  await expect(page.getByRole("heading", { name: "프로젝트 열기" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(app.events).toEqual(["cleanupLeftovers", "open", "open:aborted"]);
  await page.getByRole("button", { name: /^폴더 열기/ }).click();
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible();
});
