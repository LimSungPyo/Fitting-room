import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { imageNames } from "../../src/images";
import { createRunner } from "../../src/index";
import { createRepository, git, temporaryDir } from "../helpers";
import { PORTS } from "./port-range";
import { expectSessionGone, labelled, recorder, removeImages, volumesInUse } from "./support";

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const cleanup of cleanups) await cleanup();
});

function setup(name: string, files: Record<string, string>) {
  const root = createRepository(name, files);
  const dataDir = temporaryDir(`${name}-data`);
  const runner = createRunner({ dataDir, portRange: PORTS });
  cleanups.push(async () => {
    await runner.closeAll();
    removeImages(imageNames(root).repository);
    for (const dir of [root, dataDir]) rmSync(dir, { recursive: true, force: true });
  });
  const sessions = path.join(dataDir, "sessions");
  return { root, runner, sessionIds: () => (existsSync(sessions) ? readdirSync(sessions) : []) };
}

it("이미지를 빌드하는 도중에 취소하면 AbortError로 끝나고 아무것도 남지 않는다", async () => {
  const { root, runner, sessionIds } = setup("cancel-build", {
    "compose.yaml": "services: { web: { build: ., ports: [3000] } }\n",
    Dockerfile: `FROM node:24-alpine\nRUN echo build-started-$((40 + 2)) && sleep 120\n`,
  });
  const abort = new AbortController();
  const { onEvent, phases } = recorder();
  let id = "";
  let abortedAt = 0;
  const opening = runner.open(
    root,
    (event) => {
      onEvent(event);
      // 명령 자체가 아니라 실행 결과가 찍혔을 때, 즉 빌드가 실제로 도는 중에 취소한다
      if (event.type !== "log" || !event.line.includes("build-started-42") || abortedAt) return;
      id = sessionIds()[0]!;
      abortedAt = Date.now();
      abort.abort();
    },
    abort.signal,
  );
  await expect(opening).rejects.toMatchObject({ name: "AbortError" });
  expect(abortedAt).toBeGreaterThan(0);
  expect(Date.now() - abortedAt).toBeLessThan(30_000);
  expect(phases()).toEqual(["checking", "creating-worktree", "building", "stopping", "stopped"]);
  expectSessionGone(id);
  expect(sessionIds()).toEqual([]);
  expect(git(root, "worktree", "list").split("\n")).toHaveLength(1);
});

it("컨테이너를 시작하는 도중에 취소하면 AbortError로 끝나고 아무것도 남지 않는다", async () => {
  // db가 끝내 건강해지지 않아 docker compose up이 계속 기다리는 상태를 만든다
  const { root, runner, sessionIds } = setup("cancel-start", {
    "compose.yaml": `
services:
  db:
    image: node:24-alpine
    init: true
    command: ["sleep", "600"]
    volumes: ["data:/data", "/anonymous"]
    healthcheck: { test: ["CMD", "false"], interval: 1s, retries: 600 }
  web:
    image: node:24-alpine
    ports: [3000]
    depends_on: { db: { condition: service_healthy } }
volumes: { data: }
`,
  });
  const abort = new AbortController();
  const { onEvent, phases } = recorder();
  const opening = runner.open(root, onEvent, abort.signal);
  opening.catch(() => {});
  await expect.poll(() => sessionIds().flatMap((id) => labelled("container", id)), { timeout: 60_000 }).toHaveLength(2);
  const id = sessionIds()[0]!;
  await expect.poll(() => volumesInUse(id), { timeout: 10_000 }).toHaveLength(2);
  const volumes = volumesInUse(id);
  expect(phases().at(-1)).toBe("starting");
  abort.abort();
  await expect(opening).rejects.toMatchObject({ name: "AbortError" });
  expect(phases().slice(-2)).toEqual(["stopping", "stopped"]);
  // 살아남은 docker compose가 뒤늦게 자원을 만들지 않는지 본다
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  expectSessionGone(id, volumes);
  expect(sessionIds()).toEqual([]);
  expect(git(root, "worktree", "list").split("\n")).toHaveLength(1);
});
