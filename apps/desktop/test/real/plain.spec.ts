import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "../e2e/app";
import { createPlainShop } from "./shop";
import { dragTweak, styleOf } from "./tweak";

const SLOW = { timeout: 90_000 };

test("Tailwind 없는 React: 일반 CSS로 고치고, 되돌리면 만든 파일도 없앤다", async ({ app }) => {
  const dir = await createPlainShop(app.root);
  await app.launch({ FITTING_ROOM_FAKES: "" });
  const { page, inspector } = app;
  await app.stubFolderDialog(dir);
  await page.getByRole("button", { name: /^폴더 열기/ }).click();
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible(SLOW);
  await expect.poll(() => app.inTarget<number>("document.querySelectorAll('main button').length").catch(() => 0), SLOW).toBe(4);
  const color = (text: string) => () => app.backgroundOf(text);
  const NEON = "rgb(9, 9, 11)";
  const MONO = "rgb(231, 229, 228)";
  const before = readFileSync(join(dir, "src/app.jsx"), "utf8");

  await app.pick("닫기");
  await inspector.getByRole("radio", { name: /이 버튼만/ }).click();
  await app.applyStyle("네온");
  await expect.poll(color("닫기"), SLOW).toBe(NEON);
  expect(existsSync(join(dir, "src/fitting-room.css"))).toBe(true);

  await app.pick("저장");
  await inspector.getByRole("radio", { name: /모든 버튼/ }).click();
  await app.applyStyle("모노");
  for (const text of ["저장", "복사"]) await expect.poll(color(text), SLOW).toBe(MONO);
  expect(await color("삭제")()).toBe("rgb(200, 0, 0)");
  await inspector.getByRole("radio", { name: /이 버튼만/ }).click();
  await app.applyStyle("네온");
  await expect.poll(color("저장"), SLOW).toBe(NEON);
  expect(await color("복사")()).toBe(MONO);

  await app.pick("복사");
  await inspector.getByRole("radio", { name: /모든 버튼/ }).click();
  const code = () => readFileSync(join(dir, "src/button.jsx"), "utf8") + readFileSync(join(dir, "src/button.module.css"), "utf8");
  const padding = await dragTweak(app, { label: "좌우 여백", text: "복사", prop: "paddingLeft", readCode: code });
  await expect.poll(styleOf(app, "저장", "paddingLeft")).toBe(padding);
  expect(await styleOf(app, "삭제", "paddingLeft")()).toBe("16px");

  await page.getByRole("button", { name: "프로젝트 닫기" }).click();
  await page.getByRole("button", { name: "되돌리고 닫기" }).click();
  await expect(page.getByRole("heading", { name: "프로젝트 열기" })).toBeVisible(SLOW);
  expect(readFileSync(join(dir, "src/app.jsx"), "utf8")).toBe(before);
  expect(existsSync(join(dir, "src/fitting-room.css"))).toBe(false);
});
