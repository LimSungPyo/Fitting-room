import { styles } from "@fitting-room/catalog";
import { expect, test } from "./app";

test("실제 카탈로그의 모양을 미리 보여 주고 실제 편집기로 이어서 적용하고 되돌린다", async ({ app }) => {
  await app.launch({ FITTING_ROOM_FAKES: "runner,picker" });
  await app.openProject(app.createProject("shop"));
  const { page, inspector } = app;
  await app.pick("둘러보기");
  await expect(inspector.getByRole("button", { name: / 적용$/ })).toHaveCount(styles.length);

  // @source가 빠지면 클래스만 있고 모양이 없다.
  const outline = inspector.getByRole("listitem").filter({ has: page.getByText("헤어라인", { exact: true }) }).locator("[data-preview] button > span > span");
  await expect(outline).toHaveCSS("border-top-width", "1px");
  await expect(outline).toHaveCSS("padding-left", "24px");
  // 설명 없이 모양과 이름만 있고, 어떤 모양도 타일 밖으로 잘리지 않는다
  await expect(inspector.getByText(styles[0]!.description, { exact: true })).toHaveCount(0);
  const cut: string[] = [];
  for (const item of await inspector.getByRole("list", { name: "스타일" }).getByRole("listitem").all()) {
    await item.scrollIntoViewIfNeeded();
    await expect.poll(() => item.evaluate((li) => (li.querySelector("[data-preview] button > span") as HTMLElement).offsetWidth)).toBeGreaterThan(0);
    const fits = () => item.evaluate((li) => {
      const tile = li.querySelector("[data-preview]")!.getBoundingClientRect();
      const inner = li.querySelector("[data-preview] button > span")!.getBoundingClientRect();
      return inner.left >= tile.left && inner.right <= tile.right && inner.top >= tile.top && inner.bottom <= tile.bottom;
    });
    await expect.poll(fits, { timeout: 1000 }).toBe(true).catch(async () => cut.push(await item.innerText()));
  }
  expect(cut).toEqual([]);
  await inspector.getByRole("list", { name: "스타일" }).evaluate((list) => list.scrollIntoView());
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

test("세부 조절: 화살표로 이어서 옮긴 것은 한 번에 적고, 되돌리기 한 번으로 돌아간다", async ({ app }) => {
  await app.launch({ FITTING_ROOM_FAKES: "runner,picker" });
  await app.openProject(app.createProject("shop"));
  const { page, inspector } = app;
  await app.pick("둘러보기");
  await inspector.getByRole("button", { name: /^세부 조절/ }).click();
  const slider = inspector.getByRole("slider", { name: "좌우 여백" });
  await expect(slider).toBeEnabled();
  const before = Number(await slider.inputValue());
  await app.screenshot("22-tweak-open");
  await slider.focus();
  for (let index = 0; index < 5; index += 1) await page.keyboard.press("ArrowRight");
  await expect(inspector).toContainText("Button · secondaryCustom");
  await expect(slider).toBeFocused();
  await expect(slider).toHaveValue(String(before + 5));
  const undo = page.getByRole("button", { name: "되돌리기" });
  await undo.click();
  await expect(inspector).toContainText("Button · secondary");
  await expect(page.getByText("아직 바뀐 코드가 없습니다.")).toBeVisible();
  await expect(undo).toBeDisabled();

  // 테두리가 없으면 색을 고를 수 없고, 글자가 묻히면 알린다
  await inspector.getByLabel("글자색").fill("#f5f5f5");
  await inspector.getByLabel("바탕색", { exact: true }).fill("#ffffff");
  await expect(inspector.getByText(/읽기 어려울 수 있습니다/)).toBeVisible();
  await app.screenshot("23-tweak-contrast");
  await inspector.getByLabel("글자색").fill("#111111");
  await expect(inspector.getByText(/읽기 어려울 수 있습니다/)).toBeHidden();
  expect(app.consoleErrors).toEqual([]);
});
