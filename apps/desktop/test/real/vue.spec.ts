import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPicker } from "@fitting-room/picker";
import { expect, test } from "../e2e/app";
import { createVueShop } from "./shop";
import { dragTweak, styleOf } from "./tweak";

const SLOW = { timeout: 90_000 };
const VIEW = "src/views/BoardView.vue";
const BUTTON = "src/components/BaseButton.vue";

test("Vue: Tailwind 없이 원본에 CSS를 적어 화면에 반영하고 되돌린다", async ({ app }) => {
  const shop = await createVueShop(app.root);
  await app.launch({ FITTING_ROOM_FAKES: "" });
  const { page, inspector } = app;
  await app.stubFolderDialog(shop.dir);
  await page.getByRole("button", { name: /^폴더 열기/ }).click();
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible(SLOW);
  await expect.poll(() => app.inTarget<number>("document.querySelectorAll('main button').length").catch(() => 0), SLOW).toBeGreaterThan(80);
  const read = (file: string) => readFileSync(join(shop.dir, file), "utf8");
  const original = [read(VIEW), read(BUTTON)];

  // 화면의 모든 버튼을 원래 줄과 견준다
  const picker = createPicker({
    evaluate: (code) => app.inTarget(code),
    url: `http://localhost:${shop.port}/`,
    pathMappings: [{ container: shop.dir, project: "." }],
    readSource: async (file) => read(file),
  });
  const lab = read("src/components/PlaceLab.vue").split("\n");
  const texts = [...lab.join("\n").matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]!);
  const wrong: string[] = [];
  let checked = 0;
  for (const text of [...texts, "기본 내용"]) {
    const point = await app.inTarget<{ x: number; y: number } | null>(`(() => {
      const found = [...document.querySelectorAll("button")].findLast((item) => item.textContent === ${JSON.stringify(text)} && item.offsetParent);
      if (!found) return null;
      found.scrollIntoView({ block: "center" });
      const { x, y, width, height } = found.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    })()`);
    if (!point) continue;
    checked++;
    const at = (await picker.identify(point))?.chain[0]?.location;
    const file = text === "기본 내용" ? "src/components/PassThrough.vue" : "src/components/PlaceLab.vue";
    const line = read(file).split("\n").findIndex((item) => item.includes(`>${text}<`)) + 1;
    const column = read(file).split("\n")[line - 1]!.lastIndexOf("<button", read(file).split("\n")[line - 1]!.indexOf(`>${text}<`)) + 1;
    if (at?.file !== file || at.line !== line || at.column !== column) wrong.push(`${text}: ${JSON.stringify(at)} ≠ ${file}:${line}:${column}`);
  }
  expect(wrong).toEqual([]);
  expect(checked).toBe(12);
  await app.inTarget("scrollTo(0, 0)");

  const color = (text: string) => () => app.backgroundOf(text);
  const NEON = "rgb(9, 9, 11)";
  const MONO = "rgb(231, 229, 228)";

  // 태그에 바로 적은 버튼
  await app.pick("새로고침");
  await expect(inspector).toContainText(`${VIEW}:17`);
  await inspector.getByRole("radio", { name: /이 버튼만/ }).click();
  await app.applyStyle("네온");
  await expect.poll(color("새로고침"), SLOW).toBe(NEON);
  expect(await color("편집")()).toBe("rgb(255, 255, 255)");

  // 공용 컴포넌트를 쓴 자리 하나. 부모의 scoped CSS가 자식의 맨 바깥 태그에 닿는다
  await app.pick("내보내기");
  await expect(inspector).toContainText("BaseButton · outline");
  await inspector.getByRole("radio", { name: /이 버튼만/ }).click();
  await app.applyStyle("네온");
  await expect.poll(color("내보내기"), SLOW).toBe(NEON);
  expect(await color("임시 저장")()).toBe("rgb(255, 255, 255)");
  await app.screenshot("30-vue-instance");

  // 이어서 같은 종류 전부. slot으로 건넨 버튼도 함께 바뀐다
  await inspector.getByRole("radio", { name: /같은 종류 전부/ }).click();
  await inspector.getByRole("button", { name: "화면에 표시" }).click();
  await expect(inspector.getByText("이 화면에 3곳 표시")).toBeVisible();
  await app.applyStyle("모노");
  for (const text of ["내보내기", "임시 저장", "더 보기"]) await expect.poll(color(text), SLOW).toBe(MONO);
  expect(await color("글쓰기")()).toBe("rgb(36, 89, 214)");

  // 전부. 위험 버튼은 그대로 둔다
  await inspector.getByRole("radio", { name: /모든 버튼/ }).click();
  await app.applyStyle("네온");
  for (const text of ["글쓰기", "더 보기"]) await expect.poll(color(text), SLOW).toBe(NEON);
  expect(await color("모두 삭제")()).toBe("rgb(198, 40, 40)");

  // 세부 조절: 스타일을 입힌 공용 버튼과, 손대지 않은 버튼
  await app.pick("더 보기");
  await inspector.getByRole("radio", { name: /이 버튼만/ }).click();
  const readAll = () => read(VIEW) + read(BUTTON);
  const width = await dragTweak(app, { label: "테두리 두께", text: "더 보기", prop: "borderTopWidth", readCode: readAll });
  expect(await styleOf(app, "글쓰기", "borderTopWidth")()).not.toBe(width);
  await app.pick("편집");
  await dragTweak(app, { label: "좌우 여백", text: "편집", prop: "paddingLeft", readCode: readAll });
  await app.screenshot("32-vue-tweak");
  const adjusted = readAll();
  await page.getByRole("button", { name: "되돌리기" }).click();
  await expect.poll(readAll).not.toBe(adjusted);

  // 라이브러리(vue-router)가 그린 링크
  await app.pick("도움말");
  await expect(inspector).toContainText("src/App.vue:");
  await inspector.getByRole("radio", { name: /이 버튼만/ }).click();
  await app.applyStyle("모노");
  await expect.poll(color("도움말"), SLOW).toBe(MONO);
  await app.screenshot("31-vue-all");
  expect(app.consoleErrors).toEqual([]);

  await page.getByRole("button", { name: "프로젝트 닫기" }).click();
  await page.getByRole("button", { name: "되돌리고 닫기" }).click();
  await expect(page.getByRole("heading", { name: "프로젝트 열기" })).toBeVisible(SLOW);
  expect([read(VIEW), read(BUTTON)]).toEqual(original);
});
