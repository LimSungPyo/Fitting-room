import { expect, test } from "./app";

test("실제 카탈로그의 모양을 미리 보여 주고 실제 편집기로 이어서 적용하고 되돌린다", async ({ app }) => {
  await app.launch({ FITTING_ROOM_FAKES: "" });
  await app.openProject(app.createProject("shop"));
  const { page, inspector } = app;
  await app.pick("둘러보기");
  await expect(inspector.getByRole("button", { name: / 적용$/ })).toHaveCount(10);

  // @source가 빠지면 클래스만 있고 모양이 없다.
  const outline = inspector.getByRole("listitem").filter({ hasText: "헤어라인" }).locator("[data-preview] span");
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
