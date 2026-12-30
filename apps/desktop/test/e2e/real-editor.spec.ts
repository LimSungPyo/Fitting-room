import { styles } from "@fitting-room/catalog";
import { expect, test } from "./app";

test("실제 카탈로그의 모양을 미리 보여 주고 실제 편집기로 이어서 적용하고 되돌린다", async ({ app }) => {
  await app.launch({ FITTING_ROOM_FAKES: "runner,picker" });
  await app.openProject(app.createProject("shop"));
  const { page, inspector } = app;
  await app.pick("둘러보기");
  await expect(inspector.getByRole("button", { name: / 적용$/ })).toHaveCount(styles.length);

  // @source가 빠지면 클래스만 있고 모양이 없다.
  const outline = inspector.getByRole("listitem").filter({ has: page.getByText("헤어라인", { exact: true }) }).locator("[data-preview] span");
  await expect(outline).toHaveCSS("border-top-width", "1px");
  await expect(outline).toHaveCSS("padding-left", "24px");
  await app.screenshot("16-real-catalog");

  await app.applyStyle("헤어라인");
  await expect(inspector).toContainText("Button · hairline");
  await app.applyStyle("서리 유리");
  await expect(inspector).toContainText("Button · frost");
  await expect(page.locator(".monaco-diff-editor .line-insert").first()).toBeVisible();
  await app.screenshot("17-real-editor");

  const undo = page.getByRole("button", { name: "되돌리기" });
  await undo.click();
  await expect(inspector).toContainText("Button · hairline");
  await undo.click();
  await expect(inspector).toContainText("Button · secondary");
  await expect(page.getByText("아직 바뀐 코드가 없습니다.")).toBeVisible();
  await expect(undo).toBeDisabled();
});

test("실제 picker가 코드 위치를 찾지 못하면 이유를 보여 주고 적용을 막는다", async ({ app }) => {
  // 가짜 페이지는 React로 그리지 않아서 어떤 요소의 위치도 알 수 없다.
  await app.launch({ FITTING_ROOM_FAKES: "runner" });
  await app.openProject(app.createProject("shop"));
  expect(await app.inTarget("typeof window.__fittingRoomPicker")).toBe("object");
  await app.pick("둘러보기");
  await expect(app.inspector.getByRole("alert")).toContainText("원본 위치를 찾지 못했습니다.");
  await expect(app.inspector.getByRole("button", { name: / 적용$/ })).toHaveCount(0);
  await app.screenshot("18-not-located");
  await app.inspector.getByRole("button", { name: "화면 새로 고침" }).click();
  await expect.poll(() => app.inTarget("typeof window.__fittingRoomPicker").catch(() => "")).toBe("object");
});
