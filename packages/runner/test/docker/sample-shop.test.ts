import type { Session } from "@fitting-room/contract";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { afterAll, beforeAll, expect, it } from "vitest";
import { imageNames } from "../../src/images";
import { createRunner, type FittingRunner } from "../../src/index";
import { git, temporaryDir } from "../helpers";
import { PORTS } from "./port-range";
import { cacheIds, expectSessionGone, imagesOf, labelled, recorder, removeImages, volumesInUse } from "./support";

const SHOP = path.resolve(import.meta.dirname, "../../../../examples/sample-shop");
const { repository } = imageNames(SHOP);
const contexts: { dataDir: string; runner: FittingRunner }[] = [];
/** 테스트끼리 서로의 남은 세션을 지우지 않게 데이터 폴더를 따로 쓴다 */
function newContext() {
  const dataDir = temporaryDir("shop-data");
  const context = { dataDir, runner: createRunner({ dataDir, portRange: PORTS }) };
  contexts.push(context);
  return context;
}
const children: ChildProcess[] = [];
let caches: string[];

beforeAll(() => {
  removeImages(repository);
  caches = cacheIds();
});

afterAll(async () => {
  await Promise.all(children.filter((child) => child.exitCode === null && child.signalCode === null).map(kill));
  for (const { dataDir, runner } of contexts) {
    await runner.closeAll();
    await runner.cleanupLeftovers();
    rmSync(dataDir, { recursive: true, force: true });
  }
  removeImages(repository);
});

const openSessions = (dataDir: string) => readdirSync(path.join(dataDir, "sessions"));

/** 세션 id를 돌려받기 전에 끝나는 경우에는 데이터 폴더의 기록에서 id를 알아낸다 */
function onlySessionId(dataDir: string): string {
  const ids = openSessions(dataDir);
  expect(ids).toHaveLength(1);
  return ids[0]!;
}

function expectNothingLeft(dataDir: string, id: string, volumes: string[] = []) {
  expectSessionGone(id, volumes);
  expect(openSessions(dataDir)).toEqual([]);
  expect(git(SHOP, "worktree", "list")).not.toContain(dataDir);
}

function startChild(dataDir: string, until: (line: string) => boolean): Promise<{ child: ChildProcess; line: string }> {
  const child = spawn(process.execPath, ["--import", "./resolve-ts.mjs", "child.ts", dataDir, SHOP], {
    cwd: import.meta.dirname,
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.push(child);
  return new Promise((resolve, reject) => {
    child.once("exit", () => reject(new Error("자식 프로세스가 먼저 끝났습니다")));
    createInterface({ input: child.stdout! }).on("line", (line) => {
      if (until(line)) resolve({ child, line });
    });
  });
}

const kill = (child: ChildProcess) =>
  new Promise((resolve) => {
    child.once("exit", resolve);
    child.kill("SIGKILL");
  });

it("하위 폴더의 샘플 상점을 열어 200을 받고, 고친 내용이 보이고, 닫으면 아무것도 남지 않는다", async () => {
  const { dataDir, runner } = newContext();
  const { onEvent, phases, log } = recorder();
  const session = await runner.open(SHOP, onEvent);
  expect(phases()).toEqual(["checking", "creating-worktree", "building", "starting", "ready"]);
  const response = await fetch(session.url);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("오늘의 원두");

  const port = Number(new URL(session.url).port);
  expect(port).toBeGreaterThanOrEqual(PORTS.from);
  expect(port).toBeLessThanOrEqual(PORTS.to);
  expect(session.pathMappings).toEqual([
    { container: "/app/app", project: "app" },
    { container: "/app/src", project: "src" },
  ]);
  expect(session.projectDir.endsWith("/examples/sample-shop")).toBe(true);
  expect(labelled("container", session.id)).toHaveLength(1);
  expect(labelled("network", session.id)).toHaveLength(1);

  const page = path.join(session.projectDir, "app/page.tsx");
  writeFileSync(page, readFileSync(page, "utf8").replace("오늘의 원두", "내일의 원두"));
  await expect.poll(async () => (await fetch(session.url)).text(), { timeout: 30_000 }).toContain("내일의 원두");
  expect(readFileSync(path.join(SHOP, "app/page.tsx"), "utf8")).toContain("오늘의 원두");

  const volumes = volumesInUse(session.id);
  await Promise.all([runner.close(session.id), runner.close(session.id)]);
  await runner.close(session.id);
  expect(phases().slice(-2)).toEqual(["stopping", "stopped"]);
  expect(existsSync(session.projectDir)).toBe(false);
  expectNothingLeft(dataDir, session.id, volumes);
  expect(imagesOf(repository)).toHaveLength(1);

  // 다른 빌드가 겹쳐 돌았으면 지우지 않고 알리는 것이 맞는 동작이다
  const after = cacheIds();
  if (!/빌드 캐시.*않았습니다|캐시.*못했습니다/.test(log())) expect(after).toEqual(caches);
  expect(caches.filter((id) => !after.includes(id))).toEqual([]);
});

// 아래는 앞에서 만든 이미지를 다시 쓰므로 동시에 돌린다
it.concurrent("강제 종료로 남은 세션만 지우고, 떠 있는 다른 앱의 세션은 지우지 않는다", async () => {
  const { dataDir, runner } = newContext();
  const { child, line } = await startChild(dataDir, (text) => text.startsWith("session "));
  const session = JSON.parse(line.slice("session ".length)) as Session;
  expect((await fetch(session.url)).status).toBe(200);
  // 두 번째부터는 이미지를 다시 쓴다
  expect(imagesOf(repository)).toHaveLength(1);

  expect(await runner.cleanupLeftovers()).toEqual({ removed: [] });
  await runner.close(session.id);
  expect((await fetch(session.url)).status).toBe(200);

  const volumes = volumesInUse(session.id);
  await kill(child);
  expect(labelled("container", session.id)).toHaveLength(1);
  const { removed } = await runner.cleanupLeftovers();
  expect(removed).toEqual(
    expect.arrayContaining([expect.stringMatching(/^컨테이너 /), expect.stringMatching(/^네트워크 /), expect.stringMatching(/^worktree /)]),
  );
  expectNothingLeft(dataDir, session.id, volumes);
  expect(await runner.cleanupLeftovers()).toEqual({ removed: [] });
});

it.concurrent("컨테이너를 띄우는 도중에 강제 종료돼도 정리한다", async () => {
  const { dataDir, runner } = newContext();
  const { child } = await startChild(dataDir, (text) => text === "phase starting");
  const id = onlySessionId(dataDir);
  await kill(child);
  await runner.cleanupLeftovers();
  // 살아남은 docker compose가 뒤늦게 자원을 만들지 않는지 본다
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expectNothingLeft(dataDir, id);
});

it.concurrent("여는 도중에 닫으면 취소하고 정리한다", async () => {
  const { dataDir, runner } = newContext();
  const { onEvent, phases } = recorder();
  let id = "";
  const opening = runner.open(SHOP, (event) => {
    onEvent(event);
    if (event.type !== "phase" || event.phase !== "starting") return;
    id = openSessions(dataDir)[0]!;
    setTimeout(() => void runner.closeAll(), 300);
  });
  await expect(opening).rejects.toThrow("취소");
  expect(phases().slice(-2)).toEqual(["stopping", "stopped"]);
  expect(id).not.toBe("");
  expectNothingLeft(dataDir, id);
});
