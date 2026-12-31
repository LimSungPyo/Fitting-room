import { expect } from "../e2e/app";
import type { TestApp } from "../e2e/app";

const SLOW = { timeout: 90_000 };

export async function openTweaks({ inspector }: TestApp): Promise<void> {
  const header = inspector.getByRole("button", { name: /^세부 조절/ });
  if ((await header.getAttribute("aria-expanded")) === "false") await header.click();
}

export const styleOf = (app: TestApp, text: string, prop: string) => () =>
  app.inTarget<string>(`getComputedStyle([...document.querySelectorAll("button, a")].find((item) => item.textContent.trim() === ${JSON.stringify(text)}))[${JSON.stringify(prop)}]`).catch(() => "");

/** 마우스로 끌어 화면에서만 바뀌는지 보고, 놓은 뒤 코드가 화면에 나타날 때까지 기다린다 */
export async function dragTweak(app: TestApp, { label, text, prop, readCode }: { label: string; text: string; prop: string; readCode: () => string }): Promise<string> {
  await openTweaks(app);
  const slider = app.inspector.getByRole("slider", { name: label });
  await slider.scrollIntoViewIfNeeded();
  const original = await styleOf(app, text, prop)();
  const code = readCode();
  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  await app.page.mouse.move(box.x + box.width * 0.4, y);
  await app.page.mouse.down();
  await app.page.mouse.move(box.x + box.width * 0.6, y, { steps: 5 });
  await app.page.mouse.move(box.x + box.width * 0.75, y, { steps: 5 });
  const value = Number(await slider.inputValue());
  // 줄여 보는 화면에서는 테두리 두께가 실제 픽셀에 맞춰 조금 작게 읽힌다
  const distance = async () => Math.abs(Number.parseFloat(await styleOf(app, text, prop)()) - value);
  await expect.poll(distance).toBeLessThan(1);
  const shown = await styleOf(app, text, prop)();
  expect(shown).not.toBe(original);
  expect(readCode()).toBe(code);
  await app.page.mouse.up();
  await expect.poll(readCode, SLOW).not.toBe(code);
  // 미리보기를 걷은 뒤에도 코드가 준 같은 값이 보인다
  await expect.poll(() => app.inTarget(`[...document.querySelectorAll("button, a")].find((item) => item.textContent.trim() === ${JSON.stringify(text)}).style.length`), SLOW).toBe(0);
  expect(await styleOf(app, text, prop)()).toBe(shown);
  return shown;
}
