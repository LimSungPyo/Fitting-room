import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { expect, test } from "../e2e/app";
import type { TestApp } from "../e2e/app";
import {
  cacheIds, containersOf, createRepository, expectSessionGone, git, imagesOf, removeImages, sessionIds, volumesInUse,
} from "./support";
import type { Repository } from "./support";

// 첫 시험이 만든 이미지를 뒤의 시험이 다시 쓴다.
test.describe.configure({ mode: "serial" });

const USER_DATA_DIR = join(homedir(), ".fitting-room");
const REAL = { FITTING_ROOM_FAKES: "" };
let repository: Repository;
let caches: string[];
let hadUserDataDir: boolean;

test.beforeAll(() => {
  hadUserDataDir = existsSync(USER_DATA_DIR);
  caches = cacheIds();
  repository = createRepository();
});

test.afterAll(() => {
  if (!repository) return;
  removeImages(repository);
  rmSync(repository.base, { recursive: true, force: true });
});

const dataDirOf = (app: TestApp) => join(app.root, "data");

async function open(app: TestApp): Promise<string> {
  await app.stubFolderDialog(repository.shop);
  await app.page.getByRole("button", { name: /^폴더 열기/ }).click();
  await expect(app.page.getByText("실행 중", { exact: true })).toBeVisible({ timeout: 330_000 });
  await expect
    .poll(() => app.inTarget("document.querySelectorAll('main button').length").catch(() => 0), { timeout: 60_000 })
    .toBe(8);
  const ids = sessionIds(dataDirOf(app));
  expect(ids).toHaveLength(1);
  expect(containersOf(ids[0]!)).toHaveLength(1);
  return ids[0]!;
}

/** 실제로 그려진 모양. 마우스를 치워 hover 모양이 섞이지 않게 한다. */
async function lookOf(app: TestApp, text: string): Promise<string> {
  await app.electron.evaluate(({ webContents }) => {
    const target = webContents.getAllWebContents().find((item) => item.getURL().startsWith("http://localhost:"))!;
    target.sendInputEvent({ type: "mouseMove", x: 2, y: 2 });
  });
  return app.inTarget<string>(`(() => {
    const element = [...document.querySelectorAll("main button")].find((item) => item.textContent.trim() === ${JSON.stringify(text)});
    const style = getComputedStyle(element);
    return ["color", "backgroundColor", "borderTopWidth", "borderTopColor", "borderRadius", "boxShadow", "letterSpacing"]
      .map((key) => key + "=" + style[key]).join("; ");
  })()`);
}

/** 색이 서서히 바뀌므로 두 번 이어서 같을 때의 모양을 쓴다. */
async function settledLook(app: TestApp, text: string): Promise<string> {
  let last = "";
  await expect
    .poll(async () => {
      const before = last;
      last = await lookOf(app, text);
      return last === before;
    }, { intervals: [300] })
    .toBe(true);
  return last;
}

