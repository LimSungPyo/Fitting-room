import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, test } from "../e2e/app";
import type { TestApp } from "../e2e/app";
import { createMonorepo } from "./shop";

const SLOW = { timeout: 90_000 };
const answers = (port: number) => fetch(`http://localhost:${port}`).then((response) => response.ok, () => false);
const hasDocker = () => {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore", timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
};

/** 이미 떠 있는 Next에 연결해 스타일을 바꾸고, 닫아도 그 서버가 남는지 본다 */
async function editRunning(app: TestApp, shop: { dir: string; next: string; ports: { next: number } }): Promise<void> {
  await app.launch({ FITTING_ROOM_FAKES: "" });
  const { page, inspector } = app;
  // 사용자는 저장소가 아니라 프론트엔드 폴더를 바로 열기도 한다
  await app.stubFolderDialog(shop.next);
  await page.getByRole("button", { name: /^폴더 열기/ }).click();
  await expect(page.getByText("실행 중", { exact: true })).toBeVisible(SLOW);
  await expect(page.getByText("이미 떠 있던 개발 서버에 연결했습니다.")).toBeVisible();
  await expect(page.getByRole("banner")).toContainText(`http://localhost:${shop.ports.next}/`);
  const count = (selector: string) => () => app.inTarget<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`).catch(() => -1);
  await expect.poll(count("main button"), SLOW).toBe(8);

  const file = join(shop.next, "app/page.tsx");
  const original = readFileSync(file, "utf8");
  await app.pick("둘러보기");
  await expect(inspector).toContainText("app/page.tsx:13");
  await app.applyStyle("헤어라인");
  await expect.poll(count("main button.tracking-wide"), SLOW).toBe(1);
  // 클라이언트 컴포넌트는 코드 위치를 찾는 방법이 다르다
  await app.pick("결제하기");
  await expect(inspector).toContainText("src/sections/cart.tsx:25");

  await page.getByRole("button", { name: "프로젝트 닫기" }).click();
  await page.getByRole("button", { name: "되돌리고 닫기" }).click();
  await expect(page.getByRole("heading", { name: "프로젝트 열기" })).toBeVisible(SLOW);
  expect(readFileSync(file, "utf8")).toBe(original);
  expect(await answers(shop.ports.next)).toBe(true);
}

test("터미널이나 IDE가 저장소 맨 위에서 띄운 Next에 연결한다", async ({ app }) => {
  const shop = await createMonorepo(app.root);
  const server = spawn("npm", ["run", "dev", "--workspace", "next-shop"], { cwd: shop.dir, stdio: "ignore", detached: true });
  try {
    await expect.poll(() => answers(shop.ports.next), SLOW).toBe(true);
    await editRunning(app, shop);
  } finally {
    process.kill(-server.pid!, "SIGKILL");
  }
});

test("저장소 전체를 연결한 Docker 컨테이너의 Next에 연결한다", async ({ app }) => {
  test.skip(!hasDocker(), "Docker가 없다");
  const shop = await createMonorepo(app.root, { install: false });
  const port = shop.ports.next;
  const name = `${basename(app.root)}-next`;
  // 볼륨을 남기지 않으려고 패키지도 시험 폴더에 설치한다
  const start = "npm install --no-audit --no-fund && npm run dev --workspace next-shop";
  const options = ["--detach", "--rm", "--name", name, "--volume", `${shop.dir}:/app`, "--workdir", "/app", "--publish", `${port}:${port}`, "--env", "WATCHPACK_POLLING=true"];
  execFileSync("docker", ["run", ...options, "node:24-bookworm-slim", "sh", "-c", start], { stdio: "ignore" });
  try {
    // 다 뜨기 전에 연다. 새 서버를 띄우지 않고 기다려야 한다
    await expect.poll(() => execFileSync("docker", ["top", name], { encoding: "utf8" }), SLOW).toContain("next-server");
    await editRunning(app, shop);
  } finally {
    execFileSync("docker", ["rm", "--force", "--volumes", name], { stdio: "ignore" });
  }
});