test("열기 → 클릭으로 고르기 → 적용 → 되돌리기 → 다시 적용 → 닫기", async ({ app }) => {
  await app.launch(REAL);
  const { page, inspector } = app;
  const id = await open(app);
  const volumes = volumesInUse(id);
  expect(imagesOf(repository)).toHaveLength(1);
  const original = await settledLook(app, "둘러보기");
  const neighbor = await settledLook(app, "주문하기");
  await app.screenshot("30-docker-opened");

  await app.pick("둘러보기");
  await expect(inspector).toContainText("Button · secondary");
  await expect(inspector).toContainText("app/page.tsx:13");
  await app.screenshot("31-docker-picked");

  await app.applyStyle("헤어라인");
  await expect(inspector).toContainText("Button · hairline");
  await expect.poll(() => lookOf(app, "둘러보기"), { timeout: 30_000 }).not.toBe(original);
  const applied = await settledLook(app, "둘러보기");
  expect(applied).not.toBe(original);
  expect(await settledLook(app, "주문하기")).toBe(neighbor);
  await app.screenshot("32-docker-applied");

  await page.getByRole("button", { name: "되돌리기" }).click();
  await expect.poll(() => lookOf(app, "둘러보기"), { timeout: 30_000 }).toBe(original);
  await expect(inspector).toContainText("Button · secondary");
  await app.screenshot("33-docker-undone");

  await app.applyStyle("헤어라인");
  await expect.poll(() => lookOf(app, "둘러보기"), { timeout: 30_000 }).toBe(applied);
  await app.screenshot("34-docker-reapplied");

  await page.getByRole("button", { name: "프로젝트 닫기" }).click();
  await page.getByRole("button", { name: "저장하지 않고 닫기" }).click();
  await expect(page.getByRole("heading", { name: "프로젝트 열기" })).toBeVisible({ timeout: 60_000 });
  await app.screenshot("35-docker-closed");
  await expect(page.getByText("지난번에 저장하지 않은 변경이 있습니다")).toHaveCount(0);

  expectSessionGone(repository, dataDirOf(app), id, volumes);
  expect(git(repository, "status", "--porcelain")).toBe("");
  expect(app.consoleErrors).toEqual([]);

  // 다른 빌드가 겹쳐 돌았으면 runner는 캐시의 주인을 알 수 없어 남기고 로그로 알린다. 그때는 여기서 실패한다.
  const notices = await page.evaluate(async () => {
    const { fittingRoom } = window as unknown as { fittingRoom: { getInitialData(): Promise<{ logs: { line: string }[] }> } };
    return (await fittingRoom.getInitialData()).logs.map((item) => item.line).filter((line) => /빌드 캐시|만든 캐시/.test(line));
  });
  expect(notices).toEqual([]);
  expect(cacheIds().filter((cache) => !caches.includes(cache))).toEqual([]);
});

test("앱이 강제로 꺼지면 다음 실행에서 실행 환경은 지우고 변경은 원본에 적용할 수 있게 남긴다", async ({ app }) => {
  await app.launch(REAL);
  const id = await open(app);
  const volumes = volumesInUse(id);
  await app.pick("둘러보기");
  await app.applyStyle("헤어라인");
  await expect(app.page.getByRole("button", { name: "되돌리기" })).toBeEnabled();
  await app.kill();
  expect(containersOf(id)).toHaveLength(1);

  await app.launch(REAL);
  const { page } = app;
  const recovery = page.getByRole("region", { name: "지난번에 저장하지 않은 변경이 있습니다" });
  await expect(recovery).toContainText("파일 2개");
  await expect(page.getByRole("status")).toContainText("정리했습니다", { timeout: 60_000 });
  await app.screenshot("36-docker-recovery");
  expectSessionGone(repository, dataDirOf(app), id, volumes);
  expect(git(repository, "status", "--porcelain")).toBe("");

  const file = join(app.root, "recovered.patch");
  await app.stubSaveDialog(file);
  await recovery.getByRole("button", { name: "파일로 저장" }).click();
  await expect(recovery).toBeHidden();
  execFileSync("git", ["apply", file], { cwd: repository.root });
  expect(readFileSync(join(repository.shop, "app/page.tsx"), "utf8")).toContain('<Button variant="hairline">둘러보기</Button>');
  git(repository, "checkout", "--", ".");
});

test("여는 도중 앱을 끄면 만들던 것까지 지운 뒤 꺼진다", async ({ app }) => {
  await app.launch(REAL);
  await app.stubFolderDialog(repository.shop);
  await app.page.getByRole("button", { name: /^폴더 열기/ }).click();
  let id = "";
  await expect.poll(() => (id = sessionIds(dataDirOf(app))[0] ?? ""), { timeout: 30_000 }).not.toBe("");
  await expect.poll(() => containersOf(id).length, { timeout: 60_000, intervals: [100] }).toBe(1);
  const closed = app.electron.waitForEvent("close", { timeout: 90_000 });
  await app.electron.evaluate(({ app: electronApp }) => electronApp.quit());
  await closed;
  expectSessionGone(repository, dataDirOf(app), id);
});

test("이미지까지 지우면 라벨로 찾을 수 있는 것이 없고 사용자 폴더도 쓰지 않았다", () => {
  removeImages(repository);
  expect(imagesOf(repository)).toEqual([]);
  expect(existsSync(USER_DATA_DIR)).toBe(hadUserDataDir);
});
